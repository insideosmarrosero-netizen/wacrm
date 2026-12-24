import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/automations/admin-client'
import { checkRateLimit, getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { downloadPdf, roundByToken } from '@/lib/contratos/firma'
import { pdfResponse } from '@/lib/contratos/firma-http'

/** GET /api/firmar/:token/pdf — public, behind the link's token. ?descargar=1 saves it. */
export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const limit = checkRateLimit(`firmar-pdf:${getClientIp(request)}`, { limit: 40, windowMs: 60_000 })
  if (!limit.success) return rateLimitResponse(limit)
  const { token } = await params
  try {
    const admin = supabaseAdmin()
    const round = await roundByToken(admin, token)
    if (!round || round.expired) return NextResponse.json({ error: 'Este enlace ya no está disponible.' }, { status: 404 })
    const { row, contract } = round
    const pdf = await downloadPdf(admin, row.account_id, row.final_path ?? row.sent_path)
    const name = `${contract.number}${row.final_path ? '-firmado' : ''}.pdf`
    return pdfResponse(pdf, name, new URL(request.url).searchParams.has('descargar'))
  } catch (err) {
    console.error('[firmar/pdf]', err)
    return NextResponse.json({ error: 'No se pudo abrir el contrato.' }, { status: 500 })
  }
}
