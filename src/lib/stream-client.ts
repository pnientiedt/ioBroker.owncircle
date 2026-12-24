import { connect, type IClientOptions } from "mqtt";
import type { StreamEndpoint } from "./types";

export type StreamConfig = StreamEndpoint & { password: string; clientId: string };

export type StreamHandlers = {
	/** The topic is subscribed */
	connected(): void;
	message(payload: string): void;
	/** The connection is lost or could not be established, with the error if there is one */
	closed(reason?: Error): void;
};

export interface StreamClient {
	connect(config: StreamConfig, on: StreamHandlers): void;
	close(): Promise<void>;
}

/** The parts of the MQTT client that are used */
export interface MqttConnection {
	on(event: "connect" | "close", listener: () => void): unknown;
	on(event: "error", listener: (error: Error) => void): unknown;
	on(event: "message", listener: (topic: string, payload: Buffer) => void): unknown;
	subscribe(topic: string, options: { qos: 1 }, done: (error: Error | null) => void): unknown;
	end(force: boolean, options: object): unknown;
}

/** One MQTT connection at a time. It never reconnects on its own, that is the job of the session. */
export class MqttStreamClient implements StreamClient {
	private current: MqttConnection | undefined;
	private readonly open: (options: IClientOptions) => MqttConnection;

	constructor(open: (options: IClientOptions) => MqttConnection = options => connect(options)) {
		this.open = open;
	}

	connect(config: StreamConfig, on: StreamHandlers): void {
		void this.close();
		const client = this.open({
			protocol: "mqtts",
			protocolVersion: 4,
			host: config.host,
			port: 443,
			servername: config.host,
			ALPNProtocols: ["mqtt"],
			username: `adapter?x-amz-customauthorizer-name=${config.authorizer}`,
			password: config.password,
			clientId: config.clientId,
			reconnectPeriod: 0,
		});
		this.current = client;

		const closed = (reason?: Error): void => {
			if (this.current === client) {
				void this.close();
				on.closed(reason);
			}
		};
		client.on("connect", () =>
			client.subscribe(config.topic, { qos: 1 }, error => {
				if (error) {
					closed(error);
				} else if (this.current === client) {
					on.connected();
				}
			}),
		);
		client.on("message", (_topic, payload) => {
			if (this.current === client) {
				on.message(payload.toString("utf8"));
			}
		});
		// without reconnecting every error is final, but "close" does not follow all of them
		client.on("error", closed);
		client.on("close", () => closed());
	}

	close(): Promise<void> {
		const client = this.current;
		this.current = undefined;
		client?.end(true, {});
		return Promise.resolve();
	}
}
