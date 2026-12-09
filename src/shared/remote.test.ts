import { describe, expect, it } from 'vitest'
import { isRemoteAction, sanitizeRemoteState, stepVolume } from './remote'

describe('remote (compartido)', () => {
  it('isRemoteAction acepta solo la lista cerrada', () => {
    expect(isRemoteAction('pause')).toBe(true)
    expect(isRemoteAction('mute')).toBe(true)
    expect(isRemoteAction('quit')).toBe(false)
    expect(isRemoteAction(undefined)).toBe(false)
  })

  it('sanitizeRemoteState acota todo', () => {
    const s = sanitizeRemoteState({ status: 'playing', title: 'x'.repeat(500), artist: 7, position: -5, duration: Infinity, volume: 250, muted: 'si' })
    expect(s.playing).toBe(true)
    expect(s.title).toHaveLength(200)
    expect(s.artist).toBe('')
    expect(s.position).toBe(0)
    expect(s.duration).toBe(0)
    expect(s.volume).toBe(100)
    expect(s.muted).toBe(false)
    expect(sanitizeRemoteState(null).status).toBe('stopped')
  })

  it('stepVolume no se sale de 0-100', () => {
    expect(stepVolume(95, 1)).toBe(100)
    expect(stepVolume(5, -1)).toBe(0)
    expect(stepVolume(50, 1)).toBe(60)
  })
})
