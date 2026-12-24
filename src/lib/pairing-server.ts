/** The HTTP port through which the app hands over the settings. It is only open during a pairing. */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { describeError } from "./describe-error";
import { openPairingBody, type PairingSettings } from "./pairing-payload";

export type { PairingSettings };

export const LIFETIME_MS = 300_000;
const MAX_FAILURES = 10;
const MAX_BODY_BYTES = 4096;
const REQUEST_TIMEOUT_MS = 10_000;

export type PairingServerDeps = {
	/** Take over the received settings */
	apply(settings: PairingSettings): Promise<void>;
	log: Record<"info" | "warn", (text: string) => void>;
	lifetimeMs?: number;
};

type Pairing = {
	server: Server;
	key: Buffer;
	port: number;
	failures: number;
	timer?: NodeJS.Timeout;
	/** Settings that are being taken over right now, resolves when the answer has been sent */
	handover?: Promise<void>;
};

export class PairingServer {
	private readonly deps: PairingServerDeps;
	private current: Pairing | undefined;

	constructor(deps: PairingServerDeps) {
		this.deps = deps;
	}

	get isOpen(): boolean {
		return this.current !== undefined;
	}

	/** Port of the open pairing */
	get port(): number | undefined {
		return this.current?.port;
	}

	/**
	 * Start a pairing, an open one is closed first.
	 *
	 * @param port - port to listen on, on all interfaces
	 * @returns the one-time key as base64url and the port
	 */
	async open(port: number): Promise<{ key: string; port: number }> {
		await this.close();
		const server = createServer(
			{
				requestTimeout: REQUEST_TIMEOUT_MS,
				headersTimeout: REQUEST_TIMEOUT_MS,
				connectionsCheckingInterval: 1_000,
			},
			(request, response) => void this.handle(pairing, request, response),
		);
		server.maxConnections = 10;
		const pairing: Pairing = { server, key: randomBytes(32), port, failures: 0 };
		await new Promise<void>((resolve, reject) => {
			server.once("error", reject);
			server.listen(port, "0.0.0.0", () => {
				server.off("error", reject);
				resolve();
			});
		});
		server.on("error", error => this.deps.log.warn(`Pairing: ${describeError(error)}`));
		pairing.port = (server.address() as AddressInfo).port;
		pairing.timer = setTimeout(() => {
			this.deps.log.info("Pairing: the time is up, the port is closed again");
			void this.close();
		}, this.deps.lifetimeMs ?? LIFETIME_MS);
		this.current = pairing;
		this.deps.log.info(`Pairing: waiting for the app on port ${pairing.port}`);
		return { key: pairing.key.toString("base64url"), port: pairing.port };
	}

	/** Close the port. Settings that are being taken over are still confirmed. */
	async close(): Promise<void> {
		const pairing = this.current;
		if (!pairing) {
			return;
		}
		await pairing.handover;
		this.stopListening(pairing);
		pairing.server.closeAllConnections();
	}

	/** No new connections, the key is not used again */
	private stopListening(pairing: Pairing): void {
		if (this.current !== pairing) {
			return;
		}
		this.current = undefined;
		clearTimeout(pairing.timer);
		pairing.server.close();
	}

	private async handle(pairing: Pairing, request: IncomingMessage, response: ServerResponse): Promise<void> {
		const body = await readBody(request);
		if (this.current !== pairing || pairing.handover) {
			return answer(response, 400);
		}
		const settings =
			request.method === "POST" && request.url === "/pair" && body !== undefined
				? openPairingBody(pairing.key, body)
				: undefined;
		if (!settings) {
			return this.refuse(pairing, response);
		}
		// starts in the next tick, so that `close` already knows about it
		pairing.handover = Promise.resolve().then(() => this.takeOver(pairing, settings, response));
		await pairing.handover;
	}

	private async takeOver(pairing: Pairing, settings: PairingSettings, response: ServerResponse): Promise<void> {
		try {
			await this.deps.apply(settings);
		} catch (error) {
			this.deps.log.warn(`Pairing: could not save the settings: ${describeError(error, [settings.adapterKey])}`);
			pairing.handover = undefined;
			return this.refuse(pairing, response);
		}
		this.deps.log.info("Pairing: settings received from the app");
		this.stopListening(pairing);
		await answer(response, 204);
		pairing.server.closeAllConnections();
	}

	private async refuse(pairing: Pairing, response: ServerResponse): Promise<void> {
		const last = ++pairing.failures >= MAX_FAILURES;
		if (last) {
			this.deps.log.warn("Pairing: too many failed attempts, the port is closed again");
			this.stopListening(pairing);
		}
		await answer(response, 400);
		if (last) {
			pairing.server.closeAllConnections();
		}
	}
}

/** The body as text, undefined if it is too large or incomplete */
function readBody(request: IncomingMessage): Promise<string | undefined> {
	return new Promise(resolve => {
		const chunks: Buffer[] = [];
		let size = 0;
		request.on("data", (chunk: Buffer) => {
			size += chunk.length;
			if (size > MAX_BODY_BYTES) {
				resolve(undefined);
			} else {
				chunks.push(chunk);
			}
		});
		request.on("end", () => resolve(Buffer.concat(chunks).toString("latin1")));
		request.on("error", () => resolve(undefined));
		request.on("close", () => resolve(undefined));
	});
}

/** Answer and wait until that is done or the connection is gone */
function answer(response: ServerResponse, status: number): Promise<void> {
	return new Promise(resolve => {
		if (response.destroyed) {
			return resolve();
		}
		response.once("close", resolve);
		response.writeHead(status, { connection: "close" }).end();
	});
}
