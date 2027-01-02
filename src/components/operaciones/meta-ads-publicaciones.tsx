"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck, ChevronLeft, ChevronRight, Plus, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/hooks/use-auth";
import { hasMinRole } from "@/lib/auth/roles";
import { addMonths, ecuadorToday, monthName } from "@/lib/operaciones/meta-ads-plan";
import {
  FORMATS,
  POST_COLUMNS,
  dayLabel,
  isLate,
  isPartlyPublished,
  monthGrid,
  monthRange,
  postFiles,
  postPlaces,
  postProblem,
  postTitle,
  toEcuadorLocal,
  type Post,
  type PostStatus,
} from "@/lib/operaciones/social-posts";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { SocialPostForm } from "./meta-ads-post-form";
import { SocialFeed } from "./meta-ads-feed";
import { importCalendar } from "./meta-ads-import";
import { ErrorNote } from "./shared";

const LABEL: Record<PostStatus, string> = {
  published: "Publicada",
  scheduled: "Programada",
  publishing: "Publicando",
  draft: "Borrador",
  error: "No salió completa",
};

const TONE: Record<PostStatus, string> = {
  published: "border border-primary bg-primary text-primary-foreground",
  scheduled: "border border-primary bg-[#bfe9ab] text-[#165c27] dark:bg-primary/40 dark:text-foreground",
  publishing: "border border-primary bg-primary/20 text-foreground",
  draft: "border border-dashed border-muted-foreground bg-card text-muted-foreground",
  error: "border border-red-600 bg-card text-red-700 dark:text-red-400",
};

const LEGEND: PostStatus[] = ["published", "scheduled", "draft"];
const isEditable = (p: Post) => (p.status === "draft" || p.status === "scheduled" || p.status === "error") && !isPartlyPublished(p);
const REFRESH_MS = 30_000;

type View = "feed" | "calendar";
const VIEWS: [View, string][] = [
  ["feed", "Cuadrícula"],
  ["calendar", "Calendario"],
];

type Entry = { post: Post; date: string; time: string };

/** Instagram and Facebook posts: month calendar, timeline and the form that schedules them. */
export function SocialPlanner() {
  const { accountId, accountRole } = useAuth();
  const canManage = !!accountRole && hasMinRole(accountRole, "admin");
  const today = ecuadorToday();
  const [month, setMonth] = useState(() => today.slice(0, 7));
  const [day, setDay] = useState<string | null>(null);
  const [posts, setPosts] = useState<Post[] | null>(null);
  /** When the list was read; decides which posts are overdue. */
  const [readAt, setReadAt] = useState(() => new Date());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState<Post | "new" | null>(null);
  const [view, setView] = useState<View>("feed");

  /** What a load or a bulk schedule is doing now. */
  const [working, setWorking] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    if (!accountId) return;
    const { from, to } = monthRange(month);
    const { data, error: dbError } = await createClient()
      .from("social_posts")
      .select(POST_COLUMNS)
      .eq("account_id", accountId)
      .gte("publish_at", from)
      .lt("publish_at", to)
      .order("publish_at");
    setError(dbError ? `No se pudieron leer las publicaciones: ${dbError.message}` : null);
    setPosts((data ?? []) as unknown as Post[]);
    setReadAt(new Date());
  }, [accountId, month]);

  useEffect(() => {
    const start = async () => {
      await load();
    };
    start();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const entries = useMemo<Entry[]>(
    () =>
      (posts ?? []).map((post) => {
        const [date, time] = toEcuadorLocal(post.publish_at).split("T");
        return { post, date, time };
      }),
    [posts],
  );

  const act = async (post: Post, path: string, method: string, failed: string) => {
    const res = await fetch(`/api/meta-ads/publicaciones/${post.id}${path}`, { method }).catch(() => null);
    if (!res?.ok) {
      const body = await res?.json().catch(() => null);
      toast.error(body?.error || failed);
    }
    load();
    return !!res?.ok;
  };

  const remove = (post: Post) => {
    const kept = isPartlyPublished(post) ? " Lo que ya salió sigue en Meta." : "";
    if (window.confirm(`¿Quitar "${postTitle(post)}" del calendario?${kept}`)) act(post, "", "DELETE", "No se pudo quitar la publicación.");
  };

  const loadFile = async (file: File | undefined) => {
    if (!file || !accountId || working) return;
    setNotice(null);
    setWorking("Leyendo el archivo…");
    try {
      const r = await importCalendar(file, accountId, setWorking);
      const loaded = [
        r.posts && `${r.posts} ${r.posts === 1 ? "publicación" : "publicaciones"}`,
        r.plans && `${r.plans} ${r.plans === 1 ? "campaña, en Planificar" : "campañas, en Planificar"}`,
      ].filter(Boolean);
      const skipped = r.skipped ? ` ${r.skipped === 1 ? "Una ya estaba" : `${r.skipped} ya estaban`} en el CRM.` : "";
      setNotice((loaded.length ? `Quedaron como borrador: ${loaded.join(" y ")}.` : "No había nada nuevo que cargar.") + skipped);
      if (r.first) goTo(toEcuadorLocal(r.first).slice(0, 7));
    } catch (e) {
      toast.error(`${e instanceof Error ? e.message : String(e)} Puedes cargar el archivo otra vez: no se repite lo que ya entró.`);
    } finally {
      setWorking(null);
      load();
    }
  };

  const scheduleDrafts = async (drafts: Entry[]) => {
    const list = drafts.map((e) => `${dayLabel(e.date)}, ${e.time}: ${postTitle(e.post)}`).join("\n");
    if (!window.confirm(`Estas publicaciones saldrán solas en su fecha:\n\n${list}\n\n¿Programarlas?`)) return;
    setNotice(null);
    let done = 0;
    for (const { post } of drafts) {
      setWorking(`Programando ${done + 1} de ${drafts.length}…`);
      const res = await fetch(`/api/meta-ads/publicaciones/${post.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...post, programar: true }),
      }).catch(() => null);
      if (!res?.ok) {
        const body = await res?.json().catch(() => null);
        toast.error(`${postTitle(post)}: ${body?.error || "no se pudo programar."}`);
        break;
      }
      done++;
    }
    setWorking(null);
    if (done) setNotice(`${done} ${done === 1 ? "publicación programada" : "publicaciones programadas"}.`);
    load();
  };

  const open = (post: Post) => {
    setNotice(null);
    setEditing(post);
  };

  const goTo = (next: string) => {
    setMonth(next);
    setDay(null);
    setPosts(null);
  };

  const title = `Publicaciones de ${monthName(month, today)}`;

  if (editing) {
    return (
      <SocialPostForm
        post={editing === "new" ? null : editing}
        today={today}
        day={day}
        backLabel={title}
        onBack={() => {
          setEditing(null);
          load();
        }}
        onDone={(publishAt, message) => {
          setEditing(null);
          setNotice(message);
          setDay(null);
          setMonth(toEcuadorLocal(publishAt).slice(0, 7));
          load();
        }}
      />
    );
  }

  const next = entries.find((e) => e.post.status === "scheduled" && Date.parse(e.post.publish_at) > readAt.getTime());
  const late = entries.some((e) => isLate(e.post, readAt));
  const ready = entries.filter((e) => e.post.status === "draft" && postFiles(e.post).length > 0 && Date.parse(e.post.publish_at) > readAt.getTime());
  const shown = day ? entries.filter((e) => e.date === day) : entries;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-1">
            <h2 className="text-2xl font-bold text-foreground">{title}</h2>
            <Button variant="ghost" size="icon" className="h-11 w-9 shrink-0" aria-label="Mes anterior" onClick={() => goTo(addMonths(month, -1))}>
              <ChevronLeft className="h-5 w-5" />
            </Button>
            <Button variant="ghost" size="icon" className="h-11 w-9 shrink-0" aria-label="Mes siguiente" onClick={() => goTo(addMonths(month, 1))}>
              <ChevronRight className="h-5 w-5" />
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">
            {posts ? `${entries.length} ${entries.length === 1 ? "publicación" : "publicaciones"}` : "Cargando…"}
            {next && ` · próxima: ${dayLabel(next.date)} a las ${next.time}`}
          </p>
        </div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={importRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              aria-label="Archivo del calendario"
              onChange={(e) => {
                loadFile(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
            <Button variant="outline" className="h-11 px-4" disabled={working !== null} onClick={() => importRef.current?.click()}>
              <Upload className="h-4 w-4" /> Cargar calendario
            </Button>
            {ready.length > 1 && (
              <Button variant="outline" className="h-11 px-4" disabled={working !== null} onClick={() => scheduleDrafts(ready)}>
                <CalendarCheck className="h-4 w-4" /> Programar {ready.length} borradores
              </Button>
            )}
            <Button
              className="h-11 px-4"
              disabled={working !== null}
              onClick={() => {
                setNotice(null);
                setEditing("new");
              }}
            >
              <Plus className="h-4 w-4" /> Nueva publicación
            </Button>
          </div>
        )}
      </div>

      {working && (
        <div role="status" className="rounded-xl bg-muted p-3 text-sm font-medium text-foreground">
          {working}
        </div>
      )}

      {notice && (
        <div role="status" className="rounded-xl bg-primary-soft p-3 text-sm font-medium text-foreground">
          {notice}
        </div>
      )}
      {error && <ErrorNote text={error} />}
      {late && <ErrorNote text="Hay publicaciones que ya debían salir. El reloj del CRM no está funcionando: revisa la llamada por minuto del servidor." />}

      <div className="inline-flex rounded-lg border border-border p-0.5" role="group" aria-label="Vista">
        {VIEWS.map(([v, label]) => (
          <Button
            key={v}
            variant={view === v ? "default" : "ghost"}
            className="h-10 px-4"
            aria-pressed={view === v}
            onClick={() => {
              setView(v);
              setDay(null);
            }}
          >
            {label}
          </Button>
        ))}
      </div>

      {view === "feed" ? (
        posts &&
        accountId && (
          <SocialFeed
            accountId={accountId}
            month={month}
            today={today}
            posts={posts}
            readAt={readAt}
            badge={(p) => ({ label: LABEL[p.status], tone: TONE[p.status] })}
            onOpen={(p) => (canManage && isEditable(p) ? open(p) : setDay(toEcuadorLocal(p.publish_at).slice(0, 10)))}
          />
        )
      ) : (
        <section aria-label="Calendario de publicaciones" className="rounded-xl border border-border bg-card p-3">
          <div className="grid grid-cols-7 gap-1 pb-1 text-xs text-muted-foreground" aria-hidden="true">
            {["L", "M", "X", "J", "V", "S", "D"].map((d) => (
              <span key={d} className="pl-1.5">
                {d}
              </span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-1">
            {monthGrid(month).map((date, i) => {
              if (!date) return <span key={`empty-${i}`} />;
              const items = entries.filter((e) => e.date === date);
              return (
                <button
                  key={date}
                  type="button"
                  aria-label={`${dayLabel(date)}, ${items.length} ${items.length === 1 ? "publicación" : "publicaciones"}`}
                  aria-pressed={day === date}
                  onClick={() => setDay(day === date ? null : date)}
                  className={cn(
                    "flex min-h-14 min-w-0 flex-col gap-1 rounded-lg border-2 bg-muted p-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 lg:min-h-26",
                    day === date ? "border-primary" : date === today ? "border-[#7ed957]" : "border-transparent",
                  )}
                >
                  <span className={cn("text-sm text-foreground", date === today && "font-bold")}>{Number(date.slice(8))}</span>
                  {items.map(({ post, time }) => (
                    <span key={post.id} className={cn("block h-2.5 w-full overflow-hidden rounded lg:h-auto lg:px-1.5 lg:py-0.5", TONE[post.status])}>
                      <span className="line-clamp-3 text-xs [overflow-wrap:anywhere] max-lg:hidden">
                        {time} {postTitle(post)}
                      </span>
                    </span>
                  ))}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted-foreground">
            {LEGEND.map((s) => (
              <span key={s} className="inline-flex items-center gap-1.5">
                <span className={cn("h-2.5 w-4.5 rounded", TONE[s])} />
                {LABEL[s]}
              </span>
            ))}
          </div>
        </section>
      )}

      <section aria-label="Cronograma" className="rounded-xl border border-border bg-card px-4 pb-2 pt-1">
        <div className="flex min-h-12 items-center justify-between gap-3">
          <h3 className="text-lg font-bold text-foreground">{day ? `Cronograma · ${dayLabel(day)}` : "Cronograma"}</h3>
          {day && (
            <Button variant="ghost" className="h-11 px-1 text-primary" onClick={() => setDay(null)}>
              Ver todo el mes
            </Button>
          )}
        </div>
        {posts && !shown.length && (
          <p className="pb-4 text-sm text-muted-foreground">{day ? "No hay publicaciones este día." : `No hay publicaciones en ${monthName(month, today)}.`}</p>
        )}
        <ul className="divide-y divide-border">
          {shown.map(({ post, date, time }) => {
            const problem = postProblem(post);
            const pending = post.status === "draft" || post.status === "scheduled" || post.status === "error";
            return (
              <li key={post.id} className="flex gap-3 py-3">
                <div className="w-16 shrink-0 tabular-nums">
                  <p className="font-semibold text-foreground">{dayLabel(date)}</p>
                  <p className="text-sm text-muted-foreground">{time}</p>
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-foreground [overflow-wrap:anywhere]">{postTitle(post)}</p>
                  <p className="text-sm text-muted-foreground">
                    {FORMATS[post.format].label} · {postPlaces(post)}
                  </p>
                  <span className={cn("mt-1.5 inline-block rounded-full px-2.5 py-0.5 text-xs font-medium", TONE[post.status])}>{LABEL[post.status]}</span>
                  {problem && <p className="mt-1.5 text-sm text-red-700 dark:text-red-400">{problem}</p>}
                  {post.fb_cover_error && (
                    <p className="mt-1.5 text-sm text-muted-foreground">En Facebook salió con un cuadro del video como portada. {post.fb_cover_error} Puedes ponerla a mano en Facebook.</p>
                  )}
                  {canManage && pending && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {!isPartlyPublished(post) && (
                        <Button
                          variant="outline"
                          className="h-9"
                          aria-label={`Abrir ${postTitle(post)}`}
                          onClick={() => open(post)}
                        >
                          Abrir
                        </Button>
                      )}
                      {post.status === "error" && (
                        <Button
                          variant="outline"
                          className="h-9"
                          onClick={async () => {
                            if (!window.confirm("¿Publicar ahora donde no salió?")) return;
                            if (await act(post, "/reintentar", "POST", "No se pudo reintentar.")) setNotice("Se está publicando. El resultado aparece aquí en unos minutos.");
                          }}
                        >
                          Publicar ahora
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" className="h-9 w-9" aria-label={`Quitar ${postTitle(post)}`} onClick={() => remove(post)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      <p className="text-sm text-muted-foreground">Estas publicaciones salen en tu perfil y no tienen costo. Los anuncios pagados están en Planificar.</p>
    </div>
  );
}
