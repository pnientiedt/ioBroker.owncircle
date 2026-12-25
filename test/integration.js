const assert = require("node:assert");
const { createCipheriv, createDecipheriv, randomBytes } = require("node:crypto");
const { createServer } = require("node:http");
const { createServer: createTcpServer } = require("node:net");
const path = require("node:path");
const { tests } = require("@iobroker/testing");

// invented key in the format of the interface
const KEY = `oca_0123456789abcdef_${"0".repeat(64)}`;

/** What the app sends during the pairing */
function seal(k, value) {
	const nonce = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", Buffer.from(k, "base64url"), nonce);
	cipher.setAAD(Buffer.from("owncircle-pair-v1"));
	const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
	return Buffer.concat([nonce, encrypted, cipher.getAuthTag()]).toString("base64url");
}

/** Reverses the encryption of js-controller for values in the instance configuration */
function decrypt(secret, value) {
	const [method, iv, data] = value.split(":");
	assert.strictEqual(method, "$/aes-192-cbc");
	const decipher = createDecipheriv("aes-192-cbc", Buffer.from(secret, "hex"), Buffer.from(iv, "hex"));
	return Buffer.concat([decipher.update(Buffer.from(data, "hex")), decipher.final()]).toString();
}

const freePort = () =>
	new Promise(resolve => {
		const server = createTcpServer().listen(0, () => {
			const { port } = server.address();
			server.close(() => resolve(port));
		});
	});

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

		suite("Pairing", getHarness => {
			const send = (harness, command, message) =>
				new Promise(resolve => harness.sendTo("owncircle.0", command, message, resolve));

			it("hands over the settings with an empty configuration", async function () {
				this.timeout(60_000);
				const harness = getHarness();
				await harness.changeAdapterConfig("owncircle", { native: { serverUrl: "", adapterKey: "" } });
				await harness.startAdapterAndWait();
				await harness.enableSendTo();
				const port = await freePort();

				const uri = new URL(await send(harness, "pairingStart", { lanAddress: "192.168.0.2", port }));
				assert.strictEqual(uri.searchParams.get("u"), `http://192.168.0.2:${port}/pair`);

				const response = await fetch(`http://127.0.0.1:${port}/pair`, {
					method: "POST",
					headers: { "content-type": "text/plain" },
					body: seal(uri.searchParams.get("k"), { serverUrl: "https://owncircle.example.com", key: KEY }),
				});
				assert.strictEqual(response.status, 204);

				const { native } = await harness.objects.getObjectAsync("system.adapter.owncircle.0");
				assert.strictEqual(native.serverUrl, "https://owncircle.example.com");
				assert.strictEqual(native.lanAddress, "192.168.0.2");
				assert.strictEqual(native.pairingPort, port);
				// stored encrypted, like a key that has been entered by hand
				const config = await harness.objects.getObjectAsync("system.config");
				assert.notStrictEqual(native.adapterKey, KEY);
				assert.strictEqual(decrypt(config.native.secret, native.adapterKey), KEY);

				await assert.rejects(fetch(`http://127.0.0.1:${port}/pair`, { method: "POST" }), /fetch failed/);
			});
		});
	},
});
