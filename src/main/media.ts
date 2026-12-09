import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import { protocol } from 'electron'
import { MEDIA_SCHEME, pathFromMediaUrl } from '@shared/audio'
import { mimeFor, parseRange, validateMediaPath } from './mediaRules'

/**
 * Protocolo `media://local/<ruta codificada>`: sirve archivos de audio locales a Webamp (que
 * necesita una URL estable y persistible, no un `blob:`). Solo rutas locales absolutas con
 * extensión de audio (ver `validateMediaPath`); soporta `Range` para poder saltar en la barra
 * de posición y envía el archivo en streaming, sin cargarlo en memoria.
 */

// El esquema se registra como privilegiado en `schemes.ts` (una sola llamada para toda la app).

const text = (status: number, body: string, headers: Record<string, string> = {}): Response =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } })

/** Atiende `media://` (llamar después de `app.ready`). */
export function handleMediaScheme(): void {
  protocol.handle(MEDIA_SCHEME, async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') return text(405, 'method not allowed', { allow: 'GET, HEAD' })

    let file: string | null = null
    try {
      const url = new URL(request.url)
      if (url.hostname === 'local') file = validateMediaPath(pathFromMediaUrl(request.url))
    } catch {
      // URL mal formada o con porcentajes inválidos: se trata como ruta inválida
    }
    if (file == null) return text(400, 'bad media path')

    let size: number
    try {
      const info = await stat(file)
      if (!info.isFile()) return text(404, 'not found')
      size = info.size
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      return code === 'EACCES' || code === 'EPERM' ? text(403, 'forbidden') : text(404, 'not found')
    }

    const range = parseRange(request.headers.get('range'), size)
    if (range.kind === 'invalid') return text(416, 'range not satisfiable', { 'content-range': `bytes */${size}` })

    const [start, end] = range.kind === 'range' ? [range.start, range.end] : [0, size - 1]
    const length = size === 0 ? 0 : end - start + 1
    const headers: Record<string, string> = {
      'content-type': mimeFor(file),
      'content-length': String(length),
      'accept-ranges': 'bytes',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store'
    }
    if (range.kind === 'range') headers['content-range'] = `bytes ${start}-${end}/${size}`
    const status = range.kind === 'range' ? 206 : 200

    if (request.method === 'HEAD' || length === 0) return new Response(null, { status, headers })
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as unknown as ReadableStream
    return new Response(stream, { status, headers })
  })
}
