"use client";

import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useAuth } from "@/hooks/use-auth";
import { loadCartera, type CarteraClient } from "@/lib/cotizaciones/cartera";
import { fieldClass } from "@/components/operaciones/shared";

/** Search the cartera (and past buyers) and pick one; its data fills the form. */
export function CarteraPicker({
  open,
  onOpenChange,
  onPick,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  onPick: (c: CarteraClient) => void;
}) {
  const { accountId } = useAuth();
  const [data, setData] = useState<{ cartera: CarteraClient[]; previous: CarteraClient[] } | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    if (!open || !accountId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset on open
    setQ("");
    loadCartera(accountId).then(setData);
  }, [open, accountId]);

  const match = useMemo(() => {
    const term = q.trim().toLowerCase();
    const ok = (c: CarteraClient) =>
      !term || `${c.name} ${c.ruc ?? ""} ${c.email ?? ""} ${c.attention ?? ""}`.toLowerCase().includes(term);
    return {
      cartera: (data?.cartera ?? []).filter(ok),
      previous: (data?.previous ?? []).filter(ok).slice(0, 40),
    };
  }, [data, q]);

  const pick = (c: CarteraClient) => {
    onPick(c);
    onOpenChange(false);
  };
  const row = (c: CarteraClient, i: number) => (
    <li key={c.id ?? `p${i}`}>
      <button className="w-full px-3 py-2 text-left hover:bg-muted" onClick={() => pick(c)}>
        <div className="text-sm font-medium">{c.name}</div>
        <div className="text-xs text-muted-foreground">
          {[c.ruc && `RUC ${c.ruc}`, c.email, c.phone].filter(Boolean).join(" · ") || "Sin datos de facturación aún"}
        </div>
      </button>
    </li>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Elegir cliente de cartera</DialogTitle>
          <DialogDescription>Sus datos se copian aquí; puedes ajustarlos después.</DialogDescription>
        </DialogHeader>
        <input autoFocus className={fieldClass} placeholder="Nombre, RUC o correo" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="max-h-96 overflow-y-auto rounded-lg border">
          {data === null && <p className="p-4 text-center text-sm text-muted-foreground">Cargando…</p>}
          {data && (
            <>
              <p className="bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">Cartera</p>
              <ul className="divide-y">
                {match.cartera.map(row)}
                {match.cartera.length === 0 && <li className="p-3 text-center text-sm text-muted-foreground">Sin resultados</li>}
              </ul>
              {match.previous.length > 0 && (
                <>
                  <p className="bg-muted/50 px-3 py-1 text-xs font-medium text-muted-foreground">Clientes de cotizaciones y facturas anteriores</p>
                  <ul className="divide-y">{match.previous.map(row)}</ul>
                </>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
