import { describe, expect, it } from "vitest";
import { BRANDS, resolveBrand } from "./brand";

describe("resolveBrand", () => {
  it("returns the requested brand", () => {
    expect(resolveBrand("ebia")).toBe(BRANDS.ebia);
    expect(resolveBrand("saluddigna")).toBe(BRANDS.saluddigna);
  });

  it("falls back to Salud Digna when unset or unknown", () => {
    expect(resolveBrand(undefined)).toBe(BRANDS.saluddigna);
    expect(resolveBrand("")).toBe(BRANDS.saluddigna);
    expect(resolveBrand("kommo")).toBe(BRANDS.saluddigna);
    expect(resolveBrand("toString")).toBe(BRANDS.saluddigna);
  });

  it("gives each brand its own accent theme", () => {
    expect(BRANDS.ebia.theme).toBe("ebia");
    expect(BRANDS.saluddigna.theme).toBe("saluddigna");
  });
});
