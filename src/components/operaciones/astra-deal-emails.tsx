"use client";

import { useCallback, useEffect, useState } from "react";
import { Mail } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";

interface LogRow {
  kind: string;
  status: string;
  sent_at: string | null;
  created_at: string;
}

const KINDS: { kind: string; label: string; manual: boolean }[] = [
  { kind: "primer_contacto", label: "Primer contacto", manual: true },
  { kind: "demo_confirmada", label: "Demo confirmada", manual: false },
  { kind: "demo_recordatorio", label: "Recordatorio de demo", manual: false },
  { kind: "post_demo", label: "Después de la demo", manual: true },
  { kind: "propuesta", label: "Propuesta (al enviar la cotización)", manual: false },
  { kind: "implementacion", label: "Implementación", manual: true },
  { kind: "bienvenida", label: "Bienvenida a ASTRA", manual: true },
];

const fmt = (iso: string) => new Date(iso).toLocaleString("es-EC", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Correos ASTRA por etapa dentro del negocio (solo pipeline ASTRA PACS). */
export function AstraDealEmails({ dealId }: { dealId: string }) {
  const { canSendMessages } = useAuth();
  const [data, setData] = useState<{ astra: boolean; enabled?: boolean; email?: string | null; log?: LogRow[] } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(`/api/astra/correos?deal_id=${encodeURIComponent(dealId)}`, { cache: "no-store" }).catch(() => null);
    if (!res?.ok) return setData(null);
    setData(await res.json());
  }, [dealId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!data?.astra) return null;

  const send = async (kind: string, label: string) => {
    if (!window.confirm(`¿Enviar el correo "${label}" a ${data.email}?`)) return;
    setBusy(kind);
    try {
      const res = await fetch("/api/astra/correos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ deal_id: dealId, kind }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
      toast.success("Correo enviado.");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted/50 p-3">
      <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
        <Mail className="h-3.5 w-3.5" /> Correos ASTRA {data.enabled ? "· automáticos encendidos" : "· automáticos apagados"}
      </p>
      {!data.email && <p className="text-xs text-amber-600">El contacto no tiene correo: agrégalo para enviar.</p>}
      <ul className="space-y-1 text-sm">
        {KINDS.map((k) => {
          const last = data.log?.find((l) => l.kind === k.kind);
          return (
            <li key={k.kind} className="flex items-center gap-2">
              <span className="flex-1">{k.label}</span>
              <span className="text-xs text-muted-foreground">
                {last ? (last.status === "enviado" ? `Enviado ${fmt(last.sent_at ?? last.created_at)}` : last.status === "error" ? "Error" : "Enviando") : "—"}
              </span>
              {k.manual && canSendMessages && data.email && (
                <Button type="button" size="sm" variant="ghost" disabled={busy === k.kind} onClick={() => void send(k.kind, k.label)}>
                  {last?.status === "enviado" ? "Reenviar" : "Enviar"}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
