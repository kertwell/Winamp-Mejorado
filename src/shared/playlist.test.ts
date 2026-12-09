import { describe, expect, it, vi } from 'vitest'
import { mediaUrl } from './audio'
import { createPlaylistSaver, playlistEntries, playlistPaths, sanitizePaths, sanitizeYtTracks, splitPlaylistEntries, ytMetaFromTracks } from './playlist'

const u = (p: string): string => mediaUrl(p)
const t = (url: string): { url: string } => ({ url })
const YA = 'dQw4w9WgXcQ'
const YB = 'aaaaaaaaaaa'

describe('playlistPaths', () => {
  it('ignora lo que no es media://, conserva orden y duplicados', () => {
    const a = 'C:/Música/a b.mp3'
    const b = 'D:/x/2 #1.flac'
    expect(playlistPaths([u(a), 'blob:abc', 'http://x/y.mp3', u(b), u(a)])).toEqual([a, b, a])
  })
  it('vacío', () => expect(playlistPaths([])).toEqual([]))
})

describe('playlistEntries / splitPlaylistEntries', () => {
  it('mezcla local y YouTube conservando orden y duplicados; ignora blob:/http:', () => {
    const a = 'C:/Música/a b.mp3'
    const b = 'D:/x/2 #1.flac'
    const urls = [u(a), `yt://${YA}`, 'blob:abc', 'http://x/y.mp3', u(b), `yt://${YA}`, u(a), `yt://${YB}`]
    expect(playlistEntries(urls)).toEqual([a, `yt://${YA}`, b, `yt://${YA}`, a, `yt://${YB}`])
  })
  it('descarta yt:// con id inválido', () => {
    expect(playlistEntries(['yt://corto', 'yt://', `yt://${YA}x`])).toEqual([])
  })
  it('una lista antigua de solo rutas sigue funcionando', () => {
    expect(playlistEntries([u('C:/a.mp3'), u('C:/b.mp3')])).toEqual(['C:/a.mp3', 'C:/b.mp3'])
    expect(splitPlaylistEntries(['C:/a.mp3', 'C:/b.mp3'])).toEqual({ local: ['C:/a.mp3', 'C:/b.mp3'], youtube: [], spotify: [] })
  })
  it('split separa sin perder nada y conserva el orden de cada grupo', () => {
    const entries = ['C:/a.mp3', `yt://${YA}`, 'C:/b.mp3', `yt://${YB}`, `yt://${YA}`]
    const { local, youtube } = splitPlaylistEntries(entries)
    expect(local).toEqual(['C:/a.mp3', 'C:/b.mp3'])
    expect(youtube).toEqual([`yt://${YA}`, `yt://${YB}`, `yt://${YA}`])
    expect(local.length + youtube.length).toBe(entries.length)
    expect(splitPlaylistEntries([])).toEqual({ local: [], youtube: [], spotify: [] })
  })
})

describe('sanitizePaths', () => {
  it('acepta rutas y yt:// válidos; rechaza lo que no es arreglo', () => {
    expect(sanitizePaths(['C:/a.mp3', `yt://${YA}`])).toEqual(['C:/a.mp3', `yt://${YA}`])
    expect(sanitizePaths('x')).toBeNull()
    expect(sanitizePaths(null)).toBeNull()
  })
  it('descarta cada entrada inválida sin perder las buenas', () => {
    expect(sanitizePaths(['C:/a.mp3', 1, '', `a${String.fromCharCode(0)}b`, 'yt://malo', {}, `yt://${YA}`, 'C:/b.mp3'])).toEqual([
      'C:/a.mp3',
      `yt://${YA}`,
      'C:/b.mp3'
    ])
    expect(sanitizePaths(['x'.repeat(40_000)])).toEqual([])
  })
  it('recorta al tope en vez de rechazar todo', () => {
    expect(sanitizePaths(['a', 'b', 'c'], 2)).toEqual(['a', 'b'])
  })
})

describe('sanitizeYtTracks', () => {
  const meta = { title: 'T', artist: 'A', durationMs: 1234.4 }
  it('conserva solo los ids presentes (poda) y normaliza campos', () => {
    expect(sanitizeYtTracks({ [YA]: meta, [YB]: meta }, ['C:/a.mp3', `yt://${YA}`])).toEqual({
      [YA]: { title: 'T', artist: 'A', durationMs: 1234 }
    })
  })
  it('ignora metadatos mal formados y entradas no objeto', () => {
    expect(sanitizeYtTracks({ [YA]: { title: 1, artist: 'A', durationMs: 1 }, [YB]: 'x' }, [`yt://${YA}`, `yt://${YB}`])).toEqual({})
    expect(sanitizeYtTracks({ [YA]: { title: 'T', artist: '', durationMs: -5 } }, [`yt://${YA}`])).toEqual({
      [YA]: { title: 'T', artist: '', durationMs: 0 }
    })
    expect(sanitizeYtTracks('x', [`yt://${YA}`])).toEqual({})
    expect(sanitizeYtTracks([], [`yt://${YA}`])).toEqual({})
    expect(sanitizeYtTracks(undefined, [])).toEqual({})
  })
})

describe('ytMetaFromTracks', () => {
  it('toma título/artista/duración (s -> ms) de las pistas yt:// y no de las locales', () => {
    expect(
      ytMetaFromTracks([
        { url: u('C:/a.mp3'), title: 'local', duration: 10 },
        { url: `yt://${YA}`, title: 'Tema', artist: 'Yo', duration: 212.4 },
        { url: `yt://${YA}`, title: 'otro', duration: 1 },
        { url: `yt://${YB}`, title: '', defaultName: 'Nombre', duration: null }
      ])
    ).toEqual({
      [YA]: { title: 'Tema', artist: 'Yo', durationMs: 212_400 },
      [YB]: { title: 'Nombre', artist: '', durationMs: 0 }
    })
  })
})

describe('entradas spotify:// (spotify-remote)', () => {
  const SA = '4uLU6hMCjMI75M1A2tKUQC'
  const SB = '7ouMYWpwJ422jRcDASZB7P'
  it('se guardan en orden junto a local y YouTube; las inválidas se descartan', () => {
    expect(playlistEntries([u('C:/a.mp3'), `spotify://${SA}`, `yt://${YA}`, 'spotify://x:y;rm', `spotify://${SB}`])).toEqual([
      'C:/a.mp3',
      `spotify://${SA}`,
      `yt://${YA}`,
      `spotify://${SB}`
    ])
  })
  it('split: no van al grupo local (no se buscan en disco)', () => {
    expect(splitPlaylistEntries(['C:/a.mp3', `spotify://${SA}`, `yt://${YA}`])).toEqual({
      local: ['C:/a.mp3'],
      youtube: [`yt://${YA}`],
      spotify: [`spotify://${SA}`]
    })
  })
  it('sanitizePaths descarta spotify:// inválidos sin perder el resto', () => {
    expect(sanitizePaths([`spotify://${SA}`, 'spotify://malo', 'spotify:track:x', 'C:/a.mp3'])).toEqual([`spotify://${SA}`, 'C:/a.mp3'])
  })
  it('metadatos: clave `spotify:<id>`, podados y normalizados junto a los de YouTube', () => {
    const tracks = [
      { url: `spotify://${SA}`, title: 'Tema', artist: 'Yo', duration: 200 },
      { url: `yt://${YA}`, title: 'Y', duration: 1 }
    ]
    const meta = ytMetaFromTracks(tracks)
    expect(meta).toEqual({
      [`spotify:${SA}`]: { title: 'Tema', artist: 'Yo', durationMs: 200_000 },
      [YA]: { title: 'Y', artist: '', durationMs: 1000 }
    })
    expect(sanitizeYtTracks({ ...meta, [`spotify:${SB}`]: { title: 'X', artist: '', durationMs: 1 } }, [`spotify://${SA}`])).toEqual({
      [`spotify:${SA}`]: { title: 'Tema', artist: 'Yo', durationMs: 200_000 }
    })
  })
})

describe('createPlaylistSaver', () => {
  it('no guarda antes de markReady (la lista vacía de arranque no pisa la guardada)', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.change([])
    vi.advanceTimersByTime(2000)
    s.flush()
    expect(save).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('debounce: varios cambios seguidos guardan una vez, con el último', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.markReady([])
    s.change([u('C:/a.mp3')].map(t))
    vi.advanceTimersByTime(300)
    s.change([u('C:/a.mp3'), u('C:/b.mp3')].map(t))
    vi.advanceTimersByTime(499)
    expect(save).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(save).toHaveBeenCalledTimes(1)
    expect(save).toHaveBeenCalledWith(['C:/a.mp3', 'C:/b.mp3'], {})
    vi.useRealTimers()
  })

  it('no guarda si la lista de rutas no cambió (p. ej. solo hay una pista blob: más)', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.markReady(['C:/a.mp3'])
    s.change([u('C:/a.mp3'), 'blob:x'].map(t))
    vi.advanceTimersByTime(1000)
    expect(save).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('guarda una lista vacía si el usuario la vació después de arrancar', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.markReady(['C:/a.mp3'])
    s.change([])
    vi.advanceTimersByTime(500)
    expect(save).toHaveBeenCalledWith([], {})
    vi.useRealTimers()
  })

  it('flush guarda lo pendiente sin esperar y el timer ya no guarda de nuevo', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.markReady([])
    s.change([u('C:/a.mp3')].map(t))
    s.flush()
    expect(save).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1000)
    expect(save).toHaveBeenCalledTimes(1)
    s.flush()
    expect(save).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('flush usa saveSync si existe', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const saveSync = vi.fn()
    const s = createPlaylistSaver({ save, saveSync })
    s.markReady([])
    s.change([u('C:/a.mp3')].map(t))
    s.flush()
    expect(saveSync).toHaveBeenCalledWith(['C:/a.mp3'], {})
    expect(save).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('guarda los yt:// con sus metadatos, podados a los presentes, y los pasa a saveSync en flush', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const saveSync = vi.fn()
    const s = createPlaylistSaver({ save, saveSync })
    s.markReady([])
    s.change([t(u('C:/a.mp3')), { url: `yt://${YA}`, title: 'Tema', artist: 'Yo', duration: 100 }, t('blob:x')])
    vi.advanceTimersByTime(500)
    expect(save).toHaveBeenCalledWith(['C:/a.mp3', `yt://${YA}`], { [YA]: { title: 'Tema', artist: 'Yo', durationMs: 100_000 } })
    s.change([{ url: `yt://${YB}`, title: 'B', duration: 5 }])
    s.flush()
    expect(saveSync).toHaveBeenCalledWith([`yt://${YB}`], { [YB]: { title: 'B', artist: '', durationMs: 5000 } })
    vi.useRealTimers()
  })

  it('no reescribe si lo guardado (con metadatos) es igual, sin importar el orden de claves', () => {
    vi.useFakeTimers()
    const save = vi.fn()
    const s = createPlaylistSaver({ save })
    s.markReady([`yt://${YA}`, `yt://${YB}`], {
      [YB]: { title: 'B', artist: '', durationMs: 0 },
      [YA]: { title: 'A', artist: '', durationMs: 0 }
    })
    s.change([
      { url: `yt://${YA}`, title: 'A' },
      { url: `yt://${YB}`, title: 'B' }
    ])
    vi.advanceTimersByTime(1000)
    expect(save).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})
