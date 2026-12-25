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

/** An invented person as the server reports them */
const person = (personId, name, battery) => ({
	personId,
	name,
	latitude: 1.2345,
	longitude: 6.789,
	accuracy: 12,
	place: "Office",
	distanceHome: 100,
	lastSeen: 1000,
	battery,
	sharing: true,
});

/** Wait until the check passes, then return */
async function until(check) {
	for (const end = Date.now() + 20_000; ; ) {
		try {
			return await check();
		} catch (error) {
			if (Date.now() > end) {
				throw error;
			}
			await new Promise(resolve => setTimeout(resolve, 200));
		}
	}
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

		/** A server for one circle that the test can push messages over, and the adapter settings for it */
		function circleServer(getHarness, members) {
			const circle = { members: [...members], push: undefined, env: undefined };
			let server;
			let waiting;

			before(done => {
				server = createServer((req, res) => {
					if (req.url === "/push") {
						waiting = res;
						return;
					}
					res.end(
						JSON.stringify({
							circle: { id: "c1", name: "Sample Family" },
							members: circle.members,
							stream: { host: "stream.example.com", authorizer: "auth", topic: "circle/c1" },
						}),
					);
				});
				server.listen(0, "127.0.0.1", async () => {
					const url = `http://127.0.0.1:${server.address().port}`;
					circle.env = {
						NODE_OPTIONS: `--require ${JSON.stringify(path.join(__dirname, "fake-push.js"))}`,
						OWNCIRCLE_TEST_PUSH: `${url}/push`,
					};
					await getHarness().changeAdapterConfig("owncircle", { native: { serverUrl: url, adapterKey: KEY } });
					done();
				});
			});
			after(() => {
				server.closeAllConnections();
				server.close();
			});

			circle.push = async message => {
				await until(async () => assert.ok(waiting && !waiting.writableEnded));
				waiting.end(JSON.stringify(message));
			};
			return circle;
		}

		const at = id => `owncircle.0.sample_family.${id}`;
		const history = { "history.0": { enabled: true } };

		const start = async (harness, env) => {
			await harness.startAdapterAndWait(false, env);
			await until(async () => {
				const state = await harness.states.getStateAsync("owncircle.0.info.connection");
				assert.strictEqual(state?.val, true);
			});
		};

		/** What the user adds to the objects of a person */
		const configure = async (harness, id, room) => {
			await harness.objects.extendObjectAsync(at(`${id}.battery`), { common: { custom: history } });
			await harness.objects.setObjectAsync(`enum.rooms.${room}`, {
				type: "enum",
				common: { name: room, members: [at(id), at(`${id}.place`)] },
				native: {},
			});
		};

		/** The folder of a person with their values, settings and rooms */
		const expectPerson = async (harness, { id, name, battery, room }) => {
			assert.strictEqual((await harness.objects.getObjectAsync(at(id)))?.common.name, name);
			const object = await harness.objects.getObjectAsync(at(`${id}.battery`));
			assert.deepStrictEqual(object?.common.custom, history);
			assert.strictEqual((await harness.states.getStateAsync(at(`${id}.battery`)))?.val, battery);
			const { common } = await harness.objects.getObjectAsync(`enum.rooms.${room}`);
			assert.deepStrictEqual([...common.members].sort(), [at(id), at(`${id}.place`)]);
		};

		const expectGone = async (harness, id) => {
			for (const gone of [at(id), at(`${id}.battery`)]) {
				assert.ok(!(await harness.objects.getObjectAsync(gone)), gone);
				assert.ok(!(await harness.states.getStateAsync(gone)), gone);
			}
		};

		suite("Rename while running", getHarness => {
			const circle = circleServer(getHarness, [person("p1", "Jane Doe", 80)]);

			it("moves the objects with settings, rooms and values", async function () {
				this.timeout(90_000);
				const harness = getHarness();
				await start(harness, circle.env);
				await until(async () => assert.ok(await harness.objects.getObjectAsync(at("jane_doe.sharing"))));
				await configure(harness, "jane_doe", "study");

				await circle.push({ type: "member", member: person("p1", "Jane Poe", 80) });

				const moved = { id: "jane_poe", name: "Jane Poe", battery: 80, room: "study" };
				await until(async () => {
					await expectGone(harness, "jane_doe");
					await expectPerson(harness, moved);
				});
				// js-controller must not undo the new membership later
				await new Promise(resolve => setTimeout(resolve, 1000));
				await expectPerson(harness, moved);
			});
		});

		suite("Rename while stopped", getHarness => {
			// both swapped their names while the adapter was not running
			const circle = circleServer(getHarness, [person("p1", "John Roe", 70), person("p2", "Jane Doe", 30)]);

			it("swaps the objects when the adapter starts again", async function () {
				this.timeout(90_000);
				const harness = getHarness();
				// what the adapter wrote before it was stopped
				await harness.objects.setObjectAsync("owncircle.0.sample_family", {
					type: "folder",
					common: { name: "Sample Family" },
					native: { circleId: "c1" },
				});
				for (const [id, personId, name, room] of [
					["jane_doe", "p1", "Jane Doe", "study"],
					["john_roe", "p2", "John Roe", "hall"],
				]) {
					await harness.objects.setObjectAsync(at(id), { type: "device", common: { name }, native: { personId } });
					for (const key of ["battery", "place"]) {
						await harness.objects.setObjectAsync(at(`${id}.${key}`), {
							type: "state",
							common: { name: key, role: "state", type: "mixed", read: true, write: false },
							native: {},
						});
					}
					await configure(harness, id, room);
				}
				// the user's own objects below a person, one of a type the adapter does not list as its own
				await harness.objects.setObjectAsync(at("jane_doe.note"), {
					type: "state",
					common: { name: "Note", role: "text", type: "string", read: true, write: true },
					native: {},
				});
				await harness.objects.setObjectAsync(at("jane_doe.files"), {
					type: "meta",
					common: { name: "Files", type: "meta.user" },
					native: {},
				});
				const note = { val: "hello", ack: false, ts: 1_700_000_000_000, lc: 1_600_000_000_000, q: 1 };
				await harness.states.setStateAsync(at("jane_doe.note"), note);

				await start(harness, circle.env);

				await until(async () => {
					await expectPerson(harness, { id: "john_roe", name: "John Roe", battery: 70, room: "study" });
					await expectPerson(harness, { id: "jane_doe", name: "Jane Doe", battery: 30, room: "hall" });
					const { rows } = await harness.objects.getObjectListAsync({
						startkey: at(""),
						endkey: at("\u9999"),
					});
					const folders = rows.map(row => row.id).filter(id => id.split(".").length === 4);
					assert.deepStrictEqual(folders.sort(), [at("jane_doe"), at("john_roe")]);
					// Jane Doe's own objects went with the person, who is now called John Roe
					assert.strictEqual((await harness.objects.getObjectAsync(at("john_roe.files")))?.type, "meta");
					assert.ok(!(await harness.objects.getObjectAsync(at("jane_doe.files"))));
					const { val, ack, ts, lc, q } = await harness.states.getStateAsync(at("john_roe.note"));
					assert.deepStrictEqual({ val, ack, ts, lc, q }, note);
				});
			});
		});
	},
});
