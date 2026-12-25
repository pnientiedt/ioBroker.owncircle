/** Which addresses of this ioBroker the phone can use in the home network. */
import { isIPv4 } from "node:net";

export type Interfaces = Record<string, { address: string; family: string; internal: boolean }[] | undefined>;

export type AddressProblem = "invalidAddress" | "container" | "noAddress";

/** Networks that only exist on the host itself: Docker and virtual machines */
const VIRTUAL = /^(docker|br-|veth|virbr)/;

const CONTAINER_MARKERS = ["/.dockerenv", "/run/.containerenv", "/opt/scripts/.docker_config/.thisisdocker"];

export function isPrivateIpv4(address: string): boolean {
	if (!isIPv4(address)) {
		return false;
	}
	const [first, second] = address.split(".").map(Number);
	return first === 10 || (first === 172 && second >= 16 && second <= 31) || (first === 192 && second === 168);
}

/**
 * Whether a connection comes from this host or the local network. Behind a Docker port mapping this may be
 * the address of the gateway, which is a private one as well.
 *
 * @param address - remote address of the connection, IPv4 may be given as mapped IPv6
 */
export function isLocalSource(address: string | undefined): boolean {
	const plain = address?.replace(/^::ffff:/i, "") ?? "";
	return plain === "::1" || (isIPv4(plain) && plain.startsWith("127.")) || isPrivateIpv4(plain);
}

export function localAddresses(interfaces: Interfaces): string[] {
	return Object.entries(interfaces)
		.filter(([name]) => !VIRTUAL.test(name))
		.flatMap(([, entries]) => entries ?? [])
		.filter(entry => entry.family === "IPv4" && !entry.internal && isPrivateIpv4(entry.address))
		.map(entry => entry.address);
}

/**
 * Whether the process runs in a container.
 *
 * @param exists - check whether a file exists
 */
export function isContainer(exists: (path: string) => boolean): boolean {
	return CONTAINER_MARKERS.some(path => exists(path));
}

/**
 * The addresses for the QR code.
 *
 * @param configured - the address from the settings, may be empty
 * @param environment - what is known about this host
 * @param environment.interfaces - network interfaces of this process
 * @param environment.inContainer - in a container these are not reachable from outside
 */
export function pairingAddresses(
	configured: string,
	environment: { interfaces: Interfaces; inContainer: boolean },
): { addresses: string[] } | { problem: AddressProblem } {
	const address = configured.trim();
	if (address) {
		return isPrivateIpv4(address) ? { addresses: [address] } : { problem: "invalidAddress" };
	}
	if (environment.inContainer) {
		return { problem: "container" };
	}
	const addresses = localAddresses(environment.interfaces);
	return addresses.length ? { addresses } : { problem: "noAddress" };
}
