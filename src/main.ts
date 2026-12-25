import * as utils from "@iobroker/adapter-core";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { isContainer } from "./lib/addresses";
import { fetchState } from "./lib/api-client";
import { describeError } from "./lib/describe-error";
import { ObjectWriter, type AdapterObject, type AdapterPort } from "./lib/object-writer";
import { Pairing } from "./lib/pairing";
import { Session } from "./lib/session";
import { MqttStreamClient } from "./lib/stream-client";

type Config = { serverUrl?: string; adapterKey?: string };

class OwnCircle extends utils.Adapter {
	private session: Session | undefined;
	private readonly pairing: Pairing;

	constructor(options: Partial<utils.AdapterOptions> = {}) {
		super({ ...options, name: "owncircle" });
		this.pairing = new Pairing({
			interfaces: () => networkInterfaces(),
			inContainer: isContainer(existsSync),
			language: async () => (await this.getForeignObjectAsync("system.config"))?.common.language ?? "en",
			// encrypts the key like the admin interface does, ioBroker then restarts the instance
			save: config => this.updateConfig(config),
			// this.log only exists once the adapter is ready
			log: { info: text => this.log.info(text), warn: text => this.log.warn(text) },
		});
		this.on("message", message => {
			this.onMessage(message).catch((error: unknown) => this.log.warn(`Pairing: ${describeError(error)}`));
		});
		this.on("ready", () => {
			this.onReady().catch((error: unknown) => this.log.error(`Start failed: ${describeError(error)}`));
		});
		this.on("unload", callback => {
			void Promise.all([this.session?.stop(), this.pairing.close()]).finally(callback);
		});
	}

	/** Requests of the settings page */
	private async onMessage({ command, message, from, callback }: ioBroker.Message): Promise<void> {
		if (!callback) {
			return;
		}
		if (command === "pairingStart") {
			this.sendTo(from, command, await this.pairing.start(message), callback);
		} else if (command === "pairingStatus") {
			this.sendTo(from, command, await this.pairing.status(message), callback);
		}
	}

	private async onReady(): Promise<void> {
		await this.setState("info.connection", false, true);
		// adapterKey is listed in encryptedNative and therefore already decrypted here
		const { serverUrl, adapterKey } = this.config as Config;
		if (!serverUrl || !adapterKey) {
			this.log.error("Please pair the adapter with the app or enter server address and adapter key in the settings");
			return;
		}

		const port: AdapterPort = {
			namespace: this.namespace,
			getAdapterObjectsAsync: () => this.getAdapterObjectsAsync(),
			extendObject: (id, obj) => this.extendObject(id, obj as ioBroker.PartialObject),
			setState: (id, state) => this.setState(id, state as ioBroker.SettableState),
			delObject: (id, options) => this.delObjectAsync(id, options),
			getState: id => this.getStateAsync(id),
			getObjectsFrom: async id => {
				const full = `${this.namespace}.${id}`;
				const { rows } = await this.getObjectListAsync({ startkey: full, endkey: `${full}.\u9999` });
				const found = rows.filter(row => row.id === full || row.id.startsWith(`${full}.`));
				return Object.fromEntries(
					found.map(row => [row.id.slice(this.namespace.length + 1), row.value as unknown as AdapterObject]),
				);
			},
			getEnums: async () => {
				const enums = await this.getForeignObjectsAsync("enum.*", "enum");
				return Object.fromEntries(
					Object.entries(enums).map(([id, object]) => [id, object.common.members ?? []]),
				);
			},
			setEnumMembers: (id, members) => this.extendForeignObjectAsync(id, { common: { members } }),
			info: text => this.log.info(text),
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
