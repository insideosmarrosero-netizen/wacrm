"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorText, fromLocalInput, fvRpc, toLocalInput, uploadFvFile, useFvContext, type FvCase } from "@/lib/fv/client";
import { CHANNELS, EVENT_TYPES, INITIAL_SEVERITY, SEX } from "@/lib/fv/constants";
import { Field, FvBrandGate, FvHeader, Grid, Loading, NativeSelect, Notice, Section, fieldClass } from "@/components/fv/ui";

type Form = Record<string, string | boolean>;

const EMPTY: Form = {
  received_at: "",
  channel: "",
  channel_detail: "",
  reporter_name: "",
  reporter_profession: "",
  reporter_institution: "",
  reporter_contact: "",
  reporter_relation: "",
  patient_initials: "",
  patient_age: "",
  patient_sex: "",
  product_name: "",
  active_ingredient: "",
  concentration: "",
  presentation: "",
  lot_number: "",
  expiry_date: "",
  sanitary_registration: "",
  event_description: "",
  event_onset_date: "",
  event_current_status: "",
  event_evolution: "",
  event_type: "",
  initial_severity: "por_determinar",
  patient_status: "",
  needs_immediate_action: false,
  initial_classification_notes: "",
};

function NuevoCaso() {
  const fv = useFvContext();
  const router = useRouter();
  const [f, setF] = useState<Form>(() => ({ ...EMPTY, received_at: toLocalInput() }));
  const [files, setFiles] = useState<File[]>([]);
  const [saving, setSaving] = useState(false);
  const [created, setCreated] = useState<FvCase | null>(null);

  const set = (k: string) => (v: string | boolean) => setF((p) => ({ ...p, [k]: v }));
  const text = (k: string) => ({
    value: String(f[k] ?? ""),
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => set(k)(e.target.value),
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fv.accountId) return;
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(f)) {
        if (k === "received_at") payload[k] = fromLocalInput(String(v));
        else if (typeof v === "boolean") payload[k] = v;
        else if (v.trim() !== "") payload[k] = v.trim();
      }
      const c = await fvRpc<FvCase>("fv_create_case", { p_account: fv.accountId, p: payload });
      if (files.length && fv.canEdit) {
        for (const file of files) {
          await uploadFvFile({ accountId: fv.accountId, file, caseId: c.id, kind: "reporte_original" });
        }
      }
      toast.success(`Caso ${c.code} registrado`);
      if (fv.isMember) router.push(`/farmacovigilancia/${c.id}`);
      else setCreated(c);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  if (fv.loading) return <Loading />;

  if (created) {
    return (
      <div className="space-y-6">
        <FvHeader title="Sospecha registrada" />
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-8 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
          <p className="mt-3 text-lg font-semibold">{created.code}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            El caso quedó en el Registro Maestro y fue asignado al Responsable de Farmacovigilancia. Por confidencialidad,
            solo el equipo del SGFV puede ver su expediente. Conserva el código para cualquier comunicación.
          </p>
          <Button className="mt-4" variant="outline" onClick={() => { setCreated(null); setF({ ...EMPTY, received_at: toLocalInput() }); setFiles([]); }}>
            Registrar otra sospecha
          </Button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-6">
      <FvHeader
        title="Nuevo caso · Apertura"
        subtitle="PFV-001 · Registra la sospecha de inmediato. La falta de algún dato no impide el registro si hay información suficiente para iniciar la gestión."
      />

      {!fv.members.some((m) => m.fv_role === "rfv" && !m.revoked_at) && (
        <Notice tone="warn">
          Aún no hay un Responsable de Farmacovigilancia designado: el caso se registrará sin asignación. Un administrador
          debe designarlo en “Organización y accesos”.
        </Notice>
      )}

      <Section step="01" title="Recepción" description="Canal y momento en que EBIA tuvo conocimiento del evento: desde aquí corren los plazos.">
        <Grid>
          <Field label="Fecha y hora de recepción" required hint="Hora de Ecuador">
            <input type="datetime-local" className={fieldClass} required {...text("received_at")} />
          </Field>
          <Field label="Canal" required>
            <NativeSelect value={String(f.channel)} onChange={set("channel")} options={CHANNELS} required />
          </Field>
          <Field label="Detalle del canal" hint="Ej.: correo de origen, número de WhatsApp, visitador">
            <Input {...text("channel_detail")} />
          </Field>
        </Grid>
      </Section>

      <Section title="Notificador">
        <Grid cols={4}>
          <Field label="Nombre"><Input {...text("reporter_name")} /></Field>
          <Field label="Profesión (si aplica)"><Input {...text("reporter_profession")} /></Field>
          <Field label="Institución"><Input {...text("reporter_institution")} /></Field>
          <Field label="Teléfono o correo" hint="Genera la tarea de confirmar recepción (3 días hábiles)">
            <Input {...text("reporter_contact")} />
          </Field>
          <Field label="Relación con el paciente"><Input {...text("reporter_relation")} placeholder="Médico tratante, familiar…" /></Field>
        </Grid>
      </Section>

      <Section title="Paciente" description="Solo iniciales o código: nunca el nombre completo.">
        <Grid cols={4}>
          <Field label="Iniciales o código"><Input {...text("patient_initials")} maxLength={20} /></Field>
          <Field label="Edad o rango"><Input {...text("patient_age")} placeholder="34 / 30-40" /></Field>
          <Field label="Sexo"><NativeSelect value={String(f.patient_sex)} onChange={set("patient_sex")} options={SEX} /></Field>
          <Field label="Estado actual del paciente"><Input {...text("patient_status")} /></Field>
        </Grid>
      </Section>

      <Section title="Medicamento sospechoso" description="Nombre comercial o principio activo es obligatorio.">
        <Grid cols={4}>
          <Field label="Nombre comercial"><Input {...text("product_name")} /></Field>
          <Field label="Principio activo"><Input {...text("active_ingredient")} /></Field>
          <Field label="Concentración"><Input {...text("concentration")} /></Field>
          <Field label="Presentación"><Input {...text("presentation")} /></Field>
          <Field label="Lote"><Input {...text("lot_number")} /></Field>
          <Field label="Fecha de vencimiento"><input type="date" className={fieldClass} {...text("expiry_date")} /></Field>
          <Field label="Registro sanitario"><Input {...text("sanitary_registration")} /></Field>
        </Grid>
      </Section>

      <Section title="Evento">
        <div className="space-y-4">
          <Field label="Descripción del evento" required>
            <Textarea required rows={4} {...text("event_description")} />
          </Field>
          <Grid>
            <Field label="Fecha de inicio"><input type="date" className={fieldClass} {...text("event_onset_date")} /></Field>
            <Field label="Estado actual del evento"><Input {...text("event_current_status")} /></Field>
            <Field label="Evolución conocida"><Input {...text("event_evolution")} /></Field>
          </Grid>
        </div>
      </Section>

      <Section step="·" title="Clasificación inicial" description="Preliminar (PFV-001 §9). Puede modificarse durante la investigación.">
        <Grid>
          <Field label="Tipo de evento"><NativeSelect value={String(f.event_type)} onChange={set("event_type")} options={EVENT_TYPES} /></Field>
          <Field label="Gravedad preliminar">
            <NativeSelect value={String(f.initial_severity)} onChange={(v) => set("initial_severity")(v || "por_determinar")} options={INITIAL_SEVERITY} placeholder="Por determinar" />
          </Field>
          <Field label="¿Requiere actuación inmediata?">
            <label className="flex h-9 items-center gap-2 text-sm">
              <input type="checkbox" checked={Boolean(f.needs_immediate_action)} onChange={(e) => set("needs_immediate_action")(e.target.checked)} />
              Sí, escalar de inmediato al RFV
            </label>
          </Field>
        </Grid>
        <div className="mt-4">
          <Field label="Notas de clasificación"><Textarea rows={2} {...text("initial_classification_notes")} /></Field>
        </div>
      </Section>

      {fv.canEdit && (
        <Section title="Adjuntos" description="Informes, recetas, fotos o correos recibidos.">
          <input type="file" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} className="text-sm" />
        </Section>
      )}

      <div className="flex justify-end gap-2 pb-8">
        <Button type="button" variant="outline" onClick={() => router.back()}>Cancelar</Button>
        <Button type="submit" disabled={saving}>
          {saving && <Loader2 className="animate-spin" />} Registrar caso
        </Button>
      </div>
    </form>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <NuevoCaso />
    </FvBrandGate>
  );
}
