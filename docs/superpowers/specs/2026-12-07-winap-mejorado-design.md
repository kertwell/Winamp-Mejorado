# Winap-Mejorado — diseño

Reproductor de escritorio con el aspecto del Winamp clásico, que junta música local, YouTube (con tu cuenta, listas, links, video y descargas) y, en la medida en que cada servicio lo permite, Spotify y Apple Music. Proyecto nuevo, hecho desde cero. El repo `winamp-tidal` (Lisandro46) y `Rockola` (del usuario) son solo material de consulta para copiar piezas puntuales.

## Intención
El usuario quiere un reproductor suyo, a su gusto: se ve como el Winamp de siempre, se puede arrastrar libremente entre sus dos monitores (tiene escalas de Windows distintas: 125 % y 175 %), reúne en un mismo lugar su música local y la de YouTube, y permite bajar de YouTube lo que quiera. Lo usa en su PC con Windows 11.

## Objetivos
- Aspecto Winamp 2 con skins `.wsz` reales (ventanas principal, ecualizador, lista de reproducción y visualizador).
- Ventana flotante que cruza monitores con escalas distintas sin deformarse.
- Lista de reproducción local con archivos y carpetas de la computadora.
- YouTube: pegar links de temas y de playlists, buscar, iniciar sesión con la cuenta y ver sus listas; elegir entre "solo este tema" y "toda la playlist" cuando un link trae ambos.
- Cuando un tema de YouTube tiene video, mostrarlo en la ventana del visualizador (la de las luces).
- Descargas: botón a la derecha de cada tema de YouTube en la lista; formato mp3 o mp4; botón "Actualizar descargador" para cuando YouTube cambie algo.
- Spotify y Apple Music: lo que cada servicio permita con una cuenta gratuita (control remoto de su app y lectura de listas de Spotify). Dejar listo el enchufe para reproducir dentro del reproductor cuando el usuario tenga Spotify Premium.
- Las listas se agregan al final; nunca se reemplaza la lista del usuario salvo que él lo pida.

## No-objetivos
- Descargar de Spotify o Apple Music (tienen DRM).
- Reproducir Spotify o Apple Music dentro del reproductor sin Premium / cuenta de desarrollador (se deja el enchufe, no la función).
- macOS o Linux (solo Windows 10/11).
- Distribuir públicamente: es de uso personal.

## Anti-objetivos
- Una ventana transparente gigante que simula flotar (la raíz del problema del proyecto anterior).
- Que una descarga o un cambio de YouTube congele la reproducción.
- Que el reproductor vacíe la playlist del usuario sin que él lo decida.

## Restricciones
- YouTube no ofrece API oficial de audio ni de biblioteca: se usa la interfaz interna (`youtubei.js`) y un reproductor oculto de music.youtube.com; puede romperse cuando YouTube cambie. Se acepta y se aísla en un solo módulo.
- Las descargas usan `yt-dlp` + `ffmpeg` (como en Rockola). Va contra los términos de YouTube y puede infringir derechos de autor; el usuario lo sabe y decide qué descarga. No hay descargas masivas automáticas.
- Spotify exige Premium para reproducir fuera de sus apps; sus endpoints de control también. Apple Music exige cuenta de desarrollador de pago para su API web. Ambos controlables desde sus apps de escritorio con los controles multimedia de Windows (SMTC), también con cuenta gratuita.
- Sin `git commit` ni push salvo pedido del usuario. Todo es local.
- Se mantiene un grafo propio de graphify en `Winap-Mejorado/graphify-out/`, actualizado después de cada cambio.

## Enfoques considerados
1. **Electron + Webamp (elegido).** Webamp ya dibuja las skins `.wsz` y el visualizador; el ecosistema de Electron resuelve YouTube, descargas y ventanas. Más pesado en memoria.
2. **Tauri (Rust) + Webamp.** Más liviano, pero Webamp, el reproductor oculto de YouTube, DRM y el manejo multi-monitor serían más difíciles de verificar y el usuario no sabe Rust. Descartado por riesgo.
3. **Nativo (C#/WPF) con motor de skins propio.** Mejor integración con Windows, pero hay que reescribir el dibujo de skins `.wsz` y el visualizador. Mucho trabajo para el mismo resultado visual.

## Decisiones tomadas por el diseñador (el usuario las puede corregir)
- **Pila:** Electron + TypeScript + Webamp 2.x, empaquetado con electron-vite / electron-builder, pruebas con vitest.
- **Ventana (decisión del usuario, opción B):** una ventana real, sin transparencia gigante, cuyo tamaño se ajusta al conjunto Winamp (principal, ecualizador, lista, visualizador acoplados). El sistema operativo la mueve, así que cruza monitores de distinta escala sin trucos. La Media Library y los diálogos son ventanas propias. Las ventanas principal, ecualizador y lista se mueven como un bloque (no se separan; **decisión del usuario, 2026-12-07**). La ventana del visualizador/video es la excepción: puede ser una ventana propia que el usuario lleva a otro monitor (y ocupar pantalla completa en el monitor donde esté). Antes de implementar se mide con un diagnóstico (escala, tamaño y posición por pantalla) para confirmar la causa en el equipo del usuario.
- **Motor de reproducción:** interfaz `PlaybackBackend` (play, pausa, siguiente, posición, volumen, estado) con implementaciones: `LocalBackend` (elemento `<audio>`), `YouTubeBackend` (reproductor oculto de music.youtube.com, patrón ya probado en `winamp-tidal`), `RemoteAppBackend` (SMTC: Spotify y Apple Music), y `SpotifyPremiumBackend` como esqueleto desactivado con la interfaz lista.
- **Lista de reproducción:** un solo modelo de entradas con origen (`local` | `youtube` | `spotify-remote`...). Las listas se agregan al final. Persiste entre sesiones.
- **Video (decisión del usuario "Bloque + video suelto", implementada en Fase 4):** el video de un tema de YouTube se ve en una ventana propia (la misma ventana oculta del reproductor), con interruptor VIDEO (Ctrl+Shift+V); aparece sola para temas con video y se oculta para solo-audio o locales; las luces siguen en la ventana principal.
- **Descarga:** `yt-dlp.exe` y `ffmpeg.exe` en `bin/` (se descargan en el primer arranque desde sus releases oficiales si faltan). Argumentos de partida tomados de `Rockola/public/electron.js` (`-x --audio-format mp3 --audio-quality 0 --embed-metadata`; mp4 con `bestvideo[ext=mp4]+bestaudio[ext=m4a]`; `--no-cache-dir`; `--no-playlist`). Botón "Actualizar descargador" que corre `yt-dlp -U`. Carpeta de destino configurable (por defecto `Música\Winap-Mejorado`). Progreso y errores visibles por tema. La descarga corre en un proceso aparte para no afectar la reproducción.
- **Cuenta de YouTube:** inicio de sesión con Google en una ventana propia, con la alternativa de pegar la sesión del navegador (como en `winamp-tidal`).
- **Spotify (cuenta gratuita):** login con PKCE usando el Client ID propio del usuario (app gratuita de desarrollador) para leer listas y biblioteca; el sonido sale de la app de escritorio de Spotify controlada por SMTC. Apple Music: solo SMTC. El enchufe de Premium es la interfaz `PlaybackBackend` (no se cablea nada que requiera DRM ahora).
- **Skins:** se copia la skin elegida por el usuario desde `winamp-tidal` y se conserva el buscador del Skin Museum si es fácil de portar.
- **Orden de construcción:** (1) ventana real + skin + diagnóstico de monitores; (2) lista local y archivos; (3) YouTube: links, búsqueda, cuenta y listas; (4) video en el visualizador; (5) descargas mp3/mp4 + actualizar descargador; (6) control remoto de Spotify y Apple Music + listas de Spotify.

## Llamadas del diseñador tras la revisión del documento (corregibles)
- **Video:** se muestra la superficie de video del mismo reproductor oculto de YouTube (no un segundo reproductor), colocada sobre el visualizador. Si el tema es solo audio, se muestran las luces.
- **EQ y visualizador con fuentes que no son locales:** se capta el audio del sistema (WASAPI loopback) con el helper en C#, como en `winamp-tidal`; el visualizador reacciona al audio real. El ecualizador funciona a nivel sistema con Equalizer APO (opcional, como antes). La barra de posición y el reloj se alimentan del estado de cada `PlaybackBackend`.
- **Helper en C#:** se acepta la dependencia de .NET (publicado autocontenido, el usuario no instala nada). Sirve para SMTC y para la captura de audio.
- **Skins:** viene una skin por defecto incluida, más las destacadas de `winamp-tidal`; el usuario puede cargar cualquier `.wsz` desde disco o buscar en el Skin Museum.
- **Anuncios de YouTube:** se aceptan en cuentas gratuitas (como en `winamp-tidal`); con YouTube Premium no hay anuncios. Se conserva la vía "usar la sesión de mi navegador".
- **Descargas:** v1 es por tema (botón a la derecha de cada entrada). `ffmpeg` se toma de una compilación "essentials" publicada de Windows; si falla la descarga inicial, la app arranca igual y avisa (las descargas quedan deshabilitadas hasta reintentar). "Descargar toda la lista" queda fuera de v1.
- **Spotify:** el Client ID se pega en un diálogo de configuración; redirección por loopback `127.0.0.1`. La lectura de listas es "mejor esfuerzo" porque Spotify restringió apps de desarrollador nuevas; si falla, el control remoto sigue funcionando.
- **Pruebas:** vitest para la lógica (parseo de links, modelo de la lista, cálculo de posición/escala, armado de argumentos de yt-dlp). La interfaz se verifica con una lista manual por fase, en ambos monitores (125 % y 175 %).
- **Si el diagnóstico de monitores contradice la causa supuesta:** se ajusta la ventana (mismo enfoque de una ventana real) y se avisa al usuario; no se vuelve a la ventana transparente gigante.

## Lo que queda al implementador
- Estructura exacta de carpetas, nombres de módulos y esquema de persistencia de la lista.
- Textos en español de la interfaz.
- Elección de librerías de detalle (p. ej. cómo leer SMTC: se puede reaprovechar el helper en C# de `winamp-tidal` o usar una alternativa de Node).
- Detalles de cómo se reemplaza el visualizador por el video.
