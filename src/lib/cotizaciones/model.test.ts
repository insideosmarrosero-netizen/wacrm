import { describe, expect, it } from "vitest";
import { addDays, equipmentText, isMaintenance, lineTotal, missingEquipment, totals } from "./model";
import { parsePrice, parseProductsCsv } from "./csv";

describe("quote arithmetic", () => {
  it("matches the database rounding", () => {
    expect(lineTotal({ quantity: 3, unit_price: 10.005, discount_pct: 0 })).toBe(30.02);
    expect(lineTotal({ quantity: 2, unit_price: 100, discount_pct: 12.5 })).toBe(175);
    const t = totals(
      [
        { quantity: 2, unit_price: 100, discount_pct: 10 },
        { quantity: 1, unit_price: 50, discount_pct: 0 },
      ],
      15,
    );
    expect(t).toEqual({ gross: 250, discount: 20, subtotal: 230, iva: 34.5, total: 264.5 });
  });

  it("adds days across months", () => {
    expect(addDays("2026-12-19", 30)).toBe("2027-01-18");
  });
});

describe("catalogue CSV", () => {
  it("parses semicolons, quotes, accents in headers and both decimal styles", () => {
    const csv = '\uFEFFCódigo;Nombre;Descripción;Línea;Precio\nRX-1;"Equipo; portátil";"Línea ""A""";RX humano;12.500,50\nAS-1;ASTRA PACS;;ASTRA PACS;1,200.00\n';
    const r = parseProductsCsv(csv);
    expect(r.errors).toEqual([]);
    expect(r.rows).toEqual([
      { code: "RX-1", name: "Equipo; portátil", description: 'Línea "A"', line: "RX humano", unit: "unidad", price: 12500.5 },
      { code: "AS-1", name: "ASTRA PACS", description: null, line: "ASTRA PACS", unit: "unidad", price: 1200 },
    ]);
  });

  it("reports bad rows and missing columns", () => {
    expect(parseProductsCsv("nombre,precio\nA,1").errors[0]).toMatch(/codigo/);
    const r = parseProductsCsv("codigo,nombre,precio\nA,Uno,abc\nA,Dos,5\nA,Tres,6\n,Cuatro,1");
    expect(r.rows.map((x) => x.name)).toEqual(["Dos"]);
    expect(r.errors).toHaveLength(3);
  });

  it("parses prices", () => {
    expect(parsePrice("$ 1.234,56")).toBe(1234.56);
    expect(parsePrice("1234.5")).toBe(1234.5);
    expect(parsePrice("-")).toBeNull();
  });
});

describe("mantenimiento", () => {
  it("detecta líneas de mantenimiento", () => {
    expect(isMaintenance("Visita de Mantenimiento Preventiva RX")).toBe(true);
    expect(isMaintenance("Equipo de rayos X portátil", null)).toBe(false);
  });
  it("pide y muestra los datos del equipo", () => {
    expect(missingEquipment({ modality: null, equip_brand: "", equip_model: null, equip_serial: null })).toEqual([
      "modalidad",
      "marca",
      "modelo",
      "serie",
    ]);
    const it = { modality: "radiodiagnostico_odontologico" as const, equip_brand: "Carestream", equip_model: "CS 2200", equip_serial: "AB123" };
    expect(missingEquipment(it)).toEqual([]);
    expect(equipmentText(it)).toBe("Modalidad: Radiodiagnóstico Odontológico · Marca: Carestream · Modelo: CS 2200 · Serie: AB123");
  });
});

describe("otros sistemas", () => {
  it("también pide marca, modelo y serie", () => {
    expect(missingEquipment({ modality: "otros_sistemas", equip_brand: "", equip_model: "", equip_serial: "" })).toEqual(["marca", "modelo", "serie"]);
    expect(equipmentText({ modality: "otros_sistemas", equip_brand: "Chison", equip_model: "Q5", equip_serial: "X1" })).toBe(
      "Modalidad: Otros sistemas · Marca: Chison · Modelo: Q5 · Serie: X1",
    );
  });
});
