import { describe, expect, it } from "vitest";
import { describeError } from "./describe-error";
import { ADAPTER_KEY } from "./test-support/key";

describe("describeError", () => {
	it("keeps the message of an error", () => {
		expect(describeError(new Error("connect ECONNREFUSED 127.0.0.1:443"))).toBe(
			"connect ECONNREFUSED 127.0.0.1:443",
		);
	});

	it("adds the code that fetch only puts into the cause", () => {
		const error = new TypeError("fetch failed", { cause: Object.assign(new Error("x"), { code: "ENOTFOUND" }) });

		expect(describeError(error)).toBe("fetch failed: ENOTFOUND");
	});

	it("uses the message of the cause if it has no code", () => {
		const error = new TypeError("fetch failed", { cause: new Error("unexpected redirect") });

		expect(describeError(error)).toBe("fetch failed: unexpected redirect");
	});

	it("names the code of an error without a message", () => {
		expect(describeError(Object.assign(new AggregateError([], ""), { code: "ETIMEDOUT" }))).toBe("ETIMEDOUT");
	});

	it.each([
		["the adapter key", `Headers.append: "Adapter ${ADAPTER_KEY}" is invalid`, "0".repeat(64)],
		["a device key", `bad ocd_0123456789abcdef_${"a".repeat(64)}`, "a".repeat(64)],
		["a shortened key", "bad oca_0123456789abcdef_abc123", "abc123"],
		["a long hex value", `token ${"f".repeat(40)} expired`, "ffff"],
		["credentials in an address", "includes credentials: https://anna:geheim@owncircle.example.com/v1", "geheim"],
		["a password without user", "https://:geheim@owncircle.example.com", "geheim"],
		["coordinates", "invalid value 1.234567,-6.789 for state", "1.2345"],
		["a coordinate at the end of a sentence", "latitude was 1.2345.", "1.2345"],
		["a negative coordinate", '{"lon":-6.789}', "6.789"],
	])("masks %s", (_case, message, secret) => {
		const text = describeError(new Error(message));

		expect(text).not.toContain(secret);
		expect(text).toContain("***");
	});

	it("masks the given secrets in any format", () => {
		expect(describeError(new Error("rejected my-secret"), ["my-secret", ""])).toBe("rejected ***");
	});

	it("returns a single line of limited length", () => {
		const text = describeError(new Error(`first\nsecond ${"x".repeat(1000)}`));

		expect(text).not.toContain("\n");
		expect(text.length).toBeLessThanOrEqual(200);
	});

	it("describes something that is not an error", () => {
		expect(describeError("offline")).toBe("offline");
	});
});
