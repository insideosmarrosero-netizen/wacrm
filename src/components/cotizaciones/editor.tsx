"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  Ban,
  Building2,
  CheckCircle2,
  FileDown,
  FileSignature,
  Library,
  Plus,
  ReceiptText,
  Send,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  Undo2,
  UserRoundSearch,
} from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  EDITABLE,
  EMAIL_RE,
  isAstra,
  isMaintenance,
  lineTotal,
  MODALITIES,
  MODALITY_LABEL,
  missingEquipment,
  money,
  totals,
  type Modality,
  type Product,
  type Quote,
  type QuoteItem,
  type QuoteStatus,
} from "@/lib/cotizaciones/model";
import { createInvoiceFromQuote } from "@/lib/facturacion/client";
import { ContractBlocked, contractForQuote } from "@/lib/contratos/client";
import { addToCartera, completeCartera, getCarteraClient, type CarteraClient } from "@/lib/cotizaciones/cartera";
import { CarteraPicker } from "./cartera-picker";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers } from "@/components/operaciones/shared";
import { StatusBadge } from "./lista";

type Line = Omit<QuoteItem, "quote_id" | "line_total" | "position"> & { tmp?: boolean };

const QUOTE_FIELDS = [
  "contact_id",
  "ops_account_id",
  "deal_id",
  "client_name",
  "client_ruc",
  "client_email",
  "client_phone",
  "client_address",
  "attention",
  "title",
  "issue_date",
  "valid_until",
  "iva_rate",
  "payment_terms",
  "delivery_terms",
  "warranty_terms",
  "import_note",
  "show_import_note",
  "notes",
] as const;

const newLine = (): Line => ({
  id: crypto.randomUUID(),
  tmp: true,
  product_id: null,
  code: null,
  description: "",
  quantity: 1,
  unit_price: 0,
  discount_pct: 0,
  show_images: true,
  modality: null,
  equip_brand: null,
  equip_model: null,
  equip_serial: null,
});

export interface ContactHit {
  id: string;
  name: string | null;
  phone: string | null;
  email: string | null;
  company: string | null;
}

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

export function CotizacionEditor({ id }: { id: string }) {
  const router = useRouter();
  const { accountId, user, isOwner, canSendMessages } = useAuth();
  const me = user?.id ?? null;
  const members = useMembers();

  const [quote, setQuote] = useState<Quote | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [deals, setDeals] = useState<{ id: string; title: string; value: number }[]>([]);
  const [contactLabel, setContactLabel] = useState<string>("");
  const [pickContact, setPickContact] = useState(false);
  const [pickCartera, setPickCartera] = useState(false);
  const [pickProduct, setPickProduct] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);
  const [reviewOpen, setReviewOpen] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [{ data: q, error: qErr }, { data: it }, { data: cl }] = await Promise.all([
      db.from("ops_quotes").select("*").eq("id", id).eq("account_id", accountId).maybeSingle(),
      db.from("ops_quote_items").select("*").eq("quote_id", id).order("position").order("created_at"),
      db.from("ops_accounts").select("id, name").eq("account_id", accountId).order("name"),
    ]);
    if (qErr || !q) {
      setError(qErr ? "No se pudo cargar la cotización." : "Esta cotización no existe o fue eliminada.");
      return;
    }
    setError(null);
    setQuote(q as Quote);
    setLines(
      ((it ?? []) as QuoteItem[]).map((r) => ({
        id: r.id,
        product_id: r.product_id,
        code: r.code,
        description: r.description,
        quantity: Number(r.quantity),
        unit_price: Number(r.unit_price),
        discount_pct: Number(r.discount_pct),
        show_images: r.show_images !== false,
        modality: r.modality ?? null,
        equip_brand: r.equip_brand ?? null,
        equip_model: r.equip_model ?? null,
        equip_serial: r.equip_serial ?? null,
      })),
    );
    setRemoved([]);
    setDirty(false);
    setClients((cl ?? []) as { id: string; name: string }[]);
  }, [accountId, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const contactId = quote?.contact_id ?? null;
  useEffect(() => {
    if (!accountId || !contactId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the contact is cleared
      setDeals([]);
      setContactLabel("");
      return;
    }
    const db = createClient();
    db.from("contacts")
      .select("name, phone")
      .eq("id", contactId)
      .maybeSingle()
      .then(({ data }) => setContactLabel(data ? `${data.name || "Sin nombre"} · ${data.phone ?? ""}` : ""));
    db.from("deals")
      .select("id, title, value")
      .eq("account_id", accountId)
      .eq("contact_id", contactId)
      .order("created_at", { ascending: false })
      .then(({ data }) => setDeals((data ?? []) as { id: string; title: string; value: number }[]));
  }, [accountId, contactId]);

  const canWrite = !!quote && canSendMessages && (isOwner || quote.created_by === me);
  const editable = !!quote && canWrite && EDITABLE.includes(quote.status);
  const t = useMemo(() => totals(lines, Number(quote?.iva_rate ?? 15)), [lines, quote?.iva_rate]);

  const set = <K extends keyof Quote>(k: K, v: Quote[K]) => {
    setQuote((q) => (q ? { ...q, [k]: v } : q));
    setDirty(true);
  };
  const setLine = (lid: string, patch: Partial<Line>) => {
    setLines((ls) => ls.map((l) => (l.id === lid ? { ...l, ...patch } : l)));
    setDirty(true);
  };
  const removeLine = (l: Line) => {
    setLines((ls) => ls.filter((x) => x.id !== l.id));
    if (!l.tmp) setRemoved((r) => [...r, l.id]);
    setDirty(true);
  };
  const moveLine = (idx: number, dir: -1 | 1) => {
    setLines((ls) => {
      const j = idx + dir;
      if (j < 0 || j >= ls.length) return ls;
      const next = [...ls];
      [next[idx], next[j]] = [next[j], next[idx]];
      return next;
    });
    setDirty(true);
  };

  /** Copies a cartera client's data into the quote (its data wins over what was typed). */
  const applyCartera = (c: CarteraClient) => {
    setQuote((q) =>
      q
        ? {
            ...q,
            ops_account_id: c.id ?? q.ops_account_id,
            client_name: c.name || q.client_name,
            client_ruc: c.ruc ?? q.client_ruc,
            client_email: c.email ?? q.client_email,
            client_phone: c.phone ?? q.client_phone,
            client_address: c.address ?? q.client_address,
            attention: c.attention ?? q.attention,
            contact_id: q.contact_id ?? c.contact_id,
          }
        : q,
    );
    setDirty(true);
  };
  const pickAccount = async (accId: string | null) => {
    if (!accId) return set("ops_account_id", null);
    const c = await getCarteraClient(accId);
    if (c) applyCartera(c);
    else set("ops_account_id", accId);
  };
  const saveToCartera = async () => {
    if (!quote || !accountId) return;
    if (!quote.client_name.trim()) return toast.error("Indica el nombre del cliente.");
    try {
      const newId = await addToCartera(accountId, {
        name: quote.client_name,
        ruc: quote.client_ruc,
        email: quote.client_email,
        phone: quote.client_phone,
        address: quote.client_address,
        attention: quote.attention,
        contact_id: quote.contact_id,
      });
      setClients((cl) => [...cl, { id: newId, name: quote.client_name.trim() }].sort((a, b) => a.name.localeCompare(b.name)));
      set("ops_account_id", newId);
      toast.success("Cliente guardado en cartera. Guarda la cotización para vincularlo.");
    } catch {
      toast.error("No se pudo guardar el cliente en cartera.");
    }
  };

  /** Persist header + lines. Returns false (and toasts) on any failure. */
  const save = async (silent = false): Promise<boolean> => {
    if (!quote || !accountId || !editable) return true;
    if (!dirty) return true;
    const bad = lines.find((l) => !l.description.trim() || !(Number(l.quantity) > 0) || Number(l.unit_price) < 0);
    if (bad) {
      toast.error("Cada ítem necesita descripción, cantidad mayor que cero y precio.");
      return false;
    }
    if (quote.client_email && !EMAIL_RE.test(quote.client_email.trim())) {
      toast.error("El correo del cliente no es válido.");
      return false;
    }
    const maint = lines.findIndex((l) => isMaintenance(l.description, l.code) && missingEquipment(l).length > 0);
    if (maint >= 0) {
      toast.error(`Ítem ${maint + 1} (mantenimiento): falta ${missingEquipment(lines[maint]).join(", ")} del equipo.`);
      return false;
    }
    setBusy(true);
    const db = createClient();
    const header: Record<string, unknown> = {};
    for (const k of QUOTE_FIELDS) {
      const v = quote[k];
      header[k] = typeof v === "string" ? v.trim() || (k === "client_name" ? "" : null) : v;
    }
    const { error: hErr } = await db.from("ops_quotes").update(header).eq("id", quote.id);
    if (hErr) {
      setBusy(false);
      toast.error(hErr.message.includes("no se puede editar") ? hErr.message : "No se pudieron guardar los datos.");
      return false;
    }
    if (removed.length) {
      const { error: dErr } = await db.from("ops_quote_items").delete().in("id", removed);
      if (dErr) {
        setBusy(false);
        toast.error("No se pudieron quitar ítems.");
        return false;
      }
    }
    for (const [i, l] of lines.entries()) {
      const row = {
        account_id: accountId,
        quote_id: quote.id,
        position: i,
        product_id: l.product_id,
        code: l.code?.trim() || null,
        description: l.description.trim(),
        quantity: Number(l.quantity),
        unit_price: Number(l.unit_price),
        discount_pct: Math.min(100, Math.max(0, Number(l.discount_pct) || 0)),
        show_images: l.show_images && !isAstra(l.description, l.code),
        ...(isMaintenance(l.description, l.code)
          ? {
              modality: l.modality ?? null,
              equip_brand: l.equip_brand?.trim() || null,
              equip_model: l.equip_model?.trim() || null,
              equip_serial: l.equip_serial?.trim() || null,
            }
          : { modality: null, equip_brand: null, equip_model: null, equip_serial: null }),
      };
      const { error: iErr } = l.tmp
        ? await db.from("ops_quote_items").insert({ id: l.id, ...row })
        : await db.from("ops_quote_items").update(row).eq("id", l.id);
      if (iErr) {
        setBusy(false);
        toast.error("No se pudieron guardar los ítems.");
        await load();
        return false;
      }
    }
    if (quote.ops_account_id) {
      await completeCartera(quote.ops_account_id, {
        ruc: quote.client_ruc,
        email: quote.client_email,
        phone: quote.client_phone,
        address: quote.client_address,
        attention: quote.attention,
      }).catch(() => undefined);
    }
    setBusy(false);
    if (!silent) toast.success("Cotización guardada");
    await load();
    return true;
  };

  const transition = async (status: QuoteStatus, extra: Record<string, unknown> = {}, ok = "Listo") => {
    if (!quote) return;
    if (EDITABLE.includes(quote.status) && !(await save(true))) return;
    setBusy(true);
    const { error: err } = await createClient().from("ops_quotes").update({ status, ...extra }).eq("id", quote.id);
    setBusy(false);
    if (err) {
      toast.error(err.message.startsWith("Cambio de estado") ? err.message : "No se pudo cambiar el estado.");
      return;
    }
    toast.success(ok);
    load();
  };

  const submit = async () => {
    if (!quote) return;
    if (!quote.client_name.trim()) return toast.error("Indica el nombre del cliente.");
    if (!lines.length) return toast.error("Agrega al menos un ítem.");
    const mi = lines.findIndex((l) => isMaintenance(l.description, l.code) && missingEquipment(l).length > 0);
    if (mi >= 0) return toast.error(`Ítem ${mi + 1} (mantenimiento): falta ${missingEquipment(lines[mi]).join(", ")} del equipo.`);
    await transition("pendiente_aprobacion", { review_note: null }, "Enviada a aprobación. Osmar recibirá el aviso.");
  };
  const approveDirect = async () => {
    if (!quote) return;
    if (!quote.client_name.trim()) return toast.error("Indica el nombre del cliente.");
    if (!lines.length) return toast.error("Agrega al menos un ítem.");
    const mi = lines.findIndex((l) => isMaintenance(l.description, l.code) && missingEquipment(l).length > 0);
    if (mi >= 0) return toast.error(`Ítem ${mi + 1} (mantenimiento): falta ${missingEquipment(lines[mi]).join(", ")} del equipo.`);
    await transition("aprobada", { review_note: null }, "Cotización aprobada");
  };

  /** Opens the quote's invoice, or creates a draft invoice from it. */
  const invoice = async () => {
    if (!quote || !accountId) return;
    setBusy(true);
    try {
      const { data: existing } = await createClient()
        .from("fe_invoices")
        .select("id")
        .eq("account_id", accountId)
        .eq("quote_id", quote.id)
        .neq("status", "anulada")
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const invoiceId = existing?.id ?? (await createInvoiceFromQuote(accountId, quote.id));
      router.push(`/facturacion/${invoiceId}`);
    } catch {
      toast.error("No se pudo crear la factura.");
      setBusy(false);
    }
  };

  /** Opens the quote's contract, or drafts one from the standard template. */
  const contract = async () => {
    if (!quote || !accountId) return;
    setBusy(true);
    try {
      router.push(`/contratos/${await contractForQuote(accountId, quote.id)}`);
    } catch (err) {
      toast.error(err instanceof ContractBlocked ? err.message : "No se pudo crear el contrato.");
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!quote || !confirmDelete()) return;
    const { error: err } = await createClient().from("ops_quotes").delete().eq("id", quote.id);
    if (err) return toast.error("No se pudo eliminar.");
    toast.success("Cotización eliminada");
    router.push("/cotizaciones");
  };

  if (error) return <ErrorNote text={error} />;
  if (!quote) return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;

  const st = quote.status;
  const ro = !editable;

  return (
    <div className="space-y-5 pb-24">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/cotizaciones" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> Cotizaciones
        </Link>
        <h2 className="text-xl font-bold">{quote.number}</h2>
        <StatusBadge status={st} />
        <span className="text-xs text-muted-foreground">
          Por {memberName(members, quote.created_by) || "—"}
          {quote.approved_at && ` · aprobada el ${fmtDate(quote.approved_at, true)}`}
          {quote.sent_at && st !== "aprobada" && ` · enviada el ${fmtDate(quote.sent_at, true)} a ${quote.sent_to ?? ""}`}
        </span>
      </div>

      {quote.review_note && (st === "borrador" || st === "pendiente_aprobacion") && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/5 p-3 text-sm">
          <strong>Observación de aprobación:</strong> {quote.review_note}
        </div>
      )}
      {st === "pendiente_aprobacion" && !isOwner && (
        <p className="rounded-xl border bg-muted/40 p-3 text-sm text-muted-foreground">
          Esperando la aprobación del propietario. Aún puedes corregirla; si la retiras vuelve a borrador.
        </p>
      )}

      {/* Client */}
      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Cliente</h3>
          {!ro && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setPickCartera(true)}>
                <Building2 className="size-4" aria-hidden /> Cliente de cartera
              </Button>
              <Button variant="outline" size="sm" onClick={() => setPickContact(true)}>
                <UserRoundSearch className="size-4" aria-hidden /> {quote.contact_id ? "Cambiar contacto" : "Elegir contacto del CRM"}
              </Button>
            </div>
          )}
        </div>
        {quote.contact_id && (
          <p className="text-xs text-muted-foreground">
            Contacto vinculado: {contactLabel}
            {!ro && (
              <button className="ml-2 underline" onClick={() => { set("contact_id", null); set("deal_id", null); }}>
                quitar
              </button>
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Razón social o nombre *">
            <input className={fieldClass} disabled={ro} value={quote.client_name} onChange={(e) => set("client_name", e.target.value)} />
          </Field>
          <Field label="RUC / cédula">
            <input className={fieldClass} disabled={ro} value={quote.client_ruc ?? ""} onChange={(e) => set("client_ruc", e.target.value)} />
          </Field>
          <Field label="Atención (persona)">
            <input className={fieldClass} disabled={ro} value={quote.attention ?? ""} onChange={(e) => set("attention", e.target.value)} />
          </Field>
          <Field label="Correo">
            <input type="email" className={fieldClass} disabled={ro} value={quote.client_email ?? ""} onChange={(e) => set("client_email", e.target.value)} />
          </Field>
          <Field label="Teléfono">
            <input className={fieldClass} disabled={ro} value={quote.client_phone ?? ""} onChange={(e) => set("client_phone", e.target.value)} />
          </Field>
          <Field label="Dirección">
            <input className={fieldClass} disabled={ro} value={quote.client_address ?? ""} onChange={(e) => set("client_address", e.target.value)} />
          </Field>
          <Field label="Cliente en cartera">
            <select className={fieldClass} disabled={ro} value={quote.ops_account_id ?? ""} onChange={(e) => pickAccount(e.target.value || null)}>
              <option value="">— Ninguno —</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            {!ro && !quote.ops_account_id && quote.client_name.trim() && (
              <button type="button" className="text-xs underline" onClick={saveToCartera}>
                Guardar este cliente en cartera
              </button>
            )}
          </Field>
          <Field label="Oportunidad del embudo">
            <select
              className={fieldClass}
              disabled={ro || !quote.contact_id}
              value={quote.deal_id ?? ""}
              onChange={(e) => set("deal_id", e.target.value || null)}
            >
              <option value="">{quote.contact_id ? "— Sin oportunidad —" : "Elige primero un contacto"}</option>
              {deals.map((d) => (
                <option key={d.id} value={d.id}>{d.title} · {money(d.value)}</option>
              ))}
            </select>
          </Field>
        </div>
      </section>

      {/* Header */}
      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-4">
        <Field label="Asunto" className="sm:col-span-2">
          <input className={fieldClass} disabled={ro} placeholder="Ej.: Equipo de rayos X portátil" value={quote.title ?? ""} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <Field label="Fecha">
          <input type="date" className={fieldClass} disabled={ro} value={quote.issue_date} onChange={(e) => set("issue_date", e.target.value)} />
        </Field>
        <Field label="Válida hasta">
          <input type="date" className={fieldClass} disabled={ro} value={quote.valid_until ?? ""} onChange={(e) => set("valid_until", e.target.value || null)} />
        </Field>
      </section>

      {/* Items */}
      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Ítems</h3>
          {!ro && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setPickProduct(true)}>
                <Library className="size-4" aria-hidden /> Del catálogo
              </Button>
              <Button variant="outline" size="sm" onClick={() => { setLines((l) => [...l, newLine()]); setDirty(true); }}>
                <Plus className="size-4" aria-hidden /> Línea libre
              </Button>
            </div>
          )}
        </div>
        {lines.length === 0 && (
          <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            Agrega productos del catálogo o escribe una línea libre.
          </p>
        )}
        <div className="space-y-2">
          {lines.map((l, idx) => (
            <div key={l.id} className="grid grid-cols-12 gap-2 rounded-lg border p-2">
              <Field label="Código" className="col-span-4 sm:col-span-2">
                <input className={fieldClass} disabled={ro} value={l.code ?? ""} onChange={(e) => setLine(l.id, { code: e.target.value })} />
              </Field>
              <Field label="Descripción" className="col-span-8 sm:col-span-10">
                <textarea
                  rows={2}
                  className={cn(fieldClass, "h-auto py-1.5")}
                  disabled={ro}
                  value={l.description}
                  onChange={(e) => setLine(l.id, { description: e.target.value })}
                />
              </Field>
              <Field label="Cantidad" className="col-span-3 sm:col-span-2">
                <input type="number" min="0.01" step="any" className={fieldClass} disabled={ro} value={l.quantity} onChange={(e) => setLine(l.id, { quantity: Number(e.target.value) })} />
              </Field>
              <Field label="P. unitario" className="col-span-4 sm:col-span-3">
                <input type="number" min="0" step="0.01" className={fieldClass} disabled={ro} value={l.unit_price} onChange={(e) => setLine(l.id, { unit_price: Number(e.target.value) })} />
              </Field>
              <Field label="Desc. %" className="col-span-2 sm:col-span-2">
                <input type="number" min="0" max="100" step="0.5" className={fieldClass} disabled={ro} value={l.discount_pct} onChange={(e) => setLine(l.id, { discount_pct: Number(e.target.value) })} />
              </Field>
              <div className="col-span-3 flex flex-col justify-end sm:col-span-3">
                <span className="text-xs text-muted-foreground">Total</span>
                <span className="h-9 content-center text-right font-semibold tabular-nums">{money(lineTotal(l), quote.currency)}</span>
              </div>
              {isMaintenance(l.description, l.code) && (
                <div className="col-span-12 grid gap-2 rounded-md bg-muted/40 p-2 sm:grid-cols-4">
                  <Field label="Modalidad *">
                    <select
                      className={fieldClass}
                      disabled={ro}
                      value={l.modality ?? ""}
                      onChange={(e) => setLine(l.id, { modality: (e.target.value || null) as Modality | null })}
                    >
                      <option value="">— Elegir —</option>
                      {MODALITIES.map((m) => (
                        <option key={m} value={m}>{MODALITY_LABEL[m]}</option>
                      ))}
                    </select>
                  </Field>
                  {l.modality && (
                    <>
                      <Field label="Marca *">
                        <input className={fieldClass} disabled={ro} value={l.equip_brand ?? ""} onChange={(e) => setLine(l.id, { equip_brand: e.target.value })} />
                      </Field>
                      <Field label="Modelo *">
                        <input className={fieldClass} disabled={ro} value={l.equip_model ?? ""} onChange={(e) => setLine(l.id, { equip_model: e.target.value })} />
                      </Field>
                      <Field label="Serie *">
                        <input className={fieldClass} disabled={ro} value={l.equip_serial ?? ""} onChange={(e) => setLine(l.id, { equip_serial: e.target.value })} />
                      </Field>
                    </>
                  )}
                </div>
              )}
              {l.product_id && !isAstra(l.description, l.code) && (
                <label className={cn("col-span-12 flex items-center gap-2 text-xs text-muted-foreground", !ro && "sm:col-span-10")}>
                  <input type="checkbox" disabled={ro} checked={l.show_images} onChange={(e) => setLine(l.id, { show_images: e.target.checked })} />
                  Incluir las imágenes del catálogo en el PDF
                </label>
              )}
              {!ro && (
                <div className="col-span-12 flex justify-end gap-1 sm:col-span-2 sm:items-end">
                  <Button variant="ghost" size="sm" aria-label="Subir" disabled={idx === 0} onClick={() => moveLine(idx, -1)}>↑</Button>
                  <Button variant="ghost" size="sm" aria-label="Bajar" disabled={idx === lines.length - 1} onClick={() => moveLine(idx, 1)}>↓</Button>
                  <Button variant="ghost" size="sm" aria-label="Quitar ítem" onClick={() => removeLine(l)}>
                    <Trash2 className="size-4 text-red-600" aria-hidden />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="ml-auto w-full max-w-xs space-y-1 text-sm">
          {t.discount > 0 && (
            <>
              <Row k="Subtotal" v={money(t.gross, quote.currency)} />
              <Row k="Descuento" v={`- ${money(t.discount, quote.currency)}`} />
            </>
          )}
          <Row k={t.discount > 0 ? "Subtotal neto" : "Subtotal"} v={money(t.subtotal, quote.currency)} />
          <div className="flex items-center justify-between">
            <span className="text-muted-foreground">
              IVA{" "}
              <input
                type="number"
                min="0"
                max="100"
                step="0.01"
                aria-label="Porcentaje de IVA"
                className="w-14 rounded border bg-transparent px-1 text-right"
                disabled={ro}
                value={quote.iva_rate}
                onChange={(e) => set("iva_rate", Number(e.target.value))}
              />{" "}
              %
            </span>
            <span className="tabular-nums">{money(t.iva, quote.currency)}</span>
          </div>
          <div className="flex justify-between border-t pt-1 text-base font-bold">
            <span>Total</span>
            <span className="tabular-nums text-primary">{money(t.total, quote.currency)}</span>
          </div>
        </div>
      </section>

      {/* Terms */}
      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-2">
        <h3 className="font-semibold sm:col-span-2">Condiciones comerciales</h3>
        <Field label="Forma de pago">
          <Textarea rows={2} disabled={ro} value={quote.payment_terms ?? ""} onChange={(e) => set("payment_terms", e.target.value)} />
        </Field>
        <Field label="Tiempo de entrega">
          <Textarea rows={2} disabled={ro} value={quote.delivery_terms ?? ""} onChange={(e) => set("delivery_terms", e.target.value)} />
        </Field>
        <Field label="Garantía">
          <Textarea rows={2} disabled={ro} value={quote.warranty_terms ?? ""} onChange={(e) => set("warranty_terms", e.target.value)} />
        </Field>
        <Field label="Observaciones">
          <Textarea rows={2} disabled={ro} value={quote.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </Field>
        <div className="space-y-2 sm:col-span-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              disabled={ro}
              checked={quote.show_import_note !== false}
              onChange={(e) => set("show_import_note", e.target.checked)}
            />
            Incluir la nota de plazos regulatorios (venta de equipos y asesoría regulatoria; no va en mantenimiento)
          </label>
          {quote.show_import_note !== false && (
            <Textarea
              rows={3}
              aria-label="Nota de plazos regulatorios"
              disabled={ro}
              value={quote.import_note ?? ""}
              onChange={(e) => set("import_note", e.target.value)}
            />
          )}
        </div>
      </section>

      {/* Action bar */}
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <a
          href={`/api/cotizaciones/${quote.id}/pdf`}
          target="_blank"
          rel="noopener"
          className={buttonVariants({ variant: "outline" })}
        >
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
        {canWrite && st === "borrador" && !isOwner && (
          <Button disabled={busy} onClick={submit}>
            <Send className="size-4" aria-hidden /> Enviar a aprobación
          </Button>
        )}
        {isOwner && st === "borrador" && (
          <Button disabled={busy} onClick={approveDirect}>
            <CheckCircle2 className="size-4" aria-hidden /> Aprobar
          </Button>
        )}
        {st === "pendiente_aprobacion" && !isOwner && quote.created_by === me && (
          <Button variant="outline" disabled={busy} onClick={() => transition("borrador", {}, "Cotización retirada a borrador")}>
            <Undo2 className="size-4" aria-hidden /> Retirar
          </Button>
        )}
        {isOwner && st === "pendiente_aprobacion" && (
          <>
            <Button variant="outline" disabled={busy} onClick={() => setReviewOpen(true)}>
              <Undo2 className="size-4" aria-hidden /> Devolver
            </Button>
            <Button disabled={busy} onClick={() => transition("aprobada", { review_note: null }, "Cotización aprobada. El asesor recibió el aviso.")}>
              <CheckCircle2 className="size-4" aria-hidden /> Aprobar
            </Button>
          </>
        )}
        {isOwner && st === "aprobada" && (
          <Button variant="outline" disabled={busy} onClick={() => transition("borrador", {}, "Volvió a borrador")}>
            <Undo2 className="size-4" aria-hidden /> Volver a borrador
          </Button>
        )}
        {canWrite && st === "aprobada" && (
          <Button disabled={busy} onClick={() => setSendOpen(true)}>
            <Send className="size-4" aria-hidden /> Enviar al cliente
          </Button>
        )}
        {canWrite && st === "enviada" && (
          <>
            <Button variant="outline" disabled={busy} onClick={() => transition("rechazada", {}, "Marcada como rechazada")}>
              <ThumbsDown className="size-4" aria-hidden /> Rechazada
            </Button>
            <Button disabled={busy} onClick={() => transition("aceptada", {}, "¡Cotización aceptada!")}>
              <ThumbsUp className="size-4" aria-hidden /> Aceptada
            </Button>
          </>
        )}
        {canSendMessages && (st === "aprobada" || st === "enviada" || st === "aceptada") && (
          <Button variant="outline" disabled={busy} onClick={contract}>
            <FileSignature className="size-4" aria-hidden /> Contrato
          </Button>
        )}
        {canSendMessages && (st === "aprobada" || st === "enviada" || st === "aceptada") && (
          <Button variant="outline" disabled={busy} onClick={invoice}>
            <ReceiptText className="size-4" aria-hidden /> Facturar
          </Button>
        )}
        {canWrite && (st === "pendiente_aprobacion" || st === "enviada" || (st === "aprobada" && isOwner)) && (
          <Button variant="ghost" disabled={busy} onClick={() => transition("anulada", {}, "Cotización anulada")}>
            <Ban className="size-4" aria-hidden /> Anular
          </Button>
        )}
      </div>

      <CarteraPicker open={pickCartera} onOpenChange={setPickCartera} onPick={applyCartera} />
      <ContactPicker
        open={pickContact}
        onOpenChange={setPickContact}
        onPick={(c) => {
          setQuote((q) =>
            q
              ? {
                  ...q,
                  contact_id: c.id,
                  deal_id: null,
                  client_name: q.client_name || c.company || c.name || "",
                  attention: q.attention || (c.company ? c.name : null),
                  client_email: q.client_email || c.email,
                  client_phone: q.client_phone || c.phone,
                }
              : q,
          );
          setDirty(true);
        }}
      />
      <ProductPicker
        open={pickProduct}
        onOpenChange={setPickProduct}
        onPick={(p) => {
          const added: Line = {
            ...newLine(),
            product_id: p.id,
            code: p.code,
            description: p.description ? `${p.name}\n${p.description}` : p.name,
            unit_price: Number(p.price),
            show_images: !isAstra(p.line, p.name),
          };
          const next = [...lines, added];
          setLines(next);
          // The regulatory note is for sales and regulatory advisory, not maintenance.
          const onlyMaintenance = next.every((l) => isMaintenance(l.description, l.code, l === added ? p.line : null));
          setQuote((q) => (q ? { ...q, show_import_note: !onlyMaintenance } : q));
          setDirty(true);
        }}
      />
      <SendDialog open={sendOpen} onOpenChange={setSendOpen} quote={quote} onSent={load} />
      <ReviewDialog
        open={reviewOpen}
        onOpenChange={setReviewOpen}
        onConfirm={(note) => transition("borrador", { review_note: note || null }, "Devuelta al asesor con tus observaciones.")}
      />
    </div>
  );
}

function confirmDelete() {
  return typeof window !== "undefined" && window.confirm("¿Eliminar este borrador? No se puede deshacer.");
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}

export function ContactPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (c: ContactHit) => void;
}) {
  const { accountId } = useAuth();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<ContactHit[]>([]);
  useEffect(() => {
    if (!open || !accountId) return;
    const term = q.trim().replace(/[%,()*]/g, " ");
    const handle = setTimeout(() => {
      let query = createClient()
        .from("contacts")
        .select("id, name, phone, email, company")
        .eq("account_id", accountId)
        .order("name")
        .limit(12);
      if (term) query = query.or(`name.ilike.%${term}%,phone.ilike.%${term}%,company.ilike.%${term}%,email.ilike.%${term}%`);
      query.then(({ data }) => setHits((data ?? []) as ContactHit[]));
    }, 200);
    return () => clearTimeout(handle);
  }, [open, q, accountId]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Elegir contacto</DialogTitle>
          <DialogDescription>Los datos del contacto se copian a la cotización; puedes ajustarlos después.</DialogDescription>
        </DialogHeader>
        <input autoFocus className={fieldClass} placeholder="Nombre, empresa, teléfono o correo" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="max-h-80 divide-y overflow-y-auto rounded-lg border">
          {hits.map((c) => (
            <li key={c.id}>
              <button
                className="w-full px-3 py-2 text-left hover:bg-muted"
                onClick={() => {
                  onPick(c);
                  onOpenChange(false);
                }}
              >
                <div className="text-sm font-medium">{c.name || "Sin nombre"}{c.company && <span className="text-muted-foreground"> · {c.company}</span>}</div>
                <div className="text-xs text-muted-foreground">{[c.phone, c.email].filter(Boolean).join(" · ")}</div>
              </button>
            </li>
          ))}
          {hits.length === 0 && <li className="p-4 text-center text-sm text-muted-foreground">Sin resultados</li>}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

export function ProductPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (p: Product) => void;
}) {
  const { accountId } = useAuth();
  const [all, setAll] = useState<Product[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open || !accountId) return;
    createClient()
      .from("ops_products")
      .select("*")
      .eq("account_id", accountId)
      .eq("active", true)
      .order("line")
      .order("name")
      .then(({ data }) => setAll((data ?? []) as Product[]));
  }, [open, accountId]);
  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    return (all ?? []).filter((p) => !term || `${p.code} ${p.name} ${p.line ?? ""} ${p.description ?? ""}`.toLowerCase().includes(term)).slice(0, 60);
  }, [all, q]);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Agregar del catálogo</DialogTitle>
          <DialogDescription>Cada clic agrega una línea; puedes elegir varios productos.</DialogDescription>
        </DialogHeader>
        <input autoFocus className={fieldClass} placeholder="Buscar por código, nombre o línea" value={q} onChange={(e) => setQ(e.target.value)} />
        <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border">
          {all === null && <li className="p-4 text-center text-sm text-muted-foreground">Cargando…</li>}
          {all?.length === 0 && (
            <li className="p-4 text-center text-sm text-muted-foreground">
              El catálogo está vacío. Cárgalo en <Link className="underline" href="/catalogo">Catálogo</Link>.
            </li>
          )}
          {shown.map((p) => (
            <li key={p.id}>
              <button
                className="flex w-full items-center gap-3 px-3 py-2 text-left hover:bg-muted"
                onClick={() => {
                  onPick(p);
                  toast.success(`${p.code} agregado`);
                }}
              >
                <span className="w-20 shrink-0 text-xs text-muted-foreground">{p.code}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{p.name}</span>
                  {p.line && <span className="block text-xs text-muted-foreground">{p.line}</span>}
                </span>
                <span className="text-sm tabular-nums">{money(p.price)}</span>
              </button>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Listo</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({
  open,
  onOpenChange,
  quote,
  onSent,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  quote: Quote;
  onSent: () => void;
}) {
  const [to, setTo] = useState("");
  const [cc, setCc] = useState("");
  const [message, setMessage] = useState("");
  const [wa, setWa] = useState(true);
  const [sending, setSending] = useState(false);
  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- dialog reset on open
    setTo(quote.client_email ?? "");
    setCc("");
    setMessage("");
    setWa(!!quote.contact_id);
  }, [open, quote.client_email, quote.contact_id]);

  const send = async () => {
    const ccList = cc.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    if (!EMAIL_RE.test(to.trim())) return toast.error("Escribe un correo válido para el cliente.");
    if (ccList.some((x) => !EMAIL_RE.test(x))) return toast.error("Revisa los correos en copia.");
    setSending(true);
    const res = await fetch(`/api/cotizaciones/${quote.id}/enviar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ to: to.trim(), cc: ccList, message: message.trim() || null, whatsapp: wa }),
    });
    const body = (await res.json().catch(() => ({}))) as { error?: string; whatsapp?: string };
    setSending(false);
    if (!res.ok) return toast.error(body.error || "No se pudo enviar la cotización.");
    const waText: Record<string, string> = {
      enviado: "y se avisó al cliente por WhatsApp",
      plantilla: "y se avisó al cliente por WhatsApp con la plantilla",
      omitido: "(sin aviso por WhatsApp: la conversación está fuera de las 24 h y no hay plantilla configurada)",
      sin_contacto: "(sin aviso por WhatsApp: la cotización no tiene contacto del CRM)",
      error: "(el aviso por WhatsApp falló; revisa la conversación)",
    };
    toast.success(`Cotización enviada por correo ${waText[body.whatsapp ?? "omitido"] ?? ""}`);
    onOpenChange(false);
    onSent();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar {quote.number} al cliente</DialogTitle>
          <DialogDescription>Sale desde sac@ebiaus.com con el PDF adjunto. Las respuestas llegan a tu correo.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="q-to">Para</Label>
            <input id="q-to" type="email" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="q-cc">Copia (opcional, separados por coma)</Label>
            <input id="q-cc" className={fieldClass} value={cc} onChange={(e) => setCc(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="q-msg">Mensaje (opcional)</Label>
            <Textarea id="q-msg" rows={4} placeholder="Si lo dejas vacío se usa un mensaje estándar." value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          <label className={cn("flex items-center gap-2 text-sm", !quote.contact_id && "opacity-60")}>
            <input type="checkbox" checked={wa} disabled={!quote.contact_id} onChange={(e) => setWa(e.target.checked)} />
            Avisar al cliente por WhatsApp
            {!quote.contact_id && <span className="text-xs text-muted-foreground">(vincula un contacto)</span>}
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button disabled={sending} onClick={send}>
            <Send className="size-4" aria-hidden /> {sending ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewDialog({
  open,
  onOpenChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onConfirm: (note: string) => void;
}) {
  const [note, setNote] = useState("");
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Devolver para corregir</DialogTitle>
          <DialogDescription>El asesor recibe un aviso con tu observación y la cotización vuelve a borrador.</DialogDescription>
        </DialogHeader>
        <Textarea rows={4} placeholder="Qué hay que corregir" value={note} onChange={(e) => setNote(e.target.value)} />
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancelar</Button>
          <Button
            onClick={() => {
              onConfirm(note.trim());
              setNote("");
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
