import { execFile, spawn as nodeSpawn } from 'node:child_process'
import { win32 } from 'node:path'
import type { Readable } from 'node:stream'
import { buildYtDlpArgs, isVideoId, parseProgressLine, ytDlpErrorMessage, type DownloadFormat, type DownloadJob } from '@shared/download'
import type { Tools } from './tools'

/** Gestor de descargas de YouTube con yt-dlp: una a la vez (cola FIFO). Sin Electron (probado con un Spawner falso). */
export interface ChildLike {
  stdout: Readable
  stderr: Readable
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'close' | 'error', cb: (...a: any[]) => void): void
  kill(): void
  pid?: number
}

export interface Spawner {
  (file: string, args: string[]): ChildLike
}

export const defaultSpawn: Spawner = (file, args) => nodeSpawn(file, args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }) as unknown as ChildLike

/** Mata el proceso y sus hijos (yt-dlp lanza ffmpeg); `taskkill` sin shell. */
export const defaultKillTree = (pid: number): void => {
  execFile(win32.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => undefined)
}

export interface ManagerDeps {
  getOutDir(): string
  ensureTools(onStep: (text: string) => void): Promise<Tools>
  spawn: Spawner
  mkdir(dir: string): Promise<void>
  /** Carpeta base de temporales; cada trabajo usa `<base>\\<videoId>-<formato>`. */
  getTempDir(): string
  /** Borra una carpeta de forma recursiva (sin error si no existe). */
  removeDir(path: string): Promise<void>
  onChange(job: DownloadJob): void
  /** Mata el árbol de procesos de `pid`. */
  killTree(pid: number): void
  /** Borrado síncrono de mejor esfuerzo (solo al salir de la app). */
  removeDirSync?(path: string): void
  /** Espera tras matar antes de dar el trabajo por terminado aunque no llegue 'close' (3000 por defecto). */
  graceMs?: number
}

const MAX_JOBS = 50
const MAX_ACTIVE = 20
const MAX_STDERR = 8 * 1024
const MAX_LINE = 64 * 1024
const TIMEOUT_MS = 15 * 60_000
const ACTIVE = new Set(['queued', 'tools', 'downloading', 'converting'])
const FINISHED = new Set(['done', 'error', 'cancelled'])

interface Running {
  id: string
  job: DownloadJob
  child: ChildLike | null
  cancelled: boolean
  timedOut: boolean
  outDir: string
  tempDir: string
  file?: string
  graceTimer?: ReturnType<typeof setTimeout>
  force?: () => void
  abort: () => void
}

export class DownloadManager {
  private readonly jobs = new Map<string, DownloadJob>()
  private readonly queue: string[] = []
  private running: Running | null = null

  constructor(private readonly deps: ManagerDeps) {}

  hasActive(): boolean {
    for (const j of this.jobs.values()) if (ACTIVE.has(j.status)) return true
    return false
  }

  start(videoId: string, title: string, format: DownloadFormat): DownloadJob {
    if (!isVideoId(videoId) || (format !== 'mp3' && format !== 'mp4')) throw new Error('Tema de YouTube no válido')
    const id = `${videoId}:${format}`
    const existing = this.jobs.get(id)
    if (existing && ACTIVE.has(existing.status)) return { ...existing }
    let active = 0
    for (const j of this.jobs.values()) if (ACTIVE.has(j.status)) active++
    if (active >= MAX_ACTIVE) throw new Error('Demasiadas descargas en cola')
    this.jobs.delete(id) // un trabajo terminado/cancelado se reemplaza y pasa a ser el más reciente
    const job: DownloadJob = { id, videoId, title: String(title ?? '').slice(0, 300), format, status: 'queued', percent: 0 }
    this.jobs.set(id, job)
    this.queue.push(id)
    this.prune()
    this.emit(job)
    void this.pump()
    return { ...job }
  }

  cancel(id: string): void {
    const job = this.jobs.get(id)
    if (!job || !ACTIVE.has(job.status)) return
    const qi = this.queue.indexOf(id)
    if (qi >= 0) {
      this.queue.splice(qi, 1)
      this.update(job, { status: 'cancelled' })
      return
    }
    if (this.running?.job === job) this.cancelRun(this.running)
  }

  cancelAll(): void {
    for (const id of this.queue.splice(0)) {
      const job = this.jobs.get(id)
      if (job) this.update(job, { status: 'cancelled' })
    }
    const run = this.running
    if (!run) return
    this.cancelRun(run)
    try {
      if (run.tempDir) this.deps.removeDirSync?.(run.tempDir)
    } catch {
      /* mejor esfuerzo */
    }
  }

  list(): DownloadJob[] {
    this.prune()
    return [...this.jobs.values()].reverse().map((j) => ({ ...j }))
  }

  clearFinished(): void {
    for (const [id, job] of this.jobs) if (FINISHED.has(job.status)) this.jobs.delete(id)
  }

  /** Solo descarta terminados (los más viejos primero); nunca uno activo. */
  private prune(): void {
    for (const [id, job] of this.jobs) {
      if (this.jobs.size <= MAX_JOBS) break
      if (FINISHED.has(job.status)) this.jobs.delete(id)
    }
  }

  private emit(job: DownloadJob): void {
    try {
      this.deps.onChange({ ...job })
    } catch {
      /* un oyente que falla no debe romper la cola */
    }
  }

  private update(job: DownloadJob, patch: Partial<DownloadJob>): void {
    Object.assign(job, patch)
    this.emit(job)
  }

  private cancelRun(run: Running): void {
    if (run.cancelled) return
    run.cancelled = true
    this.update(run.job, { status: 'cancelled' })
    if (run.child) this.killChild(run)
    else run.abort() // aún en herramientas/mkdir: se libera la cola ya; el resultado tardío se ignora
  }

  private killChild(run: Running): void {
    const child = run.child
    if (!child) return
    try {
      if (child.pid !== undefined) this.deps.killTree(child.pid)
    } catch {
      /* se intenta igualmente child.kill() */
    }
    try {
      child.kill()
    } catch {
      /* ya muerto */
    }
    run.graceTimer ??= setTimeout(() => run.force?.(), this.deps.graceMs ?? 3000)
  }

  private async pump(): Promise<void> {
    if (this.running) return
    const id = this.queue.shift()
    if (id === undefined) return
    const job = this.jobs.get(id)
    if (!job) return void this.pump()
    let abort!: () => void
    const aborted = new Promise<void>((r) => (abort = r))
    const run: Running = { id, job, child: null, cancelled: false, timedOut: false, outDir: '', tempDir: '', abort }
    this.running = run
    try {
      await Promise.race([this.run(job, run), aborted])
    } catch (err) {
      if (!run.cancelled) this.update(job, { status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
    clearTimeout(run.graceTimer)
    this.running = null
    void this.pump()
  }

  private async run(job: DownloadJob, run: Running): Promise<void> {
    let tools: Tools
    try {
      tools = await this.deps.ensureTools(() => {
        if (!run.cancelled) this.update(job, { status: 'tools', error: '', percent: 0 })
      })
    } catch (err) {
      if (run.cancelled) return
      return void this.update(job, { status: 'error', error: err instanceof Error ? err.message : String(err) })
    }
    if (run.cancelled) return

    const outDir = this.deps.getOutDir()
    run.outDir = outDir
    // yt-dlp trabaja en una carpeta temporal propia del trabajo: al terminar (bien o mal) se borra entera.
    const tempDir = win32.join(this.deps.getTempDir(), `${job.videoId}-${job.format}`)
    run.tempDir = tempDir
    try {
      await this.deps.mkdir(outDir)
      await this.deps.mkdir(tempDir)
    } catch (err) {
      if (run.cancelled) return
      return void this.update(job, { status: 'error', error: `No se pudo crear la carpeta de destino: ${err instanceof Error ? err.message : String(err)}` })
    }
    if (run.cancelled) return

    const args = buildYtDlpArgs({ videoId: job.videoId, format: job.format, outDir, binDir: tools.ffmpegDir, tempDir })
    await new Promise<void>((resolve) => {
      let child: ChildLike
      try {
        child = this.deps.spawn(tools.ytDlp, args)
      } catch (err) {
        this.update(job, { status: 'error', error: err instanceof Error ? err.message : String(err) })
        return resolve()
      }
      run.child = child
      this.update(job, { status: 'downloading', error: '', percent: 0 })

      let stderr = ''
      let buffer = ''
      let finished = false

      const onLine = (raw: string): void => {
        if (finished || run.cancelled) return
        const p = parseProgressLine(raw)
        if (!p) return
        if (p.kind === 'percent') {
          if (job.status !== 'downloading') return
          // `--print` silencia las líneas [ExtractAudio]: en mp3 (una sola pista) el 100% ya es la conversión.
          if (p.percent >= 100 && job.format === 'mp3') this.update(job, { status: 'converting', percent: 100 })
          else if (Math.floor(p.percent) !== Math.floor(job.percent)) this.update(job, { percent: p.percent })
          else job.percent = p.percent
        } else if (p.kind === 'converting') {
          if (job.status !== 'converting') this.update(job, { status: 'converting', percent: 100 })
        } else run.file = p.path
      }

      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk: string | Buffer) => {
        buffer += chunk.toString()
        const parts = buffer.split(/\r?\n|\r/)
        buffer = parts.pop() ?? ''
        if (buffer.length > MAX_LINE) buffer = ''
        for (const l of parts) onLine(l)
      })
      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string | Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-MAX_STDERR)
      })

      const timer = setTimeout(() => {
        run.timedOut = true
        this.killChild(run)
      }, TIMEOUT_MS)

      const finish = (patch: Partial<DownloadJob>, cleanup: boolean): void => {
        if (finished) return
        if (buffer) onLine(buffer)
        buffer = ''
        finished = true
        clearTimeout(timer)
        clearTimeout(run.graceTimer)
        const done = (): void => {
          if (job.status !== 'cancelled') this.update(job, patch) // si se canceló ya se avisó al cancelar
          resolve()
        }
        if (!cleanup) return done()
        void this.deps.removeDir(tempDir).catch(() => undefined).then(done)
      }

      const byFlags = (code: number | null): void => {
        if (run.cancelled) return finish({ status: 'cancelled' }, true)
        if (run.timedOut) return finish({ status: 'error', error: 'Tiempo agotado' }, true)
        if (code === 0) return finish({ status: 'done', percent: 100, error: undefined, file: run.file }, true)
        finish({ status: 'error', error: ytDlpErrorMessage(stderr, code) }, true)
      }
      run.force = () => byFlags(null)

      child.on('error', (err: unknown) => {
        if (run.cancelled || run.timedOut) return byFlags(null)
        finish({ status: 'error', error: err instanceof Error ? err.message : String(err) }, true)
      })
      child.on('close', (code: number | null) => byFlags(code))
    })
  }
}
