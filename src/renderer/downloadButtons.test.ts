import { describe, expect, it } from 'vitest'
import { ADD_TO_PLAYLIST_LABEL, LIKE_LABEL, buttonLabel, menuItems, needsTracks, rowIndexFromText } from './downloadButtons'
import type { DownloadJob } from '@shared/download'

const job = (p: Partial<DownloadJob>): DownloadJob => ({
  id: 'abcdefghijk:mp3',
  videoId: 'abcdefghijk',
  title: 'Tema',
  format: 'mp3',
  status: 'queued',
  percent: 0,
  ...p
})

describe('rowIndexFromText', () => {
  it('lee el número con espacios duros', () => {
    expect(rowIndexFromText('  12. Tema')).toBe(11)
  })
  it('lee el número simple', () => {
    expect(rowIndexFromText('3. x')).toBe(2)
  })
  it('devuelve null sin prefijo', () => {
    expect(rowIndexFromText('sin número')).toBeNull()
    expect(rowIndexFromText('')).toBeNull()
    expect(rowIndexFromText('0. cero')).toBeNull()
  })
})

describe('buttonLabel', () => {
  it('idle sin trabajo', () => {
    const l = buttonLabel(undefined)
    expect(l.state).toBe('idle')
    expect(l.text).toBe('↓')
  })
  it('descargando muestra el porcentaje redondeado', () => {
    expect(buttonLabel(job({ status: 'downloading', percent: 42.6 }))).toMatchObject({ text: '43%', state: 'busy' })
  })
  it('queued, tools y converting muestran puntos suspensivos', () => {
    for (const status of ['queued', 'tools', 'converting'] as const) {
      expect(buttonLabel(job({ status }))).toMatchObject({ text: '…', state: 'busy' })
    }
  })
  it('done', () => {
    expect(buttonLabel(job({ status: 'done', percent: 100 }))).toMatchObject({ text: '✓', state: 'done' })
  })
  it('error lleva el mensaje en title', () => {
    const l = buttonLabel(job({ status: 'error', error: 'Video privado' }))
    expect(l.state).toBe('error')
    expect(l.text).toBe('!')
    expect(l.title).toContain('Video privado')
  })
  it('cancelled vuelve a idle', () => {
    expect(buttonLabel(job({ status: 'cancelled' })).state).toBe('idle')
  })
})

describe('needsTracks', () => {
  it('solo pide pistas si alguna fila tiene número', () => {
    expect(needsTracks([])).toBe(false)
    expect(needsTracks([null, null])).toBe(false)
    expect(needsTracks([null, 0])).toBe(true)
  })
})

describe('menuItems', () => {
  it('↓ solo ofrece MP3 y MP4', () => {
    expect(menuItems('download').map((i) => i.label)).toEqual(['MP3', 'MP4'])
    expect(menuItems('download', { like: false, playlist: false }).map((i) => i.action)).toEqual(['mp3', 'mp4'])
  })
  it('+ ofrece Me gusta y A lista de YouTube…', () => {
    expect(menuItems('add').map((i) => i.label)).toEqual([LIKE_LABEL, ADD_TO_PLAYLIST_LABEL])
    expect(LIKE_LABEL).toBe('Me gusta')
  })
  it('+ omite lo que no tiene manejador', () => {
    expect(menuItems('add', { like: true, playlist: false }).map((i) => i.action)).toEqual(['like'])
    expect(menuItems('add', { like: false, playlist: false })).toEqual([])
  })
  it('el botón ↓ ya no menciona listas de YouTube', () => {
    expect(buttonLabel(undefined).title).not.toMatch(/YouTube/)
  })
})
