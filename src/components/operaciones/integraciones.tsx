"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarDays, ExternalLink, FileText, Mail, Megaphone, RefreshCw, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { CALENDARS, decodeEntities, htmlToText, safeUrl, type SourceKey } from "@/lib/operaciones/integraciones";
import { META_ADS } from "@/lib/operaciones/meta-ads-config";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate } from "./shared";

type Outputs = Record<string, unknown> | null;
type State = { loading: boolean; error: string | null; outputs: Outputs; at: string | null };

const IDLE: State = { loading: false, error: null, outputs: null, at: null };

const OPS_API = "/api/operaciones/integraciones";
const META_API = META_ADS.provider === "graph" ? "/api/meta-ads/datos" : OPS_API;

/** Fetches one source from the CRM server (a Make scenario, or Meta itself). */
function useSource(fuente: SourceKey, params: Record<string, string> = {}, api = OPS_API) {
  const [state, setState] = useState<State>(IDLE);
  const key = JSON.stringify(params);
  const load = useCallback(async () => {
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const qs = new URLSearchParams({ fuente, ...JSON.parse(key) });
      const res = await fetch(`${api}?${qs}`, { cache: "no-store" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
      setState({ loading: false, error: null, outputs: body.outputs ?? null, at: body.consultado ?? null });
    } catch (e) {
      setState({ loading: false, error: e instanceof Error ? e.message : String(e), outputs: null, at: null });
    }
  }, [fuente, key, api]);
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}

function arr(o: Outputs, k: string): Record<string, unknown>[] {
  const v = o?.[k];
  return Array.isArray(v) ? (v as Record<string, unknown>[]) : [];
}
const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));

function Card({
  icon: Icon,
  title,
  state,
  onReload,
  actions,
  children,
  full,
}: {
  icon: typeof Mail;
  title: string;
  state: State;
  onReload: () => void;
  actions?: React.ReactNode;
  children: React.ReactNode;
  /** Full-page module: no inner scroll cap. */
  full?: boolean;
}) {
  return (
    <section className="flex min-h-64 flex-col rounded-xl border border-border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <Icon className="h-4 w-4 text-primary" />
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <div className="ml-auto flex items-center gap-2">
          {actions}
          <Button variant="ghost" size="sm" onClick={onReload} disabled={state.loading} aria-label={`Actualizar ${title}`}>
            <RefreshCw className={cn("h-4 w-4", state.loading && "animate-spin")} />
          </Button>
        </div>
      </header>
      <div className="flex-1 overflow-y-auto px-4 py-3" style={full ? undefined : { maxHeight: 420 }}>
        {state.error ? (
          <ErrorNote text={state.error} />
        ) : state.loading && !state.outputs ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Consultando…</p>
        ) : (
          children
        )}
      </div>
      {state.at && <p className="border-t border-border px-4 py-2 text-[11px] text-muted-foreground">Consultado {fmtDate(state.at, true)}</p>}
    </section>
  );
}

export function AgendaPanel({ full = false }: { full?: boolean }) {
  const [cal, setCal] = useState<string>(CALENDARS[0].id);
  const [dias, setDias] = useState("14");
  const s = useSource("agenda", { calendario: cal, dias });
  const [now] = useState(() => Date.now());
  const eventos = arr(s.outputs, "eventos")
    .filter((e) => Date.parse(str(e.fin)) >= now - 3_600_000)
    .sort((a, b) => Date.parse(str(a.inicio)) - Date.parse(str(b.inicio)));
  return (
    <Card
      icon={CalendarDays}
      title="Agenda"
      state={s}
      onReload={s.reload}
      full={full}
      actions={
        <>
          <select aria-label="Calendario" className={cn(fieldClass, "h-8 w-auto text-xs")} value={cal} onChange={(e) => setCal(e.target.value)}>
            {CALENDARS.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
          <select aria-label="Período" className={cn(fieldClass, "h-8 w-auto text-xs")} value={dias} onChange={(e) => setDias(e.target.value)}>
            <option value="7">7 días</option>
            <option value="14">14 días</option>
            <option value="30">30 días</option>
          </select>
        </>
      }
    >
      {eventos.length ? (
        <ul className="space-y-3">
          {eventos.map((e) => {
            const link = safeUrl(e.url);
            const meet = safeUrl(e.meet);
            return (
              <li key={str(e.id)} className="text-sm">
                <p className="font-medium text-foreground">{decodeEntities(str(e.titulo)) || "Sin título"}</p>
                <p className="text-xs text-muted-foreground">
                  {fmtDate(str(e.inicio), true)}
                  {e.ubicacion ? ` · ${str(e.ubicacion)}` : ""}
                </p>
                {e.descripcion ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{htmlToText(str(e.descripcion))}</p> : null}
                <span className="mt-1 flex gap-3 text-xs">
                  {meet && (
                    <a href={meet} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                      <Video className="h-3 w-3" /> Meet
                    </a>
                  )}
                  {link && (
                    <a href={link} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                      <ExternalLink className="h-3 w-3" /> Calendar
                    </a>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">No hay eventos en este período.</p>
      )}
    </Card>
  );
}

export function CorreoPanel({ full = false }: { full?: boolean }) {
  const [box, setBox] = useState<"correo_recibidos" | "correo_enviados">("correo_recibidos");
  const s = useSource(box);
  const msgs = arr(s.outputs, "mensajes");
  return (
    <Card
      icon={Mail}
      title={`Correo${s.outputs?.cuenta ? ` · ${str(s.outputs.cuenta)}` : ""}`}
      state={s}
      onReload={s.reload}
      full={full}
      actions={
        <select aria-label="Bandeja" className={cn(fieldClass, "h-8 w-auto text-xs")} value={box} onChange={(e) => setBox(e.target.value as typeof box)}>
          <option value="correo_recibidos">Recibidos</option>
          <option value="correo_enviados">Enviados</option>
        </select>
      }
    >
      {msgs.length ? (
        <ul className="divide-y divide-border">
          {msgs.map((m) => (
            <li key={str(m.uid)} className="py-2 text-sm">
              <p className="truncate font-medium text-foreground">{decodeEntities(str(m.asunto)) || "(sin asunto)"}</p>
              <p className="truncate text-xs text-muted-foreground">
                {box === "correo_recibidos" ? decodeEntities(str(m.nombre_remitente) || str(m.remitente)) : `Para: ${str(m.destinatario)}`} · {fmtDate(str(m.fecha), true)}
                {Number(m.adjuntos) > 0 ? ` · ${str(m.adjuntos)} adjunto(s)` : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">Sin mensajes.</p>
      )}
    </Card>
  );
}

const CAMPAIGN_STATUS: Record<string, string> = { ACTIVE: "Activa", PAUSED: "Pausada", ARCHIVED: "Archivada", DELETED: "Eliminada" };

export type MetaCampaign = { id: string; name: string; effective_status: string };

export function MetaPanel({
  full = false,
  campaignAction,
  onCampaigns,
}: {
  full?: boolean;
  /** Extra control per campaign row (pause/activate on the Meta Ads page). */
  campaignAction?: (campaign: MetaCampaign, reload: () => void) => React.ReactNode;
  /** Receives the campaign list each time it loads. */
  onCampaigns?: (campaigns: MetaCampaign[]) => void;
}) {
  const c = useSource("meta_campanas", {}, META_API);
  const k = useSource("meta_kpis", {}, META_API);
  const camps = arr(c.outputs, "campanas");
  const campsKey = JSON.stringify(camps.map((x) => [x.id, x.name, x.effective_status]));
  useEffect(() => {
    if (!onCampaigns) return;
    onCampaigns(
      (JSON.parse(campsKey) as [unknown, unknown, unknown][]).map(([id, name, st]) => ({
        id: str(id),
        name: str(name),
        effective_status: str(st),
      })),
    );
  }, [campsKey, onCampaigns]);
  const kpis = arr(k.outputs, "indicadores");
  const first = kpis[0] ?? {};
  const num = (v: unknown) => (v == null || v === "" ? "—" : Number(v).toLocaleString("es-EC", { maximumFractionDigits: 2 }));
  const state = { ...c, error: c.error, loading: c.loading || k.loading };
  return (
    <Card
      icon={Megaphone}
      title={`Meta Ads${c.outputs?.cuenta ? ` · ${str(c.outputs.cuenta)}` : ""}`}
      state={state}
      full={full}
      onReload={() => {
        c.reload();
        k.reload();
      }}
    >
      <div className="mb-3 grid grid-cols-3 gap-2">
        {[
          ["Inversión", first.spend],
          ["Impresiones", first.impressions],
          ["Clics", first.clicks],
        ].map(([l, v]) => (
          <div key={str(l)} className="rounded-lg border border-border p-2">
            <p className="text-[11px] text-muted-foreground">{str(l)} · 30 días</p>
            <p className="text-lg font-semibold tabular-nums text-foreground">{num(v)}</p>
          </div>
        ))}
      </div>
      {k.outputs && k.outputs.datos_disponibles === false && (
        <p className="mb-3 text-xs text-muted-foreground">Sin actividad publicitaria en los últimos 30 días.</p>
      )}
      {k.error && k.error !== c.error && <p className="mb-3 text-xs text-red-600">{k.error}</p>}
      {camps.length ? (
        <ul className="divide-y divide-border">
          {camps.map((x) => (
            <li key={str(x.id)} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span className="min-w-0 truncate text-foreground">{str(x.name)}</span>
              <span className="flex shrink-0 items-center gap-2">
                <span
                  className={cn(
                    "rounded-full border px-2 py-0.5 text-[11px]",
                    str(x.effective_status) === "ACTIVE" ? "border-emerald-500/40 text-emerald-700 dark:text-emerald-400" : "border-border text-muted-foreground",
                  )}
                >
                  {CAMPAIGN_STATUS[str(x.effective_status)] ?? str(x.effective_status)}
                </span>
                {campaignAction?.(
                  { id: str(x.id), name: str(x.name), effective_status: str(x.effective_status) },
                  () => {
                    c.reload();
                    k.reload();
                  },
                )}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-6 text-center text-sm text-muted-foreground">Sin campañas.</p>
      )}
    </Card>
  );
}

export function DrivePanel({ full = false }: { full?: boolean }) {
  const s = useSource("drive");
  const [q, setQ] = useState("");
  const files = arr(s.outputs, "archivos").filter((f) => !q || str(f.name).toLowerCase().includes(q.toLowerCase()));
  return (
    <Card
      icon={FileText}
      title="Documentos de Drive"
      state={s}
      onReload={s.reload}
      full={full}
      actions={
        <input
          type="search"
          aria-label="Filtrar documentos"
          placeholder="Filtrar"
          className={cn(fieldClass, "h-8 w-32 text-xs")}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      }
    >
      {files.length ? (
        <ul className="divide-y divide-border">
          {files.map((f) => {
            const link = safeUrl(f.webViewLink);
            const label = (
              <>
                <span className="block truncate">{str(f.name)}</span>
                <span className="block text-xs text-muted-foreground">Modificado {fmtDate(str(f.modifiedTime))}</span>
              </>
            );
            return (
              <li key={str(f.id)} className="py-2 text-sm">
                {link ? (
                  <a href={link} target="_blank" rel="noopener noreferrer" className="block text-foreground hover:text-primary">
                    {label}
                  </a>
                ) : (
                  label
                )}
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="py-8 text-center text-sm text-muted-foreground">Sin documentos.</p>
      )}
    </Card>
  );
}
