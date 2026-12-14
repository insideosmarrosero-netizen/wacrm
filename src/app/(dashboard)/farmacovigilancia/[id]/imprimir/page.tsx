"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useParams } from "next/navigation";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import { fmtDate, fmtDateTime, useFvContext, type FvCase, type FvOfficialReport } from "@/lib/fv/client";
import {
  CAUSALITY,
  CHANNELS,
  EVENT_TYPES,
  EXPECTEDNESS,
  INITIAL_SEVERITY,
  OFFICIAL_CHANNELS,
  OUTCOMES,
  REPORT_DECISION,
  SERIOUSNESS,
  SEX,
  STATUS_LABEL,
  labelOf,
} from "@/lib/fv/constants";
import { FvBrandGate, Loading, NotAuthorized } from "@/components/fv/ui";

const PRINT_CSS = `
#fv-print-root { position: fixed; inset: 0; z-index: 100; overflow: auto; background: #fff; color: #111; }
@media print {
  body > *:not(#fv-print-root) { display: none !important; }
  #fv-print-root { position: static; overflow: visible; }
  .no-print { display: none !important; }
  @page { size: A4; margin: 14mm; }
}
`;

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <tr>
      <th className="w-[38%] border border-neutral-300 bg-neutral-50 px-2 py-1 text-left align-top font-medium">{label}</th>
      <td className="border border-neutral-300 px-2 py-1 align-top whitespace-pre-wrap">{children || "—"}</td>
    </tr>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-4 break-inside-avoid">
      <h2 className="mb-1 text-[11px] font-bold tracking-wide uppercase">{title}</h2>
      <table className="w-full border-collapse text-[11px]">
        <tbody>{children}</tbody>
      </table>
    </section>
  );
}

const yn = (v: boolean | null) => (v == null ? "—" : v ? "Sí" : "No");

function PrintView() {
  const { id } = useParams<{ id: string }>();
  const fv = useFvContext();
  const [c, setC] = useState<FvCase | null>(null);
  const [reports, setReports] = useState<FvOfficialReport[]>([]);
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!id || !fv.isMember) return;
    const supabase = createClient();
    Promise.all([
      supabase.from("fv_cases").select("*").eq("id", id).maybeSingle(),
      supabase.from("fv_official_reports").select("*").eq("case_id", id).order("sent_at"),
    ]).then(([cr, rr]) => {
      setC((cr.data ?? null) as FvCase | null);
      setReports((rr.data ?? []) as FvOfficialReport[]);
    });
  }, [id, fv.isMember]);

  if (fv.loading) return <Loading />;
  if (!fv.isMember) return <NotAuthorized isAdmin={fv.isAdmin} />;
  if (!c || !mounted) return <Loading />;

  return createPortal(
    <div id="fv-print-root">
      <style>{PRINT_CSS}</style>
      <div className="no-print sticky top-0 flex justify-end gap-2 border-b bg-white p-3">
        <Button size="sm" onClick={() => window.print()}><Printer /> Imprimir / PDF</Button>
        <Button size="sm" variant="outline" onClick={() => window.close()}><X /> Cerrar</Button>
      </div>
      <div className="mx-auto max-w-[210mm] p-6 font-sans">
        <header className="flex items-start justify-between border-b-2 border-neutral-800 pb-2">
          <div>
            <p className="text-[10px] font-semibold">Equipos Biomédicos del Austro S.A.S. – EBIA</p>
            <h1 className="text-sm font-bold">FFV-001 · Registro interno de recepción y gestión inicial de sospechas de eventos adversos</h1>
            <p className="text-[10px]">Procedimiento PFV-001 · Sistema de Gestión de Farmacovigilancia</p>
          </div>
          <div className="text-right text-[11px]">
            <p className="font-mono text-base font-bold">{c.code}</p>
            <p>Estado: {STATUS_LABEL[c.status]}</p>
          </div>
        </header>

        <Block title="1. Recepción">
          <Row label="Fecha y hora de recepción">{fmtDateTime(c.received_at)}</Row>
          <Row label="Fecha y hora de registro">{fmtDateTime(c.registered_at)} (plazo {fmtDateTime(c.register_due_at)})</Row>
          <Row label="Canal">{labelOf(CHANNELS, c.channel)}{c.channel_detail && ` · ${c.channel_detail}`}</Row>
          <Row label="Recibido por">{fv.nameOf(c.received_by)}</Row>
          <Row label="Asignado al Responsable FV">{fv.nameOf(c.assigned_to)} · {fmtDateTime(c.assigned_at)}</Row>
          <Row label="Confirmación al notificador">{c.receipt_confirmed_at ? fmtDateTime(c.receipt_confirmed_at) : "—"}</Row>
        </Block>

        <Block title="2. Notificador">
          <Row label="Nombre">{c.reporter_name}</Row>
          <Row label="Profesión / institución">{[c.reporter_profession, c.reporter_institution].filter(Boolean).join(" · ")}</Row>
          <Row label="Contacto">{c.reporter_contact}</Row>
          <Row label="Relación con el paciente">{c.reporter_relation}</Row>
        </Block>

        <Block title="3. Paciente">
          <Row label="Iniciales o código">{c.patient_initials}</Row>
          <Row label="Edad / sexo">{[c.patient_age, labelOf(SEX, c.patient_sex)].filter((x) => x && x !== "—").join(" · ")}</Row>
          <Row label="Estado del paciente">{c.patient_status}</Row>
        </Block>

        <Block title="4. Medicamento sospechoso">
          <Row label="Nombre comercial / principio activo">{[c.product_name, c.active_ingredient].filter(Boolean).join(" · ")}</Row>
          <Row label="Concentración / presentación">{[c.concentration, c.presentation].filter(Boolean).join(" · ")}</Row>
          <Row label="Lote / vencimiento">{[c.lot_number, c.expiry_date && fmtDate(c.expiry_date)].filter(Boolean).join(" · ")}</Row>
          <Row label="Registro sanitario">{c.sanitary_registration}</Row>
        </Block>

        <Block title="5. Evento">
          <Row label="Descripción">{c.event_description}</Row>
          <Row label="Fecha de inicio">{fmtDate(c.event_onset_date)}</Row>
          <Row label="Estado actual / evolución">{[c.event_current_status, c.event_evolution].filter(Boolean).join(" · ")}</Row>
        </Block>

        <Block title="6. Clasificación inicial y validación mínima">
          <Row label="Tipo de evento">{labelOf(EVENT_TYPES, c.event_type)}</Row>
          <Row label="Gravedad preliminar">{labelOf(INITIAL_SEVERITY, c.initial_severity)}</Row>
          <Row label="Actuación inmediata">{yn(c.needs_immediate_action)}</Row>
          <Row label="Paciente / notificador / producto / evento identificables">
            {`${yn(c.v_patient)} / ${yn(c.v_reporter)} / ${yn(c.v_product)} / ${yn(c.v_event)}`}
          </Row>
          <Row label="Información faltante">{c.missing_info}</Row>
          <Row label="Validado por">{c.validated_at ? `${fv.nameOf(c.validated_by)} · ${fmtDateTime(c.validated_at)}` : "—"}</Row>
        </Block>

        {c.evaluated_at && (
          <Block title={`7. Evaluación (versión ${c.evaluation_version})`}>
            <Row label="Gravedad / desenlace">{`${labelOf(SERIOUSNESS, c.seriousness)} · ${labelOf(OUTCOMES, c.outcome)}`}</Row>
            <Row label="Esperabilidad / causalidad">{`${labelOf(EXPECTEDNESS, c.expectedness)} · ${labelOf(CAUSALITY, c.causality)}${c.causality_method ? ` (${c.causality_method})` : ""}`}</Row>
            <Row label="MedDRA (PT / LLT / versión)">{[c.meddra_pt, c.meddra_llt, c.meddra_version].filter(Boolean).join(" / ")}</Row>
            <Row label="Codificación del medicamento">{c.drug_code ? `${c.drug_coding_system?.toUpperCase()} ${c.drug_code}` : "—"}</Row>
            <Row label="Evaluado por">{`${fv.nameOf(c.evaluated_by)} · ${fmtDateTime(c.evaluated_at)}`}</Row>
          </Block>
        )}

        {c.decided_at && (
          <Block title="8. Reportabilidad y notificación oficial">
            <Row label="Caso válido / decisión">{`${yn(c.is_valid)} · ${labelOf(REPORT_DECISION, c.report_decision)}`}</Row>
            <Row label="Justificación">{c.report_justification}</Row>
            <Row label="Fecha límite">{c.report_deadline ? `${fmtDateTime(c.report_deadline)} (${c.deadline_basis})` : "—"}</Row>
            <Row label="Decidido por">{`${fv.nameOf(c.decided_by)} · ${fmtDateTime(c.decided_at)}`}</Row>
            {reports.map((r) => (
              <Row key={r.id} label={`Envío ${r.report_type}`}>
                {`${labelOf(OFFICIAL_CHANNELS, r.channel)} · ${fmtDateTime(r.sent_at)} · código ${r.official_code || "—"} · ${fv.nameOf(r.notified_by)}`}
              </Row>
            ))}
          </Block>
        )}

        <section className="mt-10 grid grid-cols-2 gap-10 text-[11px] break-inside-avoid">
          <div className="border-t border-neutral-500 pt-1 text-center">Responsable de Farmacovigilancia<br />Firma</div>
          <div className="border-t border-neutral-500 pt-1 text-center">Fecha</div>
        </section>
        <p className="mt-6 text-[9px] text-neutral-500">
          Generado desde el Registro Maestro (RFV-001) del CRM de EBIA el {fmtDateTime(new Date().toISOString())}. Documento confidencial:
          contiene datos de paciente y notificador. Este registro interno no sustituye la Tarjeta Amarilla, ARCSA MED ni E-reporting Industry.
        </p>
      </div>
    </div>,
    document.body,
  );
}

export default function Page() {
  return (
    <FvBrandGate>
      <PrintView />
    </FvBrandGate>
  );
}
