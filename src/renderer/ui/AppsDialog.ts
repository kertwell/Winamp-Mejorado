import type { AppSession, AppTarget } from '@shared/appRemote'
import { RemoteAppBackend, type PlaybackBackend } from '@shared/playbackBackend'
import { DIALOG_SIZE } from './SkinDialog'

type AppsApi = Pick<Window['api'], 'appSend' | 'appSeek' | 'appSessions' | 'appAvailable' | 'onAppChange' | 'setMinContentSize'>

type Child = Node | string
function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}

const APPS: readonly { app: AppTarget; name: string }[] = [
  { app: 'spotify', name: 'Spotify' },
  { app: 'applemusic', name: 'Apple Music' }
]

export const mmss = (ms: number): string => {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

interface Card {
  app: AppTarget
  name: string
  backend: PlaybackBackend
  title: HTMLElement
  status: HTMLElement
  bar: HTMLInputElement
  time: HTMLElement
  prev: HTMLButtonElement
  toggle: HTMLButtonElement
  next: HTMLButtonElement
  /** El usuario está arrastrando la barra de esta tarjeta: no se pisa su valor. */
  seeking: boolean
}

/** Diálogo "Apps": control remoto de Spotify y Apple Music de escritorio (mismo patrón que DownloadDialog). */
export class AppsDialog {
  private sessions: AppSession[] = []
  private available = true
  private offChange: (() => void) | undefined
  private returnFocus: HTMLElement | null = null
  /** Se incrementa con cada push de onAppChange y al abrir/cerrar: descarta respuestas asíncronas viejas. */
  private seq = 0
  private readonly root = el('div', { id: 'apps-dialog', hidden: true })
  private readonly status = el('div', { className: 'ap-status' })
  private readonly cards: (Card & { root: HTMLElement })[]

  constructor(
    private readonly api: AppsApi = window.api,
    private readonly onVisibility: (open: boolean) => void = () => undefined
  ) {
    const backendApi = {
      send: (app: AppTarget, cmd: Parameters<AppsApi['appSend']>[1]) => this.api.appSend(app, cmd),
      seek: (app: AppTarget, ms: number) => this.api.appSeek(app, ms),
      sessions: () => this.sessions
    }
    this.cards = APPS.map(({ app, name }) => this.buildCard(app, name, new RemoteAppBackend(app, backendApi)))
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'APPS'),
        el('button', { textContent: '×', title: 'Cerrar (Esc)', onclick: () => this.close() })
      ),
      this.status,
      ...this.cards.map((c) => c.root),
      el('div', { className: 'sd-hint' }, 'El sonido sale de la app de escritorio; aquí solo la controlas.')
    )
    document.body.append(this.root)
    // Que las teclas escritas aquí no disparen los atajos de Webamp (escuchan en document).
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.close()
      else if (!(event.ctrlKey && event.key.toLowerCase() === 'k')) event.stopPropagation()
    })
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  toggle(): void {
    if (this.isOpen) this.close()
    else this.open()
  }

  open(): void {
    if (this.isOpen) return
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    this.api.setMinContentSize(DIALOG_SIZE)
    this.root.hidden = false
    this.onVisibility(true)
    this.seq++
    this.sessions = []
    this.available = true
    for (const c of this.cards) c.seeking = false
    this.say('', false)
    this.render()
    this.offChange = this.api.onAppChange((sessions) => {
      this.seq++
      this.sessions = sessions
      this.render()
    })
    const seq = this.seq
    // Respuestas tardías: se ignoran si el diálogo se cerró/reabrió o si ya llegó un push más nuevo.
    const fresh = (): boolean => this.isOpen && this.seq === seq
    this.api.appAvailable().then(
      (ok) => {
        if (!this.isOpen) return
        this.available = ok
        this.render()
      },
      (e: unknown) => this.isOpen && this.say(e, true)
    )
    this.api.appSessions().then(
      (sessions) => {
        if (!fresh()) return
        this.sessions = sessions
        this.render()
      },
      (e: unknown) => fresh() && this.say(e, true)
    )
    this.root.querySelector<HTMLButtonElement>('button')?.focus()
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
    this.seq++
    for (const c of this.cards) c.seeking = false
    this.offChange?.()
    this.offChange = undefined
    this.api.setMinContentSize(null)
    this.onVisibility(false)
    if (this.returnFocus?.isConnected) this.returnFocus.focus()
    this.returnFocus = null
  }

  private say(error: unknown, isError: boolean): void {
    this.status.textContent = error instanceof Error ? error.message : String(error)
    this.status.classList.toggle('error', isError)
  }

  private run(action: Promise<void>): void {
    action.then(
      () => this.say('', false),
      (e: unknown) => this.say(e, true)
    )
  }

  private buildCard(app: AppTarget, name: string, backend: PlaybackBackend): Card & { root: HTMLElement } {
    const title = el('div', { className: 'ap-title' })
    const status = el('div', { className: 'ap-card-status' })
    const bar = el('input', { type: 'range', min: '0', max: '0', value: '0', className: 'ap-bar', disabled: true })
    bar.setAttribute('aria-label', `Posición en ${name}`)
    const time = el('span', { className: 'ap-time' })
    const prev = el('button', { textContent: '⏮', title: 'Anterior', onclick: () => this.run(backend.previous()) })
    const toggle = el('button', {
      textContent: '⏯',
      title: 'Reproducir / pausar',
      onclick: () => this.run(this.api.appSend(app, 'toggle'))
    })
    const next = el('button', { textContent: '⏭', title: 'Siguiente', onclick: () => this.run(backend.next()) })
    let card: Card | undefined
    const endSeek = (): void => {
      if (card) card.seeking = false
    }
    bar.addEventListener('input', () => {
      if (card) card.seeking = true
      time.textContent = `${mmss(Number(bar.value))} / ${mmss(Number(bar.max))}`
    })
    bar.addEventListener('change', () => {
      endSeek()
      const ms = Number(bar.value)
      // Posición optimista hasta el siguiente push del helper.
      this.sessions = this.sessions.map((x) => (x.app === app ? { ...x, positionMs: ms } : x))
      this.render()
      this.run(backend.seek(ms))
    })
    // `change` no se dispara si se suelta en el mismo valor: se cierra el arrastre también aquí.
    for (const ev of ['pointerup', 'pointercancel', 'blur'] as const) bar.addEventListener(ev, endSeek)
    const root = el(
      'section',
      { className: 'ap-card' },
      el('div', { className: 'ap-name' }, name),
      title,
      status,
      el('div', { className: 'ap-line' }, bar, time),
      el('div', { className: 'ap-line ap-ctrl' }, prev, toggle, next)
    )
    card = { app, name, backend, title, status, bar, time, prev, toggle, next, seeking: false }
    return Object.assign(card, { root })
  }

  /** Actualiza las tarjetas en sitio (sin recrear el control de posición mientras se arrastra). Texto solo con textContent. */
  private render(): void {
    for (const c of this.cards) {
      const session = this.sessions.find((s) => s.app === c.app)
      const live = this.available && session !== undefined
      for (const b of [c.prev, c.toggle, c.next]) b.disabled = !live
      if (!this.available) {
        c.status.textContent = 'El helper de Spotify/Apple Music no está disponible. Compílalo con "npm run build:smtc".'
      } else if (!session) {
        c.status.textContent = `Abre ${c.name} para controlarlo`
      } else {
        c.status.textContent = session.isPlaying ? 'Reproduciendo' : 'En pausa'
      }
      c.status.classList.toggle('muted', !live)
      c.title.textContent = session ? [session.title, session.artist].filter((t) => t !== '').join(' – ') : ''
      c.title.title = c.title.textContent ?? ''
      c.toggle.textContent = session?.isPlaying ? '⏸' : '▶'
      c.bar.disabled = !live || !session?.canSeek || session.durationMs <= 0
      if (c.bar.disabled) c.seeking = false
      if (!c.seeking) {
        c.bar.max = String(session?.durationMs ?? 0)
        c.bar.value = String(session ? Math.min(session.positionMs, session.durationMs) : 0)
        c.time.textContent = session ? `${mmss(session.positionMs)} / ${mmss(session.durationMs)}` : ''
      }
    }
  }
}
