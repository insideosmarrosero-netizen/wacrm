"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, ImageIcon, Loader2, Video, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { BRAND } from "@/lib/brand";
import { SERVICES, addDays } from "@/lib/operaciones/meta-ads-plan";
import {
  CAPTION_MAX,
  FORMATS,
  HEADLINE_MAX,
  SLIDES_MAX,
  SOCIAL_BUCKET,
  VIDEO_MAX_BYTES,
  dayLabel,
  localToIso,
  missingFile,
  parsePost,
  postFiles,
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

/** A carousel image: `path` once it is in storage, `file` until then. */
type Slide = { key: string; url: string; path?: string; file?: File };

const publicUrl = (path: string) => createClient().storage.from(SOCIAL_BUCKET).getPublicUrl(path).data.publicUrl;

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
  const [ai, setAi] = useState(post?.ai_generated ?? false);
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
  /** Cover of a reel: in storage, or just chosen. */
  const [coverPath, setCoverPath] = useState(post?.cover_path ?? null);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [slides, setSlides] = useState<Slide[]>(() => (post?.media_paths ?? []).map((path) => ({ key: path, url: publicUrl(path), path })));
  const [busy, setBusy] = useState<"draft" | "schedule" | "file" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const coverRef = useRef<HTMLInputElement>(null);

  const { video, height } = FORMATS[format];
  const carousel = format === "carousel";
  const fileUrl = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
  useEffect(() => () => void (fileUrl && URL.revokeObjectURL(fileUrl)), [fileUrl]);
  const shown = fileUrl ?? (stored ? publicUrl(stored) : null);

  const coverFileUrl = useMemo(() => (coverFile ? URL.createObjectURL(coverFile) : null), [coverFile]);
  useEffect(() => () => void (coverFileUrl && URL.revokeObjectURL(coverFileUrl)), [coverFileUrl]);
  const cover = coverFileUrl ?? (coverPath ? publicUrl(coverPath) : null);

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

  const chooseCover = async (chosen: File | undefined) => {
    if (!chosen) return;
    setError(null);
    setBusy("file");
    try {
      setCoverFile(await photoToAd(chosen, height));
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  const addSlides = async (chosen: File[]) => {
    if (!chosen.length) return;
    setError(null);
    setBusy("file");
    try {
      const made: Slide[] = [];
      for (const f of chosen) {
        const jpeg = await photoToAd(f, height);
        const url = URL.createObjectURL(jpeg);
        made.push({ key: url, url, file: jpeg });
      }
      const all = [...slides, ...made];
      setSlides(all.slice(0, SLIDES_MAX));
      if (all.length > SLIDES_MAX) setError(`El carrusel puede tener hasta ${SLIDES_MAX} imágenes. Quedaron las primeras.`);
    } catch (e) {
      setError(message(e));
    } finally {
      setBusy(null);
    }
  };

  /** Moves a slide one place earlier or later. */
  const moveSlide = (from: number, to: number) => {
    const next = [...slides];
    next.splice(to, 0, ...next.splice(from, 1));
    setSlides(next);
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
      headline: video || carousel ? "" : headline,
      media_path: carousel ? null : stored,
      media_paths: carousel ? slides.flatMap((s) => s.path ?? []) : [],
      cover_path: video ? coverPath : null,
      custom_media: !carousel && !!stored,
      ai_generated: ai,
      publish_at: localToIso(date, time) ?? "",
    };
    // A file chosen but not uploaded yet counts as one, so the artwork headline is not asked for.
    const checked = parsePost(file && !carousel && !input.headline ? { ...input, headline: "·" } : input, accountId);
    let problem = checked.ok ? (schedule ? scheduleProblem(checked.post, new Date()) : null) : checked.error;
    if (!problem && schedule && video && !file && !stored) problem = missingFile(format);
    if (!problem && schedule && carousel && !postFiles({ format, media_path: null, media_paths: slides.map((s) => s.key) }).length) problem = missingFile(format);
    if (!checked.ok || problem) {
      setError(problem);
      return;
    }
    setError(null);
    setBusy(schedule ? "schedule" : "draft");
    try {
      const saved = { ...checked.post, headline: input.headline.trim() };
      if (carousel) {
        // Kept as each one goes up, so a retry does not upload it again.
        const done = [...slides];
        for (const [i, slide] of done.entries()) {
          if (slide.path || !slide.file) continue;
          done[i] = { ...slide, path: (await uploadAccountMedia(SOCIAL_BUCKET, slide.file)).path };
          setSlides([...done]);
        }
        saved.media_paths = done.flatMap((s) => s.path ?? []);
      } else if (file) {
        saved.media_path = (await uploadAccountMedia(SOCIAL_BUCKET, file)).path;
        saved.custom_media = true;
        setStored(saved.media_path);
        setFile(null);
      } else if (!stored && schedule) {
        const canvas = document.createElement("canvas");
        await drawArtwork(canvas, saved.headline, height);
        saved.media_path = (await uploadAccountMedia(SOCIAL_BUCKET, await toJpeg(canvas))).path;
      }
      if (video && coverFile) {
        saved.cover_path = (await uploadAccountMedia(SOCIAL_BUCKET, coverFile)).path;
        setCoverPath(saved.cover_path);
        setCoverFile(null);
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
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(Object.keys(FORMATS) as Format[]).map((f) => (
                <Toggle key={f} on={format === f} onClick={() => chooseFormat(f)} label={FORMATS[f].label} />
              ))}
            </div>
            <input
              ref={fileRef}
              type="file"
              multiple={carousel}
              accept={video ? "video/mp4,video/quicktime" : "image/*"}
              className="hidden"
              aria-label={video ? "Video del reel" : "Imagen de la publicación"}
              onChange={(e) => {
                const files = Array.from(e.target.files ?? []);
                if (carousel) addSlides(files);
                else chooseFile(files[0]);
                e.target.value = "";
              }}
            />
            {carousel && slides.length > 0 && (
              <ol className="grid grid-cols-3 gap-2 sm:grid-cols-5" aria-label="Imágenes del carrusel, en orden">
                {slides.map((s, i) => (
                  <li key={s.key} className="min-w-0 overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element -- local preview or public storage URL */}
                    <img src={s.url} alt={`Imagen ${i + 1}`} className="aspect-[4/5] w-full object-cover" />
                    <div className="grid grid-cols-3">
                      <SlideButton label={`Mover la imagen ${i + 1} antes`} disabled={busy !== null || i === 0} onClick={() => moveSlide(i, i - 1)}>
                        <ChevronLeft className="h-4 w-4" />
                      </SlideButton>
                      <SlideButton label={`Quitar la imagen ${i + 1}`} disabled={busy !== null} onClick={() => setSlides(slides.filter((x) => x !== s))}>
                        <X className="h-4 w-4" />
                      </SlideButton>
                      <SlideButton label={`Mover la imagen ${i + 1} después`} disabled={busy !== null || i === slides.length - 1} onClick={() => moveSlide(i, i + 1)}>
                        <ChevronRight className="h-4 w-4" />
                      </SlideButton>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" className="h-11 flex-1 border-dashed" disabled={busy !== null || (carousel && slides.length >= SLIDES_MAX)} onClick={() => fileRef.current?.click()}>
                {busy === "file" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Icon className="h-4 w-4" />}
                {carousel ? "Agregar imágenes" : video ? (shown ? "Cambiar video" : "Elegir video") : "Cambiar imagen"}
              </Button>
              {shown && !video && !carousel && (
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
            {video && (
              <div className="space-y-2">
                <input
                  ref={coverRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  aria-label="Portada del reel"
                  onChange={(e) => {
                    chooseCover(e.target.files?.[0]);
                    e.target.value = "";
                  }}
                />
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" className="h-11 flex-1 border-dashed" disabled={busy !== null} onClick={() => coverRef.current?.click()}>
                    <ImageIcon className="h-4 w-4" /> {cover ? "Cambiar portada" : "Elegir portada"}
                  </Button>
                  {cover && (
                    <Button
                      variant="outline"
                      className="h-11 flex-1"
                      disabled={busy !== null}
                      onClick={() => {
                        setCoverFile(null);
                        setCoverPath(null);
                      }}
                    >
                      Quitar portada
                    </Button>
                  )}
                </div>
                <p className="text-sm text-muted-foreground">Se ve solo en el perfil. El video empieza sin ella.</p>
              </div>
            )}
            {!shown && !video && !carousel && (
              <Field label="Titular de la imagen">
                <input className={inputClass} maxLength={HEADLINE_MAX} value={headline} onChange={(e) => setHeadline(e.target.value)} />
              </Field>
            )}
            <label className="flex min-h-11 items-start gap-3 rounded-lg bg-muted px-3.5 py-3">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-primary" checked={ai} onChange={(e) => setAi(e.target.checked)} />
              <span className="min-w-0">
                <span className="block text-[15px] font-semibold text-foreground">Hecho con IA</span>
                <span className="block text-sm text-muted-foreground">
                  Márcalo si lleva personas o escenas realistas creadas con IA. Meta muestra su etiqueta; sin ella, Instagram deja de recomendar la publicación.
                  {format === "story" && facebook && " En las historias de Facebook hay que ponerla a mano."}
                </span>
              </span>
            </label>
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
            {carousel ? (
              slides.length ? (
                <div className="flex snap-x snap-mandatory overflow-x-auto" tabIndex={0} role="group" aria-label="Carrusel">
                  {slides.map((s, i) => (
                    // eslint-disable-next-line @next/next/no-img-element -- local preview or public storage URL
                    <img key={s.key} src={s.url} alt={`Imagen ${i + 1} de ${slides.length}`} className="aspect-[4/5] w-full shrink-0 snap-center object-cover" />
                  ))}
                </div>
              ) : (
                <div className="flex aspect-[4/5] w-full items-center justify-center bg-muted text-sm text-muted-foreground">Agrega de 2 a 10 imágenes</div>
              )
            ) : video ? (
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
            {video && cover && (
              <div className="flex items-center gap-3 border-b border-border p-4">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview or public storage URL */}
                <img src={cover} alt="Portada del reel" className="aspect-[3/4] w-24 shrink-0 rounded-md object-cover" />
                <p className="text-sm text-muted-foreground">Así se ve la portada en la cuadrícula del perfil de Instagram.</p>
              </div>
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

function SlideButton({ label, disabled, onClick, children }: { label: string; disabled: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className="flex h-11 items-center justify-center text-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-30"
    >
      {children}
    </button>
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
