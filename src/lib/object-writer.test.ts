import { beforeEach, describe, expect, it } from "vitest";
import { ObjectWriter, type AdapterObject } from "./object-writer";
import { FakeAdapter } from "./test-support/fake-adapter";
import { member } from "./test-support/members";
import type { MemberState } from "./types";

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

	it("changes the name of the circle without changing its ID, also after a restart", async () => {
		await writer.applySnapshot(circle, [anna]);

		await new ObjectWriter(adapter).applySnapshot({ id: "c1", name: "Sippe" }, [anna]);

		expect(adapter.object("familie")?.common.name).toBe("Sippe");
		expect(adapter.object("familie.anna")).toBeDefined();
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

		expect(adapter.object("familie.annika")?.common.name).toBe("Annika");
		expect(adapter.val("familie.annika.battery")).toBe(50);
		expect(adapter.val("familie.annika.lastSeen")).toBe(2000);
	});

	it("takes the new name of a message without lastSeen and keeps the known values", async () => {
		await writer.applyMember({ ...noPosition, name: "Annika" });

		expect(adapter.object("familie.anna")).toBeUndefined();
		expect(adapter.val("familie.annika.battery")).toBe(50);
		expect(adapter.val("familie.annika.lastSeen")).toBe(2000);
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

	it("moves a renamed person to the new ID", async () => {
		await writer.applyMember({ ...anna, name: "Annika", lastSeen: 3000 });

		expect(adapter.object("familie.annika")?.common.name).toBe("Annika");
		expect(adapter.ids().filter(id => id.startsWith("familie.anna"))).toEqual([]);
		expect(adapter.stateIds().filter(id => id.startsWith("familie.anna."))).toEqual([]);
		expect(adapter.val("familie.annika.lastSeen")).toBe(3000);
	});

	it("does not rename for an outdated message", async () => {
		await writer.applyMember({ ...anna, name: "Annika", lastSeen: 1000 });

		expect(adapter.object("familie.anna")?.common.name).toBe("Anna");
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

describe("the ID follows the name", () => {
	const KEYS = ["accuracy", "battery", "distanceHome", "lastSeen", "latitude", "longitude", "place", "sharing"];
	const full = (id: string) => `owncircle.0.${id}`;

	const folders = () => adapter.ids().filter(id => id.startsWith("familie.") && id.split(".").length === 2);
	const personAt = (id: string) => adapter.object(id)?.native.personId;
	const under = (ids: string[], folder: string) => ids.filter(id => id === folder || id.startsWith(`${folder}.`));

	/** Settings and memberships the user adds to the states of a person */
	function configure(folder: string, tag: string): void {
		adapter.object(`${folder}.battery`)!.common.custom = { [tag]: { enabled: true } };
		adapter.enums.set(`enum.rooms.${tag}`, [full(folder), "other.0.lamp"]);
		adapter.enums.set(`enum.functions.${tag}`, [full(`${folder}.place`)]);
	}

	function expectConfigured(folder: string, tag: string): void {
		expect(adapter.object(`${folder}.battery`)?.common.custom).toEqual({ [tag]: { enabled: true } });
		expect([...adapter.enums.get(`enum.rooms.${tag}`)!].sort()).toEqual(["other.0.lamp", full(folder)]);
		expect(adapter.enums.get(`enum.functions.${tag}`)).toEqual([full(`${folder}.place`)]);
	}

	function expectComplete(folder: string, name: string, values = anna): void {
		expect(adapter.object(folder)).toMatchObject({ type: "device", common: { name } });
		expect(under(adapter.ids(), folder).sort()).toEqual([folder, ...KEYS.map(k => `${folder}.${k}`)]);
		expect(adapter.object(`${folder}.battery`)?.common).toMatchObject({ role: "value.battery", unit: "%" });
		expect(adapter.val(`${folder}.battery`)).toBe(values.battery);
		expect(adapter.val(`${folder}.latitude`)).toBe(values.latitude);
		expect(adapter.val(`${folder}.place`)).toBe(values.place);
	}

	beforeEach(async () => {
		await writer.applySnapshot(circle, [anna, ben]);
		configure("familie.anna", "a");
		configure("familie.ben", "b");
	});

	const renamed = { ...anna, name: "Annika" };

	it("moves settings, rooms and functions while running", async () => {
		await writer.applyMember(renamed);

		expect(folders().sort()).toEqual(["familie.annika", "familie.ben"]);
		expectComplete("familie.annika", "Annika");
		expectConfigured("familie.annika", "a");
		expectConfigured("familie.ben", "b");
		expect(under(adapter.stateIds(), "familie.anna")).toEqual([]);
	});

	it("moves them when the state is loaded after a restart, with an unchanged position", async () => {
		await new ObjectWriter(adapter).applySnapshot(circle, [renamed, ben]);

		expect(folders().sort()).toEqual(["familie.annika", "familie.ben"]);
		expectComplete("familie.annika", "Annika");
		expectConfigured("familie.annika", "a");
	});

	it("moves a person who was renamed by an earlier version", async () => {
		adapter.object("familie.anna")!.common.name = "Annika";

		await new ObjectWriter(adapter).applySnapshot(circle, [renamed, ben]);

		expect(folders().sort()).toEqual(["familie.annika", "familie.ben"]);
		expectConfigured("familie.annika", "a");
	});

	it("keeps rooms if js-controller removes the old ID from an outdated copy of them", async () => {
		adapter.staleEnums = new Map(adapter.enums);

		await writer.applyMember(renamed);

		expectConfigured("familie.annika", "a");
	});

	it("logs the old and the new ID without any location", async () => {
		await writer.applyMember(renamed);

		expect(adapter.log).toHaveLength(1);
		expect(adapter.log[0]).toContain("owncircle.0.familie.anna");
		expect(adapter.log[0]).toContain("owncircle.0.familie.annika");
		expect(adapter.log[0]).toContain("scripts");
		expect(adapter.log[0]).not.toMatch(/1\.5|2\.5|Zuhause/);
	});

	it("only changes the display name if the ID stays the same", async () => {
		await writer.applyMember({ ...anna, name: "ANNA" });

		expect(adapter.object("familie.anna")?.common.name).toBe("ANNA");
		expect(folders().sort()).toEqual(["familie.anna", "familie.ben"]);
		expect(adapter.log).toEqual([]);
	});

	it("numbers a name that is taken and does not move it without another rename", async () => {
		await writer.applyMember({ ...anna, name: "Ben" });

		expect(personAt("familie.ben_2")).toBe("p1");
		expectConfigured("familie.ben_2", "a");
		await writer.removeMember("p2");
		await new ObjectWriter(adapter).applySnapshot(circle, [{ ...anna, name: "Ben" }]);
		expect(folders()).toEqual(["familie.ben_2"]);
	});

	it("leaves a numbered person alone when the display name changes only in writing", async () => {
		await writer.applyMember({ ...anna, name: "Ben" });

		await writer.applyMember({ ...anna, name: "BEN" });

		expect(personAt("familie.ben_2")).toBe("p1");
	});

	it("removes the number with a rename from a name that ends in one", async () => {
		await writer.applyMember({ ...anna, name: "Carl 2" });
		expect(personAt("familie.carl_2")).toBe("p1");

		await writer.applyMember({ ...anna, name: "Carl" });

		expect(folders().sort()).toEqual(["familie.ben", "familie.carl"]);
	});

	const swapped = [
		{ ...anna, name: "Ben", battery: 11 },
		{ ...ben, name: "Anna", battery: 22 },
	];

	function expectSwapped(): void {
		expect(folders().sort()).toEqual(["familie.anna", "familie.ben"]);
		expect([personAt("familie.ben"), personAt("familie.anna")]).toEqual(["p1", "p2"]);
		expectComplete("familie.ben", "Ben", swapped[0]);
		expectComplete("familie.anna", "Anna", swapped[1]);
		expectConfigured("familie.ben", "a");
		expectConfigured("familie.anna", "b");
	}

	it("swaps the IDs of two persons who swapped their names", async () => {
		await new ObjectWriter(adapter).applySnapshot(circle, swapped);

		expectSwapped();
		expect(adapter.log).toHaveLength(2);
	});

	it("frees an ID for another renamed person in the same state", async () => {
		await writer.applySnapshot(circle, [renamed, { ...ben, name: "Anna" }]);

		expect(folders().sort()).toEqual(["familie.anna", "familie.annika"]);
		expectConfigured("familie.annika", "a");
		expectConfigured("familie.anna", "b");
	});

	/** Stop after every single change once, then start again */
	async function interrupted(
		run: () => Promise<void>,
		check: () => void,
		next: MemberState[],
		setup: () => Promise<void> = () => Promise.resolve(),
	): Promise<void> {
		for (let changes = 0; ; changes++) {
			adapter = new FakeAdapter();
			writer = new ObjectWriter(adapter);
			await writer.applySnapshot(circle, [anna, ben]);
			configure("familie.anna", "a");
			configure("familie.ben", "b");
			await setup();
			adapter.changesLeft = changes;
			const completed = await run().then(
				() => true,
				() => false,
			);
			adapter.changesLeft = Infinity;

			await new ObjectWriter(adapter).applySnapshot(circle, next);

			try {
				check();
			} catch (error) {
				throw new Error(`interrupted after ${changes} changes: ${String(error)}`, { cause: error });
			}
			if (completed) {
				expect(changes).toBeGreaterThan(20);
				return;
			}
		}
	}

	const checkRenamed = () => {
		expect(folders().sort()).toEqual(["familie.annika", "familie.ben"]);
		expectComplete("familie.annika", "Annika");
		expectConfigured("familie.annika", "a");
		expect(under(adapter.stateIds(), "familie.anna")).toEqual([]);
		expect(under(adapter.ids(), "familie.anna")).toEqual([]);
	};

	it("loses nothing if the adapter stops in the middle of a rename", async () => {
		await interrupted(() => writer.applyMember(renamed), checkRenamed, [renamed, ben]);
	});

	it("loses nothing if the adapter stops in the middle of a swap", async () => {
		await interrupted(() => writer.applySnapshot(circle, swapped), expectSwapped, swapped);
	});

	it("cleans up if the person got the old name back before the next start", async () => {
		await interrupted(
			() => writer.applyMember(renamed),
			() => {
				expect(folders().sort()).toEqual(["familie.anna", "familie.ben"]);
				expectComplete("familie.anna", "Anna");
				expectConfigured("familie.anna", "a");
			},
			[anna, ben],
		);
	});

	it("removes both folders of a person who left in the middle of a move", async () => {
		adapter.changesLeft = 3;
		await writer.applyMember(renamed).catch(() => undefined);
		adapter.changesLeft = Infinity;

		await writer.removeMember("p1");

		expect(folders()).toEqual(["familie.ben"]);
	});

	/** B has been renamed from Ben to Bea, but the adapter stopped when only the new folder existed */
	async function halfMoved(id: string, personId: string, name: string): Promise<void> {
		await adapter.extendObject(id, { type: "device", common: { name }, native: { personId } });
	}

	it("does not give a person the folder another one already has half of", async () => {
		await halfMoved("familie.bea", "p2", "Bea");

		await new ObjectWriter(adapter).applySnapshot(circle, [
			{ ...anna, name: "Bea" },
			{ ...ben, name: "Bea" },
		]);

		expect(folders().sort()).toEqual(["familie.bea", "familie.bea_2"]);
		expect([personAt("familie.bea_2"), personAt("familie.bea")]).toEqual(["p1", "p2"]);
		expectConfigured("familie.bea_2", "a");
		expectConfigured("familie.bea", "b");
	});

	it("ends if the first blocked person only waits for others who take each other's ID", async () => {
		const cy = member({ personId: "p3", name: "Cy" });
		await writer.applySnapshot(circle, [anna, ben, cy]);
		configure("familie.cy", "c");
		await halfMoved("familie.cid", "p3", "Cid");
		// stops a move that would go on for ever
		adapter.changesLeft = 1000;

		await new ObjectWriter(adapter).applySnapshot(circle, [
			{ ...ben, name: "Cid" },
			{ ...anna, name: "Cy" },
			{ ...cy, name: "Anna" },
		]);

		expect(folders().sort()).toEqual(["familie.anna", "familie.cid", "familie.cy"]);
		expect([personAt("familie.cid"), personAt("familie.cy"), personAt("familie.anna")]).toEqual(["p2", "p1", "p3"]);
		expectConfigured("familie.cid", "b");
		expectConfigured("familie.cy", "a");
		expectConfigured("familie.anna", "c");
	});

	const shared = () => [...adapter.enums.get("enum.rooms.all")!].sort();
	const share = () =>
		adapter.enums.set("enum.rooms.all", [full("familie.anna"), full("familie.anna.place"), full("familie.ben")]);
	const sharedAfterSwap = [full("familie.anna"), full("familie.ben"), full("familie.ben.place")];

	it("keeps both in a room they share when they swap, whatever copy js-controller removes from", async () => {
		share();
		adapter.staleEnums = new Map(adapter.enums);

		await new ObjectWriter(adapter).applySnapshot(circle, swapped);

		expectSwapped();
		expect(shared()).toEqual(sharedAfterSwap);
	});

	it("keeps both in a shared room if the adapter stops in the middle of a swap", async () => {
		await interrupted(
			() => {
				share();
				return writer.applySnapshot(circle, swapped);
			},
			() => expect(shared()).toEqual(sharedAfterSwap),
			swapped,
		);
	});

	/** Objects the user or another program created below a person */
	async function addOwnObjects(): Promise<void> {
		const own = async (id: string, type: string, common: AdapterObject["common"]) =>
			adapter.extendObject(`familie.anna.${id}`, { type, common, native: {} });
		await own("note", "state", { name: "Note", role: "text", write: true, custom: { "history.0": {} } });
		await own("extra", "channel", { name: "Extra" });
		await own("extra.flag", "state", { name: "Flag", def: false } as AdapterObject["common"]);
		await own("files", "meta", { name: "Files" });
		await adapter.setState("familie.anna.note", { val: "hello", ack: false, ts: 111, lc: 99, q: 1 });
		await adapter.setState("familie.anna.extra.flag", { val: true, ack: true, ts: 222, lc: 222, q: 0 });
		adapter.enums.set("enum.rooms.own", [full("familie.anna.note"), full("familie.anna.extra")]);
	}

	function expectOwnObjects(): void {
		expect(adapter.object("familie.annika.note")).toMatchObject({
			type: "state",
			common: { name: "Note", role: "text", write: true, custom: { "history.0": {} } },
		});
		expect(adapter.object("familie.annika.extra")).toMatchObject({ type: "channel", common: { name: "Extra" } });
		expect(adapter.object("familie.annika.files")).toMatchObject({ type: "meta", common: { name: "Files" } });
		expect(adapter.state("familie.annika.note")).toEqual({ val: "hello", ack: false, ts: 111, lc: 99, q: 1 });
		expect(adapter.state("familie.annika.extra.flag")).toEqual({ val: true, ack: true, ts: 222, lc: 222, q: 0 });
		expect([...adapter.enums.get("enum.rooms.own")!].sort()).toEqual([
			full("familie.annika.extra"),
			full("familie.annika.note"),
		]);
		expect(under(adapter.ids(), "familie.anna")).toEqual([]);
	}

	it("takes own objects below a person along, with values, their times and quality", async () => {
		await addOwnObjects();

		await writer.applyMember(renamed);

		expectOwnObjects();
	});

	it("loses no own object if the adapter stops in the middle of a rename", async () => {
		await interrupted(() => writer.applyMember(renamed), expectOwnObjects, [renamed, ben], addOwnObjects);
	});

	it("does not touch a folder that turns out to belong to someone else", async () => {
		const foreign = { type: "device", common: { name: "Other" }, native: { personId: "other" } };
		const read = adapter.getObjectsFrom.bind(adapter);
		adapter.getObjectsFrom = async id => (id === "familie.annika" ? { [id]: foreign } : read(id));

		await writer.applyMember(renamed);

		expect(adapter.object("familie.annika")).toBeUndefined();
		expect(personAt("familie.anna")).toBe("p1");
		expectConfigured("familie.anna", "a");
		expect(adapter.log).toEqual([expect.stringContaining("familie.annika")]);
	});
});
