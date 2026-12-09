import type { YtCollection } from '@shared/types'
import { isVideoId } from '@shared/download'
import { isEditablePlaylistId } from '@shared/youtube'
import { DIALOG_SIZE } from './SkinDialog'

export interface YtPlaylistActions {
  userPlaylists(): Promise<YtCollection[]>
  accountStatus(): Promise<{ loggedIn: boolean }>
  addToPlaylist(playlistId: string, videoId: string): Promise<void>
  /** Aviso breve de la app. */
  notify(message: string): void
  setMinSize(size: { width: number; height: number } | null): void
}

/** Solo las listas que pueden ser tuyas y editables (sin "Me gusta", mixes ni álbumes), sin repetir. */
export function editableLists(lists: readonly YtCollection[]): YtCollection[] {
  const seen = new Set<string>()
  return lists.filter((l) => {
    if (l.kind !== 'playlist' || !isEditablePlaylistId(l.id) || seen.has(l.id)) return false
    seen.add(l.id)
    return true
  })
}

type Child = Node | string
function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props)
  node.append(...children)
  return node
}
const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export const NOT_LOGGED_HINT = 'Inicia sesión en YouTube: abre +ADD → YouTube… → pestaña “Mi cuenta”.'

/**
 * Selector "A lista de YouTube…": elige una de tus playlists editables y agrega el tema (`videoId`)
 * al final. Diálogo a pantalla completa como los demás (pide tamaño mínimo al abrir, lo quita al
 * cerrar, Esc cierra, foco al abrir y se devuelve al cerrar). Todo texto de la red va con textContent.
 * El resultado se muestra en la línea de estado y como aviso de la app; el diálogo se cierra al agregar.
 */
export class YtPlaylistDialog {
  private videoId = ''
  private returnFocus: HTMLElement | null = null
  /** Sube al abrir y al cerrar: una respuesta vieja nunca pisa a una más nueva ni a un diálogo cerrado. */
  private token = 0
  private pending = 0
  private readonly onDocKey = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      this.close()
    }
  }
  private readonly root = el('div', { id: 'ytp-dialog', hidden: true, tabIndex: -1 })
  private readonly title = el('div', { className: 'ytp-title' })
  private readonly status = el('div', { className: 'ytp-status', role: 'status' })
  private readonly list = el('div', { className: 'ytp-list' })

  constructor(private readonly yt: YtPlaylistActions, private readonly onVisibility: (open: boolean) => void = () => undefined) {
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'A LISTA DE YOUTUBE'),
        el('button', { type: 'button', textContent: '×', title: 'Cerrar (Esc)', ariaLabel: 'Cerrar', onclick: () => this.close() })
      ),
      this.title,
      this.status,
      this.list,
      el('div', { className: 'sd-hint' }, 'El tema se agrega al final de la lista elegida, en tu cuenta de YouTube. Esc cierra.')
    )
    document.body.append(this.root)
    this.root.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') this.close()
      else if (!(event.ctrlKey && event.key.toLowerCase() === 'k')) event.stopPropagation()
    })
  }

  get isOpen(): boolean {
    return !this.root.hidden
  }

  open(videoId: string, title: string): void {
    if (this.isOpen || !isVideoId(videoId)) return
    this.videoId = videoId
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    this.yt.setMinSize(DIALOG_SIZE)
    this.root.hidden = false
    this.onVisibility(true)
    document.addEventListener('keydown', this.onDocKey, true)
    this.title.textContent = `Tema: ${title}`
    this.list.replaceChildren()
    this.pending = 0
    this.refreshBusy()
    this.root.focus()
    void this.load(++this.token)
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
    document.removeEventListener('keydown', this.onDocKey, true)
    this.token++
    this.yt.setMinSize(null)
    this.onVisibility(false)
    if (this.returnFocus?.isConnected) this.returnFocus.focus()
    this.returnFocus = null
  }

  private setStatus(message: string, isError = false): void {
    this.status.textContent = message
    this.status.classList.toggle('error', isError)
    this.status.setAttribute('role', isError ? 'alert' : 'status')
  }

  private refreshBusy(): void {
    this.list.querySelectorAll<HTMLButtonElement>('button').forEach((b) => (b.disabled = this.pending > 0))
  }

  private async load(token: number): Promise<void> {
    this.setStatus('Comprobando la sesión…')
    try {
      if (!(await this.yt.accountStatus()).loggedIn) {
        if (token === this.token) this.setStatus(NOT_LOGGED_HINT, true)
        return
      }
      if (token !== this.token) return
      this.setStatus('Cargando tus listas…')
      const lists = editableLists(await this.yt.userPlaylists())
      if (token !== this.token) return
      if (lists.length === 0) {
        this.setStatus('No encontré playlists tuyas en YouTube. Crea una en youtube.com y vuelve a intentarlo.', true)
        return
      }
      this.setStatus('Elige la lista:')
      this.list.replaceChildren(...lists.map((l) => this.listRow(l)))
      this.list.querySelector('button')?.focus()
    } catch (error) {
      if (token === this.token) this.setStatus(errorText(error), true)
    }
  }

  private listRow(list: YtCollection): HTMLElement {
    const button = el('button', { type: 'button', className: 'ytp-item', textContent: list.name, title: list.name })
    button.addEventListener('click', () => void this.add(list))
    return el('div', { className: 'ytp-row' }, button)
  }

  private async add(list: YtCollection): Promise<void> {
    if (this.pending > 0) return
    const token = this.token
    this.pending++
    this.refreshBusy()
    this.setStatus(`Agregando a “${list.name}”…`)
    try {
      await this.yt.addToPlaylist(list.id, this.videoId)
      // Aunque se haya cerrado mientras tanto, el tema sí se agregó: se avisa igual.
      this.yt.notify(`Agregado a “${list.name}” en YouTube`)
      if (token === this.token) this.close()
    } catch (error) {
      if (token === this.token) this.setStatus(errorText(error), true)
    } finally {
      if (token === this.token && this.isOpen) {
        this.pending--
        this.refreshBusy()
      }
    }
  }
}
