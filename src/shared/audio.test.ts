import { describe, expect, it } from 'vitest'
import { isAudioFile, mediaUrl, naturalCompare, pathFromMediaUrl, titleFromPath } from './audio'

describe('isAudioFile', () => {
  it('acepta extensiones de audio sin importar mayúsculas', () => {
    for (const name of ['a.MP3', 'a.m4a', 'a.aac', 'a.flac', 'a.wav', 'a.ogg', 'a.opus', 'a.wma']) {
      expect(isAudioFile(name)).toBe(true)
    }
  })
  it('rechaza lo demás', () => {
    for (const name of ['a.txt', 'mp3', 'a.mp3.exe', '', 'a.mp3 ', '.mp3x', 'folder.mp3/']) {
      expect(isAudioFile(name)).toBe(false)
    }
  })
})

describe('titleFromPath', () => {
  it('quita carpeta y extensión', () => {
    expect(titleFromPath('D:\\Música\\Mi canción #1 (100%).mp3')).toBe('Mi canción #1 (100%)')
    expect(titleFromPath('/home/u/a.b.flac')).toBe('a.b')
  })
  it('sin extensión deja el nombre', () => {
    expect(titleFromPath('C:\\x\\README')).toBe('README')
  })
})

describe('mediaUrl / pathFromMediaUrl', () => {
  const paths = [
    'D:\\Música\\Mi canción #1 (100%) & más.mp3',
    'C:\\a b\\c%20d\\e?f=g#h.flac',
    `D:\\${'x'.repeat(130)}\\${'y'.repeat(130)}.mp3`,
    '/home/usuario/música/ñandú.ogg'
  ]
  it('ida y vuelta exacta', () => {
    for (const p of paths) {
      expect(pathFromMediaUrl(mediaUrl(p))).toBe(p)
    }
  })
  it('es una URL media://local/ válida que sobrevive al parser de URL', () => {
    for (const p of paths) {
      const url = mediaUrl(p)
      expect(url.startsWith('media://local/')).toBe(true)
      const parsed = new URL(url)
      expect(parsed.hostname).toBe('local')
      expect(parsed.search).toBe('')
      expect(parsed.hash).toBe('')
      expect(pathFromMediaUrl(parsed.href)).toBe(p)
    }
  })
  it('pathFromMediaUrl rechaza otras URLs', () => {
    expect(() => pathFromMediaUrl('http://local/x')).toThrow()
    expect(() => pathFromMediaUrl('media://otro/x')).toThrow()
    expect(() => pathFromMediaUrl('media://local/%E0%A4%A')).toThrow()
  })
})

describe('naturalCompare', () => {
  it('2 antes que 10', () => {
    expect(naturalCompare('2.mp3', '10.mp3')).toBeLessThan(0)
    expect(naturalCompare('10.mp3', '2.mp3')).toBeGreaterThan(0)
    expect(naturalCompare('a.mp3', 'A.mp3')).toBe(0)
  })
  it('ordena rutas completas', () => {
    const list = ['D:\\m\\10.mp3', 'D:\\m\\2.mp3', 'D:\\a\\9.mp3']
    expect(list.sort(naturalCompare)).toEqual(['D:\\a\\9.mp3', 'D:\\m\\2.mp3', 'D:\\m\\10.mp3'])
  })
})
