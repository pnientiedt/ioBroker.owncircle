import { connect } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PairingServer, type PairingSettings } from "./pairing-server";
import { ADAPTER_KEY as KEY } from "./test-support/key";
import { seal, SERVER_URL, VECTOR } from "./test-support/pairing";

const SETTINGS = { serverUrl: SERVER_URL, adapterKey: KEY };

let server: PairingServer | undefined;
afterEach(async () => {
	await server?.close();
	server = undefined;
});

function create(options: { lifetimeMs?: number; apply?: (settings: PairingSettings) => Promise<void> } = {}) {
	const apply = vi.fn(options.apply ?? (() => Promise.resolve()));
	const log = { info: vi.fn(), warn: vi.fn() };
	server = new PairingServer({ apply, log, lifetimeMs: options.lifetimeMs });
	return { server, apply, log };
}

async function opened(options: Parameters<typeof create>[0] = {}) {
	const context = create(options);
	const { key, port } = await context.server.open(0);
	const url = `http://127.0.0.1:${port}/pair`;
	const post = async (body: string, target = url): Promise<number> => {
		const response = await fetch(target, { method: "POST", headers: { "content-type": "text/plain" }, body });
		return response.status;
	};
	return { ...context, key, port, url, post };
}

const closed = (url: string): Promise<void> =>
	expect(fetch(url, { method: "POST", body: "x" })).rejects.toThrow("fetch failed");

describe("PairingServer", () => {
	it("creates a new random key of 32 bytes every time", async () => {
		const { server, key } = await opened();
		const second = await server.open(0);
		expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(second.key).toMatch(/^[A-Za-z0-9_-]{43}$/);
		expect(second.key).not.toBe(key);
	});

	it("applies the settings, answers 204 and closes", async () => {
		const { server, key, url, post, apply } = await opened();
		expect(await post(seal(key, VECTOR.plaintext))).toBe(204);
		expect(apply).toHaveBeenCalledExactlyOnceWith(SETTINGS);
		expect(server.isOpen).toBe(false);
		await closed(url);
	});

	it("answers only after the settings have been applied, also when it is closed meanwhile", async () => {
		let closing: Promise<void> | undefined;
		const done: string[] = [];
		const context = await opened({
			apply: async () => {
				// saving the settings makes ioBroker stop the adapter
				closing = context.server.close().then(() => void done.push("closed"));
				await new Promise(resolve => setTimeout(resolve, 20));
				done.push("applied");
			},
		});
		expect(await context.post(seal(context.key, VECTOR.plaintext))).toBe(204);
		await closing;
		expect(done).toEqual(["applied", "closed"]);
	});

	it("accepts only one handover", async () => {
		const { key, post, apply } = await opened({ apply: () => new Promise(resolve => setTimeout(resolve, 50)) });
		const results = await Promise.all(
			[post(seal(key, VECTOR.plaintext)), post(seal(key, VECTOR.plaintext))].map(p => p.catch(() => 0)),
		);
		expect(results.filter(status => status === 204)).toHaveLength(1);
		expect(apply).toHaveBeenCalledOnce();
	});

	it("answers 400 and stays open when the values are not usable", async () => {
		const { server, key, post, apply } = await opened();
		expect(await post("nonsense")).toBe(400);
		expect(await post(seal(key, JSON.stringify({ serverUrl: "http://example.com", key: KEY })))).toBe(400);
		expect(apply).not.toHaveBeenCalled();
		expect(server.isOpen).toBe(true);
		expect(await post(seal(key, VECTOR.plaintext))).toBe(204);
	});

	it("answers 400 when the settings cannot be saved", async () => {
		const { server, key, post, log } = await opened({ apply: () => Promise.reject(new Error("no database")) });
		expect(await post(seal(key, VECTOR.plaintext))).toBe(400);
		expect(server.isOpen).toBe(true);
		expect(log.warn).toHaveBeenCalledWith(expect.stringContaining("no database"));
	});

	it("accepts only POST /pair", async () => {
		const { key, url, post, apply } = await opened();
		const body = seal(key, VECTOR.plaintext);
		expect((await fetch(url)).status).toBe(400);
		expect((await fetch(url, { method: "PUT", body })).status).toBe(400);
		expect(await post(body, url.replace("/pair", "/other"))).toBe(400);
		expect(apply).not.toHaveBeenCalled();
	});

	it("refuses a body of more than 4 KB", async () => {
		const { post, apply } = await opened();
		expect(await post("A".repeat(5000))).toBe(400);
		expect(apply).not.toHaveBeenCalled();
	});

	it("closes after 10 failed attempts", async () => {
		const { server, key, url, post, apply } = await opened();
		for (let i = 0; i < 9; i++) {
			expect(await post("nonsense")).toBe(400);
		}
		expect(server.isOpen).toBe(true);
		expect(await post("nonsense")).toBe(400);
		expect(server.isOpen).toBe(false);
		await closed(url);
		await expect(post(seal(key, VECTOR.plaintext))).rejects.toThrow();
		expect(apply).not.toHaveBeenCalled();
	});

	it("closes when the time is up", async () => {
		const { server, url } = await opened({ lifetimeMs: 30 });
		await vi.waitFor(() => expect(server.isOpen).toBe(false));
		await closed(url);
	});

	it("does not wait for a request that never ends", async () => {
		const { server, port } = await opened();
		const socket = connect(port, "127.0.0.1");
		socket.on("error", () => {});
		socket.write("POST /pair HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\nabc");
		await new Promise(resolve => setTimeout(resolve, 20));
		await server.close();
		expect(server.isOpen).toBe(false);
	});

	it("is open for 5 minutes by default", async () => {
		const timeout = vi.spyOn(globalThis, "setTimeout");
		await opened();
		expect(timeout).toHaveBeenCalledWith(expect.any(Function), 300_000);
		timeout.mockRestore();
	});

	it("rejects when the port is in use", async () => {
		const { port } = await opened();
		const other = new PairingServer({ apply: () => Promise.resolve(), log: { info: vi.fn(), warn: vi.fn() } });
		await expect(other.open(port)).rejects.toThrow("EADDRINUSE");
		expect(other.isOpen).toBe(false);
	});

	it("never writes the key or the values to the log", async () => {
		const { key, post, log } = await opened();
		await post("nonsense");
		await post(seal(key, VECTOR.plaintext));
		const text = JSON.stringify([log.info.mock.calls, log.warn.mock.calls]);
		expect(log.info).toHaveBeenCalled();
		expect(text).not.toContain(key);
		expect(text).not.toContain(KEY);
		expect(text).not.toContain("example.com");
	});
});
