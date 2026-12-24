import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { UnauthorizedError } from "./api-client";
import { ObjectWriter } from "./object-writer";
import { Session, type SessionDeps } from "./session";
import type { StreamClient, StreamConfig, StreamHandlers } from "./stream-client";
import { FakeAdapter } from "./test-support/fake-adapter";
import { ADAPTER_KEY, KEY_ID } from "./test-support/key";
import { member } from "./test-support/members";
import type { AdapterState, MemberState } from "./types";

const anna = member({ personId: "p1", name: "Anna", lastSeen: 2000, battery: 50 });
const stateWith = (...members: MemberState[]): AdapterState => ({
	circle: { id: "c1", name: "Familie" },
	members,
	stream: { host: "stream.example.com", authorizer: "auth", topic: "circle/c1" },
});

class FakeStream implements StreamClient {
	configs: StreamConfig[] = [];
	on: StreamHandlers | undefined;
	open = false;
	connect(config: StreamConfig, on: StreamHandlers): void {
		this.configs.push(config);
		this.on = on;
		this.open = true;
	}
	close(): Promise<void> {
		this.open = false;
		return Promise.resolve();
	}
	send(message: unknown): void {
		this.on!.message(JSON.stringify(message));
	}
}

let calls: string[];
let stream: FakeStream;
let adapter: FakeAdapter;
let connected: boolean[];
let logs: { level: string; text: string }[];
let fetchState: ReturnType<typeof vi.fn<(url: string, key: string) => Promise<AdapterState>>>;
let session: Session;
let deps: SessionDeps;

const settle = () => vi.advanceTimersByTimeAsync(0);
const logged = (level: string) => logs.filter(l => l.level === level).map(l => l.text);

async function connect(): Promise<void> {
	await session.start();
	stream.on!.connected();
	await settle();
}

beforeEach(() => {
	vi.useFakeTimers();
	calls = [];
	stream = new FakeStream();
	adapter = new FakeAdapter();
	connected = [];
	logs = [];
	fetchState = vi.fn(() => {
		calls.push(stream.open ? "load while subscribed" : "load");
		return Promise.resolve(stateWith(anna));
	});
	const log = (level: string) => (text: string) => void logs.push({ level, text });
	deps = {
		serverUrl: "https://owncircle.example.com",
		adapterKey: ADAPTER_KEY,
		fetchState,
		stream,
		writer: new ObjectWriter(adapter),
		setConnected: value => void connected.push(value),
		log: { error: log("error"), warn: log("warn"), info: log("info"), debug: log("debug") },
		timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: h => clearTimeout(h as NodeJS.Timeout) },
	};
	session = new Session(deps);
});

afterEach(() => vi.useRealTimers());

describe("Session", () => {
	it("loads, connects, subscribes and loads again", async () => {
		await session.start();

		expect(calls).toEqual(["load"]);
		expect(fetchState).toHaveBeenCalledWith("https://owncircle.example.com", ADAPTER_KEY);
		expect(stream.configs).toEqual([
			{ ...stateWith().stream, password: ADAPTER_KEY, clientId: `oca-${KEY_ID}` },
		]);
		expect(connected.at(-1)).not.toBe(true);

		stream.on!.connected();
		await settle();

		expect(calls).toEqual(["load", "load while subscribed"]);
		expect(adapter.val("familie.anna.battery")).toBe(50);
		expect(connected.at(-1)).toBe(true);
	});

	it("does not poll", async () => {
		await connect();

		await vi.advanceTimersByTimeAsync(24 * 3600_000);

		expect(fetchState).toHaveBeenCalledTimes(2);
		expect(vi.getTimerCount()).toBe(0);
	});

	it("applies pushed changes", async () => {
		await connect();

		stream.send({ type: "member", member: { ...anna, lastSeen: 3000, battery: 40 } });
		await settle();
		expect(adapter.val("familie.anna.battery")).toBe(40);

		stream.send({ type: "removed", personId: "p1" });
		await settle();
		expect(adapter.object("familie.anna")).toBeUndefined();
	});

	async function connectWithMessagesDuringLoad(loaded: AdapterState, ...messages: unknown[]): Promise<void> {
		await session.start();
		let finish!: (state: AdapterState) => void;
		fetchState.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
		stream.on!.connected();
		for (const message of messages) {
			stream.send(message);
		}
		await settle();
		finish(loaded);
		await settle();
	}

	it("keeps a newer message that arrives while the state is loading", async () => {
		await connectWithMessagesDuringLoad(stateWith(anna), {
			type: "member",
			member: { ...anna, lastSeen: 3000, battery: 40 },
		});

		expect(adapter.val("familie.anna.battery")).toBe(40);
		expect(adapter.val("familie.anna.lastSeen")).toBe(3000);
	});

	it("prefers the loaded state over an older message", async () => {
		await connectWithMessagesDuringLoad(stateWith(anna), {
			type: "member",
			member: { ...anna, lastSeen: 1000, battery: 10 },
		});

		expect(adapter.val("familie.anna.battery")).toBe(50);
	});

	it("prefers a message with the same lastSeen over the loaded state", async () => {
		await connectWithMessagesDuringLoad(stateWith(anna), {
			type: "member",
			member: { ...anna, distanceHome: 1234 },
		});

		expect(adapter.val("familie.anna.distanceHome")).toBe(1234);
	});

	it("does not bring back a person removed while the state is loading", async () => {
		await connectWithMessagesDuringLoad(stateWith(anna), { type: "removed", personId: "p1" });

		expect(adapter.object("familie.anna")).toBeUndefined();
	});

	it("shows a lost connection and retries after 5, 10, 20 ... 300 seconds", async () => {
		await connect();
		fetchState.mockRejectedValue(new Error("offline"));

		stream.on!.closed();
		await settle();

		expect(connected.at(-1)).toBe(false);
		for (const seconds of [5, 10, 20, 40, 80, 160, 300, 300]) {
			const before = fetchState.mock.calls.length;
			await vi.advanceTimersByTimeAsync(seconds * 1000 - 1);
			expect(fetchState.mock.calls.length, `before ${seconds}s`).toBe(before);
			await vi.advanceTimersByTimeAsync(1);
			expect(fetchState.mock.calls.length, `after ${seconds}s`).toBe(before + 1);
		}
	});

	it("starts again with 5 seconds after a successful connection", async () => {
		fetchState.mockRejectedValueOnce(new Error("offline")).mockRejectedValueOnce(new Error("offline"));
		await session.start();
		await vi.advanceTimersByTimeAsync(5000 + 10_000);
		stream.on!.connected();
		await settle();
		expect(connected.at(-1)).toBe(true);

		stream.on!.closed();
		await vi.advanceTimersByTimeAsync(5000);

		expect(stream.configs).toHaveLength(2);
	});

	it("retries when loading after the subscription fails", async () => {
		await session.start();
		fetchState.mockRejectedValueOnce(new Error("offline"));

		stream.on!.connected();
		await settle();

		expect(stream.open).toBe(false);
		expect(connected).not.toContain(true);
		await vi.advanceTimersByTimeAsync(5000);
		expect(stream.configs).toHaveLength(2);
	});

	it("ignores events of an earlier connection", async () => {
		await connect();
		const old = stream.on!;
		old.closed();
		await vi.advanceTimersByTimeAsync(5000);
		stream.on!.connected();
		await settle();

		old.closed();
		old.message(JSON.stringify({ type: "removed", personId: "p1" }));
		await settle();

		expect(connected.at(-1)).toBe(true);
		expect(adapter.object("familie.anna")).toBeDefined();
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each([1, 2])("waits 1 hour after a rejected key (load %i)", async failing => {
		if (failing === 1) {
			fetchState.mockRejectedValueOnce(new UnauthorizedError());
			await session.start();
		} else {
			await session.start();
			fetchState.mockRejectedValueOnce(new UnauthorizedError());
			stream.on!.connected();
			await settle();
		}
		const before = fetchState.mock.calls.length;

		expect(logged("error")).toHaveLength(1);
		expect(logged("error")[0]).toContain("adapter key rejected");
		expect(stream.open).toBe(false);
		await vi.advanceTimersByTimeAsync(3600_000 - 1);
		expect(fetchState.mock.calls.length).toBe(before);
		await vi.advanceTimersByTimeAsync(1);
		expect(fetchState.mock.calls.length).toBe(before + 1);
	});

	it("does not connect with a key in the wrong format", async () => {
		session = new Session({ ...deps, adapterKey: "secret-value" });

		await session.start();

		expect(fetchState).not.toHaveBeenCalled();
		expect(logged("error")).toHaveLength(1);
		expect(logged("error")[0]).not.toContain("secret-value");
		expect(vi.getTimerCount()).toBe(0);
	});

	it.each([
		["no JSON", '{"latitude": 1.2345'],
		["an unknown type", '{"type":"other","latitude":1.2345}'],
		["an incomplete member", '{"type":"member","member":{"personId":"p1","latitude":1.2345}}'],
		["a removal without person", '{"type":"removed"}'],
		["null", "null"],
	])("warns about %s without its content and stays connected", async (_case, payload) => {
		await connect();

		stream.on!.message(payload);
		await settle();

		expect(logged("warn")).toHaveLength(1);
		expect(logged("warn")[0]).not.toContain("1.2345");
		expect(stream.open).toBe(true);
		expect(connected.at(-1)).toBe(true);
		expect(adapter.val("familie.anna.battery")).toBe(50);
	});

	it("logs no location data", async () => {
		await connect();
		stream.send({ type: "member", member: { ...anna, latitude: 1.2345, place: "Secret place", lastSeen: 3000 } });
		await settle();
		stream.on!.closed();
		await settle();

		const text = logs.map(l => l.text).join("\n");
		expect(text).not.toMatch(/1\.2345|Secret place|Zuhause/);
	});

	const reasons = (level: string) => logged(level).filter(text => text.startsWith("No connection"));

	it("logs why the push connection could not be established", async () => {
		await session.start();

		stream.on!.closed(new Error("Connection refused: Not authorized"));
		await settle();

		expect(reasons("info")).toEqual([
			"No connection to OwnCircle (push connection: Connection refused: Not authorized), next attempt in 5 s",
		]);
	});

	it("logs why an established connection was lost", async () => {
		await connect();

		stream.on!.closed(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }));
		await settle();

		expect(reasons("info")).toEqual([
			"No connection to OwnCircle (push connection: read ECONNRESET), next attempt in 5 s",
		]);
	});

	it("never logs the key, credentials or coordinates of an error", async () => {
		await connect();
		const secret = `${ADAPTER_KEY} https://anna:geheim@owncircle.example.com 1.2345,6.789`;

		stream.on!.closed(new Error(secret));
		await vi.advanceTimersByTimeAsync(5000);
		fetchState.mockRejectedValueOnce(new Error(`other ${secret}`));
		stream.on!.connected();
		await settle();

		expect(reasons("info")).toHaveLength(2);
		const text = logs.map(l => l.text).join("\n");
		expect(text).not.toContain(ADAPTER_KEY);
		expect(text).not.toContain("0".repeat(64));
		expect(text).not.toMatch(/geheim|1\.2345|6\.789/);
	});

	it("does not log them when writing objects fails either", async () => {
		await connect();
		vi.spyOn(adapter, "setState").mockRejectedValue(new Error(`cannot write 1.2345 with ${ADAPTER_KEY}`));

		stream.send({ type: "member", member: { ...anna, lastSeen: 3000 } });
		await settle();

		expect(logged("warn")).toHaveLength(1);
		expect(logged("warn")[0]).toContain("cannot write");
		expect(logged("warn")[0]).not.toMatch(/1\.2345|oca_/);
	});

	it("logs a repeated reason only once", async () => {
		fetchState.mockRejectedValue(new Error("offline"));
		await session.start();

		await vi.advanceTimersByTimeAsync(3600_000);

		expect(reasons("info")).toHaveLength(1);
		expect(reasons("debug").length).toBeGreaterThan(5);
	});

	it("logs a different reason again, but not two alternating ones", async () => {
		await session.start();
		for (const reason of ["one", "two", "one", "two"]) {
			stream.on!.closed(new Error(reason));
			await vi.advanceTimersByTimeAsync(300_000);
		}

		expect(reasons("info")).toHaveLength(2);
	});

	it("does not flood the log if the connection drops right after it was established", async () => {
		await connect();
		for (let i = 0; i < 5; i++) {
			stream.on!.closed();
			await vi.advanceTimersByTimeAsync(5000);
			stream.on!.connected();
			await settle();
		}

		expect(reasons("info")).toHaveLength(1);
	});

	it("logs the reason again after a connection that lasted", async () => {
		await connect();
		for (let i = 0; i < 2; i++) {
			stream.on!.closed();
			await vi.advanceTimersByTimeAsync(5000);
			stream.on!.connected();
			await settle();
			await vi.advanceTimersByTimeAsync(3600_000);
		}

		expect(reasons("info")).toHaveLength(2);
	});

	it("does not apply a message without a position over known values", async () => {
		await connect();

		stream.send({
			type: "member",
			member: { ...anna, latitude: null, longitude: null, lastSeen: null, battery: null },
		});
		await settle();

		expect(adapter.val("familie.anna.battery")).toBe(50);
		expect(adapter.val("familie.anna.lastSeen")).toBe(2000);
	});

	it("leaves no timer and no connection behind after stop()", async () => {
		await connect();
		stream.on!.closed();
		await settle();
		expect(vi.getTimerCount()).toBe(1);

		await session.stop();

		expect(vi.getTimerCount()).toBe(0);
		expect(stream.open).toBe(false);
		expect(connected.at(-1)).toBe(false);
	});

	it("does not connect when stopped while loading", async () => {
		let finish!: (state: AdapterState) => void;
		fetchState.mockImplementationOnce(() => new Promise(resolve => (finish = resolve)));
		const started = session.start();

		await session.stop();
		finish(stateWith(anna));
		await started;

		expect(stream.configs).toEqual([]);
		expect(vi.getTimerCount()).toBe(0);
	});
});
