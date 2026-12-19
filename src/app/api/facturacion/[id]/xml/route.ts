import { NextResponse } from 'next/server'
import { requireRole, toErrorResponse } from '@/lib/auth/account'
import { OPS_ENABLED } from '@/lib/operaciones/cartera'
import { invoiceNumber } from '@/lib/facturacion/model'
import { UUID_RE } from '@/lib/facturacion/route-helpers'

/** GET /api/facturacion/:id/xml — authorized XML (or the signed one while pending). */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!OPS_ENABLED) return NextResponse.json({ error: 'Módulo no disponible.' }, { status: 404 })
  let ctx
  try {
    ctx = await requireRole('viewer')
  } catch (err) {
    return toErrorResponse(err)
  }
  const { id } = await params
  if (!UUID_RE.test(id)) return NextResponse.json({ error: 'Factura no encontrada.' }, { status: 404 })
  const { data, error } = await ctx.supabase
    .from('fe_invoices')
    .select('estab, pto_emi, secuencial, xml_firmado, xml_autorizado')
    .eq('id', id)
    .eq('account_id', ctx.accountId)
    .maybeSingle()
  if (error) {
    console.error('[facturacion/xml]', error)
    return NextResponse.json({ error: 'No se pudo leer la factura.' }, { status: 500 })
  }
  const xml = (data?.xml_autorizado ?? data?.xml_firmado) as string | null | undefined
  if (!data || !xml) return NextResponse.json({ error: 'La factura aún no tiene XML.' }, { status: 404 })
  const name = `factura-${invoiceNumber(data) ?? id}${data.xml_autorizado ? '' : '-firmada'}.xml`
  return new NextResponse(xml, {
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Content-Disposition': `attachment; filename="${name}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
