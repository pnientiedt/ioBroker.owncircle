import { describe, expect, it } from "vitest";
import { openPairingBody } from "./pairing-payload";
import { ADAPTER_KEY as KEY } from "./test-support/key";
import { seal, SERVER_URL, VECTOR } from "./test-support/pairing";

const k = Buffer.from(VECTOR.k, "base64url");
const open = (value: unknown): unknown => openPairingBody(k, seal(VECTOR.k, JSON.stringify(value)));

describe("openPairingBody", () => {
	it("opens the fixed test vector", () => {
		expect(VECTOR.plaintext).toBe(JSON.stringify({ serverUrl: SERVER_URL, key: KEY }));
		expect(Buffer.from(VECTOR.body, "base64url").subarray(0, 12).toString("hex")).toBe(VECTOR.nonceHex);
		expect(openPairingBody(k, VECTOR.body)).toEqual({ serverUrl: SERVER_URL, adapterKey: KEY });
	});

	it("removes a trailing slash of the server address", () => {
		expect(open({ serverUrl: `${SERVER_URL}/base/`, key: KEY })).toEqual({
			serverUrl: `${SERVER_URL}/base`,
			adapterKey: KEY,
		});
	});

	it.each([
		["another key", () => openPairingBody(Buffer.alloc(32, 7), VECTOR.body)],
		["a changed byte", () => openPairingBody(k, `A${VECTOR.body.slice(1)}`)],
		["another AAD", () => openPairingBody(k, seal(VECTOR.k, VECTOR.plaintext, "other"))],
		["padding or other characters", () => openPairingBody(k, `${VECTOR.body}=`)],
		["a body that is too short", () => openPairingBody(k, "AAAA")],
		["an empty body", () => openPairingBody(k, "")],
		["text that is not JSON", () => openPairingBody(k, seal(VECTOR.k, "hello"))],
		["JSON that is no object", () => open(null)],
		["a missing key", () => open({ serverUrl: SERVER_URL })],
		["a missing address", () => open({ key: KEY })],
		["an http address", () => open({ serverUrl: "http://owncircle.example.com", key: KEY })],
		["an http address on localhost", () => open({ serverUrl: "http://127.0.0.1", key: KEY })],
		["something that is no address", () => open({ serverUrl: "https://", key: KEY })],
		["credentials in the address", () => open({ serverUrl: "https://a:b@example.com", key: KEY })],
		["a query in the address", () => open({ serverUrl: `${SERVER_URL}?a=1`, key: KEY })],
		["a very long address", () => open({ serverUrl: `${SERVER_URL}/${"a".repeat(600)}`, key: KEY })],
		["a device key", () => open({ serverUrl: SERVER_URL, key: KEY.replace("oca_", "ocd_") })],
		["a shortened key", () => open({ serverUrl: SERVER_URL, key: KEY.slice(0, -1) })],
	])("refuses %s", (_name, run) => {
		expect(run()).toBeUndefined();
	});
});
