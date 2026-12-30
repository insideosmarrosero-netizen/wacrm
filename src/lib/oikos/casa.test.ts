import { describe, expect, it } from "vitest";
import { explainError, isStaying, nights, stageProblem, weekStart, weeklyOccurrences, ymd } from "./casa";

describe("agenda", () => {
  it("starts the week on Monday, also from a Sunday", () => {
    expect(ymd(weekStart(new Date(2027, 0, 3, 22)))).toBe("2026-12-28");
    expect(ymd(weekStart(new Date(2026, 11, 28)))).toBe("2026-12-28");
  });
  it("repeats weekly at the same hour, within limits", () => {
    const r = weeklyOccurrences(new Date(2027, 0, 1, 19), new Date(2027, 0, 1, 21), 3);
    expect(r.map((o) => ymd(o.start))).toEqual(["2027-01-01", "2027-01-08", "2027-01-15"]);
    expect(r[2].end.getHours()).toBe(21);
    expect(weeklyOccurrences(new Date(), new Date(), 0)).toHaveLength(1);
    expect(weeklyOccurrences(new Date(), new Date(), 500)).toHaveLength(26);
  });
});

describe("hospedaje", () => {
  it("counts nights across a month", () => expect(nights("2026-12-30", "2027-01-02")).toBe(3));
  it("frees the room on the leaving day unless the guest is still in", () => {
    const s = { arrives_on: "2027-01-01", leaves_on: "2027-01-03" };
    expect(isStaying({ ...s, status: "aprobada" }, "2027-01-02")).toBe(true);
    expect(isStaying({ ...s, status: "aprobada" }, "2027-01-03")).toBe(false);
    expect(isStaying({ ...s, status: "en_casa" }, "2027-01-03")).toBe(true);
    expect(isStaying({ ...s, status: "solicitada" }, "2027-01-02")).toBe(false);
  });
});

describe("personas y errores", () => {
  it("asks for the ADN training before volunteering", () => {
    expect(stageProblem({ stage: "voluntario", adn_completed_on: null })).toMatch(/ADN/);
    expect(stageProblem({ stage: "voluntario", adn_completed_on: "2026-12-01" })).toBeNull();
    expect(stageProblem({ stage: "visitante", adn_completed_on: null })).toBeNull();
  });
  it("explains an occupied space", () => expect(explainError({ code: "23P01", message: "x" })).toMatch(/ocupado/));
});
