"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { PHASES, PHASE_LABEL, RECORD_AREAS, daysUntil, type OpsAccount, type OpsRecord, type Phase } from "@/lib/operaciones/clientes";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate } from "./shared";

const EMPTY: Omit<OpsAccount, "id" | "updated_at"> = {
  name: "",
  phase: "validacion",
  city: null,
  contact_id: null,
  modules: [],
  monthly_studies: null,
  renewal_date: null,
  renewal_kind: null,
  notes: null,
  excluded: false,
  ruc: null,
  email: null,
  phone: null,
  address: null,
  attention: null,
};

const MODULE_OPTIONS = ["ASTRA PACS", "RX humano", "RX veterinario", "Medios de contraste", "Mantenimiento"];
/** The patient/study volume only matters when ASTRA is contracted or offered. */
const hasAstra = (modules: string[]) => modules.some((m) => /astra/i.test(m));

function AccountDialog({
  open,
  onOpenChange,
  initial,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  initial: OpsAccount | null;
  onSaved: () => void;
}) {
  const { accountId } = useAuth();
  const [form, setForm] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    if (open) setForm(initial ? { ...EMPTY, ...initial } : EMPTY);
  }, [open, initial]);
  const set = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    if (!accountId || !form.name.trim()) return;
    setSaving(true);
    const row = {
      name: form.name.trim(),
      phase: form.phase,
      city: form.city?.trim() || null,
      modules: form.modules,
      monthly_studies: hasAstra(form.modules) ? form.monthly_studies : null,
      renewal_date: form.renewal_date || null,
      renewal_kind: form.renewal_kind?.trim() || null,
      notes: form.notes?.trim() || null,
      excluded: form.excluded,
      ruc: form.ruc?.trim() || null,
      email: form.email?.trim() || null,
      phone: form.phone?.trim() || null,
      address: form.address?.trim() || null,
      attention: form.attention?.trim() || null,
    };
    const supabase = createClient();
    const { error } = initial
      ? await supabase.from("ops_accounts").update(row).eq("id", initial.id)
      : await supabase.from("ops_accounts").insert({ ...row, account_id: accountId });
    setSaving(false);
    if (error) {
      toast.error(`No se pudo guardar el cliente: ${error.message}`);
      return;
    }
    toast.success(initial ? "Cliente actualizado" : "Cliente creado");
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{initial ? "Editar cliente" : "Nuevo cliente"}</DialogTitle>
          <DialogDescription>Institución atendida por EBIA y su fase actual.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ops-name">Nombre</Label>
            <Input id="ops-name" value={form.name} onChange={(e) => set("name", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ops-phase">Fase</Label>
            <select id="ops-phase" className={fieldClass} value={form.phase} onChange={(e) => set("phase", e.target.value as Phase)}>
              {PHASES.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ops-city">Ciudad</Label>
            <Input id="ops-city" value={form.city ?? ""} onChange={(e) => set("city", e.target.value)} />
          </div>
          <p className="text-xs font-medium text-muted-foreground sm:col-span-2">Datos para cotizar y facturar</p>
          <div className="space-y-1.5">
            <Label htmlFor="ops-ruc">RUC / cédula</Label>
            <Input id="ops-ruc" value={form.ruc ?? ""} onChange={(e) => set("ruc", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ops-attention">Atención (persona)</Label>
            <Input id="ops-attention" value={form.attention ?? ""} onChange={(e) => set("attention", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ops-email">Correo</Label>
            <Input id="ops-email" type="email" value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="ops-phone">Teléfono</Label>
            <Input id="ops-phone" value={form.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ops-address">Dirección</Label>
            <Input id="ops-address" value={form.address ?? ""} onChange={(e) => set("address", e.target.value)} />
          </div>
          <fieldset className="space-y-1.5 sm:col-span-2">
            <legend className="text-sm font-medium">Líneas contratadas o en oferta</legend>
            <div className="flex flex-wrap gap-2">
              {MODULE_OPTIONS.map((m) => {
                const on = form.modules.includes(m);
                return (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set("modules", on ? form.modules.filter((x) => x !== m) : [...form.modules, m])}
                    className={cn("rounded-full border px-3 py-1 text-xs", on ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
                  >
                    {m}
                  </button>
                );
              })}
            </div>
          </fieldset>
          {hasAstra(form.modules) && (
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="ops-studies">Pacientes / estudios atendidos al mes (para ASTRA)</Label>
              <Input
                id="ops-studies"
                type="number"
                min={0}
                value={form.monthly_studies ?? ""}
                onChange={(e) => set("monthly_studies", e.target.value === "" ? null : Math.max(0, Number(e.target.value)))}
              />
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="ops-renewal">Fecha de renovación</Label>
            <Input id="ops-renewal" type="date" value={form.renewal_date ?? ""} onChange={(e) => set("renewal_date", e.target.value || null)} />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ops-rkind">Qué se renueva</Label>
            <Input
              id="ops-rkind"
              placeholder="Ej.: suscripción ASTRA PACS, contrato de mantenimiento"
              value={form.renewal_kind ?? ""}
              onChange={(e) => set("renewal_kind", e.target.value)}
            />
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="ops-notes">Notas</Label>
            <Textarea id="ops-notes" rows={3} value={form.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" checked={form.excluded} onChange={(e) => set("excluded", e.target.checked)} />
            Excluir de seguimiento comercial
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={saving || !form.name.trim()}>
            {saving ? "Guardando…" : initial ? "Guardar cambios" : "Crear cliente"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function RecordsDialog({ account, onClose }: { account: OpsAccount | null; onClose: () => void }) {
  const { accountId } = useAuth();
  const [records, setRecords] = useState<OpsRecord[]>([]);
  const [area, setArea] = useState(RECORD_AREAS[0]);
  const [detail, setDetail] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!account) return;
    const { data } = await createClient()
      .from("ops_account_records")
      .select("id, ops_account_id, area, detail, status, created_at")
      .eq("ops_account_id", account.id)
      .order("created_at", { ascending: false });
    setRecords((data ?? []) as OpsRecord[]);
  }, [account]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    load();
  }, [load]);

  const add = async () => {
    if (!account || !accountId || !detail.trim()) return;
    setSaving(true);
    const { error } = await createClient()
      .from("ops_account_records")
      .insert({ account_id: accountId, ops_account_id: account.id, area, detail: detail.trim(), status: "confirmado" });
    setSaving(false);
    if (error) {
      toast.error(`No se pudo guardar el registro: ${error.message}`);
      return;
    }
    setDetail("");
    load();
  };

  return (
    <Dialog open={!!account} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{account?.name}</DialogTitle>
          <DialogDescription>Registros de la institución: datos, estudios, equipos, médicos e implementación.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2">
          {records.length ? (
            records.map((r) => (
              <div key={r.id} className="rounded-lg border border-border p-3">
                <p className="text-xs font-medium text-muted-foreground">
                  {r.area} · {fmtDate(r.created_at)}
                </p>
                <p className="mt-1 text-sm whitespace-pre-wrap text-foreground">{r.detail}</p>
              </div>
            ))
          ) : (
            <p className="text-sm text-muted-foreground">Todavía no hay registros para este cliente.</p>
          )}
        </div>
        <div className="space-y-2 border-t border-border pt-3">
          <Label htmlFor="rec-area">Agregar registro</Label>
          <select id="rec-area" className={fieldClass} value={area} onChange={(e) => setArea(e.target.value)}>
            {RECORD_AREAS.map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
          <Textarea aria-label="Detalle del registro" rows={3} value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Detalle" />
          <Button onClick={add} disabled={saving || !detail.trim()} size="sm">
            {saving ? "Guardando…" : "Agregar registro"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function ClientesTab() {
  const [accounts, setAccounts] = useState<OpsAccount[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<OpsAccount | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [viewing, setViewing] = useState<OpsAccount | null>(null);
  const [showExcluded, setShowExcluded] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [a, r] = await Promise.all([
      supabase
        .from("ops_accounts")
        .select("id, name, phase, city, contact_id, modules, monthly_studies, renewal_date, renewal_kind, notes, excluded, updated_at, ruc, email, phone, address, attention")
        .order("name"),
      supabase.from("ops_account_records").select("ops_account_id"),
    ]);
    if (a.error) {
      setError(a.error.message);
      return;
    }
    setError(null);
    setAccounts((a.data ?? []) as OpsAccount[]);
    const c: Record<string, number> = {};
    for (const x of (r.data ?? []) as { ops_account_id: string }[]) c[x.ops_account_id] = (c[x.ops_account_id] ?? 0) + 1;
    setCounts(c);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    load();
  }, [load]);

  const visible = useMemo(() => (accounts ?? []).filter((a) => showExcluded || !a.excluded), [accounts, showExcluded]);
  const excludedCount = (accounts ?? []).filter((a) => a.excluded).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Instituciones por fase. Toca una para ver o agregar registros.</p>
        <div className="flex items-center gap-3">
          {excludedCount > 0 && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" checked={showExcluded} onChange={(e) => setShowExcluded(e.target.checked)} />
              Mostrar excluidos ({excludedCount})
            </label>
          )}
          <Button
            size="sm"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
          >
            <Plus className="mr-1.5 h-4 w-4" />
            Nuevo cliente
          </Button>
        </div>
      </div>
      {error && <ErrorNote text={`No se pudieron cargar los clientes: ${error}`} />}
      {accounts == null && !error ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Cargando clientes…</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          {PHASES.map((p) => {
            const items = visible.filter((a) => a.phase === p.id);
            return (
              <section key={p.id} className="rounded-xl border border-border bg-muted/20 p-3">
                <h3 className="mb-3 flex items-center justify-between text-sm font-semibold text-foreground">
                  {p.label}
                  <span className="text-xs font-normal text-muted-foreground">{items.length}</span>
                </h3>
                <div className="space-y-2">
                  {items.length ? (
                    items.map((a) => {
                      const d = daysUntil(a.renewal_date);
                      return (
                        <div key={a.id} className="rounded-lg border border-border bg-card p-3">
                          <button type="button" className="w-full text-left" onClick={() => setViewing(a)}>
                            <span className="flex items-center gap-2 text-sm font-medium text-foreground">
                              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
                              {a.name}
                            </span>
                            <span className="mt-1 block text-xs text-muted-foreground">
                              {[a.city, a.monthly_studies != null ? `${a.monthly_studies} estudios/mes` : null, `${counts[a.id] ?? 0} registros`]
                                .filter(Boolean)
                                .join(" · ")}
                            </span>
                            {a.modules.length > 0 && (
                              <span className="mt-2 flex flex-wrap gap-1">
                                {a.modules.map((m) => (
                                  <span key={m} className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                                    {m}
                                  </span>
                                ))}
                              </span>
                            )}
                            {d != null && (
                              <span className={cn("mt-2 block text-[11px]", d < 0 ? "text-red-600 dark:text-red-400" : d <= 30 ? "text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                                Renovación {fmtDate(a.renewal_date)}
                              </span>
                            )}
                            {a.excluded && <span className="mt-2 block text-[11px] text-muted-foreground">Excluido de seguimiento</span>}
                          </button>
                          <button
                            type="button"
                            className="mt-2 text-xs text-primary hover:underline"
                            onClick={() => {
                              setEditing(a);
                              setFormOpen(true);
                            }}
                          >
                            Editar
                          </button>
                        </div>
                      );
                    })
                  ) : (
                    <p className="px-1 py-4 text-center text-xs text-muted-foreground">Sin clientes en {PHASE_LABEL[p.id].toLowerCase()}.</p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
      <AccountDialog open={formOpen} onOpenChange={setFormOpen} initial={editing} onSaved={load} />
      <RecordsDialog account={viewing} onClose={() => setViewing(null)} />
    </div>
  );
}
