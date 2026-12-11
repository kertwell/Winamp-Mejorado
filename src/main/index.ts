import { existsSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { mkdir, rm } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { app, dialog, ipcMain, protocol, safeStorage, shell } from 'electron'
import { attachDiagnostics } from './diagnostics'
import { isValidSkinSetting } from './skinCache'
import { isRemoteEntry, sanitizePaths, sanitizeYtTracks } from '@shared/playlist'
import { LIKED_ID, isClientId, isPlaylistId, trackUri } from '@shared/spotify'
import { SpotifyAuth } from './spotify/auth'
import { SpotifyApi } from './spotify/api'
import { createTokenStore } from './spotify/tokenStore'
import { createSettings } from './settings'
import { expandPaths, pickFiles, pickFolder } from './library'
import { handleMediaScheme } from './media'
import { PRIVILEGED_SCHEMES } from './schemes'
import { handleSkinScheme, importSkinFile, searchSkins } from './skins'
import { createMainWindow } from './window'
import {
  validCollectionId,
  validCookieText,
  validQuery,
  validUrl,
  YtCatalog
} from './youtube/catalog'
import { isVideoId, YtPlayerWindow } from './youtube/player'
import { sanitizeEq } from '@shared/equalizer'
import { startRemoteServer } from './remote'
import { SmtcBridge } from './remote/smtcBridge'
import { validateAppSeek, validateAppSend } from '@shared/appRemote'
import { DownloadManager, defaultKillTree, defaultSpawn } from './download/manager'
import { defaultToolsDeps, defaultUpdateRun, ensureTools, toolsDir, updateYtDlp } from './download/tools'
import { EMPTY_REMOTE_STATE, sanitizeRemoteState, type RemoteState } from '@shared/remote'

// skin:// y media:// deben registrarse como privilegiados antes de app.ready, en UNA sola
// llamada: Electron solo respeta la última (ver schemes.ts).
protocol.registerSchemesAsPrivileged(PRIVILEGED_SCHEMES)

const EMPTY = { paths: [], truncated: false }

app.whenReady().then(() => {
  const settings = createSettings(join(app.getPath('userData'), 'settings.json'))
  handleSkinScheme()
  handleMediaScheme()

  const win = createMainWindow({
    zoom: settings.get().zoom,
    onZoomChange: (zoom) => settings.update({ zoom })
  })

  // Solo se atiende al renderer de la ventana principal.
  const fromMain = (event: { sender: unknown }): boolean => event.sender === win.webContents
  ipcMain.handle('settings:get', (event) => (fromMain(event) ? settings.get() : {}))
  ipcMain.handle('settings:set-skin', (event, url: unknown) => {
    if (!fromMain(event)) return
    if (isValidSkinSetting(url)) settings.update({ skinUrl: url })
  })
  ipcMain.handle('settings:set-video-mode', (event, on: unknown) => {
    if (!fromMain(event)) return
    if (typeof on === 'boolean') settings.update({ videoMode: on })
  })
  ipcMain.handle('settings:set-mono-mode', (event, on: unknown) => {
    if (!fromMain(event)) return
    if (typeof on === 'boolean') settings.update({ monoMode: on })
  })
  ipcMain.handle('skins:search', (event, query: unknown) => (fromMain(event) ? searchSkins(query) : []))
  ipcMain.handle('skins:import', (event, data: unknown) => {
    if (!fromMain(event)) throw new Error('No permitido')
    return importSkinFile(data)
  })

  ipcMain.handle('library:pick-files', (event) => (fromMain(event) ? pickFiles(win) : EMPTY))
  ipcMain.handle('library:pick-folder', (event) => (fromMain(event) ? pickFolder(win) : EMPTY))
  ipcMain.handle('library:expand', (event, paths: unknown) => (fromMain(event) ? expandPaths(paths) : EMPTY))

  // Lista de reproducción persistente. Entrada validada (string[] acotado); solo el renderer
  // principal. Rutas inexistentes: existsSync (rápido incluso con miles de rutas).
  // Las entradas son rutas absolutas o `yt://<id>`; las inválidas se descartan una a una. Los
  // metadatos de YouTube se guardan podados a los ids presentes.
  const savePlaylist = (entries: unknown, ytTracks: unknown): void => {
    const valid = sanitizePaths(entries)
    if (valid) settings.update({ playlist: valid, ytTracks: sanitizeYtTracks(ytTracks, valid) })
  }
  ipcMain.handle('playlist:save', (event, entries: unknown, ytTracks: unknown) => {
    if (fromMain(event)) savePlaylist(entries, ytTracks)
  })
  ipcMain.on('playlist:save-sync', (event, entries: unknown, ytTracks: unknown) => {
    if (fromMain(event)) savePlaylist(entries, ytTracks)
    event.returnValue = null
  })
  // Solo se comprueban en disco las rutas locales: `yt://`/`spotify://` no son archivos (el renderer ya las
  // separa, pero aquí se tratan como presentes por si llegan mezcladas).
  ipcMain.handle('playlist:existing', (event, paths: unknown) => {
    const valid = fromMain(event) ? sanitizePaths(paths) : null
    const result: { present: string[]; missing: string[] } = { present: [], missing: [] }
    for (const path of valid ?? []) (isRemoteEntry(path) || existsSync(path) ? result.present : result.missing).push(path)
    return result
  })

  // ---- YouTube: reproductor oculto (la ventana se crea en la primera orden, no al arrancar) ----
  // La ventana de video es la del reproductor; su posición se guarda en `Settings.videoWindow`.
  const yt = new YtPlayerWindow({
    loadVideoWindow: () => settings.get().videoWindow,
    saveVideoWindow: (videoWindow) => settings.update({ videoWindow }),
    blockAds: () => settings.get().blockAds,
    // Primera vez (o monitor guardado desconectado): en el monitor de la ventana principal.
    preferredBounds: () => (win.isDestroyed() ? undefined : win.getBounds())
  })
  const ytCall = <A extends unknown[]>(handler: (...args: A) => Promise<void>) =>
    (event: { sender: unknown }, ...args: A): Promise<void> => {
      if (!fromMain(event)) return Promise.reject(new Error('No permitido'))
      return handler(...args)
    }
  const finite = (value: unknown, what: string): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`${what} no válido`)
    return value
  }
  ipcMain.handle(
    'yt:load',
    ytCall(async (videoId: unknown, autoPlay: unknown) => {
      if (!isVideoId(videoId)) throw new Error('Video de YouTube no válido')
      await yt.load(videoId, autoPlay !== false)
    })
  )
  ipcMain.handle('yt:play', ytCall(() => yt.play()))
  ipcMain.handle('yt:pause', ytCall(() => yt.pause()))
  ipcMain.handle('yt:stop', ytCall(() => yt.stop()))
  ipcMain.handle('yt:seek', ytCall(async (positionMs: unknown) => yt.seek(Math.max(0, finite(positionMs, 'Posición')))))
  ipcMain.handle('yt:set-volume', ytCall(async (volume: unknown) => yt.setVolume(finite(volume, 'Volumen'))))
  // Ecualizador, balance y mono de Webamp → audio de YouTube (validados: dB ±12, balance -1..1,
  // mono booleano; no abre la página).
  ipcMain.handle(
    'yt:set-eq',
    ytCall(async (eq: unknown) => {
      const valid = sanitizeEq(eq)
      if (!valid) throw new Error('Ecualizador no válido')
      await yt.setEq(valid)
    })
  )
  // Título del tema en la barra de la ventana de video (texto validado y recortado en el reproductor).
  ipcMain.handle(
    'yt:set-video-title',
    ytCall(async (title: unknown) => {
      yt.setVideoTitle(title)
    })
  )
  ipcMain.handle('yt:video-show', ytCall(() => yt.showVideo()))
  ipcMain.handle('yt:video-hide', ytCall(() => yt.hideVideo()))
  // Mostrar/ocultar la ventana de video (también la X del usuario) se avisa al renderer principal.
  yt.onVideoClick(() => {
    if (!win.isDestroyed()) win.webContents.send('yt:video-click')
  })
  yt.onVideoVisible((visible) => {
    if (!win.isDestroyed()) win.webContents.send('yt:video-visible', visible)
  })

  // Catálogo y cuenta. La cookie se lee de la sesión del reproductor en cada llamada: el
  // cliente de InnerTube se recrea solo si cambió (login, logout, importación).
  const catalog = new YtCatalog(() => yt.cookie())
  const ytData = <A extends unknown[], R>(handler: (...args: A) => Promise<R>) =>
    async (event: { sender: unknown }, ...args: A): Promise<R> => {
      if (!fromMain(event)) throw new Error('No permitido')
      // El catálogo ya traduce sus errores; los de la ventana de YouTube ya vienen en español.
      return handler(...args)
    }
  ipcMain.handle('yt:resolve-link', ytData((url: unknown) => catalog.resolveLink(validUrl(url))))
  ipcMain.handle('yt:search', ytData((query: unknown) => catalog.search(validQuery(query))))
  ipcMain.handle('yt:user-playlists', ytData(() => catalog.userPlaylists()))
  ipcMain.handle('yt:add-to-playlist', ytData((playlistId: unknown, videoId: unknown) => catalog.addToPlaylist(playlistId, videoId)))
  ipcMain.handle('yt:like', ytData((videoId: unknown) => catalog.like(videoId)))
  ipcMain.handle('yt:collection-tracks', ytData((id: unknown) => catalog.collectionTracks(validCollectionId(id))))
  ipcMain.handle('yt:liked-tracks', ytData(() => catalog.likedTracks()))
  ipcMain.handle('yt:account-status', ytData(async () => ({ loggedIn: await catalog.loggedIn() })))
  ipcMain.handle('yt:login', ytData(() => yt.login()))
  ipcMain.handle('yt:import-cookies', ytData((text: unknown) => yt.importCookies(validCookieText(text))))
  ipcMain.handle('yt:logout', ytData(() => yt.logout()))

  // `yt:state` se empuja solo mientras el renderer tenga al menos un `onYtState` activo: el
  // preload avisa con `yt:subscribe` true (primer suscriptor) / false (último se da de baja).
  let unwatch: (() => void) | null = null
  const stopWatching = (): void => {
    unwatch?.()
    unwatch = null
  }
  ipcMain.on('yt:subscribe', (event, on: unknown) => {
    if (!fromMain(event)) return
    if (on === true && unwatch == null) {
      unwatch = yt.watch((state) => {
        if (!win.isDestroyed()) win.webContents.send('yt:state', state)
      })
    } else if (on === false) stopWatching()
  })
  // Al recargar o caerse el renderer sus suscripciones desaparecen sin avisar.
  win.webContents.on('did-navigate', stopWatching)
  win.webContents.on('render-process-gone', stopWatching)
  // La ventana oculta no cuenta como "abierta": al cerrar la principal se destruye, así
  // `window-all-closed` llega y la app termina. `before-quit` cubre el cierre por otras vías
  // (su handler de 'close' solo la oculta y frenaría la salida).
  win.on('closed', () => {
    stopWatching()
    yt.dispose()
  })
  app.on('before-quit', () => yt.dispose())

  // ---- Descargas mp3/mp4 de YouTube (yt-dlp + ffmpeg en userData\bin; temporales en userData\dl-tmp) ----
  const outDir = (): string => {
    const dir = settings.get().downloadDir
    return typeof dir === 'string' && dir !== '' && isAbsolute(dir) ? dir : join(app.getPath('music'), 'Winap-Mejorado')
  }
  const tempBase = join(app.getPath('userData'), 'dl-tmp')
  rmSync(tempBase, { recursive: true, force: true }) // restos de descargas interrumpidas
  const toolDeps = defaultToolsDeps(toolsDir(app.getPath('userData')))
  const downloads = new DownloadManager({
    getOutDir: outDir,
    ensureTools: (onStep) => ensureTools(toolDeps, onStep),
    spawn: defaultSpawn,
    mkdir: async (dir) => void (await mkdir(dir, { recursive: true })),
    getTempDir: () => tempBase,
    removeDir: (path) => rm(path, { recursive: true, force: true }),
    removeDirSync: (path) => rmSync(path, { recursive: true, force: true }),
    killTree: defaultKillTree,
    onChange: (job) => {
      if (!win.isDestroyed()) win.webContents.send('dl:change', job)
    }
  })
  const dlCall =
    <A extends unknown[], R>(fn: (...args: A) => R | Promise<R>) =>
    (event: { sender: unknown }, ...args: A): Promise<R> => {
      if (!fromMain(event)) return Promise.reject(new Error('No permitido'))
      try {
        return Promise.resolve(fn(...args))
      } catch (error) {
        return Promise.reject(error)
      }
    }
  ipcMain.handle(
    'dl:start',
    dlCall((videoId: unknown, title: unknown, format: unknown) => {
      if (typeof videoId !== 'string' || typeof title !== 'string' || typeof format !== 'string') throw new Error('Tema de YouTube no válido')
      return downloads.start(videoId, title, format as 'mp3' | 'mp4')
    })
  )
  ipcMain.handle(
    'dl:cancel',
    dlCall((id: unknown) => {
      if (typeof id === 'string') downloads.cancel(id)
    })
  )
  ipcMain.handle('dl:list', dlCall(() => downloads.list()))
  ipcMain.handle('dl:clear', dlCall(() => downloads.clearFinished()))
  ipcMain.handle('dl:get-dir', dlCall(() => outDir()))
  ipcMain.handle(
    'dl:pick-dir',
    dlCall(async () => {
      const result = await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'], defaultPath: outDir() })
      const dir = result.canceled ? undefined : result.filePaths[0]
      if (!dir) return null
      settings.update({ downloadDir: dir })
      return dir
    })
  )
  ipcMain.handle(
    'dl:open-dir',
    dlCall(async () => {
      await mkdir(outDir(), { recursive: true })
      const error = await shell.openPath(outDir())
      if (error) throw new Error(error)
    })
  )
  ipcMain.handle(
    'dl:update-tool',
    dlCall(async () => {
      if (downloads.hasActive()) throw new Error('Hay descargas en curso: espera a que terminen o cancélalas antes de actualizar.')
      const tools = await ensureTools(toolDeps)
      return updateYtDlp({ ytDlp: tools.ytDlp, run: defaultUpdateRun })
    })
  )
  app.on('before-quit', () => downloads.cancelAll())

  // ---- Apps de escritorio (Spotify / Apple Music) vía SMTC: helper C# autocontenido ----
  const smtc = new SmtcBridge({
    helperPath: join(app.isPackaged ? process.resourcesPath : app.getAppPath(), app.isPackaged ? 'smtc-helper' : join('resources', 'smtc-helper'), 'smtc-helper.exe')
  })
  smtc.onChange((sessions) => {
    if (!win.isDestroyed()) win.webContents.send('app:change', sessions)
  })
  smtc.start()
  app.on('before-quit', () => smtc.stop())
  ipcMain.handle('app:send', (event, target: unknown, cmd: unknown) => {
    if (!fromMain(event)) return Promise.reject(new Error('No permitido'))
    const v = validateAppSend(target, cmd)
    return v.ok ? smtc.send(v.app, v.cmd) : Promise.reject(new Error(v.error))
  })
  ipcMain.handle('app:seek', (event, target: unknown, positionMs: unknown) => {
    if (!fromMain(event)) return Promise.reject(new Error('No permitido'))
    const v = validateAppSeek(target, positionMs)
    return v.ok ? smtc.seek(v.app, v.positionMs) : Promise.reject(new Error(v.error))
  })
  ipcMain.handle('app:sessions', (event) => (fromMain(event) ? smtc.getSessions() : []))
  ipcMain.handle('app:available', (event) => fromMain(event) && smtc.available)

  // ---- Spotify: login PKCE (loopback 127.0.0.1:8888), listas y abrir temas en la app ----
  // Tokens cifrados con safeStorage en userData; el Client ID en los ajustes. Nunca se loguean.
  const spotifyAuth = new SpotifyAuth({
    fetch: (input, init) => fetch(input, init),
    openExternal: (url) => shell.openExternal(url),
    store: createTokenStore(join(app.getPath('userData'), 'spotify-tokens.bin'), safeStorage)
  })
  const spotifyClientId = (): string => {
    const id = settings.get().spotifyClientId
    return isClientId(id) ? id : ''
  }
  // La API solo usa tokens del Client ID actual (si el usuario lo cambió, hay que reconectar).
  const spotifyApi = new SpotifyApi({
    fetch: (input, init) => fetch(input, init),
    auth: {
      getToken: async () => {
        const clientId = spotifyClientId()
        return clientId ? spotifyAuth.getToken(clientId) : null
      },
      refresh: () => spotifyAuth.refresh()
    }
  })
  ipcMain.handle(
    'spotify:status',
    dlCall(async () => {
      const clientId = spotifyClientId()
      // Sin red: solo se mira si hay tokens guardados de ese Client ID (no se refresca aquí).
      const connected = clientId !== '' && spotifyAuth.connectedFor(clientId)
      // Sin cifrado disponible los tokens viven solo en memoria (ver tokenStore).
      return { clientId, connected, persistent: safeStorage.isEncryptionAvailable() }
    })
  )
  ipcMain.handle(
    'spotify:set-client-id',
    dlCall((clientId: unknown) => {
      if (clientId !== '' && !isClientId(clientId)) throw new Error('El Client ID de Spotify son 32 letras y números')
      const value = clientId === '' ? undefined : (clientId as string)
      // Un login en curso era con el Client ID anterior (o el mismo): se cancela siempre.
      void spotifyAuth.abortLogin()
      if (value !== spotifyClientId()) spotifyAuth.logout()
      settings.update({ spotifyClientId: value })
    })
  )
  ipcMain.handle(
    'spotify:login',
    dlCall(() => {
      const clientId = spotifyClientId()
      if (!clientId) throw new Error('Primero pega y guarda tu Client ID de Spotify')
      return spotifyAuth.login(clientId)
    })
  )
  ipcMain.handle('spotify:logout', dlCall(() => spotifyAuth.logout()))
  app.on('before-quit', () => void spotifyAuth.dispose())
  ipcMain.handle('spotify:playlists', dlCall(() => spotifyApi.playlists()))
  ipcMain.handle(
    'spotify:tracks',
    dlCall((id: unknown) => {
      if (id === LIKED_ID) return spotifyApi.liked()
      if (!isPlaylistId(id)) throw new Error('Lista de Spotify no válida')
      return spotifyApi.tracks(id)
    })
  )
  ipcMain.handle(
    'spotify:play',
    dlCall(async (id: unknown) => {
      const uri = trackUri(typeof id === 'string' ? id : '') // lanza si el id no es [A-Za-z0-9]{22}
      try {
        await shell.openExternal(uri)
      } catch {
        throw new Error('No se pudo abrir Spotify; ¿está instalada la app de escritorio?')
      }
    })
  )

  // ---- Control remoto para Yakumo Deck: HTTP solo en 127.0.0.1 + clave aleatoria ----
  // El renderer informa el estado (`remote:state`) y ejecuta las órdenes (`remote:cmd`).
  let remoteState: RemoteState = { ...EMPTY_REMOTE_STATE }
  ipcMain.on('remote:state', (event, state: unknown) => {
    if (fromMain(event)) remoteState = sanitizeRemoteState(state)
  })
  startRemoteServer({
    dispatch: (action) => {
      if (!win.isDestroyed()) win.webContents.send('remote:cmd', action)
    },
    getState: () => remoteState,
    infoFile: join(app.getPath('userData'), 'remote.json')
  })
    .then((remote) => {
      win.on('closed', () => void remote.close())
    })
    .catch((error: unknown) => console.error('No se pudo iniciar el control remoto', error))

  attachDiagnostics(win, join(app.getPath('userData'), 'logs', 'monitors.log'))
})
app.on('window-all-closed', () => app.quit())
