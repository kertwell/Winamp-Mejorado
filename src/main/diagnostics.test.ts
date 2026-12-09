import { describe, expect, it, vi } from 'vitest'

// diagnostics.ts importa 'electron'; en los tests solo se usa la parte pura.
vi.mock('electron', () => ({}))

import { formatSnapshot, type DisplayInfo } from './diagnostics'

const displays: DisplayInfo[] = [
  { id: 1, scaleFactor: 1.25, bounds: { x: 0, y: 0, width: 1536, height: 864 }, workArea: { x: 0, y: 0, width: 1536, height: 824 } },
  { id: 2, scaleFactor: 1.75, bounds: { x: 1536, y: 0, width: 1097, height: 617 }, workArea: { x: 1536, y: 0, width: 1097, height: 577 } }
]

describe('formatSnapshot', () => {
  const line = formatSnapshot({
    time: '2026-12-07T10:00:00.000Z',
    displays,
    window: { x: 100, y: 50, width: 275, height: 116 },
    contentSize: { width: 275, height: 116 },
    zoom: 1
  })

  it('es una sola línea sin saltos', () => {
    expect(line).not.toMatch(/[\r\n]/)
  })

  it('contiene la hora', () => {
    expect(line).toContain('2026-12-07T10:00:00.000Z')
  })

  it('resume cada pantalla con id, escala y tamaño', () => {
    expect(line).toContain('#1')
    expect(line).toContain('x1.25')
    expect(line).toContain('1536x864')
    expect(line).toContain('#2')
    expect(line).toContain('x1.75')
    expect(line).toContain('1097x617')
  })

  it('incluye el rectángulo, el tamaño de contenido y el zoom de la ventana', () => {
    expect(line).toContain('window=100,50 275x116')
    expect(line).toContain('content=275x116')
    expect(line).toContain('zoom=1')
  })
})
