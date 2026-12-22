import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadDignaosSection } from './live-data'

const CATALOG = {
  grupos: [
    { id: 'consulta', nombre: 'Consultas médicas', detalle: 'General y especialidades.', conOrden: false, items: [{ codigo: 'CONS-PEDIATRIA', nombre: 'Consulta de pediatría' }] },
    { id: 'eco', nombre: 'Ecografía', detalle: 'Abdominal y más.', conOrden: true, items: [] },
    { id: 'laboratorio', nombre: 'Laboratorio clínico', detalle: 'Sin cita.', conOrden: true, items: [{ codigo: 'L1', nombre: 'Triglicéridos', ayunoHoras: 12 }] },
  ],
}
const SLOTS = { enLinea: true, dias: [{ dia: '2026-12-23', horas: [] }, { dia: '2026-12-24', horas: ['2026-12-24T14:00:00.000Z', '2026-12-24T14:20:00.000Z'] }] }

const user = (content: string) => ({ role: 'user' as const, content })
const fetchMock = vi.fn()
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const turnosUrls = () => fetchMock.mock.calls.map((c) => String(c[0])).filter((u) => u.includes('/api/turnos'))

beforeEach(() => {
  vi.stubEnv('DIGNAOS_API_URL', 'https://os.test/web-api/')
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url: string) => json(url.includes('/api/catalogo') ? CATALOG : SLOTS))
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('loadDignaosSection', () => {
  it('is off without DIGNAOS_API_URL', async () => {
    vi.stubEnv('DIGNAOS_API_URL', '')
    expect(await loadDignaosSection([user('ecografía')])).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('gives free times in Ecuador time for the service asked about', async () => {
    const s = await loadDignaosSection([user('¿Qué horas tienen para una ecografia?')])
    expect(turnosUrls()).toEqual(['https://os.test/web-api/api/turnos?grupo=eco'])
    expect(s).toContain('jueves 24 de diciembre: 09:00, 09:20')
    expect(s).toContain('Triglicéridos 12 h')
  })

  it('finds the specialty from the word patients use', async () => {
    await loadDignaosSection([user('necesito un pediatra')])
    expect(turnosUrls()).toEqual(['https://os.test/web-api/api/turnos?grupo=consulta&codigos=CONS-PEDIATRIA'])
  })

  it('follows the latest service named, across short follow-ups', async () => {
    await loadDignaosSection([user('quiero un pediatra'), user('mejor una ecografía'), user('¿y mañana?')])
    expect(turnosUrls()).toEqual(['https://os.test/web-api/api/turnos?grupo=eco'])
  })

  it('does not query times when no service is named', async () => {
    const s = await loadDignaosSection([user('hola')])
    expect(turnosUrls()).toEqual([])
    expect(s).toContain('Ecografía')
  })

  it('tells the agent not to state times when DignaOS fails', async () => {
    fetchMock.mockImplementation(async (url: string) => (url.includes('/api/catalogo') ? json(CATALOG) : json({}, 502)))
    expect(await loadDignaosSection([user('ecografía')])).toContain('no se pudo consultar la agenda')
    fetchMock.mockRejectedValue(new Error('down'))
    expect(await loadDignaosSection([user('ecografía')])).toContain('No afirmes horarios')
  })
})
