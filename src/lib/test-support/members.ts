import type { MemberState } from "../types";

/** A member with invented values. */
export function member(values: Partial<MemberState> & { personId: string; name: string }): MemberState {
	return {
		latitude: 1.5,
		longitude: 2.5,
		accuracy: 10,
		place: "Zuhause",
		distanceHome: 0,
		lastSeen: 1000,
		battery: 80,
		sharing: true,
		...values,
	};
}
