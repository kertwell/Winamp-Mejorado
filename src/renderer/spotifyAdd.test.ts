import { describe, expect, it, vi } from 'vitest'
import { addSpotify, spotifyWebampTrack } from './spotifyAdd'

const SA = '4uLU6hMCjMI75M1A2tKUQC'
const SB = '7ouMYWpwJ422jRcDASZB7P'
const SC = '0VjIjW4GlUZAMYd2vXMi3b'
const t = (id: string, durationMs = 180_000) => ({ id, title: `T-${id.slice(0, 3)}`, artist: 'Art', durationMs })

function fakeWebamp(urls: string[] = []) {
  const list = urls.map((url) => ({ url }))
  return {
    list,
    getPlaylistTracks: () => list,
    appendTracks: vi.fn((tracks: { url: string }[]) => {
      list.push(...tracks.map((x) => ({ url: x.url })))
    })
  }
}

describe('spotifyWebampTrack', () => {
  it('spotify://<id>, artista/título y duración en segundos (Webamp no lee la URL)', () => {
    expect(spotifyWebampTrack(t(SA, 200_400))).toEqual({ url: `spotify://${SA}`, duration: 200, metaData: { artist: 'Art', title: 'T-4uL' } })
    expect('duration' in spotifyWebampTrack(t(SA, 0))).toBe(false)
  })
})

describe('addSpotify', () => {
  it('agrega al final sin tocar lo existente y devuelve cuántas agregó', () => {
    const w = fakeWebamp(['media://local/C%3A/a.mp3', 'yt://dQw4w9WgXcQ'])
    expect(addSpotify(w, [t(SA), t(SB)])).toBe(2)
    expect(w.list.map((x) => x.url)).toEqual(['media://local/C%3A/a.mp3', 'yt://dQw4w9WgXcQ', `spotify://${SA}`, `spotify://${SB}`])
  })
  it('segundo clic no duplica; tampoco duplica dentro del mismo lote', () => {
    const w = fakeWebamp()
    addSpotify(w, [t(SA), t(SB)])
    expect(addSpotify(w, [t(SA), t(SB)])).toBe(0)
    expect(w.appendTracks).toHaveBeenCalledTimes(1)
    expect(addSpotify(w, [t(SC), t(SC), t(SA)])).toBe(1)
    expect(w.list.map((x) => x.url)).toEqual([`spotify://${SA}`, `spotify://${SB}`, `spotify://${SC}`])
  })
  it('ignora ids inválidos', () => {
    const w = fakeWebamp()
    expect(addSpotify(w, [t('x:y;rm')])).toBe(0)
    expect(w.appendTracks).not.toHaveBeenCalled()
  })
})
