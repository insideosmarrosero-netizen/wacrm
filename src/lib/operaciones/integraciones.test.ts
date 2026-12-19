import { describe, expect, it } from "vitest";
import { agendaWindow, decodeEntities, htmlToText, isCalendarId, isSourceKey, safeUrl } from "./integraciones";

describe("integraciones helpers", () => {
  it("accepts only known sources and calendars", () => {
    expect(isSourceKey("agenda")).toBe(true);
    expect(isSourceKey("toString")).toBe(false);
    expect(isSourceKey(null)).toBe(false);
    expect(isCalendarId("ebiaaustro@gmail.com")).toBe(true);
    expect(isCalendarId("otro@gmail.com")).toBe(false);
  });

  it("builds an agenda window from the start of today", () => {
    const now = new Date(2026, 11, 18, 15, 30);
    const { inicio, fin } = agendaWindow(now, 7);
    expect(new Date(inicio).getHours()).toBe(0);
    expect(Date.parse(fin) - Date.parse(inicio)).toBe(7 * 86_400_000);
  });

  it("decodes entities and strips tags", () => {
    expect(decodeEntities("Invitaci&oacute;n a Proceso &amp; m&#225;s")).toBe("Invitación a Proceso & más");
    expect(decodeEntities("&bogus;")).toBe("&bogus;");
    expect(htmlToText("<p>Hola<br>mundo</p><p>fin</p>")).toBe("Hola\nmundo\nfin");
  });

  it("only keeps http(s) urls", () => {
    expect(safeUrl("https://meet.google.com/x")).toBe("https://meet.google.com/x");
    expect(safeUrl("javascript:alert(1)")).toBeNull();
    expect(safeUrl(42)).toBeNull();
  });
});
