import { describe, expect, it } from 'vitest'
import { mediaUrl } from '@shared/audio'
import { restoredTracks } from './restoreList'

const YA = 'dQw4w9WgXcQ'
const YB = 'aaaaaaaaaaa'

describe('restoredTracks', () => {
  it('conserva el orden original intercalando local y YouTube, con duración en segundos', () => {
    const tracks = restoredTracks(['C:/m/uno.mp3', `yt://${YA}`, 'C:/m/dos.mp3', `yt://${YB}`], new Set(), {
      [YA]: { title: 'Tema', artist: 'Yo', durationMs: 212_400 }
    })
    expect(tracks.map((t) => t.url)).toEqual([mediaUrl('C:/m/uno.mp3'), `yt://${YA}`, mediaUrl('C:/m/dos.mp3'), `yt://${YB}`])
    expect(tracks[1]).toMatchObject({ duration: 212, metaData: { title: 'Tema', artist: 'Yo' } })
    expect(tracks[3]).toMatchObject({ metaData: { title: YB, artist: '' } })
    expect('duration' in tracks[3]).toBe(false)
  })
  it('omite los locales que faltan pero no los de YouTube', () => {
    const tracks = restoredTracks(['C:/m/uno.mp3', `yt://${YA}`, 'C:/m/dos.mp3'], new Set(['C:/m/uno.mp3']), {})
    expect(tracks.map((t) => t.url)).toEqual([`yt://${YA}`, mediaUrl('C:/m/dos.mp3')])
  })
  it('restaura entradas spotify:// con sus metadatos (o el id si no hay) sin romper el resto', () => {
    const SA = '4uLU6hMCjMI75M1A2tKUQC'
    const SB = '7ouMYWpwJ422jRcDASZB7P'
    const tracks = restoredTracks([`spotify://${SA}`, 'C:/m/uno.mp3', `spotify://${SB}`], new Set(), {
      [`spotify:${SA}`]: { title: 'Tema', artist: 'Yo', durationMs: 200_000 }
    })
    expect(tracks.map((t) => t.url)).toEqual([`spotify://${SA}`, mediaUrl('C:/m/uno.mp3'), `spotify://${SB}`])
    expect(tracks[0]).toMatchObject({ duration: 200, metaData: { title: 'Tema', artist: 'Yo' } })
    expect(tracks[2]).toMatchObject({ metaData: { title: SB, artist: '' } })
    expect('duration' in tracks[2]).toBe(false)
  })
  it('lista antigua de solo rutas', () => {
    expect(restoredTracks(['C:/a.mp3'], new Set(), {}).map((t) => t.url)).toEqual([mediaUrl('C:/a.mp3')])
  })
})
