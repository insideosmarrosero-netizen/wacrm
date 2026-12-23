"use client";

import { useEffect, useState } from "react";
import { FileCog } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import { loadContractSettings } from "@/lib/contratos/client";
import { DEFAULT_CONTRACT_SETTINGS, PLACEHOLDERS, type ContractSettings } from "@/lib/contratos/model";
import { fieldClass } from "@/components/operaciones/shared";

/** Owner-only: the standard clause templates, who signs for EBIA, and what needs approval. */
export function TemplatesButton() {
  const { accountId } = useAuth();
  const [open, setOpen] = useState(false);
  const [s, setS] = useState<ContractSettings>(DEFAULT_CONTRACT_SETTINGS);
  const [tab, setTab] = useState<"mantenimiento" | "venta">("mantenimiento");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open || !accountId) return;
    loadContractSettings(accountId).then(setS);
  }, [open, accountId]);

  const save = async () => {
    if (!accountId) return;
    setSaving(true);
    const { error } = await createClient()
      .from("ops_contract_settings")
      .upsert({
        account_id: accountId,
        maintenance_template: s.maintenance_template?.trim() || null,
        sale_template: s.sale_template?.trim() || null,
        issuer_signer: s.issuer_signer?.trim() || null,
        issuer_signer_title: s.issuer_signer_title?.trim() || null,
        sale_approval_threshold: Math.max(0, Number(s.sale_approval_threshold) || 0),
        maintenance_needs_approval: s.maintenance_needs_approval,
        updated_at: new Date().toISOString(),
      });
    setSaving(false);
    if (error) return toast.error("No se pudieron guardar las plantillas.");
    toast.success("Plantillas guardadas. Los contratos nuevos las usarán.");
    setOpen(false);
  };

  const key = tab === "venta" ? "sale_template" : "maintenance_template";
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <FileCog className="size-4" aria-hidden /> Plantillas
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-3xl">
          <DialogHeader>
            <DialogTitle>Plantillas de contrato</DialogTitle>
            <DialogDescription>
              Cada contrato nuevo copia la plantilla de su tipo; los cambios aquí no tocan contratos ya creados.
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1.5">
            {(["mantenimiento", "venta"] as const).map((k) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`rounded-full border px-3 py-1 text-xs ${tab === k ? "border-primary bg-primary text-primary-foreground" : "hover:bg-muted"}`}
              >
                {k === "venta" ? "Venta de equipos" : "Mantenimiento"}
              </button>
            ))}
          </div>
          <Textarea
            rows={18}
            className="font-mono text-xs"
            aria-label="Texto de la plantilla"
            value={s[key] ?? ""}
            onChange={(e) => setS({ ...s, [key]: e.target.value })}
          />
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Cómo se escribe la plantilla</summary>
            <p className="mt-2">
              «## » inicia una cláusula, «### » un subtítulo, «- » una viñeta y «| a | b |» una fila de tabla. Estos campos se llenan solos:
            </p>
            <ul className="mt-1 grid gap-x-4 sm:grid-cols-2">
              {PLACEHOLDERS.map((p) => (
                <li key={p.key}>
                  <code>{`{{${p.key}}}`}</code> {p.label}
                </li>
              ))}
            </ul>
          </details>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Firma por EBIA</span>
              <input className={fieldClass} value={s.issuer_signer ?? ""} onChange={(e) => setS({ ...s, issuer_signer: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Cargo</span>
              <input className={fieldClass} value={s.issuer_signer_title ?? ""} onChange={(e) => setS({ ...s, issuer_signer_title: e.target.value })} />
            </label>
            <label className="space-y-1 text-sm">
              <span className="text-xs text-muted-foreground">Ventas que pasan por tu aprobación, desde (USD sin IVA; 0 = todas)</span>
              <input
                type="number"
                min="0"
                step="100"
                className={fieldClass}
                value={s.sale_approval_threshold}
                onChange={(e) => setS({ ...s, sale_approval_threshold: Number(e.target.value) })}
              />
            </label>
            <label className="flex items-center gap-2 self-end text-sm">
              <input
                type="checkbox"
                checked={s.maintenance_needs_approval}
                onChange={(e) => setS({ ...s, maintenance_needs_approval: e.target.checked })}
              />
              Los contratos de mantenimiento también pasan por tu aprobación
            </label>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)}>Cancelar</Button>
            <Button disabled={saving} onClick={save}>Guardar</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
