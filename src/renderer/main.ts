import Webamp from 'webamp'
import './styles.css'
import { disableWebampDrag, startFit } from './fit'
import type { LibraryResult } from '@shared/types'
import { mediaUrl, titleFromPath } from '@shared/audio'
import { createPlaylistSaver, sanitizePaths, sanitizeYtTracks, splitPlaylistEntries } from '@shared/playlist'
import { restoredTracks } from './restoreList'
import { installDropTarget, showNotice } from './localFiles'
import { AddMenu } from './ui/AddMenu'
import { installRemoteTransport } from './remoteTransport'
import { installAutoDouble } from './autoDouble'
import { installPlayFirst, playOrStartFirst } from './playFirst'
import { installMenuDismiss } from './menuDismiss'
import { SkinDialog } from './ui/SkinDialog'
import { YouTubeDialog } from './ui/YouTubeDialog'
import { addYouTube } from './youtubeAdd'
import { installYouTubeMedia, type YouTubeMediaHandle } from './youtubeMedia'
import { installYouTubeEq, type YouTubeEqHandle } from './youtubeEq'
import { installMonoMode } from './monoMode'
import { createSourceFeed, installVideoToggle } from './videoToggle'
import { installRemote } from './remote'
import { DownloadDialog } from './ui/DownloadDialog'
import { YtPlaylistDialog } from './ui/YtPlaylistDialog'
import { AppsDialog } from './ui/AppsDialog'
import { createDownloadNotices } from './downloadNotices'
import { installDownloadButtons } from './downloadButtons'
import { isEditableTarget } from './videoToggle'
import { SpotifyDialog } from './ui/SpotifyDialog'
import { installSpotifyMedia } from './spotifyMedia'
import { addSpotify } from './spotifyAdd'

async function skinIsAvailable(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(10_000) })).ok
  } catch {
    return false
  }
}

async function main(): Promise<void> {
  if (!Webamp.browserIsSupported()) {
    document.body.textContent = 'Webamp no es compatible con este entorno.'
    window.api.fitWindow({ width: 275, height: 116 })
    return
  }
  const stage = document.getElementById('stage')!
  disableWebampDrag()
  const settings = await window.api.getSettings()
  // Webamp se queda esperando para siempre si la skin inicial no carga (p. ej. sin conexión y
  // sin copia en la caché), así que se comprueba antes; si falla arranca con la skin por defecto.
  const initialSkin = settings.skinUrl && (await skinIsAvailable(settings.skinUrl)) ? settings.skinUrl : undefined
  const webamp = new Webamp({
    enableHotkeys: true,
    ...(initialSkin ? { initialSkin: { url: initialSkin } } : {})
  })
  webamp.onWillClose((cancel) => {
    cancel()
    window.api.windowControl('close')
  })
  webamp.onMinimize(() => window.api.windowControl('minimize'))
  // Las entradas yt:// suenan en la ventana oculta de YouTube; el resto sigue por el audio de
  // Webamp (EQ y visualizador). Los fallos se avisan con el mismo aviso breve de la lista.
  // Si falla (otra versión de Webamp), la app y la música local siguen funcionando.
  // Interruptor VIDEO: recibe del enrutado de YouTube el origen activo y si el tema tiene video.
  const videoFeed = createSourceFeed()
  let ytMedia: YouTubeMediaHandle | undefined
  try {
    ytMedia = installYouTubeMedia(webamp, showNotice, videoFeed.push)
  } catch (error) {
    console.error('No se pudo integrar YouTube', error)
    showNotice(`YouTube no disponible: ${error instanceof Error ? error.message : String(error)}`)
  }
  // Ecualizador, balance y mono de Webamp también para YouTube (el audio local ya lo procesa
  // Webamp). Spotify y Apple Music suenan en sus apps de escritorio: ahí no se puede.
  let monoOn = settings.monoMode === true
  let ytEq: YouTubeEqHandle | undefined
  try {
    ytEq = installYouTubeEq(webamp.store, (eq) => window.api.ytSetEq(eq), { mono: () => monoOn })
  } catch (error) {
    console.error('No se pudo conectar el ecualizador a YouTube', error)
  }
  // Entradas spotify:// (spotify-remote): reproducir una = abrirla en la app de escritorio de
  // Spotify; Webamp no carga la URL y queda en STOP. Envuelve la Media ya envuelta por YouTube.
  try {
    installSpotifyMedia(webamp, {
      play: (id) => window.api.spotifyPlay(id),
      notify: showNotice,
      // Sale de YouTube del todo (no solo "stop"): sin vigilantes ni avances tardíos.
      ...(ytMedia ? { silence: ytMedia.leave } : {})
    })
  } catch (error) {
    console.error('No se pudo integrar Spotify', error)
  }
  // renderInto: Webamp se posiciona dentro de #stage (no del documento).
  await webamp.renderInto(stage)

  // Modo mono: clic en "mono"/"stereo" del indicador de la ventana principal (ver monoMode.ts).
  try {
    installMonoMode({
      webamp,
      initial: monoOn,
      save: (on) => void window.api.setMonoMode(on).catch((error: unknown) => console.error('No se pudo guardar el modo mono', error)),
      onChange: (on) => {
        monoOn = on
        ytEq?.refresh()
      },
      notify: showNotice
    })
  } catch (error) {
    console.error('No se pudo instalar el modo mono', error)
  }

  // Selector de skins propio. Ctrl+K lo abre/cierra; ademas hay un boton discreto (aparece al
  // pasar el raton) sobre la barra de titulo de la ventana principal.
  // Importar un .wsz local y aplicarlo: lo usan el diálogo y el arrastre de un .wsz a la ventana.
  const importSkin = async (file: File): Promise<void> => {
    const url = await window.api.importSkinFile(await file.arrayBuffer())
    webamp.setSkinFromUrl(url)
    skinDialog.setCurrent(url)
    await window.api.setSkin(url)
  }
  const skinDialog = new SkinDialog(
    {
      apply: (url) => {
        webamp.setSkinFromUrl(url)
        void window.api.setSkin(url)
      },
      reset: () => {
        webamp.store.dispatch({ type: 'LOAD_DEFAULT_SKIN' })
        void window.api.setSkin(undefined)
      },
      importFile: (file) => importSkin(file),
      search: (query) => window.api.searchSkins(query),
      setMinSize: (size) => window.api.setMinContentSize(size)
    },
    initialSkin
  )
  const skinsButton = document.createElement('button')
  skinsButton.id = 'skins-button'
  skinsButton.textContent = 'SKINS'
  skinsButton.title = 'Elegir skin (Ctrl+K)'
  // Los diálogos propios son excluyentes: el tamaño mínimo temporal de la ventana no se cuenta
  // por referencias, así que con el diálogo de YouTube abierto Ctrl+K (y el botón) no hacen nada,
  // y abrir YouTube cierra antes el de skins.
  const toggleSkins = (): void => {
    if (!youtubeDialog.isOpen && !downloadDialog.isOpen && !appsDialog.isOpen && !spotifyDialog.isOpen && !ytPlaylistDialog.isOpen) skinDialog.toggle()
  }
  skinsButton.addEventListener('click', toggleSkins)
  document.body.append(skinsButton)
  window.addEventListener(
    'keydown',
    (event) => {
      if (event.ctrlKey && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'k') {
        event.preventDefault()
        event.stopPropagation()
        toggleSkins()
      }
    },
    true
  )

  // Diálogo de descargas (excluyente con los demás por el tamaño mínimo temporal de la ventana).
  const downloadsButton = document.createElement('button')
  downloadsButton.id = 'downloads-button'
  downloadsButton.type = 'button'
  downloadsButton.textContent = 'DESCARGAS'
  downloadsButton.setAttribute('aria-label', 'Descargas')
  const refreshDownloadsButton = (open: boolean): void => {
    downloadsButton.setAttribute('aria-pressed', String(open))
    downloadsButton.classList.toggle('on', open)
    downloadsButton.title = `Descargas (Ctrl+Shift+L)`
  }
  let downloadButtons: ReturnType<typeof installDownloadButtons> | undefined
  const downloadDialog = new DownloadDialog(window.api, refreshDownloadsButton, () => downloadButtons?.forgetFinished())
  refreshDownloadsButton(false)
  const toggleDownloads = (): void => {
    if (skinDialog.isOpen || youtubeDialog.isOpen || appsDialog.isOpen || spotifyDialog.isOpen || ytPlaylistDialog.isOpen) return
    downloadDialog.toggle()
  }
  downloadsButton.addEventListener('click', toggleDownloads)
  document.body.append(downloadsButton)
  window.addEventListener(
    'keydown',
    (event) => {
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'l') return
      if (isEditableTarget(event.target as HTMLInputElement | null)) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) toggleDownloads()
    },
    true
  )

  // Diálogo de apps (Spotify / Apple Music de escritorio): también excluyente con los demás.
  const appsButton = document.createElement('button')
  appsButton.id = 'apps-button'
  appsButton.type = 'button'
  appsButton.textContent = 'APPS'
  appsButton.setAttribute('aria-label', 'Apps (Spotify y Apple Music)')
  const refreshAppsButton = (open: boolean): void => {
    appsButton.setAttribute('aria-pressed', String(open))
    appsButton.classList.toggle('on', open)
    appsButton.title = 'Spotify / Apple Music (Ctrl+Shift+A)'
  }
  const appsDialog = new AppsDialog(window.api, refreshAppsButton)
  refreshAppsButton(false)
  const toggleApps = (): void => {
    if (skinDialog.isOpen || youtubeDialog.isOpen || downloadDialog.isOpen || spotifyDialog.isOpen || ytPlaylistDialog.isOpen) return
    appsDialog.toggle()
  }
  appsButton.addEventListener('click', toggleApps)
  document.body.append(appsButton)

  // Diálogo de Spotify (listas → entradas spotify-remote al final): junto a APPS, excluyente.
  const spotifyButton = document.createElement('button')
  spotifyButton.id = 'spotify-button'
  spotifyButton.type = 'button'
  spotifyButton.textContent = 'SPOTIFY'
  spotifyButton.title = 'Listas de Spotify'
  spotifyButton.setAttribute('aria-label', 'Listas de Spotify')
  const spotifyDialog = new SpotifyDialog({ add: (tracks) => addSpotify(webamp, tracks) }, window.api, (open) => {
    spotifyButton.setAttribute('aria-pressed', String(open))
    spotifyButton.classList.toggle('on', open)
  })
  spotifyButton.setAttribute('aria-pressed', 'false')
  spotifyButton.addEventListener('click', () => {
    if (skinDialog.isOpen || youtubeDialog.isOpen || downloadDialog.isOpen || appsDialog.isOpen || ytPlaylistDialog.isOpen) return
    spotifyDialog.toggle()
  })
  document.body.append(spotifyButton)
  window.addEventListener(
    'keydown',
    (event) => {
      if (!event.ctrlKey || !event.shiftKey || event.altKey || event.metaKey || event.key.toLowerCase() !== 'a') return
      if (isEditableTarget(event.target as HTMLInputElement | null)) return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) toggleApps()
    },
    true
  )

  // Anterior/play/pausa/stop/siguiente de la ventana principal controlan Spotify o Apple Music
  // cuando una de esas apps está sonando y Webamp no reproduce su propio audio.
  installRemoteTransport({ webamp, api: window.api, notify: showNotice })
  // Play sin pista seleccionada: empieza por la primera de la lista (también vale para el remoto).
  installPlayFirst(webamp)
  installMenuDismiss()

  // Lista ancha → ventana principal y ecualizador en tamaño doble (sin hueco negro a su derecha).
  installAutoDouble(webamp)

  // Clic en la ventana de video: alterna play/pausa con los controles de Winamp.
  window.api.onYtVideoClick(() => {
    if (webamp.getMediaStatus() === 'PLAYING') webamp.pause()
    else playOrStartFirst(webamp)
  })

  installVideoToggle({
    notify: showNotice,
    initial: settings.videoMode === true,
    save: (on) => void window.api.setVideoMode(on).catch((error: unknown) => console.error('No se pudo guardar el modo video', error)),
    show: () => window.api.ytVideoShow(),
    hide: () => window.api.ytVideoHide(),
    onVisible: (cb) => window.api.onYtVideoVisible(cb),
    feed: videoFeed
  })

  // Música local: se agrega al final de la lista con URLs media:// (estables, con Range), sin
  // reproducir ni reemplazar. Webamp da un id nuevo a cada pista, así que repetir un archivo
  // crea una entrada más (no hay choque de ids).
  const addLocal = ({ paths, truncated }: LibraryResult): void => {
    webamp.appendTracks(paths.map((path) => ({ url: mediaUrl(path), metaData: { artist: '', title: titleFromPath(path) } })))
    if (truncated) showNotice(`Se agregaron ${paths.length} pistas; se omitió el resto`)
  }
  // YouTube: el diálogo agrega al final (sin reproducir ni reemplazar) con yt://<id>.
  const youtubeDialog = new YouTubeDialog({
    resolveLink: (url) => window.api.ytResolveLink(url),
    search: (query) => window.api.ytSearch(query),
    userPlaylists: () => window.api.ytUserPlaylists(),
    collectionTracks: (id) => window.api.ytCollectionTracks(id),
    likedTracks: () => window.api.ytLikedTracks(),
    accountStatus: () => window.api.ytAccountStatus(),
    login: () => window.api.ytLogin(),
    importCookies: (text) => window.api.ytImportCookies(text),
    logout: () => window.api.ytLogout(),
    add: (tracks) => addYouTube(webamp, tracks),
    notify: showNotice,
    setMinSize: (size) => window.api.setMinContentSize(size)
  })
  // Selector "A lista de YouTube…" del menú ↓ de cada tema yt:// (excluyente con los demás diálogos).
  const ytPlaylistDialog = new YtPlaylistDialog({
    userPlaylists: () => window.api.ytUserPlaylists(),
    accountStatus: () => window.api.ytAccountStatus(),
    addToPlaylist: (playlistId, videoId) => window.api.ytAddToPlaylist(playlistId, videoId),
    notify: showNotice,
    setMinSize: (size) => window.api.setMinContentSize(size)
  })
  new AddMenu({
    pickFiles: () => window.api.pickFiles(),
    pickFolder: () => window.api.pickFolder(),
    add: addLocal,
    openYouTube: () => {
      skinDialog.close()
      downloadDialog.close()
      appsDialog.close()
      spotifyDialog.close()
      ytPlaylistDialog.close()
      youtubeDialog.open()
    },
    // Los botones de arriba quedan ocultos: se usan desde +ADD (y con sus atajos de teclado).
    extras: [
      { label: 'Spotify…', buttonId: 'spotify-button' },
      { label: 'Apps (Spotify/Apple)…', buttonId: 'apps-button' },
      { label: 'Descargas…', buttonId: 'downloads-button' },
      { label: 'Skins…', buttonId: 'skins-button' },
      { label: 'Video', buttonId: 'video-button' }
    ]
  })
  // Botón de descarga por tema yt:// (si falla, la lista sigue igual). Los errores de dlStart se avisan.
  try {
    downloadButtons = installDownloadButtons(webamp, (videoId, title, format) => {
      window.api.dlStart(videoId, title, format).catch((error: unknown) => showNotice(error instanceof Error ? error.message : String(error)))
    }, (videoId, title) => {
      if (skinDialog.isOpen || youtubeDialog.isOpen || downloadDialog.isOpen || appsDialog.isOpen || spotifyDialog.isOpen) return
      ytPlaylistDialog.open(videoId, title)
    }, (videoId) => {
      window.api.ytLike(videoId).then(() => showNotice('Me gusta enviado a YouTube'), (error: unknown) => showNotice(error instanceof Error ? error.message : String(error)))
    })
  } catch (error) {
    console.error('No se pudo instalar el botón de descarga', error)
  }
  window.api.onDlChange(createDownloadNotices(showNotice))
  installDropTarget(addLocal, (file) => void importSkin(file))

  // Lista persistente. El guardado queda cerrado (`markReady`) hasta terminar de restaurar: la
  // lista de Webamp arranca vacía y, sin esa compuerta, pisaría la guardada. Solo se guardan las
  // pistas media:// (las blob:/http no sobreviven a un reinicio y se omiten al guardar). Si la
  // restauración falla (error de IPC) no se guarda nada en esta sesión, para no perder la lista.
  const saver = createPlaylistSaver({
    save: (entries, ytTracks) => window.api.savePlaylist(entries, ytTracks).catch((error: unknown) => console.error('No se pudo guardar la lista', error)),
    // beforeunload: sendSync garantiza que el mensaje sale antes de destruir la página.
    saveSync: (entries, ytTracks) => window.api.savePlaylistSync(entries, ytTracks)
  })
  let lastTracks: unknown
  webamp.store.subscribe(() => {
    // El selector de Webamp devuelve el mismo array mientras la lista no cambia: evita recorrer
    // miles de pistas en cada tick de reproducción.
    const tracks = webamp.getPlaylistTracks()
    if (tracks === lastTracks) return
    lastTracks = tracks
    saver.change(tracks)
  })
  // Descarga de la página (cerrar ventana): se guarda lo pendiente de forma síncrona.
  const flushNow = (): void => saver.flush()
  window.addEventListener('beforeunload', flushNow)
  window.addEventListener('pagehide', flushNow)
  try {
    // Se limpia entrada por entrada: un ajuste corrupto o editado a mano no borra toda la lista.
    const saved = sanitizePaths(settings.playlist) ?? []
    const savedYt = sanitizeYtTracks(settings.ytTracks, saved)
    if (saved.length > 0) {
      // Solo las rutas locales se comprueban en disco; yt:// no es un archivo.
      const { missing } = await window.api.existingPaths(splitPlaylistEntries(saved).local)
      // Una sola pasada con toda la lista en su orden original (local y YouTube intercalados);
      // appendTracks añade de forma síncrona y sin reproducir.
      const tracks = restoredTracks(saved, new Set(missing), savedYt)
      if (tracks.length > 0) webamp.appendTracks(tracks)
      if (missing.length > 0) {
        showNotice(`${missing.length} ${missing.length === 1 ? 'archivo ya no existe y se omitió' : 'archivos ya no existen y se omitieron'}`)
      }
    }
    // Si el ajuste tenía basura (entradas o metadatos inválidos), se declara "nada guardado" para
    // que el cambio siguiente reescriba la versión limpia.
    const clean = JSON.stringify(settings.playlist ?? []) === JSON.stringify(saved) && JSON.stringify(settings.ytTracks ?? {}) === JSON.stringify(savedYt)
    saver.markReady(clean ? saved : [], clean ? savedYt : {})
    // Si había faltantes (o entradas inválidas), la lista restaurada difiere de la guardada: se
    // poda (con debounce).
    saver.change(webamp.getPlaylistTracks())
  } catch (error) {
    console.error('No se pudo restaurar la lista', error)
  }

  // Control remoto (Yakumo Deck): si falla, el reproductor sigue igual.
  try {
    installRemote(webamp)
  } catch (error) {
    console.error('No se pudo instalar el control remoto', error)
  }

  startFit(stage, {
    onSize: (size) => window.api.fitWindow(size),
    // Principal, ecualizador y lista forman un bloque sin huecos: al cerrar/abrir/enrollar
    // una ventana se reapilan (Webamp no lo hace por sí solo).
    onRestack: (positions) => webamp.store.dispatch({ type: 'UPDATE_WINDOW_POSITIONS', positions })
  })
}

main().catch((error: unknown) => {
  // Sin esto la ventana (show: false) quedaría oculta para siempre.
  console.error('Error al iniciar Webamp', error)
  document.body.style.color = '#0f0'
  document.body.style.font = '11px sans-serif'
  document.body.textContent = `Error al iniciar: ${error instanceof Error ? error.message : String(error)}`
  try {
    window.api.fitWindow({ width: 275, height: 116 })
  } catch {
    // Si el preload falló, el proceso principal la mostrará por su temporizador.
  }
})
