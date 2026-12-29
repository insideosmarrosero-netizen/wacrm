"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ImageIcon, Loader2, Video } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { BRAND } from "@/lib/brand";
import { SERVICES, addDays } from "@/lib/operaciones/meta-ads-plan";
import {
  CAPTION_MAX,
  FORMATS,
  HEADLINE_MAX,
  SOCIAL_BUCKET,
  VIDEO_MAX_BYTES,
  dayLabel,
  localToIso,
  parsePost,
  postPlaces,
  scheduleProblem,
  toEcuadorLocal,
  type Format,
  type Post,
  type PostInput,
} from "@/lib/operaciones/social-posts";
import { uploadAccountMedia } from "@/lib/storage/upload-media";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { AD_SIZE, drawArtwork, photoToAd, toJpeg } from "./meta-ads-artwork";
import { Field, Section, inputClass } from "./meta-ads-form-parts";

/** Reads the video in the browser and explains why Meta would refuse it. */
async function videoProblem(file: File): Promise<string | null> {
  if (!["video/mp4", "video/quicktime"].includes(file.type)) return "El video debe ser MP4 o MOV.";
  if (file.size > VIDEO_MAX_BYTES) return "El video pesa más de 50 MB. Recórtalo o bájale la calidad.";
  const url = URL.createObjectURL(file);
  try {
    const video = document.createElement("video");
    video.preload = "metadata";
    video.src = url;
    const ok = await new Promise<boolean>((resolve) => {
      video.onloadedmetadata = () => resolve(true);
      video.onerror = () => resolve(false);
    });
    if (!ok || !video.videoWidth) return "No se pudo abrir el video. Prueba con un MP4.";
    if (video.duration < 3 || video.duration > 90) return "El reel debe durar entre 3 y 90 segundos.";
    if (video.videoWidth >= video.videoHeight) return "El reel debe ser vertical.";
    if (video.videoWidth < 540 || video.videoHeight < 960) return "El video tiene poca calidad: necesita al menos 540 × 960 píxeles.";
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function SocialPostForm({
  post,
  today,
  day,
  backLabel,
  onBack,
  onDone,
}: {
  post: Post | null;
  today: string;
  /** Day picked on the calendar, used as the starting date. */
  day: string | null;
  backLabel: string;
  onBack: () => void;
  onDone: (publishAt: string, message: string) => void;
}) {
  const { accountId } = useAuth();
  const start = post ? toEcuadorLocal(post.publish_at) : `${day && day > today ? day : addDays(today, 1)}T10:00`;
  const suggested = SERVICES.laboratorio;
  const [format, setFormat] = useState<Format>(post?.format ?? "post");
  const [instagram, setInstagram] = useState(post?.to_instagram ?? true);
  const [facebook, setFacebook] = useState(post?.to_facebook ?? true);
  const [caption, setCaption] = useState(post?.caption ?? `${suggested.headline}\n${suggested.body}`);
  const [headline, setHeadline] = useState<string>(post?.headline ?? suggested.headline);
  const [date, setDate] = useState(start.slice(0, 10));
  const [time, setTime] = useState(start.slice(11));
  /** Saved id; set after the first save so a retry never makes a second post. */
  const [id, setId] = useState(post?.id ?? null);
  /** File already in storage, and one just chosen that is not uploaded yet. */
  const [stored, setStored] = useState(post?.custom_media ? post.media_path : null);
  /** The photo as chosen, kept so another format can crop it again. */
  const [original, setOriginal] = useState<File | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState<"draft" | "schedule" | "file" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const { video, height } = FORMATS[format];
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (fileUrl && URL.revokeObjectURL(fileUrl)), [fileUrl]);
  const shown = fileUrl ?? (stored ? createClient().storage.from(SOCIAL_BUCKET).getPublicUrl(stored).data.publicUrl : null);

  useEffect(() => {
    if (!shown && !video && canvasRef.current) drawArtwork(canvasRef.current, headline.trim(), height).catch(() => undefined);
  }, [shown, video, headline, height]);

  const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

  const chooseFormat = async (next: Format) => {
    if (next === format) return;
    setError(null);
    setFormat(next);
    // A photo already uploaded was cropped for the other shape, so it is chosen again.
    setStored(null);
    setFile(null);
    if (original && !FORMATS[next].video) setFile(await photoToAd(original, FORMATS[next].height).catch(() => null));
    else setOriginal(null);
  };

  const chooseFile = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError(null);
    setBusy("file");
    try {
      if (video) {
        const problem = await videoProblem(chosen);
        if (problem) throw new Error(problem);
        setFile(new File([chosen], chosen.type === "video/quicktime" ? "reel.mov" : "reel.mp4", { type: chosen.type }));
      } else {
        setFile(await photoToAd(chosen, height));
        setOriginal(chosen);
      }
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const submit = async (schedule: boolean) => {
    if (!accountId || busy) return;
    const input: PostInput = {
      format,
      to_instagram: instagram,
      to_facebook: facebook,
      caption,
      headline: video ? "" : headline,
      media_path: stored,
      custom_media: !!stored,
      publish_at: localToIso(date, time) ?? "",
    };
    // A file chosen but not uploaded yet counts as one, so the artwork headline is not asked for.
    const checked = parsePost(file && !input.headline ? { ...input, headline: "·" } : input, accountId);
    let problem = checked.ok ? (schedule ? scheduleProblem(checked.post, new Date()) : null) : checked.error;
    if (!problem && schedule && video && !file && !stored) problem = "Elige el video del reel.";
    if (!checked.ok || problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(schedule ? "schedule" : "draft");
    try {
      const saved = { ...checked.post, headline: input.headline.trim() };
      if (file) {
        saved.media_path = (await uploadAccountMedia(SOCIAL_BUCKET, file)).path;
        saved.custom_media = true;
        setStored(saved.media_path);
        setFile(null);
      } else if (!stored && schedule) {
        const canvas = document.createElement("canvas");
        await drawArtwork(canvas, saved.headline, height);
        saved.media_path = (await uploadAccountMedia(SOCIAL_BUCKET, await toJpeg(canvas))).path;
      }
      const res = await fetch(`/api/meta-ads/publicaciones${id ? `/${id}` : ""}`, {
        method: id ? "PUT" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...saved, programar: schedule }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error || `Error ${res.status}`);
      setId(String(body.id));
      onDone(saved.publish_at, schedule ? `Programada para el ${dayLabel(date)} a las ${time}.` : "Quedó como borrador.");
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const places = postPlaces({ to_instagram: instagram, to_facebook: facebook });
  const Icon = video ? Video : ImageIcon;

  return (
    <div className="space-y-4">
      <div>
        <Button variant="ghost" className="-ml-2 h-11 px-2 text-primary" onClick={onBack} disabled={busy !== null}>
          <ChevronLeft className="h-4 w-4" /> {backLabel}
        </Button>
        <h2 className="text-2xl font-bold text-foreground">{post ? "Editar publicación" : "Nueva publicación"}</h2>
        {post?.status === "scheduled" && <p className="mt-1 text-sm text-muted-foreground">Si la guardas como borrador, deja de estar programada.</p>}
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 space-y-4">
          <Section title="Dónde" hint="Puedes elegir los dos.">
            <div className="grid grid-cols-2 gap-2.5">
              <Toggle on={instagram} onClick={() => setInstagram(!instagram)} label="Instagram" />
              <Toggle on={facebook} onClick={() => setFacebook(!facebook)} label="Facebook" />
            </div>
          </Section>

          <Section title="Contenido" hint="Lo que se publica en tu perfil.">
            <div className="grid grid-cols-[1.4fr_1fr_1fr] gap-2">
              {(Object.keys(FORMATS) as Format[]).map((f) => (
                <Toggle key={f} on={format === f} onClick={() => chooseFormat(f)} label={FORMATS[f].label} />
              ))}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept={video ? "video/mp4,video/quicktime" : "image/*"}
              className="hidden"
              aria-label={video ? "Video del reel" : "Imagen de la publicación"}
              onChange={(e) => {
                chooseFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="h-11 flex-1 border-dashed" disabled={busy !== null} onClick={() => fileRef.current?.click()}>
                {busy === "file" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                {video ? (shown ? "Cambiar video" : "Elegir video") : "Cambiar imagen"}
              </Button>
              {shown && !video && (
                <Button
                  variant="outline"
                  className="h-11 flex-1"
                  onClick={() => {
                    setFile(null);
                    setOriginal(null);
                    setStored(null);
                  }}
                >
                  Usar el diseño de la marca
                </Button>
              )}
            </div>
            {!shown && !video && (
              <Field label="Titular de la imagen">
                <input className={inputClass} maxLength={HEADLINE_MAX} value={headline} onChange={(e) => setHeadline(e.target.value)} />
              </Field>
            )}
            {format !== "story" && (
              <div>
                <Field label="Texto">
                  <textarea
                    className={cn(inputClass, "h-auto resize-y py-2.5 leading-normal")}
                    rows={4}
                    maxLength={CAPTION_MAX}
                    value={caption}
                    onChange={(e) => setCaption(e.target.value)}
                  />
                </Field>
                <p className="mt-1.5 text-sm text-muted-foreground">
                  {caption.length} de {CAPTION_MAX.toLocaleString("es-EC")} caracteres
                </p>
              </div>
            )}
          </Section>

          <Section title="Fecha y hora" hint="Hora de Ecuador.">
            <div className="grid grid-cols-2 gap-3">
              <Field label="Día">
                <input type="date" className={cn(inputClass, "appearance-none")} min={today} value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field label="Hora">
                <input type="time" className={cn(inputClass, "appearance-none")} value={time} onChange={(e) => setTime(e.target.value)} />
              </Field>
            </div>
          </Section>
        </div>

        <div className="min-w-0 space-y-4">
          <section aria-label="Vista previa" className="overflow-hidden rounded-xl border border-border bg-card">
            <p className="px-4 pb-2 pt-3.5 text-sm font-semibold text-muted-foreground">Así se vería</p>
            <div className="px-4 pb-3">
              <p className="font-semibold text-foreground">{BRAND.name}</p>
              <p className="text-xs text-muted-foreground">
                {FORMATS[format].label}
                {places && ` · ${places}`}
              </p>
            </div>
            {video ? (
              shown ? (
                <video src={shown} controls playsInline className="aspect-[9/16] w-full bg-black" />
              ) : (
                <div className="flex aspect-[9/16] w-full items-center justify-center bg-muted text-sm text-muted-foreground">Elige un video vertical</div>
              )
            ) : shown ? (
              // eslint-disable-next-line @next/next/no-img-element -- local preview or public storage URL
              <img src={shown} alt="Imagen elegida para la publicación" className="w-full object-cover" style={{ aspectRatio: `${AD_SIZE} / ${height}` }} />
            ) : (
              <canvas
                ref={canvasRef}
                width={AD_SIZE}
                height={height}
                role="img"
                aria-label={`Diseño de la marca: ${headline}`}
                className="w-full"
                style={{ aspectRatio: `${AD_SIZE} / ${height}` }}
              />
            )}
            {format !== "story" && <p className="whitespace-pre-line p-4 text-[15px] text-foreground [overflow-wrap:anywhere]">{caption}</p>}
          </section>

          <section aria-label="Resumen" className="space-y-3 rounded-xl border border-border bg-card p-4">
            <h3 className="text-lg font-bold text-foreground">Antes de programar</h3>
            <p className="text-[15px] text-foreground">
              {!places
                ? "Elige dónde se publica."
                : date && time
                  ? `${FORMATS[format].label} en ${places}, el ${dayLabel(date)} a las ${time}.`
                  : "Falta el día o la hora."}
            </p>
            {error && (
              <p role="alert" className="font-medium text-red-700 dark:text-red-400">
                {error}
              </p>
            )}
            <Button className="h-11 w-full" disabled={busy !== null} onClick={() => submit(true)}>
              {busy === "schedule" && <Loader2 className="h-4 w-4 animate-spin" />}
              Programar
            </Button>
            <Button variant="outline" className="h-11 w-full" disabled={busy !== null} onClick={() => submit(false)}>
              {busy === "draft" && <Loader2 className="h-4 w-4 animate-spin" />}
              Guardar borrador
            </Button>
            <p className="text-sm text-muted-foreground">Se publica sola a esa hora. Puedes cambiarla o quitarla antes.</p>
          </section>
        </div>
      </div>
    </div>
  );
}

function Toggle({ on, onClick, label }: { on: boolean; onClick: () => void; label: string }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        "min-h-12 min-w-0 rounded-xl border-2 px-1 py-2.5 text-center text-[15px] font-semibold text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        on ? "border-primary bg-primary-soft" : "border-border",
      )}
    >
      {label}
    </button>
  );
}
