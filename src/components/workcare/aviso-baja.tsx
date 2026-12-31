"use client";

import { useEffect, useState } from "react";
import { fmtDate } from "@/components/operaciones/shared";
import { createClient } from "@/lib/supabase/client";
import { digits, optOutState, type PermissionRow } from "@/lib/workcare/modelo";

/** Inside the sheet of a company: whether it asked not to be written to or called. */
export function OptOutNotice({ prospectId, email, phones }: { prospectId: string; email: string | null; phones: (string | null)[] }) {
  const [state, setState] = useState<ReturnType<typeof optOutState>>(null);
  const known = phones.map((p) => digits(p).replace(/^0/, "593")).filter((p) => p.length >= 10).join(",");
  useEffect(() => {
    let live = true;
    const db = createClient();
    const read = (column: string, values: string[]) =>
      values.length ? db.from("workcare_permissions").select("id, kind, granted, source, created_at").in(column, values).then(({ data }) => (data ?? []) as (PermissionRow & { id: string })[]) : Promise.resolve([]);
    (async () => {
      const { data: checks } = await db.from("company_diagnostics").select("contact_id").eq("prospect_id", prospectId);
      const contacts = (checks ?? []).map((c) => c.contact_id as string | null).filter((c): c is string => !!c);
      // Without migration 086 every read comes back empty.
      const found = (await Promise.all([read("contact_id", contacts), read("email", email ? [email.trim().toLowerCase()] : []), read("phone", known ? known.split(",") : [])])).flat();
      if (live) setState(optOutState([...new Map(found.map((r) => [r.id, r])).values()]));
    })();
    return () => {
      live = false;
    };
  }, [prospectId, email, known]);
  if (!state) return null;
  return (
    <p role="status" className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm font-medium text-red-700 dark:text-red-400">
      {state.scope === "todo" ? "Pidió la baja" : "Pidió no recibir publicidad"} el {fmtDate(state.at)}. {state.scope === "todo" ? "No escribirle ni llamarla." : "No enviarle mensajes comerciales."}
    </p>
  );
}
