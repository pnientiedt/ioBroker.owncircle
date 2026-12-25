const assert = require("node:assert");
const path = require("node:path");
const { tests } = require("@iobroker/testing");

tests.packageFiles(path.join(__dirname, ".."));

describe("npm package", () => {
	const { execSync } = require("node:child_process");

	it("contains only what the adapter needs", function () {
		this.timeout(60_000);
		const [{ files }] = JSON.parse(
			execSync("npm pack --dry-run --json --ignore-scripts", { cwd: path.join(__dirname, ".."), encoding: "utf8" }),
		);
		const names = files.map(file => file.path);

		assert.ok(names.includes("build/main.js"));
		const expected = /^(admin\/[^/]+\.(json|png)|build\/.+\.js|io-package\.json|package\.json|LICENSE|README\.md)$/;
		assert.deepStrictEqual(
			names.filter(name => !expected.test(name) || name.includes(".test.")),
			[],
		);
	});
});
