"use client";

import { useEffect, useState } from "react";
import { ANSWERS, LEVELS, MEETINGS, type Diagnostic } from "@/lib/operaciones/diagnosticos";
import { createClient } from "@/lib/supabase/client";

const COLUMNS = "id, created_at, contact_name, contact_role, email, phone, meeting, workers, score, level, points, consent_at, marketing_at, utm_source, utm_medium, utm_campaign";
const day = (v: string) => new Date(v).toLocaleDateString("es-EC", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Guayaquil" });

/** The latest free check that a company did on the website, inside its sheet. */
export function CompanyDiagnostic({ prospectId }: { prospectId: string }) {
  const [d, setD] = useState<Diagnostic | null>(null);
  useEffect(() => {
    let live = true;
    createClient()
      .from("company_diagnostics")
      .select(COLUMNS)
      .eq("prospect_id", prospectId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      // An error means migration 085 has not run here: nothing to show.
      .then(({ data }) => {
        if (live) setD(data as unknown as Diagnostic | null);
      });
    return () => {
      live = false;
    };
  }, [prospectId]);
  if (!d) return null;
  const campaign = [d.utm_campaign, d.utm_source, d.utm_medium].filter(Boolean).join(" · ");
  const pending = d.points.filter((p) => p.answer !== "si");
  return (
    <section aria-label="Diagnóstico del sitio web" className="space-y-3 rounded-lg border border-border bg-muted/30 p-4 text-sm">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">
          Diagnóstico: {LEVELS[d.level]}, {d.score} %
        </h3>
        <span className="text-xs text-muted-foreground">{day(d.created_at)}</span>
      </div>
      <p>
        {d.contact_name} ({d.contact_role}), {d.phone}, {d.email}. Reunión: {MEETINGS[d.meeting].toLowerCase()}. Declaró {d.workers} trabajadores.
      </p>
      <p>Llegó por: {campaign || "sin campaña identificada"}.</p>
      {pending.length > 0 && (
        <ul className="space-y-1">
          {pending.map((p) => (
            <li key={p.name} className="flex justify-between gap-3">
              <span>{p.name}</span>
              <span className="shrink-0 text-muted-foreground">{ANSWERS[p.answer]}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        {d.marketing_at ? "Aceptó recibir información de los servicios por correo y WhatsApp." : "Solo aceptó el informe y coordinar la reunión: no enviarle publicidad."} Es lo que la empresa declaró, sin verificar.
      </p>
    </section>
  );
}
