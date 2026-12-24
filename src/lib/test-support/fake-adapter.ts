import type { AdapterObject, AdapterPort, StateValue } from "../object-writer";

/** In-memory replacement for the parts of the adapter that ObjectWriter uses. */
export class FakeAdapter implements AdapterPort {
	readonly namespace = "owncircle.0";
	objectWrites = 0;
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
		const old = this.objects.get(id);
		this.objects.set(id, {
			type: obj.type,
			common: { ...old?.common, ...obj.common },
			native: { ...old?.native, ...obj.native },
		});
		this.objectWrites++;
		return Promise.resolve();
	}

	setState(id: string, state: { val: StateValue; ack: boolean }): Promise<unknown> {
		if (!this.objects.has(id)) {
			throw new Error(`state without object: ${id}`);
		}
		this.states.set(id, state);
		return Promise.resolve();
	}

	delObject(id: string, options: { recursive: boolean }): Promise<unknown> {
		for (const map of [this.objects, this.states]) {
			for (const key of [...map.keys()]) {
				if (key === id || (options.recursive && key.startsWith(`${id}.`))) {
					map.delete(key);
				}
			}
		}
		return Promise.resolve();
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
