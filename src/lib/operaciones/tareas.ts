export const TASK_TYPES = [
  { id: "atencion", label: "Atención" },
  { id: "cotizacion", label: "Cotización" },
  { id: "seguimiento", label: "Seguimiento" },
  { id: "reunion", label: "Reunión" },
  { id: "correo", label: "Correo" },
  { id: "compras", label: "Compras" },
  { id: "soporte", label: "Soporte técnico" },
  { id: "implementacion", label: "Implementación" },
] as const;

export type TaskType = (typeof TASK_TYPES)[number]["id"];
export type TaskStatus = "pendiente" | "en_curso" | "hecha";

export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  pendiente: "Pendiente",
  en_curso: "En curso",
  hecha: "Hecha",
};

export const NEXT_STATUS: Record<TaskStatus, TaskStatus> = {
  pendiente: "en_curso",
  en_curso: "hecha",
  hecha: "pendiente",
};

export type TaskColumn = "vencidas" | "hoy" | "semana" | "despues";

export const TASK_COLUMNS: { id: TaskColumn; label: string }[] = [
  { id: "vencidas", label: "Vencidas" },
  { id: "hoy", label: "Hoy" },
  { id: "semana", label: "Esta semana" },
  { id: "despues", label: "Después o sin fecha" },
];

export interface OpsTask {
  id: string;
  type: TaskType;
  title: string;
  notes: string | null;
  due_at: string | null;
  status: TaskStatus;
  assignee_id: string | null;
  created_by: string | null;
  contact_id: string | null;
  conversation_id: string | null;
  deal_id: string | null;
  ops_account_id: string | null;
  done_at: string | null;
  created_at: string;
}

function startOfDay(t: number) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Board column for an open task, by its due date in local time. */
export function columnFor(dueAt: string | null, now: number = Date.now()): TaskColumn {
  if (!dueAt) return "despues";
  const due = Date.parse(dueAt);
  if (Number.isNaN(due)) return "despues";
  const today = startOfDay(now);
  const tomorrow = today + 86_400_000;
  if (due < today) return "vencidas";
  if (due < tomorrow) return "hoy";
  if (due < today + 7 * 86_400_000) return "semana";
  return "despues";
}

export function groupTasks(tasks: OpsTask[], now: number = Date.now()): Record<TaskColumn, OpsTask[]> {
  const out: Record<TaskColumn, OpsTask[]> = { vencidas: [], hoy: [], semana: [], despues: [] };
  for (const t of tasks) {
    if (t.status === "hecha") continue;
    out[columnFor(t.due_at, now)].push(t);
  }
  const byDue = (a: OpsTask, b: OpsTask) =>
    (a.due_at ? Date.parse(a.due_at) : Number.MAX_SAFE_INTEGER) - (b.due_at ? Date.parse(b.due_at) : Number.MAX_SAFE_INTEGER);
  for (const k of Object.keys(out) as TaskColumn[]) out[k].sort(byDue);
  return out;
}

/** Mirrors the RLS rule: only the owner assigns tasks to someone else. */
export function canAssignTo(isOwner: boolean, me: string | null, assignee: string | null): boolean {
  return isOwner || assignee === null || assignee === me;
}

/** Mirrors the RLS rule for editing: assignee, creator or owner. */
export function canEditTask(isOwner: boolean, me: string | null, t: Pick<OpsTask, "assignee_id" | "created_by">) {
  return isOwner || (!!me && (t.assignee_id === me || t.created_by === me));
}

export function canDeleteTask(isOwner: boolean, me: string | null, t: Pick<OpsTask, "created_by">) {
  return isOwner || (!!me && t.created_by === me);
}
