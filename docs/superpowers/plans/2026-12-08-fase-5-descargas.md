# Fase 5 — Descargas mp3/mp4 de YouTube Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Descargar temas de YouTube como mp3 o mp4 con un botón a la derecha de cada tema `yt://` de la lista, con progreso por tema, carpeta de destino configurable y un botón "Actualizar descargador".

**Architecture:** `yt-dlp.exe` y `ffmpeg.exe` viven en `<userData>/bin` y se bajan solos la primera vez que hacen falta (con verificación SHA-256). Las descargas corren en un proceso hijo (`child_process.spawn`) manejado por un `DownloadManager` del proceso principal (cola, progreso, cancelar), expuesto por IPC. En el renderer, un observador del DOM de la lista de Webamp añade el botón a las filas `yt://` y un diálogo "Descargas" muestra estado, carpeta y "Actualizar descargador".

**Tech Stack:** Electron main (`child_process`, `https`, `tar.exe` de Windows para el zip de ffmpeg), TypeScript estricto, vitest, DOM de Webamp 2.3.1.

**Spec:** `docs/superpowers/specs/2026-12-07-winap-mejorado-design.md` (secciones "Descarga" y "Descargas": v1 por tema, sin "descargar toda la lista"; si falla la bajada inicial de herramientas la app arranca igual y avisa). Referencia de argumentos: `D:\Personales\Desarrollos\Rockola\public\electron.js` líneas 566-764 (solo lectura).

## Global Constraints

- Todo en español (UI, errores, comentarios), tuteo. Windows 10/11 únicamente.
- Sin `git commit`/`push` (regla del usuario). Tras cada cambio: `graphify update .`.
- Argumentos de yt-dlp: audio `-x --audio-format mp3 --audio-quality 0 --embed-metadata`; video `-f "bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best" --merge-output-format mp4`; ambos con `--no-cache-dir --no-playlist --no-warnings --ffmpeg-location <binDir>`.
- La descarga no puede congelar ni afectar la reproducción: proceso aparte, nunca `execFileSync`, nunca en el hilo del renderer.
- Carpeta de destino por defecto: `app.getPath('music')\Winap-Mejorado`.
- yt-dlp solo recibe un `videoId` validado (`/^[A-Za-z0-9_-]{11}$/`) y arma la URL `https://www.youtube.com/watch?v=<id>` en el proceso principal; nunca una URL o texto del renderer. Los argumentos van en array (sin shell).
- Las herramientas se descargan solo por HTTPS desde hosts fijos y se verifican con SHA-256 antes de usarse. Estas son las únicas descargas de ejecutables permitidas.
- No hay descargar-toda-la-lista, ni descargas automáticas.

## Review Focus

- Título/artista con caracteres prohibidos en Windows (`<>:"/\|?*`), emoji o muy largos → el nombre de archivo sigue siendo válido (lo cubre `--windows-filenames` + `%(title).150B`; test del armado de argumentos).
- Dos descargas del mismo tema a la vez, o una ya en curso al pulsar de nuevo → no se duplica (test del manager).
- yt-dlp falla (video privado, sin conexión, 403) → estado `error` con mensaje en español, sin archivo a medias, y la siguiente de la cola sigue (test del manager con proceso falso).
- Cerrar la app con descargas en curso → los procesos hijo se terminan (test de `cancelAll`).
- Herramientas ausentes y sin conexión → la app arranca igual, el botón avisa "Descargador no disponible" y no revienta (test de `ensureTools` con red caída).
- La lista se desplaza/reordena/rerenderiza → el botón de cada fila sigue apuntando al tema correcto (test del mapeo fila→tema).

## File Structure

- Create `src/shared/download.ts` — tipos y lógica pura: `DownloadFormat`, `DownloadJob`, `DownloadEvent`, `isVideoId`, `buildYtDlpArgs`, `parseProgressLine`, `ytDlpErrorMessage`.
- Create `src/main/download/tools.ts` — `ensureTools`, `updateYtDlp`, rutas de `<userData>/bin`, descarga con verificación SHA-256.
- Create `src/main/download/manager.ts` — `DownloadManager` (cola, spawn, progreso, cancelar).
- Modify `src/shared/types.ts` (Settings.downloadDir, Api de descargas), `src/preload/index.ts` + `index.d.ts`, `src/main/index.ts` (IPC).
- Create `src/renderer/downloadButtons.ts` — observador de la lista y botones por fila.
- Create `src/renderer/ui/DownloadDialog.ts` — diálogo "Descargas".
- Modify `src/renderer/main.ts`, `src/renderer/styles.css`.

---

### Task 1: Lógica pura y herramientas (yt-dlp + ffmpeg)

**Files:**
- Create: `src/shared/download.ts`, `src/shared/download.test.ts`
- Create: `src/main/download/tools.ts`, `src/main/download/tools.test.ts`

**Interfaces:**
- Produces (`src/shared/download.ts`):
  - `type DownloadFormat = 'mp3' | 'mp4'`
  - `type DownloadStatus = 'queued' | 'tools' | 'downloading' | 'converting' | 'done' | 'error' | 'cancelled'`
  - `interface DownloadJob { id: string; videoId: string; title: string; format: DownloadFormat; status: DownloadStatus; percent: number; file?: string; error?: string }` (`id` = `${videoId}:${format}`)
  - `isVideoId(value: unknown): value is string`
  - `buildYtDlpArgs(p: { videoId: string; format: DownloadFormat; outDir: string; binDir: string }): string[]` — incluye `--newline`, `--windows-filenames`, `-o <outDir>\%(title).150B.%(ext)s`, `--print after_move:filepath`, `--no-simulate` además de los argumentos de Global Constraints; la URL va al final.
  - `parseProgressLine(line: string): { kind: 'percent'; percent: number } | { kind: 'converting' } | { kind: 'file'; path: string } | null` — reconoce `[download]  42.3% of …` (percent), `[ExtractAudio]`/`[Merger]`/`[VideoConvertor]` (converting) y una línea que sea una ruta absoluta de Windows terminada en `.mp3`/`.mp4` (file).
  - `ytDlpErrorMessage(stderr: string, code: number | null): string` — traduce los casos conocidos (video privado/no disponible, edad, sin conexión/DNS, HTTP 403, `ffmpeg not found`) a un mensaje en español; por defecto devuelve la última línea `ERROR:` o `yt-dlp terminó con código N`.
- Produces (`src/main/download/tools.ts`):
  - `interface Tools { ytDlp: string; ffmpegDir: string }`
  - `toolsDir(userDataPath: string): string` → `<userData>\bin`
  - `ensureTools(deps: ToolsDeps, onStep?: (text: string) => void): Promise<Tools>` — si faltan `yt-dlp.exe`/`ffmpeg.exe`/`ffprobe.exe` los baja; rechaza con mensaje en español si no hay red. `ToolsDeps = { binDir: string; fetchBuffer(url: string): Promise<Buffer>; extractZip(zipPath: string, destDir: string): Promise<void> }` (inyectables para probar sin red; `defaultToolsDeps(binDir)` los implementa con `https` y `tar.exe`).
  - `updateYtDlp(deps: UpdateDeps): Promise<string>` — corre `yt-dlp.exe -U` (timeout 60 s) y devuelve el texto de salida; `UpdateDeps = { ytDlp: string; run(file: string, args: string[], timeoutMs: number): Promise<{ stdout: string; stderr: string }> }`.
- Fuentes: yt-dlp `https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe` con `.../SHA2-256SUMS`; ffmpeg `https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip` con `.../ffmpeg-release-essentials.zip.sha256` (del zip se copian `ffmpeg.exe` y `ffprobe.exe` de la carpeta `bin\` interna).

- [ ] **Step 1: Tests de `download.test.ts`** — `buildYtDlpArgs` mp3 contiene `-x`, `--audio-format mp3`, `--audio-quality 0`, `--embed-metadata`, `--no-playlist`, `--no-cache-dir`, `--windows-filenames`, `--ffmpeg-location <binDir>` y termina en `https://www.youtube.com/watch?v=<id>`; mp4 contiene el `-f` y `--merge-output-format mp4` y no `-x`; `isVideoId` rechaza `''`, 10/12 caracteres, `../x`, espacios y no-strings; `parseProgressLine('[download]  42.3% of 3.50MiB at 1.2MiB/s ETA 00:02')` → percent 42.3, `'[ExtractAudio] Destination: x.mp3'` → converting, `'C:\\Música\\Winap-Mejorado\\Tema.mp3'` → file, `'basura'` → null; `ytDlpErrorMessage('ERROR: [youtube] x: Video unavailable', 1)` y `'Private video'`, `'HTTP Error 403'`, `'Unable to download webpage'` dan mensajes en español distintos; sin coincidencia devuelve la línea `ERROR:`.
- [ ] **Step 2: Tests de `tools.test.ts`** con `ToolsDeps` falsos sobre un directorio temporal: con todo presente no llama a `fetchBuffer`; con yt-dlp ausente lo baja, verifica el hash (hash incorrecto → rechaza con "no coincide" y no deja el archivo) y lo escribe de forma atómica (`.part` → rename); sin red (`fetchBuffer` rechaza) rechaza con "Sin conexión… no se pudo bajar el descargador"; ffmpeg: `extractZip` falso deja `bin\ffmpeg.exe` y `ffprobe.exe` y se copian a `binDir`; `updateYtDlp` devuelve el stdout y propaga un error en español si `run` rechaza.
- [ ] **Step 3: Verificar que fallan** — `npx vitest run src/shared/download.test.ts src/main/download/tools.test.ts` → FAIL (módulos inexistentes).
- [ ] **Step 4: Implementar** `src/shared/download.ts` y `src/main/download/tools.ts` según las firmas de Interfaces. `defaultToolsDeps` usa `https.get` con redirecciones (máx. 5), tope de 200 MB y timeout de 60 s sin datos; `extractZip` con `child_process.execFile('tar.exe', ['-xf', zip, '-C', dest])`.
- [ ] **Step 5: Verificar** — `npx vitest run` todo en verde y `npm run typecheck` sin errores; `graphify update .`.

---

### Task 2: DownloadManager, ajustes e IPC

**Files:**
- Create: `src/main/download/manager.ts`, `src/main/download/manager.test.ts`
- Modify: `src/shared/types.ts`, `src/preload/index.ts`, `src/preload/index.d.ts`, `src/main/index.ts`

**Interfaces:**
- Consumes: `buildYtDlpArgs`, `parseProgressLine`, `ytDlpErrorMessage`, `isVideoId`, `DownloadJob`, `DownloadFormat` de `src/shared/download.ts`; `ensureTools`, `updateYtDlp`, `Tools` de `tools.ts`.
- Produces (`manager.ts`):
  - `interface Spawner { (file: string, args: string[]): ChildLike }` y `ChildLike = { stdout: Readable; stderr: Readable; on(event: 'close' | 'error', cb: (...a: any[]) => void): void; kill(): void }` (inyectable; `defaultSpawn` usa `child_process.spawn` con `windowsHide: true`).
  - `class DownloadManager` con `constructor(deps: { getOutDir(): string; ensureTools(onStep: (t: string) => void): Promise<Tools>; spawn: Spawner; mkdir(dir: string): Promise<void>; removeFile(path: string): Promise<void>; onChange(job: DownloadJob): void })`
  - `start(videoId: string, title: string, format: DownloadFormat): DownloadJob` — valida `isVideoId` y formato (lanza `Error('Tema de YouTube no válido')`); si ya hay un trabajo `id` activo (`queued|tools|downloading|converting`) devuelve ese mismo sin duplicar; **una descarga a la vez** (cola FIFO); al terminar: `done` con `file` (de la línea `file`) o `error` con `ytDlpErrorMessage`; en `error`/`cancelled` borra el `.part`/archivo parcial conocido.
  - `cancel(id: string): void`, `cancelAll(): void` (mata los procesos y vacía la cola), `list(): DownloadJob[]` (últimos 50, más recientes primero), `clearFinished(): void`.
  - `ensureToolsOnDemand`: la primera descarga con herramientas ausentes pasa por estado `tools` con el texto del paso en `job.error` vacío y `onChange` por cada paso.
- Produces (`types.ts`): `Settings.downloadDir?: string`; en `Api`: `dlStart(videoId: string, title: string, format: DownloadFormat): Promise<DownloadJob>`, `dlCancel(id: string): Promise<void>`, `dlList(): Promise<DownloadJob[]>`, `dlClearFinished(): Promise<void>`, `onDlChange(cb: (job: DownloadJob) => void): () => void`, `dlGetDir(): Promise<string>`, `dlPickDir(): Promise<string | null>` (diálogo de carpeta; guarda en ajustes), `dlOpenDir(): Promise<void>` (`shell.openPath`), `dlUpdateTool(): Promise<string>`.
- Canales IPC: `dl:start`, `dl:cancel`, `dl:list`, `dl:clear`, `dl:get-dir`, `dl:pick-dir`, `dl:open-dir`, `dl:update-tool`, evento `dl:change` solo a la ventana principal. Los handlers verifican el remitente igual que los demás (`fromMain(event)`) y validan tipos.

- [ ] **Step 1: Tests de `manager.test.ts`** con `Spawner` falso (emite líneas por `stdout`, cierra con código): descarga mp3 feliz pasa `queued → downloading → converting → done` con `file`; el segundo `start` con el mismo `id` activo devuelve el mismo trabajo y `spawn` se llama una vez; dos temas distintos corren en serie (el segundo no arranca hasta cerrar el primero); código 1 con stderr `Private video` → `error` en español y la cola sigue con el siguiente; `cancel` mata el hijo y deja `cancelled` sin llamar al siguiente como error; `cancelAll` mata el activo y vacía la cola; `start('../x', …)` y formato `'wav'` lanzan; `ensureTools` rechazando ("Sin conexión") deja el trabajo en `error` y no llama a `spawn`; `mkdir` se llama con la carpeta de destino antes de lanzar; `list()` recorta a 50.
- [ ] **Step 2: Verificar que fallan** — `npx vitest run src/main/download/manager.test.ts` → FAIL.
- [ ] **Step 3: Implementar `DownloadManager`** (`manager.ts`) con lectura de `stdout` por líneas (buffer parcial entre chunks) y `stderr` acumulado (máx. 8 KB) para `ytDlpErrorMessage`. Timeout total de 15 min por descarga (mata el hijo → `error` "Tiempo agotado").
- [ ] **Step 4: Ajustes e IPC.** Añadir `downloadDir` a `Settings` (validar string no vacío al guardar); en `src/main/index.ts` crear el `DownloadManager` con `getOutDir: () => settings.get().downloadDir ?? join(app.getPath('music'), 'Winap-Mejorado')`, registrar los canales de Interfaces, reenviar `onChange` a la ventana principal con `webContents.send('dl:change', job)`, y llamar `manager.cancelAll()` en `before-quit`. `dlUpdateTool` usa `ensureTools` y `updateYtDlp`. Exponer todo en el preload (`index.ts` y `index.d.ts`).
- [ ] **Step 5: Verificar** — `npx vitest run` y `npm run typecheck` en verde; `npm run build` ok; `graphify update .`.

---

### Task 3: Botón por tema y diálogo "Descargas" (renderer)

**Files:**
- Create: `src/renderer/downloadButtons.ts`, `src/renderer/downloadButtons.test.ts`
- Create: `src/renderer/ui/DownloadDialog.ts`
- Modify: `src/renderer/main.ts`, `src/renderer/styles.css`

**Interfaces:**
- Consumes: `Api.dl*`, `Api.onDlChange` (Task 2); `videoIdFromYtUrl` de `@shared/youtube`; `DownloadJob`, `DownloadFormat`.
- Produces (`downloadButtons.ts`):
  - `rowIndexFromText(text: string): number | null` — índice 0-based a partir del prefijo `"  12. título"` de la fila (el número de Webamp usa espacios duros `\u00A0`); `null` si no hay prefijo.
  - `buttonLabel(job: DownloadJob | undefined): { text: string; title: string; state: 'idle' | 'busy' | 'done' | 'error' }` — idle `⬇`, busy `NN%` (o `…` en `queued/tools/converting`), done `✓`, error `!` con el mensaje en `title`.
  - `installDownloadButtons(webamp: Webamp, onChoose: (videoId: string, title: string, format: DownloadFormat) => void): () => void` — `MutationObserver` sobre `#webamp`/`.playlist-track-titles` que añade, en cada fila `.track-cell` de la columna de títulos cuyo tema (`webamp.getPlaylistTracks()[rowIndexFromText(...)]`) sea `yt://`, un botón `button.dl-btn` posicionado a la derecha de la fila. El clic (con `stopPropagation` nativo en `mousedown`, `click` y `dblclick` para no seleccionar ni reproducir la fila) abre un mini-menú propio "MP3 / MP4" junto al botón; elegir llama a `onChoose`. Idempotente (no duplica botones), se rearma al rerenderizar la lista, y se actualiza con `onDlChange` (`job.videoId` + formato más reciente). Devuelve la baja.
- Produces (`DownloadDialog.ts`): `class DownloadDialog` (mismo patrón que `SkinDialog`/`YouTubeDialog`: `open()`, `close()`, `Escape` cierra, usa `window.api.setMinContentSize` mientras está abierto) con: carpeta de destino (`dlGetDir`) + botones "Cambiar…" (`dlPickDir`) y "Abrir carpeta" (`dlOpenDir`); lista de trabajos (`dlList` + `onDlChange`) con título, formato, estado/porcentaje, "Cancelar" mientras está activo y "Quitar terminadas" (`dlClearFinished`); botón **"Actualizar descargador"** (`dlUpdateTool`, deshabilitado mientras corre, muestra la salida o el error en español); aviso fijo: "Descargar de YouTube puede ir contra sus términos y los derechos de autor; tú decides qué descargas."
- Botón **DESCARGAS** junto a VIDEO/SKINS en `main.ts` (mismo estilo, `Ctrl+Shift+L`, `aria-pressed` mientras el diálogo está abierto).

- [ ] **Step 1: Tests de `downloadButtons.test.ts`** — `rowIndexFromText('\u00A0\u00A012. Tema')` → 11, `'3. x'` → 2, `'sin número'` → null; `buttonLabel(undefined)` idle; con `{status:'downloading', percent: 42.6}` → `43%` busy; `done` → `✓`; `error` con `error:'Video privado'` → state `error` y `title` con ese mensaje; `queued` → `…`.
- [ ] **Step 2: Verificar que fallan** — `npx vitest run src/renderer/downloadButtons.test.ts` → FAIL.
- [ ] **Step 3: Implementar** `rowIndexFromText` y `buttonLabel` (puros) y `installDownloadButtons` (DOM; el entorno de pruebas es `node`, así que no se prueba el DOM: mantén la parte de DOM delgada). Estilos `.dl-btn`, `.dl-menu`, estados `busy/done/error` y el diálogo en `styles.css`, coherentes con `SkinDialog`/`YouTubeDialog` (misma paleta oscura de los diálogos existentes); el botón es pequeño (≈ 16×14 px), no tapa la duración (queda dentro de la columna de títulos, `right: 2px`).
- [ ] **Step 4: Implementar `DownloadDialog` y cablear en `main.ts`** (crear el diálogo, el botón DESCARGAS con su atajo, y `installDownloadButtons(webamp, (id, title, fmt) => window.api.dlStart(id, title, fmt).catch(notify))`; el `title` sale de `webamp.getPlaylistTracks()` por el índice de fila). Los errores de `dlStart` se muestran con la misma notificación de las demás funciones de YouTube.
- [ ] **Step 5: Verificar** — `npx vitest run`, `npm run typecheck`, `npm run build` en verde; `graphify update .`. Verificación en vivo (si el entorno lo permite, con `npm run dev`): fila `yt://` muestra el botón a la derecha sin tapar la duración, un clic abre el menú MP3/MP4, el botón de una fila local no aparece, y doble clic en la fila sigue reproduciendo.
