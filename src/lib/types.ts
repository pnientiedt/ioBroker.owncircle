/** Types of the OwnCircle interface. Times are milliseconds since 1970 (UTC), distances metres. */
export type MemberState = {
	personId: string;
	name: string;
	latitude: number | null;
	longitude: number | null;
	accuracy: number | null;
	/** Name of the place */
	place: string | null;
	/** Whole metres, 0 at home */
	distanceHome: number | null;
	lastSeen: number | null;
	battery: number | null;
	sharing: boolean;
};

export type StreamMessage = { type: "member"; member: MemberState } | { type: "removed"; personId: string };

export type Circle = { id: string; name: string };

export type StreamEndpoint = { host: string; authorizer: string; topic: string };

export type AdapterState = { circle: Circle; members: MemberState[]; stream: StreamEndpoint };
