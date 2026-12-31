"use client";

import { useState } from "react";

const MAILBOX = "sac@saluddignaecuador.com";

export function Baja({ token }: { token: string }) {
  const [state, setState] = useState<"ask" | "saving" | "done" | "error">("ask");
  const [error, setError] = useState("");
  const confirm = async () => {
    setState("saving");
    const r = await fetch(`/api/baja/${encodeURIComponent(token)}`, { method: "POST" }).catch(() => null);
    if (r?.ok) return setState("done");
    setError(((await r?.json().catch(() => null)) as { error?: string } | null)?.error ?? "No se pudo guardar. Revisa tu conexión e inténtalo otra vez.");
    setState("error");
  };
  return (
    <div className="w-full max-w-md rounded-2xl bg-white p-8 shadow-sm">
      <p className="text-sm font-semibold text-[#1F7A35]">Workcare by Salud Digna</p>
      {state === "done" ? (
        <div role="status">
          <h1 className="mt-4 text-2xl font-bold text-[#08130B]">Listo, no te escribiremos más</h1>
          <p className="mt-3">Quedó guardado. No recibirás más mensajes de Workcare por correo ni por WhatsApp.</p>
        </div>
      ) : (
        <>
          <h1 className="mt-4 text-2xl font-bold text-[#08130B]">¿Quieres dejar de recibir mensajes?</h1>
          <p className="mt-3">Dejaremos de escribirte sobre Workcare por correo y por WhatsApp.</p>
          <button
            type="button"
            onClick={confirm}
            disabled={state === "saving"}
            className="mt-6 min-h-12 w-full rounded-full bg-[#1F7A35] px-6 py-2.5 font-semibold text-white hover:bg-[#165C27] focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-[#1F7A35] disabled:opacity-60"
          >
            {state === "saving" ? "Guardando…" : "No quiero recibir más mensajes"}
          </button>
          {state === "error" && (
            <p role="alert" className="mt-4 text-sm text-red-700">
              {error} También puedes escribir a {MAILBOX}.
            </p>
          )}
        </>
      )}
      <p className="mt-6 border-t border-[#D9E2DB] pt-4 text-sm text-[#55625A]">
        ¿Dudas? Escribe a <a className="font-medium text-[#1F7A35] underline" href={`mailto:${MAILBOX}`}>{MAILBOX}</a>.
      </p>
    </div>
  );
}
