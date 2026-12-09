import { describe, expect, it } from 'vitest'
import { errorMessage, hasVideoOf, isVideoId, isYtAllowedUrl, loadErrorMessage, mapState, parseCookies, toPlayerState, type RawStatus } from './player'

describe('parseCookies', () => {
  it('acepta un encabezado "cookie:"', () => {
    expect(parseCookies('cookie: SAPISID=abc; HSID=x=y;  PREF=f6=40000000')).toEqual([
      { name: 'SAPISID', value: 'abc' },
      { name: 'HSID', value: 'x=y' },
      { name: 'PREF', value: 'f6=40000000' }
    ])
  })

  it('acepta el texto sin el prefijo "cookie:"', () => {
    expect(parseCookies('SAPISID=abc')).toEqual([{ name: 'SAPISID', value: 'abc' }])
  })

  it('acepta cookies.txt (Netscape) con #HttpOnly_ e ignora otros dominios y comentarios', () => {
    const text = [
      '# Netscape HTTP Cookie File',
      '.youtube.com\tTRUE\t/\tTRUE\t1999999999\tSAPISID\tabc',
      '#HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1999999999\tSID\tsecret ',
      '.google.com\tTRUE\t/\tTRUE\t1999999999\tNID\tnope'
    ].join('\r\n')
    expect(parseCookies(text)).toEqual([
      { name: 'SAPISID', value: 'abc' },
      { name: 'SID', value: 'secret' }
    ])
  })

  it('acepta un export JSON e ignora otros dominios', () => {
    const json = JSON.stringify([
      { name: 'SAPISID', value: 'abc', domain: '.youtube.com' },
      { name: 'NID', value: 'x', domain: '.google.com' },
      { name: 'PREF', value: 'p' },
      { value: 'sin nombre', domain: '.youtube.com' }
    ])
    expect(parseCookies(json)).toEqual([
      { name: 'SAPISID', value: 'abc' },
      { name: 'PREF', value: 'p' }
    ])
  })

  it('el dominio debe ser youtube.com o un subdominio exacto (no parecidos)', () => {
    const json = JSON.stringify([
      { name: 'A', value: '1', domain: 'notyoutube.com' },
      { name: 'B', value: '2', domain: '.youtube.com.evil' },
      { name: 'C', value: '3', domain: 'music.youtube.com' },
      { name: 'D', value: '4', domain: 'youtube.com' }
    ])
    expect(parseCookies(json).map((c) => c.name)).toEqual(['C', 'D'])
    const txt = [
      '.notyoutube.com\tTRUE\t/\tTRUE\t0\tA\t1',
      'youtube.com.evil\tTRUE\t/\tTRUE\t0\tB\t2',
      '.youtube.com\tTRUE\t/\tTRUE\t0\tC\t3'
    ].join('\n')
    expect(parseCookies(txt).map((c) => c.name)).toEqual(['C'])
  })

  it('descarta nombres y valores inválidos en todos los formatos', () => {
    const json = JSON.stringify([
      { name: 'OK', value: 'v', domain: '.youtube.com' },
      { name: 'mal nombre', value: 'v' },
      { name: 'X', value: 'a;b' },
      { name: 'Y', value: 'con espacio' },
      { name: 'Z', value: { objeto: true } },
      { name: 'W', value: 'ctl\u0001' },
      { name: 'N', value: 42 }
    ])
    expect(parseCookies(json)).toEqual([
      { name: 'OK', value: 'v' },
      { name: 'N', value: '42' }
    ])
    const txt = ['.youtube.com\tTRUE\t/\tTRUE\t0\tOK\tv', '.youtube.com\tTRUE\t/\tTRUE\t0\tbad name\tv', '.youtube.com\tTRUE\t/\tTRUE\t0\tV\ta,b'].join('\n')
    expect(parseCookies(txt)).toEqual([{ name: 'OK', value: 'v' }])
    expect(parseCookies('cookie: OK=v; B=a,b; C="q"')).toEqual([
      { name: 'OK', value: 'v' },
      { name: 'C', value: '"q"' }
    ])
  })

  it('texto basura devuelve []', () => {
    expect(parseCookies('')).toEqual([])
    expect(parseCookies('hola que tal')).toEqual([])
    expect(parseCookies('[no es json')).toEqual([])
    expect(parseCookies('{"a":1}')).toEqual([])
    expect(parseCookies('[1, null, "x"]')).toEqual([])
  })
})

describe('mapState', () => {
  it('convierte los estados de YouTube', () => {
    expect(mapState(-1)).toBe('unstarted')
    expect(mapState(0)).toBe('ended')
    expect(mapState(1)).toBe('playing')
    expect(mapState(2)).toBe('paused')
    expect(mapState(3)).toBe('buffering')
    expect(mapState(5)).toBe('cued')
  })

  it('un estado desconocido es "unstarted"', () => {
    expect(mapState(4)).toBe('unstarted')
    expect(mapState(NaN)).toBe('unstarted')
  })
})

describe('isVideoId', () => {
  it('acepta 11 caracteres [\\w-]', () => {
    expect(isVideoId('dQw4w9WgXcQ')).toBe(true)
    expect(isVideoId('a-b_c-d_e-f')).toBe(true)
  })
  it('rechaza el resto', () => {
    expect(isVideoId('dQw4w9WgXc')).toBe(false)
    expect(isVideoId('dQw4w9WgXcQQ')).toBe(false)
    expect(isVideoId('dQw4w9WgXc!')).toBe(false)
    expect(isVideoId("');alert(1)")).toBe(false)
    expect(isVideoId(42)).toBe(false)
    expect(isVideoId(null)).toBe(false)
  })
})

describe('isYtAllowedUrl', () => {
  it('permite YouTube y Google por https', () => {
    expect(isYtAllowedUrl('https://music.youtube.com/watch?v=x')).toBe(true)
    expect(isYtAllowedUrl('https://youtube.com/')).toBe(true)
    expect(isYtAllowedUrl('https://accounts.youtube.com/accounts/CheckConnection')).toBe(true)
    expect(isYtAllowedUrl('https://accounts.google.com/ServiceLogin')).toBe(true)
    expect(isYtAllowedUrl('https://consent.youtube.com/m')).toBe(true)
  })
  it('permite los dominios de país de Google (redirecciones del login)', () => {
    expect(isYtAllowedUrl('https://accounts.google.com.ar/accounts/SetSID')).toBe(true)
    expect(isYtAllowedUrl('https://www.google.de/')).toBe(true)
    expect(isYtAllowedUrl('https://accounts.google.co.uk/')).toBe(true)
    expect(isYtAllowedUrl('https://google.es/')).toBe(true)
  })
  it('rechaza parecidos a Google', () => {
    expect(isYtAllowedUrl('https://evilgoogle.com/')).toBe(false)
    expect(isYtAllowedUrl('https://google.com.evil.com/')).toBe(false)
    expect(isYtAllowedUrl('https://accounts.google.com.ar.evil.com/')).toBe(false)
    expect(isYtAllowedUrl('https://google.evil/')).toBe(false)
    expect(isYtAllowedUrl('https://google-com.ar/')).toBe(false)
    expect(isYtAllowedUrl('https://evilyoutube.com/')).toBe(false)
    expect(isYtAllowedUrl('http://accounts.google.com.ar/')).toBe(false)
  })
  it('rechaza otros hosts, http y hosts parecidos', () => {
    expect(isYtAllowedUrl('http://music.youtube.com/')).toBe(false)
    expect(isYtAllowedUrl('https://evil.com/')).toBe(false)
    expect(isYtAllowedUrl('https://notyoutube.com/')).toBe(false)
    expect(isYtAllowedUrl('https://youtube.com.evil.com/')).toBe(false)
    expect(isYtAllowedUrl('https://google.com.evil.com/')).toBe(false)
    expect(isYtAllowedUrl('file:///C:/x')).toBe(false)
    expect(isYtAllowedUrl('no es url')).toBe(false)
  })
})

describe('errorMessage', () => {
  it('usa el motivo de YouTube si lo hay', () => {
    expect(errorMessage({ status: 'UNPLAYABLE', reason: 'Video no disponible' })).toBe('Video no disponible')
  })
  it('mensajes propios según el estado o el código', () => {
    expect(errorMessage({ status: 'LOGIN_REQUIRED' })).toMatch(/iniciar sesión/)
    expect(errorMessage({ status: 'AGE_CHECK_REQUIRED' })).toMatch(/edad/)
    expect(errorMessage({ status: 'UNPLAYABLE' })).toMatch(/no se puede reproducir/i)
    expect(errorMessage({ code: 100 })).toMatch(/no existe/)
    expect(errorMessage({ code: 150 })).toMatch(/no permite/)
    expect(errorMessage({ code: 2 })).toMatch(/no válido/)
    expect(errorMessage({})).toBe('El video no está disponible.')
  })
  it('con restricción de edad prefiere el mensaje propio aunque haya motivo', () => {
    expect(errorMessage({ status: 'LOGIN_REQUIRED', reason: 'Sign in to confirm your age' })).toMatch(/iniciar sesión/)
  })
})

describe('toPlayerState', () => {
  const base: RawStatus = {
    videoId: 'dQw4w9WgXcQ',
    state: 1,
    positionMs: 1500,
    durationMs: 213000,
    ad: false,
    playability: { status: 'OK', videoId: 'dQw4w9WgXcQ' },
    errorCode: null,
    overlay: '',
    details: { videoId: 'dQw4w9WgXcQ', musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' }
  }

  it('estado normal', () => {
    expect(toPlayerState(base)).toEqual({
      videoId: 'dQw4w9WgXcQ',
      state: 'playing',
      positionMs: 1500,
      durationMs: 213000,
      ad: false,
      hasVideo: true
    })
  })

  it('hasVideo: pista solo-audio (ATV) = false; tipo ausente = true; respuesta de otro video o sin datos = false', () => {
    const atv = { ...base, details: { videoId: 'dQw4w9WgXcQ', musicVideoType: 'MUSIC_VIDEO_TYPE_ATV' } }
    expect(hasVideoOf(atv)).toBe(false)
    expect(toPlayerState(atv).hasVideo).toBe(false)
    expect(hasVideoOf({ ...base, details: { videoId: 'dQw4w9WgXcQ', musicVideoType: '' } })).toBe(true)
    expect(hasVideoOf({ ...base, details: { videoId: 'otroVideo00', musicVideoType: 'MUSIC_VIDEO_TYPE_OMV' } })).toBe(false)
    expect(hasVideoOf({ ...base, details: null })).toBe(false)
    expect(hasVideoOf({ ...base, videoId: '', details: { videoId: '', musicVideoType: '' } })).toBe(false)
  })

  it('hasVideo no cambia durante un anuncio y es false en error', () => {
    expect(toPlayerState({ ...base, state: -1, ad: true }).hasVideo).toBe(true)
    expect(toPlayerState({ ...base, state: -1, errorCode: 150 })).toMatchObject({ state: 'error', hasVideo: false })
  })

  it('playabilityStatus distinto de OK del mismo video = error', () => {
    const s = toPlayerState({
      ...base,
      state: -1,
      playability: { status: 'UNPLAYABLE', reason: 'Video no disponible', videoId: 'dQw4w9WgXcQ' }
    })
    expect(s.state).toBe('error')
    expect(s.error).toBe('Video no disponible')
  })

  it('ignora la respuesta vieja de otro video', () => {
    const s = toPlayerState({ ...base, state: 3, playability: { status: 'UNPLAYABLE', videoId: 'otroVideo00' } })
    expect(s.state).toBe('buffering')
  })

  it('sin videoDetails (id inexistente) exige onError o el aviso de error visible', () => {
    const stale = { ...base, state: -1, playability: { status: 'ERROR', reason: 'Video no disponible' } }
    expect(toPlayerState(stale).state).toBe('unstarted')
    expect(toPlayerState({ ...stale, errorCode: 100 }).state).toBe('error')
    expect(toPlayerState({ ...stale, overlay: 'Video no disponible' }).error).toBe('Video no disponible')
  })

  it('onError del reproductor = error aunque no haya playabilityStatus', () => {
    const s = toPlayerState({ ...base, state: -1, playability: null, errorCode: 101 })
    expect(s.state).toBe('error')
    expect(s.error).toMatch(/no permite/)
  })

  it('aviso de error visible sin más datos = error con su texto', () => {
    const s = toPlayerState({ ...base, state: -1, playability: null, overlay: 'Este video es privado' })
    expect(s).toMatchObject({ state: 'error', error: 'Este video es privado' })
  })

  it('números inválidos quedan en 0', () => {
    const s = toPlayerState({ ...base, positionMs: NaN, durationMs: -5 })
    expect(s.positionMs).toBe(0)
    expect(s.durationMs).toBe(0)
  })
})

describe('loadErrorMessage', () => {
  it('traduce los errores de red de Chromium', () => {
    const offline = new Error("ERR_INTERNET_DISCONNECTED (-106) loading 'https://music.youtube.com/?hl=es'")
    expect(loadErrorMessage(offline)).toBe('Sin conexión con YouTube Music. Revisa tu conexión a internet.')
    expect(loadErrorMessage(new Error('ERR_NAME_NOT_RESOLVED (-105)'))).toMatch(/Sin conexión/)
    expect(loadErrorMessage('ERR_CONNECTION_REFUSED')).toMatch(/Sin conexión/)
    expect(loadErrorMessage(new Error('ERR_TIMED_OUT (-7)'))).toMatch(/Sin conexión/)
  })
  it('cualquier otro fallo da un mensaje en castellano sin el texto crudo', () => {
    const message = loadErrorMessage(new Error('ERR_FAILED (-2) loading x'))
    expect(message).toBe('YouTube Music no cargó. Revisa la conexión a internet.')
    expect(message).not.toMatch(/ERR_/)
  })
})
