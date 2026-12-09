import { describe, expect, it } from 'vitest'
import {
  fitToWorkAreas,
  NO_VIDEO_CSS,
  sanitizeVideoWindow,
  showsNoVideoLabel,
  VIDEO_CSS,
  VIDEO_MIN_SIZE
} from './videoMode'

const PRIMARY = { x: 0, y: 0, width: 1920, height: 1040 }
const SECOND = { x: 1920, y: 0, width: 1280, height: 984 }
const FALLBACK = { width: 854, height: 480 }

describe('fitToWorkAreas', () => {
  it('guardado dentro de un área ⇒ igual', () => {
    const saved = { x: 100, y: 50, width: 800, height: 450 }
    expect(fitToWorkAreas(saved, [PRIMARY, SECOND], FALLBACK)).toEqual(saved)
    const onSecond = { x: 2000, y: 100, width: 640, height: 360 }
    expect(fitToWorkAreas(onSecond, [PRIMARY, SECOND], FALLBACK)).toEqual(onSecond)
  })

  it('guardado en un monitor ausente ⇒ cae dentro de la primera área', () => {
    const r = fitToWorkAreas({ x: 3500, y: 200, width: 800, height: 450 }, [PRIMARY], FALLBACK)
    expect(r.width).toBe(800)
    expect(r.height).toBe(450)
    expect(r.x).toBeGreaterThanOrEqual(PRIMARY.x)
    expect(r.y).toBeGreaterThanOrEqual(PRIMARY.y)
    expect(r.x + r.width).toBeLessThanOrEqual(PRIMARY.x + PRIMARY.width)
    expect(r.y + r.height).toBeLessThanOrEqual(PRIMARY.y + PRIMARY.height)
  })

  it('a medio salir de un área ⇒ se mete en el área con la que más se solapa', () => {
    const r = fitToWorkAreas({ x: 2900, y: 900, width: 640, height: 360 }, [PRIMARY, SECOND], FALLBACK)
    expect(r).toEqual({ x: SECOND.x + SECOND.width - 640, y: SECOND.height - 360, width: 640, height: 360 })
  })

  it('tamaño mayor que el área ⇒ se reduce', () => {
    const r = fitToWorkAreas({ x: -50, y: -50, width: 5000, height: 3000 }, [SECOND], FALLBACK)
    expect(r).toEqual(SECOND)
  })

  it('tamaño absurdamente chico ⇒ se lleva al mínimo', () => {
    const r = fitToWorkAreas({ x: 10, y: 10, width: 3, height: 2 }, [PRIMARY], FALLBACK)
    expect(r).toEqual({ x: 10, y: 10, ...VIDEO_MIN_SIZE })
  })

  it('sin guardado ⇒ fallback centrado en la primera área', () => {
    expect(fitToWorkAreas(undefined, [SECOND, PRIMARY], FALLBACK)).toEqual({
      x: SECOND.x + Math.round((SECOND.width - 854) / 2),
      y: SECOND.y + Math.round((SECOND.height - 480) / 2),
      ...FALLBACK
    })
  })

  it('fallback más grande que el área ⇒ ocupa el área', () => {
    const small = { x: 0, y: 0, width: 800, height: 400 }
    expect(fitToWorkAreas(undefined, [small], FALLBACK)).toEqual(small)
  })

  it('valores no finitos cuentan como sin guardado; sin áreas devuelve lo que hay', () => {
    expect(fitToWorkAreas({ x: NaN, y: 0, width: 800, height: 450 }, [PRIMARY], FALLBACK)).toEqual(
      fitToWorkAreas(undefined, [PRIMARY], FALLBACK)
    )
    expect(fitToWorkAreas(undefined, [], FALLBACK)).toEqual({ x: 0, y: 0, ...FALLBACK })
  })

  it('monitores con origen negativo (a la izquierda / arriba del principal)', () => {
    const LEFT = { x: -1366, y: 0, width: 1366, height: 720 }
    const ABOVE = { x: 0, y: -1080, width: 1920, height: 1032 }
    const onLeft = { x: -1200, y: 100, width: 800, height: 450 }
    expect(fitToWorkAreas(onLeft, [PRIMARY, LEFT], FALLBACK)).toEqual(onLeft)
    const onAbove = { x: 300, y: -900, width: 800, height: 450 }
    expect(fitToWorkAreas(onAbove, [PRIMARY, ABOVE], FALLBACK)).toEqual(onAbove)
    // Más allá del borde izquierdo del monitor izquierdo: se mete en él (no en el principal).
    expect(fitToWorkAreas({ x: -1500, y: 400, width: 800, height: 450 }, [PRIMARY, LEFT], FALLBACK)).toEqual({
      x: -1366,
      y: 720 - 450,
      width: 800,
      height: 450
    })
    // Sin guardado y con el izquierdo primero: centrado en él.
    expect(fitToWorkAreas(undefined, [LEFT, PRIMARY], FALLBACK)).toEqual({
      x: -1366 + Math.round((1366 - 854) / 2),
      y: Math.round((720 - 480) / 2),
      ...FALLBACK
    })
  })

  it('ventana a caballo entre dos monitores: queda entera en el que más la contiene (empate: el primero)', () => {
    const LEFT = { x: -1366, y: 0, width: 1366, height: 720 }
    // 600 px en el principal, 200 en el izquierdo ⇒ principal.
    expect(fitToWorkAreas({ x: -200, y: 100, width: 800, height: 450 }, [LEFT, PRIMARY], FALLBACK)).toEqual({
      x: 0,
      y: 100,
      width: 800,
      height: 450
    })
    // Mitad y mitad ⇒ el primero de la lista.
    expect(fitToWorkAreas({ x: -400, y: 100, width: 800, height: 450 }, [PRIMARY, LEFT], FALLBACK)).toEqual({
      x: 0,
      y: 100,
      width: 800,
      height: 450
    })
    expect(fitToWorkAreas({ x: -400, y: 100, width: 800, height: 450 }, [LEFT, PRIMARY], FALLBACK)).toEqual({
      x: -800,
      y: 100,
      width: 800,
      height: 450
    })
  })

  it('devuelve enteros', () => {
    const r = fitToWorkAreas({ x: 10.4, y: 20.6, width: 640.5, height: 360.2 }, [PRIMARY], FALLBACK)
    for (const n of [r.x, r.y, r.width, r.height]) expect(Number.isInteger(n)).toBe(true)
  })
})

describe('sanitizeVideoWindow', () => {
  it('acepta un valor válido', () => {
    const v = { x: -1200, y: 30, width: 800, height: 450, fullscreen: true }
    expect(sanitizeVideoWindow(v)).toEqual(v)
  })
  it('descarta lo que no es válido', () => {
    expect(sanitizeVideoWindow(undefined)).toBeUndefined()
    expect(sanitizeVideoWindow('x')).toBeUndefined()
    expect(sanitizeVideoWindow({ x: 0, y: 0, width: 0, height: 450, fullscreen: false })).toBeUndefined()
    expect(sanitizeVideoWindow({ x: 0, y: '1', width: 800, height: 450, fullscreen: false })).toBeUndefined()
    expect(sanitizeVideoWindow({ x: Infinity, y: 0, width: 800, height: 450 })).toBeUndefined()
  })
  it('fullscreen ausente o no booleano ⇒ false', () => {
    expect(sanitizeVideoWindow({ x: 0, y: 0, width: 800, height: 450 })).toEqual({
      x: 0,
      y: 0,
      width: 800,
      height: 450,
      fullscreen: false
    })
  })
})

describe('showsNoVideoLabel (misma fuente que hasVideo)', () => {
  const s = {
    videoId: 'dQw4w9WgXcQ',
    state: 'playing' as const,
    positionMs: 1000,
    durationMs: 1000,
    ad: false,
    hasVideo: false
  }
  it('tema actual sin video, sonando o en pausa ⇒ aviso', () => {
    expect(showsNoVideoLabel(s, 'dQw4w9WgXcQ')).toBe(true)
    expect(showsNoVideoLabel({ ...s, state: 'paused' }, 'dQw4w9WgXcQ')).toBe(true)
  })
  it('con video, anuncio, cargando, otro tema o nada cargado ⇒ sin aviso', () => {
    expect(showsNoVideoLabel({ ...s, hasVideo: true }, 'dQw4w9WgXcQ')).toBe(false)
    expect(showsNoVideoLabel({ ...s, ad: true }, 'dQw4w9WgXcQ')).toBe(false)
    expect(showsNoVideoLabel({ ...s, state: 'buffering' }, 'dQw4w9WgXcQ')).toBe(false)
    expect(showsNoVideoLabel({ ...s, state: 'unstarted' }, 'dQw4w9WgXcQ')).toBe(false)
    expect(showsNoVideoLabel(s, 'kJQP7kiw5Fk')).toBe(false)
    expect(showsNoVideoLabel({ ...s, videoId: '' }, '')).toBe(false)
  })
  it('el aviso es CSS aparte (no depende del DOM de YouTube Music)', () => {
    expect(NO_VIDEO_CSS).toMatch(/Este tema no tiene video/)
    expect(VIDEO_CSS).not.toMatch(/no tiene video|video-mode/)
  })
})

describe('VIDEO_CSS', () => {
  const css = VIDEO_CSS.replace(/\s+/g, ' ')
  it('fija #movie_player a toda la ventana, encima de todo', () => {
    expect(css).toMatch(/#movie_player \{[^}]*position: fixed !important/)
    expect(css).toMatch(/#movie_player \{[^}]*inset: 0 !important/)
    expect(css).toMatch(/#movie_player \{[^}]*width: 100vw !important/)
    expect(css).toMatch(/#movie_player \{[^}]*height: 100vh !important/)
  })
  it('oculta el resto de la página y deja visible solo la superficie de video', () => {
    expect(css).toMatch(/body \* \{[^}]*visibility: hidden !important/)
    expect(css).toMatch(/#movie_player video[^{]*\{[^}]*visibility: visible !important/)
  })
  it('quita los transform de los contenedores (si no, `fixed` queda relativo a ellos)', () => {
    expect(css).toMatch(/:has\(#movie_player\) \{[^}]*transform: none !important/)
  })
  it('la página no recibe clics ni selección', () => {
    expect(css).toMatch(/pointer-events: none !important/)
    expect(css).toMatch(/user-select: none !important/)
  })
})
