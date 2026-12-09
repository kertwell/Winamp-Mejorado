import { describe, expect, it } from 'vitest'
import { buildYtDlpArgs, isVideoId, parseProgressLine, ytDlpErrorMessage } from './download'

const base = { videoId: 'dQw4w9WgXcQ', outDir: 'C:\\Música\\Winap-Mejorado', binDir: 'C:\\bin', tempDir: 'C:\\ud\\dl-tmp\\dQw4w9WgXcQ-mp3' }

describe('buildYtDlpArgs', () => {
  it('mp3: extrae audio con metadatos y termina en la URL', () => {
    const a = buildYtDlpArgs({ ...base, format: 'mp3' })
    expect(a).toContain('-x')
    expect(a.join(' ')).toContain('--audio-format mp3')
    expect(a.join(' ')).toContain('--audio-quality 0')
    for (const f of ['--embed-metadata', '--no-playlist', '--no-cache-dir', '--no-warnings', '--windows-filenames', '--newline', '--no-simulate', '--progress'])
      expect(a).toContain(f)
    expect(a.join(' ')).toContain('--ffmpeg-location C:\\bin')
    expect(a.join(' ')).toContain('--encoding utf-8')
    expect(a.join(' ')).toContain('--print after_move:filepath')
    expect(a[a.indexOf('-o') + 1]).toBe('%(title).150B.%(ext)s')
    expect(a.join(' ')).toContain('-P home:C:\\Música\\Winap-Mejorado')
    expect(a.join(' ')).toContain('-P temp:C:\\ud\\dl-tmp\\dQw4w9WgXcQ-mp3')
    expect(a[a.length - 1]).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })
  it('mp4: formato de video y merge a mp4, sin -x', () => {
    const a = buildYtDlpArgs({ ...base, format: 'mp4' })
    expect(a[a.indexOf('-f') + 1]).toBe('bestvideo[ext=mp4]+bestaudio[ext=m4a]/best[ext=mp4]/best')
    expect(a.join(' ')).toContain('--merge-output-format mp4')
    expect(a).not.toContain('-x')
    expect(a).toContain('--no-playlist')
    expect(a[a.length - 1]).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ')
  })
})

describe('isVideoId', () => {
  it('acepta 11 caracteres válidos', () => expect(isVideoId('dQw4w9WgXcQ')).toBe(true))
  it.each(['', 'abcdefghij', 'abcdefghijkl', '../x', 'abc def ghi', 'abcdefghi!!'])('rechaza %j', (v) =>
    expect(isVideoId(v)).toBe(false)
  )
  it('rechaza no-strings', () => {
    for (const v of [null, undefined, 12345678901, {}, ['dQw4w9WgXcQ']]) expect(isVideoId(v)).toBe(false)
  })
})

describe('parseProgressLine', () => {
  it('porcentaje', () =>
    expect(parseProgressLine('[download]  42.3% of 3.50MiB at 1.2MiB/s ETA 00:02')).toEqual({ kind: 'percent', percent: 42.3 }))
  it('convirtiendo', () => {
    expect(parseProgressLine('[ExtractAudio] Destination: x.mp3')).toEqual({ kind: 'converting' })
    expect(parseProgressLine('[Merger] Merging formats into "x.mp4"')).toEqual({ kind: 'converting' })
    expect(parseProgressLine('[VideoConvertor] Converting')).toEqual({ kind: 'converting' })
  })
  it('ruta final', () => {
    expect(parseProgressLine('C:\\Música\\Winap-Mejorado\\Tema.mp3')).toEqual({ kind: 'file', path: 'C:\\Música\\Winap-Mejorado\\Tema.mp3' })
    expect(parseProgressLine('D:\\a\\b.mp4\r')).toEqual({ kind: 'file', path: 'D:\\a\\b.mp4' })
  })
  it('basura -> null', () => {
    expect(parseProgressLine('basura')).toBeNull()
    expect(parseProgressLine('')).toBeNull()
    expect(parseProgressLine('relativa\\x.mp3')).toBeNull()
  })
})

describe('ytDlpErrorMessage', () => {
  it('traduce casos conocidos a mensajes distintos', () => {
    const msgs = [
      ytDlpErrorMessage('ERROR: [youtube] x: Video unavailable', 1),
      ytDlpErrorMessage('ERROR: [youtube] x: Private video. Sign in', 1),
      ytDlpErrorMessage('ERROR: unable: HTTP Error 403: Forbidden', 1),
      ytDlpErrorMessage('ERROR: Unable to download webpage: getaddrinfo failed', 1),
      ytDlpErrorMessage('ERROR: Sign in to confirm your age', 1),
      ytDlpErrorMessage('ERROR: ffmpeg not found', 1),
      ytDlpErrorMessage("ERROR: [youtube] x: Sign in to confirm you're not a bot", 1),
      ytDlpErrorMessage('ERROR: [youtube] x: Requested format is not available', 1)
    ]
    expect(new Set(msgs).size).toBe(8)
    for (const m of msgs) expect(m).not.toMatch(/ERROR:/)
  })
  it('sin coincidencia devuelve la línea ERROR:', () =>
    expect(ytDlpErrorMessage('x\nERROR: algo raro\n', 1)).toBe('ERROR: algo raro'))
  it('sin ERROR: usa el código', () => {
    expect(ytDlpErrorMessage('', 2)).toBe('yt-dlp terminó con código 2')
    expect(ytDlpErrorMessage('', null)).toBe('yt-dlp terminó con código null')
  })
})
