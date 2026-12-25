import { describe, expect, it } from "vitest";
import { isContainer, isLocalSource, isPrivateIpv4, localAddresses, pairingAddresses, type Interfaces } from "./addresses";

const ipv4 = (address: string, internal = false): { address: string; family: string; internal: boolean } => ({
	address,
	family: "IPv4",
	internal,
});

const INTERFACES: Interfaces = {
	lo: [ipv4("127.0.0.1", true)],
	eth0: [ipv4("192.168.0.2"), { address: "fe80::1", family: "IPv6", internal: false }],
	wlan0: [ipv4("10.0.0.2")],
	br0: [ipv4("172.20.0.2")],
	docker0: [ipv4("172.17.0.1")],
	"br-0123456789ab": [ipv4("172.18.0.1")],
	veth1: [ipv4("172.19.0.1")],
	virbr0: [ipv4("192.168.122.1")],
	public: [ipv4("203.0.113.5")],
	linklocal: [ipv4("169.254.1.1")],
};

describe("isPrivateIpv4", () => {
	it.each(["10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.1"])("accepts %s", address => {
		expect(isPrivateIpv4(address)).toBe(true);
	});

	it.each([
		"",
		"127.0.0.1",
		"0.0.0.0",
		"172.15.0.1",
		"172.32.0.1",
		"192.169.0.1",
		"8.8.8.8",
		"192.168.1",
		"192.168.1.256",
		"192.168.01.1",
		"192.168.1.1:80",
		"iobroker.local",
		"fd00::1",
	])("refuses %j", address => {
		expect(isPrivateIpv4(address)).toBe(false);
	});
});

describe("isLocalSource", () => {
	it.each(["192.168.0.2", "10.0.0.2", "172.17.0.1", "127.0.0.1", "::1", "::ffff:192.168.0.2", "::ffff:127.0.0.1"])(
		"accepts %s",
		address => {
			expect(isLocalSource(address)).toBe(true);
		},
	);

	it.each([undefined, "", "8.8.8.8", "::ffff:8.8.8.8", "169.254.1.1", "2001:db8::1", "fe80::1"])(
		"refuses %j",
		address => {
			expect(isLocalSource(address)).toBe(false);
		},
	);
});

describe("localAddresses", () => {
	it("takes private IPv4 addresses and leaves out virtual networks of the host", () => {
		expect(localAddresses(INTERFACES)).toEqual(["192.168.0.2", "10.0.0.2", "172.20.0.2"]);
	});
});

describe("isContainer", () => {
	it.each(["/.dockerenv", "/run/.containerenv", "/opt/scripts/.docker_config/.thisisdocker"])(
		"recognizes %s",
		marker => {
			expect(isContainer(path => path === marker)).toBe(true);
		},
	);

	it("is false without a marker", () => {
		expect(isContainer(() => false)).toBe(false);
	});
});

describe("pairingAddresses", () => {
	const inside = { interfaces: { eth0: [ipv4("172.17.0.2")] }, inContainer: true };
	const outside = { interfaces: INTERFACES, inContainer: false };

	it.each([inside, outside])("uses exactly the configured address (container: $inContainer)", environment => {
		expect(pairingAddresses(" 192.168.0.9 ", environment)).toEqual({ addresses: ["192.168.0.9"] });
	});

	it("uses the own addresses when nothing is configured", () => {
		expect(pairingAddresses("", outside)).toEqual({ addresses: ["192.168.0.2", "10.0.0.2", "172.20.0.2"] });
	});

	it("reports a container without a configured address", () => {
		expect(pairingAddresses("", inside)).toEqual({ problem: "container" });
	});

	it.each(["8.8.8.8", "iobroker.local", "http://192.168.0.2"])("refuses the configured %j", value => {
		expect(pairingAddresses(value, outside)).toEqual({ problem: "invalidAddress" });
	});

	it("reports that there is no local address", () => {
		expect(pairingAddresses("", { interfaces: {}, inContainer: false })).toEqual({ problem: "noAddress" });
	});
});
