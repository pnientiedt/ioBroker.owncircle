import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { fetchState, UnauthorizedError } from "./api-client";
import { ADAPTER_KEY } from "./test-support/key";
import { member } from "./test-support/members";

const state = {
	circle: { id: "c1", name: "Familie" },
	members: [member({ personId: "p1", name: "Anna" })],
	stream: { host: "stream.example.com", authorizer: "auth", topic: "circle/c1" },
};

let server: Server | undefined;
const requests: IncomingMessage[] = [];

async function serve(handler: (res: ServerResponse) => void): Promise<string> {
	server = createServer((req, res) => {
		requests.push(req);
		handler(res);
	});
	await new Promise<void>(resolve => server!.listen(0, "127.0.0.1", resolve));
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const reply = (status: number, body: string) => (res: ServerResponse) => {
	res.writeHead(status, { "content-type": "application/json" });
	res.end(body);
};

afterEach(() => {
	requests.length = 0;
	server?.closeAllConnections();
	server?.close();
	server = undefined;
});

describe("fetchState", () => {
	it("reads the state with the adapter key", async () => {
		const url = await serve(reply(200, JSON.stringify(state)));

		await expect(fetchState(`${url}/`, ADAPTER_KEY)).resolves.toEqual(state);

		expect(requests[0].method).toBe("GET");
		expect(requests[0].url).toBe("/v1/adapter/state");
		expect(requests[0].headers.authorization).toBe(`Adapter ${ADAPTER_KEY}`);
	});

	it("throws UnauthorizedError on 401", async () => {
		const url = await serve(reply(401, '{"error":"unauthorized"}'));

		await expect(fetchState(url, ADAPTER_KEY)).rejects.toBeInstanceOf(UnauthorizedError);
	});

	it("reports other status codes", async () => {
		const url = await serve(reply(500, '{"error":"internal"}'));

		await expect(fetchState(url, ADAPTER_KEY)).rejects.toThrow("HTTP 500");
	});

	it("does not quote the response when it cannot be read", async () => {
		const url = await serve(reply(200, '{"latitude": 1.2345'));

		const error = await fetchState(url, ADAPTER_KEY).catch((e: Error) => e);

		expect((error as Error).message).toBe("invalid response from the server");
		expect((error as Error).cause).toBeUndefined();
	});

	it("rejects a response with missing or wrong fields", async () => {
		const url = await serve(reply(200, JSON.stringify({ ...state, members: [{ personId: "p1" }] })));

		await expect(fetchState(url, ADAPTER_KEY)).rejects.toThrow("invalid response from the server");
	});

	it("gives up after the time limit", async () => {
		const url = await serve(() => undefined);

		await expect(fetchState(url, ADAPTER_KEY, 50)).rejects.toThrow();
	});

	it("does not send the key without TLS to another machine", async () => {
		await expect(fetchState("http://owncircle.example.com", ADAPTER_KEY)).rejects.toThrow("https");
	});
});
