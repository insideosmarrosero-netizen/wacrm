"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { Download, ExternalLink, MessageCircle, Pencil, Plus, RefreshCw, Upload, UserPlus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { findExistingContact } from "@/lib/contacts/dedupe";
import {
  CSV_TEMPLATE,
  DUPLICATE_LABEL,
  ENTITIES,
  KINDS,
  LINES,
  PRIORITIES,
  PROSPECT_COLUMNS,
  REGIONS,
  SIZES,
  STATUSES,
  STATUS_LABEL,
  cleanProspect,
  conversionNote,
  ecuadorDigits,
  emptyProspect,
  filterProspects,
  fold,
  isClosed,
  parseCsv,
  parseWorkers,
  pipelineForProspect,
  planImport,
  prospectKey,
  rowsToProspects,
  splitLines,
  tagsForProspect,
  waLink,
  type ImportPlan,
  type Prospect,
  type ProspectFilter,
  type ProspectInput,
  type ProspectStatus,
} from "@/lib/operaciones/prospectos";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";
import { parseInternationalPhone } from "@/lib/whatsapp/phone-utils";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { CompanyDiagnostic } from "./diagnostico-empresa";
import { OptOutNotice } from "@/components/workcare/aviso-baja";
import { ErrorNote, fieldClass, memberName, useMembers, type Member } from "./shared";

const PAGE = 1000;
const T = PROSPECT_BRAND.text;
const COMPANY = PROSPECT_BRAND.company;
const BY_CITY = PROSPECT_BRAND.place === "city";

async function readAllProspects(): Promise<Prospect[]> {
  const supabase = createClient();
  const out: Prospect[] = [];
  for (let from = 0; ; from += PAGE) {
    let query = supabase.from("prospects").select(PROSPECT_COLUMNS);
    if (COMPANY) query = query.order("workers", { ascending: false, nullsFirst: false });
    // An import shares created_at: id keeps the pages from overlapping.
    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...((data ?? []) as unknown as Prospect[]));
    if (!data || data.length < PAGE) return out;
  }
}

const STATUS_TONE: Record<ProspectStatus, string> = {
  nuevo: "border-border text-muted-foreground",
  contactado: "border-sky-500/40 text-sky-700 dark:text-sky-400",
  interesado: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  descartado: "border-border text-muted-foreground line-through",
  convertido: "border-emerald-500/40 text-emerald-700 dark:text-emerald-400",
};

const PRIORITY_TONE: Record<string, string> = {
  Alta: "border-red-500/40 text-red-600 dark:text-red-400",
  Media: "border-amber-500/40 text-amber-700 dark:text-amber-400",
  Baja: "border-border text-muted-foreground",
};

/** Text fields of a prospect, trimmed, empty → null (name stays a string). */
function toRow(p: ProspectInput) {
  const c = cleanProspect(p);
  const t = (v: string | null) => (v && v.trim() ? v.trim() : null);
  return {
    name: c.name,
    contact_person: t(c.contact_person),
    priority: t(c.priority),
    sector: t(c.sector),
    address: t(c.address),
    verified: t(c.verified),
    city: t(c.city),
    province: t(c.province),
    region: t(c.region),
    kind: t(c.kind),
    line: t(c.line),
    phone: t(c.phone),
    whatsapp: t(c.whatsapp),
    phone_normalized: prospectKey(c) || null,
    email: t(c.email),
    website: t(c.website),
    source: t(c.source),
    notes: t(c.notes),
    // Columns that exist only where migration 084 ran.
    ...(COMPANY ? { ruc: c.ruc ?? null, workers: c.workers ?? null } : {}),
  };
}

/** Place used to sum up an import: city or region, by brand. */
function placeOf(p: ProspectInput) {
  return BY_CITY ? p.city || "Sin ciudad" : p.region || "Sin región";
}

function webHref(w: string) {
  return /^https?:\/\//i.test(w) ? w : `https://${w}`;
}

// ---------------------------------------------------------------- KPI

function Kpi({ label, value, active, onClick, tone }: { label: string; value: number; active: boolean; onClick: () => void; tone?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "rounded-xl border bg-card p-4 text-left transition-colors hover:bg-muted/40",
        active ? "border-primary ring-2 ring-primary/30" : "border-border",
      )}
    >
      <p className="text-[11px] font-medium text-muted-foreground">{label}</p>
      <p className={cn("mt-1 text-2xl font-semibold tabular-nums text-foreground", tone)}>{value}</p>
    </button>
  );
}

// ---------------------------------------------------------------- edit dialog

function Field({ id, label, value, onChange, className, type = "text" }: { id: string; label: string; value: string | null; onChange: (v: string) => void; className?: string; type?: string }) {
  return (
    <div className={cn("space-y-1.5", className)}>
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} type={type} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}

function ListField({ id, label, value, options, onChange }: { id: string; label: string; value: string | null; options: readonly string[]; onChange: (v: string) => void }) {
  const listId = `${id}-opts`;
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} list={listId} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </div>
  );
}

function ProspectDialog({
  open,
  onOpenChange,
  initial,
  members,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial: Prospect | null;
  members: Member[];
  onSaved: () => void;
}) {
  const { accountId, isOwner, isAdmin } = useAuth();
  const [form, setForm] = useState<ProspectInput>(emptyProspect());
  const [status, setStatus] = useState<ProspectStatus>("nuevo");
  const [assigned, setAssigned] = useState("");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog reset on open
    setForm(initial ? { ...emptyProspect(), ...initial } : emptyProspect());
    setStatus(initial?.status ?? "nuevo");
    setAssigned(initial?.assigned_to ?? "");
  }, [open, initial]);
  const set = <K extends keyof ProspectInput>(k: K, v: ProspectInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const lines = splitLines(form.line);

  const save = async () => {
    if (!accountId || !form.name.trim()) return;
    setSaving(true);
    const supabase = createClient();
    const row = {
      ...toRow(form),
      status,
      assigned_to: assigned || null,
      ...(status === "contactado" && !initial?.contacted_at ? { contacted_at: new Date().toISOString() } : {}),
    };
    const { error } = initial
      ? await supabase.from("prospects").update(row).eq("id", initial.id)
      : await supabase.from("prospects").insert({ ...row, account_id: accountId });
    setSaving(false);
    if (error) {
      toast.error(`${error.code === "23505" ? "Ya hay una empresa con ese RUC en la lista." : `No se pudo guardar: ${error.message}`}`);
      return;
    }
    toast.success(initial ? T.updated : T.created);
    onOpenChange(false);
    onSaved();
  };

  const remove = async () => {
    if (!initial) return;
    setSaving(true);
    const { error } = await createClient().from("prospects").delete().eq("id", initial.id);
    setSaving(false);
    if (error) {
      toast.error(`No se pudo borrar: ${error.message}`);
      return;
    }
    toast.success(T.deleted);
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{initial ? T.editOne : T.newOne}</DialogTitle>
          <DialogDescription>{T.dialogHint}</DialogDescription>
        </DialogHeader>
        {COMPANY && open && initial && <OptOutNotice prospectId={initial.id} email={initial.email} phones={[initial.whatsapp, initial.phone]} />}
        {COMPANY && open && initial && <CompanyDiagnostic prospectId={initial.id} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="pr-name" label="Nombre" value={form.name} onChange={(v) => set("name", v)} className="sm:col-span-2" />
          <Field id="pr-person" label={T.person} value={form.contact_person} onChange={(v) => set("contact_person", v)} />
          {COMPANY && (
            <>
              <Field id="pr-ruc" label="RUC" value={form.ruc ?? null} onChange={(v) => set("ruc", v)} />
              <Field
                id="pr-workers"
                label="Número de trabajadores"
                value={form.workers ? String(form.workers) : null}
                onChange={(v) => set("workers", parseWorkers(v))}
              />
            </>
          )}
          <ListField id="pr-kind" label={T.kind} value={form.kind} options={KINDS} onChange={(v) => set("kind", v)} />
          <Field id="pr-city" label="Ciudad" value={form.city} onChange={(v) => set("city", v)} />
          <Field id="pr-province" label="Provincia" value={form.province} onChange={(v) => set("province", v)} />
          {!COMPANY && (
            <>
              <ListField id="pr-region" label="Región" value={form.region} options={REGIONS} onChange={(v) => set("region", v)} />
              <Field id="pr-sector" label="Sector" value={form.sector} onChange={(v) => set("sector", v)} />
            </>
          )}
          <fieldset className="space-y-1.5 sm:col-span-2">
            <legend className="text-sm font-medium">{T.lines}</legend>
            <div className="flex flex-wrap gap-2">
              {[...LINES, ...lines.filter((l) => !(LINES as readonly string[]).includes(l))].map((l) => {
                const on = lines.includes(l);
                return (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set("line", (on ? lines.filter((x) => x !== l) : [...lines, l]).join(", ") || null)}
                    className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
                  >
                    {l}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {COMPANY && (
            <Field id="pr-activity" label="Actividad" value={form.sector} onChange={(v) => set("sector", v)} className="sm:col-span-2" />
          )}
          {initial?.representative && (
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Representante legal: {initial.representative}
              {initial.representative_role ? ` (${initial.representative_role.toLowerCase()})` : ""}
              {initial.workers_year ? ` · Trabajadores según el balance ${initial.workers_year}` : ""}
            </p>
          )}
          <Field id="pr-wa" label="WhatsApp" value={form.whatsapp} onChange={(v) => set("whatsapp", v)} />
          <Field id="pr-phone" label="Teléfono" value={form.phone} onChange={(v) => set("phone", v)} />
          <Field id="pr-email" label="Correo" type="email" value={form.email} onChange={(v) => set("email", v)} />
          <Field id="pr-web" label="Web" value={form.website} onChange={(v) => set("website", v)} />
          <Field id="pr-address" label="Dirección" value={form.address} onChange={(v) => set("address", v)} className="sm:col-span-2" />
          <div className="space-y-1.5">
            <Label htmlFor="pr-priority">Prioridad</Label>
            <select id="pr-priority" className={fieldClass} value={form.priority ?? ""} onChange={(e) => set("priority", e.target.value || null)}>
              <option value="">Sin prioridad</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-status">Estado</Label>
            <select id="pr-status" className={fieldClass} value={status} onChange={(e) => setStatus(e.target.value as ProspectStatus)}>
              {STATUSES.filter((s) => s.id !== "convertido" || status === "convertido").map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pr-assigned">Asesor</Label>
            <select id="pr-assigned" className={fieldClass} value={assigned} onChange={(e) => setAssigned(e.target.value)}>
              <option value="">Sin asignar</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <Field id="pr-source" label="Fuente" value={form.source} onChange={(v) => set("source", v)} />
          <Field id="pr-verified" label="Datos verificados" value={form.verified} onChange={(v) => set("verified", v)} className="sm:col-span-2" />
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="pr-notes">Notas</Label>
            <Textarea id="pr-notes" rows={3} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </div>
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          {initial && (isOwner || isAdmin) ? (
            <Button variant="outline" className="text-red-600" onClick={remove} disabled={saving}>
              Borrar
            </Button>
          ) : (
            <span />
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button onClick={save} disabled={saving || !form.name.trim()}>
              {saving ? "Guardando…" : "Guardar"}
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- import dialog

function ImportDialog({
  open,
  onOpenChange,
  existing,
  members,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  existing: Prospect[];
  members: Member[];
  onSaved: () => void;
}) {
  const { accountId } = useAuth();
  const fileRef = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [assigned, setAssigned] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog reset on open
    setPlan(null);
    setFileName("");
    setError(null);
    setAssigned("");
  }, [open]);

  const read = async (file: File) => {
    setFileName(file.name);
    setError(null);
    try {
      const rows = rowsToProspects(parseCsv(await file.text()));
      if (!rows.length) {
        setPlan(null);
        setError("No encontré filas con nombre. Revisa que la primera fila tenga los títulos (Nombre, Ciudad, Teléfono…).");
        return;
      }
      setPlan(planImport(rows, existing));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const template = () => {
    const blob = new Blob(["\uFEFF" + CSV_TEMPLATE], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = T.csvName;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const save = async () => {
    if (!accountId || !plan?.fresh.length) return;
    setSaving(true);
    const batch = `${fileName} · ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
    const rows = plan.fresh.map((p) => ({ ...toRow(p), account_id: accountId, assigned_to: assigned || null, import_batch: batch }));
    const supabase = createClient();
    let saved = 0;
    for (let i = 0; i < rows.length; i += 200) {
      const { error: err } = await supabase.from("prospects").insert(rows.slice(i, i + 200));
      if (err) {
        setSaving(false);
        toast.error(`Se guardaron ${saved} y falló el resto: ${err.message}`);
        if (saved) onSaved();
        return;
      }
      saved += Math.min(200, rows.length - i);
    }
    setSaving(false);
    toast.success(`${saved} ${T.imported}`);
    onOpenChange(false);
    onSaved();
  };

  const regions = plan ? Object.entries(plan.fresh.reduce<Record<string, number>>((acc, p) => ({ ...acc, [placeOf(p)]: (acc[placeOf(p)] ?? 0) + 1 }), {})) : [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Importar {T.many} desde CSV</DialogTitle>
          <DialogDescription>
            {T.importHint}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) read(f);
              e.target.value = "";
            }}
          />
          <Button variant="outline" onClick={() => fileRef.current?.click()}>
            <Upload className="mr-1.5 h-4 w-4" />
            {fileName ? "Elegir otro archivo" : "Elegir archivo CSV"}
          </Button>
          <Button variant="ghost" size="sm" onClick={template}>
            <Download className="mr-1.5 h-4 w-4" />
            Descargar plantilla
          </Button>
          {fileName && <span className="truncate text-xs text-muted-foreground">{fileName}</span>}
        </div>

        {error && <ErrorNote text={error} />}

        {plan && (
          <div className="space-y-3">
            <p className="text-sm">
              <span className="font-semibold">{plan.fresh.length}</span> {COMPANY ? "nuevas" : "nuevos"}
              {plan.duplicates.length ? (
                <span className="text-muted-foreground"> · {plan.duplicates.length} {T.repeated}</span>
              ) : null}
              {regions.length ? <span className="text-muted-foreground"> · {regions.map(([r, n]) => `${r}: ${n}`).join(", ")}</span> : null}
            </p>
            <div className="max-h-72 overflow-auto rounded-lg border border-border">
              <table className="w-full text-left text-xs">
                <thead className="sticky top-0 bg-muted text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1.5 font-medium">Nombre</th>
                    <th className="px-2 py-1.5 font-medium">Ciudad</th>
                    <th className="px-2 py-1.5 font-medium">{T.kind}</th>
                    <th className="px-2 py-1.5 font-medium">{T.lineColumn}</th>
                    <th className="px-2 py-1.5 font-medium">WhatsApp / teléfono</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.fresh.slice(0, 100).map((p, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="px-2 py-1.5">{p.name}</td>
                      <td className="px-2 py-1.5">{p.city}</td>
                      <td className="px-2 py-1.5">{p.kind}</td>
                      <td className="px-2 py-1.5">{p.line}</td>
                      <td className="px-2 py-1.5">{p.whatsapp || p.phone}</td>
                    </tr>
                  ))}
                  {plan.duplicates.map((d, i) => (
                    <tr key={`d${i}`} className="border-t border-border text-muted-foreground line-through">
                      <td className="px-2 py-1.5">{d.row.name}</td>
                      <td className="px-2 py-1.5">{d.row.city}</td>
                      <td className="px-2 py-1.5" colSpan={3}>
                        {COMPANY ? "Repetida" : "Repetido"} ({DUPLICATE_LABEL[d.reason]})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {plan.fresh.length > 100 && <p className="text-xs text-muted-foreground">Se muestran los primeros 100.</p>}
            <div className="flex items-center gap-2">
              <Label htmlFor="imp-assigned" className="shrink-0">
                Asignar a
              </Label>
              <select id="imp-assigned" className={cn(fieldClass, "max-w-xs")} value={assigned} onChange={(e) => setAssigned(e.target.value)}>
                <option value="">Sin asignar</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={saving || !plan?.fresh.length}>
            {saving ? "Importando…" : plan?.fresh.length ? `Importar ${plan.fresh.length}` : "Importar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- convert dialog

interface Pipeline {
  id: string;
  name: string;
}
interface Stage {
  id: string;
  pipeline_id: string;
  position: number;
}

function ConvertDialog({
  prospect,
  onOpenChange,
  members,
  pipelines,
  stages,
  onSaved,
}: {
  prospect: Prospect | null;
  onOpenChange: (v: boolean) => void;
  members: Member[];
  pipelines: Pipeline[];
  stages: Stage[];
  onSaved: () => void;
}) {
  const { accountId, user } = useAuth();
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [withDeal, setWithDeal] = useState(true);
  const [pipelineId, setPipelineId] = useState("");
  const [title, setTitle] = useState("");
  const [assigned, setAssigned] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!prospect) return;
    const key = prospectKey(prospect);
     
    setPhone(key ? `+${key}` : "");
    setName(prospect.contact_person ? `${prospect.contact_person} (${prospect.name})` : prospect.name);
    // With a single pipeline there is nothing to match: propose it.
    const pipe = pipelineForProspect(pipelines, prospect.line) ?? (pipelines.length === 1 ? pipelines[0] : null);
    setPipelineId(pipe?.id ?? pipelines[0]?.id ?? "");
    setWithDeal(!!pipe);
    setTitle(`${prospect.name}${splitLines(prospect.line)[0] ? ` · ${splitLines(prospect.line)[0]}` : ""}`);
    setAssigned(prospect.assigned_to ?? user?.id ?? "");
  }, [prospect, pipelines, user?.id]);

  const convert = async () => {
    if (!prospect || !accountId || !user) return;
    const digits = parseInternationalPhone(phone) ?? (ecuadorDigits(phone) || null);
    if (!digits) {
      toast.error("Escribe un número válido, con código de país (p. ej. +593 99 123 4567).");
      return;
    }
    setSaving(true);
    const supabase = createClient();
    try {
      // 1. Contact: reuse one with the same number, else create it.
      const existing = await findExistingContact(supabase, accountId, `+${digits}`);
      let contactId = existing?.id ?? null;
      if (!contactId) {
        const { data, error } = await supabase
          .from("contacts")
          .insert({
            user_id: user.id,
            account_id: accountId,
            name: name.trim() || prospect.name,
            phone: `+${digits}`,
            email: prospect.email,
            company: prospect.name,
          })
          .select("id")
          .single();
        if (error) throw new Error(`contacto: ${error.message}`);
        contactId = data.id as string;
      }

      // 2. Tags (the brand tag is created if missing; the others only if they exist).
      const wanted = tagsForProspect(prospect);
      const { data: tagRows } = await supabase.from("tags").select("id, name").in("name", wanted);
      const tagIds = new Map(((tagRows ?? []) as { id: string; name: string }[]).map((t) => [t.name, t.id]));
      if (!tagIds.has(PROSPECT_BRAND.tag)) {
        const { data } = await supabase
          .from("tags")
          .insert({ user_id: user.id, account_id: accountId, name: PROSPECT_BRAND.tag, color: "#14b8a6" })
          .select("id")
          .single();
        if (data) tagIds.set(PROSPECT_BRAND.tag, data.id as string);
      }
      for (const id of tagIds.values()) {
        // A repeat is a unique violation: harmless, ignore it.
        await supabase.from("contact_tags").insert({ contact_id: contactId, tag_id: id });
      }

      // 3. Note with everything the prospect sheet knew.
      await supabase.from("contact_notes").insert({ contact_id: contactId, account_id: accountId, user_id: user.id, note_text: conversionNote(prospect) });

      // 4. Deal in the line's pipeline, first stage.
      let dealId: string | null = null;
      if (withDeal && pipelineId) {
        const stage = stages.filter((s) => s.pipeline_id === pipelineId).sort((a, b) => a.position - b.position)[0];
        if (!stage) throw new Error("el pipeline elegido no tiene etapas");
        // deals.assigned_to points to profiles.id, not to the auth user.
        const { data: owner } = assigned
          ? await supabase.from("profiles").select("id").eq("user_id", assigned).maybeSingle()
          : { data: null };
        const { data, error } = await supabase
          .from("deals")
          .insert({
            user_id: user.id,
            account_id: accountId,
            pipeline_id: pipelineId,
            stage_id: stage.id,
            contact_id: contactId,
            title: title.trim() || prospect.name,
            value: 0,
            status: "open",
            assigned_to: (owner?.id as string | undefined) ?? null,
            notes: prospect.notes,
          })
          .select("id")
          .single();
        if (error) throw new Error(`negocio: ${error.message}`);
        dealId = data.id as string;
      }

      // 5. Mark the prospect as converted.
      const { error } = await supabase
        .from("prospects")
        .update({
          status: "convertido",
          contact_id: contactId,
          deal_id: dealId,
          converted_at: new Date().toISOString(),
          assigned_to: assigned || null,
        })
        .eq("id", prospect.id);
      if (error) throw new Error(`${T.one}: ${error.message}`);

      toast.success(
        `${existing ? "Enlazado al contacto existente" : "Contacto creado"}${dealId ? " y negocio abierto" : ""}: ${prospect.name}`,
      );
      onOpenChange(false);
      onSaved();
    } catch (e) {
      toast.error(`No se pudo convertir (${e instanceof Error ? e.message : String(e)})`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={!!prospect} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Convertir en contacto</DialogTitle>
          <DialogDescription>
            {prospect?.name}. Si ya hay un contacto con ese número, se enlaza a él. Se guarda una nota con los datos de la ficha.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="cv-phone">WhatsApp o teléfono del contacto</Label>
            <Input id="cv-phone" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+593 99 123 4567" />
            {prospect?.phone && <p className="text-xs text-muted-foreground">En la ficha: {[prospect.whatsapp, prospect.phone].filter(Boolean).join(" · ")}</p>}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cv-name">Nombre del contacto</Label>
            <Input id="cv-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="cv-assigned">Asesor</Label>
            <select id="cv-assigned" className={fieldClass} value={assigned} onChange={(e) => setAssigned(e.target.value)}>
              <option value="">Sin asignar</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={withDeal} onChange={(e) => setWithDeal(e.target.checked)} />
            Abrir también un negocio
          </label>
          {withDeal && (
            <div className="grid gap-3 rounded-lg border border-border p-3">
              <div className="space-y-1.5">
                <Label htmlFor="cv-pipeline">Pipeline</Label>
                <select id="cv-pipeline" className={fieldClass} value={pipelineId} onChange={(e) => setPipelineId(e.target.value)}>
                  {pipelines.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="cv-title">Título del negocio</Label>
                <Input id="cv-title" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={convert} disabled={saving || !phone.trim()}>
            {saving ? "Convirtiendo…" : "Convertir"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------- row

function Row({
  p,
  members,
  canEdit,
  onStatus,
  onEdit,
  onConvert,
}: {
  p: Prospect;
  members: Member[];
  canEdit: boolean;
  onStatus: (s: ProspectStatus) => void;
  onEdit: () => void;
  onConvert: () => void;
}) {
  const wa = waLink(p);
  return (
    <div className="grid gap-2 border-b border-border px-3 py-3 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="truncate text-sm font-medium text-foreground">{p.name}</span>
          {p.priority && <span className={cn("rounded-full border px-2 py-0.5 text-[11px]", PRIORITY_TONE[p.priority] ?? PRIORITY_TONE.Baja)}>{p.priority}</span>}
          {p.entity && p.entity !== "compania" && (
            <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">{ENTITIES.find((x) => x.id === p.entity)?.label}</span>
          )}
          {isClosed(p) && (
            <span className="rounded-full border border-red-500/40 px-2 py-0.5 text-[11px] text-red-600 dark:text-red-400" title={p.legal_status ?? undefined}>
              Ya no está activa
            </span>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {[p.kind, p.city, BY_CITY ? null : p.region, p.workers ? `${p.workers} trabajadores` : null, p.establishments ? `${p.establishments} ${p.establishments === 1 ? "local" : "locales"}` : null, p.contact_person].filter(Boolean).join(" · ")}
          {p.assigned_to ? ` · ${memberName(members, p.assigned_to)}` : ""}
        </p>
        {(p.whatsapp || p.phone || p.ruc) && <p className="truncate text-xs text-muted-foreground">{[p.whatsapp, p.phone, p.ruc ? `RUC ${p.ruc}` : null].filter(Boolean).join(" · ")}</p>}
        {COMPANY && p.sector && <p className="truncate text-xs text-muted-foreground">{p.sector}</p>}
        {p.representative && !p.contact_person && (
          <p className="truncate text-xs text-muted-foreground">Falta el contacto de Talento Humano · Representante: {p.representative}</p>
        )}
        {splitLines(p.line).length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {splitLines(p.line).map((l) => (
              <span key={l} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                {l}
              </span>
            ))}
          </div>
        )}
        {p.notes && <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{p.notes}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:justify-end">
        {canEdit && p.status !== "convertido" ? (
          <select
            aria-label={`Estado de ${p.name}`}
            className={cn("h-8 rounded-full border bg-transparent px-2 text-xs", STATUS_TONE[p.status])}
            value={p.status}
            onChange={(e) => onStatus(e.target.value as ProspectStatus)}
          >
            {STATUSES.filter((s) => s.id !== "convertido").map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        ) : (
          <span className={cn("rounded-full border px-2 py-1 text-xs", STATUS_TONE[p.status])}>{STATUS_LABEL[p.status]}</span>
        )}
        {wa && (
          <a href={wa} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1 rounded-md border border-border px-2 text-xs hover:bg-muted/40" title="Abrir WhatsApp">
            <MessageCircle className="h-3.5 w-3.5" />
            WhatsApp
          </a>
        )}
        {p.website && (
          <a href={webHref(p.website)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center rounded-md border border-border px-2 hover:bg-muted/40" title="Abrir web" aria-label="Abrir web">
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        )}
        {canEdit && (
          <Button variant="outline" size="sm" className="h-8" onClick={onEdit} aria-label={`Editar ${p.name}`}>
            <Pencil className="h-3.5 w-3.5" />
          </Button>
        )}
        {p.status === "convertido" ? (
          <Link href={p.deal_id ? "/pipelines" : "/contacts"} className="inline-flex h-8 items-center rounded-md border border-border px-2 text-xs hover:bg-muted/40">
            {p.deal_id ? "Ver negocio" : "Ver contactos"}
          </Link>
        ) : (
          canEdit && (
            <Button size="sm" className="h-8" onClick={onConvert}>
              <UserPlus className="mr-1 h-3.5 w-3.5" />
              Convertir
            </Button>
          )
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- tab

const NO_FILTER: ProspectFilter = { q: "", region: "", line: "", kind: "", priority: "", status: "abiertos", assigned: "", city: "", size: "", contact: "", entity: "" };

export function ProspectosTab() {
  const { accountId, isViewer } = useAuth();
  const members = useMembers();
  const [rows, setRows] = useState<Prospect[] | null>(null);
  const [pipelines, setPipelines] = useState<Pipeline[]>([]);
  const [stages, setStages] = useState<Stage[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState<ProspectFilter>(NO_FILTER);
  const [shown, setShown] = useState(50);
  const [editing, setEditing] = useState<Prospect | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [converting, setConverting] = useState<Prospect | null>(null);
  const canEdit = !isViewer;

  const load = useCallback(async () => {
    if (!accountId) return;
    setBusy(true);
    try {
      const supabase = createClient();
      const [list, pl, st] = await Promise.all([
        readAllProspects(),
        supabase.from("pipelines").select("id, name").order("name"),
        supabase.from("pipeline_stages").select("id, pipeline_id, position").order("position"),
      ]);
      setRows(list);
      setPipelines((pl.data ?? []) as Pipeline[]);
      setStages((st.data ?? []) as Stage[]);
      setError(null);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(/prospects|ruc|workers/.test(msg) && /does not exist|schema cache/i.test(msg) ? `Falta preparar la tabla en la base de datos (migración ${PROSPECT_BRAND.migration}).` : msg);
    } finally {
      setBusy(false);
    }
  }, [accountId]);

  useEffect(() => {
     
    load();
  }, [load]);

  const all = useMemo(() => rows ?? [], [rows]);
  const filtered = useMemo(() => filterProspects(all, f), [all, f]);
  const kinds = useMemo(() => [...new Set(all.map((p) => p.kind).filter((k): k is string => !!k))].sort((a, b) => a.localeCompare(b, "es")), [all]);
  const regions = useMemo(() => [...new Set([...REGIONS.filter((r) => r !== "Otra"), ...all.map((p) => p.region).filter((r): r is string => !!r)])], [all]);
  const cities = useMemo(() => {
    const byKey = new Map<string, string>();
    for (const p of all) if (p.city && !byKey.has(fold(p.city))) byKey.set(fold(p.city), p.city);
    return [...byKey.values()].sort((a, b) => a.localeCompare(b, "es"));
  }, [all]);
  const lines = useMemo(() => [...new Set([...LINES, ...all.flatMap((p) => splitLines(p.line))])], [all]);
  const count = (s: ProspectStatus) => all.filter((p) => p.status === s).length;
  const setFilter = <K extends keyof ProspectFilter>(k: K, v: ProspectFilter[K]) => {
    setF((cur) => ({ ...cur, [k]: v }));
    setShown(50);
  };
  const pickStatus = (s: ProspectFilter["status"]) => setFilter("status", f.status === s ? "" : s);

  const changeStatus = async (p: Prospect, status: ProspectStatus) => {
    const patch = { status, ...(status === "contactado" && !p.contacted_at ? { contacted_at: new Date().toISOString() } : {}) };
    setRows((cur) => (cur ?? []).map((x) => (x.id === p.id ? { ...x, ...patch } : x)));
    const { error: err } = await createClient().from("prospects").update(patch).eq("id", p.id);
    if (err) {
      toast.error(`No se pudo cambiar el estado: ${err.message}`);
      load();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          {T.intro}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={load} disabled={busy}>
            <RefreshCw className={cn("mr-1.5 h-4 w-4", busy && "animate-spin")} />
            Actualizar
          </Button>
          {canEdit && (
            <>
              <Button variant="outline" size="sm" onClick={() => setImportOpen(true)} disabled={!rows}>
                <Upload className="mr-1.5 h-4 w-4" />
                Importar CSV
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  setEditing(null);
                  setEditOpen(true);
                }}
                disabled={!rows}
              >
                <Plus className="mr-1.5 h-4 w-4" />
                {T.newOne}
              </Button>
            </>
          )}
        </div>
      </div>

      {error && <ErrorNote text={`No se pudo cargar la lista: ${error}`} />}

      {rows == null && !error ? (
        <p className="py-16 text-center text-sm text-muted-foreground">Cargando {T.many}…</p>
      ) : rows != null ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <Kpi label="Por gestionar" value={all.filter((p) => p.status !== "descartado" && p.status !== "convertido").length} active={f.status === "abiertos"} onClick={() => pickStatus("abiertos")} />
            <Kpi label={`${STATUS_LABEL.nuevo}s`} value={count("nuevo")} active={f.status === "nuevo"} onClick={() => pickStatus("nuevo")} />
            <Kpi label={`${STATUS_LABEL.contactado}s`} value={count("contactado")} active={f.status === "contactado"} onClick={() => pickStatus("contactado")} tone="text-sky-700 dark:text-sky-400" />
            <Kpi label={`${STATUS_LABEL.interesado}s`} value={count("interesado")} active={f.status === "interesado"} onClick={() => pickStatus("interesado")} tone="text-amber-700 dark:text-amber-400" />
            <Kpi label={`${STATUS_LABEL.convertido}s`} value={count("convertido")} active={f.status === "convertido"} onClick={() => pickStatus("convertido")} tone="text-emerald-700 dark:text-emerald-400" />
            <Kpi label={`${STATUS_LABEL.descartado}s`} value={count("descartado")} active={f.status === "descartado"} onClick={() => pickStatus("descartado")} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              value={f.q}
              onChange={(e) => setFilter("q", e.target.value)}
              placeholder="Buscar nombre, ciudad o teléfono"
              aria-label="Buscar"
              className="h-9 w-full sm:w-64"
            />
            {BY_CITY ? (
              <select className={cn(fieldClass, "w-auto")} value={f.city} onChange={(e) => setFilter("city", e.target.value)} aria-label="Ciudad">
                <option value="">Todas las ciudades</option>
                {cities.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            ) : (
              <select className={cn(fieldClass, "w-auto")} value={f.region} onChange={(e) => setFilter("region", e.target.value)} aria-label="Región">
                <option value="">Todas las regiones</option>
                {regions.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
            {COMPANY && (
              <select className={cn(fieldClass, "w-auto")} value={f.size} onChange={(e) => setFilter("size", e.target.value)} aria-label="Tamaño">
                <option value="">Todos los tamaños</option>
                {SIZES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
                <option value="__none">Sin dato de trabajadores</option>
              </select>
            )}
            {COMPANY && (
              <select className={cn(fieldClass, "w-auto")} value={f.entity} onChange={(e) => setFilter("entity", e.target.value)} aria-label="Tipo de empleador">
                <option value="">Todos los tipos</option>
                {ENTITIES.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.label}
                  </option>
                ))}
              </select>
            )}
            {COMPANY && (
              <select className={cn(fieldClass, "w-auto")} value={f.contact} onChange={(e) => setFilter("contact", e.target.value)} aria-label={T.person}>
                <option value="">Con y sin contacto</option>
                <option value="con">Con contacto de Talento Humano</option>
                <option value="sin">Falta el contacto</option>
              </select>
            )}
            <select className={cn(fieldClass, "w-auto")} value={f.line} onChange={(e) => setFilter("line", e.target.value)} aria-label={T.lineColumn}>
              <option value="">{T.allLines}</option>
              {lines.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            <select className={cn(fieldClass, "w-auto")} value={f.kind} onChange={(e) => setFilter("kind", e.target.value)} aria-label={T.kind}>
              <option value="">{T.allKinds}</option>
              {kinds.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
            <select className={cn(fieldClass, "w-auto")} value={f.priority} onChange={(e) => setFilter("priority", e.target.value)} aria-label="Prioridad">
              <option value="">Toda prioridad</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <select className={cn(fieldClass, "w-auto")} value={f.status} onChange={(e) => setFilter("status", e.target.value as ProspectFilter["status"])} aria-label="Estado">
              <option value="">Todos los estados</option>
              <option value="abiertos">Por gestionar</option>
              {STATUSES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <select className={cn(fieldClass, "w-auto")} value={f.assigned} onChange={(e) => setFilter("assigned", e.target.value)} aria-label="Asesor">
              <option value="">Todos los asesores</option>
              <option value="__none">Sin asignar</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
            <span className="ml-auto text-xs text-muted-foreground">
              {filtered.length} de {all.length}
            </span>
          </div>

          <div className="rounded-xl border border-border bg-card">
            {filtered.length ? (
              filtered.slice(0, shown).map((p) => (
                <Row
                  key={p.id}
                  p={p}
                  members={members}
                  canEdit={canEdit}
                  onStatus={(s) => changeStatus(p, s)}
                  onEdit={() => {
                    setEditing(p);
                    setEditOpen(true);
                  }}
                  onConvert={() => setConverting(p)}
                />
              ))
            ) : (
              <p className="py-12 text-center text-sm text-muted-foreground">
                {all.length ? T.noneMatch : T.empty}
              </p>
            )}
          </div>
          {filtered.length > shown && (
            <div className="text-center">
              <Button variant="outline" size="sm" onClick={() => setShown((s) => s + 50)}>
                Mostrar {Math.min(50, filtered.length - shown)} más
              </Button>
            </div>
          )}
        </>
      ) : null}

      <ProspectDialog open={editOpen} onOpenChange={setEditOpen} initial={editing} members={members} onSaved={load} />
      <ImportDialog open={importOpen} onOpenChange={setImportOpen} existing={all} members={members} onSaved={load} />
      <ConvertDialog
        prospect={converting}
        onOpenChange={(v) => !v && setConverting(null)}
        members={members}
        pipelines={pipelines}
        stages={stages}
        onSaved={load}
      />
    </div>
  );
}
