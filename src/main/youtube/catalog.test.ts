import { describe, expect, it } from 'vitest'
import {
  authKey,
  collectionsOf,
  friendlyError,
  hasLogin,
  mixSeedVideo,
  seconds,
  toCollection,
  toTrack,
  tracksOf,
  validCollectionId,
  validQuery,
  validUrl,
  withTimeout,
  YtCatalogError
} from './catalog'

const ID = 'dQw4w9WgXcQ'

describe('seconds', () => {
  it('convierte m:ss y h:mm:ss', () => {
    expect(seconds('3:45')).toBe(225)
    expect(seconds('1:02:03')).toBe(3723)
  })
  it('texto no numérico o vacío es 0', () => {
    expect(seconds('')).toBe(0)
    expect(seconds('abc')).toBe(0)
    expect(seconds('3:xx')).toBe(0)
  })
})

describe('toTrack', () => {
  it('mapea título, artistas unidos, álbum y duración "3:45" → 225000 ms', () => {
    const track = toTrack({
      id: ID,
      title: 'Canción',
      artists: [{ name: 'A' }, { name: 'B' }],
      album: { name: 'Disco' },
      duration: { text: '3:45' },
      thumbnails: [
        { url: 'chica', width: 60 },
        { url: 'grande', width: 500 }
      ]
    })
    expect(track).toEqual({
      id: ID,
      title: 'Canción',
      artist: 'A, B',
      album: 'Disco',
      durationMs: 225000,
      artworkUrl: 'grande'
    })
  })
  it('prefiere duration.seconds y usa las columnas como respaldo', () => {
    expect(toTrack({ id: ID, title: 'x', duration: { seconds: 10, text: '9:99' } })?.durationMs).toBe(10000)
    const fromCols = toTrack({ id: ID, flex_columns: [{ title: 'Tema' }, { title: 'Artista' }, { title: '2:00' }] })
    expect(fromCols).toMatchObject({ title: 'Tema', artist: 'Artista', durationMs: 120000 })
  })
  it('descarta elementos sin id o con id que no mide 11 caracteres', () => {
    expect(toTrack({ title: 'sin id' })).toBeUndefined()
    expect(toTrack({ id: 'corto', title: 'x' })).toBeUndefined()
    expect(tracksOf([{ id: ID, title: 'ok' }, { title: 'no' }, { id: 'x', title: 'no' }])).toHaveLength(1)
    expect(tracksOf(undefined)).toEqual([])
  })
  it('usa artista y álbum de respaldo', () => {
    expect(toTrack({ id: ID, title: 't' }, 'Banda', 'LP')).toMatchObject({ artist: 'Banda', album: 'LP' })
  })
})

describe('toCollection', () => {
  it('playlist normal, RDCLAK como playlist y RD… como mix', () => {
    expect(toCollection({ id: 'PLabc', title: 'Lista', author: { name: 'Yo' } })).toMatchObject({
      kind: 'playlist',
      name: 'Lista',
      subtitle: 'Yo'
    })
    expect(toCollection({ id: 'RDCLAK5uy_x', title: 'Radio' })?.kind).toBe('playlist')
    expect(toCollection({ id: 'RDAMVMdQw4w9WgXcQ', title: 'Mix' })?.kind).toBe('mix')
  })
  it('respeta el tipo forzado y quita el tipo del subtítulo', () => {
    const c = toCollection({ id: 'PLx', title: 'T', subtitle: { toString: () => 'Álbum • Soda Stereo • 1984' } }, 'album')
    expect(c).toMatchObject({ kind: 'album', subtitle: 'Soda Stereo • 1984' })
  })
  it('descarta sin id', () => {
    expect(toCollection({ title: 'x' })).toBeUndefined()
    expect(collectionsOf([{ id: 'PLa', title: 'a' }, { title: 'b' }])).toHaveLength(1)
  })
})

describe('hasLogin', () => {
  it('detecta SAPISID y su variante segura', () => {
    expect(hasLogin('a=1; SAPISID=x; b=2')).toBe(true)
    expect(hasLogin('__Secure-3PAPISID=x')).toBe(true)
    expect(hasLogin('a=1; XSAPISID=x')).toBe(false)
    expect(hasLogin('')).toBe(false)
  })
})

describe('friendlyError', () => {
  it('sin red → mensaje de conexión', () => {
    expect(friendlyError(new TypeError('fetch failed')).message).toMatch(/conexión a internet/)
    const cause = Object.assign(new Error('x'), { cause: 'getaddrinfo ENOTFOUND www.youtube.com' })
    expect(friendlyError(cause).message).toMatch(/conexión a internet/)
  })
  it('no encontrado y genérico', () => {
    expect(friendlyError(new Error('Video unavailable')).message).toMatch(/No encontré/)
    expect(friendlyError(new Error('algo raro')).message).toMatch(/Inténtalo de nuevo/)
  })
  it('conserva los errores ya legibles y no filtra el texto original', () => {
    const own = new YtCatalogError('Inicia sesión')
    expect(friendlyError(own)).toBe(own)
    expect(friendlyError(new Error('SAPISID=secreto')).message).not.toMatch(/secreto/)
  })
})

describe('withTimeout', () => {
  it('rechaza con mensaje legible si tarda demasiado', async () => {
    await expect(withTimeout(new Promise(() => undefined), 10)).rejects.toThrow(/tardó demasiado/)
  })
  it('deja pasar el resultado', async () => {
    await expect(withTimeout(Promise.resolve(5), 100)).resolves.toBe(5)
  })
})

describe('validación de entrada', () => {
  it('query', () => {
    expect(validQuery('  hola ')).toBe('hola')
    expect(() => validQuery('   ')).toThrow()
    expect(() => validQuery(5)).toThrow()
    expect(() => validQuery('a'.repeat(201))).toThrow(/larga/)
  })
  it('url', () => {
    expect(validUrl(' https://youtu.be/x ')).toBe('https://youtu.be/x')
    expect(() => validUrl('')).toThrow()
    expect(() => validUrl({})).toThrow()
    expect(() => validUrl('a'.repeat(2049))).toThrow(/largo/)
  })
  it('id de lista', () => {
    expect(validCollectionId('PLabc_-123')).toBe('PLabc_-123')
    expect(validCollectionId('LM')).toBe('LM')
    for (const bad of ['', 'a', 'x'.repeat(65), 'a b', 'a/b', '../x', 7, null]) {
      expect(() => validCollectionId(bad)).toThrow()
    }
  })
})

describe('authKey', () => {
  it('ignora cookies que rotan y conserva las de sesión, ordenadas', () => {
    const a = authKey('YSC=1; SAPISID=s; VISITOR_INFO1_LIVE=v; __Secure-3PAPISID=p; __Secure-1PSIDTS=t1')
    const b = authKey('__Secure-3PAPISID=p; YSC=2; VISITOR_INFO1_LIVE=w; SAPISID=s; __Secure-1PSIDTS=t2')
    expect(a).toBe(b)
    expect(a).toBe('SAPISID=s; __Secure-3PAPISID=p')
  })
  it('cambia con otro login y es vacío sin sesión', () => {
    expect(authKey('SAPISID=a')).not.toBe(authKey('SAPISID=b'))
    expect(authKey('YSC=1; PREF=x')).toBe('')
    expect(authKey('')).toBe('')
  })
})

describe('toTrack con artistas nulos', () => {
  it('tolera entradas null o sin nombre', () => {
    const t = toTrack({ id: ID, title: 'x', artists: [null, { name: 'A' }, {}] })
    expect(t?.artist).toBe('A')
  })
})

describe('mixSeedVideo', () => {
  it('saca el video semilla de un mix', () => {
    expect(mixSeedVideo('RDdQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
    expect(mixSeedVideo('RDAMVMdQw4w9WgXcQ')).toBe('dQw4w9WgXcQ')
  })
  it('otros ids no son mixes con semilla', () => {
    expect(mixSeedVideo('PLabc123')).toBeUndefined()
    expect(mixSeedVideo('RDCLAK5uy_nxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx')).toBeUndefined()
  })
})
