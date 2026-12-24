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
			if (circleId) {
				await this.writeMember(objects, circleId, m, false);
			}
		});
	}

	/** Delete a person who left the circle. */
	removeMember(personId: string): Promise<void> {
		return this.enqueue(async () => {
			this.lastSeen.delete(personId);
			const objects = await this.readObjects();
			const id = findId(objects, "personId", personId);
			if (id) {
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
			// the name in a loaded state is current, even if the position is not
			if (complete && objects.get(known)?.common.name !== m.name) {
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
					common: { ...definition, read: true, write: false },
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

function device(m: MemberState): AdapterObject {
	return { type: "device", common: { name: m.name }, native: { personId: m.personId } };
}

function findId(objects: Objects, key: "circleId" | "personId", value: string): string | undefined {
	return [...objects].find(([, object]) => object.native[key] === value)?.[0];
}
