import type { YtCollection, YtLinkTarget, YtSearchResults, YtTrack } from '@shared/types'
import { isVideoId } from '@shared/download'
import { formatDuration, trackLabel } from '../youtubeAdd'

export interface YouTubeActions {
  resolveLink(url: string): Promise<YtLinkTarget>
  search(query: string): Promise<YtSearchResults>
  userPlaylists(): Promise<YtCollection[]>
  collectionTracks(id: string): Promise<YtTrack[]>
  likedTracks(): Promise<YtTrack[]>
  accountStatus(): Promise<{ loggedIn: boolean }>
  login(): Promise<void>
  importCookies(text: string): Promise<void>
  logout(): Promise<void>
  /** Agrega pistas al final de la lista (sin reproducir ni reemplazar). */
  add(tracks: YtTrack[]): void
  /** Aviso breve visible al cerrar el diálogo. */
  notify(message: string): void
  /** Pide/quita tamaño mínimo de ventana mientras el diálogo está abierto. */
  setMinSize(size: { width: number; height: number } | null): void
}

/** Tamaño mínimo (px CSS) de la ventana mientras el diálogo está abierto. */
export const YT_DIALOG_SIZE = { width: 480, height: 400 }

type TabId = 'link' | 'search' | 'account'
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

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/**
 * Diálogo de YouTube (HTML propio, a pantalla completa dentro de la ventana, mismo patrón que
 * `SkinDialog`: pide tamaño mínimo al abrir, lo quita al cerrar, Esc cierra, foco al abrir).
 * Tres pestañas: Link, Buscar y Mi cuenta.
 *
 * Decisión: tras agregar (un tema o una lista) el diálogo NO se cierra, para poder seguir
 * agregando; el resultado se muestra en la línea de estado y también como aviso breve de la app.
 * Todo texto que venga de la red se escribe con `textContent` (nunca innerHTML).
 */
export class YouTubeDialog {
  private tab: TabId = 'link'
  /** Peticiones en curso: mientras haya alguna, los botones de acción quedan deshabilitados. */
  private pending = 0
  /** Contadores de petición: una respuesta vieja nunca pisa a una más nueva. */
  private searchToken = 0
  private accountToken = 0
  private linkToken = 0
  /** Sube al cerrar: las peticiones que empezaron antes quedan inertes (no agregan nada). */
  private session = 0
  private readonly onDocKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      this.close()
    }
  }
  private readonly root = el('div', { id: 'yt-dialog', hidden: true, tabIndex: -1 })
  private readonly status = el('div', { className: 'yt-status', role: 'status' })
  private readonly panel = el('div', { className: 'yt-panel' })
  private readonly tabButtons: Record<TabId, HTMLButtonElement>
  private readonly linkInput = el('input', { type: 'text', placeholder: 'Pega un enlace de YouTube (video o lista)', spellcheck: false })
  private readonly linkPanel = el('div', { className: 'yt-section' })
  private readonly linkResult = el('div', { className: 'yt-results' })
  private readonly searchInput = el('input', { type: 'search', placeholder: 'Buscar temas y listas en YouTube' })
  private readonly searchPanel = el('div', { className: 'yt-section' })
  private readonly searchResults = el('div', { className: 'yt-results' })
  private readonly accountPanel = el('div', { className: 'yt-section' })

  constructor(private readonly yt: YouTubeActions) {
    this.tabButtons = {
      link: this.tabButton('link', 'Link'),
      search: this.tabButton('search', 'Buscar'),
      account: this.tabButton('account', 'Mi cuenta')
    }
    const tabs = el('div', { className: 'yt-tabs', role: 'tablist' }, ...Object.values(this.tabButtons))

    this.linkInput.setAttribute('aria-label', 'Enlace de YouTube')
    this.linkInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void this.resolveLink()
    })
    this.linkPanel.append(
      el('div', { className: 'yt-line' }, this.linkInput, this.actionButton('Agregar', () => void this.resolveLink())),
      this.linkResult,
      el('div', { className: 'sd-hint' }, 'Acepta enlaces de video, de lista (playlist, álbum, mix) o de video dentro de una lista.')
    )

    this.searchInput.setAttribute('aria-label', 'Buscar en YouTube')
    this.searchInput.addEventListener('keydown', (event) => {
      // Enter siempre busca, aunque haya otra búsqueda en curso (el contador descarta la vieja).
      if (event.key === 'Enter') void this.runSearch()
    })
    this.searchPanel.append(
      el('div', { className: 'yt-line' }, this.searchInput, this.actionButton('Buscar', () => void this.runSearch())),
      this.searchResults
    )

    this.panel.append(this.linkPanel, this.searchPanel, this.accountPanel)
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'YOUTUBE'),
        el('button', { type: 'button', textContent: '×', title: 'Cerrar (Esc)', ariaLabel: 'Cerrar', onclick: () => this.close() })
      ),
      tabs,
      this.status,
      this.panel,
      el('div', { className: 'sd-hint' }, 'Agregar añade al final de la lista, sin reproducir. Esc cierra.')
    )
    document.body.append(this.root)

    // Que las teclas escritas aquí no disparen los atajos de Webamp (escuchan en document).
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.close()
      else if (!(event.ctrlKey && event.key.toLowerCase() === 'k')) event.stopPropagation()
    })
    this.showTab('link')
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  open(): void {
    if (this.isOpen) return
    this.yt.setMinSize(YT_DIALOG_SIZE)
    this.root.hidden = false
    // Esc a nivel de documento: un botón deshabilitado (que pierde el foco) no debe impedirlo.
    document.addEventListener('keydown', this.onDocKey, true)
    this.focusFirst()
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
    document.removeEventListener('keydown', this.onDocKey, true)
    this.session++
    this.root.querySelectorAll('textarea').forEach((t) => (t.value = ''))
    this.yt.setMinSize(null)
  }

  // --- Estructura común ---

  private tabButton(id: TabId, label: string): HTMLButtonElement {
    const button = el('button', { type: 'button', textContent: label, onclick: () => this.showTab(id) })
    button.setAttribute('role', 'tab')
    return button
  }

  /** Botón de acción: queda deshabilitado mientras hay una petición en curso. */
  private actionButton(label: string, onclick: () => void, title?: string): HTMLButtonElement {
    const button = el('button', { type: 'button', textContent: label, onclick })
    if (title) button.title = title
    button.dataset['act'] = '1'
    button.disabled = this.pending > 0
    return button
  }

  private refreshBusy(): void {
    this.root.classList.toggle('busy', this.pending > 0)
    this.root.querySelectorAll<HTMLButtonElement>('button[data-act]').forEach((b) => (b.disabled = this.pending > 0))
  }

  /** Ejecuta una petición marcando el diálogo como ocupado hasta que termine (bien o mal). */
  private async busy<T>(message: string, work: () => Promise<T>): Promise<T> {
    this.pending++
    this.setStatus(message)
    this.refreshBusy()
    try {
      return await work()
    } finally {
      this.pending--
      this.refreshBusy()
      // El botón pulsado se deshabilitó y perdió el foco: se devuelve al diálogo.
      if (this.isOpen && !this.root.contains(document.activeElement)) this.root.focus()
    }
  }

  private setStatus(message: string, isError = false): void {
    this.status.textContent = message
    this.status.classList.toggle('error', isError)
    this.status.setAttribute('role', isError ? 'alert' : 'status')
  }

  private focusFirst(): void {
    const target = this.tab === 'link' ? this.linkInput : this.tab === 'search' ? this.searchInput : this.accountPanel.querySelector('button')
    target?.focus()
  }

  private showTab(id: TabId): void {
    this.tab = id
    ;(Object.keys(this.tabButtons) as TabId[]).forEach((key) => {
      this.tabButtons[key].classList.toggle('active', key === id)
      this.tabButtons[key].setAttribute('aria-selected', String(key === id))
    })
    this.linkPanel.hidden = id !== 'link'
    this.searchPanel.hidden = id !== 'search'
    this.accountPanel.hidden = id !== 'account'
    this.setStatus('')
    if (id === 'account') void this.loadAccount()
    if (this.isOpen) this.focusFirst()
  }

  /** Fila de resultado: texto (solo textContent) + duración opcional + botón. */
  private row(label: string, detail: string, button: HTMLButtonElement, videoId?: string): HTMLElement {
    const text = el('span', { className: 'yt-label', textContent: label, title: label })
    const parts: HTMLElement[] = []
    // Miniatura: URL armada aquí con un id validado, nunca una URL venida de la red.
    if (videoId && isVideoId(videoId)) {
      const img = el('img', {
        className: 'yt-thumb',
        src: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
        alt: '',
        loading: 'lazy',
        draggable: false
      })
      img.addEventListener('error', () => img.remove())
      parts.push(img)
    }
    return el('div', { className: 'yt-row' }, ...parts, text, el('span', { className: 'yt-detail', textContent: detail }), button)
  }

  private trackRow(track: YtTrack): HTMLElement {
    return this.row(
      trackLabel(track),
      formatDuration(track.durationMs),
      this.actionButton('Agregar', () => this.addTracks([track]), 'Agregar al final de la lista'),
      track.id
    )
  }

  private collectionRow(collection: YtCollection, detail = collection.subtitle ?? ''): HTMLElement {
    return this.row(
      collection.name,
      detail,
      this.actionButton('Agregar lista', () => void this.addCollection(collection), 'Agregar toda la lista al final')
    )
  }

  // --- Agregar ---

  private addTracks(tracks: YtTrack[]): void {
    this.yt.add(tracks)
    const message = tracks.length === 1 ? `Se agregó: ${trackLabel(tracks[0]!)}` : `Se agregaron ${tracks.length} temas`
    this.setStatus(message)
    this.yt.notify(tracks.length === 1 ? 'Se agregó 1 tema' : message)
  }

  /** Obtiene y agrega todas las pistas de una lista. Devuelve true si se agregó algo. */
  private async addCollection(collection: YtCollection): Promise<boolean> {
    try {
      const session = this.session
      const tracks = await this.busy(`Cargando “${collection.name}”…`, () => this.yt.collectionTracks(collection.id))
      if (session !== this.session) return false
      if (tracks.length === 0) {
        this.setStatus(`“${collection.name}” no tiene temas disponibles`, true)
        return false
      }
      this.addTracks(tracks)
      return true
    } catch (error) {
      this.setStatus(errorText(error), true)
      return false
    }
  }

  private async addLiked(): Promise<void> {
    try {
      const session = this.session
      const tracks = await this.busy('Cargando “Me gusta”…', () => this.yt.likedTracks())
      if (session !== this.session) return
      if (tracks.length === 0) this.setStatus('No hay temas en “Me gusta”', true)
      else this.addTracks(tracks)
    } catch (error) {
      this.setStatus(errorText(error), true)
    }
  }

  // --- Pestaña Link ---

  private async resolveLink(): Promise<void> {
    if (this.pending > 0) return
    const url = this.linkInput.value.trim()
    if (url === '') return this.setStatus('Pega primero un enlace de YouTube', true)
    const token = ++this.linkToken
    const session = this.session
    this.linkResult.replaceChildren()
    let target: YtLinkTarget
    try {
      target = await this.busy('Leyendo el enlace…', () => this.yt.resolveLink(url))
    } catch (error) {
      if (token === this.linkToken) this.setStatus(errorText(error), true)
      return
    }
    if (token !== this.linkToken || session !== this.session) return
    const { track, collection } = target
    if (track && collection) {
      // Video dentro de una lista: se pregunta qué agregar.
      const what = collection.kind === 'mix' ? 'toda la mezcla' : 'toda la playlist'
      this.setStatus('Este enlace es un video dentro de una lista. ¿Qué agregar?')
      this.linkResult.replaceChildren(
        el(
          'div',
          { className: 'yt-choice' },
          el('div', { className: 'yt-label', textContent: trackLabel(track), title: trackLabel(track) }),
          el(
            'div',
            { className: 'yt-line' },
            this.actionButton('Solo este tema', () => {
              this.addTracks([track])
              this.linkResult.replaceChildren()
            }),
            this.actionButton(`Toda la playlist`, () => void this.addWholeFromChoice(collection), `Agregar ${what} “${collection.name}”`)
          )
        )
      )
      this.linkResult.querySelector('button')?.focus()
    } else if (collection) {
      await this.addCollection(collection)
    } else if (track) {
      this.addTracks([track])
    } else {
      this.setStatus('No se encontró nada para agregar en ese enlace', true)
    }
  }

  private async addWholeFromChoice(collection: YtCollection): Promise<void> {
    if (await this.addCollection(collection)) this.linkResult.replaceChildren()
  }

  // --- Pestaña Buscar ---

  private async runSearch(): Promise<void> {
    const query = this.searchInput.value.trim()
    if (query === '') return this.setStatus('Escribe qué buscar', true)
    const token = ++this.searchToken
    this.searchResults.replaceChildren()
    let found: YtSearchResults
    try {
      found = await this.busy(`Buscando “${query}”…`, () => this.yt.search(query))
    } catch (error) {
      if (token === this.searchToken) this.setStatus(errorText(error), true)
      return
    }
    // Una búsqueda más nueva ya está en curso (o terminó): esta respuesta se descarta.
    if (token !== this.searchToken) return
    if (found.tracks.length === 0 && found.playlists.length === 0) {
      this.setStatus(`Sin resultados para “${query}”`, true)
      return
    }
    this.setStatus(`“${query}”: ${found.tracks.length} temas, ${found.playlists.length} listas`)
    const children: Node[] = []
    if (found.tracks.length > 0) children.push(el('div', { className: 'yt-head', textContent: 'Temas' }), ...found.tracks.map((t) => this.trackRow(t)))
    if (found.playlists.length > 0) children.push(el('div', { className: 'yt-head', textContent: 'Listas' }), ...found.playlists.map((p) => this.collectionRow(p)))
    this.searchResults.replaceChildren(...children)
  }

  // --- Pestaña Mi cuenta ---

  private async loadAccount(): Promise<void> {
    const token = ++this.accountToken
    this.accountPanel.replaceChildren()
    let loggedIn: boolean
    try {
      loggedIn = (await this.busy('Comprobando la sesión…', () => this.yt.accountStatus())).loggedIn
    } catch (error) {
      if (token === this.accountToken) this.setStatus(errorText(error), true)
      return
    }
    if (token !== this.accountToken) return
    if (!loggedIn) {
      this.setStatus('')
      this.renderLoggedOut()
      return
    }
    let lists: YtCollection[] = []
    try {
      lists = await this.busy('Cargando tus listas…', () => this.yt.userPlaylists())
    } catch (error) {
      if (token === this.accountToken) this.setStatus(errorText(error), true)
    }
    if (token !== this.accountToken) return
    if (this.status.classList.contains('error') === false) this.setStatus('')
    this.renderLoggedIn(lists)
  }

  private renderLoggedOut(): void {
    const cookies = el('textarea', {
      className: 'yt-cookies',
      placeholder: 'Pega aquí las cookies de youtube.com',
      spellcheck: false,
      rows: 5
    })
    cookies.setAttribute('aria-label', 'Cookies de youtube.com')
    const box = el(
      'div',
      { className: 'yt-cookie-box', hidden: true },
      el(
        'div',
        { className: 'sd-hint' },
        'Con YouTube abierto y con tu sesión iniciada en tu navegador: pulsa F12, abre la pestaña Red (Network), recarga la página, elige cualquier petición a youtube.com y copia el valor del encabezado de petición “Cookie”. También sirve el archivo de una extensión que exporte cookies (cookies.txt o JSON). ' +
          'Las cookies son sensibles (equivalen a tu contraseña de Google): se guardan solo en este equipo y no se envían a nadie más.'
      ),
      cookies,
      this.actionButton('Importar cookies', () => void this.importCookies(cookies))
    )
    this.accountPanel.replaceChildren(
      el('div', { className: 'sd-hint' }, 'Inicia sesión para usar tus listas y tus “Me gusta”.'),
      el(
        'div',
        { className: 'yt-line' },
        this.actionButton('Iniciar sesión con Google', () => void this.login()),
        el('button', {
          type: 'button',
          className: 'yt-link',
          textContent: 'Usar la sesión de mi navegador',
          onclick: () => {
            box.hidden = !box.hidden
            if (!box.hidden) cookies.focus()
          }
        })
      ),
      box
    )
  }

  private async login(): Promise<void> {
    try {
      await this.busy('Esperando el inicio de sesión…', () => this.yt.login())
    } catch (error) {
      this.setStatus(errorText(error), true)
      return
    }
    void this.loadAccount()
  }

  private async importCookies(field: HTMLTextAreaElement): Promise<void> {
    const text = field.value.trim()
    if (text === '') return this.setStatus('Pega primero las cookies', true)
    try {
      await this.busy('Importando la sesión…', () => this.yt.importCookies(text))
    } catch (error) {
      field.value = ''
      this.setStatus(errorText(error), true)
      return
    }
    field.value = ''
    void this.loadAccount()
  }

  private renderLoggedIn(lists: YtCollection[]): void {
    const liked = this.row('Me gusta', '', this.actionButton('Agregar lista', () => void this.addLiked(), 'Agregar tus “Me gusta” al final'))
    this.accountPanel.replaceChildren(
      el(
        'div',
        { className: 'yt-line' },
        el('div', { className: 'yt-head', textContent: 'Tus listas' }),
        this.actionButton('Cerrar sesión', () => void this.logout())
      ),
      el('div', { className: 'yt-results' }, liked, ...lists.map((list) => this.collectionRow(list)))
    )
  }

  private async logout(): Promise<void> {
    try {
      await this.busy('Cerrando la sesión…', () => this.yt.logout())
    } catch (error) {
      this.setStatus(errorText(error), true)
      return
    }
    void this.loadAccount()
  }
}
