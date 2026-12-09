import { describe, expect, it } from 'vitest'
import { buttonLabel, needsTracks, rowIndexFromText } from './downloadButtons'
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
