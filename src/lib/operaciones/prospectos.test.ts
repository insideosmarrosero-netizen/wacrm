import { describe, expect, it, vi } from "vitest";
import {
  cleanProspect,
  ecuadorDigits,
  emptyProspect,
  filterProspects,
  mapHeaders,
  normalizeLine,
  parseCsv,
  pipelineForLine,
  pipelineForProspect,
  planImport,
  rowsToProspects,
  tagsForProspect,
  waLink,
  type Prospect,
} from "./prospectos";

// These cases are EBIA's; Salud Digna's are in prospectos-salud-digna.test.ts.
vi.hoisted(() => {
  process.env.NEXT_PUBLIC_BRAND = "ebia";
});

describe("parseCsv", () => {
  it("reads commas, quotes, escaped quotes and CRLF", () => {
    expect(parseCsv('nombre,notas\r\n"Clínica ""Sol""","a, b"\r\nX,\r\n')).toEqual([
      ["nombre", "notas"],
      ['Clínica "Sol"', "a, b"],
      ["X", ""],
    ]);
  });

  it("detects semicolons (Excel in Spanish) and strips the BOM", () => {
    expect(parseCsv("\uFEFFnombre;ciudad\nVet Uno;Cuenca")).toEqual([
      ["nombre", "ciudad"],
      ["Vet Uno", "Cuenca"],
    ]);
  });

  it("keeps line breaks inside quoted cells and drops blank lines", () => {
    expect(parseCsv('a,b\n"x\ny",z\n\n')).toEqual([
      ["a", "b"],
      ["x\ny", "z"],
    ]);
  });
});

describe("mapHeaders", () => {
  it("maps Spanish headers with accents and combined phone columns", () => {
    expect(mapHeaders(["Nombre", "Ciudad", "Tipo", "Línea EBIA sugerida", "Teléfono/WhatsApp", "Web", "Fuente", "Otra"])).toEqual([
      "name",
      "city",
      "kind",
      "line",
      "phone",
      "website",
      "source",
      null,
    ]);
  });
});

describe("phones", () => {
  it("normalizes Ecuador mobiles and landlines to digits with 593", () => {
    expect(ecuadorDigits("099 123 4567")).toBe("593991234567");
    expect(ecuadorDigits("(07) 283-4567")).toBe("59372834567");
    expect(ecuadorDigits("+593 99 123 4567")).toBe("593991234567");
    expect(ecuadorDigits("991234567")).toBe("593991234567");
    expect(ecuadorDigits("0991234567 / 072834567")).toBe("593991234567");
    expect(ecuadorDigits("123")).toBe("");
    expect(ecuadorDigits("")).toBe("");
  });

  it("offers WhatsApp only for a mobile", () => {
    expect(waLink({ whatsapp: null, phone: "0991234567" })).toBe("https://wa.me/593991234567");
    expect(waLink({ whatsapp: null, phone: "072834567" })).toBeNull();
  });
});

describe("rowsToProspects", () => {
  it("cleans rows: line, region, mobile moved to WhatsApp, rows without a name skipped", () => {
    const out = rowsToProspects([
      ["Nombre", "Ciudad", "Tipo", "Línea", "Teléfono"],
      ["Clínica Sol", "Cuenca", "Clínica", "Rayos X", "099 123 4567"],
      ["", "Ambato", "", "", ""],
      ["Vet Andes", "ambato", "Veterinaria", "tomógrafo veterinario", "032 123 456"],
    ]);
    expect(out).toHaveLength(2);
    expect(out[0]).toMatchObject({ name: "Clínica Sol", region: "Austro", line: "Imagen médica", whatsapp: "+593991234567", phone: null });
    expect(out[1]).toMatchObject({ region: "Sierra Centro", line: "Imagen veterinaria", phone: "+59332123456", whatsapp: null });
  });

  it("reads the research sheet columns: several lines, several phones, priority, notes", () => {
    const csv =
      "\uFEFFNombre,Ciudad,Provincia,Tipo,Sector,Línea EBIA sugerida,Prioridad,Teléfono,WhatsApp,Email,Web,Dirección,Por qué / notas,Fuente,Datos verificados\n" +
      'Hospital del Río,Cuenca,Azuay,Hospital,Privado,"Medios de contraste, ASTRA PACS, soporte técnico",Alta,(07) 245 9555; (07) 245 9556 ext. 1173,+593 97 911 3053,,hospitaldelrio.com.ec,Av. 24 de Mayo,"Hospital grande, red Bupa.",Bupa 2025,Parcial\n' +
      'Vet Azogues,Cuenca / Azogues,Azuay / Cañar,Clínica veterinaria,Privado,"Imagen médica (RX), soporte técnico",media,,,,,,,,\n';
    const [a, b] = rowsToProspects(parseCsv(csv));
    expect(a).toMatchObject({
      line: "Medios de contraste, ASTRA PACS, Mantenimiento y soporte",
      priority: "Alta",
      sector: "Privado",
      address: "Av. 24 de Mayo",
      notes: "Hospital grande, red Bupa.",
      verified: "Parcial",
      source: "Bupa 2025",
      phone: "(07) 245 9555; (07) 245 9556 ext. 1173",
      whatsapp: "+593979113053",
      region: "Austro",
    });
    expect(b).toMatchObject({ line: "Imagen veterinaria, Mantenimiento y soporte", priority: "Media", region: "Austro" });
  });

  it("keeps an unknown line as written", () => {
    expect(normalizeLine("Ultrasonido portátil")).toBe("Ultrasonido portátil");
    expect(normalizeLine("PACS en la nube")).toBe("ASTRA PACS");
  });
});

describe("planImport", () => {
  const base = (over: Partial<ReturnType<typeof emptyProspect>>) => cleanProspect({ ...emptyProspect(), ...over });

  it("skips repeats by phone or by name + city, against saved rows and within the file", () => {
    const existing = [base({ name: "Clínica Sol", city: "Cuenca", whatsapp: "0991234567" })];
    const plan = planImport(
      [
        base({ name: "Otra", whatsapp: "+593 99 123 4567" }),
        base({ name: "clinica sol", city: "CUENCA" }),
        base({ name: "Vet Uno", city: "Loja", phone: "072000000" }),
        base({ name: "Vet Uno (2)", city: "Loja", phone: "07 200 0000" }),
      ],
      existing,
    );
    expect(plan.fresh.map((p) => p.name)).toEqual(["Vet Uno"]);
    expect(plan.duplicates.map((d) => d.reason)).toEqual(["telefono", "nombre", "telefono"]);
  });
});

describe("filterProspects", () => {
  const p = (over: Partial<Prospect>): Prospect => ({
    ...emptyProspect(),
    id: Math.random().toString(36),
    phone_normalized: null,
    status: "nuevo",
    assigned_to: null,
    contact_id: null,
    deal_id: null,
    contacted_at: null,
    converted_at: null,
    created_at: "2026-12-21T00:00:00Z",
    ...over,
  });
  const rows = [
    p({ name: "Clínica Sol", region: "Austro", line: "Imagen médica, ASTRA PACS", whatsapp: "+593991234567" }),
    p({ name: "Vet Andes", region: "Sierra Centro", line: "Imagen veterinaria", status: "convertido", assigned_to: "u1" }),
    p({ name: "Centro Imagen Quito", region: "Quito", status: "descartado" }),
  ];
  const none = { q: "", region: "", line: "", kind: "", priority: "", status: "" as const, assigned: "" };

  it("filters by region, line, open status, assignee and search", () => {
    expect(filterProspects(rows, { ...none, region: "Austro" })).toHaveLength(1);
    expect(filterProspects(rows, { ...none, line: "Imagen veterinaria" })[0].name).toBe("Vet Andes");
    expect(filterProspects(rows, { ...none, line: "ASTRA PACS" })[0].name).toBe("Clínica Sol");
    expect(filterProspects(rows, { ...none, status: "abiertos" }).map((r) => r.name)).toEqual(["Clínica Sol"]);
    expect(filterProspects(rows, { ...none, assigned: "__none" })).toHaveLength(2);
    expect(filterProspects(rows, { ...none, q: "clinica" })).toHaveLength(1);
    expect(filterProspects(rows, { ...none, q: "1234567" })[0].name).toBe("Clínica Sol");
  });
});

describe("conversion helpers", () => {
  it("finds the pipeline for a line and picks tags", () => {
    const pipes = [
      { id: "a", name: "EBIA · ASTRA PACS" },
      { id: "b", name: "EBIA · RX veterinario" },
    ];
    expect(pipelineForLine(pipes, "Imagen veterinaria")?.id).toBe("b");
    expect(pipelineForLine(pipes, "Insumos")).toBeNull();
    expect(pipelineForProspect(pipes, "Insumos, ASTRA PACS")?.id).toBe("a");
    expect(tagsForProspect({ line: "Imagen veterinaria", kind: null })).toEqual(["Prospecto", "Cliente Veterinario"]);
    expect(tagsForProspect({ line: "ASTRA PACS", kind: "Centro de imagen" })).toEqual(["Prospecto", "Cliente Médico"]);
  });
});
