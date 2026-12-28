import { describe, expect, it, vi } from "vitest";
import {
  CSV_TEMPLATE,
  PROSPECT_COLUMNS,
  cleanProspect,
  conversionNote,
  emptyProspect,
  filterProspects,
  normalizeRuc,
  parseCsv,
  parseWorkers,
  planImport,
  rowsToProspects,
  tagsForProspect,
  type Prospect,
  type ProspectInput,
} from "./prospectos";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_BRAND = "saluddigna";
});

const company = (over: Partial<ProspectInput>) => cleanProspect({ ...emptyProspect(), ...over });

describe("posibles clientes (Salud Digna)", () => {
  it("reads RUC and workers from the database", () => {
    expect(PROSPECT_COLUMNS).toMatch(/ruc, workers, representative, representative_role, workers_year, legal_status, entity, establishments$/);
  });

  it("imports its own CSV template", () => {
    const [p] = rowsToProspects(parseCsv(CSV_TEMPLATE));
    expect(p).toMatchObject({
      name: "Empresa Ejemplo S.A.",
      ruc: "0190000000001",
      kind: "Construcción",
      city: "Cuenca",
      workers: 85,
      line: "Exámenes ocupacionales, Plan SST",
      contact_person: "Ana Pérez (Talento Humano)",
      whatsapp: "+593991234567",
    });
  });

  it("reads a sector column as the sector and a workers column as a number, not a phone", () => {
    const [p] = rowsToProspects([
      ["Razón social", "Sector", "Número de trabajadores", "Servicios", "Teléfono"],
      ["Textiles Sur", "Industria y manufactura", "1.200", "examen preocupacional, rayos X", "072834567"],
    ]);
    expect(p).toMatchObject({
      kind: "Industria y manufactura",
      sector: null,
      workers: 1200,
      line: "Exámenes ocupacionales, Rayos X y ecografía",
      phone: "+59372834567",
    });
  });

  it("restores the leading zero Excel drops from a RUC", () => {
    expect(normalizeRuc("190000000001")).toBe("0190000000001");
    expect(normalizeRuc("0190000000001")).toBe("0190000000001");
    expect(normalizeRuc("1.9E+11")).toBe("1.9E+11");
    expect(normalizeRuc(" ")).toBeNull();
  });

  it("parses the number of workers", () => {
    expect(parseWorkers("50 a 100")).toBe(50);
    expect(parseWorkers("1,200")).toBe(1200);
    expect(parseWorkers("0")).toBeNull();
    expect(parseWorkers("no sé")).toBeNull();
  });

  it("skips a company repeated by RUC", () => {
    const plan = planImport(
      [company({ name: "Otro nombre", ruc: "190000000001" }), company({ name: "Nueva", ruc: "0190000000002" })],
      [{ name: "Textiles Sur", city: "Cuenca", phone: null, whatsapp: null, ruc: "0190000000001" }],
    );
    expect(plan.fresh.map((p) => p.name)).toEqual(["Nueva"]);
    expect(plan.duplicates[0].reason).toBe("ruc");
  });

  it("filters by city and size", () => {
    const row = (over: Partial<Prospect>) =>
      ({ ...emptyProspect(), id: "x", status: "nuevo", assigned_to: null, ...over }) as Prospect;
    const rows = [
      row({ name: "A", city: "Cuenca", workers: 49 }),
      row({ name: "B", city: "cuenca", workers: 200 }),
      row({ name: "C", city: "Loja", workers: null }),
    ];
    const f = { q: "", region: "", line: "", kind: "", priority: "", status: "" as const, assigned: "" };
    const names = (extra: object) => filterProspects(rows, { ...f, ...extra }).map((p) => p.name);
    expect(names({ city: "Cuenca" })).toEqual(["A", "B"]);
    expect(names({ size: "pequena" })).toEqual(["A"]);
    expect(names({ size: "grande" })).toEqual(["B"]);
    expect(names({ size: "__none" })).toEqual(["C"]);
  });

  it("tags the contact as a company and keeps the sheet in the note", () => {
    const p = company({ name: "X", kind: "Construcción", ruc: "0190000000001", workers: 85, line: "Plan SST" });
    expect(tagsForProspect(p)).toEqual(["Empresa"]);
    expect(conversionNote(p)).toBe(
      "Convertida desde Posibles clientes.\nRUC: 0190000000001\nTrabajadores: 85\nSector: Construcción\nServicios sugeridos: Plan SST",
    );
  });
});
