import { describe, expect, it, vi } from 'vitest'
import type { DownloadJob } from '@shared/download'
import { createDownloadNotices } from './downloadNotices'

const job = (over: Partial<DownloadJob>): DownloadJob => ({ id: 'a:mp3', videoId: 'a', title: 'Tema', format: 'mp3', status: 'queued', percent: 0, ...over })

describe('createDownloadNotices', () => {
  it('avisa una vez al pasar a error y una vez al pasar a done', () => {
    const notify = vi.fn()
    const feed = createDownloadNotices(notify)
    feed(job({ status: 'downloading' }))
    feed(job({ status: 'error', error: 'El video es privado.' }))
    feed(job({ status: 'error', error: 'El video es privado.' }))
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('El video es privado.')
    feed(job({ status: 'queued' }))
    feed(job({ status: 'done' }))
    feed(job({ status: 'done' }))
    expect(notify).toHaveBeenCalledTimes(2)
    expect(notify).toHaveBeenLastCalledWith('Descarga lista: Tema')
  })

  it('error sin texto usa uno genérico y cancelled no avisa', () => {
    const notify = vi.fn()
    const feed = createDownloadNotices(notify)
    feed(job({ status: 'error' }))
    feed(job({ id: 'b:mp3', status: 'cancelled' }))
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledWith('La descarga falló: Tema')
  })
})
