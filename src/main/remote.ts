import { randomBytes, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { isRemoteAction, type RemoteAction, type RemoteState } from '@shared/remote'

/**
 * Servidor de control remoto: SOLO en 127.0.0.1 (puerto aleatorio), con clave aleatoria por arranque.
 * El agente de Yakumo Deck lee `remote.json` (puerto y clave) de la carpeta de datos de la app.
 *
 * - GET  /state            -> RemoteState (JSON)
 * - POST /cmd {"action"}   -> ejecuta una acción de la lista cerrada (`REMOTE_ACTIONS`)
 * Defensas: bind a loopback, `Host` debe ser 127.0.0.1/localhost con nuestro puerto (anti DNS
 * rebinding), clave Bearer comparada en tiempo constante, cuerpo máximo 512 bytes, sin CORS.
 */
export interface RemoteDeps {
  /** Ejecuta la acción en el reproductor. */
  dispatch(action: RemoteAction): void
  getState(): RemoteState
  /** Dónde escribir `{ port, token }` para que el agente lo encuentre. */
  infoFile: string
}

export interface RemoteServer {
  port: number
  token: string
  close(): Promise<void>
}

const MAX_BODY = 512

function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a)
  const bb = Buffer.from(b)
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

function send(res: ServerResponse, status: number, body: unknown): void {
  const text = JSON.stringify(body)
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(text) })
  res.end(text)
}

function readBody(req: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    let size = 0
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > MAX_BODY) {
        req.destroy()
        resolve(null)
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', () => resolve(null))
  })
}

export async function startRemoteServer(deps: RemoteDeps): Promise<RemoteServer> {
  const token = randomBytes(24).toString('hex')
  let port = 0

  const server = createServer(async (req, res) => {
    const addr = req.socket.remoteAddress ?? ''
    if (addr !== '127.0.0.1' && addr !== '::1' && addr !== '::ffff:127.0.0.1') return send(res, 403, { error: 'forbidden' })
    const host = (req.headers.host ?? '').toLowerCase()
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return send(res, 403, { error: 'forbidden' })
    const auth = req.headers.authorization ?? ''
    if (!auth.startsWith('Bearer ') || !safeEqual(auth.slice(7), token)) return send(res, 401, { error: 'unauthorized' })

    const path = (req.url ?? '').split('?')[0]
    if (req.method === 'GET' && path === '/state') return send(res, 200, deps.getState())
    if (req.method === 'POST' && path === '/cmd') {
      const raw = await readBody(req)
      if (raw === null) return send(res, 413, { error: 'too large' })
      let action: unknown
      try {
        action = (JSON.parse(raw) as { action?: unknown }).action
      } catch {
        return send(res, 400, { error: 'bad json' })
      }
      if (!isRemoteAction(action)) return send(res, 400, { error: 'unknown action' })
      deps.dispatch(action)
      return send(res, 200, { ok: true })
    }
    return send(res, 404, { error: 'not found' })
  })
  server.headersTimeout = 5000
  server.requestTimeout = 5000

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  port = (server.address() as AddressInfo).port

  mkdirSync(dirname(deps.infoFile), { recursive: true })
  writeFileSync(deps.infoFile, JSON.stringify({ port, token, pid: process.pid }), { encoding: 'utf8' })
  try {
    chmodSync(deps.infoFile, 0o600)
  } catch {
    // Windows: los permisos POSIX no aplican; la carpeta de datos ya es del usuario.
  }

  return {
    port,
    token,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}
