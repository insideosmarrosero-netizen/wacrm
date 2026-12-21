"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, Circle, CircleDot, Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";
import {
  NEXT_STATUS,
  TASK_COLUMNS,
  TASK_STATUS_LABEL,
  TASK_TYPES,
  canAssignTo,
  canDeleteTask,
  canEditTask,
  groupTasks,
  type OpsTask,
  type TaskType,
} from "@/lib/operaciones/tareas";
import { cn } from "@/lib/utils";
import { ErrorNote, fieldClass, fmtDate, memberName, useMembers, type Member } from "./shared";

const TYPE_LABEL = Object.fromEntries(TASK_TYPES.map((t) => [t.id, t.label])) as Record<TaskType, string>;
const SELECT =
  "id, type, title, notes, due_at, status, assignee_id, created_by, contact_id, conversation_id, deal_id, ops_account_id, done_at, created_at";

export function TaskDialog({
  open,
  onOpenChange,
  members,
  clients,
  onSaved,
  initialDue = "",
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  members: Member[];
  clients: { id: string; name: string }[];
  onSaved: () => void;
  /** Prefilled "Vence" value (datetime-local, YYYY-MM-DDTHH:mm), e.g. from a calendar slot. */
  initialDue?: string;
}) {
  const { accountId, user, isOwner } = useAuth();
  const me = user?.id ?? null;
  const [type, setType] = useState<TaskType>("seguimiento");
  const [title, setTitle] = useState("");
  const [due, setDue] = useState("");
  const [assignee, setAssignee] = useState<string>("");
  const [client, setClient] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    setType("seguimiento");
    setTitle("");
    setDue(initialDue);
    setAssignee(me ?? "");
    setClient("");
    setNotes("");
  }, [open, me, initialDue]);

  const save = async () => {
    if (!accountId || !me || !title.trim()) return;
    const assigneeId = assignee || null;
    if (!canAssignTo(isOwner, me, assigneeId)) {
      toast.error("Solo el propietario de la cuenta asigna tareas a otras personas.");
      return;
    }
    setSaving(true);
    const { error } = await createClient()
      .from("ops_tasks")
      .insert({
        account_id: accountId,
        type,
        title: title.trim(),
        notes: notes.trim() || null,
        due_at: due ? new Date(due).toISOString() : null,
        assignee_id: assigneeId,
        created_by: me,
        ops_account_id: client || null,
      });
    setSaving(false);
    if (error) {
      toast.error(`No se pudo crear la tarea: ${error.message}`);
      return;
    }
    toast.success("Tarea creada");
    onOpenChange(false);
    onSaved();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-popover text-popover-foreground sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Nueva tarea</DialogTitle>
          <DialogDescription>
            {isOwner ? "Puedes asignarla a cualquier miembro del equipo." : "La tarea queda asignada a ti."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="t-title">Tarea</Label>
            <Input id="t-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ej.: Llamar para retomar la cotización" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-type">Tipo</Label>
            <select id="t-type" className={fieldClass} value={type} onChange={(e) => setType(e.target.value as TaskType)}>
              {TASK_TYPES.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-due">Vence</Label>
            <Input id="t-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-assignee">Responsable</Label>
            {isOwner ? (
              <select id="t-assignee" className={fieldClass} value={assignee} onChange={(e) => setAssignee(e.target.value)}>
                <option value="">Sin asignar</option>
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            ) : (
              <Input id="t-assignee" value={memberName(members, me) || "Yo"} disabled />
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-client">Cliente (opcional)</Label>
            <select id="t-client" className={fieldClass} value={client} onChange={(e) => setClient(e.target.value)}>
              <option value="">Ninguno</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5 sm:col-span-2">
            <Label htmlFor="t-notes">Notas</Label>
            <Textarea id="t-notes" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button onClick={save} disabled={saving || !title.trim()}>
            {saving ? "Creando…" : "Crear tarea"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATUS_ICON = { pendiente: Circle, en_curso: CircleDot, hecha: CheckCircle2 };

export function TareasTab() {
  const { user, isOwner } = useAuth();
  const me = user?.id ?? null;
  const members = useMembers();
  const [tasks, setTasks] = useState<OpsTask[] | null>(null);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [type, setType] = useState<TaskType | "">("");
  const [mine, setMine] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    const supabase = createClient();
    const [t, c] = await Promise.all([
      supabase.from("ops_tasks").select(SELECT).order("due_at", { ascending: true, nullsFirst: false }).limit(1000),
      supabase.from("ops_accounts").select("id, name").order("name"),
    ]);
    if (t.error) {
      setError(t.error.message);
      return;
    }
    setError(null);
    setTasks((t.data ?? []) as OpsTask[]);
    setClients((c.data ?? []) as { id: string; name: string }[]);
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- data load / dialog reset on open
    load();
  }, [load]);

  const filtered = useMemo(
    () => (tasks ?? []).filter((t) => (!type || t.type === type) && (!mine || t.assignee_id === me)),
    [tasks, type, mine, me],
  );
  const columns = useMemo(() => groupTasks(filtered), [filtered]);
  const done = useMemo(
    () => filtered.filter((t) => t.status === "hecha").sort((a, b) => (b.done_at ?? "").localeCompare(a.done_at ?? "")),
    [filtered],
  );
  const clientName = (id: string | null) => clients.find((c) => c.id === id)?.name ?? "";

  const advance = async (t: OpsTask) => {
    const next = NEXT_STATUS[t.status];
    setTasks((cur) => (cur ?? []).map((x) => (x.id === t.id ? { ...x, status: next } : x)));
    const { error } = await createClient().from("ops_tasks").update({ status: next }).eq("id", t.id);
    if (error) {
      toast.error(`No se pudo actualizar la tarea: ${error.message}`);
      load();
    }
  };

  const remove = async (t: OpsTask) => {
    if (!window.confirm(`¿Eliminar la tarea "${t.title}"? No se puede deshacer.`)) return;
    const { error } = await createClient().from("ops_tasks").delete().eq("id", t.id);
    if (error) toast.error(`No se pudo eliminar: ${error.message}`);
    else toast.success("Tarea eliminada");
    load();
  };

  const card = (t: OpsTask) => {
    const Icon = STATUS_ICON[t.status];
    const editable = canEditTask(isOwner, me, t);
    return (
      <div key={t.id} className="rounded-lg border border-border bg-card p-3">
        <div className="flex items-start gap-2">
          <button
            type="button"
            disabled={!editable}
            onClick={() => advance(t)}
            title={editable ? `Marcar como ${TASK_STATUS_LABEL[NEXT_STATUS[t.status]].toLowerCase()}` : "Solo el responsable o quien la creó puede cambiarla"}
            aria-label={`Estado: ${TASK_STATUS_LABEL[t.status]}. Cambiar a ${TASK_STATUS_LABEL[NEXT_STATUS[t.status]]}`}
            className={cn("mt-0.5 shrink-0", t.status === "hecha" ? "text-emerald-600" : t.status === "en_curso" ? "text-primary" : "text-muted-foreground", !editable && "opacity-50")}
          >
            <Icon className="h-4 w-4" />
          </button>
          <div className="min-w-0 flex-1">
            <p className={cn("text-sm font-medium text-foreground", t.status === "hecha" && "line-through opacity-70")}>{t.title}</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {[TYPE_LABEL[t.type], t.due_at ? fmtDate(t.due_at, true) : "Sin fecha", memberName(members, t.assignee_id) || "Sin asignar", clientName(t.ops_account_id)]
                .filter(Boolean)
                .join(" · ")}
            </p>
            {t.notes && <p className="mt-1 text-xs whitespace-pre-wrap text-muted-foreground">{t.notes}</p>}
          </div>
          {canDeleteTask(isOwner, me, t) && (
            <button type="button" onClick={() => remove(t)} aria-label={`Eliminar ${t.title}`} className="shrink-0 text-muted-foreground hover:text-red-600">
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipo de tarea">
          <button
            type="button"
            aria-pressed={type === ""}
            onClick={() => setType("")}
            className={cn("rounded-full border px-3 py-1 text-xs", type === "" ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
          >
            Todos
          </button>
          {TASK_TYPES.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={type === t.id}
              onClick={() => setType(type === t.id ? "" : t.id)}
              className={cn("rounded-full border px-3 py-1 text-xs", type === t.id ? "border-primary bg-primary/10 text-primary" : "border-border text-muted-foreground")}
            >
              {t.label}
            </button>
          ))}
        </div>
        <label className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} />
          Solo mis tareas
        </label>
        <Button size="sm" onClick={() => setOpen(true)}>
          <Plus className="mr-1.5 h-4 w-4" />
          Nueva tarea
        </Button>
      </div>
      {error && <ErrorNote text={`No se pudieron cargar las tareas: ${error}`} />}
      {tasks == null && !error ? (
        <p className="py-12 text-center text-sm text-muted-foreground">Cargando tareas…</p>
      ) : (
        <>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            {TASK_COLUMNS.map((c) => (
              <section key={c.id} className="rounded-xl border border-border bg-muted/20 p-3">
                <h3
                  className={cn(
                    "mb-3 flex items-center justify-between text-sm font-semibold",
                    c.id === "vencidas" && columns.vencidas.length ? "text-red-600 dark:text-red-400" : "text-foreground",
                  )}
                >
                  {c.label}
                  <span className="text-xs font-normal text-muted-foreground">{columns[c.id].length}</span>
                </h3>
                <div className="space-y-2">
                  {columns[c.id].length ? columns[c.id].map(card) : <p className="px-1 py-4 text-center text-xs text-muted-foreground">Nada por aquí.</p>}
                </div>
              </section>
            ))}
          </div>
          {done.length > 0 && (
            <div>
              <button type="button" className="text-xs text-primary hover:underline" onClick={() => setShowDone((v) => !v)}>
                {showDone ? "Ocultar" : "Ver"} tareas hechas ({done.length})
              </button>
              {showDone && <div className="mt-2 grid gap-2 md:grid-cols-2">{done.slice(0, 50).map(card)}</div>}
            </div>
          )}
        </>
      )}
      <TaskDialog open={open} onOpenChange={setOpen} members={members} clients={clients} onSaved={load} />
    </div>
  );
}
