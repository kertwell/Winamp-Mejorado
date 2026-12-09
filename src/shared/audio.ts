/** Utilidades de audio local compartidas por el proceso principal y el renderer. */

export const MEDIA_SCHEME = 'media'
const MEDIA_PREFIX = `${MEDIA_SCHEME}://local/`

/** Extensiones de audio admitidas (minúsculas, sin punto). */
export const AUDIO_EXTENSIONS = ['mp3', 'm4a', 'aac', 'flac', 'wav', 'ogg', 'opus', 'wma'] as const

const AUDIO_RE = new RegExp(`\\.(${AUDIO_EXTENSIONS.join('|')})$`, 'i')

/** ¿El nombre o ruta termina en una extensión de audio admitida? */
export function isAudioFile(name: string): boolean {
  return AUDIO_RE.test(name)
}

/** Nombre del archivo sin carpeta ni extensión. */
export function titleFromPath(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/')) + 1)
  return name.replace(/\.[^.]*$/, '') || name
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Orden natural: `2.mp3` va antes que `10.mp3`; ignora mayúsculas. */
export function naturalCompare(a: string, b: string): number {
  return collator.compare(a, b)
}

/** `media://local/<ruta absoluta codificada como un solo segmento>`. */
export function mediaUrl(absolutePath: string): string {
  return MEDIA_PREFIX + encodeURIComponent(absolutePath)
}

/** Inversa exacta de `mediaUrl`; lanza si la URL no es de `media://local/`. */
export function pathFromMediaUrl(url: string): string {
  if (!url.startsWith(MEDIA_PREFIX)) throw new Error('URL media:// inválida')
  return decodeURIComponent(url.slice(MEDIA_PREFIX.length))
}
