"use client";

import { useCallback, useState } from "react";
import { Lock, Pencil, Plus } from "lucide-react";
import { fmtDate } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import type { Prayer, PrayerStatus } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Chips, Field, FormDialog, HousePage, Pill, State, orNull, save, useHouseRole, useLoad } from "./shared";

type Mode = "editar" | "responder";

function PrayerDialog({ prayer, mode, onClose, onSaved }: { prayer: Prayer | null; mode: Mode; onClose: () => void; onSaved: () => void }) {
  const { accountId, isLeader } = useHouseRole();
  const { user } = useAuth();
  const [request, setRequest] = useState(prayer?.request ?? "");
  const [by, setBy] = useState(prayer?.requested_by ?? "");
  const [confidential, setConfidential] = useState(prayer?.confidential ?? false);
  const [answer, setAnswer] = useState(prayer?.answer ?? "");
  const answering = mode === "responder";

  const submit = async () => {
    const table = createClient().from("oik_prayers");
    const row = { request: request.trim(), requested_by: orNull(by), confidential };
    const write = !prayer
      ? table.insert({ ...row, account_id: accountId })
      : table
          .update(answering ? { status: "respondida", answer: orNull(answer) } : row)
          .eq("id", prayer.id)
          .select("id");
    if (await save(write, answering ? "Respuesta guardada" : "Petición guardada")) {
      onSaved();
      onClose();
    }
  };
  const remove = async () => {
    if (!prayer || !window.confirm("¿Eliminar esta petición? No se puede deshacer.")) return;
    if (await save(createClient().from("oik_prayers").delete().eq("id", prayer.id).select("id"), "Petición eliminada")) {
      onSaved();
      onClose();
    }
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title={answering ? "Oración respondida" : prayer ? "Editar petición" : "Nueva petición de oración"}
      onSubmit={submit}
      canSubmit={!!request.trim()}
      onDelete={prayer && !answering && (isLeader || prayer.created_by === user?.id) ? remove : undefined}
    >
      {answering ? (
        <Field id="pr-answer" label="¿Cómo respondió Dios? (opcional)" wide>
          <Textarea id="pr-answer" rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} />
          <p className="text-xs text-muted-foreground">Pide permiso a la persona antes de contar este testimonio en público.</p>
        </Field>
      ) : (
        <>
          <Field id="pr-request" label="Petición" wide>
            <Textarea id="pr-request" rows={4} value={request} onChange={(e) => setRequest(e.target.value)} />
          </Field>
          <Field id="pr-by" label="Quién la pide (vacío si es anónima)" wide>
            <Input id="pr-by" value={by} onChange={(e) => setBy(e.target.value)} />
          </Field>
          <label className="flex items-start gap-2 text-sm sm:col-span-2">
            <input type="checkbox" className="mt-0.5" checked={confidential} onChange={(e) => setConfidential(e.target.checked)} />
            <span>
              Reservada
              <span className="block text-xs text-muted-foreground">Solo la ven los líderes y quien la registró.</span>
            </span>
          </label>
        </>
      )}
    </FormDialog>
  );
}

export function OracionPage() {
  const { canWrite } = useHouseRole();
  const [status, setStatus] = useState<PrayerStatus>("activa");
  const [open, setOpen] = useState<{ prayer: Prayer | null; mode: Mode } | null>(null);
  const query = useCallback(
    () => createClient().from("oik_prayers").select("*").eq("status", status).order("created_at", { ascending: false }).limit(300),
    [status],
  );
  const { data, error, reload } = useLoad<Prayer[]>(query);
  const list = data?.filter((p) => p.status === status);
  const move = async (p: Prayer, to: PrayerStatus, done: string) => {
    if (await save(createClient().from("oik_prayers").update({ status: to }).eq("id", p.id).select("id"), done)) reload();
  };

  return (
    <HousePage
      title="Peticiones de oración"
      subtitle="Peticiones para interceder y respuestas para agradecer."
      action={
        canWrite ? (
          <Button onClick={() => setOpen({ prayer: null, mode: "editar" })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Nueva petición
          </Button>
        ) : undefined
      }
    >
      <Chips
        label="Estado"
        value={status}
        onChange={setStatus}
        options={[
          { id: "activa", label: "Activas" },
          { id: "respondida", label: "Respondidas" },
          { id: "archivada", label: "Archivadas" },
        ]}
      />
      <State error={error} loading={!list} empty={list?.length === 0 && (status === "activa" ? "No hay peticiones activas." : "No hay peticiones en esta vista.")}>
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {list?.map((p) => (
            <li key={p.id} className="space-y-2 p-4">
              <p className="text-sm whitespace-pre-wrap">{p.request}</p>
              {p.answer && <p className="rounded-lg bg-primary-soft p-3 text-sm whitespace-pre-wrap">{p.answer}</p>}
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-xs text-muted-foreground">
                  {p.requested_by || "Anónima"} · {fmtDate(p.created_at)}
                </p>
                {p.confidential && (
                  <Pill tone="muted">
                    <Lock className="mr-1 h-3 w-3" />
                    Reservada
                  </Pill>
                )}
                {canWrite && (
                  <div className="ml-auto flex items-center gap-1">
                    {p.status === "activa" && (
                      <Button size="sm" variant="outline" onClick={() => setOpen({ prayer: p, mode: "responder" })}>
                        Respondida
                      </Button>
                    )}
                    {p.status === "archivada" ? (
                      <Button size="sm" variant="ghost" onClick={() => move(p, "activa", "Petición activa de nuevo")}>
                        Reactivar
                      </Button>
                    ) : (
                      <Button size="sm" variant="ghost" onClick={() => move(p, "archivada", "Petición archivada")}>
                        Archivar
                      </Button>
                    )}
                    <Button size="icon" variant="ghost" aria-label="Editar petición" onClick={() => setOpen({ prayer: p, mode: "editar" })}>
                      <Pencil className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      </State>
      {open && <PrayerDialog prayer={open.prayer} mode={open.mode} onClose={() => setOpen(null)} onSaved={reload} />}
    </HousePage>
  );
}
