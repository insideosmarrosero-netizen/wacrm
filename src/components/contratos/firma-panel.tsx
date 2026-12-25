"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Copy, FileDown, FileSignature, Mail, MessageCircle, XCircle } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { loadContractSettings } from "@/lib/contratos/client";
import { METHOD_LABEL, SIGNATURE_COLUMNS, ecuadorTime, type ContractSignature, type SignatureMethod } from "@/lib/contratos/firma-model";
import { contractProblems, type Contract } from "@/lib/contratos/model";
import { fieldClass } from "@/components/operaciones/shared";
import { SignaturePad } from "./signature-pad";

/** Signing of an approved contract: EBIA's signature, the client's link and the final copy. */
export function FirmaPanel({ contract: c, canWrite, onChange }: { contract: Contract; canWrite: boolean; onChange: () => void }) {
  const { isOwner } = useAuth();
  const [sig, setSig] = useState<ContractSignature | null>(null);
  const [failed, setFailed] = useState(false);
  const [signOpen, setSignOpen] = useState(false);
  const [mailOpen, setMailOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [now] = useState(() => Date.now());

  const load = useCallback(async () => {
    const { data, error } = await createClient()
      .from("ops_contract_signatures")
      .select(SIGNATURE_COLUMNS)
      .eq("contract_id", c.id)
      .neq("status", "anulada")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setFailed(!!error);
    setSig((data as ContractSignature | null) ?? null);
  }, [c.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load
    load();
  }, [load, c.status]);

  const signable = c.status === "aprobado" || c.status === "enviado";
  if (!signable && !sig) return null;

  const refresh = () => {
    load();
    onChange();
  };

  const send = async (body: Record<string, unknown>) => {
    setBusy(true);
    const res = await fetch(`/api/contratos/${c.id}/firma/enviar`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }).catch(() => null);
    const json = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; code?: string; share_url?: string; url?: string; sent_to?: string };
    setBusy(false);
    return { ok: !!res?.ok, ...json };
  };

  const copy = async () => {
    const r = await send({ channel: "enlace" });
    if (!r.ok || !r.url) return toast.error(r.error || "No se pudo obtener el enlace.");
    try {
      await navigator.clipboard.writeText(r.url);
      toast.success("Enlace copiado");
    } catch {
      window.prompt("Copia el enlace:", r.url);
    }
  };

  const whatsapp = async () => {
    if (!window.confirm("¿Enviar el enlace de firma al WhatsApp del cliente?")) return;
    const r = await send({ channel: "whatsapp" });
    if (r.ok) {
      toast.success("Enlace enviado por WhatsApp");
      return refresh();
    }
    if (r.code === "manual" && r.share_url) {
      const share = r.share_url;
      toast.message(r.error, { duration: 20_000, action: { label: "Abrir WhatsApp", onClick: () => window.open(share, "_blank", "noopener") } });
      return;
    }
    toast.error(r.error || "No se pudo enviar.");
  };

  const cancel = async () => {
    if (!window.confirm("¿Anular el enlace? El cliente ya no podrá firmar con él.")) return;
    setBusy(true);
    const res = await fetch(`/api/contratos/${c.id}/firma`, { method: "DELETE" }).catch(() => null);
    setBusy(false);
    if (!res?.ok) return toast.error("No se pudo anular el enlace.");
    toast.success("Enlace anulado");
    refresh();
  };

  const startSigning = () => {
    const missing = contractProblems(c);
    if (missing.length) return toast.error(`Falta completar: ${missing.join(", ")}.`);
    setSignOpen(true);
  };

  const expired = sig?.status === "pendiente" && new Date(sig.expires_at).getTime() < now;
  const step = (done: boolean, text: string) => (
    <li className={done ? "" : "text-muted-foreground"}>
      <span aria-hidden>{done ? "✓" : "○"}</span> {text}
    </li>
  );

  return (
    <section className="space-y-3 rounded-xl border border-primary/40 bg-primary/5 p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <FileSignature className="size-4" aria-hidden /> Firma del contrato
      </h3>
      {failed && <p className="text-sm text-red-600">No se pudo cargar el estado de la firma.</p>}
      {sig ? (
        <ul className="space-y-1 text-sm">
          {step(true, `Firmado por EBIA: ${sig.issuer_name}, ${ecuadorTime(sig.issuer_signed_at)} (${METHOD_LABEL[sig.issuer_method]})`)}
          {(sig.sent_at || sig.status === "pendiente") && step(!!sig.sent_at, sig.sent_at ? `Enviado a ${sig.sent_to}, ${ecuadorTime(sig.sent_at)}` : "Enviar el enlace al cliente")}
          {(sig.viewed_at || sig.status === "pendiente") && step(!!sig.viewed_at, sig.viewed_at ? `Visto por el cliente, ${ecuadorTime(sig.viewed_at)}` : "El cliente aún no lo abre")}
          {step(
            sig.status === "completada",
            sig.status === "completada" && sig.client_signed_at && sig.client_method
              ? `Firmado por el cliente: ${sig.client_name}${sig.client_id_number ? ` (${sig.client_id_number})` : ""}, ${ecuadorTime(sig.client_signed_at)} (${METHOD_LABEL[sig.client_method]}${sig.client_cert_issuer ? `, emitida por ${sig.client_cert_issuer}` : ""})`
              : "Falta la firma del cliente",
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          {isOwner
            ? "Firma por EBIA y luego envía al cliente un enlace para que lea el contrato y firme."
            : "Falta la firma de EBIA. Cuando el propietario firme, podrás enviar el enlace al cliente."}
        </p>
      )}
      {expired && <p className="text-sm text-amber-600">El enlace caducó. Firma de nuevo por EBIA para crear otro.</p>}
      <div className="flex flex-wrap gap-2">
        {sig && (
          <a href={`/api/contratos/${c.id}/firma/pdf`} target="_blank" rel="noopener" className={buttonVariants({ variant: "outline" })}>
            <FileDown className="size-4" aria-hidden /> {sig.status === "completada" ? "PDF firmado por ambos" : "PDF firmado por EBIA"}
          </a>
        )}
        {signable && sig?.status === "pendiente" && !expired && canWrite && (
          <>
            <Button disabled={busy} onClick={() => setMailOpen(true)}>
              <Mail className="size-4" aria-hidden /> Enviar por correo
            </Button>
            <Button variant="outline" disabled={busy} onClick={whatsapp}>
              <MessageCircle className="size-4" aria-hidden /> WhatsApp
            </Button>
            <Button variant="outline" disabled={busy} onClick={copy}>
              <Copy className="size-4" aria-hidden /> Copiar enlace
            </Button>
          </>
        )}
        {signable && isOwner && (!sig || expired) && (
          <Button disabled={busy} onClick={startSigning}>
            <FileSignature className="size-4" aria-hidden /> Firmar por EBIA
          </Button>
        )}
        {signable && isOwner && sig?.status === "pendiente" && !expired && (
          <Button variant="ghost" disabled={busy} onClick={cancel}>
            <XCircle className="size-4" aria-hidden /> Anular enlace
          </Button>
        )}
      </div>
      {signOpen && (
        <SignDialog
          contract={c}
          onClose={() => setSignOpen(false)}
          onDone={() => {
            setSignOpen(false);
            refresh();
          }}
        />
      )}
      {mailOpen && (
        <MailDialog
          contract={c}
          busy={busy}
          onClose={() => setMailOpen(false)}
          onSend={async (to, message) => {
            const r = await send({ channel: "correo", to, message });
            if (!r.ok) return void toast.error(r.error || "No se pudo enviar.");
            toast.success(`Contrato enviado a ${r.sent_to}`);
            setMailOpen(false);
            refresh();
          }}
        />
      )}
    </section>
  );
}

function SignDialog({ contract: c, onClose, onDone }: { contract: Contract; onClose: () => void; onDone: () => void }) {
  const { accountId } = useAuth();
  const [cert, setCert] = useState<{ subject: string; until: string | null } | null | undefined>(undefined);
  const [method, setMethod] = useState<SignatureMethod>("certificado");
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!accountId) return;
    loadContractSettings(accountId).then((s) => {
      setName(s.issuer_signer ?? "");
      setTitle(s.issuer_signer_title ?? "");
    });
    createClient()
      .from("fe_settings")
      .select("cert_subject, cert_valid_to, cert_uploaded_at")
      .eq("account_id", accountId)
      .maybeSingle()
      .then(({ data }) => {
        const d = data as { cert_subject: string | null; cert_valid_to: string | null; cert_uploaded_at: string | null } | null;
        const has = !!d?.cert_uploaded_at;
        setCert(has ? { subject: d.cert_subject ?? "", until: d.cert_valid_to } : null);
        if (!has) setMethod("dibujo");
      });
  }, [accountId]);

  const sign = async () => {
    if (!name.trim()) return toast.error("Escribe quién firma por EBIA.");
    if (method === "dibujo" && !image) return toast.error("Dibuja la firma.");
    setBusy(true);
    const res = await fetch(`/api/contratos/${c.id}/firma`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ method, name, title, image: method === "dibujo" ? image : undefined }),
    }).catch(() => null);
    const json = ((await res?.json().catch(() => null)) ?? {}) as { error?: string };
    setBusy(false);
    if (!res?.ok) return toast.error(json.error || "No se pudo firmar el contrato.");
    toast.success("Contrato firmado por EBIA. Ya puedes enviarlo al cliente.");
    onDone();
  };

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Firmar {c.number} por EBIA</DialogTitle>
          <DialogDescription>Todavía no se envía nada al cliente: eso lo haces después, desde el contrato.</DialogDescription>
        </DialogHeader>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2 rounded-lg border p-3">
            <input type="radio" name="metodo" className="mt-1" disabled={!cert} checked={method === "certificado"} onChange={() => setMethod("certificado")} />
            <span>
              <strong>Firma electrónica (.p12)</strong>
              <span className="block text-xs text-muted-foreground">
                {cert === undefined && "Buscando la firma guardada…"}
                {cert && `${cert.subject}${cert.until ? `, vence el ${ecuadorTime(cert.until).slice(0, 10)}` : ""}. Tiene el mismo valor legal que la firma manuscrita.`}
                {cert === null && (
                  <>
                    Aún no está cargada. Súbela en{" "}
                    <Link href="/facturacion/configuracion" className="underline">
                      Facturación &gt; Configuración
                    </Link>
                    .
                  </>
                )}
              </span>
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-lg border p-3">
            <input type="radio" name="metodo" className="mt-1" checked={method === "dibujo"} onChange={() => setMethod("dibujo")} />
            <span>
              <strong>Dibujar la firma</strong>
              <span className="block text-xs text-muted-foreground">Tiene menos respaldo que el certificado si hay un reclamo.</span>
            </span>
          </label>
        </div>
        {method === "dibujo" && <SignaturePad onChange={setImage} />}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Firma por EBIA</span>
            <input className={fieldClass} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className="text-xs text-muted-foreground">Cargo</span>
            <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={busy || cert === undefined} onClick={sign}>
            {busy ? "Firmando…" : "Firmar contrato"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MailDialog({
  contract: c,
  busy,
  onClose,
  onSend,
}: {
  contract: Contract;
  busy: boolean;
  onClose: () => void;
  onSend: (to: string, message: string) => void;
}) {
  const [to, setTo] = useState(c.client_email ?? "");
  const [message, setMessage] = useState("");
  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Enviar {c.number} al cliente</DialogTitle>
          <DialogDescription>Recibe el contrato firmado por EBIA en PDF y un enlace para leerlo y firmarlo.</DialogDescription>
        </DialogHeader>
        <label className="space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">Correo del cliente</span>
          <input type="email" className={fieldClass} value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-xs text-muted-foreground">Mensaje (opcional)</span>
          <Textarea rows={4} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancelar
          </Button>
          <Button disabled={busy || !to.trim()} onClick={() => onSend(to.trim(), message)}>
            {busy ? "Enviando…" : "Enviar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
