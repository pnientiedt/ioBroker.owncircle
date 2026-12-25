import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_PORT } from "./pairing";

type Item = { type: string; command?: string; jsonData?: string; sendFirstByClick?: Record<string, string> };

const read = (file: string): unknown => JSON.parse(readFileSync(join(__dirname, "../..", file), "utf8"));
const { items } = read("admin/jsonConfig.json") as { items: Record<string, Item> };
const io = read("io-package.json") as {
	common: {
		messagebox?: boolean;
		globalDependencies: Record<string, string>[];
		news: Record<string, Record<string, string>>;
		version: string;
	};
	native: Record<string, unknown>;
};

/** The admin interface evaluates `jsonData` as a template literal */
function sent(item: Item, data: Record<string, unknown>, href = "http://192.168.0.9:8081/#tab"): unknown {
	// eslint-disable-next-line @typescript-eslint/no-implied-eval
	const evaluate = new Function("data", "_href", `return \`${item.jsonData}\``) as (...args: unknown[]) => string;
	return JSON.parse(evaluate(data, href));
}

const button = items._pairingCode;
const status = items._pairingStatus;

describe("settings page", () => {
	it("offers a button that shows the code of the instance as a QR code", () => {
		expect(button).toMatchObject({ type: "qrCodeSendTo", command: "pairingStart" });
		expect(button.sendFirstByClick?.de).toBe("Mit App koppeln");
		expect(status).toMatchObject({ type: "textSendTo", command: "pairingStatus" });
		expect(io.common.messagebox).toBe(true);
	});

	it("requires an admin that can show the page", () => {
		// qrCodeSendTo and `_href` in `jsonData` are both available from 7.8.25 on
		expect(io.common.globalDependencies).toContainEqual({ admin: ">=7.8.25" });
		expect(io.common.news[io.common.version].en).toContain("7.8.25");
		expect(io.common.news[io.common.version].de).toContain("7.8.25");
	});

	it("sends the values as entered, also before they are saved", () => {
		const data = { lanAddress: "192.168.0.9", pairingPort: 9000 };
		expect(sent(button, data)).toEqual({ lanAddress: "192.168.0.9", port: "9000" });
		expect(sent(status, data)).toEqual({
			lanAddress: "192.168.0.9",
			port: "9000",
			adminUrl: "http://192.168.0.9:8081/#tab",
		});
	});

	it("works with an empty configuration", () => {
		expect(sent(button, {})).toEqual({ lanAddress: "", port: "" });
	});

	it("does not break on quotes and backslashes", () => {
		expect(sent(button, { lanAddress: 'a"b\\' })).toMatchObject({ lanAddress: "a?b?" });
	});

	it("has the port as default and keeps manual input", () => {
		expect(io.native).toMatchObject({ serverUrl: "", adapterKey: "", lanAddress: "", pairingPort: DEFAULT_PORT });
		expect(DEFAULT_PORT).toBe(8097);
		expect(items.serverUrl.type).toBe("text");
		expect(items.adapterKey.type).toBe("password");
	});
});
