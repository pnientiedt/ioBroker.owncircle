import { describe, expect, it } from "vitest";
import { toObjectId } from "./object-ids";

describe("toObjectId", () => {
	it("transliterates umlauts and spaces", () => {
		expect(toObjectId("Jörg Müller", new Set())).toBe("joerg_mueller");
		expect(toObjectId("Ärger Öl Straße", new Set())).toBe("aerger_oel_strasse");
	});

	it("handles decomposed umlauts and other diacritics", () => {
		expect(toObjectId("Jo\u0308rg", new Set())).toBe("joerg");
		expect(toObjectId("Zoë Éva", new Set())).toBe("zoe_eva");
	});

	it("removes dots and other characters ioBroker treats specially", () => {
		expect(toObjectId("Dr. A.B. *[x]?", new Set())).toBe("dr_a_b_x");
	});

	it("numbers equal names", () => {
		expect(toObjectId("Anna", new Set(["anna"]))).toBe("anna_2");
		expect(toObjectId("Anna", new Set(["anna", "anna_2"]))).toBe("anna_3");
	});

	it("falls back when nothing usable remains", () => {
		expect(toObjectId("🙂", new Set())).toBe("person");
		expect(toObjectId("🙂", new Set(["person"]))).toBe("person_2");
		expect(toObjectId("...", new Set(), "circle")).toBe("circle");
	});
});
