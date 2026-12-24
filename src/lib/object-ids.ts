const TRANSLITERATIONS: Record<string, string> = { ä: "ae", ö: "oe", ü: "ue", ß: "ss" };

/**
 * Build an object ID segment from a display name that is not in `taken`.
 *
 * @param name - display name, may contain any character
 * @param taken - IDs already in use next to the new one
 * @param fallback - used when the name has no usable character
 */
export function toObjectId(name: string, taken: ReadonlySet<string>, fallback = "person"): string {
	const base =
		name
			.normalize("NFC")
			.toLowerCase()
			.replace(/[äöüß]/g, c => TRANSLITERATIONS[c])
			.normalize("NFD")
			.replace(/\p{Diacritic}/gu, "")
			.replace(/[^a-z0-9]+/g, "_")
			.replace(/^_+|_+$/g, "") || fallback;

	let id = base;
	for (let n = 2; taken.has(id); n++) {
		id = `${base}_${n}`;
	}
	return id;
}
