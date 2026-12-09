import { beforeEach, describe, expect, it, vi } from 'vitest'

const addVideos = vi.fn()
vi.mock('youtubei.js', () => ({
  Innertube: { create: vi.fn(async () => ({ playlist: { addVideos } })) }
}))

import { NEEDS_LOGIN_EDIT, NOT_EDITABLE, YtCatalog } from './catalog'

const VIDEO = 'dQw4w9WgXcQ'
const LOGGED = 'SAPISID=abc; SID=def'
const catalog = (cookie = LOGGED): YtCatalog => new YtCatalog(async () => cookie)

/** Mensaje con el que rechaza (o "resolvió"). Ojo: aquí `mockReset` dejaba rechazos sin manejar; se usa `mockClear`. */
const failure = (p: Promise<unknown>): Promise<string> => p.then(() => 'resolvió', (e: Error) => e.message)

beforeEach(() => { addVideos.mockClear() })

describe('YtCatalog.addToPlaylist', () => {
  it('agrega el video con el id de lista sin prefijo VL', async () => {
    addVideos.mockResolvedValue({ playlist_id: 'PLabc123', action_result: [] })
    await expect(catalog().addToPlaylist('VLPLabc123', VIDEO)).resolves.toBeUndefined()
    expect(addVideos).toHaveBeenCalledWith('PLabc123', [VIDEO])
  })
  it('sin sesión: pide iniciar sesión y no llama a YouTube', async () => {
    expect(await failure(catalog('YSC=x').addToPlaylist('PLabc123', VIDEO))).toContain(NEEDS_LOGIN_EDIT)
    expect(addVideos).not.toHaveBeenCalled()
  })
  it('rechaza ids no válidos sin llamar a YouTube', async () => {
    for (const bad of ['', 'corto', 'a'.repeat(12) + '!', 5, null, {}]) {
      expect(await failure(catalog().addToPlaylist('PLabc123', bad))).toContain('Video de YouTube no válido')
    }
    for (const bad of ['', 'x', 'a b', 'PL/../x', 'a'.repeat(65), 5, undefined]) {
      expect(await failure(catalog().addToPlaylist(bad, VIDEO))).toContain('Lista de YouTube no válida')
    }
    expect(addVideos).not.toHaveBeenCalled()
  })
  it('lista ajena o no editable (403) → mensaje claro', async () => {
    addVideos.mockImplementation(() => Promise.reject(new Error('Request to https://youtubei failed with status code 403')))
    expect(await failure(catalog().addToPlaylist('PLabc123', VIDEO))).toContain(NOT_EDITABLE)
  })
  it('sesión caducada según la librería → pide iniciar sesión', async () => {
    addVideos.mockImplementation(() => Promise.reject(new Error('You must be signed in to perform this operation.')))
    expect(await failure(catalog().addToPlaylist('PLabc123', VIDEO))).toContain(NEEDS_LOGIN_EDIT)
  })
  it('fallo de red → mensaje de conexión', async () => {
    addVideos.mockImplementation(() => Promise.reject(new TypeError('fetch failed')))
    expect(await failure(catalog().addToPlaylist('PLabc123', VIDEO))).toMatch(/conexión/)
  })
  it('error desconocido → mensaje genérico sin filtrar detalles', async () => {
    addVideos.mockImplementation(() => Promise.reject(new Error('boom SAPISID=secreto')))
    const message = await failure(catalog().addToPlaylist('PLabc123', VIDEO))
    expect(message).toMatch(/no respondió/)
    expect(message).not.toMatch(/secreto/)
  })
})
