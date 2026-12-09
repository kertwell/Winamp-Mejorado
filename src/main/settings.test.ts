import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createSettings } from './settings'

describe('settings', () => {
  let dir: string
  let file: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'winap-settings-'))
    file = join(dir, 'settings.json')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('sin archivo devuelve {}', () => {
    expect(createSettings(file).get()).toEqual({})
  })

  it('update fusiona sin perder claves y persiste', () => {
    const settings = createSettings(file)
    settings.update({ zoom: 2 })
    settings.update({ skinUrl: 'skin://abc/skin.wsz' })
    expect(settings.get()).toEqual({ zoom: 2, skinUrl: 'skin://abc/skin.wsz' })
    expect(createSettings(file).get()).toEqual({ zoom: 2, skinUrl: 'skin://abc/skin.wsz' })
  })

  it('un JSON corrupto no lanza y se trata como {}', () => {
    writeFileSync(file, '{ esto no es json')
    const settings = createSettings(file)
    expect(settings.get()).toEqual({})
    settings.update({ zoom: 1.5 })
    expect(createSettings(file).get()).toEqual({ zoom: 1.5 })
  })

  it('un JSON que no es objeto se trata como {}', () => {
    writeFileSync(file, '[1,2]')
    expect(createSettings(file).get()).toEqual({})
  })

  it('update con undefined borra la clave y no deja temporales', () => {
    const settings = createSettings(file)
    settings.update({ skinUrl: 'x', zoom: 1 })
    settings.update({ skinUrl: undefined })
    expect(settings.get()).toEqual({ zoom: 1 })
    expect(readdirSync(dir)).toEqual(['settings.json'])
  })
})
