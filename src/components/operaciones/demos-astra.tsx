"use client";

import { useCallback, useEffect, useState } from "react";
import { CalendarPlus, Mail, RefreshCw, Video, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/hooks/use-auth";
import { humanDate, humanTime } from "@/lib/demos/slots";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass } from "./shared";

interface Demo {
  id: string;
  contact_id: string | null;
  starts_at: string;
  status: string;
  client_name: string | null;
  institution: string | null;
  email: string | null;
  meet_url: string | null;
  calendar_status: string;
  email_status: string;
  email_error: string | null;
  source: string;
}

interface Slot {
  codigo: string;
  dia: string;
  hora: string;
}

const EMAIL_LABEL: Record<string, string> = {
  pendiente: "Correo pendiente",
  enviando: "Enviando correo",
  enviado: "Correo enviado",
  error: "Correo con error",
  sin_correo: "Sin correo",
};

const STATUS_LABEL: Record<string, string> = {
  confirmada: "Confirmada",
  cancelada: "Cancelada",
  realizada: "Realizada",
  no_asistio: "No asistió",
};

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { cache: "no-store", ...init, headers: { "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
  return body as T;
}

/** Demos de ASTRA PACS agendadas por el agente IA o a mano (Agenda). */
export function DemosAstra() {
  const { canSendMessages: canEdit } = useAuth();
  const [demos, setDemos] = useState<Demo[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const r = await api<{ demos: Demo[] }>("/api/demos");
      setDemos(r.demos);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const cancel = async (d: Demo) => {
    if (!window.confirm(`¿Cancelar la demo de ${d.institution ?? d.client_name ?? "este cliente"}? Se borra el evento de Google Calendar. Avisa al cliente por WhatsApp.`)) return;
    setBusy(d.id);
    try {
      const r = await api<{ aviso: string | null }>(`/api/demos/${d.id}/cancelar`, { method: "POST" });
      if (r.aviso) toast.warning(r.aviso);
      else toast.success("Demo cancelada.");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const resend = async (d: Demo) => {
    setBusy(d.id);
    try {
      await api(`/api/demos/${d.id}/reenviar`, { method: "POST" });
      toast.success(`Correo enviado a ${d.email}.`);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const now = Date.now();
  const upcoming = demos.filter((d) => d.status === "confirmada" && new Date(d.starts_at).getTime() >= now - 3_600_000);
  const rest = demos.filter((d) => !upcoming.includes(d)).reverse();

  return (
    <section className="mb-6 rounded-lg border bg-card p-4">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Video className="h-4 w-4 text-primary" />
        <h2 className="text-sm font-semibold">Demos ASTRA PACS</h2>
        <span className="text-xs text-muted-foreground">
          El agente IA las agenda por WhatsApp; cada una crea su Google Meet y envía el correo de marca ASTRA.
        </span>
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="ghost" onClick={() => void load()} disabled={loading} aria-label="Actualizar">
            <RefreshCw className={cn("h-4 w-4", loading && "animate-spin")} />
          </Button>
          {canEdit && (
            <Button size="sm" onClick={() => setOpen(true)}>
              <CalendarPlus className="mr-1 h-4 w-4" /> Agendar demo
            </Button>
          )}
        </div>
      </div>
      {error && <ErrorNote text={error} />}
      {!error && upcoming.length === 0 && !loading && <p className="text-sm text-muted-foreground">No hay demos próximas.</p>}
      <ul className="divide-y">
        {[...upcoming, ...rest.slice(0, 5)].map((d) => {
          const start = new Date(d.starts_at);
          const active = d.status === "confirmada";
          return (
            <li key={d.id} className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm", !active && "opacity-60")}>
              <span className="w-44 font-medium capitalize">
                {humanDate(start)} · {humanTime(start)}
              </span>
              <span className="min-w-0 flex-1 truncate">
                <strong>{d.institution || "—"}</strong> · {d.client_name || "—"} · {d.email || "sin correo"}
              </span>
              <span className="rounded bg-muted px-2 py-0.5 text-xs">{STATUS_LABEL[d.status] ?? d.status}</span>
              {active && (
                <span
                  className={cn("rounded px-2 py-0.5 text-xs", d.email_status === "enviado" ? "bg-emerald-500/10 text-emerald-700" : "bg-amber-500/10 text-amber-700")}
                  title={d.email_error ?? undefined}
                >
                  {EMAIL_LABEL[d.email_status] ?? d.email_status}
                </span>
              )}
              <span className="text-xs text-muted-foreground">{d.source === "ia" ? "Agente IA" : "Manual"}</span>
              {active && d.meet_url && (
                <a href={d.meet_url} target="_blank" rel="noreferrer" className="text-xs text-primary underline">
                  Meet
                </a>
              )}
              {active && canEdit && (
                <span className="flex gap-1">
                  {d.email && (
                    <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => void resend(d)} title="Reenviar correo">
                      <Mail className="h-4 w-4" />
                    </Button>
                  )}
                  <Button size="sm" variant="ghost" disabled={busy === d.id} onClick={() => void cancel(d)} title="Cancelar demo">
                    <X className="h-4 w-4" />
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      <AstraEmailConfig />
      <BookDialog open={open} onOpenChange={setOpen} onSaved={() => void load()} />
    </section>
  );
}

function BookDialog({ open, onOpenChange, onSaved }: { open: boolean; onOpenChange: (v: boolean) => void; onSaved: () => void }) {
  const [slots, setSlots] = useState<Slot[]>([]);
  const [slot, setSlot] = useState("");
  const [nombre, setNombre] = useState("");
  const [institucion, setInstitucion] = useState("");
  const [correo, setCorreo] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) return;
    setError("");
    setSlot("");
    setLoading(true);
    api<{ horarios: Slot[] }>("/api/demos/disponibilidad")
      .then((r) => setSlots(r.horarios))
      .catch((e) => setError((e as Error).message))
      .finally(() => setLoading(false));
  }, [open]);

  const save = async () => {
    setSaving(true);
    setError("");
    try {
      const r = await api<{ email_enviado: boolean }>("/api/demos", {
        method: "POST",
        body: JSON.stringify({ inicio: slot, nombre, institucion, correo }),
      });
      toast.success(r.email_enviado ? "Demo agendada y correo enviado." : "Demo agendada. El correo no salió: reenvíalo desde la lista.");
      setNombre("");
      setInstitucion("");
      setCorreo("");
      onOpenChange(false);
      onSaved();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Agendar demo de ASTRA PACS</DialogTitle>
          <DialogDescription>
            30 minutos por Google Meet con Osmar y Deborah. El cliente recibe el correo de marca ASTRA con el enlace.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <Label>Horario libre (hora de Ecuador)</Label>
            <select className={fieldClass} value={slot} onChange={(e) => setSlot(e.target.value)} disabled={loading}>
              <option value="">{loading ? "Revisando Google Calendar…" : "Elige un horario"}</option>
              {slots.map((s) => (
                <option key={s.codigo} value={s.codigo}>
                  {s.dia} · {s.hora}
                </option>
              ))}
            </select>
          </div>
          <div>
            <Label>Nombre del cliente</Label>
            <Input value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </div>
          <div>
            <Label>Institución</Label>
            <Input value={institucion} onChange={(e) => setInstitucion(e.target.value)} />
          </div>
          <div>
            <Label>Correo</Label>
            <Input type="email" value={correo} onChange={(e) => setCorreo(e.target.value)} />
          </div>
          {error && <ErrorNote text={error} />}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
          <Button onClick={() => void save()} disabled={saving || !slot || !nombre.trim() || !institucion.trim() || !correo.trim()}>
            {saving ? "Agendando…" : "Agendar y enviar correo"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface EmailConfig {
  enabled: boolean;
  enabled_at: string | null;
  whatsapp_url: string | null;
  portal_url: string | null;
}

/** Encendido de los correos ASTRA por etapa (admin y propietario). */
function AstraEmailConfig() {
  const { canEditSettings } = useAuth();
  const [cfg, setCfg] = useState<EmailConfig | null>(null);
  const [wa, setWa] = useState("");
  const [portal, setPortal] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api<EmailConfig>("/api/astra/correos/config")
      .then((c) => {
        setCfg(c);
        setWa(c.whatsapp_url ?? "");
        setPortal(c.portal_url ?? "");
      })
      .catch(() => setCfg(null));
  }, []);

  if (!cfg) return null;

  const save = async (patch: Partial<EmailConfig>) => {
    setSaving(true);
    try {
      const c = await api<EmailConfig>("/api/astra/correos/config", { method: "PUT", body: JSON.stringify(patch) });
      setCfg(c);
      toast.success("Guardado.");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <details className="mt-4 rounded-md border p-3 text-sm">
      <summary className="cursor-pointer font-medium">
        Correos ASTRA por etapa · {cfg.enabled ? "automáticos encendidos" : "automáticos apagados"}
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Encendidos, salen solos: primer contacto (interesados con etiqueta Demo ASTRA y correo), recordatorio 24 h antes de la demo,
        seguimiento 2 h después de la demo e implementación al ganar el negocio. La propuesta sale con el PDF al enviar una cotización
        de un negocio ASTRA. La bienvenida se envía a mano desde el negocio. Nunca se envían a registros anteriores al encendido.
      </p>
      {canEditSettings ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <Label>Enlace de WhatsApp para los botones</Label>
            <Input value={wa} placeholder="https://wa.me/593…" onChange={(e) => setWa(e.target.value)} />
          </div>
          <div>
            <Label>Portal de ASTRA (correo de bienvenida)</Label>
            <Input value={portal} placeholder="https://…" onChange={(e) => setPortal(e.target.value)} />
          </div>
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void save({ whatsapp_url: wa, portal_url: portal })}>
              Guardar enlaces
            </Button>
            <Button size="sm" disabled={saving} onClick={() => void save({ enabled: !cfg.enabled })}>
              {cfg.enabled ? "Apagar envíos automáticos" : "Encender envíos automáticos"}
            </Button>
          </div>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Solo un administrador puede cambiar esta configuración.</p>
      )}
    </details>
  );
}
