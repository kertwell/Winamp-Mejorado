import { spawn as nodeSpawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import type { Readable } from 'node:stream'
import { MAX_HELPER_LINE, parseHelperLine, validateAppSeek, validateAppSend, type AppCommand, type AppSession, type AppTarget } from '@shared/appRemote'

/** Puente con el helper C# (SMTC): JSON por líneas por stdin/stdout. Sin Electron (se prueba con un `spawn` falso). */
export interface HelperChild {
  stdout: Readable & { setEncoding?(enc: string): unknown }
  stderr?: Readable | null
  stdin: { write(chunk: string): unknown; on(event: 'error', cb: (...a: any[]) => void): unknown }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: 'close' | 'error', cb: (...a: any[]) => void): unknown
  kill(): unknown
}

export interface SmtcBridgeDeps {
  spawn?: (file: string) => HelperChild
  helperPath: string
  exists?: (path: string) => boolean
}

const UNAVAILABLE = 'El helper de Spotify/Apple Music no está disponible'
const TIMEOUT_MS = 5000
const MAX_RESTARTS = 3
const RESTART_WINDOW_MS = 60_000

const defaultSpawn = (file: string): HelperChild =>
  nodeSpawn(file, [], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] }) as unknown as HelperChild

interface Pending {
  resolve(): void
  reject(error: Error): void
  timer: ReturnType<typeof setTimeout>
}

export class SmtcBridge {
  private readonly spawnFn: (file: string) => HelperChild
  private readonly exists: (path: string) => boolean
  private readonly helperPath: string
  private child: HelperChild | null = null
  private stopped = true
  private up = false
  private nextId = 1
  private buffer = ''
  private discarding = false
  private pending = new Map<number, Pending>()
  private sessions: AppSession[] = []
  private sessionsKey = '[]'
  private listeners = new Set<(s: AppSession[]) => void>()
  private restarts: number[] = []

  constructor(deps: SmtcBridgeDeps) {
    this.spawnFn = deps.spawn ?? defaultSpawn
    this.exists = deps.exists ?? existsSync
    this.helperPath = deps.helperPath
  }

  get available(): boolean {
    return this.up
  }

  start(): void {
    this.stopped = false
    if (this.child) return
    this.launch()
  }

  stop(): void {
    this.stopped = true
    this.up = false
    const child = this.child
    this.child = null
    this.failAll(new Error(UNAVAILABLE))
    this.setSessions([])
    try {
      child?.kill()
    } catch {
      /* ya terminó */
    }
  }

  getSessions(): AppSession[] {
    return this.sessions
  }

  onChange(cb: (s: AppSession[]) => void): () => void {
    this.listeners.add(cb)
    return () => void this.listeners.delete(cb)
  }

  /** Orden de transporte (lista cerrada). */
  send(app: AppTarget, cmd: AppCommand): Promise<void> {
    const v = validateAppSend(app, cmd)
    if (!v.ok) return Promise.reject(new Error(v.error))
    return this.write({ cmd: v.cmd, target: v.app })
  }

  /** Salta a una posición (ms, finita, >= 0). */
  seek(app: AppTarget, positionMs: number): Promise<void> {
    const v = validateAppSeek(app, positionMs)
    if (!v.ok) return Promise.reject(new Error(v.error))
    return this.write({ cmd: 'seek', target: v.app, positionMs: Math.round(v.positionMs) })
  }

  private write(body: Record<string, unknown>): Promise<void> {
    const child = this.child
    if (!this.up || !child) return Promise.reject(new Error(UNAVAILABLE))
    const id = this.nextId++
    const payload = { id, ...body }
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('El helper no respondió a tiempo'))
      }, TIMEOUT_MS)
      this.pending.set(id, { resolve, reject, timer })
      try {
        child.stdin.write(JSON.stringify(payload) + '\n')
      } catch (error) {
        clearTimeout(timer)
        this.pending.delete(id)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
  }

  private launch(): void {
    if (!this.exists(this.helperPath)) {
      this.up = false
      return
    }
    let child: HelperChild
    try {
      child = this.spawnFn(this.helperPath)
    } catch {
      this.up = false
      return
    }
    this.child = child
    this.up = true
    this.buffer = ''
    this.discarding = false
    child.stdout.setEncoding?.('utf8')
    child.stdout.on('data', (chunk: Buffer | string) => {
      if (this.child === child) this.feed(String(chunk))
    })
    // Una escritura fallida (EPIPE si el helper murió) llega asíncrona: sin oyente tumbaría el proceso principal.
    child.stdin.on('error', () => {
      this.failAll(new Error('No se pudo hablar con el helper de Spotify/Apple Music'))
      try {
        child.kill()
      } catch {
        /* ya terminó */
      }
    })
    // Un error del proceso (p. ej. ENOENT) no debe tumbar la app.
    child.on('error', () => this.onExit(child))
    child.on('close', () => this.onExit(child))
  }

  private onExit(child: HelperChild): void {
    if (this.child !== child) return
    this.child = null
    this.up = false
    this.failAll(new Error(UNAVAILABLE))
    this.setSessions([])
    if (this.stopped) return
    const now = Date.now()
    this.restarts = this.restarts.filter((t) => now - t < RESTART_WINDOW_MS)
    if (this.restarts.length >= MAX_RESTARTS) return
    this.restarts.push(now)
    this.launch()
  }

  /** Lector de líneas manual: junta chunks y descarta las que superan el límite. */
  private feed(text: string): void {
    this.buffer += text
    let nl: number
    while ((nl = this.buffer.indexOf('\n')) >= 0) {
      const line = this.buffer.slice(0, nl)
      this.buffer = this.buffer.slice(nl + 1)
      if (this.discarding) this.discarding = false
      else this.handleLine(line.trim())
    }
    if (this.buffer.length > MAX_HELPER_LINE) {
      this.buffer = ''
      this.discarding = true
    }
  }

  private handleLine(line: string): void {
    if (!line) return
    const msg = parseHelperLine(line)
    if (!msg) return
    if (msg.type === 'sessions') {
      this.setSessions(msg.sessions)
      return
    }
    const pending = this.pending.get(msg.id)
    if (!pending) return
    this.pending.delete(msg.id)
    clearTimeout(pending.timer)
    if (msg.ok) pending.resolve()
    else pending.reject(new Error(msg.error ?? 'La app rechazó la orden'))
  }

  private setSessions(next: AppSession[]): void {
    const key = JSON.stringify(next)
    if (key === this.sessionsKey) return
    this.sessionsKey = key
    this.sessions = next
    for (const cb of [...this.listeners]) {
      try {
        cb(next)
      } catch {
        /* un oyente roto no afecta al resto */
      }
    }
  }

  private failAll(error: Error): void {
    for (const p of this.pending.values()) {
      clearTimeout(p.timer)
      p.reject(error)
    }
    this.pending.clear()
  }
}
