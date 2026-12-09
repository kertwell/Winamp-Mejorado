import { describe, it, expect } from 'vitest'
import { parseYouTubeLink, isYouTubeUrl, ytUrl, videoIdFromYtUrl, isMixList, playlistEditId, isEditablePlaylistId } from './youtube'

const ID = 'dQw4w9WgXcQ'

describe('parseYouTubeLink', () => {
  it('youtu.be, music.youtube.com y shorts dan videoId', () => {
    expect(parseYouTubeLink(`https://youtu.be/${ID}?si=xyz`)).toEqual({ videoId: ID })
    expect(parseYouTubeLink(`https://music.youtube.com/watch?v=${ID}`)).toEqual({ videoId: ID })
    expect(parseYouTubeLink(`https://www.youtube.com/shorts/${ID}`)).toEqual({ videoId: ID })
  })
  it('video + lista da ambos', () => {
    expect(parseYouTubeLink(`https://www.youtube.com/watch?v=${ID}&list=PLabc123`)).toEqual({ videoId: ID, listId: 'PLabc123' })
  })
  it('rechaza hosts ajenos y texto con espacios', () => {
    expect(parseYouTubeLink(`https://example.com/watch?v=${ID}`)).toBeNull()
    expect(parseYouTubeLink('soda stereo')).toBeNull()
  })
  it('youtube.com sin video ni lista: null, pero isYouTubeUrl verdadero', () => {
    expect(parseYouTubeLink('https://www.youtube.com/')).toBeNull()
    expect(isYouTubeUrl('https://www.youtube.com/')).toBe(true)
    expect(isYouTubeUrl('https://example.com/')).toBe(false)
  })
})

describe('yt://', () => {
  it('ida y vuelta', () => {
    expect(ytUrl(ID)).toBe(`yt://${ID}`)
    expect(videoIdFromYtUrl(ytUrl(ID))).toBe(ID)
  })
  it('null si no es yt:// válido', () => {
    expect(videoIdFromYtUrl('media://local/x')).toBeNull()
    expect(videoIdFromYtUrl('yt://corto')).toBeNull()
  })
})

describe('isMixList', () => {
  it('detecta mixes RD pero no RDCLAK ni playlists', () => {
    expect(isMixList('RDabc')).toBe(true)
    expect(isMixList('RDCLAKxyz')).toBe(false)
    expect(isMixList('PLabc')).toBe(false)
  })
})

describe('playlistEditId / isEditablePlaylistId', () => {
  it('quita el prefijo VL y valida el patrón', () => {
    expect(playlistEditId('VLPLabc123')).toBe('PLabc123')
    expect(playlistEditId('PLabc123')).toBe('PLabc123')
    for (const bad of ['', 'x', 'a b', 'PL/x', 'a'.repeat(65), 5, null]) expect(playlistEditId(bad)).toBeUndefined()
  })
  it('solo ofrece listas PL…; excluye Me gusta, mixes, álbumes y episodios', () => {
    expect(isEditablePlaylistId('VLPLabc123')).toBe(true)
    for (const id of ['LM', 'VLLM', 'RDAMVMdQw4w9WgXcQ', 'RDCLAKxx', 'MPREb_abc', 'VLOLAK5uy_abc', 'SE', 'x', 5]) {
      expect(isEditablePlaylistId(id)).toBe(false)
    }
  })
})
