import { describe, expect, it } from "vitest";
import { layoutDay, shift, visibleDays, viewTitle, ymd, type CalItem } from "./calendario";
import { agendaRange } from "./integraciones";

const at = (h: number, m = 0) => new Date(2026, 11, 21, h, m);
const ev = (id: string, s: Date, e: Date, allDay = false): CalItem => ({ id, kind: "evento", title: id, start: s, end: e, allDay });

describe("calendar views", () => {
  it("builds Monday-based weeks and full month grids", () => {
    const week = visibleDays("semana", new Date(2026, 11, 19));
    expect(ymd(week[0])).toBe("2026-12-14");
    expect(ymd(week[6])).toBe("2026-12-20");
    const month = visibleDays("mes", new Date(2026, 11, 10));
    expect(ymd(month[0])).toBe("2026-11-30");
    expect(month.length % 7).toBe(0);
    expect(ymd(month.at(-1)!)).toBe("2027-01-03");
  });

  it("moves by the view's unit and titles in Spanish", () => {
    expect(ymd(shift("mes", new Date(2026, 11, 31), 1))).toBe("2027-01-01");
    expect(ymd(shift("semana", new Date(2026, 11, 19), -1))).toBe("2026-12-12");
    expect(viewTitle("mes", new Date(2026, 11, 1))).toBe("diciembre 2026");
    expect(viewTitle("dia", new Date(2026, 11, 19))).toBe("sábado 19 de diciembre 2026");
  });
});

describe("layoutDay", () => {
  it("puts overlapping events side by side and clips to the visible hours", () => {
    const placed = layoutDay(
      [ev("a", at(9), at(10)), ev("b", at(9, 30), at(11)), ev("c", at(12), at(13)), ev("d", at(6), at(7)), ev("x", at(0), at(0), true)],
      new Date(2026, 11, 21),
      8,
      18,
    );
    const by = Object.fromEntries(placed.map((p) => [p.item.id, p]));
    expect(by.a).toMatchObject({ top: 60, height: 60, col: 0, cols: 2 });
    expect(by.b).toMatchObject({ top: 90, col: 1, cols: 2 });
    expect(by.c).toMatchObject({ col: 0, cols: 1 });
    expect(by.d).toBeUndefined();
    expect(by.x).toBeUndefined();
  });
});

describe("agendaRange", () => {
  const now = new Date("2026-12-19T15:00:00Z");
  it("accepts up to 62 days in Ecuador time", () => {
    expect(agendaRange("2026-11-30", "2027-01-03", now)).toEqual({
      inicio: "2026-11-30T05:00:00.000Z",
      fin: "2027-01-04T05:00:00.000Z",
    });
  });
  it("rejects bad, reversed, too long or far ranges", () => {
    expect(agendaRange("2026-12-01", null, now)).toBeNull();
    expect(agendaRange("2026-12-10", "2026-12-01", now)).toBeNull();
    expect(agendaRange("2026-01-01", "2026-12-31", now)).toBeNull();
    expect(agendaRange("2029-01-01", "2029-01-02", now)).toBeNull();
    expect(agendaRange("2026-12-1", "2026-12-02", now)).toBeNull();
  });
});
