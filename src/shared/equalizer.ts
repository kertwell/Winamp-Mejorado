/**
 * Ecualizador de Webamp aplicado también al audio de YouTube.
 *
 * El EQ de Webamp solo procesa el audio que reproduce su propia `Media` (archivos locales por
 * `media://`): grafo `<audio>` → preamp → 10 `BiquadFilterNode` (lowshelf 60 Hz, peaking en el
 * medio, highshelf 16 kHz) → balance → volumen. Los temas `yt://` suenan en la ventana oculta de
 * music.youtube.com, fuera de ese grafo, así que ahí se monta un grafo equivalente dentro de la
 * página (`buildEqScript`). Spotify/Apple Music suenan en sus apps de escritorio: no se pueden
 * ecualizar desde aquí.
 *
 * Escala de Webamp 2.3.1 (`Media.setEqBand`/`setPreamp` en `webamp.bundle.js`): cada slider va de
 * 0 a 100 y `dB = valor / 100 * 24 - 12` (50 = 0 dB, 0 = -12 dB, 100 = +12 dB); el preamp es una
 * ganancia lineal `10^(dB/20)`. Con el EQ apagado Webamp se salta preamp y filtros: aquí se ponen
 * todas las ganancias en 0 dB (no se desconecta nada).
 *
 * Filtros en la página: mismos tipos y frecuencias que Webamp (lowshelf en 60 Hz, highshelf en
 * 16 kHz, peaking en el resto) con Q = 1,4 en los peaking (≈ una octava, como un EQ gráfico; Webamp
 * usa el Q por defecto, 1). Los shelving no usan Q.
 *
 * Balance (`state.media.balance`, -100..100; el action creator de Webamp ya lo pega al centro si
 * |balance| < 25): en la página se replica el `StereoBalanceNode` de Webamp 2.3.1 tal cual
 * (`balanceGains`): upmix a estéreo (GainNode 2 canales "speakers") → splitter → ganancia lineal
 * por canal (derecha: izquierdo = 1 - b; izquierda: derecho = 1 + b) → merger. Centrado = 1/1,
 * sin efecto. No es un `StereoPannerNode` (ese usa ley de potencia constante y mezcla canales).
 * El balance se aplica con el EQ encendido o apagado (como en Webamp).
 *
 * Mono (modo propio de Winap-Mejorado, `monoChannelConfig`): el PRIMER nodo de la cadena se pone en
 * 1 canal explícito con interpretación "speakers": Web Audio mezcla L+R ((L+R)/2) a mono y el
 * upmix "speakers" del balance lo devuelve a estéreo con L = R. Orden: mono → EQ → balance (todo
 * es lineal, da igual que el mono vaya antes del EQ, y el balance sigue funcionando). Apagado = la
 * configuración por defecto de un GainNode (2 canales, "max"): no añade nodos ni coste. En la página
 * de YouTube ese primer nodo es el preamp; en el audio local, el `_staticSource` de la `Media` de
 * Webamp (ver `renderer/localMono.ts`).
 */

/** Frecuencias centrales de las 10 bandas (las de Webamp/Winamp). */
export const EQ_BANDS = [60, 170, 310, 600, 1000, 3000, 6000, 12000, 14000, 16000] as const
/** Tope de cada banda y del preamp, en dB (±). */
export const EQ_MAX_DB = 12
/** Q de los filtros peaking de la página. */
export const EQ_PEAKING_Q = 1.4
/** Tipo de filtro de cada banda (como Webamp: shelving en los extremos). */
export const EQ_TYPES: readonly ('lowshelf' | 'peaking' | 'highshelf')[] = EQ_BANDS.map((_, i) =>
  i === 0 ? 'lowshelf' : i === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking'
)

/** EQ que viaja del renderer al proceso principal (todo en dB). */
export interface EqSettings {
  on: boolean
  /** dB, -12..12. */
  preamp: number
  /** dB por banda (en el orden de `EQ_BANDS`), -12..12. */
  bands: number[]
  /** Balance -1 (izquierda) .. 1 (derecha); 0 = centro. */
  balance: number
  /** Modo mono: L+R a los dos canales. */
  mono: boolean
}

/** Configuración de canales del primer nodo de la cadena según el modo mono (ver cabecera). */
export function monoChannelConfig(mono: boolean): {
  channelCount: number
  channelCountMode: 'explicit' | 'max'
  channelInterpretation: 'speakers'
} {
  return mono
    ? { channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' }
    : { channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers' }
}

/**
 * Qué etiqueta del indicador mono/estéreo de la ventana principal se enciende: con el modo mono,
 * "mono"; si no, lo que hace Webamp (`channels` de la pista actual: 1 = mono, 2 = estéreo, nada si
 * no se sabe).
 */
export function indicatorState(monoMode: boolean, channels: unknown): { mono: boolean; stereo: boolean } {
  if (monoMode) return { mono: true, stereo: false }
  return { mono: channels === 1, stereo: channels === 2 }
}

const clampDb = (db: number): number => Math.min(EQ_MAX_DB, Math.max(-EQ_MAX_DB, db))
const round2 = (n: number): number => Math.round(n * 100) / 100

/** Slider de Webamp (0..100, 50 = 0 dB) → dB (-12..12). No numérico = 0 dB. */
export function sliderToDb(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return round2(clampDb((value / 100) * 24 - 12))
}

const clampUnit = (n: number): number => Math.min(1, Math.max(-1, n))

/** `state.media.balance` de Webamp (-100..100) → -1..1. No numérico = centro. */
export function balanceFromWebamp(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0
  return round2(clampUnit(value / 100))
}

/** Ganancia por canal para un balance -1..1 (misma fórmula que `StereoBalanceNode` de Webamp). */
export function balanceGains(balance: number): { left: number; right: number } {
  const b = Number.isFinite(balance) ? clampUnit(balance) : 0
  return { left: b > 0 ? 1 - b : 1, right: b < 0 ? 1 + b : 1 }
}

/**
 * `state.equalizer` (+ `state.media.balance`) del store de Webamp → `EqSettings`. Lo que falte
 * cuenta como 0 dB / apagado / centro.
 */
export function eqFromWebamp(equalizer: unknown, balance?: unknown, mono = false): EqSettings {
  const eq = (equalizer ?? {}) as { on?: unknown; sliders?: Record<string, unknown> }
  const sliders = eq.sliders ?? {}
  const db = (key: string | number): number => (typeof sliders[key] === 'number' ? sliderToDb(sliders[key] as number) : 0)
  return { on: eq.on === true, preamp: db('preamp'), bands: EQ_BANDS.map((hz) => db(hz)), balance: balanceFromWebamp(balance), mono: mono === true }
}

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/**
 * Valida lo que llega por IPC: `{ on: boolean, preamp: number, bands: number[10], balance: number }`,
 * dB recortados a ±12 y balance a [-1, 1].
 */
export function sanitizeEq(value: unknown): EqSettings | null {
  if (value == null || typeof value !== 'object') return null
  const { on, preamp, bands, balance, mono } = value as { on?: unknown; preamp?: unknown; bands?: unknown; balance?: unknown; mono?: unknown }
  if (typeof on !== 'boolean' || typeof mono !== 'boolean' || !isFiniteNumber(preamp) || !isFiniteNumber(balance)) return null
  if (!Array.isArray(bands) || bands.length !== EQ_BANDS.length || !bands.every(isFiniteNumber)) return null
  return { on, preamp: clampDb(preamp), bands: bands.map(clampDb), balance: clampUnit(balance), mono }
}

/** Valores que se aplican de verdad: EQ apagado = todo en 0 dB (el balance se aplica igual). */
export function effectiveGains(eq: EqSettings): { preamp: number; bands: number[]; balance: number; mono: boolean } {
  if (!eq.on) return { preamp: 0, bands: EQ_BANDS.map(() => 0), balance: eq.balance, mono: eq.mono }
  return { preamp: eq.preamp, bands: [...eq.bands], balance: eq.balance, mono: eq.mono }
}

/** ¿No cambia el sonido? (EQ apagado o en 0 dB, balance centrado y sin mono). */
export function isFlat(eq: EqSettings): boolean {
  const g = effectiveGains(eq)
  return g.preamp === 0 && g.bands.every((b) => b === 0) && g.balance === 0 && !g.mono
}

/**
 * Script para la página de YouTube Music (mundo principal; `executeJavaScript` espera la promesa).
 * Devuelve `{ ok, built, state?, reason? }`.
 *
 * - Grafo, una vez por `<video>` (guardado en `window.__winapEq`; una recarga de la página lo
 *   pierde y se vuelve a crear con la próxima aplicación): `MediaElementSource(video)` → preamp
 *   (`GainNode`) → 10 `BiquadFilterNode` → balance (upmix estéreo → splitter → ganancia L/R →
 *   merger, ver cabecera) → `destination`. El `<video>` de YouTube usa MSE (`blob:`),
 *   así que el audio no queda "tainted" por CORS.
 * - Si el `<video>` cambia, se monta otro grafo con el mismo `AudioContext`.
 * - Con un EQ plano y sin grafo no se crea nada: el audio sigue saliendo de forma nativa (cero
 *   riesgo para quien no usa el EQ). Con grafo, plano = ganancias en 0 dB (no se desconecta).
 * - Seguridad del sonido: el `AudioContext` se crea y se reanuda ANTES de capturar el `<video>`;
 *   si no queda `running` no se toca el video (capturarlo con el contexto suspendido lo dejaría
 *   mudo). Si falla al conectar, el video se conecta directo a la salida. Si el contexto se
 *   suspende después, se reanuda solo.
 * - Volumen/mute: el volumen de la app (`setVolume` del reproductor) y el mute/aceleración del
 *   saltador de anuncios actúan sobre el propio `<video>`, antes del grafo: siguen funcionando.
 */
export function buildEqScript(eq: EqSettings): string {
  const valid = sanitizeEq(eq) ?? { on: false, preamp: 0, bands: [], balance: 0, mono: false }
  const g = effectiveGains(valid)
  const flat = isFlat(valid)
  const bal = balanceGains(g.balance)
  return `(async () => {
  const FREQS = ${JSON.stringify([...EQ_BANDS])}
  const TYPES = ${JSON.stringify(EQ_TYPES)}
  const Q = ${EQ_PEAKING_Q}
  const preampDb = ${round2(g.preamp)}
  const gains = ${JSON.stringify(g.bands.map(round2))}
  const balance = ${round2(g.balance)}
  const balL = ${bal.left}
  const balR = ${bal.right}
  const mono = ${g.mono}
  const monoCfg = ${JSON.stringify(monoChannelConfig(g.mono))}
  const flat = ${flat}
  // Réplica del StereoBalanceNode de Webamp: upmix a 2 canales → L/R con ganancia propia → merger.
  const addBalance = (eq) => {
    const ctx = eq.ctx
    const up = ctx.createGain()
    up.channelCount = 2
    up.channelCountMode = 'explicit'
    up.channelInterpretation = 'speakers'
    const split = ctx.createChannelSplitter(2)
    const left = ctx.createGain()
    const right = ctx.createGain()
    const merge = ctx.createChannelMerger(2)
    up.connect(split)
    split.connect(left, 0)
    split.connect(right, 1)
    left.connect(merge, 0, 0)
    right.connect(merge, 0, 1)
    eq.eqOut.connect(up)
    eq.balL = left
    eq.balR = right
    eq.out = merge
  }
  try {
    const p = document.querySelector('#movie_player')
    const v = (p && p.querySelector('video')) || document.querySelector('video')
    if (!v) return { ok: false, built: false, reason: 'no-video' }
    let eq = window.__winapEq
    if (!eq || eq.el !== v) {
      if (flat) return { ok: true, built: false }
      const Ctx = window.AudioContext || window.webkitAudioContext
      if (!Ctx) return { ok: false, built: false, reason: 'no-audiocontext' }
      const ctx = eq && eq.ctx && eq.ctx.state !== 'closed' ? eq.ctx : new Ctx()
      if (ctx.state !== 'running') {
        try { await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1000))]) } catch (e) {}
      }
      if (ctx.state !== 'running') {
        if (!eq || eq.ctx !== ctx) ctx.close().catch(() => {})
        return { ok: false, built: false, reason: 'audiocontext-' + ctx.state }
      }
      const preamp = ctx.createGain()
      const filters = FREQS.map((hz, i) => {
        const f = ctx.createBiquadFilter()
        f.type = TYPES[i]
        f.frequency.value = hz
        f.Q.value = Q
        f.gain.value = 0
        return f
      })
      let node = preamp
      for (const f of filters) { node.connect(f); node = f }
      const eqOut = filters[filters.length - 1]
      const fresh = { ctx, el: v, preamp, filters, eqOut }
      addBalance(fresh)
      const out = fresh.out
      let source
      try {
        source = ctx.createMediaElementSource(v)
      } catch (e) {
        // Ya capturado por otro grafo (o no se puede): el video sigue con su salida actual.
        return { ok: false, built: false, reason: 'source: ' + String(e && e.message || e) }
      }
      try {
        out.connect(ctx.destination)
        source.connect(preamp)
      } catch (e) {
        try { source.connect(ctx.destination) } catch (e2) {}
        return { ok: false, built: false, reason: 'connect: ' + String(e && e.message || e) }
      }
      if (eq && eq.out) { try { eq.out.disconnect() } catch (e) {} }
      if (!ctx.__winapResume) {
        ctx.__winapResume = true
        ctx.addEventListener('statechange', () => {
          if (ctx.state === 'suspended') ctx.resume().catch(() => {})
        })
      }
      eq = window.__winapEq = Object.assign(fresh, { source })
    }
    if (!eq.balL) {
      // Grafo de una versión anterior sin balance: se intercala antes de la salida.
      try { (eq.eqOut || eq.out).disconnect() } catch (e) {}
      eq.eqOut = eq.eqOut || eq.out
      addBalance(eq)
      eq.out.connect(eq.ctx.destination)
    }
    eq.preamp.gain.value = Math.pow(10, preampDb / 20)
    // Mono: el preamp (primer nodo) mezcla a 1 canal; el upmix del balance lo vuelve estéreo.
    if (eq.preamp.channelCount !== monoCfg.channelCount) eq.preamp.channelCount = monoCfg.channelCount
    if (eq.preamp.channelCountMode !== monoCfg.channelCountMode) eq.preamp.channelCountMode = monoCfg.channelCountMode
    eq.preamp.channelInterpretation = monoCfg.channelInterpretation
    eq.filters.forEach((f, i) => { f.gain.value = gains[i] || 0 })
    eq.balL.gain.value = balL
    eq.balR.gain.value = balR
    if (eq.ctx.state === 'suspended') eq.ctx.resume().catch(() => {})
    return { ok: true, built: true, state: eq.ctx.state }
  } catch (e) {
    return { ok: false, built: false, reason: String(e && e.message || e) }
  }
})()`
}

/**
 * Limita la frecuencia de envío: el primer valor sale ya y después como mucho uno cada `ms`,
 * siempre el último (arrastrar un slider no inunda el IPC).
 */
export function createThrottle<T>(send: (value: T) => void, ms: number): { push(value: T): void; cancel(): void } {
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: { value: T } | undefined
  const tick = (): void => {
    if (pending) {
      const { value } = pending
      pending = undefined
      send(value)
      timer = setTimeout(tick, ms)
    } else {
      timer = undefined
    }
  }
  return {
    push(value) {
      if (timer == null) {
        send(value)
        timer = setTimeout(tick, ms)
      } else {
        pending = { value }
      }
    },
    cancel() {
      if (timer != null) clearTimeout(timer)
      timer = undefined
      pending = undefined
    }
  }
}

/** Resultado de `buildEqScript` en la página. */
export interface EqApplyResult {
  ok: boolean
  built: boolean
  state?: string
  reason?: string
}

/**
 * ¿Ya no hace falta reintentar en esta página/tema? Sí si se aplicó o si el fallo es definitivo
 * (p. ej. el `<video>` ya estaba capturado). Se reintenta si aún no hay `<video>`, si el
 * `AudioContext` no arrancó o si la página no respondió (`null`/forma desconocida).
 */
export function eqApplyDone(result: unknown): boolean {
  if (result == null || typeof result !== 'object') return false
  const r = result as Partial<EqApplyResult>
  if (r.ok === true) return true
  const reason = typeof r.reason === 'string' ? r.reason : ''
  return reason !== '' && reason !== 'no-video' && !reason.startsWith('audiocontext-')
}
