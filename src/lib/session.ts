import { UnauthorizedError } from "./api-client";
import { describeError } from "./describe-error";
import type { ObjectWriter } from "./object-writer";
import type { StreamClient } from "./stream-client";
import type { AdapterState, StreamMessage } from "./types";
import { isStreamMessage } from "./validate";

const FIRST_DELAY_MS = 5_000;
const MAX_DELAY_MS = 300_000;
const REJECTED_DELAY_MS = 3_600_000;
/** A connection that lasted this long was working, so a later problem is news again */
const STABLE_MS = 60_000;
export const KEY_FORMAT = /^oca_([0-9a-f]{16})_[0-9a-f]{64}$/;

export type SessionDeps = {
	serverUrl: string;
	adapterKey: string;
	fetchState(serverUrl: string, key: string): Promise<AdapterState>;
	stream: StreamClient;
	writer: Pick<ObjectWriter, "applySnapshot" | "applyMember" | "removeMember">;
	setConnected(connected: boolean): void;
	log: Record<"error" | "warn" | "info" | "debug", (text: string) => void>;
	timers: {
		setTimeout(callback: () => void, ms: number): unknown;
		clearTimeout(handle: unknown): void;
	};
};

/**
 * Keeps the objects up to date: connect, subscribe, load the state, then apply pushed changes.
 * Nothing is polled; the state is only loaded when a connection is established.
 */
export class Session {
	private readonly deps: SessionDeps;
	private keyId = "";
	private delay = FIRST_DELAY_MS;
	private timer: unknown;
	/** Number of the current attempt; anything that belongs to an earlier one is ignored */
	private attempt = 0;
	/** Messages received before the state has been loaded, undefined afterwards */
	private pending: StreamMessage[] | undefined;
	/** Time the current connection was established, undefined while there is none */
	private connectedAt: number | undefined;
	/** Reasons that are already in the log, repeating them would only flood it */
	private readonly logged = new Set<string>();

	constructor(deps: SessionDeps) {
		this.deps = deps;
	}

	async start(): Promise<void> {
		this.deps.setConnected(false);
		const keyId = KEY_FORMAT.exec(this.deps.adapterKey)?.[1];
		if (!keyId) {
			this.deps.log.error("The adapter key has an invalid format, please copy it again from OwnCircle");
			return;
		}
		this.keyId = keyId;
		await this.connect();
	}

	async stop(): Promise<void> {
		this.attempt++;
		this.deps.timers.clearTimeout(this.timer);
		this.timer = undefined;
		this.deps.setConnected(false);
		await this.deps.stream.close();
	}

	private async connect(): Promise<void> {
		const attempt = ++this.attempt;
		try {
			const { stream } = await this.load();
			if (attempt !== this.attempt) {
				return;
			}
			this.pending = [];
			this.deps.stream.connect(
				{ ...stream, password: this.deps.adapterKey, clientId: `oca-${this.keyId}` },
				{
					connected: () => void this.synchronize(attempt),
					message: payload => this.receive(attempt, payload),
					closed: error =>
						this.fail(
							attempt,
							new Error(`push connection: ${error ? this.describe(error) : "connection closed"}`),
						),
				},
			);
		} catch (error) {
			this.fail(attempt, error);
		}
	}

	private load(): Promise<AdapterState> {
		return this.deps.fetchState(this.deps.serverUrl, this.deps.adapterKey);
	}

	/** Load the state after subscribing, so that no change can get lost in between */
	private async synchronize(attempt: number): Promise<void> {
		if (attempt !== this.attempt) {
			return;
		}
		try {
			const state = await this.load();
			if (attempt !== this.attempt) {
				return;
			}
			// the writer works in the order of the calls: first the state, then what arrived meanwhile
			const written = this.deps.writer.applySnapshot(state.circle, state.members);
			this.pending?.forEach(message => this.apply(message));
			this.pending = undefined;
			await written;
			if (attempt !== this.attempt) {
				return;
			}
			this.delay = FIRST_DELAY_MS;
			this.connectedAt = Date.now();
			this.deps.setConnected(true);
			this.deps.log.info("Connected to OwnCircle");
		} catch (error) {
			this.fail(attempt, error);
		}
	}

	private receive(attempt: number, payload: string): void {
		if (attempt !== this.attempt) {
			return;
		}
		let message: unknown;
		try {
			message = JSON.parse(payload);
		} catch {
			// handled below, the parser message would quote the content
		}
		if (!isStreamMessage(message)) {
			this.deps.log.warn("Ignored an invalid message");
		} else if (this.pending) {
			this.pending.push(message);
		} else {
			this.apply(message);
		}
	}

	private apply(message: StreamMessage): void {
		const written =
			message.type === "member"
				? this.deps.writer.applyMember(message.member)
				: this.deps.writer.removeMember(message.personId);
		written.catch((error: unknown) => this.deps.log.warn(`Could not write objects: ${this.describe(error)}`));
	}

	private describe(error: unknown): string {
		return describeError(error, [this.deps.adapterKey]);
	}

	private fail(attempt: number, error: unknown): void {
		if (attempt !== this.attempt) {
			return;
		}
		this.attempt++;
		void this.deps.stream.close();
		this.deps.setConnected(false);
		if (this.connectedAt !== undefined && Date.now() - this.connectedAt >= STABLE_MS) {
			this.logged.clear();
		}
		this.connectedAt = undefined;

		let delay = this.delay;
		if (error instanceof UnauthorizedError) {
			delay = REJECTED_DELAY_MS;
			this.deps.log.error("OwnCircle: adapter key rejected, please check the settings. Next attempt in 1 hour");
		} else {
			this.delay = Math.min(delay * 2, MAX_DELAY_MS);
			const reason = this.describe(error);
			// the addresses of a server change, that does not make it a different reason
			const kind = reason.replace(/(\d{1,3}\.){3}\d{1,3}|[0-9a-f]*(:[0-9a-f]*){2,}/gi, "address");
			const level = this.logged.has(kind) ? "debug" : "info";
			this.logged.add(kind);
			this.deps.log[level](`No connection to OwnCircle (${reason}), next attempt in ${delay / 1000} s`);
		}
		this.timer = this.deps.timers.setTimeout(() => {
			this.timer = undefined;
			void this.connect();
		}, delay);
	}
}
