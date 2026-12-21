import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { astraPipeline, loadAstraSettings, sendAstraEmail } from '@/lib/demos/astra-mail'
import type { AstraEmailKind } from '@/lib/demos/astra-emails'
import { checkRateLimit, rateLimitResponse } from '@/lib/rate-limit'

/**
 * GET  /api/astra/correos?deal_id=…   correos ASTRA de un negocio (si es del pipeline ASTRA PACS)
 * POST /api/astra/correos              envía a mano un correo de etapa
 *   body: { deal_id, kind: primer_contacto | post_demo | implementacion | bienvenida }
 */
const MANUAL: AstraEmailKind[] = ['primer_contacto', 'post_demo', 'implementacion', 'bienvenida']

async function loadDeal(accountId: string, dealId: string) {
  const db = supabaseAdmin()
  const { data: deal } = await db
    .from('deals')
    .select('id, pipeline_id, contact_id, contacts(id, name, email, company)')
    .eq('id', dealId)
    .eq('account_id', accountId)
    .maybeSingle()
  return { db, deal: deal as unknown as { id: string; pipeline_id: string; contact_id: string | null; contacts: { id: string; name: string | null; email: string | null; company: string | null } | null } | null }
}

export async function GET(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const dealId = new URL(request.url).searchParams.get('deal_id') || ''
  const { db, deal } = await loadDeal(ctx.accountId, dealId)
  if (!deal) return NextResponse.json({ astra: false })
  const pipe = await astraPipeline(db, ctx.accountId)
  if (!pipe || pipe.id !== deal.pipeline_id) return NextResponse.json({ astra: false })
  const settings = await loadAstraSettings(db, ctx.accountId)
  const filters = [`deal_id.eq.${deal.id}`]
  if (deal.contact_id) filters.push(`contact_id.eq.${deal.contact_id}`)
  const { data: log } = await db
    .from('astra_email_log')
    .select('kind, status, sent_at, created_at, to_email, source')
    .eq('account_id', ctx.accountId)
    .or(filters.join(','))
    .order('created_at', { ascending: false })
    .limit(50)
  return NextResponse.json({ astra: true, enabled: settings.enabled, email: deal.contacts?.email ?? null, log: log ?? [] })
}

export async function POST(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('agent')
  } catch (err) {
    return toErrorResponse(err)
  }
  const limit = checkRateLimit(`astra-correos:${ctx.userId}`, { limit: 6, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const body = (await request.json().catch(() => null)) as { deal_id?: string; kind?: string } | null
  const kind = body?.kind as AstraEmailKind
  if (!MANUAL.includes(kind)) return NextResponse.json({ error: 'Correo no válido.' }, { status: 400 })
  const { db, deal } = await loadDeal(ctx.accountId, String(body?.deal_id ?? ''))
  if (!deal) return NextResponse.json({ error: 'Negocio no encontrado.' }, { status: 404 })
  const pipe = await astraPipeline(db, ctx.accountId)
  if (!pipe || pipe.id !== deal.pipeline_id) return NextResponse.json({ error: 'El negocio no es de ASTRA PACS.' }, { status: 400 })
  const c = deal.contacts
  if (!c?.email) return NextResponse.json({ error: 'El contacto no tiene correo.' }, { status: 400 })
  const settings = await loadAstraSettings(db, ctx.accountId)
  const r = await sendAstraEmail({
    accountId: ctx.accountId,
    kind,
    dedupeKey: kind === 'primer_contacto' ? `primer_contacto:${c.id}` : `${kind}:${deal.id}`,
    to: c.email,
    vars: { nombre: c.name ?? '', institucion: c.company || 'tu centro', ctaUrl: settings.whatsapp_url, portalUrl: settings.portal_url },
    contactId: c.id,
    dealId: deal.id,
    source: 'manual',
    sentBy: ctx.userId,
    force: true,
  })
  if (!r.ok) return NextResponse.json({ error: r.message }, { status: r.reason === 'invalid' ? 400 : 502 })
  return NextResponse.json({ ok: true })
}
