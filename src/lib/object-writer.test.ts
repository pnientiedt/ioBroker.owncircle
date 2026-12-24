import { beforeEach, describe, expect, it } from "vitest";
import { ObjectWriter } from "./object-writer";
import { FakeAdapter } from "./test-support/fake-adapter";
import { member } from "./test-support/members";

const circle = { id: "c1", name: "Familie" };
const anna = member({ personId: "p1", name: "Anna" });
const ben = member({ personId: "p2", name: "Ben" });

let adapter: FakeAdapter;
let writer: ObjectWriter;

beforeEach(() => {
	adapter = new FakeAdapter();
	writer = new ObjectWriter(adapter);
});

describe("applySnapshot", () => {
	it("creates circle, person and read-only states", async () => {
		await writer.applySnapshot(circle, [anna]);

		expect(adapter.object("familie")).toMatchObject({ type: "folder", native: { circleId: "c1" } });
		expect(adapter.object("familie.anna")).toMatchObject({
			type: "device",
			common: { name: "Anna" },
			native: { personId: "p1" },
		});
		const expected = {
			latitude: ["value.gps.latitude", "number", undefined, anna.latitude],
			longitude: ["value.gps.longitude", "number", undefined, anna.longitude],
			accuracy: ["value.gps.accuracy", "number", "m", anna.accuracy],
			place: ["text", "string", undefined, anna.place],
			distanceHome: ["value.distance", "number", "m", anna.distanceHome],
			lastSeen: ["value.time", "number", undefined, anna.lastSeen],
			battery: ["value.battery", "number", "%", anna.battery],
			sharing: ["indicator", "boolean", undefined, anna.sharing],
		} as const;
		for (const [key, [role, type, unit, value]] of Object.entries(expected)) {
			const object = adapter.object(`familie.anna.${key}`);
			expect(object?.type, key).toBe("state");
			expect(object?.common, key).toMatchObject({ role, type, read: true, write: false });
			expect(object?.common.unit, key).toBe(unit);
			expect(adapter.state(`familie.anna.${key}`), key).toEqual({ val: value, ack: true });
		}
	});

	it("writes no place as empty text and no distance as null", async () => {
		await writer.applySnapshot(circle, [{ ...anna, place: null, distanceHome: null }]);

		expect(adapter.val("familie.anna.place")).toBe("");
		expect(adapter.val("familie.anna.distanceHome")).toBeNull();
	});

	it("writes null values for a person without a position", async () => {
		await writer.applySnapshot(circle, [
			member({
				personId: "p1",
				name: "Anna",
				latitude: null,
				longitude: null,
				accuracy: null,
				place: null,
				distanceHome: null,
				lastSeen: null,
				battery: null,
				sharing: false,
			}),
		]);

		for (const key of ["latitude", "longitude", "accuracy", "distanceHome", "lastSeen", "battery"]) {
			expect(adapter.val(`familie.anna.${key}`), key).toBeNull();
		}
		expect(adapter.val("familie.anna.sharing")).toBe(false);
	});

	it("keeps persons with equal or unusable names apart", async () => {
		await writer.applySnapshot(circle, [
			anna,
			member({ personId: "p3", name: "Anna" }),
			member({ personId: "p4", name: "🙂" }),
			member({ personId: "p5", name: "🚀" }),
		]);

		expect(adapter.object("familie.anna")?.native.personId).toBe("p1");
		expect(adapter.object("familie.anna_2")?.native.personId).toBe("p3");
		expect(adapter.object("familie.person")?.native.personId).toBe("p4");
		expect(adapter.object("familie.person_2")?.native.personId).toBe("p5");
	});

	it("keeps the ID and changes the name after a rename, also after a restart", async () => {
		await writer.applySnapshot(circle, [anna]);

		await new ObjectWriter(adapter).applySnapshot({ id: "c1", name: "Sippe" }, [{ ...anna, name: "Anna B." }]);

		expect(adapter.object("familie")?.common.name).toBe("Sippe");
		expect(adapter.object("familie.anna")?.common.name).toBe("Anna B.");
		expect(adapter.ids().filter(id => id.startsWith("familie.") && id.split(".").length === 2)).toEqual(["familie.anna"]);
	});

	it("does not use the ID of the info channel for a circle", async () => {
		await writer.applySnapshot({ id: "c1", name: "Info" }, [anna]);

		expect(adapter.object("info_2")?.native.circleId).toBe("c1");
		expect(adapter.object("info")?.type).toBe("channel");
	});

	it("removes persons who are no longer in the circle", async () => {
		await writer.applySnapshot(circle, [anna, ben]);

		await writer.applySnapshot(circle, [ben]);

		expect(adapter.ids().filter(id => id.startsWith("familie.anna"))).toEqual([]);
		expect(adapter.stateIds().filter(id => id.startsWith("familie.anna"))).toEqual([]);
		expect(adapter.object("familie.ben")).toBeDefined();
	});

	it("removes the objects of an earlier circle", async () => {
		await writer.applySnapshot(circle, [anna]);

		await writer.applySnapshot({ id: "c2", name: "Verein" }, [anna]);

		expect(adapter.ids().filter(id => id.startsWith("familie"))).toEqual([]);
		expect(adapter.object("verein.anna")).toBeDefined();
		expect(adapter.object("info.connection")).toBeDefined();
	});

	it("keeps settings the user added to a state", async () => {
		await writer.applySnapshot(circle, [anna]);
		adapter.object("familie.anna.battery")!.common.custom = { "history.0": { enabled: true } };

		await writer.applySnapshot(circle, [anna]);

		expect(adapter.object("familie.anna.battery")?.common.custom).toEqual({ "history.0": { enabled: true } });
	});
});

describe("applyMember", () => {
	beforeEach(() => writer.applySnapshot(circle, [{ ...anna, lastSeen: 2000, battery: 50 }]));

	it("writes a newer message", async () => {
		await writer.applyMember({ ...anna, lastSeen: 3000, battery: 40 });

		expect(adapter.val("familie.anna.battery")).toBe(40);
		expect(adapter.val("familie.anna.lastSeen")).toBe(3000);
	});

	it("discards an older message", async () => {
		await writer.applyMember({ ...anna, lastSeen: 1000, battery: 10 });

		expect(adapter.val("familie.anna.battery")).toBe(50);
		expect(adapter.val("familie.anna.lastSeen")).toBe(2000);
	});

	it("accepts a message with the same lastSeen, for example after home moved", async () => {
		await writer.applyMember({ ...anna, lastSeen: 2000, distanceHome: 1234 });

		expect(adapter.val("familie.anna.distanceHome")).toBe(1234);
	});

	it("does not let an older snapshot overwrite a newer value", async () => {
		await writer.applySnapshot(circle, [{ ...anna, lastSeen: 1000, battery: 10 }]);

		expect(adapter.val("familie.anna.battery")).toBe(50);
	});

	it("discards in order when calls overlap", async () => {
		await Promise.all([
			writer.applyMember({ ...anna, lastSeen: 4000, battery: 30 }),
			writer.applyMember({ ...anna, lastSeen: 3000, battery: 20 }),
		]);

		expect(adapter.val("familie.anna.battery")).toBe(30);
	});

	const noPosition = {
		...anna,
		latitude: null,
		longitude: null,
		accuracy: null,
		place: null,
		distanceHome: null,
		lastSeen: null,
		battery: null,
		sharing: false,
	};

	it("does not let a message without lastSeen overwrite known values", async () => {
		await writer.applyMember(noPosition);

		expect(adapter.val("familie.anna.latitude")).toBe(anna.latitude);
		expect(adapter.val("familie.anna.battery")).toBe(50);
		expect(adapter.val("familie.anna.lastSeen")).toBe(2000);
		expect(adapter.val("familie.anna.sharing")).toBe(true);
	});

	it("still discards an older message after one without lastSeen", async () => {
		await writer.applyMember(noPosition);

		await writer.applyMember({ ...anna, lastSeen: 1000, battery: 10 });

		expect(adapter.val("familie.anna.battery")).toBe(50);
	});

	it("clears the values if the loaded state has no position", async () => {
		await writer.applySnapshot(circle, [noPosition]);

		for (const key of ["latitude", "longitude", "accuracy", "distanceHome", "lastSeen", "battery"]) {
			expect(adapter.val(`familie.anna.${key}`), key).toBeNull();
		}
		expect(adapter.val("familie.anna.sharing")).toBe(false);
	});

	it("takes the name of the loaded state even if its position is older", async () => {
		await writer.applySnapshot(circle, [{ ...anna, name: "Annika", lastSeen: 1000, battery: 10 }]);

		expect(adapter.object("familie.anna")?.common.name).toBe("Annika");
		expect(adapter.val("familie.anna.battery")).toBe(50);
	});

	it("accepts a message without lastSeen after the person rejoined", async () => {
		await writer.removeMember("p1");

		await writer.applyMember(noPosition);

		expect(adapter.val("familie.anna.lastSeen")).toBeNull();
	});

	it("adds a person who joined", async () => {
		await writer.applyMember(ben);

		expect(adapter.object("familie.ben")?.native.personId).toBe("p2");
		expect(adapter.val("familie.ben.battery")).toBe(ben.battery);
	});

	it("renames without changing the ID", async () => {
		await writer.applyMember({ ...anna, name: "Annika", lastSeen: 3000 });

		expect(adapter.object("familie.anna")?.common.name).toBe("Annika");
		expect(adapter.object("familie.annika")).toBeUndefined();
	});

	it("does not rewrite objects for every position", async () => {
		const before = adapter.objectWrites;

		await writer.applyMember({ ...anna, lastSeen: 3000 });

		expect(adapter.objectWrites).toBe(before);
	});
});

describe("removeMember", () => {
	it("deletes the person with all states", async () => {
		await writer.applySnapshot(circle, [anna, ben]);

		await writer.removeMember("p1");

		expect(adapter.ids().filter(id => id.startsWith("familie.anna"))).toEqual([]);
		expect(adapter.stateIds().filter(id => id.startsWith("familie.anna"))).toEqual([]);
		expect(adapter.object("familie.ben")).toBeDefined();
	});

	it("ignores an unknown person", async () => {
		await writer.applySnapshot(circle, [anna]);

		await writer.removeMember("nobody");

		expect(adapter.object("familie.anna")).toBeDefined();
	});

	it("accepts an older lastSeen after the person rejoined", async () => {
		await writer.applySnapshot(circle, [{ ...anna, lastSeen: 2000 }]);
		await writer.removeMember("p1");

		await writer.applyMember({ ...anna, lastSeen: 1000 });

		expect(adapter.val("familie.anna.lastSeen")).toBe(1000);
	});
});
