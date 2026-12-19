"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, KeyRound, Save, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { DEFAULT_SETTINGS, type InvoiceSettings } from "@/lib/facturacion/model";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate } from "@/components/operaciones/shared";

const EDIT_FIELDS = [
  "ambiente",
  "ruc",
  "razon_social",
  "nombre_comercial",
  "dir_matriz",
  "dir_establecimiento",
  "estab",
  "pto_emi",
  "secuencial_inicial",
  "obligado_contabilidad",
  "contribuyente_especial",
  "agente_retencion",
  "contribuyente_rimpe",
  "telefono",
  "email",
  "whatsapp_template",
] as const;

const RIMPE = [
  { value: "", label: "No aplica" },
  { value: "CONTRIBUYENTE RÉGIMEN RIMPE", label: "Contribuyente Régimen RIMPE (emprendedor)" },
  { value: "CONTRIBUYENTE NEGOCIO POPULAR - RÉGIMEN RIMPE", label: "Negocio popular - Régimen RIMPE" },
];

function Field({ label, hint, children, className }: { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

export function FacturacionConfig() {
  const { accountId, isOwner } = useAuth();
  const [s, setS] = useState<InvoiceSettings | null>(null);
  const [exists, setExists] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [lastSeq, setLastSeq] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [{ data, error: err }, { data: counters }] = await Promise.all([
      db.from("fe_settings").select("*").eq("account_id", accountId).maybeSingle(),
      db.from("fe_counters").select("ambiente, last_seq").eq("account_id", accountId).eq("ambiente", 2),
    ]);
    if (err) {
      setError("No se pudo cargar la configuración.");
      return;
    }
    setExists(!!data);
    setS({ ...DEFAULT_SETTINGS, ...((data as Partial<InvoiceSettings> | null) ?? {}) });
    const max = Math.max(0, ...((counters ?? []) as { last_seq: number }[]).map((c) => c.last_seq));
    setLastSeq(max || null);
  }, [accountId]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const set = <K extends keyof InvoiceSettings>(k: K, v: InvoiceSettings[K]) => setS((p) => (p ? { ...p, [k]: v } : p));

  const save = async () => {
    if (!s || !accountId) return;
    if (s.ruc && !/^\d{13}$/.test(s.ruc)) return toast.error("El RUC debe tener 13 dígitos.");
    if (!/^\d{3}$/.test(s.estab) || !/^\d{3}$/.test(s.pto_emi)) return toast.error("Establecimiento y punto de emisión llevan 3 dígitos (ej.: 001).");
    if (!(s.secuencial_inicial >= 1)) return toast.error("El próximo número debe ser 1 o mayor.");
    if (s.ambiente === 2 && !window.confirm("Vas a emitir en PRODUCCIÓN: las facturas tendrán validez tributaria. ¿Continuar?")) return;
    setSaving(true);
    const row: Record<string, unknown> = { account_id: accountId };
    for (const k of EDIT_FIELDS) {
      const v = s[k];
      row[k] = typeof v === "string" ? v.trim() || null : v;
    }
    const { error: err } = await createClient().from("fe_settings").upsert(row, { onConflict: "account_id" });
    setSaving(false);
    if (err) return toast.error("No se pudo guardar la configuración.");
    toast.success("Configuración guardada");
    load();
  };

  if (error) return <ErrorNote text={error} />;
  if (!s) return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;
  const ro = !isOwner;

  return (
    <div className="space-y-5 pb-24">
      <Link href="/facturacion" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" aria-hidden /> Facturas
      </Link>
      {ro && <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">Solo el propietario cambia esta configuración.</p>}
      {!exists && !ro && (
        <p className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          Revisa los datos del emisor, sube la firma electrónica y guarda. Empieza en el ambiente de pruebas.
        </p>
      )}

      <section className="space-y-3 rounded-xl border p-4">
        <h3 className="font-semibold">Ambiente del SRI</h3>
        <div className="flex flex-wrap gap-2">
          {([1, 2] as const).map((a) => (
            <button
              key={a}
              disabled={ro}
              onClick={() => set("ambiente", a)}
              className={cn(
                "rounded-lg border px-3 py-2 text-sm",
                s.ambiente === a ? (a === 2 ? "border-emerald-600 bg-emerald-600 text-white" : "border-amber-500 bg-amber-500 text-white") : "hover:bg-muted",
              )}
            >
              {a === 1 ? "Pruebas (sin validez tributaria)" : "Producción"}
            </button>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Antes de pasar a producción, emite algunas facturas de prueba y confirma que el SRI las autoriza.
        </p>
      </section>

      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
        <h3 className="font-semibold sm:col-span-2">Emisor</h3>
        <Field label="RUC">
          <input className={fieldClass} disabled={ro} inputMode="numeric" value={s.ruc ?? ""} onChange={(e) => set("ruc", e.target.value.trim())} />
        </Field>
        <Field label="Razón social (como consta en el RUC)">
          <input className={fieldClass} disabled={ro} value={s.razon_social ?? ""} onChange={(e) => set("razon_social", e.target.value)} />
        </Field>
        <Field label="Nombre comercial">
          <input className={fieldClass} disabled={ro} value={s.nombre_comercial ?? ""} onChange={(e) => set("nombre_comercial", e.target.value)} />
        </Field>
        <Field label="Dirección de la matriz *">
          <input className={fieldClass} disabled={ro} value={s.dir_matriz ?? ""} onChange={(e) => set("dir_matriz", e.target.value)} />
        </Field>
        <Field label="Dirección del establecimiento" hint="Déjala vacía si es la misma de la matriz.">
          <input className={fieldClass} disabled={ro} value={s.dir_establecimiento ?? ""} onChange={(e) => set("dir_establecimiento", e.target.value)} />
        </Field>
        <Field label="Obligado a llevar contabilidad">
          <select className={fieldClass} disabled={ro} value={s.obligado_contabilidad ? "SI" : "NO"} onChange={(e) => set("obligado_contabilidad", e.target.value === "SI")}>
            <option value="SI">Sí</option>
            <option value="NO">No</option>
          </select>
        </Field>
        <Field label="Contribuyente especial (Nro. de resolución)" hint="Vacío si no aplica.">
          <input className={fieldClass} disabled={ro} value={s.contribuyente_especial ?? ""} onChange={(e) => set("contribuyente_especial", e.target.value)} />
        </Field>
        <Field label="Agente de retención (Nro. de resolución)" hint="Vacío si no aplica.">
          <input className={fieldClass} disabled={ro} inputMode="numeric" value={s.agente_retencion ?? ""} onChange={(e) => set("agente_retencion", e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Régimen RIMPE">
          <select className={fieldClass} disabled={ro} value={s.contribuyente_rimpe ?? ""} onChange={(e) => set("contribuyente_rimpe", e.target.value || null)}>
            {RIMPE.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Teléfono y correo en el RIDE">
          <div className="flex gap-2">
            <input className={fieldClass} disabled={ro} value={s.telefono ?? ""} onChange={(e) => set("telefono", e.target.value)} />
            <input className={fieldClass} disabled={ro} value={s.email ?? ""} onChange={(e) => set("email", e.target.value)} />
          </div>
        </Field>
      </section>

      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-3">
        <h3 className="font-semibold sm:col-span-3">Numeración</h3>
        <Field label="Establecimiento">
          <input className={fieldClass} disabled={ro} maxLength={3} value={s.estab} onChange={(e) => set("estab", e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field label="Punto de emisión">
          <input className={fieldClass} disabled={ro} maxLength={3} value={s.pto_emi} onChange={(e) => set("pto_emi", e.target.value.replace(/\D/g, ""))} />
        </Field>
        <Field
          label="Próximo número en producción"
          hint={lastSeq ? `Última factura emitida en producción desde el CRM: ${lastSeq}.` : "El último número de tu sistema anterior + 1."}
        >
          <input
            type="number"
            min="1"
            className={fieldClass}
            disabled={ro}
            value={s.secuencial_inicial}
            onChange={(e) => set("secuencial_inicial", Math.max(1, Math.round(Number(e.target.value) || 1)))}
          />
        </Field>
      </section>

      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
        <h3 className="font-semibold sm:col-span-2">Aviso por WhatsApp</h3>
        <Field
          label="Plantilla para avisar la factura fuera de las 24 h"
          hint="Nombre de la plantilla aprobada por Meta (ej.: ebia_factura_emitida). Vacío: solo se avisa si la conversación está abierta."
          className="sm:col-span-2"
        >
          <input className={fieldClass} disabled={ro} value={s.whatsapp_template ?? ""} onChange={(e) => set("whatsapp_template", e.target.value)} />
        </Field>
      </section>

      {!ro && (
        <div className="flex justify-end">
          <Button disabled={saving} onClick={save}>
            <Save className="size-4" aria-hidden /> {saving ? "Guardando…" : "Guardar configuración"}
          </Button>
        </div>
      )}

      <CertificateCard settings={s} readOnly={ro || !exists} onChange={load} />
    </div>
  );
}

function CertificateCard({ settings: s, readOnly, onChange }: { settings: InvoiceSettings; readOnly: boolean; onChange: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());
  const expired = s.cert_valid_to ? new Date(s.cert_valid_to).getTime() < now : false;
  const soon = s.cert_valid_to ? new Date(s.cert_valid_to).getTime() - now < 30 * 86_400_000 : false;

  const upload = async () => {
    if (!file || !password) return toast.error("Elige el archivo .p12 y escribe su clave.");
    setBusy(true);
    const fd = new FormData();
    fd.append("file", file);
    fd.append("password", password);
    const res = await fetch("/api/facturacion/certificado", { method: "POST", body: fd });
    const json = (await res.json().catch(() => ({}))) as { error?: string; subject?: string };
    setBusy(false);
    setPassword("");
    if (!res.ok) return toast.error(json.error || "No se pudo guardar la firma.");
    toast.success(`Firma de ${json.subject ?? "EBIA"} guardada`);
    setFile(null);
    onChange();
  };

  const remove = async () => {
    if (!window.confirm("¿Quitar la firma electrónica? No podrás emitir facturas hasta subir otra.")) return;
    setBusy(true);
    const res = await fetch("/api/facturacion/certificado", { method: "DELETE" });
    setBusy(false);
    if (!res.ok) return toast.error("No se pudo quitar la firma.");
    toast.success("Firma eliminada");
    onChange();
  };

  return (
    <section className="space-y-3 rounded-xl border p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <KeyRound className="size-4" aria-hidden /> Firma electrónica (.p12)
      </h3>
      {s.cert_uploaded_at ? (
        <div className={cn("rounded-lg border p-3 text-sm", expired ? "border-red-500/40 bg-red-500/5" : soon ? "border-amber-500/40 bg-amber-500/5" : "")}>
          <div>
            <strong>{s.cert_subject}</strong>
          </div>
          <div className="text-muted-foreground">
            {expired ? "Caducó" : "Vence"} el {fmtDate(s.cert_valid_to)} · subida el {fmtDate(s.cert_uploaded_at, true)}
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Aún no hay firma electrónica. Sin ella no se pueden emitir facturas.</p>
      )}
      <p className="text-xs text-muted-foreground">
        El archivo y su clave se guardan cifrados en el servidor y nunca se muestran de nuevo. Solo el propietario puede cambiarlos.
      </p>
      {readOnly ? (
        <p className="text-xs text-muted-foreground">Guarda primero la configuración del emisor para poder subir la firma.</p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          <input
            type="file"
            accept=".p12,.pfx,application/x-pkcs12"
            className="text-sm sm:col-span-1"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <input
            type="password"
            autoComplete="off"
            placeholder="Clave de la firma"
            className={fieldClass}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <div className="flex gap-2">
            <Button disabled={busy || !file || !password} onClick={upload}>
              {busy ? "Verificando…" : s.cert_uploaded_at ? "Reemplazar firma" : "Subir firma"}
            </Button>
            {s.cert_uploaded_at && (
              <Button variant="ghost" disabled={busy} onClick={remove} aria-label="Quitar firma">
                <Trash2 className="size-4" aria-hidden />
              </Button>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
