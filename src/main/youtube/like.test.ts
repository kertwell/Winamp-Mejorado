import { beforeEach, describe, expect, it, vi } from 'vitest'

const like = vi.fn()
vi.mock('youtubei.js', () => ({
  Innertube: { create: vi.fn(async () => ({ interact: { like } })) }
}))

import { NEEDS_LOGIN_LIKE, YtCatalog } from './catalog'

const VIDEO = 'dQw4w9WgXcQ'
const catalog = (cookie = 'SAPISID=abc; SID=def'): YtCatalog => new YtCatalog(async () => cookie)
const failure = (p: Promise<unknown>): Promise<string> => p.then(() => 'resolvió', (e: Error) => e.message)

beforeEach(() => { like.mockClear() })

describe('YtCatalog.like', () => {
  it('da Me gusta con el id del video', async () => {
    like.mockResolvedValue({ success: true })
    await expect(catalog().like(VIDEO)).resolves.toBeUndefined()
    expect(like).toHaveBeenCalledWith(VIDEO)
  })
  it('sin sesión: pide iniciar sesión y no llama a YouTube', async () => {
    expect(await failure(catalog('YSC=x').like(VIDEO))).toContain(NEEDS_LOGIN_LIKE)
    expect(like).not.toHaveBeenCalled()
  })
  it('rechaza ids no válidos', async () => {
    for (const bad of ['', 'corto', 'a'.repeat(12) + '!', 5, null, {}]) {
      expect(await failure(catalog().like(bad))).toContain('Video de YouTube no válido')
    }
    expect(like).not.toHaveBeenCalled()
  })
  it('sesión caducada → pide iniciar sesión', async () => {
    like.mockImplementation(() => Promise.reject(new Error('You must be signed in to perform this operation.')))
    expect(await failure(catalog().like(VIDEO))).toContain(NEEDS_LOGIN_LIKE)
    like.mockImplementation(() => Promise.reject(new Error('failed with status code 401')))
    expect(await failure(catalog().like(VIDEO))).toContain(NEEDS_LOGIN_LIKE)
  })
  it('fallo de red → mensaje de conexión', async () => {
    like.mockImplementation(() => Promise.reject(new TypeError('fetch failed')))
    expect(await failure(catalog().like(VIDEO))).toMatch(/conexión/)
  })
  it('error desconocido → genérico sin filtrar detalles', async () => {
    like.mockImplementation(() => Promise.reject(new Error('boom SAPISID=secreto')))
    const message = await failure(catalog().like(VIDEO))
    expect(message).toMatch(/no respondió/)
    expect(message).not.toMatch(/secreto/)
  })
})
