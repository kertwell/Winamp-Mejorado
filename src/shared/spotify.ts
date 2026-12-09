/**
 * Spotify: utilidades puras compartidas por el proceso principal (login PKCE) y el renderer
 * (entradas `spotify://<id>` de la lista). Sin dependencias de Node: el SHA-256 del PKCE está
 * implementado aquí para que el módulo también se pueda empaquetar en el renderer.
 */

/** Puerto fijo del servidor de loopback del login (debe coincidir con el Redirect URI de la app). */
export const SPOTIFY_PORT = 8888
/** Redirect URI exacto que el usuario registra en su app de developer.spotify.com. */
export const REDIRECT_URI = `http://127.0.0.1:${SPOTIFY_PORT}/callback`
/** Solo lectura de listas y biblioteca. */
export const SPOTIFY_SCOPES = 'playlist-read-private playlist-read-collaborative user-library-read'

const CLIENT_ID = /^[A-Za-z0-9]{32}$/
const TRACK_ID = /^[A-Za-z0-9]{22}$/
const SPOTIFY_PREFIX = 'spotify://'

/** Lista de Spotify (o "Canciones que te gustan", id `liked`). */
export interface SpotifyPlaylist {
  id: string
  name: string
  total: number
}

/** Pista de Spotify tal como se agrega a la lista. */
export interface SpotifyTrack {
  id: string
  title: string
  artist: string
  durationMs: number
}

/** Id de la pseudo-lista "Canciones que te gustan". */
export const LIKED_ID = 'liked'

export function isClientId(v: unknown): v is string {
  return typeof v === 'string' && CLIENT_ID.test(v)
}

export function isTrackId(v: unknown): v is string {
  return typeof v === 'string' && TRACK_ID.test(v)
}

/** Ids de playlist: mismo formato base62 de 22 caracteres que las pistas. */
export const isPlaylistId = isTrackId

/** `spotify:track:<id>` para abrir en la app de escritorio. Lanza si el id no es válido. */
export function trackUri(id: string): string {
  if (!isTrackId(id)) throw new Error('Pista de Spotify no válida')
  return `spotify:track:${id}`
}

/** URL interna de una pista de Spotify en la lista de Webamp: `spotify://<id>`. */
export function spotifyUrl(id: string): string {
  return `${SPOTIFY_PREFIX}${id}`
}

/** Id de una URL `spotify://<id>`; null si no lo es o el id no es válido. */
export function spotifyIdFromUrl(url: string): string | null {
  if (!url.startsWith(SPOTIFY_PREFIX)) return null
  const id = url.slice(SPOTIFY_PREFIX.length)
  return isTrackId(id) ? id : null
}

// ---- PKCE (RFC 7636) ------------------------------------------------------------

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Verificador PKCE: 32 bytes aleatorios en base64url = 43 caracteres URL-safe. */
export function makeCodeVerifier(randomBytes: (n: number) => Uint8Array): string {
  const bytes = randomBytes(32)
  if (bytes.length < 32) throw new Error('Faltan bytes aleatorios')
  return base64url(bytes.subarray(0, 32))
}

/** Desafío S256: base64url (sin `=`) del SHA-256 del verificador. */
export function codeChallenge(verifier: string): string {
  return base64url(sha256(new TextEncoder().encode(verifier)))
}

export interface AuthUrlParams {
  clientId: string
  redirectUri: string
  challenge: string
  state: string
}

export function buildAuthUrl({ clientId, redirectUri, challenge, state }: AuthUrlParams): string {
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state,
    scope: SPOTIFY_SCOPES
  })
  return `https://accounts.spotify.com/authorize?${params.toString()}`
}

// ---- SHA-256 (FIPS 180-4), compacto --------------------------------------------

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

function sha256(data: Uint8Array): Uint8Array {
  const bitLength = data.length * 8
  const padded = new Uint8Array(Math.ceil((data.length + 9) / 64) * 64)
  padded.set(data)
  padded[data.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x1_0000_0000))
  view.setUint32(padded.length - 4, bitLength >>> 0)
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n))
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4)
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3)
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10)
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }
    let [a, b, c, d, e, f, g, hh] = h
    for (let i = 0; i < 64; i++) {
      const t1 = (hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) >>> 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      hh = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    h[0] += a
    h[1] += b
    h[2] += c
    h[3] += d
    h[4] += e
    h[5] += f
    h[6] += g
    h[7] += hh
  }
  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i])
  return out
}
