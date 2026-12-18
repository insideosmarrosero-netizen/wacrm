import { describe, expect, it } from "vitest";
import { agentLoad, bucketFor, buildCartera, filterCartera } from "./cartera";

const NOW = Date.parse("2026-12-18T12:00:00Z");
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();

const contacts = [
  { id: "a", name: "Ana", phone: "+593111", tags: ["Cliente Veterinario"] },
  { id: "b", name: "Luis", phone: "+593222", tags: ["Cliente Médico", "Por clasificar"] },
  { id: "c", name: " ", phone: "+593333", tags: [] },
];
const conv = (id: string, contact_id: string, days: number, agent: string | null, unread = 0) => ({
  id,
  contact_id,
  status: "open",
  assigned_agent_id: agent,
  last_message_at: ago(days),
  last_message_text: "hola",
  unread_count: unread,
});

describe("bucketFor", () => {
  it("maps days to buckets", () => {
    expect(bucketFor(null)).toBe("sin");
    expect(bucketFor(0)).toBe("act");
    expect(bucketFor(29)).toBe("act");
    expect(bucketFor(30)).toBe("30");
    expect(bucketFor(60)).toBe("60");
    expect(bucketFor(90)).toBe("90");
  });
});

describe("buildCartera", () => {
  it("joins each contact to its latest conversation", () => {
    const rows = buildCartera(contacts, [conv("x1", "a", 70, "m"), conv("x2", "a", 5, "d", 2)], NOW);
    const ana = rows.find((r) => r.contactId === "a")!;
    expect(ana.conversation?.id).toBe("x2");
    expect(ana.days).toBe(5);
    expect(ana.bucket).toBe("act");
    expect(ana.agentId).toBe("d");
    expect(ana.unread).toBe(true);
  });

  it("puts contacts without conversation in 'sin' and falls back to the phone as name", () => {
    const rows = buildCartera(contacts, [], NOW);
    expect(rows.every((r) => r.bucket === "sin" && r.days === null)).toBe(true);
    expect(rows.find((r) => r.contactId === "c")!.name).toBe("+593333");
  });
});

describe("filterCartera", () => {
  const rows = buildCartera(contacts, [conv("x1", "a", 95, "m"), conv("x2", "b", 40, null)], NOW);

  it("filters by bucket, tag, agent and search", () => {
    expect(filterCartera(rows, { bucket: "90" }).map((r) => r.contactId)).toEqual(["a"]);
    expect(filterCartera(rows, { tag: "Por clasificar" }).map((r) => r.contactId)).toEqual(["b"]);
    expect(filterCartera(rows, { agent: "m" }).map((r) => r.contactId)).toEqual(["a"]);
    expect(filterCartera(rows, { agent: "__none" }).map((r) => r.contactId)).toEqual(["c", "b"]);
    expect(filterCartera(rows, { q: "222" }).map((r) => r.contactId)).toEqual(["b"]);
  });

  it("sorts contacts without conversation first, then by most days", () => {
    expect(filterCartera(rows, {}).map((r) => r.contactId)).toEqual(["c", "a", "b"]);
  });
});

describe("agentLoad", () => {
  it("counts assigned, open and unread per agent", () => {
    const rows = buildCartera(contacts, [conv("x1", "a", 1, "m", 1), conv("x2", "b", 1, "m")], NOW);
    expect(agentLoad(rows)).toEqual([{ agentId: "m", assigned: 2, unread: 1, open: 2 }]);
  });
});
