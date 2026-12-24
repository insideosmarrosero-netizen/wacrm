"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, FileDown, FileText } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { fieldClass } from "@/components/operaciones/shared";
import { CONSENT, type SignatureMethod } from "@/lib/contratos/firma-model";
import { cn } from "@/lib/utils";
import { SignaturePad } from "./signature-pad";

export function FirmarContrato({
  token,
  number,
  client,
  title,
  issuer,
  rep,
  repTitle,
  email,
  signed,
}: {
  token: string;
  number: string;
  client: string;
  title: string | null;
  issuer: string;
  rep: string;
  repTitle: string;
  email: string;
  signed: { name: string; when: string } | null;
}) {
  const router = useRouter();
  const [method, setMethod] = useState<SignatureMethod>("certificado");
  const [image, setImage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mailed, setMailed] = useState<string | null>(null);
  const api = `/api/firmar/${token}`;

  useEffect(() => {
    fetch(api, { method: "PATCH" }).catch(() => {});
  }, [api]);

  if (signed) {
    return (
      <div className="space-y-4">
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <CheckCircle2 className="size-6 text-emerald-600" aria-hidden /> Contrato firmado
        </h1>
        <p className="text-sm">
          El contrato {number} entre {client} y EBIA quedó firmado por ambas partes. Firmó {signed.name}, {signed.when}.
        </p>
        {mailed && <p className="text-sm">Enviamos la copia a {mailed}.</p>}
        <a href={`${api}/pdf?descargar=1`} className={cn(buttonVariants({ size: "lg" }), "h-11 px-4")}>
          <FileDown aria-hidden /> Descargar contrato firmado
        </a>
      </div>
    );
  }

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    fd.set("method", method);
    if (method === "dibujo") {
      if (!image) return setError("Dibuja tu firma en el recuadro.");
      fd.set("image", image);
    }
    setBusy(true);
    const res = await fetch(api, { method: "POST", body: fd }).catch(() => null);
    const json = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; mailed?: boolean };
    setBusy(false);
    if (!res?.ok) return setError(json.error || "No se pudo registrar tu firma. Revisa tu conexión e inténtalo de nuevo.");
    if (json.mailed) setMailed(String(fd.get("email")));
    router.refresh();
  };

  const input = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block space-y-1 text-sm">
      <span className="text-muted-foreground">{label}</span>
      <input name={name} className={cn(fieldClass, "h-11 text-base")} {...props} />
    </label>
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl font-bold">Contrato {number}</h1>
        {title && <p className="text-sm">{title}</p>}
        <p className="text-sm text-muted-foreground">
          Para {client}. Ya firmó por EBIA: {issuer}.
        </p>
      </div>

      <section className="space-y-2">
        <h2 className="font-semibold">1. Lee el contrato</h2>
        <a href={`${api}/pdf`} target="_blank" rel="noopener" className={cn(buttonVariants({ variant: "outline", size: "lg" }), "h-11 px-4")}>
          <FileText aria-hidden /> Abrir el contrato en PDF
        </a>
      </section>

      <form onSubmit={submit} className="space-y-4">
        <h2 className="font-semibold">2. Firma</h2>
        <div className="space-y-2 text-sm">
          <label className="flex items-start gap-2 rounded-lg border p-3">
            <input type="radio" name="metodo" className="mt-1" checked={method === "certificado"} onChange={() => setMethod("certificado")} />
            <span>
              <strong>Con mi firma electrónica</strong> (recomendado)
              <span className="block text-muted-foreground">Tiene el mismo valor legal que tu firma manuscrita. La usas en tu computador o celular con FirmaEC.</span>
            </span>
          </label>
          <label className="flex items-start gap-2 rounded-lg border p-3">
            <input type="radio" name="metodo" className="mt-1" checked={method === "dibujo"} onChange={() => setMethod("dibujo")} />
            <span>
              <strong>Dibujarla en la pantalla</strong>
              <span className="block text-muted-foreground">Si no tienes firma electrónica. Se registran tu nombre, cédula, fecha y dirección IP.</span>
            </span>
          </label>
        </div>

        {method === "certificado" ? (
          <div className="space-y-3 text-sm">
            <p>
              <a href={`${api}/pdf?descargar=1`} className="font-medium text-primary underline">
                Descarga el contrato
              </a>
              , fírmalo con FirmaEC y sube aquí el archivo firmado. No nos envías tu certificado ni tu clave.
            </p>
            <input type="file" name="file" accept="application/pdf,.pdf" required aria-label="Contrato firmado en PDF" className="block w-full rounded-lg border p-3 text-sm" />
          </div>
        ) : (
          <div className="space-y-3">
            {input("name", "Nombre completo", { required: true, defaultValue: rep, autoComplete: "name", maxLength: 120 })}
            {input("id_number", "Cédula o pasaporte", { required: true, maxLength: 20 })}
            {input("title", "Cargo", { defaultValue: repTitle, maxLength: 120 })}
            <SignaturePad onChange={setImage} />
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="accept" value="si" required className="mt-1" />
              <span>{CONSENT}</span>
            </label>
          </div>
        )}
        {input("email", "Correo para recibir la copia final", { type: "email", defaultValue: email, autoComplete: "email" })}
        {error && (
          <p role="alert" className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" className="h-11 w-full text-base" disabled={busy}>
          {busy ? "Registrando tu firma…" : method === "certificado" ? "Enviar contrato firmado" : "Firmar contrato"}
        </Button>
      </form>
    </div>
  );
}
