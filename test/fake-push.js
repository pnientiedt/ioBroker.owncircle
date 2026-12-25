// Preloaded into the adapter by the integration test: replaces the push connection, which needs TLS on
// port 443, by one that gets its messages from the test server.
const { EventEmitter } = require("node:events");
const Module = require("node:module");

function connect() {
	const client = new EventEmitter();
	const stopped = new AbortController();
	client.subscribe = (_topic, _options, done) => done(null);
	client.end = () => stopped.abort();

	const receive = async () => {
		while (!stopped.signal.aborted) {
			const response = await fetch(process.env.OWNCIRCLE_TEST_PUSH, { signal: stopped.signal });
			client.emit("message", "test", Buffer.from(await response.text()));
		}
	};
	setImmediate(() => {
		client.emit("connect");
		receive().catch(() => undefined);
	});
	return client;
}

const load = Module._load;
Module._load = function (request, ...rest) {
	return request === "mqtt" ? { connect } : load.call(this, request, ...rest);
};
