import { describe, expect, it } from 'vitest'
import { externalUrlToOpen, isAppUrl } from './navigation'

describe('isAppUrl', () => {
  const dev = 'http://localhost:5173/'
  const prod = 'file:///C:/app/out/renderer/index.html'

  it('en desarrollo acepta el mismo origen (cualquier ruta o hash)', () => {
    expect(isAppUrl('http://localhost:5173/', dev)).toBe(true)
    expect(isAppUrl('http://localhost:5173/index.html#x', dev)).toBe(true)
  })

  it('en desarrollo rechaza otros orígenes', () => {
    expect(isAppUrl('http://localhost:5174/', dev)).toBe(false)
    expect(isAppUrl('https://webamp.org/about', dev)).toBe(false)
    expect(isAppUrl('file:///C:/app/out/renderer/index.html', dev)).toBe(false)
  })

  it('empaquetada acepta solo el mismo index.html (con query o hash)', () => {
    expect(isAppUrl('file:///C:/app/out/renderer/index.html', prod)).toBe(true)
    expect(isAppUrl('file:///C:/app/out/renderer/index.html#a', prod)).toBe(true)
  })

  it('empaquetada rechaza otros archivos y otros esquemas', () => {
    expect(isAppUrl('file:///C:/Users/x/song.mp3', prod)).toBe(false)
    expect(isAppUrl('file:///C:/app/out/renderer/other.html', prod)).toBe(false)
    expect(isAppUrl('https://webamp.org/about', prod)).toBe(false)
    expect(isAppUrl('media://local/C%3A%5Cx.mp3', prod)).toBe(false)
  })

  it('rechaza URLs mal formadas', () => {
    expect(isAppUrl('no es url', prod)).toBe(false)
    expect(isAppUrl(prod, 'no es url')).toBe(false)
  })
})

describe('externalUrlToOpen', () => {
  it('solo deja pasar https', () => {
    expect(externalUrlToOpen('https://webamp.org/about')).toBe('https://webamp.org/about')
    expect(externalUrlToOpen('http://webamp.org/')).toBeNull()
    expect(externalUrlToOpen('file:///C:/Windows/System32/calc.exe')).toBeNull()
    expect(externalUrlToOpen('javascript:alert(1)')).toBeNull()
    expect(externalUrlToOpen('ms-settings:')).toBeNull()
    expect(externalUrlToOpen('')).toBeNull()
  })
})
