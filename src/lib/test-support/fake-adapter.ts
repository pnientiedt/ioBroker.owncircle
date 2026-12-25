import type { AdapterObject, AdapterPort, StateValue } from "../object-writer";

/** In-memory replacement for the parts of the adapter that ObjectWriter uses. */
export class FakeAdapter implements AdapterPort {
	readonly namespace = "owncircle.0";
	objectWrites = 0;
	readonly log: string[] = [];
	/** Enum members by enum ID, the members are full IDs */
	readonly enums = new Map<string, string[]>();
	/** Number of changes that still succeed before everything fails, as if the adapter was stopped */
	changesLeft = Infinity;
	/** js-controller removes deleted IDs from a cached copy of the enums, which may lag behind */
	staleEnums: Map<string, string[]> | undefined;
	private readonly objects = new Map<string, AdapterObject>([
		["info", { type: "channel", common: { name: "Information" }, native: {} }],
		["info.connection", { type: "state", common: { name: "Connected" }, native: {} }],
	]);
	private readonly states = new Map<string, { val: StateValue; ack: boolean }>();

	getAdapterObjectsAsync(): Promise<Record<string, AdapterObject>> {
		return Promise.resolve(
			Object.fromEntries([...this.objects].map(([id, o]) => [`${this.namespace}.${id}`, structuredClone(o)])),
		);
	}

	extendObject(id: string, obj: AdapterObject): Promise<unknown> {
		this.change();
		const old = this.objects.get(id);
		const common = { ...old?.common, ...structuredClone(obj.common) };
		// js-controller only accepts user settings on states
		if (obj.type !== "state") {
			delete common.custom;
		}
		this.objects.set(id, { type: obj.type, common, native: { ...old?.native, ...obj.native } });
		this.objectWrites++;
		return Promise.resolve();
	}

	setState(id: string, state: { val: StateValue; ack: boolean }): Promise<unknown> {
		this.change();
		if (!this.objects.has(id)) {
			throw new Error(`state without object: ${id}`);
		}
		this.states.set(id, state);
		return Promise.resolve();
	}

	getState(id: string): Promise<{ val: StateValue; ack: boolean } | null> {
		return Promise.resolve(this.states.get(id) ?? null);
	}

	getEnums(): Promise<Record<string, string[]>> {
		return Promise.resolve(structuredClone(Object.fromEntries(this.enums)));
	}

	setEnumMembers(id: string, members: string[]): Promise<unknown> {
		this.change();
		this.enums.set(id, [...members]);
		return Promise.resolve();
	}

	info(text: string): void {
		this.log.push(text);
	}

	delObject(id: string, options: { recursive: boolean }): Promise<unknown> {
		this.change();
		const deleted = [...this.objects.keys()].filter(
			key => key === id || (options.recursive && key.startsWith(`${id}.`)),
		);
		for (const [enumId, members] of this.staleEnums ?? this.enums) {
			const left = members.filter(member => !deleted.includes(member.slice(this.namespace.length + 1)));
			if (left.length !== members.length) {
				this.enums.set(enumId, left);
			}
		}
		for (const map of [this.objects, this.states]) {
			for (const key of [...map.keys()]) {
				if (key === id || (options.recursive && key.startsWith(`${id}.`))) {
					map.delete(key);
				}
			}
		}
		return Promise.resolve();
	}

	private change(): void {
		if (this.changesLeft-- <= 0) {
			throw new Error("stopped");
		}
	}

	object(id: string): AdapterObject | undefined {
		return this.objects.get(id);
	}

	state(id: string): { val: StateValue; ack: boolean } | undefined {
		return this.states.get(id);
	}

	val(id: string): StateValue | undefined {
		return this.states.get(id)?.val;
	}

	ids(): string[] {
		return [...this.objects.keys()];
	}

	stateIds(): string[] {
		return [...this.states.keys()];
	}
}
