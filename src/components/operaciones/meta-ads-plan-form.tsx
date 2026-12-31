"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ImageIcon, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  AGES_MAX,
  AGES_MIN,
  BODY_MAX,
  CITIES,
  HEADLINE_MAX,
  MEDIA_BUCKET,
  OBJECTIVES,
  RADII,
  SERVICES,
  VARIANT_MAX,
  addDays,
  describePlan,
  fmtUsd,
  parsePlan,
  planDays,
  planName,
  sendProblem,
  toCents,
  type City,
  type Objective,
  type Plan,
  type PlanInput,
  type Service,
} from "@/lib/operaciones/meta-ads-plan";
import { useAuth } from "@/hooks/use-auth";
import { BRAND } from "@/lib/brand";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { Field, Section, inputClass } from "./meta-ads-form-parts";
import { AD_SIZE, drawArtwork, photoToAd, toJpeg } from "./meta-ads-artwork";

type Fields = Omit<PlanInput, "daily_budget_cents" | "total_cap_cents" | "image_path" | "custom_image"> & { daily: string; cap: string };

const dollars = (cents: number) => (cents / 100).toFixed(cents % 100 ? 2 : 0);

function initialFields(plan: Plan | null, today: string): Fields {
  if (plan) {
    const { objective, service, variant, headline, body, starts_on, ends_on, city, radius_km, age_min, age_max } = plan;
    const daily = dollars(plan.daily_budget_cents);
    const cap = plan.total_cap_cents ? dollars(plan.total_cap_cents) : "";
    return { objective, service, variant, headline, body, starts_on, ends_on, city, radius_km, age_min, age_max, daily, cap };
  }
  const { headline, body } = SERVICES.laboratorio;
  return {
    objective: "whatsapp",
    service: "laboratorio",
    headline,
    body,
    variant: "",
    daily: "5",
    cap: "",
    starts_on: addDays(today, 1),
    ends_on: addDays(today, 14),
    city: "Cuenca",
    radius_km: 17,
    age_min: 25,
    age_max: 64,
  };
}

async function request(path: string, method: string, body?: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(`/api/meta-ads/planes${path}`, {
    method,
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Error ${res.status}`);
  return data;
}

export function PlanForm({
  plan,
  today,
  backLabel,
  onBack,
  onDone,
}: {
  plan: Plan | null;
  today: string;
  backLabel: string;
  onBack: () => void;
  onDone: (saved: PlanInput, message: string) => void;
}) {
  const { accountId } = useAuth();
  const [f, setF] = useState<Fields>(() => initialFields(plan, today));
  /** Saved id; set after the first save so a retry never makes a second plan. */
  const [id, setId] = useState(plan?.id ?? null);
  /** Photo already in storage, and one just chosen that is not uploaded yet. */
  const [stored, setStored] = useState(plan?.custom_image ? plan.image_path : null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState<"draft" | "send" | null>(null);
  const [error, setError] = useState<string | null>(plan?.error ?? null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const set = <K extends keyof Fields>(key: K, value: Fields[K]) => {
    setF((old) => ({ ...old, [key]: value }));
    setError(null);
  };

  const photoUrl = useMemo(() => (photo ? URL.createObjectURL(photo) : null), [photo]);
  useEffect(() => () => void (photoUrl && URL.revokeObjectURL(photoUrl)), [photoUrl]);
  const shown = photoUrl ?? (stored ? createClient().storage.from(MEDIA_BUCKET).getPublicUrl(stored).data.publicUrl : null);

  useEffect(() => {
    if (!shown && canvasRef.current) drawArtwork(canvasRef.current, f.headline.trim()).catch(() => undefined);
  }, [shown, f.headline]);

  const cents = toCents(f.daily) ?? 0;
  const days = planDays(f.starts_on, f.ends_on);
  // An amount that cannot be read becomes 0, which the check rejects instead of dropping the limit.
  const cap = f.cap.trim() ? (toCents(f.cap) ?? 0) : null;
  const total = fmtUsd(cap ? Math.min(cap, cents * days) : cents * days);
  const draft = (): PlanInput => {
    const { objective, service, variant, headline, body, starts_on, ends_on, city, radius_km, age_min, age_max } = f;
    return {
      ...{ objective, service, variant, headline, body, starts_on, ends_on, city, radius_km, age_min, age_max },
      daily_budget_cents: cents,
      total_cap_cents: cap,
      image_path: stored,
      custom_image: !!stored,
    };
  };

  const choosePhoto = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    try {
      setPhoto(await photoToAd(file));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const submit = async (send: boolean) => {
    if (!accountId || busy) return;
    const checked = parsePlan(draft(), accountId);
    const problem = checked.ok ? (send ? sendProblem(checked.plan, today) : null) : checked.error;
    if (!checked.ok || problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(send ? "send" : "draft");
    try {
      const saved = checked.plan;
      if (photo) {
        saved.image_path = (await uploadAccountMedia(MEDIA_BUCKET, photo)).path;
        saved.custom_image = true;
        setStored(saved.image_path);
        setPhoto(null);
      } else if (!stored && send) {
        // The brand artwork carries the headline, so it is made from the final text.
        const canvas = document.createElement("canvas");
        await drawArtwork(canvas, saved.headline);
        saved.image_path = (await uploadAccountMedia(MEDIA_BUCKET, await toJpeg(canvas))).path;
      }
      const res = await request(id ? `/${id}` : "", id ? "PUT" : "POST", saved);
      const planId = String(res.id);
      setId(planId);
      const name = planName(saved);
      if (!send) return onDone(saved, `${name} quedó como borrador.`);
      await request(`/${planId}/enviar`, "POST");
      onDone(saved, `${name} ya está en Meta, en pausa. Actívala en Administrar cuando quieras.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <Button variant="ghost" className="-ml-2 h-11 px-2 text-primary" onClick={onBack} disabled={busy !== null}>
          <ChevronLeft className="h-4 w-4" /> {backLabel}
        </Button>
        <h2 className="text-2xl font-bold text-foreground">{plan ? plan.name : "Nueva campaña"}</h2>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Section title="Objetivo" hint="Qué quieres que haga la persona al ver el anuncio.">
            <div className="grid grid-cols-[repeat(auto-fit,minmax(190px,1fr))] gap-2.5">
              {(Object.keys(OBJECTIVES) as Objective[]).map((o) => (
                <button
                  key={o}
                  type="button"
                  aria-pressed={f.objective === o}
                  onClick={() => set("objective", o)}
                  className={cn(
                    "rounded-xl border-2 p-3.5 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    f.objective === o ? "border-primary bg-primary-soft" : "border-border",
                  )}
                >
                  <span className="block font-semibold text-foreground">{OBJECTIVES[o].label}</span>
                  <span className="mt-0.5 block text-sm text-muted-foreground">{OBJECTIVES[o].hint}</span>
                </button>
              ))}
            </div>
          </Section>

          <Section title="Presupuesto y fechas" hint="Tú pones el límite. En dólares.">
            <div className="grid grid-cols-2 items-end gap-3">
              <Field label="Presupuesto por día (USD)">
                <input className={inputClass} inputMode="decimal" value={f.daily} onChange={(e) => set("daily", e.target.value)} />
              </Field>
              <Field label="Tope total (USD, opcional)">
                <input className={inputClass} inputMode="decimal" placeholder="Desde 100" value={f.cap} onChange={(e) => set("cap", e.target.value)} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Empieza">
                <input type="date" className={cn(inputClass, "appearance-none")} min={today} value={f.starts_on} onChange={(e) => set("starts_on", e.target.value)} />
              </Field>
              <Field label="Termina">
                <input type="date" className={cn(inputClass, "appearance-none")} min={f.starts_on} value={f.ends_on} onChange={(e) => set("ends_on", e.target.value)} />
              </Field>
            </div>
            <div className="flex items-baseline justify-between gap-3 rounded-lg bg-muted px-3.5 py-3">
              <span className="text-sm text-muted-foreground">
                {days ? `Total previsto en ${days} ${days === 1 ? "día" : "días"}` : "Revisa las fechas"}
              </span>
              <span className="text-xl font-bold tabular-nums text-foreground">{total}</span>
            </div>
          </Section>

          <Section title="Público" hint="A quién se le muestra.">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Ciudad">
                <select className={inputClass} value={f.city} onChange={(e) => set("city", e.target.value as City)}>
                  {Object.keys(CITIES).map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              </Field>
              <Field label="Alrededor">
                <select className={inputClass} value={f.radius_km} onChange={(e) => set("radius_km", Number(e.target.value))}>
                  {RADII.map((r) => (
                    <option key={r} value={r}>
                      {r} km
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Desde">
                <select className={inputClass} value={f.age_min} onChange={(e) => set("age_min", Number(e.target.value))}>
                  {AGES_MIN.map((a) => (
                    <option key={a} value={a}>
                      {a} años
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Hasta">
                <select className={inputClass} value={f.age_max} onChange={(e) => set("age_max", Number(e.target.value))}>
                  {AGES_MAX.map((a) => (
                    <option key={a} value={a}>
                      {a === 65 ? "65 o más" : `${a} años`}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </Section>

          <Section title="Anuncio" hint="Lo que verá la persona en Facebook e Instagram.">
            <Field label="Servicio">
              <select
                className={inputClass}
                value={f.service}
                onChange={(e) => {
                  const service = e.target.value as Service;
                  const { headline, body } = SERVICES[service];
                  setF((old) => {
                    // Keep text the person wrote; swap only the suggested one.
                    const before = SERVICES[old.service];
                    return {
                      ...old,
                      service,
                      headline: old.headline === before.headline || !old.headline.trim() ? headline : old.headline,
                      body: old.body === before.body || !old.body.trim() ? body : old.body,
                    };
                  });
                  setError(null);
                }}
              >
                {(Object.keys(SERVICES) as Service[]).map((s) => (
                  <option key={s} value={s}>
                    {SERVICES[s].label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Versión (opcional, para comparar anuncios)">
              <input className={inputClass} maxLength={VARIANT_MAX} placeholder="A, B…" value={f.variant} onChange={(e) => set("variant", e.target.value)} />
            </Field>
            <Field label="Titular">
              <input className={inputClass} maxLength={HEADLINE_MAX} value={f.headline} onChange={(e) => set("headline", e.target.value)} />
            </Field>
            <Field label="Texto">
              <textarea
                className={cn(inputClass, "h-auto resize-y py-2.5 leading-normal")}
                rows={3}
                maxLength={BODY_MAX}
                value={f.body}
                onChange={(e) => set("body", e.target.value)}
              />
            </Field>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              aria-label="Imagen del anuncio"
              onChange={(e) => {
                choosePhoto(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="h-11 flex-1 border-dashed" onClick={() => fileRef.current?.click()}>
                <ImageIcon className="h-4 w-4" /> Cambiar imagen
              </Button>
              {shown && (
                <Button
                  variant="outline"
                  className="h-11 flex-1"
                  onClick={() => {
                    setPhoto(null);
                    setStored(null);
                  }}
                >
                  Usar el diseño de la marca
                </Button>
              )}
            </div>
          </Section>
        </div>

        <div className="min-w-0 space-y-4">
          <section aria-label="Vista previa del anuncio" className="overflow-hidden rounded-xl border border-border bg-card">
            <p className="px-4 pb-2 pt-3.5 text-sm font-semibold text-muted-foreground">Así se vería el anuncio</p>
            <div className="px-4 pb-3">
              <p className="font-semibold text-foreground">{BRAND.name}</p>
              <p className="text-xs text-muted-foreground">Publicidad</p>
              <p className="mt-2 whitespace-pre-line text-[15px] text-foreground [overflow-wrap:anywhere]">{f.body}</p>
            </div>
            {shown ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview or public storage URL
              <img src={shown} alt="Imagen elegida para el anuncio" className="w-full" />
            ) : (
              <canvas ref={canvasRef} width={AD_SIZE} height={AD_SIZE} role="img" aria-label={`Diseño de la marca con el titular: ${f.headline}`} className="aspect-square w-full" />
            )}
            <div className="flex items-center justify-between gap-3 bg-muted px-4 py-3">
              <p className="min-w-0 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{f.headline}</p>
              <span className="shrink-0 rounded-lg bg-foreground/10 px-3.5 py-2 text-sm font-semibold text-foreground">{OBJECTIVES[f.objective].button}</span>
            </div>
          </section>

          <section aria-label="Resumen" className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h3 className="text-lg font-bold text-foreground">Antes de enviar</h3>
            <p className="text-[15px] text-foreground">
              {days ? `${describePlan(draft())} Total previsto: ${total}.` : "Revisa las fechas."}
            </p>
            {error && (
              <p role="alert" className="font-medium text-red-700 dark:text-red-400">
                {error}
              </p>
            )}
            <Button className="h-11 w-full" disabled={busy !== null} onClick={() => submit(true)}>
              {busy === "send" && <Loader2 className="h-4 w-4 animate-spin" />}
              {busy === "send" ? "Enviando a Meta…" : "Enviar a Meta en pausa"}
            </Button>
            <Button variant="outline" className="h-11 w-full" disabled={busy !== null} onClick={() => submit(false)}>
              {busy === "draft" && <Loader2 className="h-4 w-4 animate-spin" />}
              Guardar borrador
            </Button>
            <p className="text-sm text-muted-foreground">No se gasta nada hasta que la actives.</p>
          </section>
        </div>
      </div>
    </div>
  );
}
