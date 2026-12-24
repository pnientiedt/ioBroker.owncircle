import { EventEmitter } from "node:events";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MqttStreamClient, type StreamConfig } from "./stream-client";
import { ADAPTER_KEY, KEY_ID } from "./test-support/key";

class FakeMqtt extends EventEmitter {
	subscriptions: { topic: string; qos: number }[] = [];
	subscribeError: Error | null = null;
	ended = false;
	subscribe(topic: string, options: { qos: number }, done: (error: Error | null) => void): void {
		this.subscriptions.push({ topic, qos: options.qos });
		done(this.subscribeError);
	}
	end(_force: boolean, _options: object, done?: () => void): void {
		this.ended = true;
		this.emit("close");
		done?.();
	}
}

const config: StreamConfig = {
	host: "stream.example.com",
	authorizer: "auth",
	topic: "circle/c1",
	password: ADAPTER_KEY,
	clientId: `oca-${KEY_ID}`,
};

let mqtt: FakeMqtt;
let options: Record<string, unknown>;
let client: MqttStreamClient;
const on = { connected: vi.fn(), message: vi.fn(), closed: vi.fn() };

beforeEach(() => {
	vi.resetAllMocks();
	mqtt = new FakeMqtt();
	client = new MqttStreamClient(o => {
		options = o as unknown as Record<string, unknown>;
		return mqtt;
	});
	client.connect(config, on);
});

describe("MqttStreamClient", () => {
	it("connects with MQTT 3.1.1 over TLS on port 443", () => {
		expect(options).toMatchObject({
			protocol: "mqtts",
			protocolVersion: 4,
			host: "stream.example.com",
			port: 443,
			servername: "stream.example.com",
			ALPNProtocols: ["mqtt"],
			username: "adapter?x-amz-customauthorizer-name=auth",
			password: ADAPTER_KEY,
			clientId: `oca-${KEY_ID}`,
			reconnectPeriod: 0,
		});
		expect(options.rejectUnauthorized).not.toBe(false);
	});

	it("reports connected only after the subscription", () => {
		expect(on.connected).not.toHaveBeenCalled();

		mqtt.emit("connect");

		expect(mqtt.subscriptions).toEqual([{ topic: "circle/c1", qos: 1 }]);
		expect(on.connected).toHaveBeenCalledOnce();
	});

	it("closes the connection when the subscription fails", () => {
		mqtt.subscribeError = new Error("refused");

		mqtt.emit("connect");

		expect(on.connected).not.toHaveBeenCalled();
		expect(mqtt.ended).toBe(true);
		expect(on.closed).toHaveBeenCalledOnce();
	});

	it("passes on messages as text", () => {
		mqtt.emit("message", "circle/c1", Buffer.from('{"type":"removed"}'));

		expect(on.message).toHaveBeenCalledWith('{"type":"removed"}');
	});

	it("reports a lost connection once and survives errors", () => {
		mqtt.emit("error", new Error("reset"));
		mqtt.emit("close");
		mqtt.emit("close");

		expect(on.closed).toHaveBeenCalledOnce();
	});

	it("treats an error as a lost connection, even if the server keeps the socket open", () => {
		mqtt.emit("error", new Error("Connection refused: Not authorized"));

		expect(mqtt.ended).toBe(true);
		expect(on.closed).toHaveBeenCalledOnce();
	});

	it("passes on why the connection could not be established", () => {
		const reason = new Error("Connection refused: Not authorized");

		mqtt.emit("error", reason);

		expect(on.closed).toHaveBeenCalledWith(reason);
	});

	it("passes on why the subscription failed", () => {
		mqtt.subscribeError = new Error("refused");

		mqtt.emit("connect");

		expect(on.closed).toHaveBeenCalledWith(mqtt.subscribeError);
	});

	it("gives no reason if the connection was just closed", () => {
		mqtt.emit("close");

		expect(on.closed).toHaveBeenCalledWith(undefined);
	});

	it("does not report anything after close()", async () => {
		await client.close();
		mqtt.emit("message", "circle/c1", Buffer.from("x"));

		expect(mqtt.ended).toBe(true);
		expect(on.closed).not.toHaveBeenCalled();
		expect(on.message).not.toHaveBeenCalled();
	});
});
