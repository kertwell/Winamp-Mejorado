import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import type { DownloadJob } from '@shared/download'
import { DownloadManager, type ChildLike, type ManagerDeps } from './manager'

class FakeChild extends EventEmitter {
  stdout = new PassThrough()
  stderr = new PassThrough()
  killed = false
  pid = 4321
  closeOnKill = true
  kill(): void {
    this.killed = true
    if (this.closeOnKill) this.close(null)
  }
  line(text: string): void {
    this.stdout.write(`${text}\n`)
  }
  close(code: number | null): void {
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', code))
  }
}

const tick = (ms = 5): Promise<void> => new Promise((r) => setTimeout(r, ms))
const ID1 = 'abcdefghijk'
const ID2 = 'ABCDEFGHIJK'
const TMP1 = 'C:\\ud\\dl-tmp\\abcdefghijk-mp3'

function setup(over: Partial<ManagerDeps> = {}) {
  const children: FakeChild[] = []
  const calls: { file: string; args: string[] }[] = []
  const changes: DownloadJob[] = []
  const removed: string[] = []
  const removedSync: string[] = []
  const killedPids: number[] = []
  const deps: ManagerDeps = {
    getOutDir: () => 'C:\\Music\\W',
    ensureTools: async () => ({ ytDlp: 'C:\\bin\\yt-dlp.exe', ffmpegDir: 'C:\\bin' }),
    spawn: (file, args) => {
      const c = new FakeChild()
      children.push(c)
      calls.push({ file, args })
      return c as unknown as ChildLike
    },
    mkdir: vi.fn(async () => undefined),
    getTempDir: () => 'C:\\ud\\dl-tmp',
    removeDir: async (p) => void removed.push(p),
    killTree: (pid) => void killedPids.push(pid),
    graceMs: 20,
    onChange: (j) => void changes.push(j),
    ...over
  }
  return { m: new DownloadManager(deps), children, calls, changes, removed, removedSync, killedPids, deps }
}

describe('DownloadManager', () => {
  it('mp3 feliz: queued -> downloading -> converting -> done con file', async () => {
    const { m, children, changes, deps } = setup()
    const job = m.start(ID1, 'Tema', 'mp3')
    expect(job.status).toBe('queued')
    await tick()
    expect(deps.mkdir).toHaveBeenCalledWith('C:\\Music\\W')
    const c = children[0]
    c.line('[download]  50.0% of 3.00MiB')
    c.line('[ExtractAudio] Destination: C:\\Music\\W\\Tema.mp3')
    c.line('C:\\Music\\W\\Tema.mp3')
    c.close(0)
    await tick()
    expect(changes.map((j) => j.status)).toEqual(expect.arrayContaining(['queued', 'downloading', 'converting', 'done']))
    const order = [...new Set(changes.map((j) => j.status))]
    expect(order).toEqual(['queued', 'downloading', 'converting', 'done'])
    expect(m.list()[0]).toMatchObject({ status: 'done', file: 'C:\\Music\\W\\Tema.mp3', percent: 100 })
  })

  it('mismo id activo devuelve el mismo trabajo y no duplica el spawn', async () => {
    const { m, calls } = setup()
    const a = m.start(ID1, 'T', 'mp3')
    const b = m.start(ID1, 'T', 'mp3')
    await tick()
    expect(b.id).toBe(a.id)
    expect(calls).toHaveLength(1)
    expect(m.list()).toHaveLength(1)
  })

  it('dos temas corren en serie', async () => {
    const { m, children, calls } = setup()
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    expect(calls).toHaveLength(1)
    children[0].line('C:\\x\\A.mp3')
    children[0].close(0)
    await tick()
    expect(calls).toHaveLength(2)
  })

  it('código 1 con Private video -> error en español y la cola sigue', async () => {
    const { m, children, calls } = setup()
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    children[0].stderr.write('ERROR: [youtube] x: Private video. Sign in')
    children[0].close(1)
    await tick()
    expect(m.list().find((j) => j.videoId === ID1)).toMatchObject({ status: 'error', error: 'El video es privado.' })
    expect(calls).toHaveLength(2)
  })

  it('cancel mata el hijo, queda cancelled y el siguiente arranca', async () => {
    const { m, children, calls, removed } = setup()
    const a = m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    children[0].line('[download] Destination: C:\\Music\\W\\A.webm')
    await tick()
    m.cancel(a.id)
    await tick()
    expect(children[0].killed).toBe(true)
    expect(m.list().find((j) => j.id === a.id)?.status).toBe('cancelled')
    expect(calls).toHaveLength(2)
    expect(removed).toContain(TMP1)
  })

  it('cancel de un trabajo en cola lo deja cancelled sin lanzarlo', async () => {
    const { m, calls } = setup()
    m.start(ID1, 'A', 'mp3')
    const b = m.start(ID2, 'B', 'mp3')
    m.cancel(b.id)
    expect(m.list().find((j) => j.id === b.id)?.status).toBe('cancelled')
    await tick()
    expect(calls).toHaveLength(1)
  })

  it('cancelAll mata el activo y vacía la cola', async () => {
    const { m, children, calls } = setup()
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp4')
    await tick()
    m.cancelAll()
    await tick()
    expect(children[0].killed).toBe(true)
    expect(calls).toHaveLength(1)
    expect(m.list().map((j) => j.status)).toEqual(['cancelled', 'cancelled'])
  })

  it('valida videoId y formato', () => {
    const { m } = setup()
    expect(() => m.start('../x', 'T', 'mp3')).toThrow('Tema de YouTube no válido')
    expect(() => m.start(ID1, 'T', 'wav' as never)).toThrow('Tema de YouTube no válido')
  })

  it('ensureTools rechazado -> error y no se llama a spawn', async () => {
    const { m, calls } = setup({ ensureTools: () => Promise.reject(new Error('Sin conexión')) })
    m.start(ID1, 'A', 'mp3')
    await tick()
    expect(m.list()[0]).toMatchObject({ status: 'error', error: 'Sin conexión' })
    expect(calls).toHaveLength(0)
  })

  it('instalación de herramientas pasa por estado tools con onChange por paso', async () => {
    const { m, changes } = setup({
      ensureTools: async (onStep) => {
        onStep('Descargando yt-dlp…')
        onStep('Descargando ffmpeg…')
        return { ytDlp: 'y', ffmpegDir: 'b' }
      }
    })
    m.start(ID1, 'A', 'mp3')
    await tick()
    const tools = changes.filter((j) => j.status === 'tools')
    expect(tools).toHaveLength(2)
    expect(tools[0].error).toBe('')
  })

  it('mkdir se llama con la carpeta antes de spawn', async () => {
    const order: string[] = []
    const { m } = setup({
      mkdir: async () => void order.push('mkdir'),
      spawn: () => {
        order.push('spawn')
        return new FakeChild() as unknown as ChildLike
      }
    })
    m.start(ID1, 'A', 'mp3')
    await tick()
    expect(order).toEqual(['mkdir', 'mkdir', 'spawn'])
  })

  it('clearFinished quita solo los terminados', async () => {
    const { m, children } = setup()
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    children[0].close(0)
    await tick()
    m.clearFinished()
    expect(m.list().map((j) => j.videoId)).toEqual([ID2])
  })

  it('timeout de 15 min: mata el hijo y deja error Tiempo agotado', async () => {
    vi.useFakeTimers()
    try {
      const { m, children } = setup()
      m.start(ID1, 'A', 'mp3')
      await vi.advanceTimersByTimeAsync(1)
      await vi.advanceTimersByTimeAsync(15 * 60_000)
      await vi.advanceTimersByTimeAsync(1)
      expect(children[0].killed).toBe(true)
      expect(m.list()[0]).toMatchObject({ status: 'error', error: 'Tiempo agotado' })
    } finally {
      vi.useRealTimers()
    }
  })
  it('list/prune recorta terminados a 50 y nunca descarta activos', async () => {
    let hang = false
    const { m } = setup({ ensureTools: () => (hang ? new Promise(() => undefined) : Promise.reject(new Error('x'))) })
    const mk = (i: number): string => `video${String(i).padStart(6, '0')}`
    for (let b = 0; b < 4; b++) {
      for (let i = 0; i < 15; i++) m.start(mk(b * 15 + i), 't', 'mp3')
      await tick(20)
    }
    expect(m.list()).toHaveLength(50)
    expect(m.list()[0].videoId).toBe(mk(59))
    hang = true
    for (let i = 60; i < 75; i++) m.start(mk(i), 't', 'mp3')
    await tick()
    const list = m.list()
    expect(list).toHaveLength(50)
    expect(list.filter((j) => j.status === 'queued' || j.status === 'tools')).toHaveLength(15)
  })

  it('kill sin close: killTree + grace fuerzan cancelled y la cola avanza', async () => {
    const { m, children, calls, killedPids } = setup()
    const a = m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    children[0].closeOnKill = false
    m.cancel(a.id)
    expect(killedPids).toEqual([4321])
    await tick(60)
    expect(m.list().find((j) => j.id === a.id)?.status).toBe('cancelled')
    expect(calls).toHaveLength(2)
  })

  it('timeout sin close: el grace fuerza el error y la cola avanza', async () => {
    vi.useFakeTimers()
    try {
      const { m, children, calls } = setup()
      m.start(ID1, 'A', 'mp3')
      m.start(ID2, 'B', 'mp3')
      await vi.advanceTimersByTimeAsync(1)
      children[0].closeOnKill = false
      await vi.advanceTimersByTimeAsync(15 * 60_000 + 100)
      expect(m.list().find((j) => j.videoId === ID1)).toMatchObject({ status: 'error', error: 'Tiempo agotado' })
      expect(calls).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("evento 'error' del hijo (ENOENT) -> error; 'error' y luego 'close' se procesan una vez", async () => {
    const { m, children, changes } = setup()
    m.start(ID1, 'A', 'mp3')
    await tick()
    children[0].emit('error', new Error('spawn ENOENT'))
    children[0].close(1)
    await tick()
    expect(m.list()[0]).toMatchObject({ status: 'error', error: 'spawn ENOENT' })
    expect(changes.filter((j) => j.status === 'error')).toHaveLength(1)
  })

  it('spawn que lanza de forma síncrona -> error y la cola sigue', async () => {
    let n = 0
    const spawned: FakeChild[] = []
    const { m } = setup({
      spawn: () => {
        if (n++ === 0) throw new Error('boom')
        const c = new FakeChild()
        spawned.push(c)
        return c as unknown as ChildLike
      }
    })
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    expect(m.list().find((j) => j.videoId === ID1)).toMatchObject({ status: 'error', error: 'boom' })
    expect(spawned).toHaveLength(1)
  })

  it('mkdir rechazado -> error y no se llama a spawn', async () => {
    const { m, calls } = setup({ mkdir: () => Promise.reject(new Error('EACCES')) })
    m.start(ID1, 'A', 'mp3')
    await tick()
    expect(m.list()[0].status).toBe('error')
    expect(m.list()[0].error).toContain('EACCES')
    expect(calls).toHaveLength(0)
  })

  it('stdout partido a mitad de línea y con \\r se interpreta bien', async () => {
    const { m, children } = setup()
    m.start(ID1, 'A', 'mp3')
    await tick()
    const c = children[0]
    c.stdout.write('[download]  42.')
    c.stdout.write('5% of 3MiB\r[download]  80.0% of 3MiB\r')
    await tick()
    expect(m.list()[0].percent).toBe(80)
    c.stdout.write('C:\\Music\\W\\Te')
    c.stdout.write('ma.mp3\n')
    c.close(0)
    await tick()
    expect(m.list()[0]).toMatchObject({ status: 'done', file: 'C:\\Music\\W\\Tema.mp3' })
  })

  it('stderr se limita a 8 KB (se conserva el final)', async () => {
    const { m, children } = setup()
    m.start(ID1, 'A', 'mp3')
    await tick()
    children[0].stderr.write('ERROR: Private video\n' + 'x'.repeat(20000))
    children[0].close(1)
    await tick()
    expect(m.list()[0].error).toBe('yt-dlp terminó con código 1')
  })

  it('línea de stdout enorme sin salto no revienta y se sigue leyendo', async () => {
    const { m, children } = setup()
    m.start(ID1, 'A', 'mp3')
    await tick()
    children[0].stdout.write('y'.repeat(200_000))
    children[0].stdout.write('\n[download]  10.0% of 1MiB\n')
    await tick()
    expect(m.list()[0].percent).toBe(10)
  })

  it('cancel durante tools emite cancelled ya, libera la cola e ignora el resultado tardío', async () => {
    let release!: (t: { ytDlp: string; ffmpegDir: string }) => void
    let first = true
    const { m, calls, changes } = setup({
      ensureTools: () => {
        if (!first) return Promise.resolve({ ytDlp: 'y', ffmpegDir: 'b' })
        first = false
        return new Promise((r) => (release = r))
      }
    })
    const a = m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp3')
    await tick()
    m.cancel(a.id)
    expect(changes.at(-1)).toMatchObject({ id: a.id, status: 'cancelled' })
    await tick()
    expect(calls).toHaveLength(1) // arrancó B
    release({ ytDlp: 'y', ffmpegDir: 'b' })
    await tick()
    expect(calls).toHaveLength(1) // A no se lanza
    expect(m.list().find((j) => j.id === a.id)?.status).toBe('cancelled')
  })

  it('usa carpeta temporal por trabajo y la borra tras error, éxito y cancelación', async () => {
    const { m, children, removed, calls, deps } = setup()
    m.start(ID1, 'A', 'mp3')
    await tick()
    expect(calls[0].args.join(' ')).toContain(`-P temp:${TMP1}`)
    expect(deps.mkdir).toHaveBeenCalledWith(TMP1)
    children[0].stderr.write('ERROR: boom')
    children[0].close(1)
    await tick()
    expect(removed).toEqual([TMP1])
    m.start(ID2, 'B', 'mp3')
    await tick()
    children[1].line('C:\\Music\\W\\B.mp3')
    children[1].close(0)
    await tick()
    expect(removed).toEqual([TMP1, 'C:\\ud\\dl-tmp\\ABCDEFGHIJK-mp3'])
    expect(m.list()[0]).toMatchObject({ status: 'done', file: 'C:\\Music\\W\\B.mp3' })
    const c = m.start(ID1, 'A', 'mp4')
    await tick()
    m.cancel(c.id)
    await tick()
    expect(removed.at(-1)).toBe('C:\\ud\\dl-tmp\\abcdefghijk-mp4')
  })

  it('mp3 al 100% pasa a converting; mp4 al 100% sigue descargando (hay otra pista)', async () => {
    const { m, children } = setup()
    m.start(ID1, 'A', 'mp3')
    m.start(ID2, 'B', 'mp4')
    await tick()
    children[0].line('[download] 100% of 3.00MiB')
    await tick()
    expect(m.list().find((j) => j.videoId === ID1)?.status).toBe('converting')
    children[0].close(0)
    await tick()
    children[1].line('[download] 100% of 3.00MiB')
    await tick()
    expect(m.list().find((j) => j.videoId === ID2)?.status).toBe('downloading')
  })

  it('start justo tras cancelar el activo no devuelve el trabajo moribundo', async () => {
    const { m, children } = setup()
    const a = m.start(ID1, 'A', 'mp3')
    await tick()
    children[0].closeOnKill = false
    m.cancel(a.id)
    const b = m.start(ID1, 'A', 'mp3')
    expect(b.status).toBe('queued')
  })

  it('tope de 20 en cola/activos', () => {
    const { m } = setup({ ensureTools: () => new Promise(() => undefined) })
    for (let i = 0; i < 20; i++) m.start(`video${String(i).padStart(6, '0')}`, 't', 'mp3')
    expect(() => m.start(ID1, 't', 'mp3')).toThrow('Demasiadas descargas en cola')
  })

  it('cancelAll mata síncrono y borra la carpeta temporal con removeDirSync', async () => {
    const sync: string[] = []
    const { m, killedPids } = setup({ removeDirSync: (p) => void sync.push(p) })
    m.start(ID1, 'A', 'mp3')
    await tick()
    m.cancelAll()
    expect(killedPids).toEqual([4321])
    expect(sync).toEqual([TMP1])
  })

  it('hasActive refleja trabajos activos', async () => {
    const { m, children } = setup()
    expect(m.hasActive()).toBe(false)
    m.start(ID1, 'A', 'mp3')
    expect(m.hasActive()).toBe(true)
    await tick()
    children[0].close(0)
    await tick()
    expect(m.hasActive()).toBe(false)
  })
})
