import { describe, expect, it } from "vitest";
import { addBusinessDays, findEmail, firstName, inOfficeHours, isAllowed, isDue, optOutState, readIntent, type PermissionRow } from "./modelo";

const row = (kind: PermissionRow["kind"], granted: boolean, source: PermissionRow["source"], day: number): PermissionRow => ({ kind, granted, source, created_at: `2027-01-${String(day).padStart(2, "0")}T15:00:00Z` });

describe("permissions", () => {
  it("needs a yes, and the last word wins", () => {
    expect(isAllowed([], "informe")).toBe(false);
    expect(isAllowed([row("informacion", true, "whatsapp", 5), row("informacion", false, "enlace", 6)], "informacion")).toBe(false);
    expect(isAllowed([row("informacion", false, "enlace", 6), row("informacion", true, "equipo", 7)], "informacion")).toBe(true);
    expect(isAllowed([row("informe", true, "sitio", 5)], "informacion")).toBe(false);
  });
  it("does not let a new check on the website undo an opt-out", () => {
    const rows = [row("informe", true, "sitio", 4), row("informe", false, "whatsapp", 5), row("informe", true, "sitio", 6)];
    expect(isAllowed(rows, "informe")).toBe(false);
    expect(optOutState(rows)).toEqual({ scope: "todo", at: rows[1].created_at });
  });
  it("tells a refusal of ads from a full opt-out, and forgets it when undone", () => {
    const no = [row("informacion", false, "whatsapp", 5)];
    expect(optOutState(no)?.scope).toBe("publicidad");
    expect(optOutState([...no, row("informacion", true, "whatsapp", 6)])).toBeNull();
    expect(optOutState([row("informe", true, "sitio", 5)])).toBeNull();
  });
});

describe("clock", () => {
  // Friday, 8 January 2027, 10:00 in Cuenca.
  const friday = new Date("2027-01-08T15:00:00Z");
  it("skips weekends", () => {
    expect(addBusinessDays(friday, 2).toISOString()).toBe("2027-01-12T15:00:00.000Z");
    expect(addBusinessDays(friday, 1).getTime()).toBe(Date.parse("2027-01-11T15:00:00Z"));
  });
  it("writes only in office hours", () => {
    expect(inOfficeHours(friday)).toBe(true);
    expect(inOfficeHours(new Date("2027-01-08T13:59:00Z"))).toBe(false);
    expect(inOfficeHours(new Date("2027-01-08T22:00:00Z"))).toBe(false);
    expect(inOfficeHours(new Date("2027-01-10T01:00:00Z"))).toBe(false);
  });
  it("counts minutes while testing", () => {
    const from = friday.toISOString();
    expect(isDue(from, 2, "activo", new Date("2027-01-12T14:59:00Z"))).toBe(false);
    expect(isDue(from, 2, "activo", new Date("2027-01-12T15:00:00Z"))).toBe(true);
    expect(isDue(from, 2, "activo", new Date("2027-01-12T23:00:00Z"))).toBe(false);
    expect(isDue(from, 2, "prueba", new Date(friday.getTime() + 120_000))).toBe(true);
  });
});

describe("messages", () => {
  it.each([
    ["BAJA", "baja"], ["Baja.", "baja"], ["por favor darme de baja", "baja"], ["Quiero darme de baja", "baja"], ["stop", "baja"], ["No me escriban más", "baja"], ["Hola, por favor no me envíen más mensajes, gracias", "baja"], ["no quiero recibir más publicidad", "baja"],
    ["Sí", "si"], ["SI!", "si"], ["no, gracias", "no"], ["Quiero una reunión", "reunion"], ["Ahora no", "ahora_no"],
    ["Hola, quiero información de Workcare", "workcare"], ["info de work care", "workcare"], ["¿Cuánto cuesta?", "precio"], ["¿Cuándo empiezan?", "inicio"],
    ["La baja médica de mi empleado", null], ["Tengo una trabajadora de baja", null], ["Hola", null], ["sin problema", null],
  ])("%s → %s", (text, intent) => expect(readIntent(text)).toBe(intent));
  it("finds an address and a first name", () => {
    expect(findEmail("Soy Ana, de Prueba S.A. Ana@Example.com.")).toBe("ana@example.com");
    expect(findEmail("sin correo @ aquí")).toBeNull();
    expect(firstName("María José Prueba")).toBe("María");
    expect(firstName("🌸🌸")).toBeNull();
    expect(firstName("+593 99")).toBeNull();
  });
});
