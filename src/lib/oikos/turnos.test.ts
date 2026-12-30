import { describe, expect, it } from "vitest";
import { buildShifts, coverage, noticeText, reminderText, type Shift } from "./turnos";

const at = (h: number, d = 8) => new Date(2027, 0, d, h).toISOString();
const ana = { id: "1", full_name: "Ana Ejemplo", phone: null };
const shift = (o: Partial<Shift>): Shift => ({ id: "s", starts_at: at(6), ends_at: at(7), topic: null, needed: 1, people: [], ...o });

describe("buildShifts", () => {
  it("splits the time and keeps a shorter last shift", () => {
    const r = buildShifts("2027-01-08", "06:00", "08:30", 60);
    expect(r.map((s) => s.start.getHours())).toEqual([6, 7, 8]);
    expect(r[2].end.getMinutes()).toBe(30);
  });
  it("crosses midnight and covers whole days", () => {
    const night = buildShifts("2027-01-08", "22:00", "02:00", 120);
    expect(night).toHaveLength(2);
    expect(night[1].start.getDate()).toBe(9);
    const all = buildShifts("2027-01-08", "00:00", "00:00", 60, 3);
    expect(all).toHaveLength(72);
    expect(new Set(all.map((s) => +s.start)).size).toBe(72);
  });
  it("returns nothing for incomplete input", () => {
    expect(buildShifts("", "06:00", "07:00", 60)).toEqual([]);
    expect(buildShifts("2027-01-08", "06:00", "07:00", 0)).toEqual([]);
  });
});

describe("aviso", () => {
  const o = { intro: "Hola", closing: "Escríbenos", names: false, onlyOpen: false };
  it("hides names unless asked, and never shows last names", () => {
    const s = [shift({ people: [ana] })];
    expect(noticeText(s, o)).not.toContain("Ana");
    expect(noticeText(s, { ...o, names: true })).toContain("Ana");
    expect(noticeText(s, { ...o, names: true })).not.toContain("Ejemplo");
  });
  it("can list only the open shifts", () => {
    const t = noticeText([shift({ people: [ana] }), shift({ starts_at: at(9, 9), ends_at: at(10, 9) })], { ...o, onlyOpen: true });
    expect(t).toContain("*Sábado, 9 de enero*");
    expect(t).not.toContain("Viernes");
  });
  it("says how many people are missing", () => {
    expect(coverage(shift({ needed: 3, people: [ana] }), false)).toBe("Faltan 2 personas");
    expect(coverage(shift({ needed: 2, people: [ana] }), true)).toBe("Ana · falta 1 persona");
  });
  it("reminds by first name", () => expect(reminderText("Ana Ejemplo", shift({}))).toMatch(/^Hola, Ana\. .*viernes, 8 de enero, de 06:00 a 07:00/));
});
