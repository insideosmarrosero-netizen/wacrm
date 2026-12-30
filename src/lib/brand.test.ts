import { describe, expect, it } from "vitest";
import { BRANDS, resolveBrand } from "./brand";

describe("resolveBrand", () => {
  it("returns the requested brand", () => {
    expect(resolveBrand("ebia")).toBe(BRANDS.ebia);
    expect(resolveBrand("saluddigna")).toBe(BRANDS.saluddigna);
    expect(resolveBrand("oikos")).toBe(BRANDS.oikos);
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
    expect(BRANDS.oikos.theme).toBe("oikos");
  });
});

describe("brand logos", () => {
  it("oikos uses its full logo with a dark-mode variant", () => {
    expect(BRANDS.oikos.logo?.src).toBe("/brand/logo-oikos.png");
    expect(BRANDS.oikos.logoDark).toBe("/brand/logo-oikos-dark.png");
  });

  it("ebia uses its real logo with a dark-mode variant", () => {
    expect(BRANDS.ebia.logo?.src).toBe("/brand/logo-ebia.png");
    expect(BRANDS.ebia.logoDark).toBe("/brand/logo-ebia-dark.png");
    expect(BRANDS.ebia.iconMark).toMatch(/^data:image\/png;base64,/);
  });
});
