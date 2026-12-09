# Winap-Mejorado Fases 1-2 (ventana real, skins, lista local) — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un reproductor estilo Winamp (Webamp) en una ventana real de Electron que se arrastra entre monitores de distinta escala, con skins `.wsz` y una lista de reproducción local persistente.

**Architecture:** Electron (main + preload + renderer) con Webamp dibujando principal, ecualizador y lista dentro de una ventana normal sin transparencia, que se ajusta al tamaño del conjunto de ventanas de Webamp. El arrastre lo hace el sistema operativo (`-webkit-app-region: drag` en las barras de título de Webamp), no JavaScript. La música local se sirve por un protocolo `media://` desde el proceso principal y la lista se guarda como rutas.

**Tech Stack:** Electron ^44.7.0, electron-vite ^5.0.0, vite ^7.1.0, TypeScript ^5.9.3, webamp 2.3.1 (`webamp/butterchurn` NO: sin Milkdrop en estas fases), vitest ^5.1.2.

**Spec:** `docs/superpowers/specs/2026-12-07-winap-mejorado-design.md` (esta fase cubre los puntos 1 y 2 de su "Orden de construcción"). Fases 3-6 tendrán planes aparte.

## Global Constraints

- Solo Windows 10/11. Textos de la interfaz en español rioplatense ("Agregá", "Pegá").
- Ventana real: **sin** ventana transparente gigante, `frame: false`, `transparent: false`, no redimensionable por el usuario; el tamaño lo fija el conjunto de ventanas de Webamp.
- Principal, ecualizador y lista se mueven como bloque; no hay arrastre de ventanas de Webamp entre sí.
- Las listas se agregan **al final**; nunca se reemplaza la lista del usuario sin que lo pida.
- Sin `git commit` ni push salvo pedido del usuario. Cada cambio de código termina con `graphify update .` (regla de CLAUDE.md).
- Material de consulta permitido (copiar piezas puntuales): `D:\Personales\Desarrollos\WinampSuperPowers\winamp-tidal` y `D:\Personales\Desarrollos\Rockola`. No se importa nada de ellos como dependencia.
- Verificación: `npm run typecheck`, `npm test`, `npm run build`; la interfaz se prueba a mano con `npm run dev` (lista manual en cada tarea de UI).

## Review Focus

1. Cruzar de un monitor al otro (125 % ↔ 175 %): el tamaño de la ventana no cambia y no hay saltos; el log de diagnóstico lo demuestra (Task 3).
2. Cerrar o abrir el ecualizador o la lista, o plegar (shade) la principal: la ventana se achica o crece al nuevo conjunto sin huecos ni cortes (Task 2).
3. Archivos con acentos, espacios, `#`, `%` y rutas largas se reproducen (Task 5; test de la función de URL).
4. Al reiniciar, archivos movidos o borrados se omiten con un aviso y no rompen el arranque (Task 6).
5. Cancelar un diálogo no hace nada; archivos que no son audio se ignoran; agregar dos veces lo mismo se permite y se agrega al final (Task 5).

---

### Task 1: Esqueleto del proyecto con Webamp y la skin por defecto

**Files:**
- Create: `package.json`, `electron.vite.config.ts`, `tsconfig.json`, `tsconfig.node.json`, `tsconfig.web.json`, `vitest.config.ts`, `.gitignore`, `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/index.html`, `src/renderer/main.ts`, `src/shared/types.ts`
- Referencia de configuración a copiar y adaptar: `winamp-tidal/electron.vite.config.ts`, `tsconfig*.json`, `package.json` (mismas versiones).

**Interfaces:**
- Produces: alias `@shared` → `src/shared`; scripts `dev`, `build`, `typecheck`, `test`; `window.api` (objeto expuesto por el preload, vacío por ahora, tipado en `src/shared/types.ts` como `export interface Api {}`).

- [ ] **Step 1:** Crear el proyecto con las dependencias de la pila y los scripts (`dev` = `electron-vite dev`, `build` = `electron-vite build`, `typecheck` = tsc de node y web, `test` = `vitest run`). Instalar con `npm install` y asegurar que el binario de Electron queda descargado (`node node_modules/electron/install.js` si hace falta).
- [ ] **Step 2:** `src/main/index.ts`: abre una `BrowserWindow` 800x600 provisional (`sandbox: false`, `contextIsolation: true`, preload) que carga el renderer; sale al cerrar todas las ventanas. CSP en `index.html` como la de `winamp-tidal` (script `'self' 'wasm-unsafe-eval'`, `img-src 'self' data: blob:`, `media-src 'self' data: blob:`).
- [ ] **Step 3:** `src/renderer/main.ts`: instancia `new Webamp({ enableHotkeys: true })` (skin por defecto incluida en Webamp, sin red) y `renderWhenReady(document.getElementById('stage')!)`.
- [ ] **Step 4:** Una prueba mínima con vitest (p. ej. de un helper trivial en `src/shared`) para dejar el runner funcionando: `npm test` pasa.
- [ ] **Step 5:** Verificar: `npm run typecheck`, `npm test` y `npm run build` sin errores; lanzar `npx electron-vite dev` unos segundos y confirmar que arranca sin excepciones en la consola.

### Task 2: Ventana real que se ajusta al Winamp y se arrastra por el sistema

**Files:**
- Create: `src/shared/layout.ts`, `src/shared/layout.test.ts`, `src/main/window.ts`, `src/renderer/fit.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/main.ts`, `src/renderer/index.html` (o un `styles.css`)

**Interfaces:**
- Produces: `export interface Rect { x: number; y: number; width: number; height: number }` y `export function boundingBox(rects: Rect[]): Rect | null` (null si la lista está vacía) en `src/shared/layout.ts`; en `Api`: `fitWindow(size: { width: number; height: number }): void` (CSS px) y `windowControl(action: 'close' | 'minimize'): void`; `createMainWindow(): BrowserWindow` en `src/main/window.ts`.

- [ ] **Step 1 (test):** en `layout.test.ts`: `boundingBox([])` es `null`; `boundingBox([{x:0,y:0,width:275,height:116},{x:0,y:116,width:275,height:116}])` es `{x:0,y:0,width:275,height:232}`; con rectángulos desplazados (`x: 40, y: 10`) devuelve la caja que los envuelve, con `x`/`y` mínimos.
- [ ] **Step 2:** Implementar `boundingBox`.
- [ ] **Step 3:** `src/renderer/fit.ts`: observa los elementos de ventana de Webamp (`#webamp .window` o el selector real que se compruebe en el DOM) con `MutationObserver` + `ResizeObserver`; calcula `boundingBox` de sus `getBoundingClientRect()`, desplaza `#stage` con `transform: translate(-x px, -y px)` para que la caja quede en el origen, y llama `window.api.fitWindow({ width, height })` solo cuando cambió.
- [ ] **Step 4:** `createMainWindow`: `frame: false`, `transparent: false`, `resizable: false`, `maximizable: false`, `backgroundColor: '#000'`, `show: false` hasta el primer `fitWindow`; `ipcMain.on('window:fit')` aplica `setContentSize(round(width*zoom), round(height*zoom))` con `webContents.setZoomFactor(zoom)`; `windowControl` cierra o minimiza; `zoom` por defecto 1 (Ctrl+`+`/`-`/`0` cambia entre 1, 1.25, 1.5, 2, 2.5, 3 y se recuerda en memoria por ahora).
- [ ] **Step 5:** Arrastre nativo: inyectar CSS `-webkit-app-region: drag` sobre las barras de título de las ventanas de Webamp y `no-drag` sobre sus botones (cerrar, minimizar, shade, menú). Los botones cerrar/minimizar de Webamp deben llamar `windowControl` (`webamp.onWillClose`/`onMinimize`, como en `winamp-tidal/src/renderer/main.ts`).
- [ ] **Step 6:** `npm run typecheck` y `npm test` en verde. Lista manual (en el reporte): arrastra por la barra de título; cerrar y reabrir ecualizador/lista (con sus botones o `Alt+G` / `Alt+E` según Webamp) ajusta el tamaño; Ctrl+`+`/`-` agranda sin romper el ajuste.

### Task 3: Diagnóstico de monitores

**Files:**
- Create: `src/main/diagnostics.ts`, `src/main/diagnostics.test.ts`
- Modify: `src/main/index.ts`, `src/main/window.ts`

**Interfaces:**
- Consumes: `createMainWindow()` (Task 2).
- Produces: `export interface DisplayInfo { id: number; scaleFactor: number; bounds: Rect; workArea: Rect }`, `export function formatSnapshot(input: { time: string; displays: DisplayInfo[]; window: Rect; contentSize: { width: number; height: number }; zoom: number }): string` (una línea de texto por evento), y `attachDiagnostics(win: BrowserWindow, logFile: string): void`.

- [ ] **Step 1 (test):** `formatSnapshot` contiene la hora, un resumen por pantalla (`id`, `scaleFactor`, tamaño) y el rectángulo y tamaño de contenido de la ventana, en una sola línea sin saltos.
- [ ] **Step 2:** Implementar `formatSnapshot` y `attachDiagnostics`: escribe una línea en `<userData>/logs/monitors.log` al iniciar, al terminar de mover la ventana (`moved`, con debounce de ~300 ms) y cuando cambian las pantallas (`display-added`, `display-removed`, `display-metrics-changed`). Rotación simple: si el archivo pasa de 512 KB se trunca al arrancar.
- [ ] **Step 3:** Atajo `Ctrl+Shift+D` abre la carpeta de logs en el explorador (`shell.showItemInFolder`).
- [ ] **Step 4:** `npm test` y `npm run typecheck` en verde. Lista manual: arrastrar la ventana al otro monitor y volver; el log muestra el mismo `contentSize` antes y después en ambos monitores (125 % y 175 %).

### Task 4: Skins (por defecto, destacadas, desde archivo y Skin Museum)

**Files:**
- Create: `src/shared/skins.ts`, `src/main/skins.ts`, `src/main/settings.ts`, `src/main/settings.test.ts`, `src/renderer/ui/SkinDialog.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/main.ts`, `src/renderer/index.html` (CSP: `connect-src` y `img-src` para `skin:` y `https://r2.webampskins.org`)
- Copiar y adaptar de `winamp-tidal`: `src/shared/skins.ts`, `src/main/skins.ts` (esquema `skin://`, caché en `userData/skins`, búsqueda GraphQL del Skin Museum), `src/renderer/ui/SkinDialog.ts`.

**Interfaces:**
- Produces: `export interface Settings { skinUrl?: string; zoom?: number; playlist?: string[] }`; `settings.get(): Settings`, `settings.update(patch: Partial<Settings>): void` (archivo JSON en `userData`, escritura atómica, tolera archivo corrupto devolviendo `{}`); en `Api`: `getSettings(): Promise<Settings>`, `setSkin(url: string | undefined): Promise<void>`, `searchSkins(query: string): Promise<MuseumSkin[]>`.

- [ ] **Step 1 (test):** `settings.test.ts` con una carpeta temporal: leer sin archivo da `{}`; `update` fusiona sin perder claves; un JSON corrupto no lanza y se trata como `{}`.
- [ ] **Step 2:** Implementar `settings` (sin dependencias de Electron para poder probarlo: recibe la ruta del archivo) y usarlo desde `main/index.ts` con `app.getPath('userData')`. El `zoom` de Task 2 pasa a persistirse aquí.
- [ ] **Step 3:** Portar el esquema `skin://` (registrar antes de `app.ready`) y la búsqueda; `SkinDialog` con tres partes: destacadas, buscador, "Desde archivo…" (`.wsz`) y "Skin por defecto". El botón que abre el diálogo: tecla `Ctrl+K` y un botón/atajo visible (decisión del implementador, documentarla).
- [ ] **Step 4:** Al arrancar, si `settings.skinUrl` existe se pasa a Webamp como `initialSkin`; al elegir una skin se aplica con `webamp.setSkinFromUrl(url)` y se guarda.
- [ ] **Step 5:** `npm test`, `npm run typecheck`, `npm run build`. Lista manual: cambiar skin, reiniciar y verlo recordado; la ventana se reajusta si la skin cambia el tamaño; sin internet las skins ya descargadas siguen funcionando.

### Task 5: Agregar música local (Archivos…, Carpeta… y arrastrar desde el Explorador)

**Files:**
- Create: `src/shared/audio.ts`, `src/shared/audio.test.ts`, `src/main/media.ts`, `src/main/library.ts`, `src/renderer/ui/AddMenu.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/main.ts`, `src/renderer/index.html`, `src/renderer/fit.ts` (si el menú flota fuera del bloque, se muestra dentro de la ventana)
- Copiar y adaptar de `winamp-tidal`: `src/renderer/webamp/localFiles.ts` (+ test) y `src/renderer/ui/AddMenu.ts`.

**Interfaces:**
- Produces en `src/shared/audio.ts`: `isAudioFile(name: string): boolean` (extensiones: mp3, m4a, aac, flac, wav, ogg, opus, wma), `titleFromPath(path: string): string` (nombre sin carpeta ni extensión), `naturalCompare(a: string, b: string): number` (2 antes que 10), `mediaUrl(absolutePath: string): string` → `media://local/<ruta codificada>` y `pathFromMediaUrl(url: string): string` (inversa exacta); en `Api`: `pickFiles(): Promise<string[]>`, `pickFolder(): Promise<string[]>` (rutas absolutas de audio, ordenadas con `naturalCompare` por ruta completa, `[]` si se cancela), `pathForDroppedFile(file: File): string` (vía `webUtils.getPathForFile` en el preload).
- Protocolo `media://` en `src/main/media.ts`: sirve archivos locales con soporte de `Range` (para poder saltar en la barra de posición); solo rutas con extensión de audio permitida; registrar antes de `app.ready` como privilegiado (`stream: true`, `supportFetchAPI: true`).

- [ ] **Step 1 (test):** `audio.test.ts`: `isAudioFile('a.MP3')` verdadero y `isAudioFile('a.txt')` falso; `titleFromPath('D:\\Música\\Mi canción #1 (100%).mp3')` es `Mi canción #1 (100%)`; ida y vuelta `pathFromMediaUrl(mediaUrl(p)) === p` para rutas con espacios, acentos, `#`, `%`, `&` y 250+ caracteres; `naturalCompare('2.mp3', '10.mp3') < 0`.
- [ ] **Step 2:** Implementar `audio.ts`, `media.ts` (con `Range`) y `library.ts` (`dialog.showOpenDialog` para archivos múltiples y para carpeta recorrida recursivamente, filtrando con `isAudioFile`).
- [ ] **Step 3:** `AddMenu`: el botón `+ADD` de Webamp (`#playlist-add-menu`) deja de abrir su menú propio (interceptar en captura) y abre el menú "Archivos… / Carpeta…". Esc y click fuera lo cierran.
- [ ] **Step 4:** Función del renderer `addLocal(paths: string[]): void` que agrega al final con `webamp.appendTracks(paths.map(p => ({ url: mediaUrl(p), metaData: { title: titleFromPath(p) } })))`, sin reproducir ni reemplazar.
- [ ] **Step 5:** Arrastrar y soltar desde el Explorador sobre la ventana: interceptar `drop` en captura, convertir con `pathForDroppedFile`, filtrar audio y llamar `addLocal` (carpetas soltadas se recorren en main). Evita que Webamp use sus URLs `blob:` no persistentes.
- [ ] **Step 6:** `npm test`, `npm run typecheck`. Lista manual: agregar archivos, carpeta y arrastrar; suena, la barra de posición salta, los títulos se ven; cancelar no hace nada.

### Task 6: La lista se recuerda entre sesiones

**Files:**
- Create: `src/shared/playlist.ts`, `src/shared/playlist.test.ts`
- Modify: `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`, `src/renderer/main.ts`

**Interfaces:**
- Consumes: `Settings.playlist`, `mediaUrl`/`pathFromMediaUrl`, `getSettings`/`settings.update` (Tasks 4-5).
- Produces: `export function playlistPaths(urls: string[]): string[]` (de las URLs de la lista de Webamp, conserva solo las `media://` en orden y las convierte a rutas) en `src/shared/playlist.ts`; en `Api`: `savePlaylist(paths: string[]): Promise<void>`, `existingPaths(paths: string[]): Promise<{ present: string[]; missing: string[] }>`.

- [ ] **Step 1 (test):** `playlistPaths` ignora URLs que no son `media://`, conserva orden y duplicados.
- [ ] **Step 2:** Implementar `playlistPaths` y `existingPaths` (en main, con `fs.existsSync`).
- [ ] **Step 3:** En el renderer, suscribirse a `webamp.store` y, cuando cambia la lista (`webamp.getPlaylistTracks()`), guardarla con un debounce de ~500 ms.
- [ ] **Step 4:** Al arrancar: leer `Settings.playlist`, separar presentes/faltantes con `existingPaths`, agregar los presentes al final con `addLocal` y, si hubo faltantes, mostrar un aviso breve ("N archivos ya no existen y se omitieron").
- [ ] **Step 5:** `npm test`, `npm run typecheck`, `npm run build`. Lista manual: agregar temas, cerrar y abrir, la lista vuelve igual; renombrar un archivo y reabrir muestra el aviso sin romper.
