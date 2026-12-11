import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { Api, YtPlayerState } from '@shared/types'
import type { DownloadJob } from '@shared/download'
import type { AppSession } from '@shared/appRemote'

/** Cuántos `onYtState` hay activos en esta página. */
let ytSubscribers = 0

/** Electron antepone "Error invoking remote method '…': Error: " al rechazo; se quita para mostrar el mensaje tal cual. */
const invokeClean = async <T>(channel: string, ...args: unknown[]): Promise<T> => {
  try {
    return (await ipcRenderer.invoke(channel, ...args)) as T
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(message.replace(/^Error invoking remote method '[^']*':\s*(?:Error:\s*)?/, ''))
  }
}

const api: Api = {
  fitWindow: (size) => ipcRenderer.send('window:fit', { width: size.width, height: size.height }),
  windowControl: (action) => ipcRenderer.send('window:control', action),
  setMinContentSize: (size) =>
    ipcRenderer.send('window:min-size', size == null ? null : { width: size.width, height: size.height }),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSkin: (url) => ipcRenderer.invoke('settings:set-skin', url),
  setVideoMode: (on) => ipcRenderer.invoke('settings:set-video-mode', on),
  setMonoMode: (on) => ipcRenderer.invoke('settings:set-mono-mode', on),
  searchSkins: (query) => ipcRenderer.invoke('skins:search', query),
  importSkinFile: (data) => ipcRenderer.invoke('skins:import', data),
  pickFiles: () => ipcRenderer.invoke('library:pick-files'),
  pickFolder: () => ipcRenderer.invoke('library:pick-folder'),
  expandPaths: (paths) => ipcRenderer.invoke('library:expand', paths),
  savePlaylist: (entries, ytTracks) => ipcRenderer.invoke('playlist:save', entries, ytTracks),
  savePlaylistSync: (entries, ytTracks) => {
    ipcRenderer.sendSync('playlist:save-sync', entries, ytTracks)
  },
  existingPaths: (paths) => ipcRenderer.invoke('playlist:existing', paths),
  pathForDroppedFile: (file) => webUtils.getPathForFile(file),
  ytLoad: (videoId, autoPlay) => ipcRenderer.invoke('yt:load', videoId, autoPlay),
  ytPlay: () => ipcRenderer.invoke('yt:play'),
  ytPause: () => ipcRenderer.invoke('yt:pause'),
  ytStop: () => ipcRenderer.invoke('yt:stop'),
  ytSeek: (positionMs) => ipcRenderer.invoke('yt:seek', positionMs),
  ytSetVolume: (volume) => ipcRenderer.invoke('yt:set-volume', volume),
  ytSetEq: (eq) =>
    ipcRenderer.invoke('yt:set-eq', { on: eq.on, preamp: eq.preamp, bands: [...eq.bands], balance: eq.balance, mono: eq.mono }),
  onYtState: (cb) => {
    const listener = (_event: IpcRendererEvent, state: YtPlayerState): void => cb(state)
    ipcRenderer.on('yt:state', listener)
    // El proceso principal sondea solo mientras haya algún suscriptor.
    if (++ytSubscribers === 1) ipcRenderer.send('yt:subscribe', true)
    let active = true
    return () => {
      if (!active) return
      active = false
      ipcRenderer.removeListener('yt:state', listener)
      if (--ytSubscribers === 0) ipcRenderer.send('yt:subscribe', false)
    }
  },
  ytSetVideoTitle: (title) => invokeClean('yt:set-video-title', title),
  ytVideoShow: () => invokeClean('yt:video-show'),
  ytVideoHide: () => invokeClean('yt:video-hide'),
  onYtVideoClick: (cb) => {
    const listener = (): void => cb()
    ipcRenderer.on('yt:video-click', listener)
    return () => ipcRenderer.removeListener('yt:video-click', listener)
  },
  onYtVideoVisible: (cb) => {
    const listener = (_event: IpcRendererEvent, visible: unknown): void => cb(visible === true)
    ipcRenderer.on('yt:video-visible', listener)
    return () => ipcRenderer.removeListener('yt:video-visible', listener)
  },
  ytResolveLink: (url) => invokeClean('yt:resolve-link', url),
  ytSearch: (query) => invokeClean('yt:search', query),
  ytUserPlaylists: () => invokeClean('yt:user-playlists'),
  ytAddToPlaylist: (playlistId, videoId) => invokeClean('yt:add-to-playlist', playlistId, videoId),
  ytLike: (videoId) => invokeClean('yt:like', videoId),
  ytCollectionTracks: (id) => invokeClean('yt:collection-tracks', id),
  ytLikedTracks: () => invokeClean('yt:liked-tracks'),
  ytAccountStatus: () => invokeClean('yt:account-status'),
  ytLogin: () => invokeClean('yt:login'),
  ytImportCookies: (text) => invokeClean('yt:import-cookies', text),
  ytLogout: () => invokeClean('yt:logout'),
  dlStart: (videoId, title, format) => invokeClean('dl:start', videoId, title, format),
  dlCancel: (id) => invokeClean('dl:cancel', id),
  dlList: () => invokeClean('dl:list'),
  dlClearFinished: () => invokeClean('dl:clear'),
  onDlChange: (cb) => {
    const listener = (_event: IpcRendererEvent, job: DownloadJob): void => cb(job)
    ipcRenderer.on('dl:change', listener)
    return () => ipcRenderer.removeListener('dl:change', listener)
  },
  dlGetDir: () => invokeClean('dl:get-dir'),
  dlPickDir: () => invokeClean('dl:pick-dir'),
  dlOpenDir: () => invokeClean('dl:open-dir'),
  dlUpdateTool: () => invokeClean('dl:update-tool'),
  appSend: (app, cmd) => invokeClean('app:send', app, cmd),
  appSeek: (app, positionMs) => invokeClean('app:seek', app, positionMs),
  appSessions: () => invokeClean('app:sessions'),
  appAvailable: () => invokeClean('app:available'),
  onAppChange: (cb) => {
    const listener = (_event: IpcRendererEvent, sessions: AppSession[]): void => cb(sessions)
    ipcRenderer.on('app:change', listener)
    return () => ipcRenderer.removeListener('app:change', listener)
  },
  spotifyStatus: () => invokeClean('spotify:status'),
  spotifySetClientId: (clientId) => invokeClean('spotify:set-client-id', clientId),
  spotifyLogin: () => invokeClean('spotify:login'),
  spotifyLogout: () => invokeClean('spotify:logout'),
  spotifyPlaylists: () => invokeClean('spotify:playlists'),
  spotifyTracks: (playlistId) => invokeClean('spotify:tracks', playlistId),
  spotifyPlay: (trackId) => invokeClean('spotify:play', trackId),
  onRemoteCommand: (cb) => {
    const listener = (_event: IpcRendererEvent, action: unknown): void => {
      if (typeof action === 'string') cb(action)
    }
    ipcRenderer.on('remote:cmd', listener)
    return () => ipcRenderer.removeListener('remote:cmd', listener)
  },
  sendRemoteState: (state) => ipcRenderer.send('remote:state', state)
}

contextBridge.exposeInMainWorld('api', api)
