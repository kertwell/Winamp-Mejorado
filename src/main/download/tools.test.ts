import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ensureTools, isAllowedHost, toolsDir, updateYtDlp, type ToolsDeps } from './tools'

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex')
const EXE = Buffer.from('yt-dlp-bytes')
const ZIP = Buffer.from('zip-bytes')
let dir: string
let binDir: string

const defaultFetch = async (url: string): Promise<Buffer> => {
  if (url.endsWith('/yt-dlp.exe')) return EXE
  if (url.endsWith('SHA2-256SUMS')) return Buffer.from(`${'0'.repeat(64)}  yt-dlp.zip\n${sha(EXE)}  yt-dlp.exe\n`)
  if (url.endsWith('.zip')) return ZIP
  if (url.endsWith('.sha256')) return Buffer.from(`${sha(ZIP)}  ffmpeg-release-essentials.zip\n`)
  throw new Error('url inesperada ' + url)
}

const makeDeps = (fetchImpl: (url: string) => Promise<Buffer> = defaultFetch) => {
  const fetchBuffer = vi.fn(fetchImpl)
  const extractZip = async (_zip: string, dest: string): Promise<void> => {
    const bin = join(dest, 'ffmpeg-7.1-essentials_build', 'bin')
    mkdirSync(bin, { recursive: true })
    writeFileSync(join(bin, 'ffmpeg.exe'), 'FF')
    writeFileSync(join(bin, 'ffprobe.exe'), 'FP')
  }
  const deps: ToolsDeps = { binDir, fetchBuffer, extractZip }
  return { deps, fetchBuffer }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'winap-tools-'))
  binDir = join(dir, 'bin')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('toolsDir', () => {
  it('es <userData>\\bin', () => expect(toolsDir('C:\\u')).toBe(join('C:\\u', 'bin')))
})

describe('ensureTools', () => {
  it('con todo presente no descarga nada', async () => {
    mkdirSync(binDir, { recursive: true })
    for (const f of ['yt-dlp.exe', 'ffmpeg.exe', 'ffprobe.exe']) writeFileSync(join(binDir, f), 'x')
    const { deps, fetchBuffer } = makeDeps()
    const t = await ensureTools(deps)
    expect(fetchBuffer).not.toHaveBeenCalled()
    expect(t).toEqual({ ytDlp: join(binDir, 'yt-dlp.exe'), ffmpegDir: binDir })
  })

  it('baja yt-dlp y ffmpeg ausentes, los verifica y los instala', async () => {
    const steps: string[] = []
    const { deps } = makeDeps()
    const t = await ensureTools(deps, (s) => steps.push(s))
    expect(readFileSync(t.ytDlp)).toEqual(EXE)
    expect(readFileSync(join(binDir, 'ffmpeg.exe'), 'utf8')).toBe('FF')
    expect(readFileSync(join(binDir, 'ffprobe.exe'), 'utf8')).toBe('FP')
    expect(steps.length).toBeGreaterThan(0)
    expect(readdirSync(binDir).sort()).toEqual(['ffmpeg.exe', 'ffprobe.exe', 'yt-dlp.exe'])
  })

  it('hash incorrecto de yt-dlp: rechaza y no deja el archivo', async () => {
    const { deps } = makeDeps(async (url) =>
      url.endsWith('SHA2-256SUMS') ? Buffer.from(`${'a'.repeat(64)}  yt-dlp.exe\n`) : EXE
    )
    await expect(ensureTools(deps)).rejects.toThrow(/no coincide/)
    expect(existsSync(join(binDir, 'yt-dlp.exe'))).toBe(false)
    expect(readdirSync(binDir).filter((f) => f.includes('yt-dlp'))).toEqual([])
  })

  it('hash incorrecto de ffmpeg: rechaza y no instala', async () => {
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'yt-dlp.exe'), 'x')
    const { deps } = makeDeps(async (url) => (url.endsWith('.sha256') ? Buffer.from('b'.repeat(64)) : ZIP))
    await expect(ensureTools(deps)).rejects.toThrow(/no coincide/)
    expect(existsSync(join(binDir, 'ffmpeg.exe'))).toBe(false)
  })

  it('sin red: mensaje en español', async () => {
    const { deps } = makeDeps(async () => {
      throw Object.assign(new Error('getaddrinfo ENOTFOUND'), { code: 'ENOTFOUND' })
    })
    await expect(ensureTools(deps)).rejects.toThrow(/Sin conexión.*no se pudo bajar el descargador/)
  })

  it('error que no es de red: incluye el mensaje real', async () => {
    const { deps } = makeDeps(async () => {
      throw new Error('HTTP 404')
    })
    const err = await ensureTools(deps).catch((e: Error) => e)
    expect((err as Error).message).toMatch(/No se pudo bajar el descargador.*HTTP 404/)
    expect((err as Error).message).not.toMatch(/Sin conexión/)
  })

  it('línea con solo hash no sirve para yt-dlp.exe', async () => {
    const { deps } = makeDeps(async (url) =>
      url.endsWith('SHA2-256SUMS') ? Buffer.from(`${sha(EXE)}
`) : EXE
    )
    await expect(ensureTools(deps)).rejects.toThrow(/no coincide/)
  })

  it('llamadas concurrentes comparten una sola descarga', async () => {
    const { deps, fetchBuffer } = makeDeps()
    const [a, b] = await Promise.all([ensureTools(deps), ensureTools(deps)])
    expect(a).toEqual(b)
    expect(fetchBuffer).toHaveBeenCalledTimes(4)
  })

  it('limpia .part y carpetas .ffmpeg-* huérfanas', async () => {
    mkdirSync(join(binDir, '.ffmpeg-old'), { recursive: true })
    writeFileSync(join(binDir, 'yt-dlp.exe.part'), 'x')
    const { deps } = makeDeps()
    await ensureTools(deps)
    expect(readdirSync(binDir).sort()).toEqual(['ffmpeg.exe', 'ffprobe.exe', 'yt-dlp.exe'])
  })

  it('solo falta ffmpeg: no vuelve a bajar yt-dlp y todo es HTTPS', async () => {
    mkdirSync(binDir, { recursive: true })
    writeFileSync(join(binDir, 'yt-dlp.exe'), 'x')
    const { deps, fetchBuffer } = makeDeps()
    await ensureTools(deps)
    const urls = fetchBuffer.mock.calls.map((c) => c[0])
    expect(urls.some((u) => u.includes('yt-dlp'))).toBe(false)
    expect(urls.every((u) => u.startsWith('https://'))).toBe(true)
  })
})

describe('updateYtDlp', () => {
  it('devuelve la salida', async () => {
    const run = vi.fn().mockResolvedValue({ stdout: 'Updated to 2025', stderr: '' })
    await expect(updateYtDlp({ ytDlp: 'C:\\y.exe', run })).resolves.toBe('Updated to 2025')
    expect(run).toHaveBeenCalledWith('C:\\y.exe', ['-U'], 60_000)
  })
  it('propaga error en español', async () => {
    const run = vi.fn().mockRejectedValue(new Error('boom'))
    await expect(updateYtDlp({ ytDlp: 'y', run })).rejects.toThrow(/No se pudo actualizar el descargador/)
  })
})

describe('isAllowedHost', () => {
  it.each([
    'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe',
    'https://objects.githubusercontent.com/x',
    'https://release-assets.githubusercontent.com/x',
    'https://www.gyan.dev/ffmpeg/builds/a.zip'
  ])('permite %s', (u) => expect(isAllowedHost(u)).toBe(true))
  it.each([
    'https://github.com.evil.com/x',
    'https://evilgithub.com/x',
    'https://sub.github.com/x',
    'https://gyan.dev/x',
    'http://github.com/x',
    'https://github.com@evil.com/x',
    'basura',
    ''
  ])('rechaza %j', (u) => expect(isAllowedHost(u)).toBe(false))
})
