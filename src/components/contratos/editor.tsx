"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Ban, CheckCircle2, FileDown, FileSignature, Plus, Send, Trash2, Undo2 } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  CONTRACT_EDITABLE,
  KIND_LABEL,
  PLACEHOLDERS,
  contractMoney,
  contractProblems,
  type Contract,
  type ContractKind,
  type ContractStatus,
  type EquipmentRow,
} from "@/lib/contratos/model";
import { loadContractSettings } from "@/lib/contratos/client";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers } from "@/components/operaciones/shared";
import { FirmaPanel } from "./firma-panel";
import { ContractStatusBadge } from "./lista";

const FIELDS = [
  "kind",
  "client_name",
  "client_ruc",
  "client_legal_rep",
  "client_rep_title",
  "client_purpose",
  "client_address",
  "client_city",
  "client_phone",
  "client_email",
  "client_attention",
  "title",
  "sign_place",
  "start_date",
  "term_months",
  "iva_rate",
  "subtotal",
  "installments",
  "payment_days",
  "copies",
  "equipment",
  "body",
] as const;

const emptyRow = (): EquipmentRow => ({ denomination: "", brand: "", model: "", serial: "", visits: "1", value: 0 });

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function ContratoEditor({ id }: { id: string }) {
  const router = useRouter();
  const { accountId, user, isOwner, canSendMessages } = useAuth();
  const me = user?.id ?? null;
  const members = useMembers();
  const [c, setC] = useState<Contract | null>(null);
  const [quoteNumber, setQuoteNumber] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const { data, error: err } = await db.from("ops_contracts").select("*").eq("id", id).eq("account_id", accountId).maybeSingle();
    if (err || !data) {
      setError(err ? "No se pudo cargar el contrato." : "Este contrato no existe o fue eliminado.");
      return;
    }
    const row = data as Contract;
    setError(null);
    setC({ ...row, equipment: Array.isArray(row.equipment) ? row.equipment : [] });
    setDirty(false);
    if (row.quote_id) {
      const { data: q } = await db.from("ops_quotes").select("number").eq("id", row.quote_id).maybeSingle();
      setQuoteNumber((q as { number?: string } | null)?.number ?? null);
    }
  }, [accountId, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const canWrite = !!c && canSendMessages && (isOwner || c.created_by === me);
  const editable = !!c && canWrite && CONTRACT_EDITABLE.includes(c.status);

  const set = <K extends keyof Contract>(k: K, v: Contract[K]) => {
    setC((x) => (x ? { ...x, [k]: v } : x));
    setDirty(true);
  };
  const setRow = (i: number, patch: Partial<EquipmentRow>) =>
    set("equipment", (c?.equipment ?? []).map((r, j) => (j === i ? { ...r, ...patch } : r)));

  const save = async (silent = false): Promise<boolean> => {
    if (!c || !editable || !dirty) return true;
    setBusy(true);
    const row: Record<string, unknown> = {};
    for (const k of FIELDS) {
      const v = c[k];
      row[k] = typeof v === "string" ? (k === "client_name" || k === "body" || k === "sign_place" ? v : v.trim() || null) : v;
    }
    row.equipment = c.equipment.map((r) => ({ ...r, value: Number(r.value) || 0 }));
    const { error: err } = await createClient().from("ops_contracts").update(row).eq("id", c.id);
    setBusy(false);
    if (err) {
      toast.error(err.message.includes("no se puede editar") ? err.message : "No se pudo guardar el contrato.");
      return false;
    }
    if (!silent) toast.success("Contrato guardado");
    await load();
    return true;
  };

  const transition = async (status: ContractStatus, extra: Record<string, unknown> = {}, ok = "Listo") => {
    if (!c) return;
    if (CONTRACT_EDITABLE.includes(c.status) && !(await save(true))) return;
    setBusy(true);
    const { error: err } = await createClient().from("ops_contracts").update({ status, ...extra }).eq("id", c.id);
    setBusy(false);
    if (err) {
      toast.error(err.message.startsWith("Cambio de estado") ? err.message : "No se pudo cambiar el estado.");
      return;
    }
    toast.success(ok);
    load();
  };

  const ready = () => {
    if (!c) return false;
    const missing = contractProblems(c);
    if (missing.length) {
      toast.error(`Falta completar: ${missing.join(", ")}.`);
      return false;
    }
    return true;
  };

  const resetBody = async () => {
    if (!c || !accountId) return;
    if (!window.confirm("¿Reemplazar las cláusulas por la plantilla estándar actual? Se pierden los cambios hechos al texto.")) return;
    const s = await loadContractSettings(accountId);
    const tpl = c.kind === "venta" ? s.sale_template : s.maintenance_template;
    if (!tpl) return toast.error("No hay plantilla guardada para este tipo de contrato.");
    set("body", tpl);
  };

  const remove = async () => {
    if (!c || !window.confirm("¿Eliminar este borrador de contrato? No se puede deshacer.")) return;
    const { error: err } = await createClient().from("ops_contracts").delete().eq("id", c.id);
    if (err) return toast.error("No se pudo eliminar.");
    toast.success("Contrato eliminado");
    router.push("/contratos");
  };

  if (error) return <ErrorNote text={error} />;
  if (!c) return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;
  const st = c.status;
  const ro = !editable;
  const total = c.equipment.reduce((s, r) => s + (Number(r.value) || 0), 0);
  const unitLabel = c.kind === "venta" ? "Cantidad" : "Visitas";
  const external = !!c.external_pdf_path;

  return (
    <div className="space-y-5 pb-24">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/contratos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> Contratos
        </Link>
        <h2 className="text-xl font-bold">{c.number}</h2>
        <ContractStatusBadge status={st} />
        <span className="text-xs text-muted-foreground">
          {KIND_LABEL[c.kind]} · por {memberName(members, c.created_by) || "—"}
          {c.quote_id && (
            <>
              {" · de la cotización "}
              <Link className="underline" href={`/cotizaciones/${c.quote_id}`}>{quoteNumber ?? "ver"}</Link>
            </>
          )}
          {c.approved_at && ` · aprobado el ${fmtDate(c.approved_at, true)}`}
          {c.sent_at && ` · enviado el ${fmtDate(c.sent_at, true)}`}
          {c.signed_at && ` · firmado el ${fmtDate(c.signed_at)}`}
        </span>
      </div>

      {c.review_note && CONTRACT_EDITABLE.includes(st) && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <strong>Observación de aprobación:</strong> {c.review_note}
        </div>
      )}
      {st === "pendiente_aprobacion" && !isOwner && (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
          Esperando la aprobación del propietario. Aún puedes corregirlo; si lo retiras vuelve a borrador.
        </p>
      )}
      {c.requires_approval && st === "borrador" && !isOwner && (
        <p className="text-xs text-muted-foreground">Este contrato necesita la aprobación del propietario antes de enviarse al cliente.</p>
      )}

      <FirmaPanel contract={c} canWrite={canWrite} onChange={load} />

      <section className="space-y-3 rounded-xl border p-4">
        <h3 className="font-semibold">Cliente (Contratante)</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Razón social *">
            <input className={fieldClass} disabled={ro} value={c.client_name} onChange={(e) => set("client_name", e.target.value)} />
          </Field>
          <Field label="RUC *">
            <input className={fieldClass} disabled={ro} value={c.client_ruc ?? ""} onChange={(e) => set("client_ruc", e.target.value)} />
          </Field>
          <Field label="Representante legal *">
            <input className={fieldClass} disabled={ro} value={c.client_legal_rep ?? ""} onChange={(e) => set("client_legal_rep", e.target.value)} />
          </Field>
          <Field label="Cargo del representante">
            <input className={fieldClass} disabled={ro} placeholder="Ej.: Gerente General" value={c.client_rep_title ?? ""} onChange={(e) => set("client_rep_title", e.target.value)} />
          </Field>
          <Field label="Objeto social" className="sm:col-span-2">
            <input className={fieldClass} disabled={ro} value={c.client_purpose ?? ""} onChange={(e) => set("client_purpose", e.target.value)} />
          </Field>
          <Field label="Dirección">
            <input className={fieldClass} disabled={ro} value={c.client_address ?? ""} onChange={(e) => set("client_address", e.target.value)} />
          </Field>
          <Field label="Ciudad y provincia">
            <input className={fieldClass} disabled={ro} value={c.client_city ?? ""} onChange={(e) => set("client_city", e.target.value)} />
          </Field>
          <Field label="Teléfono">
            <input className={fieldClass} disabled={ro} value={c.client_phone ?? ""} onChange={(e) => set("client_phone", e.target.value)} />
          </Field>
          <Field label="Correo">
            <input type="email" className={fieldClass} disabled={ro} value={c.client_email ?? ""} onChange={(e) => set("client_email", e.target.value)} />
          </Field>
          <Field label="Atención para notificaciones (nombre y cargo)" className="sm:col-span-2">
            <input className={fieldClass} disabled={ro} value={c.client_attention ?? ""} onChange={(e) => set("client_attention", e.target.value)} />
          </Field>
        </div>
      </section>

      {external ? (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
          Este contrato se subió en PDF: sus cláusulas y valores están en el archivo. Para cambiarlos, sube una versión nueva como otro contrato.
        </p>
      ) : (
        <>
      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-4">
        <h3 className="font-semibold sm:col-span-4">Condiciones</h3>
        <Field label="Tipo de contrato">
          <select className={fieldClass} disabled={ro} value={c.kind} onChange={(e) => set("kind", e.target.value as ContractKind)}>
            <option value="mantenimiento">Mantenimiento</option>
            <option value="venta">Venta de equipos</option>
          </select>
        </Field>
        <Field label="Valor sin IVA *">
          <input type="number" min="0" step="0.01" className={fieldClass} disabled={ro} value={c.subtotal} onChange={(e) => set("subtotal", Number(e.target.value))} />
        </Field>
        <Field label="IVA %">
          <input type="number" min="0" max="100" step="0.01" className={fieldClass} disabled={ro} value={c.iva_rate} onChange={(e) => set("iva_rate", Number(e.target.value))} />
        </Field>
        <Field label="Cuotas">
          <input type="number" min="1" max="60" className={fieldClass} disabled={ro} value={c.installments} onChange={(e) => set("installments", Number(e.target.value))} />
        </Field>
        <Field label="Días para pagar cada factura">
          <input type="number" min="0" max="365" className={fieldClass} disabled={ro} value={c.payment_days} onChange={(e) => set("payment_days", Number(e.target.value))} />
        </Field>
        <Field label="Duración (meses)">
          <input type="number" min="1" max="120" className={fieldClass} disabled={ro} value={c.term_months} onChange={(e) => set("term_months", Number(e.target.value))} />
        </Field>
        <Field label="Ejemplares">
          <input type="number" min="1" max="10" className={fieldClass} disabled={ro} value={c.copies} onChange={(e) => set("copies", Number(e.target.value))} />
        </Field>
        <Field label="Lugar de firma">
          <input className={fieldClass} disabled={ro} value={c.sign_place} onChange={(e) => set("sign_place", e.target.value)} />
        </Field>
      </section>

      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Equipos</h3>
          {!ro && (
            <Button variant="outline" size="sm" onClick={() => set("equipment", [...c.equipment, emptyRow()])}>
              <Plus className="size-4" aria-hidden /> Agregar equipo
            </Button>
          )}
        </div>
        {c.equipment.map((r, i) => (
          <div key={i} className="grid grid-cols-12 gap-2 rounded-lg border p-2">
            <Field label="Denominación" className="col-span-12 sm:col-span-4">
              <input className={fieldClass} disabled={ro} value={r.denomination} onChange={(e) => setRow(i, { denomination: e.target.value })} />
            </Field>
            <Field label="Marca" className="col-span-6 sm:col-span-2">
              <input className={fieldClass} disabled={ro} value={r.brand} onChange={(e) => setRow(i, { brand: e.target.value })} />
            </Field>
            <Field label="Modelo" className="col-span-6 sm:col-span-2">
              <input className={fieldClass} disabled={ro} value={r.model} onChange={(e) => setRow(i, { model: e.target.value })} />
            </Field>
            <Field label="Serie" className="col-span-6 sm:col-span-2">
              <input className={fieldClass} disabled={ro} value={r.serial} onChange={(e) => setRow(i, { serial: e.target.value })} />
            </Field>
            <Field label={unitLabel} className="col-span-3 sm:col-span-1">
              <input className={fieldClass} disabled={ro} value={r.visits} onChange={(e) => setRow(i, { visits: e.target.value })} />
            </Field>
            <Field label="Valor" className="col-span-3 sm:col-span-1">
              <input type="number" min="0" step="0.01" className={fieldClass} disabled={ro} value={r.value} onChange={(e) => setRow(i, { value: Number(e.target.value) })} />
            </Field>
            {!ro && (
              <div className="col-span-12 flex justify-end">
                <Button variant="ghost" size="sm" aria-label="Quitar equipo" onClick={() => set("equipment", c.equipment.filter((_, j) => j !== i))}>
                  <Trash2 className="size-4 text-red-600" aria-hidden />
                </Button>
              </div>
            )}
          </div>
        ))}
        <p className="text-right text-sm">
          Suma de equipos: <strong className="tabular-nums">{contractMoney(total, c.currency)}</strong>
          {Math.abs(total - Number(c.subtotal)) > 0.009 && (
            <span className="ml-2 text-amber-600">
              (el valor del contrato es {contractMoney(c.subtotal, c.currency)}
              {!ro && (
                <button className="ml-1 underline" onClick={() => set("subtotal", Math.round(total * 100) / 100)}>
                  usar la suma
                </button>
              )}
              )
            </span>
          )}
        </p>
      </section>

      <section className="space-y-2 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Cláusulas</h3>
          {!ro && (
            <Button variant="ghost" size="sm" onClick={resetBody}>
              Volver a la plantilla estándar
            </Button>
          )}
        </div>
        <Textarea rows={22} className="font-mono text-xs" disabled={ro} aria-label="Cláusulas del contrato" value={c.body} onChange={(e) => set("body", e.target.value)} />
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer">Campos que se llenan solos</summary>
          <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
            {PLACEHOLDERS.map((p) => (
              <li key={p.key}>
                <code>{`{{${p.key}}}`}</code> {p.label}
              </li>
            ))}
          </ul>
        </details>
      </section>
        </>
      )}

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <a href={`/api/contratos/${c.id}/pdf`} target="_blank" rel="noopener" className={buttonVariants({ variant: "outline" })}>
          <FileDown className="size-4" aria-hidden /> PDF
        </a>
        <div className="flex-1" />
        {editable && dirty && (
          <Button variant="outline" disabled={busy} onClick={() => save()}>
            Guardar
          </Button>
        )}
        {canWrite && st === "borrador" && (
          <Button variant="ghost" disabled={busy} onClick={remove}>
            <Trash2 className="size-4" aria-hidden /> Eliminar
          </Button>
        )}
        {canWrite && st === "borrador" && !isOwner && c.requires_approval && (
          <Button disabled={busy} onClick={() => ready() && transition("pendiente_aprobacion", { review_note: null }, "Enviado a aprobación.")}>
            <Send className="size-4" aria-hidden /> Enviar a aprobación
          </Button>
        )}
        {canWrite && st === "borrador" && (isOwner || !c.requires_approval) && (
          <Button disabled={busy} onClick={() => ready() && transition("aprobado", { review_note: null }, "Contrato aprobado: listo para firma.")}>
            <CheckCircle2 className="size-4" aria-hidden /> Aprobar
          </Button>
        )}
        {st === "pendiente_aprobacion" && !isOwner && c.created_by === me && (
          <Button variant="outline" disabled={busy} onClick={() => transition("borrador", {}, "Contrato retirado a borrador")}>
            <Undo2 className="size-4" aria-hidden /> Retirar
          </Button>
        )}
        {isOwner && st === "pendiente_aprobacion" && (
          <>
            <Button variant="outline" disabled={busy} onClick={() => setReviewOpen(true)}>
              <Undo2 className="size-4" aria-hidden /> Devolver
            </Button>
            <Button disabled={busy} onClick={() => ready() && transition("aprobado", { review_note: null }, "Contrato aprobado. El asesor recibió el aviso.")}>
              <CheckCircle2 className="size-4" aria-hidden /> Aprobar
            </Button>
          </>
        )}
        {canWrite && st === "aprobado" && (isOwner || !c.requires_approval) && (
          <Button variant="outline" disabled={busy} onClick={() => transition("borrador", {}, "Volvió a borrador")}>
            <Undo2 className="size-4" aria-hidden /> Volver a borrador
          </Button>
        )}
        {canWrite && st === "aprobado" && (
          <Button variant="outline" disabled={busy} onClick={() => transition("enviado", {}, "Marcado como enviado al cliente")}>
            <Send className="size-4" aria-hidden /> Marcar enviado
          </Button>
        )}
        {canWrite && (st === "aprobado" || st === "enviado") && (
          <Button
            variant="outline"
            disabled={busy}
            onClick={() =>
              window.confirm("¿Marcar como firmado fuera del CRM? Si hay un enlace de firma abierto, se anula.") &&
              transition("firmado", {}, "¡Contrato firmado!")
            }
          >
            <FileSignature className="size-4" aria-hidden /> Marcar firmado en papel
          </Button>
        )}
        {canWrite && (st === "pendiente_aprobacion" || st === "aprobado" || st === "enviado") && (
          <Button variant="ghost" disabled={busy} onClick={() => window.confirm("¿Anular este contrato?") && transition("anulado", {}, "Contrato anulado")}>
            <Ban className="size-4" aria-hidden /> Anular
          </Button>
        )}
      </div>

      <ReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        onConfirm={(note) => transition("borrador", { review_note: note || null }, "Devuelto al asesor con tus observaciones.")}
      />
    </div>
  );
}

function ReviewDialog({ open, onOpenChange, onConfirm }: { open: boolean; onOpenChange: (v: boolean) => void; onConfirm: (note: string) => void }) {
  const [note, setNote] = useState("");
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog reset on open
    if (open) setNote("");
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Devolver el contrato</DialogTitle>
          <DialogDescription>El asesor verá tus observaciones al abrirlo.</DialogDescription>
        </DialogHeader>
        <Label htmlFor="ctr-review">Observaciones</Label>
        <Textarea id="ctr-review" rows={4} value={note} onChange={(e) => setNote(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            onClick={() => {
              onConfirm(note.trim());
              onOpenChange(false);
            }}
          >
            Devolver
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
