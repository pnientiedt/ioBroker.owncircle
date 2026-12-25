/** The values the app hands over during the pairing. */
import { createDecipheriv } from "node:crypto";
import { KEY_FORMAT } from "./session";

export type PairingSettings = { serverUrl: string; adapterKey: string };

const AAD = "owncircle-pair-v1";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const MAX_URL_LENGTH = 500;

/**
 * Decrypt and check a request body: base64url of `nonce || ciphertext || tag`, AES-256-GCM.
 *
 * @param key - one-time key of the pairing
 * @param body - request body
 * @returns the settings, or undefined if the body is not usable
 */
export function openPairingBody(key: Buffer, body: string): PairingSettings | undefined {
	if (!/^[A-Za-z0-9_-]+$/.test(body)) {
		return;
	}
	const data = Buffer.from(body, "base64url");
	if (data.length <= NONCE_BYTES + TAG_BYTES) {
		return;
	}
	let value: unknown;
	try {
		const decipher = createDecipheriv("aes-256-gcm", key, data.subarray(0, NONCE_BYTES), {
			authTagLength: TAG_BYTES,
		});
		decipher.setAAD(Buffer.from(AAD));
		decipher.setAuthTag(data.subarray(-TAG_BYTES));
		const text = Buffer.concat([decipher.update(data.subarray(NONCE_BYTES, -TAG_BYTES)), decipher.final()]);
		value = JSON.parse(text.toString("utf8"));
	} catch {
		// the message of the parser would quote the content
		return;
	}

	const { serverUrl, key: adapterKey } = (value ?? {}) as { serverUrl?: unknown; key?: unknown };
	if (typeof serverUrl !== "string" || typeof adapterKey !== "string" || !KEY_FORMAT.test(adapterKey)) {
		return;
	}
	return isServerUrl(serverUrl) ? { serverUrl: serverUrl.replace(/\/+$/, ""), adapterKey } : undefined;
}

/** An https address without anything that does not belong to the base address of a server */
function isServerUrl(value: string): boolean {
	if (value.length > MAX_URL_LENGTH || !/^https:\/\/[^\s?#]+$/.test(value)) {
		return false;
	}
	try {
		const url = new URL(value);
		return !url.username && !url.password;
	} catch {
		return false;
	}
}
