import { describe, expect, it } from "vitest";
import {
  candidateSlots,
  demoPromptSection,
  freeSlots,
  humanDate,
  isAllDayRange,
  humanTime,
  isOfficialSlot,
  parseBooking,
  parseSlotCode,
  slotCode,
  slotsForPrompt,
  wantsDemo,
} from "./slots";

// Lunes 21-dic-2026, 08:00 en Ecuador (13:00 UTC).
const MONDAY_8AM = new Date("2026-12-21T13:00:00Z");

describe("slot codes", () => {
  it("round-trips Ecuador time", () => {
    const d = parseSlotCode("2026-12-23 10:30")!;
    expect(d.toISOString()).toBe("2026-12-23T15:30:00.000Z");
    expect(slotCode(d)).toBe("2026-12-23 10:30");
    expect(humanDate(d)).toBe("miércoles 23 de diciembre");
    expect(humanTime(d)).toBe("10:30");
  });
  it("rejects bad input", () => {
    expect(parseSlotCode("2026-02-31 10:00")).toBeNull();
    expect(parseSlotCode("mañana a las 10")).toBeNull();
    expect(parseSlotCode(42)).toBeNull();
  });
  it("knows the official slots", () => {
    expect(isOfficialSlot(parseSlotCode("2026-12-23 14:00")!)).toBe(true);
    expect(isOfficialSlot(parseSlotCode("2026-12-23 12:00")!)).toBe(false);
    expect(isOfficialSlot(parseSlotCode("2026-12-26 10:00")!)).toBe(false); // sábado
  });
});

describe("candidateSlots", () => {
  it("skips weekends and respects the lead time", () => {
    const now = new Date("2026-12-21T16:00:00Z"); // lunes 11:00 Ecuador
    const slots = candidateSlots(now, 5).map(slotCode);
    expect(slots[0]).toBe("2026-12-21 14:00"); // 3 h de anticipación
    expect(slots).not.toContain("2026-12-21 11:30");
    expect(slots.some((s) => s.startsWith("2026-12-26") || s.startsWith("2026-12-27"))).toBe(false);
    expect(slots[slots.length - 1]).toBe("2026-12-25 15:30");
  });
  it("starts next working day when today is over", () => {
    const fridayNight = new Date("2026-12-26T01:00:00Z"); // viernes 25 20:00 Ecuador
    expect(slotCode(candidateSlots(fridayNight, 1)[0])).toBe("2026-12-28 10:00");
  });
});

describe("freeSlots", () => {
  it("drops slots that overlap busy time", () => {
    const c = candidateSlots(MONDAY_8AM, 1);
    const busy = [{ start: new Date("2026-12-21T15:15:00Z"), end: new Date("2026-12-21T16:00:00Z") }]; // 10:15-11:00
    const free = freeSlots(c, busy).map(slotCode);
    expect(free).not.toContain("2026-12-21 10:00");
    expect(free).not.toContain("2026-12-21 10:30");
    expect(free).toContain("2026-12-21 11:00");
  });
});

describe("isAllDayRange", () => {
  it("recognises all-day items sent as midnight timestamps", () => {
    expect(isAllDayRange(new Date("2026-12-21T05:00:00.000Z"), new Date("2026-12-22T05:00:00.000Z"))).toBe(true);
    expect(isAllDayRange(new Date("2026-12-21T15:00:00Z"), new Date("2026-12-21T16:00:00Z"))).toBe(false);
  });
});

describe("prompt", () => {
  it("lists a few slots per day with codes", () => {
    const lines = slotsForPrompt(candidateSlots(MONDAY_8AM, 2), 3);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^lunes 21 de diciembre: 11:00 \[2026-12-21 11:00\]/);
    expect(lines[0].split("[").length - 1).toBe(3);
  });
  it("handles no availability", () => {
    expect(demoPromptSection([])).toMatch(/no hay horarios libres/);
  });
  it("detects demo interest", () => {
    expect(wantsDemo([{ role: "user", content: "Quisiera una demostración de ASTRA" }])).toBe(true);
    expect(wantsDemo([{ role: "user", content: "¿Precio del medio de contraste?" }])).toBe(false);
  });
});

describe("parseBooking", () => {
  it("extracts a valid request and strips the marker", () => {
    const r = parseBooking(
      'Perfecto, la dejo agendada. [[AGENDAR_DEMO {"inicio":"2026-12-23 10:30","correo":"Ana@Clinica.ec","nombre":"Ana","institucion":"Clínica Sol"}]]',
    );
    expect(r.text).toBe("Perfecto, la dejo agendada.");
    expect(r.invalid).toBe(false);
    expect(r.booking).toEqual({ inicio: "2026-12-23 10:30", correo: "ana@clinica.ec", nombre: "Ana", institucion: "Clínica Sol" });
  });
  it("flags unusable markers", () => {
    expect(parseBooking('ok [[AGENDAR_DEMO {"inicio":"mañana","correo":"x","nombre":"","institucion":""}]]').invalid).toBe(true);
    expect(parseBooking("ok [[AGENDAR_DEMO roto").invalid).toBe(true);
  });
  it("leaves normal replies alone", () => {
    expect(parseBooking("Hola, ¿en qué te ayudo?")).toEqual({ text: "Hola, ¿en qué te ayudo?", booking: null, invalid: false });
  });
});
