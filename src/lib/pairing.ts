/** Pairing with the app, as offered in the settings of the adapter. */
import { createServer } from "node:net";
import { isPrivateIpv4, pairingAddresses, type AddressProblem, type Interfaces } from "./addresses";
import { describeError } from "./describe-error";
import { PairingServer, type PairingSettings } from "./pairing-server";

export const DEFAULT_PORT = 8097;

export type PairedConfig = PairingSettings & { lanAddress: string; pairingPort: number };

export type PairingDeps = {
	interfaces(): Interfaces;
	inContainer: boolean;
	language(): Promise<string>;
	save(config: PairedConfig): Promise<unknown>;
	log: Record<"info" | "warn", (text: string) => void>;
};

/** Content of the text above the button */
export type PairingStatus = { text: string; style?: { color: string } };

type Problem = AddressProblem | "invalidPort" | "portBusy";

type Plan = { lanAddress: string; port: number } & ({ addresses: string[] } | { problem: Problem });

type Texts = Record<Problem | "ready" | "suggestion", string>;

const TEXTS: Record<"en" | "de", Texts> = {
	en: {
		ready: "Scan the code with the OwnCircle app within 5 minutes. Phone and ioBroker must be in the same network. Addresses in the code: %s",
		container:
			"ioBroker runs in a container, its own address cannot be reached by the phone. Please enter the “Address of this ioBroker in the home network” below.",
		suggestion: "This page has been opened with %s.",
		invalidAddress: "The address in the home network must be a local IPv4 address, e.g. 192.168.1.10.",
		invalidPort: "The port must be a number between 1 and 65535.",
		noAddress: "No local IPv4 address found. Please enter the “Address of this ioBroker in the home network” below.",
		portBusy: "Port %s is in use. Please choose another pairing port.",
	},
	de: {
		ready: "Scanne den Code innerhalb von 5 Minuten mit der OwnCircle-App. Handy und ioBroker müssen im selben Netz sein. Adressen im Code: %s",
		container:
			"ioBroker läuft in einem Container, seine eigene Adresse ist vom Handy aus nicht erreichbar. Bitte unten die „Adresse dieses ioBroker im Heimnetz“ eintragen.",
		suggestion: "Diese Seite wurde mit %s geöffnet.",
		invalidAddress: "Die Adresse im Heimnetz muss eine lokale IPv4-Adresse sein, z. B. 192.168.1.10.",
		invalidPort: "Der Port muss eine Zahl zwischen 1 und 65535 sein.",
		noAddress: "Keine lokale IPv4-Adresse gefunden. Bitte unten die „Adresse dieses ioBroker im Heimnetz“ eintragen.",
		portBusy: "Port %s ist belegt. Bitte einen anderen Kopplungsport wählen.",
	},
};

export class Pairing {
	private readonly deps: PairingDeps;
	private readonly server: PairingServer;
	/** Settings of the open code, saved together with what the app sends */
	private used = { lanAddress: "", pairingPort: DEFAULT_PORT };
	/** Requests are handled one after the other */
	private queue: Promise<unknown> = Promise.resolve();

	constructor(deps: PairingDeps) {
		this.deps = deps;
		this.server = new PairingServer({
			apply: async settings => {
				await deps.save({ ...settings, ...this.used });
			},
			log: deps.log,
		});
	}

	/**
	 * Open the port and return the content of the QR code.
	 *
	 * @param message - `lanAddress` and `port` as currently entered in the settings
	 * @returns empty if no pairing is possible, the status says why
	 */
	start(message: unknown): Promise<string> {
		return this.inOrder(async () => {
			const plan = this.plan(message);
			if ("problem" in plan) {
				this.deps.log.warn(`Pairing is not possible: ${TEXTS.en[plan.problem].replace("%s", String(plan.port))}`);
				return "";
			}
			try {
				const { key, port } = await this.server.open(plan.port);
				this.used = { lanAddress: plan.lanAddress, pairingPort: port };
				const addresses = plan.addresses.map(
					address => `&u=${encodeURIComponent(`http://${address}:${port}/pair`)}`,
				);
				return `owncircle://pair?v=1${addresses.join("")}&k=${key}`;
			} catch (error) {
				this.deps.log.warn(`Pairing is not possible: ${describeError(error)}`);
				return "";
			}
		});
	}

	/**
	 * What the user has to know before pressing the button.
	 *
	 * @param message - like for `start`, and `adminUrl` with the address of the settings page
	 */
	status(message: unknown): Promise<PairingStatus> {
		return this.inOrder(async () => {
			const texts = TEXTS[(await this.deps.language()) === "de" ? "de" : "en"];
			const plan = this.plan(message);
			const problem = (key: Problem, ...extra: string[]): PairingStatus => ({
				text: [texts[key].replace("%s", String(plan.port)), ...extra].join(" "),
				style: { color: "red" },
			});
			if ("problem" in plan) {
				const host = hostOf((message as { adminUrl?: unknown } | null)?.adminUrl);
				return plan.problem === "container" && isPrivateIpv4(host)
					? problem(plan.problem, texts.suggestion.replace("%s", host))
					: problem(plan.problem);
			}
			if (this.server.port !== plan.port && !(await isFree(plan.port))) {
				return problem("portBusy");
			}
			return { text: texts.ready.replace("%s", plan.addresses.join(", ")) };
		});
	}

	close(): Promise<void> {
		return this.server.close();
	}

	private plan(message: unknown): Plan {
		const input = (message ?? {}) as { lanAddress?: unknown; port?: unknown };
		const lanAddress = typeof input.lanAddress === "string" ? input.lanAddress.trim() : "";
		const unset = input.port === undefined || input.port === null || input.port === "";
		const port = unset ? DEFAULT_PORT : Number(input.port);
		if (!Number.isInteger(port) || port < 1 || port > 65535) {
			return { lanAddress, port, problem: "invalidPort" };
		}
		const environment = { interfaces: this.deps.interfaces(), inContainer: this.deps.inContainer };
		return { lanAddress, port, ...pairingAddresses(lanAddress, environment) };
	}

	private inOrder<T>(task: () => Promise<T>): Promise<T> {
		const result = this.queue.then(task);
		this.queue = result.catch(() => {});
		return result;
	}
}

function hostOf(url: unknown): string {
	try {
		return new URL(String(url)).hostname;
	} catch {
		return "";
	}
}

function isFree(port: number): Promise<boolean> {
	return new Promise(resolve => {
		const server = createServer();
		server.once("error", () => resolve(false));
		server.listen(port, "0.0.0.0", () => server.close(() => resolve(true)));
	});
}
