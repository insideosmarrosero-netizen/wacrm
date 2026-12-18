"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/hooks/use-auth";
import { createClient } from "@/lib/supabase/client";

export const fieldClass =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-transparent px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/30";

export interface Member {
  id: string;
  name: string;
}

/** Account members (user id → first name), for assignee pickers and labels. */
export function useMembers() {
  const { accountId } = useAuth();
  const [members, setMembers] = useState<Member[]>([]);
  useEffect(() => {
    if (!accountId) return;
    let alive = true;
    createClient()
      .from("profiles")
      .select("user_id, full_name, email")
      .eq("account_id", accountId)
      .then(({ data }) => {
        if (!alive) return;
        setMembers(
          ((data ?? []) as { user_id: string; full_name: string | null; email: string }[]).map((p) => ({
            id: p.user_id,
            name: p.full_name?.trim().split(/\s+/)[0] || p.email,
          })),
        );
      });
    return () => {
      alive = false;
    };
  }, [accountId]);
  return members;
}

export function memberName(members: Member[], id: string | null) {
  if (!id) return "";
  return members.find((m) => m.id === id)?.name ?? "Asesor";
}

export function ErrorNote({ text }: { text: string }) {
  return (
    <div role="alert" className="rounded-xl border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-700 dark:text-red-400">
      {text}
    </div>
  );
}

export function fmtDate(iso: string | null, withTime = false) {
  if (!iso) return "";
  const d = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`) : new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("es-EC", withTime ? { dateStyle: "medium", timeStyle: "short" } : { dateStyle: "medium" });
}
