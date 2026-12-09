import { describe, expect, it } from 'vitest'
import { boundingBox, clampToWorkArea, contentSizeFor, isValidSize, needsMove, stackVertically, stepZoom, menuExtent } from './layout'

describe('boundingBox', () => {
  it('devuelve null con la lista vacía', () => {
    expect(boundingBox([])).toBeNull()
  })

  it('envuelve ventanas apiladas', () => {
    expect(
      boundingBox([
        { x: 0, y: 0, width: 275, height: 116 },
        { x: 0, y: 116, width: 275, height: 116 }
      ])
    ).toEqual({ x: 0, y: 0, width: 275, height: 232 })
  })

  it('con rectángulos desplazados usa x/y mínimos', () => {
    expect(
      boundingBox([
        { x: 40, y: 10, width: 275, height: 116 },
        { x: 60, y: 126, width: 300, height: 200 }
      ])
    ).toEqual({ x: 40, y: 10, width: 320, height: 316 })
  })
})

describe('stackVertically', () => {
  const main = { key: 'main', x: 860, y: 800, width: 275, height: 116 }
  it('sube la lista al cerrar el ecualizador (sin hueco)', () => {
    const playlist = { key: 'playlist', x: 860, y: 1032, width: 275, height: 116 }
    const pos = stackVertically([main, playlist])
    expect(pos).toEqual({ main: { x: 860, y: 800 }, playlist: { x: 860, y: 916 } })
    expect(needsMove([main, playlist], pos)).toBe(true)
  })

  it('al reabrir el ecualizador encima de la lista la empuja hacia abajo', () => {
    const eq = { key: 'equalizer', x: 860, y: 916, width: 275, height: 116 }
    const playlist = { key: 'playlist', x: 860, y: 916, width: 275, height: 200 }
    expect(stackVertically([playlist, eq, main])).toEqual({
      main: { x: 860, y: 800 },
      equalizer: { x: 860, y: 916 },
      playlist: { x: 860, y: 1032 }
    })
  })

  it('no mueve nada si ya está apilado', () => {
    const eq = { key: 'equalizer', x: 860, y: 916, width: 275, height: 116 }
    const ws = [main, eq]
    expect(needsMove(ws, stackVertically(ws))).toBe(false)
    expect(stackVertically([])).toEqual({})
  })
})

describe('stepZoom', () => {
  it('sube y baja por los pasos y se queda en los extremos', () => {
    expect(stepZoom(1, 1)).toBe(1.25)
    expect(stepZoom(2, 1)).toBe(2.5)
    expect(stepZoom(3, 1)).toBe(3)
    expect(stepZoom(1.5, -1)).toBe(1.25)
    expect(stepZoom(1, -1)).toBe(1)
    expect(stepZoom(2.5, 0)).toBe(1)
  })
})

describe('contentSizeFor', () => {
  it('multiplica por el zoom y redondea', () => {
    expect(contentSizeFor({ width: 275, height: 116 }, 1.25)).toEqual({ width: 344, height: 145 })
    expect(contentSizeFor({ width: 275, height: 232 }, 1)).toEqual({ width: 275, height: 232 })
  })
})

describe('isValidSize', () => {
  it('acepta solo números finitos positivos', () => {
    expect(isValidSize({ width: 275, height: 116 })).toBe(true)
    expect(isValidSize({ width: 0, height: 116 })).toBe(false)
    expect(isValidSize({ width: Number.NaN, height: 1 })).toBe(false)
    expect(isValidSize({ width: '1', height: 1 })).toBe(false)
    expect(isValidSize(null)).toBe(false)
  })
})

describe('clampToWorkArea', () => {
  const area = { x: 1920, y: 0, width: 1536, height: 824 }

  it('no mueve si ya cabe', () => {
    expect(clampToWorkArea({ x: 2000, y: 100 }, { width: 480, height: 400 }, area)).toEqual({ x: 2000, y: 100 })
  })

  it('mete la ventana que se sale por la derecha y por abajo', () => {
    expect(clampToWorkArea({ x: 3300, y: 700 }, { width: 480, height: 400 }, area)).toEqual({ x: 2976, y: 424 })
  })

  it('mete la ventana que se sale por la izquierda y por arriba', () => {
    expect(clampToWorkArea({ x: 1800, y: -50 }, { width: 480, height: 400 }, area)).toEqual({ x: 1920, y: 0 })
  })

  it('si no cabe en un eje se alinea al inicio del área', () => {
    expect(clampToWorkArea({ x: 2500, y: 300 }, { width: 2000, height: 900 }, area)).toEqual({ x: 1920, y: 0 })
  })

  it('funciona con áreas en coordenadas negativas (monitor a la izquierda)', () => {
    const left = { x: -1280, y: 0, width: 1280, height: 984 }
    expect(clampToWorkArea({ x: -100, y: 900 }, { width: 480, height: 400 }, left)).toEqual({ x: -480, y: 584 })
  })
})

describe('menuExtent', () => {
  const origin = { x: 0, y: 0 }
  it('un menú dentro de la caja se queda igual', () => {
    expect(menuExtent({ x: 10, y: 20, width: 100, height: 50 }, origin)).toEqual({ x: 10, y: 20, width: 100, height: 50 })
  })
  it('un menú que sobresale por arriba/izquierda se recorta al origen', () => {
    expect(menuExtent({ x: -30, y: -10, width: 100, height: 50 }, origin)).toEqual({ x: 0, y: 0, width: 70, height: 40 })
  })
  it('un menú sin tamaño o fuera del origen se ignora', () => {
    expect(menuExtent({ x: 5, y: 5, width: 0, height: 20 }, origin)).toBeNull()
    expect(menuExtent({ x: -100, y: 0, width: 50, height: 20 }, origin)).toBeNull()
  })
})
