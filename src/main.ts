import * as utils from "@iobroker/adapter-core";
import { fetchState } from "./lib/api-client";
import { describeError } from "./lib/describe-error";
import { ObjectWriter, type AdapterPort } from "./lib/object-writer";
import { Session } from "./lib/session";
import { MqttStreamClient } from "./lib/stream-client";

type Config = { serverUrl?: string; adapterKey?: string };

class OwnCircle extends utils.Adapter {
	private session: Session | undefined;

	constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({ ...options, name: "owncircle" });
		this.on("ready", () => {
			this.onReady().catch((error: unknown) => this.log.error(`Start failed: ${describeError(error)}`));
		});
		this.on("unload", callback => {
			void Promise.resolve(this.session?.stop()).finally(callback);
		});
	}

	private async onReady(): Promise<void> {
		await this.setState("info.connection", false, true);
		// adapterKey is listed in encryptedNative and therefore already decrypted here
		const { serverUrl, adapterKey } = this.config as Config;
		if (!serverUrl || !adapterKey) {
			this.log.error("Please enter the server address and the adapter key in the settings");
			return;
		}

		const port: AdapterPort = {
			namespace: this.namespace,
			getAdapterObjectsAsync: () => this.getAdapterObjectsAsync(),
			extendObject: (id, obj) => this.extendObject(id, obj as ioBroker.PartialObject),
			setState: (id, state) => this.setState(id, state),
			delObject: (id, options) => this.delObjectAsync(id, options),
		};
		this.session = new Session({
			serverUrl,
			adapterKey,
			fetchState,
			stream: new MqttStreamClient(),
			writer: new ObjectWriter(port),
			setConnected: connected => void this.setState("info.connection", connected, true),
			log: this.log,
			timers: {
				setTimeout: (callback, ms) => this.setTimeout(callback, ms),
				clearTimeout: handle => this.clearTimeout(handle as ioBroker.Timeout),
			},
		});
		await this.session.start();
	}
}

if (require.main !== module) {
	module.exports = (options: Partial<utils.AdapterOptions>) => new OwnCircle(options);
} else {
	new OwnCircle();
}
