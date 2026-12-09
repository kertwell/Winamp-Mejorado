/** Lógica pura de las descargas de YouTube (probada en download.test.ts). Sin Electron ni Node. */

export type DownloadFormat = 'mp3' | 'mp4'
export type DownloadStatus = 'queued' | 'tools' | 'downloading' | 'converting' | 'done' | 'error' | 'cancelled'

export interface DownloadJob {
  /** `${videoId}:${format}` */
  id: string
  videoId: string
  title: string
  format: DownloadFormat
  status: DownloadStatus
  percent: number
  file?: string
  error?: string
}

/** Un id de video de YouTube: 11 caracteres [A-Za-z0-9_-]. */
export const isVideoId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{11}$/.test(value)

const VIDEO_FORMAT = 'bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best'

/** Argumentos de yt-dlp (sin shell). La URL la arma el proceso principal a partir de un videoId ya validado. */
export function buildYtDlpArgs(p: { videoId: string; format: DownloadFormat; outDir: string; binDir: string; tempDir: string }): string[] {
  const common = [
    '--newline',
    '--progress',
    '--encoding',
    'utf-8',
    '--no-cache-dir',
    '--no-playlist',
    '--no-warnings',
    '--windows-filenames',
    '--ffmpeg-location',
    p.binDir,
    '-o',
    '%(title).150B.%(ext)s',
    '-P',
    `home:${p.outDir}`,
    '-P',
    `temp:${p.tempDir}`,
    '--print',
    'after_move:filepath',
    '--no-simulate'
  ]
  const byFormat =
    p.format === 'mp3'
      ? ['-x', '--audio-format', 'mp3', '--audio-quality', '0', '--embed-metadata']
      : ['-f', VIDEO_FORMAT, '--merge-output-format', 'mp4']
  return [...byFormat, ...common, `https://www.youtube.com/watch?v=${p.videoId}`]
}

export type ProgressLine = { kind: 'percent'; percent: number } | { kind: 'converting' } | { kind: 'file'; path: string }

/** Interpreta una línea de stdout de yt-dlp; `null` si no interesa. */
export function parseProgressLine(line: string): ProgressLine | null {
  const l = line.replace(/\r$/, '').trim()
  const pct = /^\[download\]\s+(\d+(?:\.\d+)?)%/.exec(l)
  if (pct) return { kind: 'percent', percent: Number(pct[1]) }
  if (/^\[(ExtractAudio|Merger|VideoConvertor)\]/.test(l)) return { kind: 'converting' }
  if (/^[A-Za-z]:\\.*\.(mp3|mp4)$/i.test(l)) return { kind: 'file', path: l }
  return null
}

/** Mensaje en español para un fallo de yt-dlp. */
export function ytDlpErrorMessage(stderr: string, code: number | null): string {
  if (/private video/i.test(stderr)) return 'El video es privado.'
  if (/not a bot/i.test(stderr))
    return 'YouTube pide verificar que no eres un robot. Prueba "Actualizar descargador" o inicia sesión en YouTube e inténtalo de nuevo.'
  if (/confirm your age|age-restricted|age restricted/i.test(stderr)) return 'El video tiene restricción de edad y no se puede descargar.'
  if (/requested format is not available/i.test(stderr))
    return 'YouTube no ofrece el formato pedido para este video. Prueba "Actualizar descargador" o el otro formato.'
  if (/video unavailable|this video is not available|has been removed|no longer available/i.test(stderr)) return 'El video no está disponible.'
  if (/HTTP Error 403/i.test(stderr)) return 'YouTube rechazó la descarga (HTTP 403). Prueba "Actualizar descargador".'
  if (/unable to download webpage|getaddrinfo|name resolution|timed out|network is unreachable|connection (?:reset|refused)/i.test(stderr))
    return 'Sin conexión: no se pudo contactar con YouTube.'
  if (/ffmpeg not found|ffprobe not found|ffmpeg is not installed/i.test(stderr)) return 'Falta ffmpeg para convertir el archivo.'
  const lines = stderr.split(/\r?\n/).filter((x) => x.startsWith('ERROR:'))
  return lines.length ? lines[lines.length - 1].trim() : `yt-dlp terminó con código ${code}`
}
