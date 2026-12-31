import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/automations/admin-client";
import { PROSPECT_BRAND } from "@/lib/operaciones/prospectos-marca";
import { checkRateLimit, getClientIp, rateLimitResponse } from "@/lib/rate-limit";
import { optOutByToken } from "@/lib/workcare/baja";

/**
 * Opt-out: the button of /baja/{token} and the one-click button that mail apps
 * show (RFC 8058). Only POST: link scanners open every link with GET.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!PROSPECT_BRAND.company) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const limit = checkRateLimit(`baja:${getClientIp(request)}`, { limit: 30, windowMs: 60_000 });
  if (!limit.success) return rateLimitResponse(limit);
  try {
    const found = await optOutByToken(supabaseAdmin(), (await params).token);
    return found ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Este enlace no es válido." }, { status: 404 });
  } catch (err) {
    console.error("[workcare] baja", err);
    return NextResponse.json({ error: "No se pudo guardar. Inténtalo otra vez." }, { status: 500 });
  }
}

/** Someone who opens the one-click address by hand goes to the page with the button. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  return NextResponse.redirect(new URL(`/baja/${encodeURIComponent((await params).token)}`, process.env.NEXT_PUBLIC_SITE_URL || request.url), 303);
}
