import { describe, expect, it } from 'vitest'
import { applyMonoToNode, currentChannels, monoClickTarget } from './monoMode'

const el = (matches: Record<string, boolean>) => ({
  closest: (sel: string) => (matches[sel] ? {} : null)
})

describe('monoClickTarget', () => {
  it('clic en "mono"/"stereo" de la ventana principal', () => {
    expect(monoClickTarget(el({ '#main-window #mono': true }))).toBe('mono')
    expect(monoClickTarget(el({ '#main-window #stereo': true }))).toBe('stereo')
  })
  it('cualquier otra cosa: nada', () => {
    expect(monoClickTarget(el({}))).toBeNull()
    expect(monoClickTarget(null)).toBeNull()
    expect(monoClickTarget({} as never)).toBeNull()
  })
})

describe('currentChannels', () => {
  it('canales de la pista actual del store de Webamp', () => {
    expect(currentChannels({ playlist: { currentTrack: 3 }, tracks: { 3: { channels: 1 } } })).toBe(1)
    expect(currentChannels({ playlist: { currentTrack: 0 }, tracks: { 0: { channels: 2 } } })).toBe(2)
  })
  it('sin pista o sin dato: null', () => {
    expect(currentChannels({ playlist: { currentTrack: null }, tracks: {} })).toBeNull()
    expect(currentChannels({})).toBeNull()
    expect(currentChannels({ playlist: { currentTrack: 1 }, tracks: { 1: {} } })).toBeNull()
  })
})

describe('applyMonoToNode', () => {
  it('pone y quita la mezcla a mono en el nodo', () => {
    const node = { channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers' }
    expect(applyMonoToNode(node, true)).toBe(true)
    expect(node).toEqual({ channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
    applyMonoToNode(node, false)
    expect(node).toEqual({ channelCount: 2, channelCountMode: 'max', channelInterpretation: 'speakers' })
  })
  it('sin nodo (otra versión de Webamp): false', () => {
    expect(applyMonoToNode(undefined, true)).toBe(false)
    expect(applyMonoToNode({}, true)).toBe(false)
  })
})
