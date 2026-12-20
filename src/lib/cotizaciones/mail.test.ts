import { describe, expect, it } from "vitest";
import { quoteEmail } from "./mail";
import type { Quote } from "./model";

describe("quoteEmail", () => {
  it("never shows prices in the message (they go in the PDF)", () => {
    const q = { number: "COT-2026-0001", client_name: "Clínica <X>", attention: null, title: "RX portátil", total: 16330, currency: "USD", valid_until: "2027-01-18" } as unknown as Quote;
    const { subject, text, html } = quoteEmail(q, null);
    for (const s of [subject, text, html]) {
      expect(s).not.toMatch(/16[.,]?330|\$\s?\d|USD\s?\d|Total/i);
    }
    expect(html).toContain("Clínica &lt;X&gt;");
    expect(text).toContain("18/01/2027");
    expect(text).toMatch(/precios/);
  });
});
