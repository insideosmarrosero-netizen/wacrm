import { describe, expect, it, vi } from "vitest";
import { officialPhone, placeName, planSync, readClosed, readCompany, sectorForCiiu, type SavedCompany } from "./prospectos-sync";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_BRAND = "saluddigna";
});

const raw = {
  ruc: "0190000000001",
  name: "EMPRESA EJEMPLO S.A.",
  expediente: "1",
  city: "CUENCA",
  province: "AZUAY",
  address: "AV. EJEMPLO 1 y OTRA",
  phone: "072834567",
  representative: "PEREZ ANA",
  representative_role: "GERENTE GENERAL",
  ciiu: "F4100.10",
  activity: "CONSTRUCCIÓN DE EDIFICIOS",
  workers: 85,
  workers_year: 2025,
};
const company = (over = {}) => readCompany({ ...raw, ...over })!;
const saved = (over: Partial<SavedCompany> = {}): SavedCompany => ({
  id: "a",
  name: raw.name,
  ruc: raw.ruc,
  city: "Cuenca",
  province: "Azuay",
  address: raw.address,
  phone: "+59372834567",
  whatsapp: null,
  kind: "Construcción",
  sector: raw.activity,
  expediente: "1",
  representative: "PEREZ ANA",
  representative_role: "GERENTE GENERAL",
  workers: 85,
  workers_year: 2025,
  legal_status: "ACTIVA",
  entity: "compania",
  establishments: null,
  ...over,
});

describe("reading the source", () => {
  it("cleans places, sectors and filler phones", () => {
    expect(placeName("CATAMAYO (LA TOMA)")).toBe("Catamayo");
    expect(placeName("SAN JUAN BOSCO DE CAÑAR")).toBe("San Juan Bosco de Cañar");
    expect(sectorForCiiu("C1010.22")).toBe("Alimentos y bebidas");
    expect(sectorForCiiu("C2599.99")).toBe("Industria y manufactura");
    expect(sectorForCiiu("M6920")).toBe("Servicios");
    expect(officialPhone("072000000")).toBeNull();
    expect(officialPhone("072999999")).toBeNull();
    expect(officialPhone("0991234567")).toBe("+593991234567");
  });

  it("rejects rows without a full RUC, a name or workers", () => {
    expect(readCompany({ ...raw, ruc: "123" })).toBeNull();
    expect(readCompany({ ...raw, name: "" })).toBeNull();
    expect(readCompany({ ...raw, workers: 0 })).toBeNull();
    expect(readCompany(null)).toBeNull();
  });

  it("accepts people and cooperatives without workers, and no other kind", () => {
    expect(readCompany({ ...raw, entity: "persona", workers: null, establishments: 3 })).toMatchObject({ workers: null, establishments: 3 });
    expect(readCompany({ ...raw, entity: "otra" })).toBeNull();
  });

  it("keeps only companies that are no longer active", () => {
    expect(readClosed([{ ruc: raw.ruc, status: "DISOLUCIÓN" }, { ruc: "0190000000002", status: "ACTIVA" }, null])).toEqual([
      { ruc: raw.ruc, status: "DISOLUCIÓN" },
    ]);
  });
});

describe("planSync", () => {
  it("adds a new company once", () => {
    const plan = planSync([company(), company()], []);
    expect(plan.insert).toHaveLength(1);
    expect(plan.insert[0]).toMatchObject({ kind: "Construcción", city: "Cuenca", workers: 85, priority: "Alta", phone_normalized: "59372834567" });
  });

  it("leaves an up to date company alone", () => {
    expect(planSync([company()], [saved()])).toEqual({ insert: [], update: [], unchanged: 1 });
  });

  it("follows the representative and a newer balance, and keeps what the team wrote", () => {
    const plan = planSync(
      [company({ representative: "LOPEZ LUIS", workers: 120, workers_year: 2026 })],
      [saved({ phone: "+59372111222", address: "Otra dirección", kind: "Servicios" })],
    );
    expect(plan.update).toEqual([{ id: "a", patch: { representative: "LOPEZ LUIS", workers: 120, workers_year: 2026 } }]);
  });

  it("keeps the workers the team wrote for a person or cooperative", () => {
    const person = company({ entity: "persona", workers: null, workers_year: null, establishments: 3 });
    const [insert] = planSync([person], []).insert;
    expect(insert).toMatchObject({ entity: "persona", workers: null, priority: "Baja", source: "SRI" });
    const row = saved({ entity: "persona", workers: 12, workers_year: null, establishments: 2 });
    expect(planSync([person], [row]).update).toEqual([{ id: "a", patch: { establishments: 3 } }]);
  });

  it("keeps a corrected number of workers until a newer balance", () => {
    expect(planSync([company()], [saved({ workers: 90 })]).unchanged).toBe(1);
  });

  it("completes a company typed in by hand without RUC", () => {
    const manual = saved({ ruc: null, name: "Empresa Ejemplo S.A.", workers: null, workers_year: null, phone: null, whatsapp: "+593991234567" });
    const plan = planSync([company()], [manual]);
    expect(plan.insert).toEqual([]);
    expect(plan.update[0].patch).toMatchObject({ ruc: raw.ruc, workers: 85 });
    expect(plan.update[0].patch).not.toHaveProperty("phone");
  });
});
