import type { AdapterState } from "./types";
import { isAdapterState } from "./validate";

/** The server does not accept the adapter key. */
export class UnauthorizedError extends Error {
	constructor() {
		super("adapter key rejected");
	}
}

const LOCAL_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

/**
 * Load the current state of the circle the key belongs to.
 *
 * @param serverUrl - base address of the OwnCircle server
 * @param key - adapter key
 * @param timeoutMs - time limit for the whole request
 */
export async function fetchState(serverUrl: string, key: string, timeoutMs = 15_000): Promise<AdapterState> {
	const url = new URL(`${serverUrl.trim().replace(/\/+$/, "")}/v1/adapter/state`);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && LOCAL_HOSTS.includes(url.hostname))) {
		throw new Error("the server address must start with https://");
	}

	const response = await fetch(url, {
		headers: { authorization: `Adapter ${key}` },
		redirect: "error",
		signal: AbortSignal.timeout(timeoutMs),
	});
	if (response.status === 401) {
		throw new UnauthorizedError();
	}
	if (!response.ok) {
		throw new Error(`the server answered with HTTP ${response.status}`);
	}

	// parser messages quote the input, which may contain locations, so they are not passed on
	const body: unknown = await response.json().catch(() => undefined);
	if (!isAdapterState(body)) {
		throw new Error("invalid response from the server");
	}
	return body;
}
