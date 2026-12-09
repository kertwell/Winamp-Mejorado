import { describe, expect, it } from 'vitest'
import { DEFAULT_VIDEO_TITLE, MAX_VIDEO_TITLE, videoWindowTitle } from './videoTitle'

describe('videoWindowTitle', () => {
  it('usa el título de la pista', () => {
    expect(videoWindowTitle('Phil Collins - In the Air Tonight')).toBe('Phil Collins - In the Air Tonight')
  })
  it('limpia espacios y caracteres de control', () => {
    expect(videoWindowTitle('  Tema \n\t raro\u0000  ')).toBe('Tema raro')
  })
  it('recorta títulos larguísimos', () => {
    expect(videoWindowTitle('a'.repeat(500))).toHaveLength(MAX_VIDEO_TITLE)
  })
  it('sin texto utilizable, el título por defecto', () => {
    expect(videoWindowTitle('')).toBe(DEFAULT_VIDEO_TITLE)
    expect(videoWindowTitle('   \n ')).toBe(DEFAULT_VIDEO_TITLE)
    expect(videoWindowTitle(42)).toBe(DEFAULT_VIDEO_TITLE)
    expect(videoWindowTitle(undefined)).toBe(DEFAULT_VIDEO_TITLE)
  })
})
