import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { get as httpsGet } from 'node:https'
import { join } from 'node:path'

/** Herramientas externas (yt-dlp + ffmpeg) en `<userData>\bin`, con descarga verificada por SHA-256. Sin Electron. */
export interface Tools {
  ytDlp: string
  ffmpegDir: string
}

export interface ToolsDeps {
  binDir: string
  fetchBuffer(url: string): Promise<Buffer>
  extractZip(zipPath: string, destDir: string): Promise<void>
}

export interface UpdateDeps {
  ytDlp: string
  run(file: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }>
}

const YTDLP_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe'
const YTDLP_SUMS_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/SHA2-256SUMS'
const FFMPEG_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const FFMPEG_SHA_URL = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip.sha256'

const MAX_DOWNLOAD_BYTES = 200 * 1024 * 1024
const IDLE_TIMEOUT_MS = 60_000
const MAX_REDIRECTS = 5
const UPDATE_TIMEOUT_MS = 60_000

export const toolsDir = (userDataPath: string): string => join(userDataPath, 'bin')

const ALLOWED_HOSTS = new Set(['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com', 'www.gyan.dev'])
const NETWORK_CODES = new Set(['ENOTFOUND', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ENETUNREACH'])

/** Solo HTTPS y hosts fijos (coincidencia exacta, sin credenciales en la URL). */
export function isAllowedHost(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' && !u.username && !u.password && ALLOWED_HOSTS.has(u.hostname)
  } catch {
    return false
  }
}

const sha256 = (b: Buffer): string => createHash('sha256').update(b).digest('hex')

/** Extrae el hash de un archivo de sumas ("<hash>  <nombre>" por línea) o de uno con solo el hash. */
function hashFor(sums: string, fileName?: string): string | null {
  for (const raw of sums.split(/\r?\n/)) {
    const m = /^([0-9a-fA-F]{64})(?:\s+\*?(.+?))?\s*$/.exec(raw.trim())
    if (!m) continue
    if (fileName == null ? true : m[2] === fileName) return m[1].toLowerCase()
  }
  return null
}

/** Escritura atómica: `.part` + rename. */
function writeAtomic(file: string, bytes: Uint8Array): void {
  const part = `${file}.part`
  try {
    writeFileSync(part, bytes)
    renameSync(part, file)
  } catch (err) {
    rmSync(part, { force: true })
    throw err
  }
}

/** Baja `url` y `sumsUrl`; red caída -> mensaje en español; hash distinto -> "no coincide". */
async function fetchVerified(deps: ToolsDeps, url: string, sumsUrl: string, sumsName: string | undefined, label: string): Promise<Buffer> {
  let bytes: Buffer
  let sums: Buffer
  try {
    bytes = await deps.fetchBuffer(url)
    sums = await deps.fetchBuffer(sumsUrl)
  } catch (err) {
    const code = (err as { code?: unknown } | null)?.code
    if (typeof code === 'string' && NETWORK_CODES.has(code))
      throw new Error(`Sin conexión: no se pudo bajar el descargador (${label}). Revisa tu internet e inténtalo de nuevo.`)
    throw new Error(`No se pudo bajar el descargador (${label}): ${err instanceof Error ? err.message : String(err)}`)
  }
  const expected = hashFor(sums.toString('utf8'), sumsName)
  if (!expected || sha256(bytes) !== expected)
    throw new Error(`La verificación de ${label} falló: el hash SHA-256 no coincide. No se instaló.`)
  return bytes
}

/** Busca `<dest>\[<carpeta>\]bin\ffmpeg.exe` y `ffprobe.exe` tras extraer el zip. */
function findFfmpegBin(dest: string): string | null {
  const candidates = [join(dest, 'bin'), ...readdirSync(dest, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => join(dest, d.name, 'bin'))]
  return candidates.find((c) => existsSync(join(c, 'ffmpeg.exe')) && existsSync(join(c, 'ffprobe.exe'))) ?? null
}

const inFlight = new Map<string, Promise<Tools>>()

/** Una sola instalación a la vez por carpeta: las llamadas concurrentes comparten la promesa. */
export function ensureTools(deps: ToolsDeps, onStep?: (text: string) => void): Promise<Tools> {
  const running = inFlight.get(deps.binDir)
  if (running) return running
  const p = ensureToolsOnce(deps, onStep).finally(() => inFlight.delete(deps.binDir))
  inFlight.set(deps.binDir, p)
  return p
}

/** Borra restos de instalaciones interrumpidas (`*.part`, `.ffmpeg-*`). */
function cleanStale(binDir: string): void {
  for (const e of readdirSync(binDir)) if (e.endsWith('.part') || e.startsWith('.ffmpeg-')) rmSync(join(binDir, e), { recursive: true, force: true })
}

async function ensureToolsOnce(deps: ToolsDeps, onStep?: (text: string) => void): Promise<Tools> {
  const ytDlp = join(deps.binDir, 'yt-dlp.exe')
  const ffmpeg = join(deps.binDir, 'ffmpeg.exe')
  const ffprobe = join(deps.binDir, 'ffprobe.exe')
  mkdirSync(deps.binDir, { recursive: true })
  cleanStale(deps.binDir)

  if (!existsSync(ytDlp)) {
    onStep?.('Descargando yt-dlp…')
    const bytes = await fetchVerified(deps, YTDLP_URL, YTDLP_SUMS_URL, 'yt-dlp.exe', 'yt-dlp')
    writeAtomic(ytDlp, bytes)
  }

  if (!existsSync(ffmpeg) || !existsSync(ffprobe)) {
    onStep?.('Descargando ffmpeg…')
    const zip = await fetchVerified(deps, FFMPEG_URL, FFMPEG_SHA_URL, undefined, 'ffmpeg')
    const work = mkdtempSync(join(deps.binDir, '.ffmpeg-'))
    try {
      const zipPath = join(work, 'ffmpeg.zip')
      writeFileSync(zipPath, zip)
      const out = join(work, 'out')
      mkdirSync(out)
      onStep?.('Extrayendo ffmpeg…')
      await deps.extractZip(zipPath, out)
      const bin = findFfmpegBin(out)
      if (!bin) throw new Error('El zip de ffmpeg no contiene ffmpeg.exe y ffprobe.exe.')
      for (const [name, dest] of [['ffmpeg.exe', ffmpeg], ['ffprobe.exe', ffprobe]] as const) {
        const part = `${dest}.part`
        try {
          copyFileSync(join(bin, name), part)
          renameSync(part, dest)
        } catch (err) {
          rmSync(part, { force: true })
          throw err
        }
      }
    } finally {
      rmSync(work, { recursive: true, force: true })
    }
  }
  return { ytDlp, ffmpegDir: deps.binDir }
}

export async function updateYtDlp(deps: UpdateDeps): Promise<string> {
  try {
    const { stdout, stderr } = await deps.run(deps.ytDlp, ['-U'], UPDATE_TIMEOUT_MS)
    return stdout.trim() || stderr.trim()
  } catch (err) {
    throw new Error(`No se pudo actualizar el descargador: ${err instanceof Error ? err.message : String(err)}`)
  }
}

/** GET por HTTPS con redirecciones (máx. 5), tope de 200 MB y 60 s sin datos. */
function fetchBufferHttps(url: string, redirects = 0): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if (!isAllowedHost(url)) return reject(new Error('Host no permitido'))
    const req = httpsGet(url, { headers: { 'User-Agent': 'Winap-Mejorado' } }, (res) => {
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        if (redirects >= MAX_REDIRECTS) return reject(new Error('Demasiadas redirecciones'))
        return fetchBufferHttps(new URL(res.headers.location, url).toString(), redirects + 1).then(resolve, reject)
      }
      if (status !== 200) {
        res.resume()
        return reject(new Error(`HTTP ${status}`))
      }
      const chunks: Buffer[] = []
      let total = 0
      res.on('data', (c: Buffer) => {
        total += c.length
        if (total > MAX_DOWNLOAD_BYTES) {
          req.destroy(new Error('Archivo demasiado grande'))
          return
        }
        chunks.push(c)
      })
      res.on('end', () => resolve(Buffer.concat(chunks)))
      res.on('error', reject)
    })
    req.setTimeout(IDLE_TIMEOUT_MS, () => req.destroy(new Error('Tiempo agotado')))
    req.on('error', reject)
  })
}

export const defaultToolsDeps = (binDir: string): ToolsDeps => ({
  binDir,
  fetchBuffer: (url) => fetchBufferHttps(url),
  extractZip: (zipPath, destDir) =>
    new Promise((resolve, reject) =>
      execFile(join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', zipPath, '-C', destDir], { windowsHide: true, timeout: 120_000 }, (err) =>
        err ? reject(err) : resolve()
      )
    )
})

export const defaultUpdateRun: UpdateDeps['run'] = (file, args, timeoutMs) =>
  new Promise((resolve, reject) =>
    execFile(file, args, { windowsHide: true, timeout: timeoutMs }, (err, stdout, stderr) =>
      err ? reject(err) : resolve({ stdout, stderr })
    )
  )
