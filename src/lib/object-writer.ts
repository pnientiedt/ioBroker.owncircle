import { toObjectId } from "./object-ids";
import type { Circle, MemberState } from "./types";

export type StateValue = string | number | boolean | null;

export type AdapterObject = {
	type: string;
	common: { name?: unknown; unit?: unknown; custom?: unknown; role?: unknown; type?: unknown; read?: boolean; write?: boolean };
	native: { circleId?: string; personId?: string };
};

/** The parts of the adapter that are used to write objects. IDs passed in are relative to the namespace. */
export interface AdapterPort {
	readonly namespace: string;
	getAdapterObjectsAsync(): Promise<Record<string, AdapterObject>>;
	extendObject(id: string, obj: AdapterObject): Promise<unknown>;
	setState(id: string, state: { val: StateValue; ack: boolean }): Promise<unknown>;
	delObject(id: string, options: { recursive: boolean }): Promise<unknown>;
	getState(id: string): Promise<{ val: StateValue; ack: boolean } | null | undefined>;
	/** Members of all enums (rooms, functions, ...) by enum ID, the members are full IDs */
	getEnums(): Promise<Record<string, string[]>>;
	setEnumMembers(id: string, members: string[]): Promise<unknown>;
	info(text: string): void;
}

type StateKey = Exclude<keyof MemberState, "personId" | "name">;

type StateDefinition = { name: { en: string; de: string }; role: string; type: string; unit?: string };

const STATES: Record<StateKey, StateDefinition> = {
	latitude: { name: { en: "Latitude", de: "Breitengrad" }, role: "value.gps.latitude", type: "number" },
	longitude: { name: { en: "Longitude", de: "Längengrad" }, role: "value.gps.longitude", type: "number" },
	accuracy: { name: { en: "Accuracy", de: "Genauigkeit" }, role: "value.gps.accuracy", type: "number", unit: "m" },
	place: { name: { en: "Place", de: "Ort" }, role: "text", type: "string" },
	distanceHome: {
		name: { en: "Distance from home", de: "Entfernung von zuhause" },
		role: "value.distance",
		type: "number",
		unit: "m",
	},
	lastSeen: { name: { en: "Last report", de: "Letzte Meldung" }, role: "value.time", type: "number" },
	battery: { name: { en: "Battery", de: "Akkustand" }, role: "value.battery", type: "number", unit: "%" },
	sharing: { name: { en: "Sharing location", de: "Standort teilen" }, role: "indicator", type: "boolean" },
};

/** IDs next to the circle folders that are used by the adapter itself */
const RESERVED_IDS = ["info"];

type Objects = Map<string, AdapterObject>;

/** A person whose objects have to go from one or more folders to another one */
type Move = { member: MemberState; sources: string[]; target: string; from: string };

/** Maps the members of a circle to ioBroker objects. Calls are executed one after another. */
export class ObjectWriter {
	private readonly adapter: AdapterPort;
	private readonly lastSeen = new Map<string, number>();
	private queue: Promise<unknown> = Promise.resolve();

	constructor(adapter: AdapterPort) {
		this.adapter = adapter;
	}

	/** Write the complete state of the circle and delete everyone and everything that is not part of it. */
	applySnapshot(circle: Circle, members: MemberState[]): Promise<void> {
		return this.enqueue(async () => {
			const objects = await this.readObjects();
			const present = new Set(members.map(m => m.personId));

			for (const [id, object] of objects) {
				const otherCircle = object.native.circleId !== undefined && object.native.circleId !== circle.id;
				const gone = object.native.personId !== undefined && !present.has(object.native.personId);
				if (otherCircle || gone) {
					await this.delete(objects, id);
				}
			}

			const circleId =
				findId(objects, "circleId", circle.id) ??
				toObjectId(circle.name, new Set([...RESERVED_IDS, ...objects.keys()]), "circle");
			await this.write(objects, circleId, {
				type: "folder",
				common: { name: circle.name },
				native: { circleId: circle.id },
			});

			await this.relocate(objects, circleId, members);
			for (const m of members) {
				await this.writeMember(objects, circleId, m, true);
			}
		});
	}

	/**
	 * Write one person of the current circle, unless the values are older than the known ones.
	 * A message without lastSeen does not clear known values; only a loaded state does that.
	 */
	applyMember(m: MemberState): Promise<void> {
		return this.enqueue(async () => {
			const objects = await this.readObjects();
			const circleId = [...objects].find(([, object]) => object.native.circleId !== undefined)?.[0];
			// without a circle there was no snapshot yet; the next one contains this person
			const lastSeen = this.lastSeen.get(m.personId);
			const older = lastSeen !== undefined && m.lastSeen !== null && m.lastSeen < lastSeen;
			if (circleId && !older) {
				await this.relocate(objects, circleId, [m]);
				await this.writeMember(objects, circleId, m, false);
			}
		});
	}

	/** Delete a person who left the circle. */
	removeMember(personId: string): Promise<void> {
		return this.enqueue(async () => {
			this.lastSeen.delete(personId);
			const objects = await this.readObjects();
			// there are two folders if a move was interrupted
			for (const id of findIds(objects, "personId", personId)) {
				await this.delete(objects, id);
			}
		});
	}

	private enqueue(task: () => Promise<void>): Promise<void> {
		const result = this.queue.then(task);
		this.queue = result.catch(() => undefined);
		return result;
	}

	private async readObjects(): Promise<Objects> {
		const prefix = `${this.adapter.namespace}.`;
		const all = await this.adapter.getAdapterObjectsAsync();
		return new Map(Object.entries(all).map(([id, object]) => [id.slice(prefix.length), object]));
	}

	private async writeMember(objects: Objects, circleId: string, m: MemberState, complete: boolean): Promise<void> {
		const known = findId(objects, "personId", m.personId);
		const lastSeen = this.lastSeen.get(m.personId);
		// the loaded state is complete: without lastSeen the server has no position of this person
		const outdated =
			lastSeen !== undefined && (m.lastSeen === null ? !complete : m.lastSeen < lastSeen);
		if (known && outdated) {
			// the name is current, even if the position is not
			if (objects.get(known)?.common.name !== m.name) {
				await this.write(objects, known, device(m));
			}
			return;
		}

		const prefix = `${circleId}.`;
		const siblings = [...objects.keys()].filter(id => id.startsWith(prefix)).map(id => id.slice(prefix.length));
		const id = known ?? `${prefix}${toObjectId(m.name, new Set(siblings))}`;

		// objects are only written when needed, not for every reported position
		if (complete || !known || objects.get(id)?.common.name !== m.name) {
			await this.write(objects, id, device(m));
			for (const [key, definition] of Object.entries(STATES)) {
				await this.write(objects, `${id}.${key}`, {
					type: "state",
					common: stateCommon(definition),
					native: {},
				});
			}
		}

		for (const key of Object.keys(STATES) as StateKey[]) {
			const val = key === "place" ? (m.place ?? "") : m[key];
			await this.adapter.setState(`${id}.${key}`, { val, ack: true });
		}

		if (m.lastSeen === null) {
			this.lastSeen.delete(m.personId);
		} else {
			this.lastSeen.set(m.personId, m.lastSeen);
		}
	}

	/**
	 * Move persons whose ID no longer fits their name, and join the folders an interrupted move left behind.
	 * Persons who take over each other's ID are moved over a temporary one.
	 */
	private async relocate(objects: Objects, circleId: string, members: MemberState[]): Promise<void> {
		const prefix = `${circleId}.`;
		const segment = (id: string): string => id.slice(prefix.length);
		const misplaced = members
			.map(member => ({
				member,
				ids: findIds(objects, "personId", member.personId).filter(id => id.startsWith(prefix)),
			}))
			.filter(({ member, ids }) => ids.length > 1 || (ids.length === 1 && !fits(objects, ids[0], member.name)));

		const leaving = new Set(misplaced.flatMap(({ ids }) => ids.map(segment)));
		const siblings = (): string[] => [...objects.keys()].filter(id => id.startsWith(prefix)).map(segment);
		const taken = new Set(siblings().filter(id => !leaving.has(id)));

		const moves: Move[] = [];
		for (const { member, ids } of misplaced) {
			const fitting = ids.filter(id => fits(objects, id, member.name));
			const exact = fitting.find(id => segment(id) === toObjectId(member.name, new Set()));
			const target = exact ?? fitting[0] ?? `${prefix}${toObjectId(member.name, taken)}`;
			taken.add(segment(target));
			const sources = ids.filter(id => id !== target);
			if (sources.length > 0) {
				moves.push({ member, sources, target, from: sources[0] });
			}
		}

		while (moves.length > 0) {
			const free = moves.findIndex(move => !moves.some(other => other.sources.includes(move.target)));
			if (free === -1) {
				const blocked = moves[0];
				const used = new Set([...siblings(), ...taken]);
				const temporary = `${prefix}${toObjectId(`${blocked.member.name} tmp`, used)}`;
				await this.move(objects, blocked.member, blocked.sources, temporary);
				blocked.sources = [temporary];
				continue;
			}
			const [{ member, sources, target, from }] = moves.splice(free, 1);
			await this.move(objects, member, sources, target);
			const { namespace } = this.adapter;
			this.adapter.info(
				`The ID of a person changed from ${namespace}.${from} to ${namespace}.${target}, please adjust your scripts`,
			);
		}
	}

	/**
	 * Create the folder of a person under another ID with the settings, values, rooms and functions of the old
	 * one, then delete the old one. The old folder stays usable until the new one has everything.
	 */
	private async move(objects: Objects, member: MemberState, sources: string[], target: string): Promise<void> {
		const children = (folder: string): string[] =>
			[...objects.keys()].filter(id => id.startsWith(`${folder}.`)).map(id => id.slice(folder.length + 1));
		const names = new Set([...Object.keys(STATES), ...sources.flatMap(children)]);
		/** Full old ID to full new ID */
		const renamed = new Map<string, string>();
		const full = (id: string): string => `${this.adapter.namespace}.${id}`;

		await this.write(objects, target, device(member));
		for (const source of sources) {
			renamed.set(full(source), full(target));
		}

		for (const name of names) {
			const id = `${target}.${name}`;
			// what the new object has already wins over the old ones
			const found = [...sources, target].flatMap(folder => objects.get(`${folder}.${name}`) ?? []);
			const definition = (STATES as Record<string, StateDefinition | undefined>)[name];
			let common: AdapterObject["common"] = {};
			let native: AdapterObject["native"] = {};
			let custom: object = {};
			for (const object of found) {
				common = { ...common, ...object.common };
				native = { ...native, ...object.native };
				custom = { ...custom, ...(object.common.custom as object | undefined) };
			}
			if (definition) {
				common = { ...common, ...stateCommon(definition) };
			}
			if (Object.keys(custom).length > 0) {
				common.custom = custom;
			}
			await this.write(objects, id, { type: found.at(-1)?.type ?? "state", common, native });

			// the values are there at once, even without a new position
			if (!(await this.adapter.getState(id))) {
				for (const source of sources) {
					const state = await this.adapter.getState(`${source}.${name}`);
					if (state) {
						await this.adapter.setState(id, { val: state.val, ack: state.ack });
						break;
					}
				}
			}
			for (const source of sources) {
				renamed.set(full(`${source}.${name}`), full(id));
			}
		}

		const memberships = new Map<string, string[]>();
		for (const [enumId, members] of Object.entries(await this.adapter.getEnums())) {
			const added = members.flatMap(id => renamed.get(id) ?? []);
			if (added.length > 0) {
				memberships.set(enumId, added);
			}
		}
		// join before leaving, so that an interruption loses nothing
		await this.updateEnums(memberships, new Set());

		for (const source of sources) {
			// the folder goes last: as long as it exists, the next start finds what is left
			for (const name of children(source)) {
				await this.adapter.delObject(`${source}.${name}`, { recursive: false });
				objects.delete(`${source}.${name}`);
			}
			await this.adapter.delObject(source, { recursive: true });
			objects.delete(source);
		}
		// js-controller takes deleted IDs out of a cached copy of the enums, which may not have the new ones yet
		await this.updateEnums(memberships, new Set(renamed.keys()));
	}

	/** Add members to enums and remove others, only writing enums that change */
	private async updateEnums(added: Map<string, string[]>, removed: Set<string>): Promise<void> {
		if (added.size === 0) {
			return;
		}
		const enums = await this.adapter.getEnums();
		for (const [enumId, ids] of added) {
			const old = enums[enumId];
			if (old) {
				const members = [...new Set([...old, ...ids])].filter(id => !removed.has(id));
				if (members.length !== old.length || members.some(id => !old.includes(id))) {
					await this.adapter.setEnumMembers(enumId, members);
				}
			}
		}
	}

	private async write(objects: Objects, id: string, object: AdapterObject): Promise<void> {
		await this.adapter.extendObject(id, object);
		objects.set(id, object);
	}

	private async delete(objects: Objects, id: string): Promise<void> {
		// the object may be gone already because its parent was deleted
		if (!objects.has(id)) {
			return;
		}
		await this.adapter.delObject(id, { recursive: true });
		for (const [key, object] of objects) {
			if (key === id || key.startsWith(`${id}.`)) {
				if (object.native.personId !== undefined) {
					this.lastSeen.delete(object.native.personId);
				}
				objects.delete(key);
			}
		}
	}
}

function stateCommon(definition: StateDefinition): AdapterObject["common"] {
	return { ...definition, read: true, write: false };
}

/**
 * Whether the ID of a person still fits their name. A numbered ID does as long as the name before had the
 * same ID, so nobody is moved without a rename.
 */
function fits(objects: Objects, id: string, name: string): boolean {
	const segment = id.slice(id.lastIndexOf(".") + 1);
	const base = toObjectId(name, new Set());
	if (segment === base) {
		return true;
	}
	const numbered = segment.startsWith(`${base}_`) && /^([2-9]|[1-9]\d+)$/.test(segment.slice(base.length + 1));
	return numbered && toObjectId(String(objects.get(id)?.common.name), new Set()) === base;
}

function device(m: MemberState): AdapterObject {
	return { type: "device", common: { name: m.name }, native: { personId: m.personId } };
}

function findId(objects: Objects, key: "circleId" | "personId", value: string): string | undefined {
	return [...objects].find(([, object]) => object.native[key] === value)?.[0];
}

function findIds(objects: Objects, key: "circleId" | "personId", value: string): string[] {
	return [...objects].filter(([, object]) => object.native[key] === value).map(([id]) => id);
}
