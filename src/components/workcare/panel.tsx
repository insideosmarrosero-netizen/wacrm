"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ErrorNote, fieldClass, fmtDate } from "@/components/operaciones/shared";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCan } from "@/hooks/use-can";
import type { Mode } from "@/lib/workcare/modelo";
import type { Panel, PanelLead } from "@/lib/workcare/panel";

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "apagado", label: "Apagado", hint: "No sale ningún mensaje. Las bajas se guardan igual." },
  { id: "prueba", label: "Prueba", hint: "Solo te escribe a ti. Un día dura un minuto." },
  { id: "activo", label: "Activo", hint: "Escribe a las empresas que lleguen desde ese momento." },
];
const STEPS: Record<string, string> = {
  primer_contacto: "Bienvenida",
  permiso: "Pregunta de autorización",
  si: "Autorización recibida",
  no: "Autorización negada",
  baja: "Confirmación de baja",
  precio: "Respuesta sobre precios",
  inicio: "Respuesta sobre la fecha",
  reunion: "Pidió reunión",
  ahora_no: "Respondió «Ahora no»",
  invitacion: "Invitación al diagnóstico",
  resultado: "Resultado del diagnóstico",
  seguimiento: "Propuesta de reunión",
  llamada: "Aviso para llamar",
};
const STATUS = { enviando: "Enviando", enviado: "Enviado", error: "No salió", omitido: "No se envió" } as const;
const SOURCE = { sitio: "En el sitio web", whatsapp: "Por WhatsApp", enlace: "Con el enlace del correo", equipo: "Lo anotó el equipo" } as const;
const TEMPLATE: Record<string, string> = { APPROVED: "Aprobada", PENDING: "En revisión de Meta", REJECTED: "Rechazada", DRAFT: "Borrador" };

const box = "rounded-xl border border-border bg-card p-4 sm:p-5";
const cell = "px-3 py-2.5 align-top";

function Ready({ ok, text, hint }: { ok: boolean; text: string; hint?: string }) {
  return (
    <li className="flex gap-3 text-sm">
      <Badge variant={ok ? "secondary" : "outline"} className="w-14 shrink-0 justify-center">
        {ok ? "Listo" : "Falta"}
      </Badge>
      <span>
        {text}
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </li>
  );
}

export function WorkcarePanel() {
  const isAdmin = useCan("edit-settings");
  const canWork = useCan("send-messages");
  const [data, setData] = useState<Panel | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState<{ mode: Mode; testEmail: string; testPhone: string } | null>(null);
  const [onlyWaiting, setOnlyWaiting] = useState(false);
  const [asking, setAsking] = useState<{ lead: PanelLead; granted: boolean } | null>(null);
  const [detail, setDetail] = useState("");

  const load = useCallback(async () => {
    const r = await fetch("/api/workcare", { cache: "no-store" }).catch(() => null);
    const body = await r?.json().catch(() => null);
    if (!r?.ok) return setError(body?.error ?? "No se pudo cargar. Revisa tu conexión.");
    setError("");
    setData(body as Panel);
    setForm((f) => f ?? { mode: body.mode, testEmail: body.testEmail, testPhone: body.testPhone });
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the page's data once
    void load();
  }, [load]);

  const act = async (key: string, body: object, done: string) => {
    setBusy(key);
    const r = await fetch("/api/workcare", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
    const answer = await r?.json().catch(() => null);
    setBusy("");
    if (!r?.ok) {
      toast.error(answer?.error ?? "No se pudo guardar. Revisa tu conexión.");
      return false;
    }
    toast.success(done);
    await load();
    return true;
  };

  if (error) return <ErrorNote text={error} />;
  if (!data || !form) return <p className="py-10 text-center text-sm text-muted-foreground">Cargando…</p>;

  const approved = data.templates.filter((t) => t.status === "APPROVED").length;
  const leads = onlyWaiting ? data.leads.filter((l) => l.waiting) : data.leads;
  const waiting = data.leads.filter((l) => l.waiting).length;

  return (
    <div className="space-y-6">
      <div className="grid gap-4 lg:grid-cols-2">
        <section className={box} aria-labelledby="wc-state">
          <h2 id="wc-state" className="font-semibold">
            Mensajes automáticos: {MODES.find((m) => m.id === data.mode)!.label.toLowerCase()}
          </h2>
          <fieldset disabled={!isAdmin} className="mt-4 space-y-2">
            <legend className="sr-only">Estado</legend>
            {MODES.map((m) => (
              <label key={m.id} className="flex cursor-pointer gap-3 rounded-lg border border-border p-3 text-sm has-checked:border-primary has-checked:bg-primary/5">
                <input type="radio" name="wc-mode" className="mt-0.5 accent-primary" checked={form.mode === m.id} onChange={() => setForm({ ...form, mode: m.id })} />
                <span>
                  <span className="font-medium">{m.label}</span>
                  <span className="block text-muted-foreground">{m.hint}</span>
                </span>
              </label>
            ))}
            <div className="grid gap-3 pt-2 sm:grid-cols-2">
              <label className="space-y-1 text-sm">
                <span>Tu correo de prueba</span>
                <input type="email" className={fieldClass} value={form.testEmail} onChange={(e) => setForm({ ...form, testEmail: e.target.value })} />
              </label>
              <label className="space-y-1 text-sm">
                <span>Tu WhatsApp de prueba</span>
                <input type="tel" placeholder="+593…" className={fieldClass} value={form.testPhone} onChange={(e) => setForm({ ...form, testPhone: e.target.value })} />
              </label>
            </div>
          </fieldset>
          {isAdmin ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={!!busy} onClick={() => act("settings", { action: "settings", ...form }, "Guardado")}>
                {busy === "settings" ? "Guardando…" : "Guardar"}
              </Button>
              <Button variant="outline" disabled={!!busy || !data.testEmail || !data.ready.smtp} onClick={() => act("test", { action: "test" }, `Enviamos los cuatro correos a ${data.testEmail}`)}>
                {busy === "test" ? "Enviando…" : "Enviarme los cuatro correos"}
              </Button>
            </div>
          ) : (
            <p className="mt-4 text-xs text-muted-foreground">Solo un administrador puede cambiarlo.</p>
          )}
        </section>

        <section className={box} aria-labelledby="wc-ready">
          <h2 id="wc-ready" className="font-semibold">Qué hace falta para activarlo</h2>
          <ul className="mt-4 space-y-3">
            <Ready ok={data.ready.smtp} text="Correo de salida" hint={data.ready.smtp ? undefined : "Se configura en el servidor."} />
            <Ready ok={data.ready.clock} text="Reloj que mueve los envíos" hint={data.ready.lastTick ? `Pasó por última vez: ${fmtDate(data.ready.lastTick, true)}` : "Todavía no ha pasado."} />
            <Ready ok={approved === data.templates.length} text={`Plantillas de WhatsApp aprobadas: ${approved} de ${data.templates.length}`} hint="Sin ellas, el recorrido va solo por correo." />
          </ul>
          <ul className="mt-4 space-y-1 border-t border-border pt-3 text-sm">
            {data.templates.map((t) => (
              <li key={t.name} className="flex flex-wrap justify-between gap-x-3">
                <span className="break-all">{t.name}</span>
                <span className="text-muted-foreground">{t.status ? (TEMPLATE[t.status] ?? t.status) : "Sin crear"}</span>
              </li>
            ))}
          </ul>
          {isAdmin && data.templates.some((t) => !t.status) && (
            <Button variant="outline" className="mt-3" disabled={!!busy} onClick={() => act("drafts", { action: "drafts" }, "Borradores creados. Envíalos a Meta desde Configuración, Plantillas.")}>
              Crear los borradores
            </Button>
          )}
          <p className="mt-3 text-xs text-muted-foreground">Al activarlo se comprueba también que la página del diagnóstico esté publicada.</p>
        </section>
      </div>

      <Tabs defaultValue="empresas">
        <TabsList>
          <TabsTrigger value="empresas">Empresas</TabsTrigger>
          <TabsTrigger value="mensajes">Mensajes</TabsTrigger>
          <TabsTrigger value="permisos">Autorizaciones y bajas</TabsTrigger>
        </TabsList>

        <TabsContent value="empresas" className="space-y-3">
          <label className="flex w-fit cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="accent-primary" checked={onlyWaiting} onChange={(e) => setOnlyWaiting(e.target.checked)} />
            Solo las que terminaron el diagnóstico y no han respondido ({waiting})
          </label>
          {leads.length === 0 ? (
            <p className={`${box} text-sm text-muted-foreground`}>
              {data.leads.length ? "Ninguna empresa está esperando respuesta." : "Todavía no hay empresas. Entran solas cuando escriben por Workcare o terminan el diagnóstico, con los mensajes en prueba o activos."}
            </p>
          ) : (
            <ul className="space-y-2">
              {leads.map((l) => (
                <li key={l.contactId} className={`${box} flex flex-wrap items-start justify-between gap-3 text-sm`}>
                  <div className="min-w-0 space-y-1">
                    <p className="font-medium">
                      {l.company || "Sin nombre"}
                      {l.optOut === "todo" && <Badge variant="destructive" className="ml-2">Baja: no escribir ni llamar</Badge>}
                    </p>
                    <p className="break-words text-muted-foreground">{[l.name !== l.company && l.name, l.phone, l.email].filter(Boolean).join(" · ")}</p>
                    <p className="text-muted-foreground">
                      {l.source === "sitio" ? "Hizo el diagnóstico" : "Escribió por WhatsApp"} el {fmtDate(l.startedAt)}
                      {l.level ? `. Nivel: ${l.level}` : ". Sin diagnóstico"}.
                    </p>
                    <p className="text-muted-foreground">
                      {l.stopped ? `Recorrido detenido: ${l.stopped}` : l.waiting ? "Terminó el diagnóstico y no ha respondido" : "En el recorrido"}.
                      {l.optOut !== "todo" && (l.informacion ? " Aceptó recibir información." : " No enviarle publicidad.")}
                    </p>
                  </div>
                  {canWork && (
                    <div className="flex flex-wrap gap-2">
                      {!l.stopped && (
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act(`stop-${l.contactId}`, { action: "stop", contactId: l.contactId }, "Listo, no recibirá más mensajes automáticos")}>
                          Ya respondió
                        </Button>
                      )}
                      {l.optOut === "todo" ? (
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setDetail(""); setAsking({ lead: l, granted: true }); }}>
                          Volvió a autorizar
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" disabled={!!busy} onClick={() => { setDetail(""); setAsking({ lead: l, granted: false }); }}>
                          Pidió la baja
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </TabsContent>

        <TabsContent value="mensajes">
          {data.messages.length === 0 ? (
            <p className={`${box} text-sm text-muted-foreground`}>Todavía no ha salido ningún mensaje.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr>{["Fecha", "Empresa", "Mensaje", "Por", "Estado"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {data.messages.map((m) => (
                    <tr key={m.id} className="border-t border-border">
                      <td className={`${cell} whitespace-nowrap`}>{fmtDate(m.at, true)}</td>
                      <td className={cell}>{m.company}</td>
                      <td className={cell}>{STEPS[m.step] ?? m.step}</td>
                      <td className={cell}>{m.channel === "correo" ? "Correo" : m.channel === "whatsapp" ? "WhatsApp" : "Aviso al equipo"}</td>
                      <td className={cell}>
                        <span className={m.status === "error" ? "text-red-700 dark:text-red-400" : ""}>{STATUS[m.status]}</span>
                        {m.detail && <span className="block text-xs text-muted-foreground">{m.detail}</span>}
                        {canWork && (m.status === "error" || m.status === "omitido") && (
                          <Button size="sm" variant="link" className="h-auto p-0" disabled={!!busy} onClick={() => act(`retry-${m.id}`, { action: "retry", id: m.id }, "Se intentará otra vez si todavía corresponde")}>
                            Reintentar
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>

        <TabsContent value="permisos">
          {data.permissions.length === 0 ? (
            <p className={`${box} text-sm text-muted-foreground`}>Todavía no hay autorizaciones ni bajas guardadas.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-muted/50 text-left text-muted-foreground">
                  <tr>{["Fecha", "Quién", "Qué", "Cómo", "Detalle"].map((h) => <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>)}</tr>
                </thead>
                <tbody>
                  {data.permissions.map((p) => (
                    <tr key={p.id} className="border-t border-border">
                      <td className={`${cell} whitespace-nowrap`}>{fmtDate(p.at, true)}</td>
                      <td className={cell}>{p.who}</td>
                      <td className={cell}>
                        {p.granted ? "Autorizó" : "Pidió no recibir"}: {p.kind === "informe" ? "su resultado y la reunión" : "información comercial"}
                      </td>
                      <td className={cell}>{SOURCE[p.source]}</td>
                      <td className={`${cell} text-muted-foreground`}>{p.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </TabsContent>
      </Tabs>

      <p className="text-sm text-muted-foreground">
        Las respuestas a los correos llegan al buzón, no aquí. Cuando alguien conteste por correo, marca «Ya respondió». La ficha de cada empresa está en{" "}
        <Link href="/prospectos" className="underline">Posibles clientes</Link>.
      </p>

      <Dialog open={!!asking} onOpenChange={(o) => !o && setAsking(null)}>
        <DialogContent>
          {asking && (
            <form
              className="space-y-4"
              onSubmit={async (e) => {
                e.preventDefault();
                const ok = await act("permission", { action: "permission", contactId: asking.lead.contactId, granted: asking.granted, detail }, asking.granted ? "Autorización guardada" : "Baja guardada");
                if (ok) setAsking(null);
              }}
            >
              <DialogHeader>
                <DialogTitle>{asking.granted ? "Guardar la autorización" : "Guardar la baja"}</DialogTitle>
                <DialogDescription>
                  {asking.granted
                    ? `${asking.lead.company} volverá a recibir mensajes. Escribe cuándo y cómo lo autorizó.`
                    : `${asking.lead.company} no recibirá más mensajes automáticos ni difusiones. Tampoco hay que llamarla.`}
                </DialogDescription>
              </DialogHeader>
              <label className="block space-y-1 text-sm">
                <span>{asking.granted ? "Cómo autorizó" : "Cómo lo pidió (opcional)"}</span>
                <input className={fieldClass} value={detail} maxLength={300} required={asking.granted} onChange={(e) => setDetail(e.target.value)} />
              </label>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setAsking(null)}>Cancelar</Button>
                <Button type="submit" variant={asking.granted ? "default" : "destructive"} disabled={!!busy}>
                  {asking.granted ? "Guardar autorización" : "Guardar baja"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
