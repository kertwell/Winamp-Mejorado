import type { AppCommand, AppSession } from '@shared/appRemote'
import { nextRemoteActive, pickRemoteSession, routeTransport, TRANSPORT_BUTTONS, type TransportButton } from '@shared/remoteTransport'

export interface RemoteTransportDeps {
  webamp: { store: { getState(): unknown } }
  api: {
    appSend(app: 'spotify' | 'applemusic', cmd: AppCommand): Promise<void>
    appSessions(): Promise<AppSession[]>
    onAppChange(cb: (sessions: AppSession[]) => void): () => void
  }
  notify(message: string): void
}

const SELECTOR = TRANSPORT_BUTTONS.map((id) => `#${id}`).join(', ')

/**
 * Los botones principales de Webamp (anterior, play, pausa, stop, siguiente) controlan Spotify /
 * Apple Music cuando Webamp no está reproduciendo su propio audio y una de esas apps está sonando
 * (o la pausaste tú desde aquí). La decisión está en `@shared/remoteTransport`. Devuelve la baja.
 */
export function installRemoteTransport({ webamp, api, notify }: RemoteTransportDeps): () => void {
  let sessions: AppSession[] = []
  let active = false
  const status = (): string => (webamp.store.getState() as { media?: { status?: string } }).media?.status ?? 'STOPPED'
  const update = (next: AppSession[]): void => {
    sessions = next
    active = nextRemoteActive(active, status(), pickRemoteSession(sessions))
  }
  const unsubscribe = api.onAppChange(update)
  api.appSessions().then(update, () => undefined)
  // Si Webamp empieza a sonar entre dos avisos de la app, se apaga el control remoto.
  const unsubscribeStore = (webamp.store as { subscribe?: (cb: () => void) => () => void }).subscribe?.(() => {
    if (active && status() === 'PLAYING') active = false
  })

  const onClick = (event: MouseEvent): void => {
    const target = (event.target as Element | null)?.closest?.(SELECTOR)
    if (target == null) return
    const remote = pickRemoteSession(sessions)
    active = nextRemoteActive(active, status(), remote)
    const action = routeTransport(target.id as TransportButton, status(), remote, active)
    if (action === null || remote === null) return
    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()
    if (action === 'none') return
    api.appSend(remote.app, action).catch((error: unknown) => notify(error instanceof Error ? error.message : String(error)))
  }
  window.addEventListener('click', onClick, true)
  return () => {
    window.removeEventListener('click', onClick, true)
    unsubscribe()
    unsubscribeStore?.()
  }
}
