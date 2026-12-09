# Fase 3 — YouTube (links, búsqueda, cuenta y listas) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reproducir temas y playlists de YouTube / YouTube Music dentro del reproductor, agregándolos al final de la lista (junto a la música local), con links pegados, búsqueda y las listas de la cuenta del usuario.

**Architecture:** Los temas de YouTube son entradas de la lista de Webamp con URL `yt://<videoId>`. Una ventana oculta de `music.youtube.com` (sesión persistente `persist:ytmusic`) hace la reproducción real; el proceso principal la maneja por su `#movie_player` y empuja el estado al renderer. En el renderer, `webamp.media` (la instancia del motor de audio de Webamp) se envuelve: URLs `yt://` van a la ventana oculta, todo lo demás sigue por el audio nativo de Webamp (EQ y visualizador intactos). El catálogo (búsqueda, resolver links, listas del usuario) usa `youtubei.js` (InnerTube) en un solo módulo aislado.

**Tech Stack:** Electron 44, TypeScript, Webamp 2.3.1, `youtubei.js` ^18 (a instalar), vitest.

**Spec:** `docs/superpowers/specs/2026-12-07-winap-mejorado-design.md` (secciones Objetivos, Restricciones/riesgos de YouTube, Decisiones: motor, cuenta, anuncios). Referencia de código a copiar/adaptar (solo lectura): `D:\Personales\Desarrollos\WinampSuperPowers\winamp-tidal\src\main\providers\ytmusic\{player,catalog,link,link.test}.ts`, `src\renderer\webamp\RemoteMedia.ts`, `src\renderer\ui\{SearchDialog,SetupDialog}.ts`.

## Global Constraints

- Las listas de YouTube se **agregan al final**, nunca reemplazan la lista (spec: "Las listas se agregan al final").
- Un link con video y lista (`watch?v=…&list=…`) pregunta: "solo este tema" o "toda la playlist". Una lista `RD…` (mix automático) se trata como colección, `RDCLAK…` como playlist.
- Anuncios de YouTube: se aceptan; con la sesión del usuario (Premium) no hay anuncios. Se conserva la vía "usar la sesión de mi navegador" (pegar cookies) además del login de Google en ventana propia (Google solo deja entrar con user-agent de Firefox durante el login).
- Todo lo frágil de YouTube (InnerTube, `#movie_player`, selectores) vive en `src/main/youtube/`; el resto de la app solo ve tipos propios.
- Reutilizar sin duplicar: el aviso breve (notice), el diálogo propio con `window:min-size` (patrón de `SkinDialog`), el menú `+ADD` (`AddMenu`), `addLocal` y el guardado de lista de Fase 2. Los menús de Webamp se recortan en la ventana: toda UI nueva es HTML propio.
- Seguridad: ventana de YouTube con `sandbox: true`, `contextIsolation: true`, `setWindowOpenHandler` deny, solo navegación a hosts de Google/YouTube; IPC con comprobación de remitente y validación de entrada; los datos de red (títulos, miniaturas) nunca se insertan con `innerHTML`.
- No cambiar nada de Fase 1-2 salvo lo que cada tarea nombra. Interfaces existentes: `Api` en `src/shared/types.ts`; `{paths, truncated}` de `pickFiles/pickFolder/expandPaths`; `Settings {skinUrl?, zoom?, playlist?}`.
- Sin `git commit`; actualizar el grafo tras cada tarea (regla del proyecto).

## Review Focus

- Pegar un link inválido, de otro sitio, de video privado/eliminado/con restricción de edad/no disponible en la región: mensaje claro, sin colgar ni agregar entradas rotas.
- Un tema de YouTube que no carga o termina en error en medio de la lista: Webamp pasa al siguiente (o se detiene) sin bucle infinito ni quedarse en PLAYING a 0:00.
- Sin internet o con YouTube caído: la app arranca y la música local funciona; los temas `yt://` guardados se muestran con su título y fallan con aviso al reproducirlos.
- Cambiar entre un tema local y uno de YouTube (y al revés): nunca suenan los dos a la vez; pausa/stop/seek/volumen actúan sobre el activo.
- Cerrar sesión o sesión caducada: las listas del usuario piden iniciar sesión; reproducir sigue funcionando de forma anónima.

---

### Task 1: Links de YouTube y modelo de entradas `yt://`

**Files:**
- Create: `src/shared/youtube.ts`, `src/shared/youtube.test.ts`
- Modify: `src/shared/types.ts`

**Interfaces:**
- Produces en `src/shared/youtube.ts`: `parseYouTubeLink(input: string): ParsedLink | null` y `isYouTubeUrl(input: string): boolean` (portados de `link.ts`), `interface ParsedLink { videoId?: string; listId?: string }`; `ytUrl(videoId: string): string` → `yt://<videoId>`; `videoIdFromYtUrl(url: string): string | null` (null si no es `yt://` + 11 caracteres `[\w-]`); `isMixList(listId: string): boolean` (`RD…` que no es `RDCLAK…`).
- Produces en `src/shared/types.ts`: `interface YtTrack { id: string; title: string; artist: string; durationMs: number; album?: string; artworkUrl?: string }`, `interface YtCollection { id: string; name: string; subtitle?: string; artworkUrl?: string; kind: 'playlist' | 'album' | 'mix' }`, `interface YtSearchResults { tracks: YtTrack[]; playlists: YtCollection[] }`, `type YtLinkTarget = { track?: YtTrack; collection?: YtCollection }`.

- [ ] **Step 1: Write the failing tests** en `youtube.test.ts`: `youtu.be/abc…` y `music.youtube.com/watch?v=` y `/shorts/<id>` dan `videoId`; `watch?v=X&list=PL…` da ambos; `https://example.com/watch?v=…` → `null`; `youtube.com` sin video ni lista → `null` pero `isYouTubeUrl` verdadero; texto con espacios → `null`; ida y vuelta `videoIdFromYtUrl(ytUrl(id)) === id`; `videoIdFromYtUrl('media://local/x')` → `null`; `isMixList('RDabc')` verdadero, `isMixList('RDCLAKxyz')` falso, `isMixList('PLabc')` falso.
- [ ] **Step 2: Run** `npx vitest run src/shared/youtube.test.ts` — falla.
- [ ] **Step 3: Implement** `youtube.ts` portando `link.ts` y agregando `ytUrl`, `videoIdFromYtUrl`, `isMixList`; agregar los tipos a `types.ts`.
- [ ] **Step 4: Run** `npm test && npm run typecheck` — pasan.

### Task 2: Reproductor oculto de YouTube Music (proceso principal)

**Files:**
- Create: `src/main/youtube/player.ts`, `src/main/youtube/player.test.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`

**Interfaces:**
- Consumes: `videoIdFromYtUrl`, `YtTrack` (Task 1).
- Produces en `Api`: `ytLoad(videoId: string, autoPlay: boolean): Promise<void>`, `ytPlay(): Promise<void>`, `ytPause(): Promise<void>`, `ytStop(): Promise<void>`, `ytSeek(positionMs: number): Promise<void>`, `ytSetVolume(volume: number): Promise<void>` (0..1), `onYtState(cb: (s: YtPlayerState) => void): () => void`; `interface YtPlayerState { videoId: string; state: 'unstarted' | 'ended' | 'playing' | 'paused' | 'buffering' | 'cued' | 'error'; positionMs: number; durationMs: number; ad: boolean; error?: string }`. `class YtPlayerWindow` con `ensure()`, `load/play/pause/seek/setVolume`, `status()`, `cookie()`, `login()`, `importCookies(text)`, `logout()`, `dispose()`, y la función pura `parseCookies(text)`.

- [ ] **Step 1 (test):** `player.test.ts` prueba solo las partes puras: `parseCookies` con encabezado `cookie:`, `cookies.txt` Netscape (con `#HttpOnly_`) y export JSON; ignora cookies de otros dominios; texto basura → `[]`; `mapState(n: number)` convierte los estados de YouTube (-1,0,1,2,3,5) al `state` del tipo.
- [ ] **Step 2: Implement** `YtPlayerWindow` portando `player.ts` de `winamp-tidal` (ventana oculta, `persist:ytmusic`, `backgroundThrottling: false`, `autoplayPolicy: 'no-user-gesture-required'`, `sandbox: true`, `setWindowOpenHandler` deny, user-agent Firefox solo durante `login()`, cierre de la ventana de login = ocultar). Agregar: `setVolume` (`setVolume(0..100)` del `#movie_player`), `stop` (`stopVideo`), estado de `error` cuando el player reporta que el video no está disponible (documenta cómo lo detectas), y un sondeo del estado cada ~500 ms **solo mientras hay una ventana de escucha** que empuja `yt:state` al renderer (no sondear si nadie escucha). Navegación restringida a hosts `*.youtube.com`, `*.google.com`, `accounts.youtube.com`.
- [ ] **Step 3: Wire** los canales IPC (`yt:load`, `yt:play`, `yt:pause`, `yt:stop`, `yt:seek`, `yt:set-volume`; evento `yt:state`) con comprobación de remitente y validación (`videoId` con `videoIdFromYtUrl`-compatible regex, números finitos); `dispose()` al cerrar la app.
- [ ] **Step 4: Verificar de verdad** con un script de Electron desechable FUERA del repo: cargar un video público corto por `ytLoad`, comprobar que llega `playing` con `durationMs > 0` y que `ytSeek`, `ytPause`, `ytSetVolume` cambian el estado. Si no hay internet, decirlo. `npm test`, `npm run typecheck`, `npm run build`.

### Task 3: `webamp.media` enruta `yt://` a YouTube

**Files:**
- Create: `src/renderer/youtubeMedia.ts`, `src/renderer/youtubeMedia.test.ts`
- Modify: `src/renderer/main.ts`

**Interfaces:**
- Consumes: `Api.yt*`, `onYtState` (Task 2), `videoIdFromYtUrl` (Task 1), el aviso breve de Fase 2.
- Produces: `installYouTubeMedia(webamp: Webamp, notify: (text: string) => void): () => void` — envuelve la instancia `webamp.media` (campo público; comprobar en `node_modules/webamp/built/types/js/media.d.ts` y `webampLazy.d.ts`): `loadFromUrl(url, autoPlay)` con `yt://` detiene el audio nativo y carga en la ventana oculta; cualquier otra URL detiene YouTube (`ytStop`) y delega al método original. `play/pause/stop/seekToPercentComplete/timeElapsed/duration/setVolume` actúan sobre el origen activo. Mientras YouTube es el origen activo emite los eventos que Webamp espera (`timeupdate`, `playing`, `fileLoaded`, `stopWaiting`, `waiting`, `ended`) a partir de `onYtState`. Función pura exportada `nextAction(prev: YtPlayerState | null, cur: YtPlayerState): 'none' | 'ended' | 'error'` (por ejemplo `ended` solo en la transición a `ended`, no en cada muestreo).

- [ ] **Step 1 (test):** `nextAction`: `playing→ended` da `'ended'`; `ended→ended` da `'none'`; cualquier estado → `error` da `'error'` una sola vez; `buffering`/`paused` dan `'none'`.
- [ ] **Step 2: Spike (documentar en el reporte):** cómo emite eventos la `Media` por defecto de Webamp (método interno para disparar `timeupdate` etc.; si no hay forma limpia de disparar eventos sobre la instancia, usar la alternativa de pasar `__customMediaClass` que envuelve una `Media` creada internamente) y por qué se eligió. El EQ y el analizador del visualizador de Webamp deben seguir funcionando para audio local; para YouTube el visualizador no recibe audio (se acepta: la Fase 4 pone el video ahí) y se debe documentar.
- [ ] **Step 3: Implement** `installYouTubeMedia`. Errores (`state: 'error'`): `notify('No se pudo reproducir "<título>": <motivo>')`, `STOP` en Webamp sin bucle (no saltar a la siguiente automáticamente si la siguiente también falla más de 3 veces seguidas). `ended` natural: dejar que Webamp avance (dispara su evento `ended`). Volumen de Webamp (0–100) se pasa a `ytSetVolume(0..1)`.
- [ ] **Step 4: Verificar** como en la Tarea 2 con un script desechable: agregar vía `webamp.appendTracks` dos entradas, una `yt://<id público>` y una local `media://`; reproducir ambas alternadas y confirmar que nunca suenan a la vez (`ytStop` y `audio.pause` se llaman) y que el reloj avanza. Honesto sobre lo no verificado. `npm test`, `npm run typecheck`, `npm run build`.

### Task 4: Catálogo (youtubei.js): resolver links, buscar, listas de la cuenta

**Files:**
- Create: `src/main/youtube/catalog.ts`, `src/main/youtube/catalog.test.ts`
- Modify: `package.json` (dependencia `youtubei.js` ^18), `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `electron.vite.config.ts` (si `youtubei.js` debe quedar externa o empaquetada: comprobar con `npm run build`)

**Interfaces:**
- Consumes: `parseYouTubeLink`, `isMixList`, tipos `Yt*` (Task 1); `YtPlayerWindow.cookie()` (Task 2).
- Produces en `Api`: `ytResolveLink(url: string): Promise<YtLinkTarget>`, `ytSearch(query: string): Promise<YtSearchResults>`, `ytUserPlaylists(): Promise<YtCollection[]>`, `ytCollectionTracks(id: string): Promise<YtTrack[]>`, `ytLikedTracks(): Promise<YtTrack[]>`, `ytAccountStatus(): Promise<{ loggedIn: boolean }>`, `ytLogin(): Promise<void>`, `ytImportCookies(text: string): Promise<void>`, `ytLogout(): Promise<void>`. Errores como mensajes en español legibles (rechazo de la promesa con `Error.message` apto para mostrar).

- [ ] **Step 1 (test):** funciones puras de mapeo de `catalog.ts` (`toTrack`, `toCollection`, `seconds`) con objetos de ejemplo al estilo de lo que devuelve InnerTube: id de 11 caracteres válido, duración `"3:45"` → 225000 ms, artistas unidos, elementos sin id se descartan.
- [ ] **Step 2: Implement** portando `catalog.ts` de `winamp-tidal` (cliente `Innertube.create({ lang: 'es', retrieve_player: false, cookie })` recreado cuando cambia la cookie, páginas de playlist con tope `MAX_PLAYLIST_PAGES = 10`, `search` de canciones y playlists, `resolveLink`, `userPlaylists`, `collectionTracks`, `likedTracks`). Validar todas las entradas IPC (longitud máxima de `query` y `url`, `id` con regex). Timeout de red por llamada (~15 s) para no colgar la UI.
- [ ] **Step 3: Wire** IPC con sender check; `ytLogin` abre la ventana de login de Task 2 y devuelve al completarse o rechaza con "Inicio de sesión cancelado".
- [ ] **Step 4: Verificar** con script desechable: búsqueda anónima devuelve pistas; `ytResolveLink` de un video público conocido devuelve su título; sin red, el error es el mensaje legible. `npm test`, `npm run typecheck`, `npm run build` (y que el bundle de main arranca con `youtubei.js`).

### Task 5: Diálogo de YouTube (link, búsqueda, mis listas) y `+ADD`

**Files:**
- Create: `src/renderer/ui/YouTubeDialog.ts`, `src/renderer/youtubeAdd.ts`, `src/renderer/youtubeAdd.test.ts`
- Modify: `src/renderer/ui/AddMenu.ts`, `src/renderer/main.ts`, `src/renderer/styles.css`

**Interfaces:**
- Consumes: todos los `Api.yt*` (Tareas 2 y 4), `ytUrl` (Task 1), `webamp.appendTracks`, el patrón `window:min-size` de `SkinDialog`, el aviso breve.
- Produces: `addYouTube(webamp: Webamp, tracks: YtTrack[]): void` en `youtubeAdd.ts` — agrega al final sin reproducir ni reemplazar, con `url: ytUrl(id)` y `metaData: { title, artist, album? }` y `duration` en segundos si Webamp lo admite (comprobar el tipo `Track` de Webamp); además `trackLabel(t: YtTrack): string` ("Artista - Título") probado.
- `AddMenu` gana la entrada "YouTube…" (junto a "Archivos…" y "Carpeta…") que abre `YouTubeDialog`.

- [ ] **Step 1 (test):** `trackLabel` con y sin artista; `addYouTube` con una lista vacía no hace nada y con dos pistas llama a `appendTracks` una vez, en orden (con un `webamp` falso).
- [ ] **Step 2: Implement** `YouTubeDialog` como diálogo HTML propio de ventana completa (mismo patrón que `SkinDialog`: min-size al abrir, restaurar al cerrar, Esc, foco) con tres pestañas: **Link** (campo de pegado; al resolver, si trae video y lista pregunta "Solo este tema / Toda la playlist (N temas)"; si es solo lista, la agrega completa; si es solo video, lo agrega), **Buscar** (temas con botón "Agregar", playlists con "Agregar lista"; peticiones nuevas cancelan resultados viejos), **Mis listas** (si no hay sesión: botón "Iniciar sesión con Google" y enlace "Usar la sesión de mi navegador" que pide pegar las cookies; si hay sesión: "Me gusta" y las playlists del usuario con "Agregar lista"; botón "Cerrar sesión"). Textos de la red solo con `textContent`. Estados de carga y de error visibles; botones deshabilitados mientras corre una petición.
- [ ] **Step 3: Implement** `addYouTube` y la entrada en `AddMenu`. Al agregar una lista, avisar "Se agregaron N temas" (aviso breve) y no cerrar el diálogo si el usuario quiere agregar más (decisión del implementador, documentarla).
- [ ] **Step 4: Verificar** con script desechable en Electron real: abrir el diálogo, resolver un link público, agregarlo y que aparezca en la lista de Webamp con título; reproducirlo. Lista manual para el usuario: pegar un link de video, uno de playlist y uno con ambos; buscar; iniciar sesión y ver sus listas. `npm test`, `npm run typecheck`, `npm run build`.

### Task 6: La lista recuerda también los temas de YouTube

**Files:**
- Modify: `src/shared/playlist.ts`, `src/shared/playlist.test.ts`, `src/main/index.ts` (guardado/lectura de ajustes), `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/main.ts`

**Interfaces:**
- Consumes: `ytUrl`, `videoIdFromYtUrl`, `YtTrack` (Task 1); `playlistPaths` y el guardador de Fase 2; `Settings`.
- Produces: `Settings.playlist` sigue siendo `string[]` por compatibilidad: rutas absolutas para local y `yt://<id>` para YouTube; nuevo `Settings.ytTracks?: Record<string, { title: string; artist: string; durationMs: number }>` con los metadatos de los temas guardados. Nueva función pura `splitPlaylistEntries(entries: string[]): { local: string[]; youtube: string[] }` (conserva orden dentro de cada grupo) y `playlistEntries(urls: string[]): string[]` (convierte `media://` a ruta y deja `yt://` como está, descarta el resto, conserva orden y duplicados).

- [ ] **Step 1 (test):** `playlistEntries` mezcla local y YouTube conservando el orden relativo y duplicados, ignora `blob:`/`http:`; `splitPlaylistEntries` separa sin perder nada; una lista antigua de solo rutas sigue funcionando.
- [ ] **Step 2: Implement.** Al guardar, junto con la lista se guardan los metadatos de los `yt://` presentes (tomados de las entradas de Webamp: título/artista/duración) y se podan los de temas que ya no están. Al arrancar se restauran en el **mismo orden original** (local y YouTube intercalados: restaurar la lista completa en una sola pasada con `appendTracks`, sin separar por grupos) y se mantiene la guarda de "no guardar vacío antes de restaurar". Archivos locales faltantes siguen avisando.
- [ ] **Step 3: Verificar** con script desechable: agregar un tema local y uno `yt://`, esperar el guardado, relanzar y confirmar el mismo orden y títulos. `npm test`, `npm run typecheck`, `npm run build`.

---

## Self-Review (hecha al escribir)

- Cobertura del spec para la Fase 3: links y elección video/lista (T1, T5), búsqueda (T4, T5), cuenta con login y alternativa de cookies (T2, T4, T5), listas del usuario (T4, T5), agregar al final sin reemplazar (T5), persistencia (T6), reproducción real y convivencia con lo local (T2, T3). Video en el visualizador y descargas quedan para las Fases 4 y 5 por el orden aprobado.
- Consistencia de tipos: `YtTrack/YtCollection/YtSearchResults/YtLinkTarget` (T1) se usan sin cambios en T4-T6; `YtPlayerState` (T2) lo consume T3; `ytUrl/videoIdFromYtUrl` (T1) en T2, T3, T5, T6.
- Riesgo principal aislado en T2/T3: el comportamiento de `webamp.media` para emitir eventos. T3 Step 2 es un spike con alternativa explícita.
