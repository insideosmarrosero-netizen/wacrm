import { describe, expect, it } from "vitest";
import { newCompany, noticeFor, patchForCompany, readDiagnostic, type DiagnosticInput } from "./diagnosticos";

const sent = {
  code: "c".repeat(32), company: "Empresa de prueba", ruc: "0190000000001", contact_name: "Ana Prueba", contact_role: "Gerencia",
  email: "ana@example.com", phone: "+593999999999", meeting: "video", workers: 65, activity: "Industria o manufactura", score: 50, level: "camino",
  points: [{ area: "Salud", name: "Médico ocupacional", answer: "no", step: "Asignar la cobertura." }],
  profile: { trabajadores: 65 }, answers: { medico: "no" }, consent_at: "2026-12-31T15:00:00Z", marketing_at: null, policy_version: "v1",
};
const read = (o = {}) => readDiagnostic({ ...sent, ...o });

describe("readDiagnostic", () => {
  it("accepts a complete one", () => {
    expect(read()).toMatchObject({ phone: "+593999999999", ruc: "0190000000001", marketing_at: null });
    expect(read({ ruc: null })).toMatchObject({ ruc: null });
  });
  it.each([["consent_at", null], ["code", "short"], ["ruc", "12"], ["email", "x"], ["phone", "0999999999"], ["level", "toString"], ["meeting", "x"], ["score", 101], ["workers", 0], ["points", []], ["points", [null]], ["profile", null], ["marketing_at", "x"]])(
    "names %s when it is wrong",
    (field, value) => expect(read({ [field]: value })).toBe(field),
  );
  it("rejects what is not an object", () => expect(readDiagnostic(null)).toBe("body"));
});

describe("company", () => {
  const d = read() as DiagnosticInput;
  it("fills blanks only", () => {
    expect(patchForCompany(d, { id: "1", status: "nuevo", contact_person: "Otra persona", email: null, whatsapp: "099" })).toEqual({ email: "ana@example.com", status: "interesado" });
  });
  it.each(["descartado", "convertido", "interesado"] as const)("keeps the status %s", (status) => {
    expect(patchForCompany(d, { id: "1", status, contact_person: "x", email: "x", whatsapp: "x" })).toEqual({});
  });
  it("adds a new one and writes the notice", () => {
    expect(newCompany(d)).toMatchObject({ status: "interesado", kind: "Industria y manufactura", phone_normalized: "593999999999" });
    expect(noticeFor(d).body).toBe("En camino, 50 %. 65 trabajadores. Ana Prueba (Gerencia) prefiere la reunión por video.");
  });
});
