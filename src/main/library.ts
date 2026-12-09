import { dialog, type BrowserWindow } from 'electron'
import { AUDIO_EXTENSIONS } from '@shared/audio'
import type { LibraryResult } from '@shared/types'
import { collectAudioPaths } from './audioScan'

/**
 * Selección de música local con diálogos nativos. Todo devuelve rutas absolutas de audio en orden
 * natural (por ruta completa), `paths: []` si se cancela. Máximo 5000 archivos, 50 000 entradas y 15 s por operación; si se
 * alcanza alguno, `truncated` es true (ver `audioScan.ts`).
 */

export async function pickFiles(win: BrowserWindow): Promise<LibraryResult> {
  const result = await dialog.showOpenDialog(win, {
    title: 'Agregar archivos de audio',
    properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Audio', extensions: [...AUDIO_EXTENSIONS] },
      { name: 'Todos los archivos', extensions: ['*'] }
    ]
  })
  if (result.canceled) return { paths: [], truncated: false }
  return collectAudioPaths(result.filePaths)
}

export async function pickFolder(win: BrowserWindow): Promise<LibraryResult> {
  const result = await dialog.showOpenDialog(win, {
    title: 'Agregar carpeta de música',
    properties: ['openDirectory']
  })
  if (result.canceled) return { paths: [], truncated: false }
  return collectAudioPaths(result.filePaths)
}

/**
 * Expande rutas soltadas desde el Explorador (archivos y/o carpetas) a archivos de audio:
 * las carpetas se recorren aquí (el renderer no puede). Entrada no válida => [].
 */
export async function expandPaths(input: unknown): Promise<LibraryResult> {
  if (!Array.isArray(input) || input.length > 10_000) return { paths: [], truncated: false }
  const paths = input.filter((item): item is string => typeof item === 'string')
  return collectAudioPaths(paths)
}
