import { describe, expect, it } from "vitest";
import { canAssignTo, canDeleteTask, canEditTask, columnFor, groupTasks, type OpsTask } from "./tareas";
import { daysUntil, renewals, type OpsAccount } from "./clientes";

const NOW = new Date(2026, 11, 18, 10, 0, 0).getTime(); // local time
const at = (days: number, hour = 12) => new Date(2026, 11, 18 + days, hour, 0, 0).toISOString();

const task = (id: string, due: string | null, status: OpsTask["status"] = "pendiente"): OpsTask => ({
  id,
  type: "seguimiento",
  title: id,
  notes: null,
  due_at: due,
  status,
  assignee_id: "m",
  created_by: "o",
  contact_id: null,
  conversation_id: null,
  deal_id: null,
  ops_account_id: null,
  done_at: null,
  created_at: at(0),
});

describe("columnFor", () => {
  it("buckets by local day", () => {
    expect(columnFor(null, NOW)).toBe("despues");
    expect(columnFor(at(-1), NOW)).toBe("vencidas");
    expect(columnFor(at(0, 8), NOW)).toBe("hoy");
    expect(columnFor(at(0, 23), NOW)).toBe("hoy");
    expect(columnFor(at(3), NOW)).toBe("semana");
    expect(columnFor(at(10), NOW)).toBe("despues");
  });
});

describe("groupTasks", () => {
  it("skips done tasks and sorts by due date", () => {
    const g = groupTasks([task("b", at(5)), task("a", at(2)), task("x", at(1), "hecha"), task("v", at(-3))], NOW);
    expect(g.semana.map((t) => t.id)).toEqual(["a", "b"]);
    expect(g.vencidas.map((t) => t.id)).toEqual(["v"]);
    expect(g.hoy).toEqual([]);
  });
});

describe("permissions mirror RLS", () => {
  it("only the owner assigns to others", () => {
    expect(canAssignTo(false, "m", "m")).toBe(true);
    expect(canAssignTo(false, "m", null)).toBe(true);
    expect(canAssignTo(false, "m", "d")).toBe(false);
    expect(canAssignTo(true, "o", "d")).toBe(true);
  });
  it("assignee, creator or owner edit; creator or owner delete", () => {
    const t = { assignee_id: "m", created_by: "o" };
    expect(canEditTask(false, "m", t)).toBe(true);
    expect(canEditTask(false, "d", t)).toBe(false);
    expect(canDeleteTask(false, "m", t)).toBe(false);
    expect(canDeleteTask(false, "o", t)).toBe(true);
    expect(canDeleteTask(true, "x", t)).toBe(true);
  });
});

describe("renewals", () => {
  const acc = (id: string, renewal_date: string | null) => ({ id, name: id, renewal_date }) as OpsAccount;
  it("orders by days until renewal and drops accounts without a date", () => {
    expect(daysUntil("2026-12-20", NOW)).toBe(2);
    expect(daysUntil("2026-12-10", NOW)).toBe(-8);
    const r = renewals([acc("a", "2027-01-30"), acc("b", null), acc("c", "2026-12-01")], NOW);
    expect(r.map((x) => x.account.id)).toEqual(["c", "a"]);
  });
});
