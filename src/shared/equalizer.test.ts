import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  EQ_BANDS,
  EQ_MAX_DB,
  buildEqScript,
  createThrottle,
  balanceFromWebamp,
  balanceGains,
  effectiveGains,
  indicatorState,
  monoChannelConfig,
  eqApplyDone,
  eqFromWebamp,
  isFlat,
  sanitizeEq,
  sliderToDb,
  type EqSettings
} from './equalizer'

const zeros = (): number[] => Array.from({ length: 10 }, () => 0)

describe('sliderToDb', () => {
  it('50 = 0 dB, 0 = -12 dB, 100 = +12 dB (misma fórmula que la Media de Webamp)', () => {
    expect(sliderToDb(50)).toBe(0)
    expect(sliderToDb(0)).toBe(-12)
    expect(sliderToDb(100)).toBe(12)
    expect(sliderToDb(75)).toBe(6)
  })
  it('fuera de rango se recorta; no numérico = 0 dB', () => {
    expect(sliderToDb(150)).toBe(12)
    expect(sliderToDb(-20)).toBe(-12)
    expect(sliderToDb(Number.NaN)).toBe(0)
    expect(sliderToDb('80' as unknown as number)).toBe(0)
  })
})

describe('eqFromWebamp', () => {
  it('convierte el slice `equalizer` del store de Webamp', () => {
    const sliders = { preamp: 25, 60: 100, 170: 50, 310: 50, 600: 50, 1000: 0, 3000: 50, 6000: 50, 12000: 50, 14000: 50, 16000: 75 }
    expect(eqFromWebamp({ on: true, auto: false, sliders })).toEqual({
      on: true,
      preamp: -6,
      bands: [12, 0, 0, 0, -12, 0, 0, 0, 0, 6],
      balance: 0,
      mono: false
    })
  })
  it('estado incompleto: bandas que faltan en 0 dB y apagado', () => {
    expect(eqFromWebamp(undefined)).toEqual({ on: false, preamp: 0, bands: zeros(), balance: 0, mono: false })
    expect(eqFromWebamp({ on: true, sliders: { 60: 100 } })).toEqual({ on: true, preamp: 0, bands: [12, ...zeros().slice(1)], balance: 0, mono: false })
  })
})

describe('sanitizeEq', () => {
  it('acepta un EQ válido y recorta a ±12 dB', () => {
    expect(sanitizeEq({ on: true, preamp: 20, bands: [-30, 1, 2, 3, 4, 5, 6, 7, 8, 9.5], balance: 0, mono: false })).toEqual({
      on: true,
      preamp: 12,
      bands: [-12, 1, 2, 3, 4, 5, 6, 7, 8, 9.5],
      balance: 0,
      mono: false
    })
  })
  it('rechaza formas o tipos inválidos', () => {
    expect(sanitizeEq(null)).toBeNull()
    expect(sanitizeEq('x')).toBeNull()
    expect(sanitizeEq({ on: 'yes', preamp: 0, bands: zeros(), balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: '0', bands: zeros(), balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: Number.NaN, bands: zeros(), balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros().slice(1), balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: [...zeros().slice(1), Infinity], balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: [...zeros().slice(1), '1'], balance: 0, mono: false })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: 'abc', balance: 0, mono: false })).toBeNull()
  })
  it('devuelve un objeto nuevo sin propiedades extra', () => {
    const input = { on: false, preamp: 1, bands: zeros(), evil: '"); alert(1); ("', balance: 0, mono: false }
    expect(sanitizeEq(input)).toEqual({ on: false, preamp: 1, bands: zeros(), balance: 0, mono: false })
  })
})

describe('effectiveGains / isFlat', () => {
  it('apagado = todo en 0 dB', () => {
    expect(effectiveGains({ on: false, preamp: 6, bands: zeros().map(() => 5), balance: 0.5, mono: false })).toEqual({ preamp: 0, bands: zeros(), balance: 0.5, mono: false })
  })
  it('encendido = los valores tal cual', () => {
    const eq: EqSettings = { on: true, preamp: -3, bands: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], balance: 0, mono: false }
    expect(effectiveGains(eq)).toEqual({ preamp: -3, bands: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], balance: 0, mono: false })
  })
  it('isFlat: apagado o todo en 0', () => {
    expect(isFlat({ on: false, preamp: 6, bands: zeros(), balance: 0, mono: false })).toBe(true)
    expect(isFlat({ on: true, preamp: 0, bands: zeros(), balance: 0, mono: false })).toBe(true)
    expect(isFlat({ on: true, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5], balance: 0, mono: false })).toBe(false)
    expect(isFlat({ on: true, preamp: -1, bands: zeros(), balance: 0, mono: false })).toBe(false)
  })
})

describe('buildEqScript', () => {
  it('es una expresión JS válida con las ganancias efectivas y las 10 frecuencias', () => {
    const script = buildEqScript({ on: true, preamp: -6, bands: [12, 0, 0, 0, -12, 0, 0, 0, 0, 3], balance: 0, mono: false })
    expect(() => new Function(`return ${script}`)).not.toThrow()
    expect(script).toContain(JSON.stringify([...EQ_BANDS]))
    expect(script).toContain('[12,0,0,0,-12,0,0,0,0,3]')
    expect(script).toContain('createMediaElementSource')
    expect(script).toContain('__winapEq')
  })
  it('apagado: manda ganancias 0 y no fuerza a crear el grafo', () => {
    const script = buildEqScript({ on: false, preamp: 6, bands: zeros().map(() => 9), balance: 0, mono: false })
    expect(script).toContain('[0,0,0,0,0,0,0,0,0,0]')
    expect(script).toMatch(/flat\s*=\s*true/)
  })
  it('nunca inyecta valores sin validar (se recortan y solo hay números)', () => {
    const script = buildEqScript({ on: true, preamp: 99, bands: [-99, 1, 2, 3, 4, 5, 6, 7, 8, 9], balance: 0, mono: false })
    expect(script).toContain(`[${-EQ_MAX_DB},1,2,3,4,5,6,7,8,9]`)
    expect(script).toMatch(/preampDb\s*=\s*12\b/)
  })
})


describe('balance', () => {
  it('balanceFromWebamp: -100..100 → -1..1, recortado; no numérico = centro', () => {
    expect(balanceFromWebamp(0)).toBe(0)
    expect(balanceFromWebamp(-100)).toBe(-1)
    expect(balanceFromWebamp(50)).toBe(0.5)
    expect(balanceFromWebamp(300)).toBe(1)
    expect(balanceFromWebamp(Number.NaN)).toBe(0)
    expect(balanceFromWebamp(undefined)).toBe(0)
  })
  it('eqFromWebamp incluye el balance de state.media.balance', () => {
    expect(eqFromWebamp({ on: true, sliders: {} }, -40).balance).toBe(-0.4)
  })
  it('balanceGains: mismo esquema lineal que el StereoBalanceNode de Webamp', () => {
    expect(balanceGains(0)).toEqual({ left: 1, right: 1 })
    expect(balanceGains(0.25)).toEqual({ left: 0.75, right: 1 })
    expect(balanceGains(-1)).toEqual({ left: 1, right: 0 })
    expect(balanceGains(5)).toEqual({ left: 0, right: 1 })
  })
  it('sanitizeEq valida y recorta el balance a [-1, 1]', () => {
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: -3, mono: false })?.balance).toBe(-1)
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: '0' })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: Number.NaN })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros() })).toBeNull()
  })
  it('isFlat: un balance descentrado ya cambia el sonido (aunque el EQ esté apagado)', () => {
    expect(isFlat({ on: false, preamp: 0, bands: zeros(), balance: 0.5, mono: false })).toBe(false)
    expect(isFlat({ on: false, preamp: 0, bands: zeros(), balance: 0, mono: false })).toBe(true)
  })
  it('buildEqScript lleva el balance y lo aplica aunque el EQ esté plano', () => {
    const script = buildEqScript({ on: false, preamp: 0, bands: zeros(), balance: -0.5, mono: false })
    expect(() => new Function(`return ${script}`)).not.toThrow()
    expect(script).toMatch(/const balance = -0\.5\n/)
    expect(script).toMatch(/flat\s*=\s*false/)
    expect(script).toContain('createChannelSplitter')
  })
})


describe('mono', () => {
  it('eqFromWebamp lleva el modo mono (por defecto apagado)', () => {
    expect(eqFromWebamp({ on: true, sliders: {} }, 0).mono).toBe(false)
    expect(eqFromWebamp({ on: true, sliders: {} }, 0, true).mono).toBe(true)
  })
  it('sanitizeEq exige mono booleano', () => {
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: 0, mono: true })?.mono).toBe(true)
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: 0, mono: 1 })).toBeNull()
    expect(sanitizeEq({ on: true, preamp: 0, bands: zeros(), balance: 0 })).toBeNull()
  })
  it('isFlat: mono cambia el sonido aunque el EQ esté apagado', () => {
    expect(isFlat({ on: false, preamp: 0, bands: zeros(), balance: 0, mono: true })).toBe(false)
  })
  it('buildEqScript: mono = preamp con 1 canal explícito (downmix); apagado = 2 canales "max"', () => {
    const on = buildEqScript({ on: false, preamp: 0, bands: zeros(), balance: 0, mono: true })
    expect(() => new Function(`return ${on}`)).not.toThrow()
    expect(on).toContain('const mono = true')
    expect(on).toMatch(/flat = false/)
    const off = buildEqScript({ on: false, preamp: 0, bands: zeros(), balance: 0, mono: false })
    expect(off).toContain('const mono = false')
    expect(off).toMatch(/flat = true/)
  })
  it('monoChannelConfig: mono = 1/explicit/speakers; normal = la config por defecto de un GainNode', () => {
    expect(monoChannelConfig(true)).toEqual({ channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    expect(monoChannelConfig(false)).toEqual({ channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers' })
  })
  it('indicatorState: con mono forzado se enciende "mono"; si no, lo que diga Webamp por canales', () => {
    expect(indicatorState(true, 2)).toEqual({ mono: true, stereo: false })
    expect(indicatorState(false, 2)).toEqual({ mono: false, stereo: true })
    expect(indicatorState(false, 1)).toEqual({ mono: true, stereo: false })
    expect(indicatorState(false, null)).toEqual({ mono: false, stereo: false })
  })
})

describe('createThrottle', () => {
  afterEach(() => vi.useRealTimers())
  it('envía el primero ya y luego como mucho uno por intervalo, siempre el último valor', () => {
    vi.useFakeTimers()
    const sent: number[] = []
    const t = createThrottle((v: number) => sent.push(v), 100)
    t.push(1)
    expect(sent).toEqual([1])
    t.push(2)
    t.push(3)
    expect(sent).toEqual([1])
    vi.advanceTimersByTime(100)
    expect(sent).toEqual([1, 3])
    vi.advanceTimersByTime(500)
    expect(sent).toEqual([1, 3])
    t.push(4)
    expect(sent).toEqual([1, 3, 4])
  })
  it('cancel descarta lo pendiente', () => {
    vi.useFakeTimers()
    const sent: number[] = []
    const t = createThrottle((v: number) => sent.push(v), 100)
    t.push(1)
    t.push(2)
    t.cancel()
    vi.advanceTimersByTime(200)
    expect(sent).toEqual([1])
  })
})

describe('eqApplyDone', () => {
  it('aplicado (con o sin grafo): listo', () => {
    expect(eqApplyDone({ ok: true, built: true, state: 'running' })).toBe(true)
    expect(eqApplyDone({ ok: true, built: false })).toBe(true)
  })
  it('sin <video>, contexto sin arrancar o sin respuesta: reintentar', () => {
    expect(eqApplyDone({ ok: false, built: false, reason: 'no-video' })).toBe(false)
    expect(eqApplyDone({ ok: false, built: false, reason: 'audiocontext-suspended' })).toBe(false)
    expect(eqApplyDone(null)).toBe(false)
    expect(eqApplyDone('x')).toBe(false)
  })
  it('fallo definitivo (video ya capturado, error de conexión): no reintentar', () => {
    expect(eqApplyDone({ ok: false, built: false, reason: 'source: InvalidStateError' })).toBe(true)
  })
})
