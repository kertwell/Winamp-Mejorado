import type { DownloadJob } from '@shared/download'

/** Avisos de descargas: uno por transición a `error` o `done` de cada trabajo (no por cada evento de progreso). */
export function createDownloadNotices(notify: (message: string) => void): (job: DownloadJob) => void {
  const last = new Map<string, DownloadJob['status']>()
  return (job) => {
    const before = last.get(job.id)
    last.set(job.id, job.status)
    if (before === job.status) return
    if (job.status === 'error') notify(job.error || `La descarga falló: ${job.title}`)
    else if (job.status === 'done') notify(`Descarga lista: ${job.title}`)
    if (last.size > 200) last.delete(last.keys().next().value as string)
  }
}
