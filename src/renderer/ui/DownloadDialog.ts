import type { DownloadJob } from '@shared/download'
import { DIALOG_SIZE } from './SkinDialog'

type DownloadApi = Pick<
  Window['api'],
  'dlList' | 'onDlChange' | 'dlCancel' | 'dlClearFinished' | 'dlGetDir' | 'dlPickDir' | 'dlOpenDir' | 'dlUpdateTool' | 'setMinContentSize'
>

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

const ACTIVE = new Set<DownloadJob['status']>(['queued', 'tools', 'downloading', 'converting'])

function statusText(job: DownloadJob): string {
  switch (job.status) {
    case 'queued':
      return 'En cola'
    case 'tools':
      return 'Preparando herramientas…'
    case 'downloading':
      return job.percent >= 100 ? 'Procesando…' : `Descargando ${Math.round(job.percent)}%`
    case 'converting':
      return 'Convirtiendo…'
    case 'done':
      return 'Terminada'
    case 'cancelled':
      return 'Cancelada'
    default:
      return job.error ?? 'Falló'
  }
}

/** Diálogo "Descargas": carpeta de destino, trabajos y actualización del descargador (mismo patrón que SkinDialog). */
export class DownloadDialog {
  private jobs = new Map<string, DownloadJob>()
  private offChange: (() => void) | undefined
  private returnFocus: HTMLElement | null = null
  private readonly root = el('div', { id: 'dl-dialog', hidden: true })
  private readonly dir = el('div', { className: 'dl-dir' })
  private readonly list = el('div', { className: 'dl-list' })
  private readonly status = el('div', { className: 'dl-status' })
  private readonly updateButton = el('button', { textContent: 'Actualizar descargador', title: 'Actualiza yt-dlp a la última versión' })

  constructor(
    private readonly api: DownloadApi = window.api,
    private readonly onVisibility: (open: boolean) => void = () => undefined,
    private readonly onCleared: () => void = () => undefined
  ) {
    this.updateButton.addEventListener('click', () => void this.updateTool())
    this.root.append(
      el(
        'div',
        { className: 'sd-bar' },
        el('strong', {}, 'DESCARGAS'),
        el('button', { textContent: '×', title: 'Cerrar (Esc)', onclick: () => this.close() })
      ),
      el(
        'div',
        { className: 'dl-line' },
        this.dir,
        el('button', { textContent: 'Cambiar…', title: 'Elegir otra carpeta de destino', onclick: () => void this.pickDir() }),
        el('button', { textContent: 'Abrir carpeta', onclick: () => void this.api.dlOpenDir().catch((e: unknown) => this.say(e, true)) })
      ),
      el(
        'div',
        { className: 'dl-line' },
        this.updateButton,
        el('button', { textContent: 'Quitar terminadas', onclick: () => void this.clearFinished() })
      ),
      this.status,
      this.list,
      el('div', { className: 'sd-hint' }, 'Descargar de YouTube puede ir contra sus términos y los derechos de autor; tú decides qué descargas.')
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
    this.status.textContent = ''
    this.status.classList.remove('error')
    // Se parte de cero: lo de una apertura anterior puede estar viejo. Los eventos que lleguen antes
    // que la lista se conservan (más nuevos).
    this.jobs.clear()
    this.render()
    this.offChange = this.api.onDlChange((job) => {
      if (job.status === 'queued') this.jobs.delete(job.id) // un trabajo reiniciado pasa a ser el más reciente
      this.jobs.set(job.id, job)
      this.render()
    })
    this.api.dlGetDir().then(
      (dir) => (this.dir.textContent = dir),
      (e: unknown) => this.say(e, true)
    )
    this.api.dlList().then(
      (jobs) => {
        // `jobs` viene del más nuevo al más viejo; el mapa guarda del más viejo al más nuevo.
        const merged = new Map<string, DownloadJob>()
        for (const job of [...jobs].reverse()) merged.set(job.id, this.jobs.get(job.id) ?? job)
        for (const [id, job] of this.jobs) if (!merged.has(id)) merged.set(id, job)
        this.jobs = merged
        this.render()
      },
      (e: unknown) => this.say(e, true)
    )
    this.root.querySelector<HTMLButtonElement>('button')?.focus()
  }

  close(): void {
    if (!this.isOpen) return
    this.root.hidden = true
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

  private async pickDir(): Promise<void> {
    try {
      const dir = await this.api.dlPickDir()
      if (dir) this.dir.textContent = dir
    } catch (e) {
      this.say(e, true)
    }
  }

  private async clearFinished(): Promise<void> {
    try {
      await this.api.dlClearFinished()
      for (const [id, job] of this.jobs) if (!ACTIVE.has(job.status)) this.jobs.delete(id)
      this.render()
      this.onCleared()
    } catch (e) {
      this.say(e, true)
    }
  }

  private async updateTool(): Promise<void> {
    this.updateButton.disabled = true
    this.status.classList.remove('error')
    this.status.textContent = 'Actualizando el descargador…'
    try {
      const out = await this.api.dlUpdateTool()
      this.say(out.trim() === '' ? 'Descargador actualizado' : out.trim(), false)
    } catch (e) {
      this.say(e, true)
    } finally {
      this.updateButton.disabled = false
    }
  }

  private render(): void {
    const rows = [...this.jobs.values()].reverse().map((job) => {
      const row = el('div', { className: `dl-row ${job.status}` })
      row.append(
        el('span', { className: 'dl-title', textContent: job.title, title: job.title }),
        el('span', { className: 'dl-fmt', textContent: job.format.toUpperCase() }),
        el('span', { className: 'dl-state', textContent: statusText(job), title: job.error ?? job.file ?? '' })
      )
      if (ACTIVE.has(job.status)) {
        row.append(el('button', { textContent: 'Cancelar', onclick: () => void this.api.dlCancel(job.id).catch((e: unknown) => this.say(e, true)) }))
      }
      return row
    })
    this.list.replaceChildren(...(rows.length > 0 ? rows : [el('div', { className: 'sd-hint' }, 'Aún no hay descargas. Usa el botón ↓ de un tema de YouTube en la lista.')]))
  }
}
