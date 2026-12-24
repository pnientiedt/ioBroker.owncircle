/** Checks for data received from the server. */
import type { AdapterState, MemberState, StreamMessage } from "./types";

type Unknown = Record<string, unknown>;

const isObject = (value: unknown): value is Unknown => typeof value === "object" && value !== null;

const hasStrings = (value: unknown, ...keys: string[]): boolean =>
	isObject(value) && keys.every(key => typeof value[key] === "string");

function isMember(value: unknown): value is MemberState {
	return (
		isObject(value) &&
		hasStrings(value, "personId", "name") &&
		typeof value.sharing === "boolean" &&
		(value.place === null || typeof value.place === "string") &&
		["latitude", "longitude", "accuracy", "distanceHome", "lastSeen", "battery"].every(
			key => value[key] === null || typeof value[key] === "number",
		)
	);
}

export function isAdapterState(value: unknown): value is AdapterState {
	return (
		isObject(value) &&
		hasStrings(value.circle, "id", "name") &&
		hasStrings(value.stream, "host", "authorizer", "topic") &&
		Array.isArray(value.members) &&
		value.members.every(isMember)
	);
}

export function isStreamMessage(value: unknown): value is StreamMessage {
	if (!isObject(value)) {
		return false;
	}
	if (value.type === "member") {
		return isMember(value.member);
	}
	return value.type === "removed" && typeof value.personId === "string";
}
