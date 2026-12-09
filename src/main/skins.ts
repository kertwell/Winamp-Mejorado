import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, net, protocol } from 'electron'
import { isAcceptableSkin, md5Of, MD5, writeAtomic } from './skinCache'
import { museumSkin, SKIN_SCHEME, type MuseumSkin } from '@shared/skins'

/**
 * Skins del Winamp Skin Museum (skins.webamp.org), servidas a Webamp como
 * `skin://<md5>/skin.wsz`. Cada una se descarga una vez y queda en `userData/skins`, así que
 * una skin elegida sigue funcionando sin conexión. Los .wsz locales se guardan en la misma
 * caché con el md5 de su contenido.
 */

const MUSEUM_API = 'https://api.webamp.org/graphql'
const MUSEUM_FILES = 'https://r2.webampskins.org'
/** Tiempo máximo de cualquier petición de red (una red colgada no debe bloquear nada). */
const FETCH_TIMEOUT_MS = 10_000
/** Descargas en curso por md5, para no bajar ni escribir la misma skin dos veces a la vez. */
const inFlight = new Map<string, Promise<boolean>>()

// El esquema se registra como privilegiado en `schemes.ts` (una sola llamada para toda la app).

const cacheDir = (): string => {
  const dir = join(app.getPath('userData'), 'skins')
  mkdirSync(dir, { recursive: true })
  return dir
}

/** Sirve `skin://<md5>/…` desde la caché, descargándola del museo la primera vez. */
export function handleSkinScheme(): void {
  protocol.handle(SKIN_SCHEME, async (request) => {
    const md5 = new URL(request.url).hostname
    if (!MD5.test(md5)) return new Response('bad skin id', { status: 400 })
    const file = join(cacheDir(), `${md5}.wsz`)
    if (!existsSync(file)) {
      const result = await download(md5, file)
      if (result === 'bad') return new Response('skin not found', { status: 404 })
      if (result === 'offline') return new Response('offline', { status: 503 })
    }
    return new Response(await readFile(file), {
      headers: { 'content-type': 'application/zip', 'access-control-allow-origin': '*' }
    })
  })
}

/** Descarga (con timeout, tope de tamaño y verificación de md5) y guarda de forma atómica. */
async function download(md5: string, file: string): Promise<'ok' | 'bad' | 'offline'> {
  let task = inFlight.get(md5)
  if (task == null) {
    task = (async () => {
      const response = await net.fetch(`${MUSEUM_FILES}/skins/${md5}.wsz`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
      })
      if (!response.ok) return false
      const bytes = Buffer.from(await response.arrayBuffer())
      if (!isAcceptableSkin(bytes, md5)) return false
      writeAtomic(file, bytes)
      return true
    })().finally(() => inFlight.delete(md5))
    inFlight.set(md5, task)
  }
  try {
    return (await task) ? 'ok' : 'bad'
  } catch {
    return 'offline'
  }
}

/** Guarda un .wsz local en la caché y devuelve su URL `skin://`. */
export async function importSkinFile(data: unknown): Promise<string> {
  if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data))) throw new Error('Archivo de skin inválido')
  const bytes = data instanceof ArrayBuffer ? Buffer.from(data) : Buffer.from(data.buffer, data.byteOffset, data.byteLength)
  if (!isAcceptableSkin(bytes)) throw new Error('Archivo de skin inválido')
  const md5 = md5Of(bytes)
  writeAtomic(join(cacheDir(), `${md5}.wsz`), bytes)
  return `${SKIN_SCHEME}://${md5}/skin.wsz`
}

interface MuseumResult {
  md5: string
  filename: string
  screenshot_url: string | null
  nsfw: boolean | null
}

/**
 * Skins clásicas (.wsz) que coinciden con `query`, aptas para todo público y con captura.
 * Sin conexión o ante cualquier error de red devuelve [] (nunca lanza).
 */
export async function searchSkins(query: unknown): Promise<MuseumSkin[]> {
  if (typeof query !== 'string' || query.trim() === '' || query.length > 200) return []
  try {
    const response = await net.fetch(MUSEUM_API, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      body: JSON.stringify({
        query: 'query ($q: String!) { search_skins(query: $q, first: 60) { md5 filename screenshot_url nsfw } }',
        variables: { q: query }
      })
    })
    if (!response.ok) return []
    const { data } = (await response.json()) as { data?: { search_skins: MuseumResult[] } }
    return (data?.search_skins ?? [])
      .filter((skin) => !skin.nsfw && skin.screenshot_url && !/\.wal$/i.test(skin.filename) && MD5.test(skin.md5))
      .map((skin) => museumSkin(skin.md5, skin.filename.replace(/\.(wsz|zip)$/i, '').replace(/_/g, ' ')))
  } catch {
    return []
  }
}
