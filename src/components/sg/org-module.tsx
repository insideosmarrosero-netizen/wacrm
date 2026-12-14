"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { createClient } from "@/lib/supabase/client";
import { errorText, fmtDateTime, fvRpc, useSgContext } from "@/lib/fv/client";
import { FV_ROLES, RESPONSIBLE_LABEL, labelOf, type SgSystem } from "@/lib/fv/constants";
import { Field, FvHeader, Grid, Loading, NativeSelect, Notice, Section, fieldClass } from "@/components/fv/ui";

interface Settings {
  serious_deadline_days: number;
  serious_deadline_kind: string;
  nonserious_deadline_days: number | null;
  nonserious_deadline_kind: string;
  tv_public_health_hours: number;
  tv_serious_days: number;
  tv_other_days: number;
  tv_final_report_months: number;
}

const KIND = [
  { value: "calendario", label: "días calendario" },
  { value: "habiles", label: "días hábiles" },
];

export function OrgModule({ system }: { system: SgSystem }) {
  const fv = useSgContext(system);
  const roles = FV_ROLES.map((r) => (r.value === "rfv" ? { ...r, label: RESPONSIBLE_LABEL[system] } : r));
  const [person, setPerson] = useState("");
  const [role, setRole] = useState("");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<{ id: string; reason: string } | null>(null);
  const [s, setS] = useState<Settings | null>(null);
  const [sReason, setSReason] = useState("");

  useEffect(() => {
    if (!fv.accountId) return;
    createClient().from("fv_settings").select("*").eq("account_id", fv.accountId).maybeSingle()
      .then(({ data }) => setS((data as Settings | null) ?? { serious_deadline_days: 15, serious_deadline_kind: "calendario", nonserious_deadline_days: null, nonserious_deadline_kind: "calendario", tv_public_health_hours: 48, tv_serious_days: 10, tv_other_days: 30, tv_final_report_months: 6 }));
  }, [fv.accountId]);

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(ok);
      await fv.reload();
      return true;
    } catch (e) {
      toast.error(errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (fv.loading) return <Loading />;

  const active = fv.members.filter((m) => !m.revoked_at);
  const history = fv.members.filter((m) => m.revoked_at);
  const canSettings = fv.isAdmin || fv.myRole === "rfv";
  const sysName = system === "fv" ? "SGFV" : "SGTV";

  return (
    <div className="space-y-6 pb-10">
      <FvHeader
        system={system}
        title="Organización y accesos"
        subtitle={`Designación del ${RESPONSIBLE_LABEL[system]}, su suplente y el personal autorizado del ${sysName}.`}
      />

      <Notice>
        Solo las personas designadas aquí pueden ver los casos (confidencialidad de paciente y notificador). Cualquier
        colaborador de la cuenta puede registrar una sospecha nueva. Retirar un acceso no borra el historial: queda la fecha
        de asignación, la de retiro y el motivo.
      </Notice>

      <Section title="Personal designado" description="Una sola persona por rol de RFV y de suplente. Designar a otra persona reemplaza a la anterior.">
        {active.length === 0 ? (
          <p className="text-sm text-muted-foreground">Aún no hay nadie designado.</p>
        ) : (
          <ul className="divide-y divide-border">
            {active.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                <div>
                  <p className="font-medium">{fv.nameOf(m.user_id)}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {labelOf(roles, m.fv_role)} · desde {fmtDateTime(m.designated_at)} · designó {fv.nameOf(m.designated_by)}
                    {m.notes && ` · ${m.notes}`}
                  </p>
                </div>
                {fv.isAdmin && revoking?.id !== m.id && (
                  <Button size="xs" variant="ghost" onClick={() => setRevoking({ id: m.id, reason: "" })}>Retirar acceso</Button>
                )}
                {revoking?.id === m.id && (
                  <form
                    className="flex w-full gap-2 sm:w-auto"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (await act(() => fvRpc("fv_revoke_member", { p_member: m.id, p_reason: revoking.reason }), "Acceso retirado")) setRevoking(null);
                    }}
                  >
                    <Input required autoFocus className="h-8" placeholder="Motivo del retiro" value={revoking.reason} onChange={(e) => setRevoking({ ...revoking, reason: e.target.value })} />
                    <Button size="sm" type="submit" variant="destructive" disabled={busy}>Retirar</Button>
                    <Button size="sm" type="button" variant="ghost" onClick={() => setRevoking(null)}>×</Button>
                  </form>
                )}
              </li>
            ))}
          </ul>
        )}

        {fv.isAdmin ? (
          <form
            className="mt-5 grid gap-3 border-t border-border pt-4 sm:grid-cols-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => fvRpc("fv_set_member", { p_account: fv.accountId, p_user: person, p_role: role, p_notes: notes || null, p_system: system }), "Designación registrada")) {
                setPerson(""); setRole(""); setNotes("");
              }
            }}
          >
            <Field label="Persona" required>
              <select className={fieldClass} required value={person} onChange={(e) => setPerson(e.target.value)}>
                <option value="">Seleccionar…</option>
                {fv.people.map((p) => <option key={p.user_id} value={p.user_id}>{p.full_name?.trim() || p.email}</option>)}
              </select>
            </Field>
            <Field label={`Rol en el ${sysName}`} required><NativeSelect value={role} onChange={setRole} options={roles} required /></Field>
            <Field label="Profesión / documento de designación"><Input className="h-9" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ej.: Q.F., designación EV-FV-002" /></Field>
            <div className="flex items-end">
              <Button type="submit" disabled={busy} className="w-full">{busy && <Loader2 className="animate-spin" />} Designar</Button>
            </div>
          </form>
        ) : (
          <p className="mt-4 text-xs text-muted-foreground">Solo un administrador de la cuenta puede designar o retirar personal.</p>
        )}
        <p className="mt-3 text-[11px] text-muted-foreground">
          ¿La persona no aparece? Invítala primero a la cuenta desde Configuración → Miembros.
        </p>
      </Section>

      {history.length > 0 && (
        <Section title="Historial de accesos retirados" description="Evidencia de control de accesos (EV-FV-008).">
          <ul className="divide-y divide-border text-sm">
            {history.map((m) => (
              <li key={m.id} className="py-2">
                <span className="font-medium">{fv.nameOf(m.user_id)}</span>
                <span className="text-muted-foreground"> · {labelOf(roles, m.fv_role)} · {fmtDateTime(m.designated_at)} → {fmtDateTime(m.revoked_at)} · retiró {fv.nameOf(m.revoked_by)}: {m.revoke_reason}</span>
              </li>
            ))}
          </ul>
        </Section>
      )}

      {s && system === "fv" && (
        <Section
          title="Plazos de notificación a ARCSA"
          description="Se cuentan desde la fecha de recepción (conocimiento del caso). Ajusta según PFV-003 y el instructivo vigente de ARCSA."
        >
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => fvRpc("fv_update_settings", { p_account: fv.accountId, p: { serious_deadline_days: s.serious_deadline_days, serious_deadline_kind: s.serious_deadline_kind, nonserious_deadline_kind: s.nonserious_deadline_kind, nonserious_deadline_days: s.nonserious_deadline_days ?? "", reason: sReason } }), "Plazos actualizados")) setSReason("");
            }}
          >
            <Grid cols={4}>
              <Field label="Casos graves" required>
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.serious_deadline_days}
                  onChange={(e) => setS({ ...s, serious_deadline_days: Number(e.target.value) })} />
              </Field>
              <Field label="Cómputo">
                <NativeSelect value={s.serious_deadline_kind} disabled={!canSettings} onChange={(v) => setS({ ...s, serious_deadline_kind: v || "calendario" })} options={KIND} />
              </Field>
              <Field label="Casos no graves" hint="Vacío = se ingresa la fecha en cada decisión">
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.nonserious_deadline_days ?? ""}
                  onChange={(e) => setS({ ...s, nonserious_deadline_days: e.target.value ? Number(e.target.value) : null })} />
              </Field>
              <Field label="Cómputo">
                <NativeSelect value={s.nonserious_deadline_kind} disabled={!canSettings} onChange={(v) => setS({ ...s, nonserious_deadline_kind: v || "calendario" })} options={KIND} />
              </Field>
            </Grid>
            {canSettings && (
              <div className="flex items-end gap-2">
                <Field label="Justificación del cambio" className="flex-1"><Input className="h-9" required value={sReason} onChange={(e) => setSReason(e.target.value)} /></Field>
                <Button type="submit" disabled={busy}>Guardar plazos</Button>
              </div>
            )}
          </form>
        </Section>
      )}

      {s && system === "tv" && (
        <Section
          title="Plazos de notificación a ARCSA (PTV-002 §12)"
          description="Se cuentan desde la confirmación del evento. La investigación no retrasa el reporte inicial."
        >
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (await act(() => fvRpc("fv_update_settings", { p_account: fv.accountId, p: { tv_public_health_hours: s.tv_public_health_hours, tv_serious_days: s.tv_serious_days, tv_other_days: s.tv_other_days, tv_final_report_months: s.tv_final_report_months, reason: sReason } }), "Plazos actualizados")) setSReason("");
            }}
          >
            <Grid cols={4}>
              <Field label="Amenaza a la salud pública (horas)">
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.tv_public_health_hours} onChange={(e) => setS({ ...s, tv_public_health_hours: Number(e.target.value) })} />
              </Field>
              <Field label="Muerte o deterioro grave (días)">
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.tv_serious_days} onChange={(e) => setS({ ...s, tv_serious_days: Number(e.target.value) })} />
              </Field>
              <Field label="Otros reportables (días)">
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.tv_other_days} onChange={(e) => setS({ ...s, tv_other_days: Number(e.target.value) })} />
              </Field>
              <Field label="Reporte final (meses)">
                <Input type="number" min={1} className="h-9" disabled={!canSettings} value={s.tv_final_report_months} onChange={(e) => setS({ ...s, tv_final_report_months: Number(e.target.value) })} />
              </Field>
            </Grid>
            {canSettings && (
              <div className="flex items-end gap-2">
                <Field label="Justificación del cambio" className="flex-1"><Input className="h-9" required value={sReason} onChange={(e) => setSReason(e.target.value)} /></Field>
                <Button type="submit" disabled={busy}>Guardar plazos</Button>
              </div>
            )}
          </form>
        </Section>
      )}
    </div>
  );
}

