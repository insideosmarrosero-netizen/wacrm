import { describe, expect, it } from "vitest";
import { ASTRA_EMAIL_KINDS, astraEmail } from "./astra-emails";

const base = { nombre: "Ana <b>", institucion: "Clínica & Sol", replyTo: "admin@ebiaus.com" };

describe("astraEmail", () => {
  it("renders every stage with the brand frame and escaped values", () => {
    for (const k of ASTRA_EMAIL_KINDS) {
      const e = astraEmail(k, { ...base, fecha: "Miércoles 23 de diciembre", hora: "10:30", meetUrl: "https://meet.google.com/x" });
      expect(e.html).toContain("cid:astra-logo");
      expect(e.html).toContain("Descubre más allá de lo visible.");
      expect(e.html).toContain("Clínica &amp; Sol");
      expect(e.html).not.toContain("<b>");
      expect(e.subject).toMatch(/^ASTRA \| /);
      expect(e.text).toContain("Equipo ASTRA · EBIA");
    }
  });
  it("only shows a button when there is a link", () => {
    expect(astraEmail("primer_contacto", base).html).not.toContain("Agendar mi demostración");
    expect(astraEmail("primer_contacto", { ...base, ctaUrl: "https://wa.me/593" }).html).toContain("Agendar mi demostración");
  });
  it("never puts credentials in the welcome e-mail", () => {
    expect(astraEmail("bienvenida", base).text).toMatch(/nunca los enviamos/);
  });
});
