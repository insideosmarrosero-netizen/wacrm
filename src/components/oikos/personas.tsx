"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { fieldClass, fmtDate } from "@/components/operaciones/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { STAGES, stageProblem, type Person, type Stage } from "@/lib/oikos/casa";
import { createClient } from "@/lib/supabase/client";
import { Chips, Field, FormDialog, HousePage, Pill, State, orNull, save, useHouseRole, useLoad, type Tone } from "./shared";

const TONE: Record<Stage, Tone> = { visitante: "muted", adn: "warn", voluntario: "good", lider: "brand", inactivo: "muted" };
type Row = Person & { oik_attendance: { count: number }[] };
const peopleQuery = () => createClient().from("oik_people").select("*, oik_attendance(count)").order("full_name");

function PersonDialog({ person, onClose, onSaved }: { person: Person | null; onClose: () => void; onSaved: () => void }) {
  const { accountId, isLeader } = useHouseRole();
  const [f, setF] = useState({
    full_name: person?.full_name ?? "",
    phone: person?.phone ?? "",
    email: person?.email ?? "",
    stage: person?.stage ?? ("visitante" as Stage),
    service_area: person?.service_area ?? "",
    church: person?.church ?? "",
    university: person?.university ?? "",
    adn_completed_on: person?.adn_completed_on ?? "",
    commitment_signed_on: person?.commitment_signed_on ?? "",
    notes: person?.notes ?? "",
  });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((p) => ({ ...p, [k]: e.target.value }));
  const problem = stageProblem({ stage: f.stage, adn_completed_on: f.adn_completed_on || null });

  const submit = async () => {
    const row = {
      full_name: f.full_name.trim(),
      phone: orNull(f.phone),
      email: orNull(f.email),
      stage: f.stage,
      service_area: orNull(f.service_area),
      church: orNull(f.church),
      university: orNull(f.university),
      adn_completed_on: f.adn_completed_on || null,
      commitment_signed_on: f.commitment_signed_on || null,
      notes: orNull(f.notes),
    };
    const table = createClient().from("oik_people");
    const write = person ? table.update(row).eq("id", person.id).select("id") : table.insert({ ...row, account_id: accountId });
    if (await save(write, person ? "Persona actualizada" : "Persona agregada")) {
      onSaved();
      onClose();
    }
  };
  const remove = async () => {
    if (!person || !window.confirm(`¿Eliminar a ${person.full_name}? Se borra también su asistencia y no se puede deshacer.`)) return;
    if (await save(createClient().from("oik_people").delete().eq("id", person.id).select("id"), "Persona eliminada")) {
      onSaved();
      onClose();
    }
  };

  return (
    <FormDialog
      open
      onClose={onClose}
      title={person ? person.full_name : "Nueva persona"}
      onSubmit={submit}
      canSubmit={!!f.full_name.trim() && !problem}
      onDelete={person && isLeader ? remove : undefined}
    >
      <Field id="pe-name" label="Nombre completo" wide>
        <Input id="pe-name" value={f.full_name} onChange={set("full_name")} />
      </Field>
      <Field id="pe-phone" label="Teléfono">
        <Input id="pe-phone" type="tel" value={f.phone} onChange={set("phone")} />
      </Field>
      <Field id="pe-email" label="Correo">
        <Input id="pe-email" type="email" value={f.email} onChange={set("email")} />
      </Field>
      <Field id="pe-stage" label="Etapa">
        <select id="pe-stage" className={fieldClass} value={f.stage} onChange={set("stage")}>
          {Object.entries(STAGES).map(([id, label]) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </Field>
      <Field id="pe-area" label="Área de servicio">
        <Input id="pe-area" value={f.service_area} onChange={set("service_area")} />
      </Field>
      <Field id="pe-adn" label="Capacitación ADN completada">
        <Input id="pe-adn" type="date" value={f.adn_completed_on} onChange={set("adn_completed_on")} />
      </Field>
      <Field id="pe-commit" label="Compromiso firmado">
        <Input id="pe-commit" type="date" value={f.commitment_signed_on} onChange={set("commitment_signed_on")} />
      </Field>
      {problem && <p className="text-xs text-destructive sm:col-span-2">{problem}</p>}
      <Field id="pe-church" label="Iglesia">
        <Input id="pe-church" value={f.church} onChange={set("church")} />
      </Field>
      <Field id="pe-uni" label="Universidad">
        <Input id="pe-uni" value={f.university} onChange={set("university")} />
      </Field>
      <Field id="pe-notes" label="Notas" wide>
        <Textarea id="pe-notes" rows={2} value={f.notes} onChange={set("notes")} />
        <p className="text-xs text-muted-foreground">Todo el equipo lee estas notas. No escribas aquí temas de consejería.</p>
      </Field>
    </FormDialog>
  );
}

export function PersonasPage() {
  const { canWrite } = useHouseRole();
  const { data, error, reload } = useLoad<Row[]>(peopleQuery);
  const [stage, setStage] = useState<Stage | "todas">("todas");
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ person: Person | null } | null>(null);
  const q = search.trim().toLowerCase();
  const list = (data ?? []).filter(
    (p) =>
      (stage === "todas" ? p.stage !== "inactivo" : p.stage === stage) &&
      (!q || [p.full_name, p.phone, p.church, p.university, p.service_area].some((v) => v?.toLowerCase().includes(q))),
  );
  const count = (s: Stage) => (data ?? []).filter((p) => p.stage === s).length;

  return (
    <HousePage
      title="Personas"
      subtitle="Desde la primera visita hasta el voluntariado."
      action={
        canWrite ? (
          <Button onClick={() => setEditing({ person: null })}>
            <Plus className="mr-1.5 h-4 w-4" />
            Agregar persona
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <Chips<Stage | "todas">
          label="Etapa"
          value={stage}
          onChange={setStage}
          options={[{ id: "todas", label: "Todas las activas" }, ...(Object.keys(STAGES) as Stage[]).map((s) => ({ id: s, label: `${STAGES[s]} (${count(s)})` }))]}
        />
        <Input aria-label="Buscar personas" placeholder="Buscar por nombre, teléfono, iglesia…" className="sm:ml-auto sm:w-64" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <State
        error={error}
        loading={!data}
        empty={list.length === 0 && (data?.length ? "Nadie coincide con estos filtros." : "Todavía no hay personas. Agrega a los líderes y voluntarios para empezar.")}
      >
        <ul className="divide-y divide-border rounded-xl border border-border bg-card">
          {list.map((p) => {
            const visits = p.oik_attendance[0]?.count ?? 0;
            const body = (
              <>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{p.full_name}</p>
                  <p className="text-xs text-muted-foreground">
                    {[p.phone, p.service_area, p.church, p.university, visits > 0 && `${visits} ${visits === 1 ? "asistencia" : "asistencias"}`].filter(Boolean).join(" · ") || "Sin más datos"}
                  </p>
                  {p.stage === "voluntario" && !p.commitment_signed_on && <p className="text-xs text-status-warning">Falta firmar el compromiso</p>}
                  {p.stage !== "voluntario" && p.adn_completed_on && <p className="text-xs text-muted-foreground">ADN completada el {fmtDate(p.adn_completed_on)}</p>}
                </div>
                <Pill tone={TONE[p.stage]}>{STAGES[p.stage]}</Pill>
              </>
            );
            return (
              <li key={p.id}>
                {canWrite ? (
                  <button type="button" onClick={() => setEditing({ person: p })} className="flex w-full items-center gap-3 p-4 text-left hover:bg-muted/50">
                    {body}
                  </button>
                ) : (
                  <div className="flex items-center gap-3 p-4">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      </State>
      {editing && <PersonDialog person={editing.person} onClose={() => setEditing(null)} onSaved={reload} />}
    </HousePage>
  );
}
