export interface ParsedLink {
  videoId?: string
  listId?: string
}

const VIDEO_ID = /^[\w-]{11}$/
const LIST_ID = /^[\w-]{2,64}$/

function isYouTubeHost(host: string): boolean {
  return host === 'youtube.com' || host.endsWith('.youtube.com')
}

/** Verdadero si el texto es un enlace de un host de YouTube (youtu.be / youtube.com), tenga o no video/lista. */
export function isYouTubeUrl(input: string): boolean {
  const text = input.trim()
  if (!text || /\s/.test(text)) return false
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`).hostname.toLowerCase()
    return host === 'youtu.be' || isYouTubeHost(host)
  } catch {
    return false
  }
}

/** Interpreta un enlace de YouTube / YouTube Music. Null si no lo es o no trae video ni lista. */
export function parseYouTubeLink(input: string): ParsedLink | null {
  const text = input.trim()
  if (!text || /\s/.test(text)) return null
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  const host = url.hostname.toLowerCase()
  const result: ParsedLink = {}

  if (host === 'youtu.be') {
    const id = url.pathname.split('/')[1] ?? ''
    if (VIDEO_ID.test(id)) result.videoId = id
    const list = url.searchParams.get('list')
    if (list && LIST_ID.test(list)) result.listId = list
  } else if (isYouTubeHost(host)) {
    const v = url.searchParams.get('v')
    if (v && VIDEO_ID.test(v)) result.videoId = v
    else {
      const m = url.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{11})(?:\/|$)/)
      if (m) result.videoId = m[1]
    }
    const list = url.searchParams.get('list')
    if (list && LIST_ID.test(list)) result.listId = list
  } else {
    return null
  }

  return result.videoId || result.listId ? result : null
}

/** URL interna de una pista de YouTube en la lista: `yt://<videoId>`. */
export function ytUrl(videoId: string): string {
  return `yt://${videoId}`
}

/** Extrae el videoId de una URL `yt://`; null si no lo es o el id no tiene 11 caracteres `[\w-]`. */
export function videoIdFromYtUrl(url: string): string | null {
  const m = /^yt:\/\/([\w-]{11})$/.exec(url)
  return m ? m[1] : null
}

/** Mix de YouTube: lista `RD…` que no es `RDCLAK…` (esas son playlists/álbumes de YT Music). */
export function isMixList(listId: string): boolean {
  return listId.startsWith('RD') && !listId.startsWith('RDCLAK')
}

/** Id de playlist tal como lo espera YouTube al editar (sin el prefijo `VL` de la biblioteca); undefined si no es plausible. */
export function playlistEditId(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const id = value.startsWith('VL') ? value.slice(2) : value
  return /^[A-Za-z0-9_-]{2,64}$/.test(id) ? id : undefined
}

/**
 * ¿Puede ser una lista propia y editable? Las playlists creadas por el usuario empiezan por `PL`;
 * quedan fuera "Me gusta" (`LM`), mixes (`RD…`), álbumes (`MPREb_…`, `OLAK5uy_…`) y episodios (`SE`).
 * Las playlists de otros guardadas en la biblioteca también empiezan por `PL` y no se distinguen
 * aquí: si no es tuya, YouTube la rechaza y se avisa con el mensaje de error.
 */
export function isEditablePlaylistId(value: unknown): boolean {
  const id = playlistEditId(value)
  return id !== undefined && id.startsWith('PL')
}
