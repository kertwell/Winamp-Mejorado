import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { PRIVILEGED_SCHEMES } from './schemes'

const privilegesOf = (scheme: string): unknown => PRIVILEGED_SCHEMES.find((s) => s.scheme === scheme)?.privileges

describe('PRIVILEGED_SCHEMES', () => {
  it('incluye skin:// con fetch y CORS', () => {
    expect(privilegesOf('skin')).toEqual({ standard: true, secure: true, supportFetchAPI: true, corsEnabled: true })
  })

  it('incluye media:// con stream, fetch y CORS', () => {
    expect(privilegesOf('media')).toEqual({
      standard: true,
      secure: true,
      stream: true,
      supportFetchAPI: true,
      corsEnabled: true
    })
  })

  it('no repite esquemas', () => {
    const names = PRIVILEGED_SCHEMES.map((s) => s.scheme)
    expect(new Set(names).size).toBe(names.length)
  })

  // Electron solo respeta la última llamada: debe existir exactamente una en todo src/main.
  it('registerSchemesAsPrivileged se llama una sola vez en src/main', () => {
    const dir = __dirname
    const calls = readdirSync(dir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
      .flatMap((f) => readFileSync(join(dir, f), 'utf8').match(/registerSchemesAsPrivileged\s*\(/g) ?? [])
    expect(calls).toHaveLength(1)
  })
})
