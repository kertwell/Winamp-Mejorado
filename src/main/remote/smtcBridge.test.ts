import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SmtcBridge, type HelperChild } from './smtcBridge'

class FakeChild extends EventEmitter {
  stdout = Object.assign(new EventEmitter(), { setEncoding: vi.fn() })
  stderr = new EventEmitter()
  written: string[] = []
  killed = false
  stdin = Object.assign(new EventEmitter(), { write: (s: string) => (this.written.push(s), true) })
  kill(): void {
    this.killed = true
  }
  say(obj: unknown): void {
    this.stdout.emit('data', Buffer.from(JSON.stringify(obj) + '\n'))
  }
  die(): void {
    this.emit('close', 1)
  }
  /** Comandos enviados, ya parseados. */
  get sent(): Array<{ id: number; cmd: string; target: string; positionMs?: number }> {
    return this.written.map((w) => JSON.parse(w))
  }
}

const sess = (title: string) => ({ appId: 'Spotify', title, artist: 'A', album: '', isPlaying: true, positionMs: 1, durationMs: 9, canSeek: true })

function make(opts: { exists?: boolean } = {}) {
  const children: FakeChild[] = []
  const bridge = new SmtcBridge({
    helperPath: 'x.exe',
    exists: () => opts.exists ?? true,
    spawn: () => {
      const c = new FakeChild()
      children.push(c)
      return c as unknown as HelperChild
    }
  })
  return { bridge, children }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('SmtcBridge', () => {
  it('helper ausente: available=false y send rechaza', async () => {
    const { bridge, children } = make({ exists: false })
    bridge.start()
    expect(bridge.available).toBe(false)
    expect(children).toHaveLength(0)
    await expect(bridge.send('spotify', 'play')).rejects.toThrow('El helper de Spotify/Apple Music no está disponible')
  })

  it('ordena result por id', async () => {
    const { bridge, children } = make()
    bridge.start()
    expect(bridge.available).toBe(true)
    const a = bridge.send('spotify', 'play')
    const b = bridge.send('applemusic', 'next')
    const [c1, c2] = children[0].sent
    expect(c1).toMatchObject({ cmd: 'play', target: 'spotify' })
    expect(c2).toMatchObject({ cmd: 'next', target: 'applemusic' })
    children[0].say({ type: 'result', id: c2.id, ok: false, error: 'rechazado' })
    children[0].say({ type: 'result', id: c1.id, ok: true })
    await expect(a).resolves.toBeUndefined()
    await expect(b).rejects.toThrow('rechazado')
  })

  it('rechaza comandos o targets fuera de la lista sin escribir', async () => {
    const { bridge, children } = make()
    bridge.start()
    await expect(bridge.send('spotify', 'rm -rf' as never)).rejects.toThrow()
    await expect(bridge.send('tidal' as never, 'play')).rejects.toThrow()
    expect(children[0].written).toHaveLength(0)
  })

  it('timeout de 5 s sin result', async () => {
    const { bridge } = make()
    bridge.start()
    const p = bridge.send('spotify', 'play')
    const assertion = expect(p).rejects.toThrow(/tiempo/i)
    await vi.advanceTimersByTimeAsync(5001)
    await assertion
  })

  it('reconstruye una línea partida en dos chunks', async () => {
    const { bridge, children } = make()
    bridge.start()
    const seen: unknown[] = []
    bridge.onChange((s) => seen.push(s))
    const line = JSON.stringify({ type: 'sessions', sessions: [sess('Hola')] }) + '\n'
    children[0].stdout.emit('data', Buffer.from(line.slice(0, 20)))
    expect(bridge.getSessions()).toEqual([])
    children[0].stdout.emit('data', Buffer.from(line.slice(20)))
    expect(bridge.getSessions()).toHaveLength(1)
    expect(bridge.getSessions()[0]).toMatchObject({ app: 'spotify', title: 'Hola' })
    expect(seen).toHaveLength(1)
  })

  it('ignora líneas basura y muy largas sin tirar el puente', () => {
    const { bridge, children } = make()
    bridge.start()
    children[0].stdout.emit('data', Buffer.from('basura\n'))
    children[0].stdout.emit('data', Buffer.from('x'.repeat(600 * 1024)))
    children[0].stdout.emit('data', Buffer.from('\n'))
    children[0].say({ type: 'sessions', sessions: [sess('ok')] })
    expect(bridge.getSessions()).toHaveLength(1)
    expect(bridge.available).toBe(true)
  })

  it('onChange solo emite si las sesiones cambian y permite darse de baja', () => {
    const { bridge, children } = make()
    bridge.start()
    const cb = vi.fn()
    const off = bridge.onChange(cb)
    children[0].say({ type: 'sessions', sessions: [sess('a')] })
    children[0].say({ type: 'sessions', sessions: [sess('a')] })
    expect(cb).toHaveBeenCalledTimes(1)
    children[0].say({ type: 'sessions', sessions: [sess('b')] })
    expect(cb).toHaveBeenCalledTimes(2)
    off()
    children[0].say({ type: 'sessions', sessions: [] })
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('reinicia hasta 3 veces en 60 s y luego queda no disponible', async () => {
    const { bridge, children } = make()
    bridge.start()
    children[0].die()
    children[1].die()
    children[2].die()
    expect(children).toHaveLength(4)
    expect(bridge.available).toBe(true)
    children[3].die()
    expect(children).toHaveLength(4)
    expect(bridge.available).toBe(false)
    await expect(bridge.send('spotify', 'play')).rejects.toThrow('no está disponible')
  })

  it('los reinicios antiguos (>60 s) no cuentan', () => {
    const { bridge, children } = make()
    bridge.start()
    children[0].die()
    children[1].die()
    vi.advanceTimersByTime(61_000)
    children[2].die()
    children[3].die()
    expect(children).toHaveLength(5)
    expect(bridge.available).toBe(true)
  })

  it('al caer el hijo, rechaza los envíos pendientes y limpia sesiones', async () => {
    const { bridge, children } = make()
    bridge.start()
    children[0].say({ type: 'sessions', sessions: [sess('a')] })
    const p = bridge.send('spotify', 'play')
    children[0].die()
    await expect(p).rejects.toThrow()
    expect(bridge.getSessions()).toEqual([])
  })

  it('stop() mata el hijo y no reinicia', async () => {
    const { bridge, children } = make()
    bridge.start()
    const p = bridge.send('spotify', 'play')
    const assertion = expect(p).rejects.toThrow()
    bridge.stop()
    expect(children[0].killed).toBe(true)
    children[0].die()
    expect(children).toHaveLength(1)
    expect(bridge.available).toBe(false)
    await assertion
  })

  it('seek envía cmd seek con positionMs; rechaza valores no válidos sin escribir', async () => {
    const { bridge, children } = make()
    bridge.start()
    for (const bad of [-5, Number.NaN, Infinity, Number.MAX_SAFE_INTEGER + 2]) {
      await expect(bridge.seek('spotify', bad)).rejects.toThrow()
    }
    await expect(bridge.seek('tidal' as never, 5)).rejects.toThrow()
    expect(children[0].written).toHaveLength(0)
    void bridge.seek('applemusic', 1500).catch(() => undefined)
    expect(children[0].sent[0]).toMatchObject({ cmd: 'seek', target: 'applemusic', positionMs: 1500 })
  })

  it('send ignora cualquier posición extra: nunca convierte una orden en seek', () => {
    const { bridge, children } = make()
    bridge.start()
    void (bridge.send as (a: string, c: string, p?: number) => Promise<void>)('spotify', 'play', 1500).catch(() => undefined)
    expect(children[0].sent[0]).toEqual({ id: expect.any(Number), cmd: 'play', target: 'spotify' })
  })

  it('un error asíncrono en stdin rechaza los pendientes sin excepción no capturada', async () => {
    const { bridge, children } = make()
    bridge.start()
    const p = bridge.send('spotify', 'play')
    const assertion = expect(p).rejects.toThrow(/helper/i)
    children[0].stdin.emit('error', new Error('EPIPE'))
    await assertion
    expect(children[0].killed).toBe(true)
  })

  it('configura stdout en utf8', () => {
    const { bridge, children } = make()
    bridge.start()
    expect(children[0].stdout.setEncoding).toHaveBeenCalledWith('utf8')
  })
})
