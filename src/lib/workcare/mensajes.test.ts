import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateTemplatePayload } from "@/lib/whatsapp/template-validators";
import { IMAGES } from "./imagenes";
import { REPLIES, resultUrl, TEMPLATES, workcareEmail, type EmailKind } from "./mensajes";

const KINDS: EmailKind[] = ["primer_contacto", "invitacion", "resultado", "seguimiento"];
const OUT = "https://crm.test/baja/abc";
const check = { code: "c".repeat(32), level: "camino" as const, points: [{ area: "Salud", name: "Médico <b>", answer: "no" as const, step: "Asigna uno & listo." }, { area: "Salud", name: "Al día ya", answer: "si" as const, step: "" }] };
const vars = { name: "Ana", company: "Prueba", optOut: OUT, check };

/** What no text may claim: see the project's rules for Workcare. */
const FORBIDDEN = /habilitad|registrad[oa]s? (ante|en) el ministerio|autorizad[oa]s? por|ACESS|certificamos|\buku\b|garantiz/i;

describe("texts", () => {
  const all = [...KINDS.flatMap((k) => { const m = workcareEmail(k, vars); return [m.subject, m.html, m.text]; }), ...Object.values(REPLIES), ...TEMPLATES.map((t) => t.body_text)];
  it("claim nothing that is not so", () => {
    for (const t of all) expect(t).not.toMatch(FORBIDDEN);
  });
  it("say that the result is a guide", () => {
    expect(workcareEmail("resultado", vars).html).toMatch(/orientativo/);
    expect(TEMPLATES.find((t) => t.name === "workcare_diagnostico_resultado")!.body_text).toMatch(/orientativo/);
  });
  it.each(TEMPLATES.map((t) => [t.name, t] as const))("%s passes the checks for Meta", (_, { image, ...t }) => {
    expect(() => validateTemplatePayload({ ...t, ...(image ? { header_type: "image", header_media_url: `https://crm.test/workcare/${image}` } : {}) } as never)).not.toThrow();
    if (image) {
      const file = join(process.cwd(), "public", "workcare", image);
      expect(existsSync(file)).toBe(true);
      expect(statSync(file).size).toBeLessThan(5_000_000);
      expect(readFileSync(file).subarray(0, 2).toString("hex")).toBe("ffd8");
    }
  });
});

describe("e-mails", () => {
  it.each(KINDS)("%s carries every image it shows and works without a name", (kind) => {
    const m = workcareEmail(kind, { ...vars, name: null, company: null });
    const shown = [...m.html.matchAll(/cid:(\w+)/g)].map((x) => x[1]).sort();
    expect([...new Set(shown)]).toEqual([...m.images].sort());
    for (const i of m.images) expect(IMAGES[i].base64.length).toBeGreaterThan(100);
    expect(m.html + m.text + m.subject).not.toMatch(/undefined|null|\{\{/);
    // Gmail cuts what goes past 102 KB.
    expect(m.html.length).toBeLessThan(100_000);
  });
  it("lets the ones nobody asked for be stopped", () => {
    for (const k of ["invitacion", "seguimiento"] as const) {
      expect(workcareEmail(k, vars).html).toContain(OUT);
      expect(workcareEmail(k, vars).text).toContain(OUT);
    }
  });
  it("escapes what was typed on the website and keeps the subject in one line", () => {
    const m = workcareEmail("resultado", { ...vars, name: "<i>Ana", company: '<img src=x>\r\nBcc: otra@example.com "' });
    expect(m.html).not.toMatch(/<img src=x>|<i>Ana|Médico <b>/);
    expect(m.subject).not.toMatch(/[\r\n]/);
    expect(m.html).toContain(resultUrl(check.code));
    expect(m.html).not.toContain("Al día ya");
  });
});
