import { describe, expect, it } from 'vitest'
import { adBlockEnabled, buildAdRestoreScript, buildAdSkipScript, isAdRequest, SKIP_SELECTORS } from './adblock'

describe('isAdRequest', () => {
  it('bloquea los hosts publicitarios y sus subdominios', () => {
    expect(isAdRequest('https://doubleclick.net/x')).toBe(true)
    expect(isAdRequest('https://static.doubleclick.net/instream/ad_status.js')).toBe(true)
    expect(isAdRequest('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js')).toBe(true)
    expect(isAdRequest('https://www.googleadservices.com/pagead/conversion/1/')).toBe(true)
    expect(isAdRequest('https://adservice.google.com/ddm/fls/z')).toBe(true)
    expect(isAdRequest('https://www.youtube.com/pagead/adview?ai=1')).toBe(true)
    expect(isAdRequest('https://music.youtube.com/pagead/viewthroughconversion/1/')).toBe(true)
  })

  it('no bloquea parecidos', () => {
    expect(isAdRequest('https://notdoubleclick.net/x')).toBe(false)
    expect(isAdRequest('https://notdoubleclick.net.evil.com/x')).toBe(false)
    expect(isAdRequest('https://doubleclick.net.evil.com/x')).toBe(false)
    expect(isAdRequest('https://evil.com/?u=https://doubleclick.net/')).toBe(false)
    expect(isAdRequest('https://evilgooglesyndication.com/')).toBe(false)
    expect(isAdRequest('https://notyoutube.com/pagead/x')).toBe(false)
    expect(isAdRequest('https://youtube.com.evil.com/pagead/x')).toBe(false)
  })

  it('no bloquea reproducción, seguimiento ni login', () => {
    expect(isAdRequest('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe(false)
    expect(isAdRequest('https://music.youtube.com/youtubei/v1/player?prettyPrint=false')).toBe(false)
    expect(isAdRequest('https://www.youtube.com/api/stats/ads?ver=2')).toBe(false)
    expect(isAdRequest('https://www.youtube.com/api/stats/atr?x=1')).toBe(false)
    expect(isAdRequest('https://www.youtube.com/ptracking?x=1')).toBe(false)
    expect(isAdRequest('https://www.youtube.com/pageadx/1')).toBe(false)
    expect(isAdRequest('https://rr3---sn-abc.googlevideo.com/videoplayback?id=1')).toBe(false)
    expect(isAdRequest('https://accounts.google.com/ServiceLogin')).toBe(false)
    expect(isAdRequest('https://www.google.com/pagead/x')).toBe(false)
    expect(isAdRequest('https://i.ytimg.com/vi/x/hq.jpg')).toBe(false)
  })

  it('entradas inválidas no lanzan', () => {
    expect(isAdRequest('')).toBe(false)
    expect(isAdRequest('no es url')).toBe(false)
    expect(isAdRequest('file:///C:/doubleclick.net')).toBe(false)
  })
})

describe('adBlockEnabled', () => {
  it('activo salvo que sea exactamente false', () => {
    expect(adBlockEnabled(undefined)).toBe(true)
    expect(adBlockEnabled(true)).toBe(true)
    expect(adBlockEnabled('no')).toBe(true)
    expect(adBlockEnabled(0)).toBe(true)
    expect(adBlockEnabled(false)).toBe(false)
  })
})

// ---- DOM mínimo para evaluar los scripts ----

interface FakeButton {
  className: string
  textContent: string
  visible: boolean
  clicks: number
  click(): void
  getClientRects(): unknown[]
}
const button = (className: string, textContent = '', visible = true): FakeButton => ({
  className,
  textContent,
  visible,
  clicks: 0,
  click() {
    this.clicks++
  },
  getClientRects() {
    return this.visible ? [{}] : []
  }
})

interface FakeVideo {
  muted: boolean
  playbackRate: number
  duration: number
  currentTime: number
}

function setup(opts: { ad: boolean; buttons?: Record<string, FakeButton[]>; video?: Partial<FakeVideo>; volume?: number }) {
  const video: FakeVideo = { muted: false, playbackRate: 1, duration: 30, currentTime: 0, ...opts.video }
  const buttons = opts.buttons ?? {}
  const player = {
    classList: { contains: (c: string) => c === 'ad-showing' && opts.ad },
    querySelector: (sel: string) => (sel === 'video' ? video : null),
    getVolume: () => opts.volume ?? 100
  }
  const document = {
    querySelector: (sel: string) => (sel === '#movie_player' ? player : null),
    // Los selectores se resuelven por su texto exacto en `buttons`; los contenedores devuelven una caja con todos los de su clave.
    querySelectorAll: (sel: string) =>
      sel in buttons
        ? sel === '.video-ads' || sel.startsWith('[class*=')
          ? [{ querySelectorAll: () => buttons[sel] }]
          : buttons[sel]
        : []
  }
  const win: Record<string, unknown> = {}
  const run = (script: string): any => new Function('document', 'window', `return ${script}`)(document, win)
  return { video, player, win, run }
}

describe('buildAdSkipScript', () => {
  it('incluye los selectores de omitir', () => {
    const script = buildAdSkipScript()
    for (const sel of SKIP_SELECTORS) expect(script).toContain(sel)
    expect(script).toContain('ad-showing')
  })

  it('sin anuncio no toca nada', () => {
    const skip = new Map<string, FakeButton[]>()
    const b = button('ytp-skip-ad-button')
    skip.set('.ytp-skip-ad-button', [b])
    const t = setup({ ad: false, buttons: Object.fromEntries(skip) })
    const result = t.run(buildAdSkipScript())
    expect(result).toEqual({ ad: false, clicked: false, sped: false })
    expect(b.clicks).toBe(0)
    expect(t.video).toMatchObject({ muted: false, playbackRate: 1, currentTime: 0 })
    expect(t.win.__winapAd).toBeUndefined()
  })

  it('pulsa el botón de omitir visible en cuanto aparece', () => {
    const b = button('ytp-skip-ad-button')
    const t = setup({ ad: true, buttons: { '.ytp-skip-ad-button': [b] } })
    expect(t.run(buildAdSkipScript())).toMatchObject({ ad: true, clicked: true })
    expect(b.clicks).toBe(1)
  })

  it('no pulsa un botón oculto (periodo de gracia)', () => {
    const b = button('ytp-skip-ad-button', '', false)
    const t = setup({ ad: true, buttons: { '.ytp-skip-ad-button': [b] } })
    expect(t.run(buildAdSkipScript())).toMatchObject({ ad: true, clicked: false })
    expect(b.clicks).toBe(0)
  })

  it('variante desconocida: botón "skip" por clase o texto "Omitir" dentro del contenedor', () => {
    const byClass = button('ytp-ad-skip-x-new')
    const byText = button('foo', ' Omitir anuncios ')
    const other = button('bar', 'Más información')
    const t = setup({ ad: true, buttons: { '.video-ads': [byClass, byText, other] } })
    expect(t.run(buildAdSkipScript())).toMatchObject({ clicked: true })
    expect(byClass.clicks).toBe(1)
    expect(byText.clicks).toBe(1)
    expect(other.clicks).toBe(0)
    const en = button('foo', 'Skip Ads')
    const t2 = setup({ ad: true, buttons: { '[class*="ytp-ad-player-overlay"]': [en] } })
    t2.run(buildAdSkipScript())
    expect(en.clicks).toBe(1)
  })

  it('respaldo: silencia, acelera 16x y salta al final del anuncio; recuerda lo original', () => {
    const t = setup({ ad: true, video: { muted: false, playbackRate: 1.5, duration: 30 } })
    expect(t.run(buildAdSkipScript())).toMatchObject({ ad: true, clicked: false, sped: true })
    expect(t.video.muted).toBe(true)
    expect(t.video.playbackRate).toBe(16)
    expect(t.video.currentTime).toBeCloseTo(29.9)
    expect(t.win.__winapAd).toEqual({ muted: false, rate: 1.5 })
    // Un segundo disparo no pisa lo guardado.
    t.run(buildAdSkipScript())
    expect(t.win.__winapAd).toEqual({ muted: false, rate: 1.5 })
  })

  it('duración no finita o 0: no salta, solo silencia y acelera', () => {
    for (const duration of [NaN, Infinity, 0]) {
      const t = setup({ ad: true, video: { duration } })
      t.run(buildAdSkipScript())
      expect(t.video.currentTime).toBe(0)
      expect(t.video.playbackRate).toBe(16)
    }
  })

  it('una excepción devuelve un estado, no lanza', () => {
    const run = new Function(
      'document',
      'window',
      `return ${buildAdSkipScript()}`
    ) as (d: unknown, w: unknown) => { ad: boolean; error?: string }
    const doc = {
      querySelector: () => ({
        classList: { contains: () => true },
        querySelector: () => {
          throw new Error('boom')
        }
      }),
      querySelectorAll: () => []
    }
    expect(run(doc, {})).toMatchObject({ ad: false, error: 'boom' })
  })
})

describe('buildAdRestoreScript', () => {
  it('restaura mute y velocidad exactos al terminar el anuncio', () => {
    const t = setup({ ad: true, video: { muted: false, playbackRate: 1.25 } })
    t.run(buildAdSkipScript())
    t.player.classList.contains = () => false
    expect(t.run(buildAdRestoreScript())).toBe(true)
    expect(t.video.muted).toBe(false)
    expect(t.video.playbackRate).toBe(1.25)
    expect(t.win.__winapAd).toBeNull()
  })

  it('si estaba silenciado antes del anuncio, sigue silenciado', () => {
    const t = setup({ ad: true, video: { muted: true } })
    t.run(buildAdSkipScript())
    t.player.classList.contains = () => false
    t.run(buildAdRestoreScript())
    expect(t.video.muted).toBe(true)
    expect(t.video.playbackRate).toBe(1)
  })

  it('no des-silencia si la app puso el volumen a 0', () => {
    const t = setup({ ad: true, volume: 0 })
    t.run(buildAdSkipScript())
    t.player.classList.contains = () => false
    t.run(buildAdRestoreScript())
    expect(t.video.muted).toBe(true)
  })

  it('no hace nada si no hubo anuncio ni mientras siga habiendo uno', () => {
    const t = setup({ ad: false })
    expect(t.run(buildAdRestoreScript())).toBe(false)
    const a = setup({ ad: true })
    a.run(buildAdSkipScript())
    expect(a.run(buildAdRestoreScript())).toBe(false)
    expect(a.video.playbackRate).toBe(16)
  })
})
