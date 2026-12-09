import { describe, expect, it } from 'vitest'
import type { YtCollection } from '@shared/types'
import { editableLists } from './ui/YtPlaylistDialog'

const c = (id: string, kind: YtCollection['kind'] = 'playlist'): YtCollection => ({ id, name: id, kind })

describe('editableLists', () => {
  it('deja solo playlists PL…, sin álbumes, mixes, Me gusta ni repetidas', () => {
    const out = editableLists([c('VLPLa'), c('VLPLa'), c('VLPLb'), c('LM'), c('VLOLAK5uy_x'), c('MPREb_x', 'album'), c('RDAMVMdQw4w9WgXcQ', 'mix'), c('VLPLc', 'album')])
    expect(out.map((l) => l.id)).toEqual(['VLPLa', 'VLPLb'])
  })
})
