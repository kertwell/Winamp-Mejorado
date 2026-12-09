// Puente SMTC para Winap-Mejorado: controla Spotify y Apple Music (solo transporte, sin audio).
//
// Protocolo (un objeto JSON por línea):
//   stdin  <- {"id":1,"cmd":"play|pause|toggle|next|previous|stop|list","target":"spotify|applemusic"}
//   stdin  <- {"id":2,"cmd":"seek","target":"applemusic","positionMs":1000}
//   stdout -> {"type":"result","id":1,"ok":true,"error":null}
//   stdout -> {"type":"sessions","sessions":[{appId,title,artist,album,isPlaying,positionMs,durationMs,canSeek}]}
//             (al cambiar y cada segundo). Sin miniaturas.

using System.Text.Json;
using System.Text.Json.Serialization;
using Windows.Media.Control;
using MediaManager = Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager;
using MediaSession = Windows.Media.Control.GlobalSystemMediaTransportControlsSession;

var jsonOptions = new JsonSerializerOptions
{
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
};
var stdoutLock = new object();

void Emit(object message)
{
    var line = JsonSerializer.Serialize(message, jsonOptions);
    lock (stdoutLock)
    {
        Console.Out.WriteLine(line);
        Console.Out.Flush();
    }
}

// Los diagnósticos van a stderr para no ensuciar el JSON de stdout.
static bool LogError(Exception error)
{
    // RPC_E_WRONG_THREAD es transitorio con las sesiones WinRT y lo reintenta quien llama.
    const int RpcWrongThread = unchecked((int)0x8001010E);
    if (error.HResult != RpcWrongThread)
    {
        Console.Error.WriteLine($"{error.GetType().Name}: {error.Message}");
    }
    return true;
}

var manager = await MediaManager.RequestAsync();

static bool IsKnownApp(MediaSession session) => Matches(session, "spotify") || Matches(session, "applemusic");

static bool Matches(MediaSession session, string target)
{
    var id = session.SourceAppUserModelId;
    return target switch
    {
        "spotify" => id.Contains("Spotify", StringComparison.OrdinalIgnoreCase),
        "applemusic" => id.Contains("AppleMusic", StringComparison.OrdinalIgnoreCase)
                     || id.Contains("Apple Music", StringComparison.OrdinalIgnoreCase)
                     || id.Contains("iTunes", StringComparison.OrdinalIgnoreCase),
        _ => false,
    };
}

async Task<object?> DescribeSession(MediaSession session)
{
    try
    {
        var props = await session.TryGetMediaPropertiesAsync();
        var playback = session.GetPlaybackInfo();
        var timeline = session.GetTimelineProperties();
        var isPlaying = playback.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;

        // Las apps refrescan la línea de tiempo de vez en cuando: se extrapola mientras suena.
        var position = timeline.Position;
        if (isPlaying && timeline.LastUpdatedTime > DateTimeOffset.MinValue)
        {
            position += DateTimeOffset.Now - timeline.LastUpdatedTime;
        }
        var duration = timeline.EndTime - timeline.StartTime;
        if (duration > TimeSpan.Zero && position > duration) position = duration;
        if (position < TimeSpan.Zero) position = TimeSpan.Zero;

        return new
        {
            appId = session.SourceAppUserModelId,
            title = props.Title,
            artist = props.Artist,
            album = props.AlbumTitle,
            isPlaying,
            positionMs = (long)position.TotalMilliseconds,
            durationMs = (long)Math.Max(0, duration.TotalMilliseconds),
            canSeek = playback.Controls.IsPlaybackPositionEnabled,
        };
    }
    catch (Exception describeError) when (LogError(describeError))
    {
        return null;
    }
}

async Task EmitSessions()
{
    var sessions = new List<object>();
    foreach (var session in manager.GetSessions())
    {
        if (!IsKnownApp(session)) continue;
        // WinRT a veces lanza RPC_E_WRONG_THREAD al arrancar; un reintento basta.
        var described = await DescribeSession(session);
        if (described == null)
        {
            await Task.Delay(50);
            described = await DescribeSession(session);
        }
        if (described != null) sessions.Add(described);
    }
    Emit(new { type = "sessions", sessions });
}

var emitGate = new SemaphoreSlim(1, 1);
async Task SafeEmitSessions()
{
    if (!await emitGate.WaitAsync(0)) return;
    try { await EmitSessions(); }
    catch (Exception emitError) when (LogError(emitError)) { }
    finally { emitGate.Release(); }
}

void Watch(MediaSession session)
{
    session.MediaPropertiesChanged += (_, _) => _ = SafeEmitSessions();
    session.PlaybackInfoChanged += (_, _) => _ = SafeEmitSessions();
}

var watched = new HashSet<string>();
var watchedLock = new object();
void WatchNew(MediaSession session)
{
    bool added;
    lock (watchedLock) { added = watched.Add(session.SourceAppUserModelId); }
    if (added) Watch(session);
}
foreach (var session in manager.GetSessions()) WatchNew(session);
manager.SessionsChanged += (m, args) =>
{
    foreach (var session in m.GetSessions()) WatchNew(session);
    _ = SafeEmitSessions();
};

async Task<(bool ok, string? error)> RunCommand(JsonElement command)
{
    var cmd = command.GetProperty("cmd").GetString() ?? "";
    var target = command.TryGetProperty("target", out var t) ? t.GetString() ?? "" : "";

    if (cmd == "list")
    {
        await EmitSessions();
        return (true, null);
    }
    if (target is not ("spotify" or "applemusic")) return (false, $"Destino no válido '{target}'");

    var session = manager.GetSessions().FirstOrDefault(s => Matches(s, target));
    if (session == null) return (false, $"No hay sesión de '{target}'");

    var ok = cmd switch
    {
        "play" => await session.TryPlayAsync(),
        "pause" => await session.TryPauseAsync(),
        "toggle" => await session.TryTogglePlayPauseAsync(),
        "stop" => await session.TryStopAsync(),
        "next" => await session.TrySkipNextAsync(),
        "previous" => await session.TrySkipPreviousAsync(),
        "seek" => await session.TryChangePlaybackPositionAsync(
            TimeSpan.FromMilliseconds(command.GetProperty("positionMs").GetInt64()).Ticks),
        _ => throw new InvalidOperationException($"Orden desconocida '{cmd}'"),
    };
    _ = SafeEmitSessions();
    return (ok, ok ? null : $"'{cmd}' fue rechazada por {session.SourceAppUserModelId}");
}

// El refresco periódico mantiene las posiciones en movimiento aunque la app no dispare eventos.
_ = Task.Run(async () =>
{
    while (true)
    {
        await SafeEmitSessions();
        await Task.Delay(1000);
    }
});

string? line;
while ((line = await Console.In.ReadLineAsync()) != null)
{
    if (string.IsNullOrWhiteSpace(line)) continue;
    long? id = null;
    try
    {
        using var doc = JsonDocument.Parse(line);
        if (doc.RootElement.TryGetProperty("id", out var idElement)) id = idElement.GetInt64();
        var (ok, error) = await RunCommand(doc.RootElement);
        Emit(new { type = "result", id, ok, error });
    }
    catch (Exception ex)
    {
        Emit(new { type = "result", id, ok = false, error = ex.Message });
    }
}
