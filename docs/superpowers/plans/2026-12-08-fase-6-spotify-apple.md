# Fase 6 — Spotify y Apple Music Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Controlar las apps de escritorio de Spotify y Apple Music desde el reproductor (SMTC), leer listas de Spotify (PKCE, mejor esfuerzo) y dejar el enchufe `PlaybackBackend` con un `SpotifyPremiumBackend` desactivado.

**Architecture:** Un helper C# autocontenido (solo SMTC, sin audio) habla JSON por líneas con el proceso principal (`SmtcBridge`). El renderer muestra un diálogo "APPS" con lo que suena en Spotify/Apple Music y controles. Spotify: login PKCE con Client ID del usuario por loopback 127.0.0.1; las pistas de listas se agregan al final como entradas `spotify-remote` y reproducir una = abrir `spotify:track:<id>` en la app de escritorio (el sonido sale de esa app).

**Tech Stack:** Electron 44, TS strict, vitest (node), .NET (SDK 10 instalado; target `net8.0-windows10.0.19041.0` como winamp-tidal), WinRT `Windows.Media.Control`.

**Spec:** `docs/superpowers/specs/2026-12-07-winap-mejorado-design.md` (secciones Spotify, Helper en C#, PlaybackBackend). Referencia de solo lectura: `D:\Personales\Desarrollos\WinampSuperPowers\winamp-tidal\native\smtc-helper\Program.cs`.

## Global Constraints

- Todo local: sin `git commit`/push. UI y comentarios en español (tuteo). TS strict, alias `@shared`.
- Solo Windows 10/11. Sin DRM: no se descarga ni se reproduce audio de Spotify/Apple dentro de la app.
- Sin Premium: `SpotifyPremiumBackend` existe pero `available = false` y todos sus métodos lanzan/rechazan "Requiere Spotify Premium"; no se cablea a nada.
- Acciones SMTC: lista CERRADA `play|pause|toggle|next|previous|stop` (+ `seek` con `positionMs` numérico >= 0); target solo `spotify|applemusic`. Todo IPC verifica `fromMain(event)` como los `dl:*`.
- Spotify: Client ID del usuario (string `[A-Za-z0-9]{32}`), PKCE S256, redirect exacto `http://127.0.0.1:<puerto>/callback` con puerto fijo 8888 (si está ocupado, error claro), scopes solo `playlist-read-private playlist-read-collaborative user-library-read`. Tokens en `<userData>` cifrados con `safeStorage` si está disponible; el Client ID en Settings. Nunca loguear tokens.
- El helper se compila a `resources/smtc-helper/` (git-ignored) con `npm run build:smtc` (`dotnet publish -c Release -r win-x64 --self-contained false` NO; debe ser `--self-contained true` para que el usuario no instale .NET). Si el helper no existe, la app arranca y el diálogo APPS avisa.
- Las listas se agregan al final; nunca se reemplaza la lista del usuario.

## Review Focus

- Helper ausente / se cae: la app no se rompe; reintento acotado (máx. 3 reinicios en 60 s), luego "no disponible".
- Spotify/Apple Music no abiertos o sin sesión: estado "no hay sesión", controles deshabilitados, sin errores en consola.
- Líneas JSON malformadas, partidas o muy largas (miniaturas base64) desde el helper: se ignoran sin tirar el puente.
- OAuth: `state` incorrecto, callback sin `code`, usuario cancela, puerto 8888 ocupado, token expirado → refresco; 403/Development-mode de Spotify → mensaje "Spotify restringió tu app; el control remoto sigue funcionando".
- Listas de Spotify enormes o paginadas (límite 50/200 páginas): tope de 500 pistas por lista, agrega al final, no duplica al pulsar dos veces.

---

### Task 1: Helper SMTC + SmtcBridge + canal IPC

**Files:**
- Create: `native/smtc-helper/SmtcHelper.csproj`, `native/smtc-helper/Program.cs` (derivado del de winamp-tidal SIN `Audio.cs`, sin NAudio, sin volumen/visualizador; protocolo abajo), `scripts/build-smtc.mjs`
- Create: `src/shared/appRemote.ts` (+ `appRemote.test.ts`), `src/main/remote/smtcBridge.ts` (+ `smtcBridge.test.ts`)
- Modify: `package.json` (script `build:smtc`), `.gitignore` (`resources/smtc-helper/`, `native/**/bin`, `native/**/obj`), `src/main/index.ts`, `src/preload/index.ts`, `src/shared/types.ts`

**Interfaces:**
- Produces (`@shared/appRemote`):
  - `type AppTarget = 'spotify' | 'applemusic'`; `APP_TARGETS` array; `isAppTarget(v: unknown): v is AppTarget`
  - `type AppCommand = 'play'|'pause'|'toggle'|'next'|'previous'|'stop'`; `isAppCommand`
  - `interface AppSession { app: AppTarget; title: string; artist: string; album: string; isPlaying: boolean; positionMs: number; durationMs: number; canSeek: boolean }`
  - `matchAppTarget(appUserModelId: string): AppTarget | null` (Spotify: contiene "Spotify"; Apple Music: contiene "AppleMusic" o "Apple Music" o "iTunes", sin distinguir mayúsculas)
  - `parseHelperLine(line: string): HelperMessage | null` donde `HelperMessage = {type:'sessions', sessions: AppSession[]} | {type:'result', id:number, ok:boolean, error?:string}`; ignora líneas inválidas, >512 KiB, o sesiones sin target conocido
- Produces (`SmtcBridge`, main): `class SmtcBridge { constructor(deps?: {spawn?, helperPath: string, exists?: (p)=>boolean}); start(): void; stop(): void; send(app: AppTarget, cmd: AppCommand, positionMs?: number): Promise<void>; getSessions(): AppSession[]; onChange(cb: (s: AppSession[]) => void): () => void; readonly available: boolean }`
- Protocolo helper (una línea JSON): stdin `{"id":1,"cmd":"play","target":"spotify"}` / `{"id":2,"cmd":"seek","target":"applemusic","positionMs":1000}`; stdout `{"type":"result","id":1,"ok":true}` y `{"type":"sessions","sessions":[{appId,title,artist,album,isPlaying,positionMs,durationMs,canSeek}]}` al cambiar y cada segundo. Sin miniaturas.
- IPC (main window only, `fromMain`): `app:send` (app, cmd, positionMs?) , `app:sessions` (invoke → AppSession[]), `app:available`; evento `app:change`. Api: `appSend`, `appSessions`, `appAvailable`, `onAppChange`.

- [ ] **Step 1: Tests de `appRemote.test.ts`** — `matchAppTarget` ("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"→spotify, "AppleInc.AppleMusicWin_nzyj5cx40ttqa!App"→applemusic, "Chrome"→null, minúsculas); `isAppCommand('rm -rf')` false; `parseHelperLine` con línea válida, JSON roto, línea >512 KiB, sesión de app desconocida (se descarta), campos faltantes (defaults 0/'').
- [ ] **Step 2: Correr y ver FALLAR** (`npx vitest run src/shared/appRemote.test.ts`).
- [ ] **Step 3: Implementar `src/shared/appRemote.ts`.**
- [ ] **Step 4: Tests de `smtcBridge.test.ts`** con `spawn` falso: helper ausente → `available=false` y `send` rechaza con "El helper de Spotify/Apple Music no está disponible"; ordena `result` por `id`; `send` con comando fuera de la lista rechaza sin escribir; timeout 5 s si no hay `result`; línea partida en dos chunks se reconstruye; reinicio acotado (3 en 60 s) y luego `available=false`; `stop()` mata el hijo y no reinicia; `onChange` solo emite si las sesiones cambian.
- [ ] **Step 5: Implementar `SmtcBridge`** (readline manual por chunks, `windowsHide`, sin shell).
- [ ] **Step 6: Escribir el helper C#** (`Program.cs` recortado: `list`, comandos de transporte con `TryPlayAsync/TryPauseAsync/TryTogglePlayPauseAsync/TrySkipNextAsync/TrySkipPreviousAsync/TryStopAsync/TryChangePlaybackPositionAsync` por sesión filtrada con `Matches`, eventos → `sessions`, timer 1 s) + `scripts/build-smtc.mjs` + `package.json`. Verificar: `npm run build:smtc` produce `resources/smtc-helper/smtc-helper.exe`; arrancarlo y mandarle `{"id":1,"cmd":"list","target":"spotify"}` por stdin responde `result` y `sessions`.
- [ ] **Step 7: Cablear IPC en main/preload/types**, arrancar el puente en `app.whenReady` y pararlo en `before-quit`. Run: `npx vitest run`, `npm run typecheck`, `npm run build` → todo en verde.

### Task 2: Diálogo APPS + `PlaybackBackend` + `SpotifyPremiumBackend` (esqueleto)

**Files:**
- Create: `src/shared/playbackBackend.ts` (+ test), `src/renderer/spotifyPremiumBackend.ts` (+ test), `src/renderer/ui/AppsDialog.ts`
- Modify: `src/renderer/main.ts`, `src/renderer/styles.css`

**Interfaces:**
- Consumes: `AppSession`, `AppTarget`, `AppCommand`, Api `appSend/appSessions/onAppChange/appAvailable` (Task 1).
- Produces (`@shared/playbackBackend`): `interface PlaybackBackend { readonly id: string; readonly available: boolean; play(): Promise<void>; pause(): Promise<void>; next(): Promise<void>; previous(): Promise<void>; seek(positionMs: number): Promise<void>; setVolume(percent: number): Promise<void>; getState(): BackendState }`, `interface BackendState { playing: boolean; positionMs: number; durationMs: number; title: string; artist: string }`, `class RemoteAppBackend implements PlaybackBackend` (constructor `(app: AppTarget, api: {send, sessions})`; `setVolume` rechaza "El volumen se controla en la app"), `class SpotifyPremiumBackend` (en renderer o shared) con `available = false` y todos los métodos rechazando `Error('Requiere Spotify Premium')`.
- UI: botón APPS (a la izquierda de DESCARGAS, mismo estilo; revisar que no tape SKINS/VIDEO/DESCARGAS), atajo Ctrl+Shift+A (fase de captura). Diálogo con dos tarjetas (Spotify / Apple Music): título – artista, barra de posición, ⏮ ⏯ ⏭, estado "Abre Spotify para controlarlo" cuando no hay sesión, aviso si `!available`. Se actualiza con `onAppChange` y se desuscribe al cerrar.

- [ ] **Step 1: Tests** — `RemoteAppBackend`: `play()` llama `send(app,'play')`; `getState()` refleja la sesión de su app y no la de otra; sin sesión → `playing=false`, ceros; `setVolume` rechaza; `SpotifyPremiumBackend.available === false` y cada método rechaza con el mensaje exacto.
- [ ] **Step 2: Correr y ver FALLAR.**
- [ ] **Step 3: Implementar `playbackBackend.ts` y `SpotifyPremiumBackend`.**
- [ ] **Step 4: Implementar `AppsDialog.ts`** siguiendo el patrón de `DownloadDialog.ts` (cerrar con Escape y fondo, sin fugas de listeners) y cablear botón/atajo en `main.ts`; CSS en `styles.css`.
- [ ] **Step 5: Verificar** `npx vitest run`, `npm run typecheck`, `npm run build`; arrancar con CDP (como en Fase 5) y comprobar: botón APPS visible y sin recortes, Ctrl+Shift+A abre/cierra, sin sesión muestra el aviso, con `appSessions` simulado muestra título y los botones llaman `appSend`.

### Task 3: Spotify — login PKCE, listas y entradas `spotify-remote`

**Files:**
- Create: `src/shared/spotify.ts` (+ test), `src/main/spotify/auth.ts` (+ test), `src/main/spotify/api.ts` (+ test), `src/renderer/ui/SpotifyDialog.ts`
- Modify: `src/shared/types.ts` (`Settings.spotifyClientId`, entrada de lista con origen `spotify-remote`), `src/main/index.ts`, `src/preload/index.ts`, `src/renderer/main.ts`, `src/renderer/styles.css`

**Interfaces:**
- Produces (`@shared/spotify`): `isClientId(v): boolean` (32 alfanuméricos), `makeCodeVerifier(randomBytes): string` (43-128 chars URL-safe), `codeChallenge(verifier): string` (S256 base64url sin `=`), `buildAuthUrl({clientId, redirectUri, challenge, state}): string`, `trackUri(id): string` (`spotify:track:<id>`, id `[A-Za-z0-9]{22}`), `interface SpotifyPlaylist {id,name,total}`, `interface SpotifyTrack {id,title,artist,durationMs}`.
- Produces (main): `SpotifyAuth` (`login(clientId)`: abre navegador con `shell.openExternal` a `https://accounts.spotify.com/authorize?...`, servidor HTTP temporal en `127.0.0.1:8888` que valida `state` y responde una página de cierre, timeout 3 min, canjea `code` por token, refresca; `logout()`; `getToken(): Promise<string|null>`), `SpotifyApi` (`playlists()`, `tracks(playlistId)` paginado con tope 500, `liked()`), todos con `fetch` inyectable.
- IPC (`fromMain`): `spotify:status`, `spotify:set-client-id`, `spotify:login`, `spotify:logout`, `spotify:playlists`, `spotify:tracks`, `spotify:play` (valida `trackUri` y abre con `shell.openExternal`).
- Renderer: botón SPOTIFY (junto a APPS) abre `SpotifyDialog`: campo Client ID + instrucciones (redirect `http://127.0.0.1:8888/callback`), Conectar, lista de playlists, "Agregar al final" (entradas `spotify-remote`, título "Artista - Título", duración, sin duplicar si ya están); doble clic en una entrada `spotify-remote` llama `spotify:play` y la app de escritorio suena (Webamp queda en pausa/stop para no solapar sonido).

- [ ] **Step 1: Tests de `spotify.test.ts`** — verifier/challenge con el vector de RFC 7636 (`dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk` → `E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM`), `buildAuthUrl` contiene `code_challenge_method=S256` y escapa `redirect_uri`, `trackUri` rechaza ids inválidos e inyección (`"x:y;rm"`), `isClientId`.
- [ ] **Step 2: Tests de `auth.test.ts`** — `state` distinto → rechaza y no canjea; callback sin `code`/`error=access_denied` → error "Cancelaste el acceso"; puerto ocupado → error claro; timeout; refresco con `refresh_token`; `logout` borra tokens; el token nunca aparece en logs (spy de `console`).
- [ ] **Step 3: Tests de `api.test.ts`** — paginación y tope de 500; 401 → refresca una vez y reintenta; 403 → `Error('Spotify restringió tu app; el control remoto sigue funcionando')`; 429 con `Retry-After` → error legible sin bucle.
- [ ] **Step 4: Correr y ver FALLAR; implementar `shared/spotify.ts`, `auth.ts`, `api.ts`.**
- [ ] **Step 5: IPC + `SpotifyDialog` + entradas `spotify-remote`** (modelo de lista y persistencia ya existentes: reusar `restoreList`/`playlist.ts`; la entrada no debe romper al restaurar la lista).
- [ ] **Step 6: Verificar** `npx vitest run`, `npm run typecheck`, `npm run build`; CDP con IPC de Spotify simulado: diálogo abre, agrega playlist al final sin tocar la lista existente, segundo clic no duplica, doble clic dispara `spotify:play`.
