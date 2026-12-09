import { FEATURED_SKINS, type MuseumSkin } from '@shared/skins'

export interface SkinActions {
  /** Aplica y recuerda una skin (`skin://…`). */
  apply(url: string): void
  /** Vuelve a la skin por defecto. */
  reset(): void
  /** Lee un .wsz local, lo guarda en la caché y lo aplica. */
  importFile(file: File): Promise<void>
  /** Busca en el Skin Museum (sin conexión devuelve []). */
  search(query: string): Promise<MuseumSkin[]>
  /** Pide/quita tamaño mínimo de ventana mientras el diálogo está abierto. */
  setMinSize(size: { width: number; height: number } | null): void
}

/** Tamaño mínimo (px CSS) de la ventana mientras el diálogo está abierto. */
export const DIALOG_SIZE = { width: 480, height: 400 }
const SEARCH_DEBOUNCE_MS = 400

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

/**
 * Selector de skins propio (HTML), a pantalla completa dentro de la ventana: Webamp no sirve
 * porque sus menús se recortan con la ventana pequeña. Al abrir pide un tamaño mínimo de
 * ventana al proceso principal y lo quita al cerrar.
 */
export class SkinDialog {
  private loadToken = 0
  private searchTimer: ReturnType<typeof setTimeout> | undefined
  private current: string | undefined
  private readonly root = el('div', { id: 'skin-dialog', hidden: true })
  private readonly input = el('input', { type: 'search', placeholder: 'Buscar en el Skin Museum (pioneer, matrix…)' })
  private readonly status = el('div', { className: 'sd-status' })
  private readonly grid = el('div', { className: 'sd-grid' })
  private readonly file = el('input', { type: 'file', accept: '.wsz,.zip', hidden: true })

  constructor(
    private readonly skins: SkinActions,
    current: string | undefined
  ) {
    this.current = current
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'SKINS'),
        el('button', { textContent: '×', title: 'Cerrar (Esc)', onclick: () => this.close() })
      ),
      this.input,
      el(
        'div',
        { className: 'sd-actions' },
        el('button', { textContent: 'Destacadas', onclick: () => this.showFeatured() }),
        el('button', { textContent: 'Desde archivo…', title: 'Cargar un .wsz de tu PC', onclick: () => this.file.click() }),
        el('button', { textContent: 'Skin por defecto', onclick: () => this.chooseDefault() })
      ),
      this.status,
      this.grid,
      el('div', { className: 'sd-hint' }, 'Clic para aplicar. Se descargan una vez y quedan guardadas. Esc cierra.'),
      this.file
    )
    document.body.append(this.root)

    this.file.addEventListener('change', () => {
      const picked = this.file.files?.[0]
      this.file.value = ''
      if (picked == null) return
      this.status.textContent = `Cargando ${picked.name}…`
      skins.importFile(picked).then(
        () => this.close(),
        () => (this.status.textContent = 'No se pudo cargar ese archivo')
      )
    })
    this.input.addEventListener('input', () => {
      clearTimeout(this.searchTimer)
      this.searchTimer = setTimeout(() => void this.search(), SEARCH_DEBOUNCE_MS)
    })
    this.input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') void this.search()
    })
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
    this.skins.setMinSize(DIALOG_SIZE)
    this.root.hidden = false
    this.input.focus()
    if (!this.grid.childElementCount) this.showFeatured()
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
    this.skins.setMinSize(null)
  }

  /** Marca la skin activa (por si cambió desde fuera del diálogo). */
  setCurrent(url: string | undefined): void {
    this.current = url
    this.grid.querySelectorAll<HTMLElement>('.sd-card').forEach((card) => {
      card.classList.toggle('active', card.dataset['url'] === url)
    })
  }

  private chooseDefault(): void {
    this.setCurrent(undefined)
    this.skins.reset()
  }

  private showFeatured(): void {
    this.loadToken++
    this.input.value = ''
    this.status.textContent = 'Destacadas'
    this.render(FEATURED_SKINS)
  }

  private async search(): Promise<void> {
    clearTimeout(this.searchTimer)
    const query = this.input.value.trim()
    if (query === '') return this.showFeatured()
    const token = ++this.loadToken
    this.status.textContent = `Buscando “${query}”…`
    let found: MuseumSkin[] = []
    try {
      found = await this.skins.search(query)
    } catch {
      // se trata como sin resultados
    }
    if (token !== this.loadToken) return
    this.status.textContent =
      found.length > 0 ? `“${query}”: ${found.length} skins` : `Sin resultados para “${query}” (¿sin conexión?)`
    this.render(found)
  }

  private render(list: MuseumSkin[]): void {
    this.grid.replaceChildren(
      ...list.map((skin) => {
        const card = el(
          'button',
          {
            className: `sd-card${skin.url === this.current ? ' active' : ''}`,
            title: skin.name,
            onclick: () => {
              this.setCurrent(skin.url)
              this.skins.apply(skin.url)
            }
          },
          el('img', { src: skin.screenshotUrl, alt: '', loading: 'lazy' }),
          el('span', { textContent: skin.name })
        )
        card.dataset['url'] = skin.url
        return card
      })
    )
  }
}
