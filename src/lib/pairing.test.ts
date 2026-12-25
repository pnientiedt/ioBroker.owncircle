import { createServer, Server, type AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Interfaces } from "./addresses";
import { Pairing } from "./pairing";
import { PairingServer } from "./pairing-server";
import { ADAPTER_KEY as KEY } from "./test-support/key";
import { seal, SERVER_URL, VECTOR } from "./test-support/pairing";

const LAN: Interfaces = { eth0: [{ address: "192.168.0.2", family: "IPv4", internal: false }] };
const DOCKER: Interfaces = { eth0: [{ address: "172.17.0.2", family: "IPv4", internal: false }] };

let pairing: Pairing | undefined;
afterEach(async () => {
	await pairing?.close();
	pairing = undefined;
});

function create(options: { interfaces?: Interfaces; inContainer?: boolean; language?: string } = {}) {
	const save = vi.fn(() => Promise.resolve());
	const log = { info: vi.fn(), warn: vi.fn() };
	pairing = new Pairing({
		interfaces: () => options.interfaces ?? LAN,
		inContainer: options.inContainer ?? false,
		language: () => Promise.resolve(options.language ?? "en"),
		save,
		log,
	});
	return { pairing, save, log };
}

/** A port that was free a moment ago */
async function freePort(): Promise<number> {
	const server = createServer();
	await new Promise<void>(resolve => server.listen(0, resolve));
	const { port } = server.address() as AddressInfo;
	await new Promise(resolve => server.close(resolve));
	return port;
}

function parse(uri: string): { addresses: string[]; k: string; v: string | null } {
	const url = new URL(uri);
	expect(`${url.protocol}//${url.host}`).toBe("owncircle://pair");
	return {
		v: url.searchParams.get("v"),
		addresses: url.searchParams.getAll("u"),
		k: url.searchParams.get("k") ?? "",
	};
}

describe("Pairing.start", () => {
	it("puts the configured address and the port into the code", async () => {
		const { pairing } = create({ inContainer: true, interfaces: DOCKER });
		const port = await freePort();
		const uri = await pairing.start({ lanAddress: "192.168.0.9", port });
		expect(uri).toContain(`u=${encodeURIComponent(`http://192.168.0.9:${port}/pair`)}&k=`);
		expect(parse(uri)).toMatchObject({ v: "1", addresses: [`http://192.168.0.9:${port}/pair`] });
	});

	it("puts every own address into the code when none is configured", async () => {
		const interfaces = { ...LAN, wlan0: [{ address: "10.0.0.2", family: "IPv4", internal: false }] };
		const { pairing } = create({ interfaces });
		const port = await freePort();
		expect(parse(await pairing.start({ lanAddress: "", port })).addresses).toEqual([
			`http://192.168.0.2:${port}/pair`,
			`http://10.0.0.2:${port}/pair`,
		]);
	});

	it("shows no code in a container without a configured address", async () => {
		const { pairing, log } = create({ inContainer: true, interfaces: DOCKER });
		expect(await pairing.start({ lanAddress: "", port: await freePort() })).toBe("");
		expect(log.warn).toHaveBeenCalled();
	});

	it("uses port 8097 when none is given", async () => {
		const { pairing } = create();
		expect(parse(await pairing.start({})).addresses).toEqual(["http://192.168.0.2:8097/pair"]);
	});

	it.each([
		["an invalid address", (port: number) => ({ lanAddress: "192.168.0.", port })],
		["an invalid port", () => ({ port: 99999 })],
	])("closes the previous pairing when the next one has %s", async (_name, message) => {
		const { pairing, save } = create();
		const port = await freePort();
		const { k } = parse(await pairing.start({ port }));
		expect(await pairing.start(message(port))).toBe("");
		await expect(
			fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", body: seal(k, VECTOR.plaintext) }),
		).rejects.toThrow();
		expect(save).not.toHaveBeenCalled();
	});

	it.each([0, -1, 65536, 1.5, "abc"])("shows no code for the port %j", async port => {
		const { pairing } = create();
		expect(await pairing.start({ port })).toBe("");
	});

	it("saves the received values together with the settings of the code", async () => {
		const { pairing, save, log } = create();
		const port = await freePort();
		const { k } = parse(await pairing.start({ lanAddress: " 192.168.0.9 ", port: String(port) }));
		const response = await fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", body: seal(k, VECTOR.plaintext) });
		expect(response.status).toBe(204);
		expect(save).toHaveBeenCalledExactlyOnceWith({
			serverUrl: SERVER_URL,
			adapterKey: KEY,
			lanAddress: "192.168.0.9",
			pairingPort: port,
		});
		const text = JSON.stringify([log.info.mock.calls, log.warn.mock.calls]);
		expect(text).not.toContain(k);
		expect(text).not.toContain("owncircle://");
	});

	it("replaces an open pairing, also when it is started twice at once", async () => {
		const { pairing } = create();
		const port = await freePort();
		const [first, second] = await Promise.all([pairing.start({ port }), pairing.start({ port })]);
		expect(parse(second).k).not.toBe(parse(first).k);
		const post = (k: string): Promise<Response> =>
			fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", body: seal(k, VECTOR.plaintext) });
		expect((await post(parse(first).k)).status).toBe(400);
		expect((await post(parse(second).k)).status).toBe(204);
	});
});

describe("Pairing.status", () => {
	it("explains the pairing and names the addresses of the code", async () => {
		const { pairing } = create();
		const { text } = await pairing.status({ lanAddress: "", port: await freePort() });
		expect(text).toContain("5 minutes");
		expect(text).toContain("192.168.0.2");
	});

	it("says clearly that the address is missing in a container", async () => {
		const { pairing } = create({ inContainer: true, interfaces: DOCKER, language: "de" });
		const status = await pairing.status({ lanAddress: "", port: await freePort() });
		expect(status.text).toContain("Container");
		expect(status.text).toContain("Adresse dieses ioBroker im Heimnetz");
		expect(status.text).not.toContain("172.17.0.2");
		expect(status.style).toEqual({ color: "red" });
	});

	it("suggests the address of the admin page when it is a local one", async () => {
		const { pairing } = create({ inContainer: true, interfaces: DOCKER });
		const message = { lanAddress: "", port: await freePort() };
		const local = await pairing.status({ ...message, adminUrl: "http://192.168.0.9:8081/#tab" });
		expect(local.text).toContain("192.168.0.9");
		for (const adminUrl of ["http://localhost:8081/", "https://admin.example.com/", "${_href}"]) {
			expect((await pairing.status({ ...message, adminUrl })).text).not.toContain("example");
		}
	});

	it("reports an invalid address", async () => {
		const { pairing } = create();
		const status = await pairing.status({ lanAddress: "iobroker.local", port: await freePort() });
		expect(status.style).toEqual({ color: "red" });
		expect(status.text).toContain("192.168.");
	});

	it("reports a port that is in use", async () => {
		const { pairing } = create();
		const server = createServer();
		await new Promise<void>(resolve => server.listen(0, "0.0.0.0", resolve));
		const { port } = server.address() as AddressInfo;
		const status = await pairing.status({ port });
		expect(status.text).toContain(`Port ${port}`);
		expect(status.style).toEqual({ color: "red" });
		server.close();
	});

	it("leaves the port closed", async () => {
		const { pairing } = create();
		const port = await freePort();
		await pairing.status({ port });
		await expect(fetch(`http://127.0.0.1:${port}/pair`, { method: "POST" })).rejects.toThrow();
	});

	it("keeps an open pairing open", async () => {
		const { pairing } = create();
		const port = await freePort();
		const { k } = parse(await pairing.start({ port }));
		expect((await pairing.status({ port })).style).toBeUndefined();
		const response = await fetch(`http://127.0.0.1:${port}/pair`, { method: "POST", body: seal(k, VECTOR.plaintext) });
		expect(response.status).toBe(204);
	});

	it.each([
		["another address", (port: number) => ({ lanAddress: "192.168.0.9", port })],
		["an invalid address", (port: number) => ({ lanAddress: "192", port })],
		["another port", (port: number) => ({ port: port === 9000 ? 9001 : 9000 })],
	])("closes an open pairing when the settings show %s", async (_name, message) => {
		const { pairing } = create();
		const port = await freePort();
		await pairing.start({ port });
		await pairing.status(message(port));
		await expect(fetch(`http://127.0.0.1:${port}/pair`, { method: "POST" })).rejects.toThrow();
	});

	it("never listens on the port itself", async () => {
		const { pairing } = create();
		const port = await freePort();
		const listen = vi.spyOn(Server.prototype, "listen");
		await pairing.status({ port });
		expect(listen).not.toHaveBeenCalled();
		listen.mockRestore();
	});

	it.each([
		["EACCES", "permission"],
		["EADDRINUSE", "in use"],
	])("tells why the port could not be opened: %s", async (code, words) => {
		const { pairing, log } = create();
		const port = await freePort();
		const open = vi
			.spyOn(PairingServer.prototype, "open")
			.mockRejectedValueOnce(Object.assign(new Error(`listen ${code}`), { code }));
		expect(await pairing.start({ port })).toBe("");
		expect(log.warn).toHaveBeenCalledWith(expect.stringContaining(words));
		open.mockRestore();
	});

	it("keeps saying that the permission is missing until a code can be shown", async () => {
		const { pairing } = create();
		const port = await freePort();
		const open = vi
			.spyOn(PairingServer.prototype, "open")
			.mockRejectedValueOnce(Object.assign(new Error("listen EACCES"), { code: "EACCES" }));
		await pairing.start({ port });
		open.mockRestore();
		const status = await pairing.status({ port });
		expect(status.text).toContain("permission");
		expect(status.text).not.toContain("in use");
		expect(status.style).toEqual({ color: "red" });
		await pairing.start({ port });
		expect((await pairing.status({ port })).style).toBeUndefined();
	});

	it("warns that low ports often need a permission", async () => {
		const { pairing } = create();
		expect((await pairing.status({ port: 81 })).text).toContain("1024");
		expect((await pairing.status({ port: await freePort() })).text).not.toContain("1024");
	});
});
