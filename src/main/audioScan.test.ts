import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { collectAudioPaths } from './audioScan'

let root: string
const touch = (...parts: string[]): string => {
  const file = join(root, ...parts)
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(file, 'x')
  return file
}

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'winap-scan-'))
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

describe('collectAudioPaths', () => {
  it('recorre recursivamente, filtra audio y ordena de forma natural por ruta completa', async () => {
    const dir = join(root, 'a')
    const f10 = touch('a', '10.mp3')
    const f2 = touch('a', '2.mp3')
    touch('a', 'notas.txt')
    const sub = touch('a', 'sub', '1.FLAC')
    const { paths, truncated } = await collectAudioPaths([dir])
    expect(truncated).toBe(false)
    expect(paths).toEqual([f2, f10, sub].sort((x, y) => x.localeCompare(y, undefined, { numeric: true, sensitivity: 'base' })))
    expect(paths.indexOf(f2)).toBeLessThan(paths.indexOf(f10))
  })

  it('acepta archivos sueltos, ignora no-audio, rutas inexistentes y relativas, y quita duplicados', async () => {
    const song = touch('b', 'song.ogg')
    const text = touch('b', 'x.txt')
    const { paths } = await collectAudioPaths([song, song, text, join(root, 'no-existe.mp3'), 'relativa.mp3', join(root, 'b')])
    expect(paths).toEqual([song])
  })

  it('respeta el tope y avisa de que truncó', async () => {
    for (let i = 0; i < 5; i++) touch('c', `${i}.mp3`)
    const { paths, truncated } = await collectAudioPaths([join(root, 'c')], { max: 3 })
    expect(paths).toHaveLength(3)
    expect(truncated).toBe(true)
  })

  it('se detiene al superar el tope de entradas examinadas y lo avisa', async () => {
    for (let i = 0; i < 6; i++) touch('e', `n${i}.txt`)
    touch('e', 'z.mp3')
    const { paths, truncated } = await collectAudioPaths([join(root, 'e')], { maxEntries: 3 })
    expect(truncated).toBe(true)
    expect(paths).toEqual([])
  })

  it('se detiene al agotar el tiempo', async () => {
    touch('f', 'a.mp3')
    const { paths, truncated } = await collectAudioPaths([join(root, 'f')], { timeBudgetMs: -1 })
    expect(truncated).toBe(true)
    expect(paths).toEqual([])
  })

  it('no marca truncado si todo cabe', async () => {
    touch('g', 'a.mp3')
    expect((await collectAudioPaths([join(root, 'g')])).truncated).toBe(false)
  })

  it('no se cuelga con un bucle de enlaces simbólicos', async () => {
    const dir = join(root, 'd')
    const song = touch('d', 'sub', 'a.mp3')
    try {
      symlinkSync(dir, join(root, 'd', 'sub', 'loop'), 'junction')
    } catch {
      return // sin permisos para crear enlaces: no se puede probar aquí
    }
    const { paths } = await collectAudioPaths([dir])
    expect(paths).toEqual([song])
  })

  it('tolera directorios ilegibles/inexistentes', async () => {
    const { paths, truncated } = await collectAudioPaths([join(root, 'nada', 'de', 'esto')])
    expect(paths).toEqual([])
    expect(truncated).toBe(false)
  })
})
