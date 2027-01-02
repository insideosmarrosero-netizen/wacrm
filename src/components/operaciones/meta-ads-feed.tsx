"use client";

import { useEffect, useState } from "react";
import { Copy, Play } from "lucide-react";
import { MEDIA_BUCKET, PLAN_COLUMNS, fmtUsd, monthBar, monthName, planDays, shortDate, type Plan } from "@/lib/operaciones/meta-ads-plan";
import { FORMATS, SOCIAL_BUCKET, dayLabel, feedOrder, missingFile, postFiles, postThumb, postTitle, toEcuadorLocal, type Post } from "@/lib/operaciones/social-posts";
import { createClient } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { ErrorNote } from "./shared";

const fileUrl = (bucket: string, path: string) => createClient().storage.from(bucket).getPublicUrl(path).data.publicUrl;

interface Props {
  accountId: string;
  month: string;
  today: string;
  posts: Post[];
  /** When the posts were read; the campaigns are read again with them. */
  readAt: Date;
  /** Short text and colours of each post's state, shared with the calendar. */
  badge: (post: Post) => { label: string; tone: string };
  onOpen: (post: Post) => void;
}

/** The month as it will look on the profile, newest first, and the paid campaigns beside it. */
export function SocialFeed({ accountId, month, today, posts, readAt, badge, onOpen }: Props) {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    createClient()
      .from("meta_ads_plans")
      .select(PLAN_COLUMNS)
      .eq("account_id", accountId)
      .order("starts_on")
      .then(({ data, error: dbError }) => {
        if (!current) return;
        setError(dbError ? `No se pudieron leer las campañas: ${dbError.message}` : null);
        setPlans((data ?? []) as unknown as Plan[]);
      });
    return () => {
      current = false;
    };
  }, [accountId, readAt]);

  const tiles = feedOrder(posts);
  const paid = plans.filter((p) => monthBar(p, month));

  return (
    <div className="space-y-4">
      <section aria-label="Cuadrícula del perfil" className="rounded-xl border border-border bg-card p-3">
        <h3 className="text-lg font-bold text-foreground">Publicaciones del perfil</h3>
        <p className="mb-3 text-sm text-muted-foreground">Lo más nuevo queda arriba, como en Instagram. No tienen costo.</p>
        {!tiles.length && <p className="pb-4 text-sm text-muted-foreground">No hay publicaciones en {monthName(month, today)}.</p>}
        <ul className="grid max-w-3xl grid-cols-3 gap-x-2 gap-y-4 sm:gap-x-4">
          {tiles.map((post) => {
            const thumb = postThumb(post);
            const missing = post.status === "draft" && !postFiles(post).length ? missingFile(post.format) : null;
            const { label, tone } = badge(post);
            const Icon = post.format === "carousel" ? Copy : FORMATS[post.format].video ? Play : null;
            return (
              <li key={post.id} className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpen(post)}
                  aria-label={`${dayLabel(toEcuadorLocal(post.publish_at).slice(0, 10))}, ${postTitle(post)}`}
                  className="block w-full text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <span className={cn("relative block aspect-[3/4] overflow-hidden rounded-lg bg-muted", missing && "outline-2 -outline-offset-2 outline-dashed outline-[#a84300]")}>
                    {thumb ? (
                      // eslint-disable-next-line @next/next/no-img-element -- public storage URL
                      <img src={fileUrl(SOCIAL_BUCKET, thumb)} alt="" loading="lazy" className="h-full w-full object-cover" />
                    ) : (
                      <span className="line-clamp-6 p-2 text-sm font-semibold text-foreground">{post.headline || postTitle(post)}</span>
                    )}
                    {Icon && (
                      <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1.5 text-white">
                        <Icon className="h-3.5 w-3.5" />
                      </span>
                    )}
                  </span>
                  <span className="mt-1.5 block font-semibold text-foreground">{dayLabel(toEcuadorLocal(post.publish_at).slice(0, 10))}</span>
                  <span className="line-clamp-2 text-sm text-muted-foreground max-sm:hidden">{postTitle(post)}</span>
                  <span className={cn("mt-1 inline-block rounded-full px-2 py-0.5 text-xs font-medium", tone)}>{label}</span>
                  {missing && <span className="mt-1 block text-sm font-medium text-[#a84300] dark:text-orange-300">{missing}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      <section aria-label="Campañas pagadas" className="rounded-xl border border-border bg-primary-soft p-3">
        <h3 className="text-lg font-bold text-foreground">Campañas pagadas</h3>
        <p className="mb-3 text-sm text-muted-foreground">Aparecen como publicidad y no ocupan un lugar en el perfil. Se abren en Planificar.</p>
        {error && <ErrorNote text={error} />}
        {!error && !paid.length && <p className="pb-2 text-sm text-muted-foreground">No hay campañas en {monthName(month, today)}.</p>}
        <ul className="grid gap-3 sm:grid-cols-2">
          {paid.map((p) => (
            <li key={p.id} className="flex gap-3 rounded-lg bg-card p-3">
              {p.image_path && (
                // eslint-disable-next-line @next/next/no-img-element -- public storage URL
                <img src={fileUrl(MEDIA_BUCKET, p.image_path)} alt="" loading="lazy" className="w-24 shrink-0 self-start rounded-md" />
              )}
              <div className="min-w-0 text-sm">
                <p className="text-base font-semibold text-foreground [overflow-wrap:anywhere]">{p.name}</p>
                <p className="text-foreground">{p.headline}</p>
                <p className="mt-1 text-muted-foreground">
                  {shortDate(p.starts_on)} al {shortDate(p.ends_on)}
                </p>
                <p className="text-muted-foreground">
                  {p.total_cap_cents ? `Hasta ${fmtUsd(p.total_cap_cents)}` : `${fmtUsd(p.daily_budget_cents * planDays(p.starts_on, p.ends_on))} previstos`}
                </p>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
