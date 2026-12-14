"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { errorText, fvRpc, toLocalInput, uploadFvFile, useSgContext } from "@/lib/fv/client";
import {
  TV_CLASS_FIELDS,
  TV_DEVICE_FIELDS,
  TV_EVENT_FIELDS,
  TV_IMMEDIATE_FIELDS,
  TV_PATIENT_FIELDS,
  TV_RECEPTION_FIELDS,
  TV_REPORTER_FIELDS,
  TV_USE_FIELDS,
  type TvCase,
} from "@/lib/fv/tv";
import { FvBrandGate, FvHeader, Loading, Notice, Section } from "@/components/fv/ui";
import { RecordForm, toForm, toPatch, type FieldDef, type FormValues } from "@/components/sg/form";

const ALL: FieldDef[] = [
  ...TV_RECEPTION_FIELDS, ...TV_REPORTER_FIELDS, ...TV_PATIENT_FIELDS, ...TV_DEVICE_FIELDS,
  ...TV_EVENT_FIELDS, ...TV_USE_FIELDS, ...TV_IMMEDIATE_FIELDS, ...TV_CLASS_FIELDS,
];
const SERIOUS = ["muerte", "deterioro_grave", "amenaza_salud_publica"];

function NuevoReporte() {
  const ctx = useSgContext("tv");
  const router = useRouter();
  const [v, setV] = useState<FormValues>(() => ({ ...toForm(null, ALL), received_at: toLocalInput() }));
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<TvCase | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ctx.accountId) return;
    setBusy(true);
    try {
      const c = await fvRpc<TvCase>("tv_create_case", { p_account: ctx.accountId, p: toPatch(v, ALL) });
      if (files.length && ctx.canEdit) {
        for (const file of files) await uploadFvFile({ accountId: ctx.accountId, file, tvCaseId: c.id, kind: "evidencia" });
      }
      toast.success(`Caso ${c.code} registrado`);
      if (ctx.isMember) router.push(`/tecnovigilancia/${c.id}`);
      else setCreated(c);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  if (ctx.loading) return <Loading />;
  if (created) {
    return (
      <div className="space-y-6">
        <FvHeader system="tv" title="Reporte registrado" />
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-8 text-center">
          <CheckCircle2 className="mx-auto h-8 w-8 text-emerald-600" />
          <p className="mt-3 text-lg font-semibold">{created.code}</p>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
            El reporte quedó en RTV-001 y fue asignado al Responsable de Tecnovigilancia. No repares, alteres, deseches ni devuelvas el dispositivo
            hasta recibir instrucciones, salvo necesidad clínica o de seguridad inmediata documentada.
          </p>
          <Button className="mt-4" variant="outline" onClick={() => { setCreated(null); setV({ ...toForm(null, ALL), received_at: toLocalInput() }); }}>Registrar otro</Button>
        </div>
      </div>
    );
  }

  const section = (title: string, fields: FieldDef[], description?: string, cols: 2 | 3 | 4 = 3) => (
    <Section title={title} description={description}>
      <RecordForm fields={fields} values={v} onChange={(next) => setV(next)} cols={cols} />
    </Section>
  );

  return (
    <form onSubmit={submit} className="space-y-6 pb-8">
      <FvHeader system="tv" title="Nuevo reporte · FTV-001"
        subtitle="PTV-001 · Remite el reporte el mismo día. La falta de algún dato no impide el registro." />
      {!ctx.members.some((m) => m.fv_role === "rfv" && !m.revoked_at) && (
        <Notice tone="warn">Aún no hay Responsable de Tecnovigilancia designado: el caso quedará sin asignación hasta que un administrador lo designe en “Organización”.</Notice>
      )}
      {SERIOUS.includes(String(v.consequence)) && (
        <Notice tone="danger">Caso grave: se escala de inmediato y la evaluación inicial vence ya. Prioriza la seguridad de las personas.</Notice>
      )}
      {section("01 · Recepción", TV_RECEPTION_FIELDS)}
      {section("Acciones inmediatas de seguridad", TV_IMMEDIATE_FIELDS, "EBIA no sustituye la valoración médica ni emite recomendaciones clínicas fuera de su competencia.")}
      {section("Notificador", TV_REPORTER_FIELDS)}
      {section("Paciente o usuario", TV_PATIENT_FIELDS, "Solo código o iniciales.", 4)}
      {section("Dispositivo", TV_DEVICE_FIELDS, undefined, 4)}
      {section("Evento", TV_EVENT_FIELDS)}
      {section("Uso y entorno", TV_USE_FIELDS, undefined, 4)}
      {section("Clasificación inicial (PTV-001 §10)", TV_CLASS_FIELDS)}
      {ctx.canEdit && (
        <Section title="Evidencias" description="Fotografías, videos, errores/logs, informes, historial de servicio, etiquetas.">
          <input type="file" multiple className="text-sm" onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
        </Section>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>Cancelar</Button>
        <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Registrar reporte</Button>
      </div>
    </form>
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <NuevoReporte />
    </FvBrandGate>
  );
}
