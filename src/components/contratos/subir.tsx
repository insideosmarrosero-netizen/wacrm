"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { fieldClass } from "@/components/operaciones/shared";
import { MAX_PDF_BYTES } from "@/lib/contratos/firma-model";

/** Creates a contract from a finished PDF, to sign it and send it for signature. */
export function UploadContractButton() {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const file = fd.get("file");
    if (!(file instanceof File) || !file.size) return toast.error("Elige el contrato en PDF.");
    if (file.size > MAX_PDF_BYTES) return toast.error("El PDF pesa más de 15 MB.");
    setBusy(true);
    const res = await fetch("/api/contratos/subir", { method: "POST", body: fd }).catch(() => null);
    const json = ((await res?.json().catch(() => null)) ?? {}) as { error?: string; id?: string };
    setBusy(false);
    if (!res?.ok || !json.id) return toast.error(json.error || "No se pudo subir el contrato.");
    toast.success("Contrato creado");
    router.push(`/contratos/${json.id}`);
  };

  const field = (name: string, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block space-y-1 text-sm">
      <span className="text-xs text-muted-foreground">{label}</span>
      <input name={name} className={fieldClass} {...props} />
    </label>
  );

  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileUp className="size-4" aria-hidden /> Subir PDF
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Subir un contrato en PDF</DialogTitle>
            <DialogDescription>Súbelo sin firmar. Al firmarlo se agrega al final una página con las firmas de EBIA y del cliente.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-3">
            <input type="file" name="file" accept="application/pdf,.pdf" required aria-label="Contrato en PDF" className="text-sm" />
            {field("client_name", "Razón social del cliente *", { required: true, maxLength: 250 })}
            {field("client_email", "Correo del cliente", { type: "email" })}
            {field("title", "Asunto del contrato", { maxLength: 250 })}
            <label className="block space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Tipo</span>
              <select name="kind" className={fieldClass}>
                <option value="mantenimiento">Mantenimiento</option>
                <option value="venta">Venta de equipos</option>
              </select>
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancelar
              </Button>
              <Button type="submit" disabled={busy}>
                {busy ? "Subiendo…" : "Crear contrato"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
