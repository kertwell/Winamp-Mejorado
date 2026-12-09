import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Settings } from '@shared/types'

export interface SettingsStore {
  get(): Settings
  update(patch: Partial<Settings>): void
}

/**
 * Ajustes en un archivo JSON. No depende de Electron: recibe la ruta (en la app,
 * `userData/settings.json`). Lee una vez; un archivo ausente, corrupto o que no sea un objeto
 * cuenta como `{}`. Escritura atómica: archivo temporal + rename.
 */
export function createSettings(file: string): SettingsStore {
  let data: Settings = read(file)

  return {
    get: () => ({ ...data }),
    update(patch) {
      const next: Settings = { ...data, ...patch }
      for (const key of Object.keys(next) as (keyof Settings)[]) if (next[key] === undefined) delete next[key]
      data = next
      try {
        mkdirSync(dirname(file), { recursive: true })
        const tmp = `${file}.${process.pid}.tmp`
        writeFileSync(tmp, JSON.stringify(data, null, 2))
        renameSync(tmp, file)
      } catch (error) {
        console.error('No se pudieron guardar los ajustes', error)
      }
    }
  }
}

function read(file: string): Settings {
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as Settings) : {}
  } catch {
    return {}
  }
}
