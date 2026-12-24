const assert = require("node:assert");
const { createServer } = require("node:http");
const path = require("node:path");
const { tests } = require("@iobroker/testing");

// invented key in the format of the interface
const KEY = `oca_0123456789abcdef_${"0".repeat(64)}`;

tests.integration(path.join(__dirname, ".."), {
	defineAdditionalTests({ suite }) {
		suite("Connection", getHarness => {
			let server;
			let serverUrl;
			let requested;

			before(done => {
				requested = new Promise(resolve => {
					server = createServer((req, res) => {
						res.writeHead(401).end();
						resolve({ url: req.url, authorization: req.headers.authorization });
					});
				});
				server.listen(0, "127.0.0.1", () => {
					serverUrl = `http://127.0.0.1:${server.address().port}`;
					done();
				});
			});
			after(() => {
				server.closeAllConnections();
				server.close();
			});

			it("asks the server with the decrypted adapter key", async function () {
				this.timeout(60_000);
				const harness = getHarness();
				await harness.changeAdapterConfig("owncircle", {
					// the harness encrypts the key like the admin interface does
					native: { serverUrl, adapterKey: KEY },
				});
				await harness.startAdapterAndWait();

				assert.deepStrictEqual(await requested, {
					url: "/v1/adapter/state",
					authorization: `Adapter ${KEY}`,
				});
				const state = await harness.states.getStateAsync("owncircle.0.info.connection");
				assert.strictEqual(state.val, false);
			});
		});
	},
});
