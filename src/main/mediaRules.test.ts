import { describe, expect, it } from 'vitest'
import { isLocalAbsolutePath, mimeFor, parseRange, validateMediaPath } from './mediaRules'

describe('parseRange', () => {
  it('sin cabecera: archivo completo', () => {
    expect(parseRange(null, 1000)).toEqual({ kind: 'full' })
    expect(parseRange('', 1000)).toEqual({ kind: 'full' })
  })
  it('bytes=a-', () => {
    expect(parseRange('bytes=100-', 1000)).toEqual({ kind: 'range', start: 100, end: 999 })
    expect(parseRange('bytes=0-', 1000)).toEqual({ kind: 'range', start: 0, end: 999 })
  })
  it('bytes=a-b (b se recorta al final)', () => {
    expect(parseRange('bytes=0-499', 1000)).toEqual({ kind: 'range', start: 0, end: 499 })
    expect(parseRange('bytes=900-5000', 1000)).toEqual({ kind: 'range', start: 900, end: 999 })
    expect(parseRange('bytes=5-5', 1000)).toEqual({ kind: 'range', start: 5, end: 5 })
  })
  it('bytes=-n (sufijo)', () => {
    expect(parseRange('bytes=-100', 1000)).toEqual({ kind: 'range', start: 900, end: 999 })
    expect(parseRange('bytes=-5000', 1000)).toEqual({ kind: 'range', start: 0, end: 999 })
  })
  it('inválidos: 416', () => {
    for (const header of [
      'bytes=1000-',
      'bytes=2000-3000',
      'bytes=500-100',
      'bytes=-0',
      'bytes=-',
      'bytes=abc',
      'bytes=a-b',
      'items=0-1',
      'bytes=0-1-2',
      'bytes=-1-',
      'bytes=99999999999999999999-',
      'bytes = 0-1'
    ]) {
      expect(parseRange(header, 1000), header).toEqual({ kind: 'invalid' })
    }
  })
  it('archivo vacío: cualquier rango es inválido', () => {
    expect(parseRange('bytes=0-', 0)).toEqual({ kind: 'invalid' })
    expect(parseRange(null, 0)).toEqual({ kind: 'full' })
  })
  it('varios rangos: se ignora la cabecera (respuesta completa, permitido por RFC 9110)', () => {
    expect(parseRange('bytes=0-1,5-6', 1000)).toEqual({ kind: 'full' })
  })
})

describe('isLocalAbsolutePath', () => {
  it('win32', () => {
    expect(isLocalAbsolutePath('D:\\Música\\a.mp3', 'win32')).toBe(true)
    expect(isLocalAbsolutePath('d:/a/b.mp3', 'win32')).toBe(true)
    for (const p of ['\\\\host\\share\\a.mp3', '//host/share/a.mp3', '\\\\.\\C:\\a.mp3', '\\\\?\\C:\\a.mp3', 'a.mp3', '\\a.mp3', 'C:a.mp3', '..\\a.mp3', '']) {
      expect(isLocalAbsolutePath(p, 'win32'), p).toBe(false)
    }
  })
  it('posix', () => {
    expect(isLocalAbsolutePath('/home/a.mp3', 'linux')).toBe(true)
    expect(isLocalAbsolutePath('//host/a.mp3', 'linux')).toBe(false)
    expect(isLocalAbsolutePath('a.mp3', 'linux')).toBe(false)
  })
})

describe('validateMediaPath', () => {
  it('devuelve la ruta normalizada si es válida', () => {
    expect(validateMediaPath('D:\\Música\\a.MP3', 'win32')).toBe('D:\\Música\\a.MP3')
    expect(validateMediaPath('D:/Música/./a.mp3', 'win32')).toBe('D:\\Música\\a.mp3')
    expect(validateMediaPath('/home/u/a.flac', 'linux')).toBe('/home/u/a.flac')
  })
  it('rechaza lo que no es audio', () => {
    expect(validateMediaPath('D:\\a\\b.txt', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\b.exe', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\b', 'win32')).toBeNull()
  })
  it('rechaza UNC, dispositivos y rutas relativas', () => {
    expect(validateMediaPath('\\\\host\\share\\a.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('\\\\.\\PhysicalDrive0\\a.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('\\\\?\\C:\\a.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('a.mp3', 'win32')).toBeNull()
  })
  it('rechaza ".." aunque terminaría dentro', () => {
    expect(validateMediaPath('D:\\a\\..\\b\\c.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\b\\..\\..\\c.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('/a/../b.mp3', 'linux')).toBeNull()
  })
  it('rechaza NUL, flujos alternativos y nombres de dispositivo de Windows', () => {
    expect(validateMediaPath('D:\\a\\b.mp3\0.txt', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\b.txt:x.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\CON.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\nul.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\com1.mp3', 'win32')).toBeNull()
    expect(validateMediaPath('D:\\a\\console.mp3', 'win32')).toBe('D:\\a\\console.mp3')
  })
  it('rechaza no-cadenas y rutas enormes', () => {
    expect(validateMediaPath(undefined, 'win32')).toBeNull()
    expect(validateMediaPath(42, 'win32')).toBeNull()
    expect(validateMediaPath(`D:\\${'a'.repeat(40000)}.mp3`, 'win32')).toBeNull()
  })
})

describe('mimeFor', () => {
  it('tipos por extensión', () => {
    expect(mimeFor('a.mp3')).toBe('audio/mpeg')
    expect(mimeFor('a.M4A')).toBe('audio/mp4')
    expect(mimeFor('a.aac')).toBe('audio/aac')
    expect(mimeFor('a.flac')).toBe('audio/flac')
    expect(mimeFor('a.wav')).toBe('audio/wav')
    expect(mimeFor('a.ogg')).toBe('audio/ogg')
    expect(mimeFor('a.opus')).toBe('audio/ogg')
    expect(mimeFor('a.wma')).toBe('audio/x-ms-wma')
  })
})
