/** Turns errors into text for the log. The log never contains keys, credentials or locations. */

const MAX_LENGTH = 200;

/** What must not appear in the log, whatever the error message looks like */
const CONFIDENTIAL = [
	/oc[ad]_\w+/gi, // keys of OwnCircle, also shortened ones
	/[0-9a-f]{32,}/gi,
	/(?<=\/\/)[^\s/]+(?=@)/g, // user and password in an address
	/(?<![\d.])-?\d{1,3}\.\d+(?!\.?\d)/g, // coordinates, but not IP addresses
];

/**
 * The reason of an error in one line.
 *
 * @param error - whatever was thrown
 * @param secrets - values that are masked in addition to the general patterns
 */
export function describeError(error: unknown, secrets: string[] = []): string {
	let text = reason(error);
	for (const secret of secrets.filter(Boolean)) {
		text = text.replaceAll(secret, "***");
	}
	for (const pattern of CONFIDENTIAL) {
		text = text.replace(pattern, "***");
	}
	return text.replace(/\s+/g, " ").slice(0, MAX_LENGTH);
}

/** Message and code; fetch only puts the reason into the cause */
function reason(error: unknown): string {
	if (!(error instanceof Error)) {
		return String(error);
	}
	const cause = error.cause as { code?: unknown; message?: unknown } | undefined;
	const code = (error as { code?: unknown }).code ?? cause?.code;
	const detail = typeof code === "string" ? code : typeof cause?.message === "string" ? cause.message : "";
	const message = error.message || error.name;
	if (!error.message && detail) {
		return detail;
	}
	return detail && !message.includes(detail) ? `${message}: ${detail}` : message;
}
