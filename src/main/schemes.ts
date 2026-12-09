import type { CustomScheme } from 'electron'
import { MEDIA_SCHEME } from '@shared/audio'
import { SKIN_SCHEME } from '@shared/skins'

/**
 * Todos los esquemas privilegiados de la app, para UNA sola llamada a
 * `protocol.registerSchemesAsPrivileged` (en `index.ts`, antes de `app.ready`).
 *
 * IMPORTANTE: Electron solo respeta la ÚLTIMA llamada a `registerSchemesAsPrivileged` (las listas
 * secure/fetch/CORS se pasan al renderer por línea de comandos y cada llamada pisa la anterior).
 * Con dos llamadas separadas `skin://` perdía sus privilegios y `fetch('skin://…')` fallaba, así
 * que ninguna skin cargaba. Cualquier esquema nuevo se añade AQUÍ, nunca con otra llamada.
 * `schemes.test.ts` comprueba que solo existe una llamada en `src/main`.
 */
export const PRIVILEGED_SCHEMES: CustomScheme[] = [
  // skin://<md5>/skin.wsz → Webamp la descarga con fetch (necesita fetch + CORS).
  { scheme: SKIN_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  // media://local/<ruta> → <audio> con Range/streaming.
  {
    scheme: MEDIA_SCHEME,
    privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true }
  }
]
