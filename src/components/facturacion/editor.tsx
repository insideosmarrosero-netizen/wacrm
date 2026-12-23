"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Ban, Building2, FileCode2, FileDown, Library, Plus, RefreshCw, Send, Stamp, Trash2, UserRoundSearch } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  CONSUMIDOR_FINAL_ID,
  EDITABLE,
  EMAIL_RE,
  FORMAS_PAGO,
  IVA_CODES,
  TIPOS_ID,
  invoiceNumber,
  invoiceTotals,
  lineBase,
  money,
  type Invoice,
  type InvoiceItem,
} from "@/lib/facturacion/model";
import { cn } from "@/lib/utils";
import { ContactPicker, ProductPicker } from "@/components/cotizaciones/editor";
import { CarteraPicker } from "@/components/cotizaciones/cartera-picker";
import { completeCartera, type CarteraClient } from "@/lib/cotizaciones/cartera";
import { tipoIdFor } from "@/lib/facturacion/client";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers } from "@/components/operaciones/shared";
import { InvoiceStatusBadge } from "./lista";

type Line = Omit<InvoiceItem, "invoice_id" | "position"> & { tmp?: boolean };

const HEADER_FIELDS = [
  "contact_id",
  "ops_account_id",
  "comprador_tipo_id",
  "comprador_id",
  "comprador_razon_social",
  "comprador_direccion",
  "comprador_email",
  "comprador_telefono",
  "fecha_emision",
  "forma_pago",
  "plazo_dias",
  "observaciones",
] as const;

const newLine = (iva = "4"): Line => ({
  id: crypto.randomUUID(),
  tmp: true,
  codigo: null,
  descripcion: "",
  cantidad: 1,
  precio_unitario: 0,
  descuento: 0,
  iva_codigo: iva,
});

function Field({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={cn("block space-y-1", className)}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

async function post(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { ok: res.ok, json };
}

export function FacturaEditor({ id }: { id: string }) {
  const router = useRouter();
  const { accountId, isOwner, isAdmin, canSendMessages } = useAuth();
  const canEmit = isOwner || isAdmin;
  const members = useMembers();

  const [inv, setInv] = useState<Invoice | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [removed, setRemoved] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [contactLabel, setContactLabel] = useState("");
  const [quoteNumber, setQuoteNumber] = useState<string | null>(null);
  const [pickContact, setPickContact] = useState(false);
  const [pickCartera, setPickCartera] = useState(false);
  const [pickProduct, setPickProduct] = useState(false);
  const [sendOpen, setSendOpen] = useState(false);

  const load = useCallback(async () => {
    if (!accountId) return;
    const db = createClient();
    const [{ data: i, error: iErr }, { data: it }] = await Promise.all([
      db.from("fe_invoices").select("*").eq("id", id).eq("account_id", accountId).maybeSingle(),
      db.from("fe_invoice_items").select("*").eq("invoice_id", id).order("position").order("created_at"),
    ]);
    if (iErr || !i) {
      setError(iErr ? "No se pudo cargar la factura." : "Esta factura no existe o fue eliminada.");
      return;
    }
    setError(null);
    setInv(i as Invoice);
    setLines(
      ((it ?? []) as InvoiceItem[]).map((r) => ({
        id: r.id,
        codigo: r.codigo,
        descripcion: r.descripcion,
        cantidad: Number(r.cantidad),
        precio_unitario: Number(r.precio_unitario),
        descuento: Number(r.descuento),
        iva_codigo: r.iva_codigo,
      })),
    );
    setRemoved([]);
    setDirty(false);
  }, [accountId, id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load]);

  const contactId = inv?.contact_id ?? null;
  const quoteId = inv?.quote_id ?? null;
  useEffect(() => {
    const db = createClient();
    if (contactId) {
      db.from("contacts")
        .select("name, phone")
        .eq("id", contactId)
        .maybeSingle()
        .then(({ data }) => setContactLabel(data ? `${data.name || "Sin nombre"} · ${data.phone ?? ""}` : ""));
    }
    if (quoteId) {
      db.from("ops_quotes")
        .select("number")
        .eq("id", quoteId)
        .maybeSingle()
        .then(({ data }) => setQuoteNumber((data?.number as string | undefined) ?? null));
    }
  }, [contactId, quoteId]);

  // An invoice left "En el SRI" is re-checked when opened.
  const pending = inv?.status === "recibida";
  useEffect(() => {
    if (!pending) return;
    post(`/api/facturacion/${id}/consultar`).then(({ ok, json }) => {
      if (ok && json.status !== "recibida") load();
    });
  }, [pending, id, load]);

  const editable = !!inv && canSendMessages && EDITABLE.includes(inv.status);
  const ro = !editable;
  const t = useMemo(() => {
    try {
      return invoiceTotals(lines);
    } catch {
      return { subtotal: 0, descuento: 0, iva: 0, total: 0, groups: [] };
    }
  }, [lines]);

  const set = <K extends keyof Invoice>(k: K, v: Invoice[K]) => {
    setInv((q) => (q ? { ...q, [k]: v } : q));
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

  const save = async (silent = false): Promise<boolean> => {
    if (!inv || !accountId || !editable) return true;
    if (!dirty) return true;
    const bad = lines.find((l) => !l.descripcion.trim() || !(Number(l.cantidad) > 0) || Number(l.precio_unitario) < 0);
    if (bad) {
      toast.error("Cada ítem necesita descripción, cantidad mayor que cero y precio.");
      return false;
    }
    if (lines.some((l) => lineBase(l) < 0)) {
      toast.error("Un descuento es mayor que el valor de su ítem.");
      return false;
    }
    if (inv.comprador_email && !EMAIL_RE.test(inv.comprador_email.trim())) {
      toast.error("El correo del cliente no es válido.");
      return false;
    }
    setBusy("save");
    const db = createClient();
    const header: Record<string, unknown> = { subtotal: t.subtotal, descuento: t.descuento, iva: t.iva, total: t.total };
    for (const k of HEADER_FIELDS) {
      const v = inv[k];
      header[k] = typeof v === "string" ? v.trim() || (k === "comprador_id" || k === "comprador_razon_social" ? "" : null) : v;
    }
    const { error: hErr } = await db.from("fe_invoices").update(header).eq("id", inv.id);
    if (hErr) {
      setBusy(null);
      toast.error(hErr.message.includes("no se puede editar") ? hErr.message : "No se pudieron guardar los datos.");
      return false;
    }
    if (removed.length) {
      const { error: dErr } = await db.from("fe_invoice_items").delete().in("id", removed);
      if (dErr) {
        setBusy(null);
        toast.error("No se pudieron quitar ítems.");
        return false;
      }
    }
    for (const [i, l] of lines.entries()) {
      const row = {
        account_id: accountId,
        invoice_id: inv.id,
        position: i,
        codigo: l.codigo?.trim() || null,
        descripcion: l.descripcion.replace(/\s+/g, " ").trim(),
        cantidad: Number(l.cantidad),
        precio_unitario: Number(l.precio_unitario),
        descuento: Math.max(0, Number(l.descuento) || 0),
        iva_codigo: l.iva_codigo,
      };
      const { error: iErr } = l.tmp
        ? await db.from("fe_invoice_items").insert({ id: l.id, ...row })
        : await db.from("fe_invoice_items").update(row).eq("id", l.id);
      if (iErr) {
        setBusy(null);
        toast.error("No se pudieron guardar los ítems.");
        await load();
        return false;
      }
    }
    if (inv.ops_account_id && inv.comprador_tipo_id !== "07") {
      await completeCartera(inv.ops_account_id, {
        ruc: inv.comprador_id,
        email: inv.comprador_email,
        phone: inv.comprador_telefono,
        address: inv.comprador_direccion,
      }).catch(() => undefined);
    }
    setBusy(null);
    if (!silent) toast.success("Factura guardada");
    await load();
    return true;
  };

  const emit = async () => {
    if (!inv) return;
    if (!(await save(true))) return;
    if (!window.confirm(`¿Emitir y enviar al SRI la factura de ${inv.comprador_razon_social || "este cliente"} por ${money(t.total)}?`)) {
      return;
    }
    setBusy("emit");
    setProblems([]);
    const { ok, json } = await post(`/api/facturacion/${inv.id}/emitir`);
    setBusy(null);
    if (!ok) {
      const details = Array.isArray(json.details) ? (json.details as string[]) : [];
      setProblems(details);
      toast.error((json.error as string) || "No se pudo emitir la factura.");
      await load();
      return;
    }
    const status = json.status as string;
    const delivery = json.delivery as { sent_to?: string; error?: string } | null;
    if (status === "autorizada") {
      toast.success(
        delivery?.sent_to
          ? `Factura autorizada por el SRI y enviada a ${delivery.sent_to}.`
          : delivery?.error ?? "Factura autorizada por el SRI.",
      );
    } else if (status === "recibida") toast.message("El SRI recibió la factura y aún la está procesando. Consulta en unos minutos.");
    else toast.error("El SRI no aceptó la factura. Revisa los mensajes, corrige y vuelve a emitir.");
    await load();
  };

  const check = async () => {
    if (!inv) return;
    setBusy("check");
    const { ok, json } = await post(`/api/facturacion/${inv.id}/consultar`);
    setBusy(null);
    if (!ok) return toast.error((json.error as string) || "No se pudo consultar al SRI.");
    if (json.status === "recibida") toast.message("El SRI todavía está procesando la factura.");
    await load();
  };

  const remove = async () => {
    if (!inv || !window.confirm("¿Eliminar este borrador? No se puede deshacer.")) return;
    const { error: err } = await createClient().from("fe_invoices").delete().eq("id", inv.id);
    if (err) return toast.error("No se pudo eliminar.");
    toast.success("Borrador eliminado");
    router.push("/facturacion");
  };

  const markVoid = async () => {
    if (!inv) return;
    if (
      !window.confirm(
        "Marca la factura como anulada en el CRM. La anulación oficial se hace en el portal del SRI (SRI en línea > Anulación de comprobantes) y el cliente debe aceptarla. ¿Ya la anulaste allí?",
      )
    )
      return;
    const { error: err } = await createClient().from("fe_invoices").update({ status: "anulada" }).eq("id", inv.id);
    if (err) return toast.error(err.message.startsWith("Cambio de estado") ? err.message : "No se pudo marcar como anulada.");
    toast.success("Factura marcada como anulada");
    load();
  };

  if (error) return <ErrorNote text={error} />;
  if (!inv) return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;

  const st = inv.status;
  const numero = invoiceNumber(inv);
  const msgs = inv.sri_mensajes ?? [];

  return (
    <div className="space-y-5 pb-24">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/facturacion" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" aria-hidden /> Facturas
        </Link>
        <h2 className="text-xl font-bold">{numero ?? "Factura sin número"}</h2>
        <InvoiceStatusBadge status={st} />
        {inv.ambiente === 1 && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs text-amber-700">Pruebas</span>}
        <span className="text-xs text-muted-foreground">
          {inv.created_by && `Creada por ${memberName(members, inv.created_by)}`}
          {quoteId && (
            <>
              {" · de la "}
              <Link className="underline" href={`/cotizaciones/${quoteId}`}>
                cotización {quoteNumber ?? ""}
              </Link>
            </>
          )}
          {inv.sent_at && ` · enviada el ${fmtDate(inv.sent_at, true)} a ${inv.sent_to ?? ""}`}
        </span>
      </div>

      {st === "autorizada" && (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-3 text-sm">
          <strong>Autorizada por el SRI</strong> el {fmtDate(inv.fecha_autorizacion, true)}.
          <div className="mt-1 break-all text-xs text-muted-foreground">Número de autorización: {inv.numero_autorizacion}</div>
        </div>
      )}
      {st === "recibida" && (
        <div className="rounded-xl border border-violet-500/40 bg-violet-500/5 p-3 text-sm">
          El SRI recibió la factura y la está procesando. Normalmente tarda segundos; usa «Consultar SRI» si no se actualiza.
        </div>
      )}
      {(problems.length > 0 || ((st === "devuelta" || st === "no_autorizada") && msgs.length > 0)) && (
        <div role="alert" className="space-y-1 rounded-xl border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-800 dark:text-red-300">
          <strong>{problems.length ? "Antes de emitir, corrige:" : "Respuesta del SRI:"}</strong>
          <ul className="list-disc pl-5">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
            {!problems.length &&
              msgs.map((m, k) => (
                <li key={k}>
                  {m.identificador && <span className="font-mono">[{m.identificador}] </span>}
                  {m.mensaje}
                  {m.informacionAdicional && <span className="text-xs"> · {m.informacionAdicional}</span>}
                </li>
              ))}
          </ul>
        </div>
      )}

      {/* Comprador */}
      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Cliente</h3>
          {!ro && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => setPickCartera(true)}>
                <Building2 className="size-4" aria-hidden /> Cliente de cartera
              </Button>
              <Button variant="outline" size="sm" onClick={() => setPickContact(true)}>
                <UserRoundSearch className="size-4" aria-hidden /> {inv.contact_id ? "Cambiar contacto" : "Elegir contacto del CRM"}
              </Button>
            </div>
          )}
        </div>
        {inv.contact_id && (
          <p className="text-xs text-muted-foreground">
            Contacto vinculado: {contactLabel} (recibe el aviso por WhatsApp)
            {!ro && (
              <button className="ml-2 underline" onClick={() => set("contact_id", null)}>
                quitar
              </button>
            )}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Tipo de identificación">
            <select
              className={fieldClass}
              disabled={ro}
              value={inv.comprador_tipo_id}
              onChange={(e) => {
                const v = e.target.value;
                setInv((q) =>
                  q
                    ? {
                        ...q,
                        comprador_tipo_id: v,
                        ...(v === "07"
                          ? { comprador_id: CONSUMIDOR_FINAL_ID, comprador_razon_social: "CONSUMIDOR FINAL" }
                          : q.comprador_tipo_id === "07"
                            ? { comprador_id: "", comprador_razon_social: "" }
                            : {}),
                      }
                    : q,
                );
                setDirty(true);
              }}
            >
              {TIPOS_ID.map((x) => (
                <option key={x.code} value={x.code}>
                  {x.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Identificación *">
            <input className={fieldClass} disabled={ro} inputMode="numeric" value={inv.comprador_id} onChange={(e) => set("comprador_id", e.target.value.trim())} />
          </Field>
          <Field label="Razón social o nombres *">
            <input className={fieldClass} disabled={ro} value={inv.comprador_razon_social} onChange={(e) => set("comprador_razon_social", e.target.value)} />
          </Field>
          <Field label="Correo (recibe la factura)">
            <input type="email" className={fieldClass} disabled={ro} value={inv.comprador_email ?? ""} onChange={(e) => set("comprador_email", e.target.value)} />
          </Field>
          <Field label="Teléfono">
            <input className={fieldClass} disabled={ro} value={inv.comprador_telefono ?? ""} onChange={(e) => set("comprador_telefono", e.target.value)} />
          </Field>
          <Field label="Dirección">
            <input className={fieldClass} disabled={ro} value={inv.comprador_direccion ?? ""} onChange={(e) => set("comprador_direccion", e.target.value)} />
          </Field>
        </div>
      </section>

      {/* Datos */}
      <section className="grid gap-3 rounded-xl border p-4 sm:grid-cols-4">
        <Field label="Fecha de emisión">
          <input type="date" className={fieldClass} disabled={ro} value={inv.fecha_emision} onChange={(e) => set("fecha_emision", e.target.value)} />
        </Field>
        <Field label="Forma de pago" className="sm:col-span-2">
          <select className={fieldClass} disabled={ro} value={inv.forma_pago} onChange={(e) => set("forma_pago", e.target.value)}>
            {FORMAS_PAGO.map((f) => (
              <option key={f.code} value={f.code}>
                {f.code} · {f.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Plazo (días)">
          <input
            type="number"
            min="0"
            max="3650"
            className={fieldClass}
            disabled={ro}
            value={inv.plazo_dias ?? ""}
            onChange={(e) => set("plazo_dias", e.target.value === "" ? null : Math.max(0, Math.round(Number(e.target.value))))}
          />
        </Field>
        <Field label="Observaciones (aparecen en la factura)" className="sm:col-span-4">
          <input className={fieldClass} disabled={ro} maxLength={300} value={inv.observaciones ?? ""} onChange={(e) => set("observaciones", e.target.value)} />
        </Field>
      </section>

      {/* Ítems */}
      <section className="space-y-3 rounded-xl border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">Detalle</h3>
          {!ro && (
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setPickProduct(true)}>
                <Library className="size-4" aria-hidden /> Del catálogo
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLines((l) => [...l, newLine(l.at(-1)?.iva_codigo ?? "4")]);
                  setDirty(true);
                }}
              >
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
          {lines.map((l) => (
            <div key={l.id} className="grid grid-cols-12 gap-2 rounded-lg border p-2">
              <Field label="Código" className="col-span-4 sm:col-span-2">
                <input className={fieldClass} disabled={ro} maxLength={25} value={l.codigo ?? ""} onChange={(e) => setLine(l.id, { codigo: e.target.value })} />
              </Field>
              <Field label="Descripción" className="col-span-8 sm:col-span-10">
                <input className={fieldClass} disabled={ro} maxLength={300} value={l.descripcion} onChange={(e) => setLine(l.id, { descripcion: e.target.value })} />
              </Field>
              <Field label="Cantidad" className="col-span-3 sm:col-span-2">
                <input type="number" min="0.01" step="any" className={fieldClass} disabled={ro} value={l.cantidad} onChange={(e) => setLine(l.id, { cantidad: Number(e.target.value) })} />
              </Field>
              <Field label="P. unitario" className="col-span-4 sm:col-span-2">
                <input type="number" min="0" step="0.0001" className={fieldClass} disabled={ro} value={l.precio_unitario} onChange={(e) => setLine(l.id, { precio_unitario: Number(e.target.value) })} />
              </Field>
              <Field label="Descuento $" className="col-span-5 sm:col-span-2">
                <input type="number" min="0" step="0.01" className={fieldClass} disabled={ro} value={l.descuento} onChange={(e) => setLine(l.id, { descuento: Number(e.target.value) })} />
              </Field>
              <Field label="IVA" className="col-span-5 sm:col-span-2">
                <select className={fieldClass} disabled={ro} value={l.iva_codigo} onChange={(e) => setLine(l.id, { iva_codigo: e.target.value })}>
                  {IVA_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="col-span-5 flex flex-col justify-end sm:col-span-3">
                <span className="text-xs text-muted-foreground">Subtotal</span>
                <span className="h-9 content-center text-right font-semibold tabular-nums">{money(lineBase(l))}</span>
              </div>
              {!ro && (
                <div className="col-span-2 flex items-end justify-end sm:col-span-1">
                  <Button variant="ghost" size="sm" aria-label="Quitar ítem" onClick={() => removeLine(l)}>
                    <Trash2 className="size-4 text-red-600" aria-hidden />
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="ml-auto w-full max-w-xs space-y-1 text-sm">
          {t.groups.map((g) => (
            <Row key={`b${g.code}`} k={`Subtotal ${IVA_CODES.find((c) => c.code === g.code)?.label.replace("IVA ", "") ?? ""}`} v={money(g.base)} />
          ))}
          {t.descuento > 0 && <Row k="Descuento total" v={money(t.descuento)} />}
          {t.groups
            .filter((g) => g.rate > 0)
            .map((g) => (
              <Row key={`i${g.code}`} k={`IVA ${g.rate}%`} v={money(g.valor)} />
            ))}
          <div className="flex justify-between border-t pt-1 text-base font-bold">
            <span>Total</span>
            <span className="tabular-nums text-primary">{money(t.total)}</span>
          </div>
        </div>
      </section>

      {/* Acciones */}
      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-2 border-t bg-background/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
        <a href={`/api/facturacion/${inv.id}/pdf`} target="_blank" rel="noopener" className={buttonVariants({ variant: "outline" })}>
          <FileDown className="size-4" aria-hidden /> RIDE
        </a>
        {(inv.xml_autorizado || inv.xml_firmado) && (
          <a href={`/api/facturacion/${inv.id}/xml`} className={buttonVariants({ variant: "outline" })}>
            <FileCode2 className="size-4" aria-hidden /> XML
          </a>
        )}
        <div className="flex-1" />
        {editable && dirty && (
          <Button variant="outline" disabled={!!busy} onClick={() => save()}>
            {busy === "save" ? "Guardando…" : "Guardar"}
          </Button>
        )}
        {editable && st === "borrador" && !inv.secuencial && (
          <Button variant="ghost" disabled={!!busy} onClick={remove}>
            <Trash2 className="size-4" aria-hidden /> Eliminar
          </Button>
        )}
        {st === "recibida" && (
          <Button variant="outline" disabled={!!busy} onClick={check}>
            <RefreshCw className={cn("size-4", busy === "check" && "animate-spin")} aria-hidden /> Consultar SRI
          </Button>
        )}
        {editable && canEmit && (
          <Button disabled={!!busy} onClick={emit}>
            <Stamp className="size-4" aria-hidden />
            {busy === "emit" ? "Emitiendo en el SRI…" : st === "borrador" ? "Emitir factura" : "Volver a emitir"}
          </Button>
        )}
        {editable && !canEmit && (
          <span className="text-xs text-muted-foreground">Un administrador o el propietario emite la factura.</span>
        )}
        {st === "autorizada" && canSendMessages && (
          <Button variant="outline" disabled={!!busy} onClick={() => setSendOpen(true)}>
            <Send className="size-4" aria-hidden /> {inv.sent_at ? "Reenviar al cliente" : "Enviar al cliente"}
          </Button>
        )}
        {st === "autorizada" && canEmit && (
          <Button variant="ghost" disabled={!!busy} onClick={markVoid}>
            <Ban className="size-4" aria-hidden /> Marcar anulada
          </Button>
        )}
      </div>

      <CarteraPicker
        open={pickCartera}
        onOpenChange={setPickCartera}
        onPick={(c: CarteraClient) => {
          setInv((q) =>
            q
              ? {
                  ...q,
                  ops_account_id: c.id ?? q.ops_account_id ?? null,
                  contact_id: q.contact_id ?? c.contact_id,
                  ...(c.ruc ? { comprador_id: c.ruc.replace(/\s/g, ""), comprador_tipo_id: tipoIdFor(c.ruc) } : {}),
                  comprador_razon_social: c.name || q.comprador_razon_social,
                  comprador_email: c.email ?? q.comprador_email,
                  comprador_telefono: c.phone ?? q.comprador_telefono,
                  comprador_direccion: c.address ?? q.comprador_direccion,
                }
              : q,
          );
          setDirty(true);
        }}
      />
      <ContactPicker
        open={pickContact}
        onOpenChange={setPickContact}
        onPick={(c) => {
          setInv((q) =>
            q
              ? {
                  ...q,
                  contact_id: c.id,
                  comprador_razon_social: q.comprador_razon_social || c.company || c.name || "",
                  comprador_email: q.comprador_email || c.email,
                  comprador_telefono: q.comprador_telefono || c.phone,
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
          setLines((ls) => [
            ...ls,
            { ...newLine(ls.at(-1)?.iva_codigo ?? "4"), codigo: p.code, descripcion: p.name, precio_unitario: Number(p.price) },
          ]);
          setDirty(true);
        }}
      />
      <SendDialog open={sendOpen} onOpenChange={setSendOpen} invoice={inv} onSent={load} />
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between">
      <span className="text-muted-foreground">{k}</span>
      <span className="tabular-nums">{v}</span>
    </div>
  );
}

function SendDialog({
  open,
  onOpenChange,
  invoice,
  onSent,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  invoice: Invoice;
  onSent: () => void;
}) {
  const [to, setTo] = useState(invoice.comprador_email ?? "");
  const [cc, setCc] = useState("");
  const [message, setMessage] = useState("");
  const [whatsapp, setWhatsapp] = useState(true);
  const [sending, setSending] = useState(false);

  const send = async () => {
    const ccList = cc.split(/[,;\s]+/).map((x) => x.trim()).filter(Boolean);
    if (!EMAIL_RE.test(to.trim())) return toast.error("Escribe un correo válido.");
    setSending(true);
    const { ok, json } = await post(`/api/facturacion/${invoice.id}/enviar`, { to: to.trim(), cc: ccList, message, whatsapp });
    setSending(false);
    if (!ok) return toast.error((json.error as string) || "No se pudo enviar.");
    toast.success(`Factura enviada a ${json.sent_to as string}`);
    onOpenChange(false);
    onSent();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar factura al cliente</DialogTitle>
          <DialogDescription>Se envían el RIDE en PDF y el XML autorizado por el SRI.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1">
            <Label htmlFor="fe-to">Para</Label>
            <input id="fe-to" type="email" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="fe-cc">Copia (opcional)</Label>
            <input id="fe-cc" className={fieldClass} placeholder="correo1@…, correo2@…" value={cc} onChange={(e) => setCc(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="fe-msg">Mensaje (opcional)</Label>
            <Textarea id="fe-msg" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          {invoice.contact_id && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} /> Avisar también por WhatsApp
            </label>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button disabled={sending} onClick={send}>
            <Send className="size-4" aria-hidden /> {sending ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
