import { readdir, realpath, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { isAudioFile, naturalCompare } from '@shared/audio'
import { isLocalAbsolutePath } from './mediaRules'

/**
 * Tope de archivos por operación (Archivos…, Carpeta…, arrastrar y soltar). Evita colgar la
 * interfaz y llenar la lista al apuntar a una unidad entera; se avisa con `truncated`.
 */
export const MAX_FILES = 5000
/** Tope de entradas (archivos y carpetas) examinadas por operación. */
export const MAX_ENTRIES = 50_000
/** Presupuesto de tiempo del recorrido, en milisegundos. */
export const TIME_BUDGET_MS = 15_000

export interface ScanLimits {
  max?: number
  maxEntries?: number
  timeBudgetMs?: number
}

export interface ScanResult {
  /** Rutas absolutas de audio, sin duplicados, en orden natural por ruta completa. */
  paths: string[]
  /** `true` si se alcanzó algún tope (archivos, entradas o tiempo) y puede faltar música. */
  truncated: boolean
}

/**
 * Expande archivos y carpetas a la lista de archivos de audio. Las carpetas se recorren de forma
 * recursiva y determinista (entradas en orden natural, así que con el tope se conservan siempre
 * los primeros). Tolera directorios ilegibles, no sigue bucles de enlaces simbólicos (guarda el
 * `realpath` de cada directorio visitado) y descarta rutas no absolutas locales (UNC, relativas).
 */
export async function collectAudioPaths(inputs: string[], limits: ScanLimits = {}): Promise<ScanResult> {
  const { max = MAX_FILES, maxEntries = MAX_ENTRIES, timeBudgetMs = TIME_BUDGET_MS } = limits
  const deadline = Date.now() + timeBudgetMs
  let entries = 0
  /** Cuenta una entrada examinada; `false` (y `truncated`) si se agotó el presupuesto. */
  const spend = (): boolean => {
    if (++entries > maxEntries || Date.now() > deadline) {
      truncated = true
      return false
    }
    return true
  }
  const found = new Set<string>()
  const visited = new Set<string>()
  let truncated = false

  const add = (file: string): boolean => {
    if (found.has(file)) return true
    if (found.size >= max) {
      truncated = true
      return false
    }
    found.add(file)
    return true
  }

  const walk = async (dir: string): Promise<boolean> => {
    let real: string
    try {
      real = await realpath(dir)
    } catch {
      return true
    }
    if (visited.has(real)) return true
    visited.add(real)
    let names: string[]
    try {
      names = (await readdir(dir)).sort(naturalCompare)
    } catch {
      return true // ilegible: se omite
    }
    for (const name of names) {
      if (!spend()) return false
      const full = join(dir, name)
      let info
      try {
        info = await stat(full) // sigue enlaces; los bucles los corta `visited`
      } catch {
        continue
      }
      if (info.isDirectory()) {
        if (!(await walk(full))) return false
      } else if (info.isFile() && isAudioFile(name)) {
        if (!add(full)) return false
      }
    }
    return true
  }

  for (const input of inputs) {
    if (typeof input !== 'string' || !isLocalAbsolutePath(input)) continue
    if (!spend()) break
    let info
    try {
      info = await stat(input)
    } catch {
      continue
    }
    if (info.isDirectory()) {
      if (!(await walk(input))) break
    } else if (info.isFile() && isAudioFile(input)) {
      if (!add(input)) break
    }
  }

  return { paths: [...found].sort(naturalCompare), truncated }
}
