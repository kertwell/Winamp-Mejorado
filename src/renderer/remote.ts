import type Webamp from 'webamp'
import { playOrStartFirst } from './playFirst'
import { isRemoteAction, stepVolume, type RemoteAction, type RemoteState } from '@shared/remote'

/**
 * Control remoto en el renderer: ejecuta las órdenes (lista cerrada) sobre Webamp e informa a menudo
 * lo que suena. El estado se lee del store de Webamp (media, playlist, tracks); se envía al cambiar y
 * como mucho una vez por segundo mientras suena.
 */

interface WebampState {
  media?: { status?: string; timeElapsed?: number; volume?: number }
  playlist?: { currentTrack?: number | null }
  tracks?: Record<number, { title?: string; artist?: string; defaultName?: string; duration?: number | null }>
}

/** Pura y testeable: del estado de Webamp al `RemoteState`. */
export function readRemoteState(state: WebampState, muted: boolean): RemoteState {
  const media = state.media ?? {}
  const id = state.playlist?.currentTrack
  const track = id != null ? state.tracks?.[id] : undefined
  const status = media.status === 'PLAYING' ? 'playing' : media.status === 'PAUSED' ? 'paused' : 'stopped'
  return {
    playing: status === 'playing',
    status,
    title: track?.title || track?.defaultName || '',
    artist: track?.artist || '',
    position: media.timeElapsed ?? 0,
    duration: track?.duration ?? 0,
    volume: media.volume ?? 0,
    muted
  }
}

export function installRemote(webamp: Webamp): () => void {
  let muted = false
  let volumeBeforeMute = 50
  const currentVolume = (): number => (webamp.store.getState() as WebampState).media?.volume ?? 0

  const run = (action: RemoteAction): void => {
    switch (action) {
      case 'play':
        playOrStartFirst(webamp)
        break
      case 'pause':
        webamp.pause()
        break
      case 'toggle':
        if (webamp.getMediaStatus() === 'PLAYING') webamp.pause()
        else playOrStartFirst(webamp)
        break
      case 'stop':
        webamp.stop()
        break
      case 'next':
        webamp.nextTrack()
        break
      case 'prev':
        webamp.previousTrack()
        break
      case 'vol_up':
      case 'vol_down': {
        muted = false
        webamp.setVolume(stepVolume(currentVolume(), action === 'vol_up' ? 1 : -1))
        break
      }
      case 'mute':
        if (muted) {
          muted = false
          webamp.setVolume(volumeBeforeMute)
        } else {
          volumeBeforeMute = currentVolume() || 50
          muted = true
          webamp.setVolume(0)
        }
        break
    }
  }

  const offCommand = window.api.onRemoteCommand((action) => {
    if (!isRemoteAction(action)) return
    try {
      run(action)
    } catch (error) {
      console.error('Orden remota fallida', action, error)
    }
    push()
  })

  let last = ''
  let lastAt = 0
  function push(): void {
    const state = readRemoteState(webamp.store.getState() as WebampState, muted)
    // La posición cambia cada tick: solo se re-envía si cambió otra cosa o pasó 1 s.
    const key = JSON.stringify({ ...state, position: 0 })
    const now = Date.now()
    if (key === last && now - lastAt < 1000) return
    last = key
    lastAt = now
    window.api.sendRemoteState(state)
  }
  push()
  const unsubscribe = webamp.store.subscribe(push)
  // Si el usuario cambia el volumen a mano, deja de contar como "silenciado".
  return () => {
    offCommand()
    unsubscribe()
  }
}
