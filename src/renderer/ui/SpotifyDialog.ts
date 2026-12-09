import { LIKED_ID, REDIRECT_URI, isClientId, type SpotifyPlaylist, type SpotifyTrack } from '@shared/spotify'
import type { SpotifyStatus } from '@shared/types'
import { DIALOG_SIZE } from './SkinDialog'

type SpotifyDialogApi = Pick<
  Window['api'],
  'spotifyStatus' | 'spotifySetClientId' | 'spotifyLogin' | 'spotifyLogout' | 'spotifyPlaylists' | 'spotifyTracks' | 'setMinContentSize'
>

export interface SpotifyDialogDeps {
  /** Agrega al final de la lista sin duplicar; devuelve cuántos temas agregó. */
  add(tracks: SpotifyTrack[]): number
}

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

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error))
const MAX_TRACKS = 500

/**
 * Diálogo "Spotify": Client ID del usuario, conectar (PKCE en el navegador), listas y "Agregar al
 * final" (entradas spotify-remote que suenan en la app de escritorio). Mismo patrón que
 * DownloadDialog/AppsDialog: texto solo con textContent, Esc cierra, respuestas viejas descartadas.
 */
export class SpotifyDialog {
  private status: SpotifyStatus = { clientId: '', connected: false, persistent: true }
  private playlists: SpotifyPlaylist[] = []
  private returnFocus: HTMLElement | null = null
  /** Cambia al abrir/cerrar y con cada recarga de cuenta/listas: descarta respuestas viejas. */
  private seq = 0
  /** Listas con una carga en curso (por id): su botón queda deshabilitado. */
  private readonly busy = new Set<string>()
  private loggingIn = false
  private readonly root = el('div', { id: 'sp-dialog', hidden: true })
  private readonly clientInput = el('input', {
    type: 'text',
    maxLength: 32,
    placeholder: 'Client ID (32 letras y números)',
    spellcheck: false,
    autocomplete: 'off'
  })
  private readonly saveButton = el('button', { textContent: 'Guardar', title: 'Guardar el Client ID' })
  private readonly account = el('span', { className: 'sp-account' })
  private readonly connectButton = el('button', { textContent: 'Conectar', title: 'Autorizar en el navegador (3 min)' })
  private readonly logoutButton = el('button', { textContent: 'Desconectar' })
  private readonly reloadButton = el('button', { textContent: 'Actualizar', title: 'Volver a leer tus listas' })
  private readonly statusLine = el('div', { className: 'sp-status' })
  /** Aviso si la sesión no se puede guardar cifrada (solo en memoria). */
  private readonly persistLine = el('div', { className: 'sp-warn', hidden: true }, 'La sesión no se guardará al cerrar la app')
  private readonly list = el('div', { className: 'sp-list' })

  constructor(
    private readonly deps: SpotifyDialogDeps,
    private readonly api: SpotifyDialogApi = window.api,
    private readonly onVisibility: (open: boolean) => void = () => undefined
  ) {
    this.clientInput.setAttribute('aria-label', 'Client ID de Spotify')
    this.saveButton.addEventListener('click', () => void this.saveClientId())
    this.clientInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void this.saveClientId()
    })
    this.connectButton.addEventListener('click', () => void this.login())
    this.logoutButton.addEventListener('click', () => void this.logout())
    this.reloadButton.addEventListener('click', () => this.loadPlaylists())
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'SPOTIFY'),
        el('button', { textContent: '×', title: 'Cerrar (Esc)', onclick: () => this.close() })
      ),
      el('div', { className: 'sp-line' }, this.clientInput, this.saveButton),
      el(
        'div',
        { className: 'sd-hint' },
        `Crea una app gratis en developer.spotify.com/dashboard (Web API), agrega como Redirect URI exactamente ${REDIRECT_URI} y pega aquí su Client ID.`
      ),
      el('div', { className: 'sp-line' }, this.account, this.connectButton, this.logoutButton, this.reloadButton),
      this.persistLine,
      this.statusLine,
      this.list,
      el('div', { className: 'sd-hint' }, 'El sonido sale de la app de Spotify: doble clic en un tema agregado lo abre ahí. Si Spotify bloquea las listas, el control remoto (APPS) sigue funcionando.')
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
    this.busy.clear()
    this.say('', false)
    this.renderAccount()
    this.renderList()
    this.refreshStatus(true)
    this.root.querySelector<HTMLButtonElement>('button')?.focus()
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
    this.seq++
    this.busy.clear()
    this.api.setMinContentSize(null)
    this.onVisibility(false)
    if (this.returnFocus?.isConnected) this.returnFocus.focus()
    this.returnFocus = null
  }

  private say(text: unknown, isError: boolean): void {
    this.statusLine.textContent = typeof text === 'string' ? text : message(text)
    this.statusLine.classList.toggle('error', isError)
  }

  /** Lee el estado de la cuenta; con `thenLoad`, si hay sesión carga las listas. */
  private refreshStatus(thenLoad: boolean): void {
    const seq = this.seq
    this.api.spotifyStatus().then(
      (status) => {
        if (!this.isOpen || seq !== this.seq) return
        this.status = status
        if (document.activeElement !== this.clientInput) this.clientInput.value = status.clientId
        this.renderAccount()
        if (thenLoad && status.connected) this.loadPlaylists()
        else if (!status.connected) {
          this.playlists = []
          this.renderList()
        }
      },
      (e: unknown) => this.isOpen && seq === this.seq && this.say(e, true)
    )
  }

  private async saveClientId(): Promise<void> {
    const value = this.clientInput.value.trim()
    if (value !== '' && !isClientId(value)) {
      this.say('El Client ID son 32 letras y números (cópialo del panel de tu app)', true)
      return
    }
    const seq = this.seq
    try {
      await this.api.spotifySetClientId(value)
      if (!this.isOpen || seq !== this.seq) return
      this.say(value === '' ? 'Client ID borrado' : 'Client ID guardado', false)
      this.refreshStatus(false)
    } catch (e) {
      if (this.isOpen && seq === this.seq) this.say(e, true)
    }
  }

  private async login(): Promise<void> {
    if (this.loggingIn) return
    this.loggingIn = true
    this.renderAccount()
    const seq = this.seq
    this.say('Autoriza el acceso en el navegador (tienes 3 minutos)…', false)
    try {
      await this.api.spotifyLogin()
      if (!this.isOpen || seq !== this.seq) return
      this.say('Spotify conectado', false)
      this.refreshStatus(true)
    } catch (e) {
      if (this.isOpen && seq === this.seq) this.say(e, true)
    } finally {
      this.loggingIn = false
      if (this.isOpen) this.renderAccount()
    }
  }

  private async logout(): Promise<void> {
    const seq = ++this.seq // descarta cargas en curso
    this.busy.clear()
    try {
      await this.api.spotifyLogout()
      if (!this.isOpen || seq !== this.seq) return
      this.say('Sesión de Spotify cerrada', false)
      this.refreshStatus(false)
    } catch (e) {
      if (this.isOpen && seq === this.seq) this.say(e, true)
    }
  }

  private loadPlaylists(): void {
    const seq = ++this.seq // una recarga deja viejas las anteriores
    this.busy.clear()
    this.say('Leyendo tus listas…', false)
    this.api.spotifyPlaylists().then(
      (playlists) => {
        if (!this.isOpen || seq !== this.seq) return
        this.playlists = playlists
        this.say(playlists.length === 0 ? 'No hay listas (puedes agregar tus Canciones que te gustan)' : '', false)
        this.renderList()
      },
      (e: unknown) => {
        if (!this.isOpen || seq !== this.seq) return
        this.playlists = []
        this.renderList()
        this.say(e, true)
      }
    )
    this.renderList()
  }

  /** "Agregar al final" de una lista: guardia propia por lista + la del diálogo. */
  private async addPlaylist(p: SpotifyPlaylist): Promise<void> {
    if (this.busy.has(p.id)) return
    const seq = this.seq
    this.busy.add(p.id)
    this.renderList()
    this.say(`Leyendo "${p.name}"…`, false)
    try {
      const tracks = await this.api.spotifyTracks(p.id)
      if (!this.isOpen || seq !== this.seq) return
      const added = this.deps.add(tracks)
      const capped = p.total > MAX_TRACKS || tracks.length >= MAX_TRACKS ? ` (tope de ${MAX_TRACKS} por lista)` : ''
      this.say(
        added === 0
          ? tracks.length === 0
            ? `"${p.name}" no tiene temas que se puedan agregar`
            : `Los temas de "${p.name}" ya estaban en la lista`
          : `Se agregaron ${added} ${added === 1 ? 'tema' : 'temas'} de "${p.name}" al final${capped}`,
        false
      )
    } catch (e) {
      if (this.isOpen && seq === this.seq) this.say(e, true)
    } finally {
      if (seq === this.seq) {
        this.busy.delete(p.id)
        if (this.isOpen) this.renderList()
      }
    }
  }

  private renderAccount(): void {
    const { clientId, connected } = this.status
    this.account.textContent = connected ? 'Conectado' : clientId ? 'Sin conectar' : 'Falta el Client ID'
    this.account.classList.toggle('on', connected)
    this.connectButton.disabled = this.loggingIn || clientId === ''
    this.connectButton.textContent = this.loggingIn ? 'Esperando…' : connected ? 'Reconectar' : 'Conectar'
    this.logoutButton.disabled = !connected
    this.reloadButton.disabled = !connected
    this.persistLine.hidden = this.status.persistent !== false
  }

  private renderList(): void {
    if (!this.status.connected) {
      this.list.replaceChildren(el('div', { className: 'sd-hint' }, 'Conecta tu cuenta para ver tus listas.'))
      return
    }
    const all: SpotifyPlaylist[] = [{ id: LIKED_ID, name: 'Canciones que te gustan', total: -1 }, ...this.playlists]
    this.list.replaceChildren(
      ...all.map((p) => {
        const busy = this.busy.has(p.id)
        const button = el('button', { textContent: busy ? 'Leyendo…' : 'Agregar al final', disabled: busy })
        button.addEventListener('click', () => void this.addPlaylist(p))
        return el(
          'div',
          { className: 'sp-row' },
          el('span', { className: 'sp-name', textContent: p.name, title: p.name }),
          el('span', { className: 'sp-detail', textContent: p.total >= 0 ? `${p.total} ${p.total === 1 ? 'tema' : 'temas'}` : '' }),
          button
        )
      })
    )
  }
}
