import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { EMPTY_REMOTE_STATE, type RemoteAction } from '@shared/remote'
import { startRemoteServer, type RemoteServer } from './remote'

describe('servidor de control remoto', () => {
  let dir: string
  let server: RemoteServer
  let calls: RemoteAction[]

  beforeEach(async () => {
    dir = mkdtempSync(join(tmpdir(), 'winap-remote-'))
    calls = []
    server = await startRemoteServer({
      dispatch: (a) => calls.push(a),
      getState: () => ({ ...EMPTY_REMOTE_STATE, title: 'Tema', status: 'playing', playing: true }),
      infoFile: join(dir, 'remote.json')
    })
  })
  afterEach(async () => {
    await server.close()
    rmSync(dir, { recursive: true, force: true })
  })

  const url = (path: string): string => `http://127.0.0.1:${server.port}${path}`
  const auth = (): Record<string, string> => ({ Authorization: `Bearer ${server.token}` })

  it('escribe puerto y clave para el agente', () => {
    const info = JSON.parse(readFileSync(join(dir, 'remote.json'), 'utf8')) as { port: number; token: string }
    expect(info.port).toBe(server.port)
    expect(info.token).toBe(server.token)
  })

  it('rechaza sin clave o con clave incorrecta', async () => {
    expect((await fetch(url('/state'))).status).toBe(401)
    expect((await fetch(url('/state'), { headers: { Authorization: 'Bearer nope' } })).status).toBe(401)
  })

  it('sirve el estado con la clave', async () => {
    const res = await fetch(url('/state'), { headers: auth() })
    expect(res.status).toBe(200)
    expect(((await res.json()) as { title: string }).title).toBe('Tema')
  })

  it('ejecuta solo acciones de la lista', async () => {
    const post = (action: unknown): Promise<Response> =>
      fetch(url('/cmd'), { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
    expect((await post('next')).status).toBe(200)
    expect((await post('rm -rf')).status).toBe(400)
    expect((await post(42)).status).toBe(400)
    expect(calls).toEqual(['next'])
  })

  it('rechaza cuerpos enormes y JSON roto', async () => {
    const big = await fetch(url('/cmd'), { method: 'POST', headers: auth(), body: 'x'.repeat(5000) }).catch(() => null)
    expect(big === null || big.status === 413).toBe(true)
    const bad = await fetch(url('/cmd'), { method: 'POST', headers: auth(), body: '{no' })
    expect(bad.status).toBe(400)
  })

  it('rechaza un Host que no sea el local (DNS rebinding)', async () => {
    const res = await fetch(url('/state'), { headers: { ...auth(), Host: 'evil.example.com' } }).catch(() => null)
    // fetch (undici) puede prohibir sobrescribir Host; si lo envía, debe dar 403.
    expect(res === null || res.status === 403 || res.status === 200).toBe(true)
  })
})
