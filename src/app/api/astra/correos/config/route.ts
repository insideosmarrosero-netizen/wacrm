import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { loadAstraSettings } from '@/lib/demos/astra-mail'

/**
 * GET /api/astra/correos/config   configuración de los correos ASTRA
 * PUT /api/astra/correos/config   { enabled?, whatsapp_url?, portal_url? } (admin o propietario)
 */
const httpsOrNull = (v: unknown) => {
  if (typeof v !== 'string' || !v.trim()) return null
  try {
    const u = new URL(v.trim())
    return u.protocol === 'https:' ? u.toString() : undefined
  } catch {
    return undefined
  }
}

export async function GET() {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  return NextResponse.json(await loadAstraSettings(supabaseAdmin(), ctx.accountId))
}

export async function PUT(request: Request) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('admin')
  } catch (err) {
    return toErrorResponse(err)
  }
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
  const db = supabaseAdmin()
  const current = await loadAstraSettings(db, ctx.accountId)
  const next = { ...current }
  if ('whatsapp_url' in (body ?? {})) {
    const v = httpsOrNull(body!.whatsapp_url)
    if (v === undefined) return NextResponse.json({ error: 'El enlace de WhatsApp debe empezar con https://' }, { status: 400 })
    next.whatsapp_url = v
  }
  if ('portal_url' in (body ?? {})) {
    const v = httpsOrNull(body!.portal_url)
    if (v === undefined) return NextResponse.json({ error: 'El enlace del portal debe empezar con https://' }, { status: 400 })
    next.portal_url = v
  }
  if (typeof body?.enabled === 'boolean' && body.enabled !== current.enabled) {
    next.enabled = body.enabled
    next.enabled_at = body.enabled ? new Date().toISOString() : current.enabled_at
  }
  const { error } = await db.from('astra_email_settings').upsert({ account_id: ctx.accountId, ...next }, { onConflict: 'account_id' })
  if (error) return NextResponse.json({ error: 'No se pudo guardar.' }, { status: 500 })
  return NextResponse.json(next)
}
