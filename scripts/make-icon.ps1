# Genera build/icon.ico (rayo estilo Winamp sobre fondo oscuro). Uso: powershell -File scripts/make-icon.ps1
Add-Type -AssemblyName System.Drawing
$sizes = 256,128,64,48,32,16
$pngs = @()
foreach ($s in $sizes) {
  $bmp = New-Object System.Drawing.Bitmap $s,$s
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $r = [int]($s * 0.18)
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $path.AddArc(0, 0, $d, $d, 180, 90); $path.AddArc($s - $d - 1, 0, $d, $d, 270, 90)
  $path.AddArc($s - $d - 1, $s - $d - 1, $d, $d, 0, 90); $path.AddArc(0, $s - $d - 1, $d, $d, 90, 90)
  $path.CloseFigure()
  $bg = New-Object System.Drawing.Drawing2D.LinearGradientBrush ([System.Drawing.Point]::new(0,0)), ([System.Drawing.Point]::new(0,$s)), ([System.Drawing.Color]::FromArgb(255,52,58,74)), ([System.Drawing.Color]::FromArgb(255,16,18,26))
  $g.FillPath($bg, $path)
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255,0,200,0)), ([single][Math]::Max(1, $s / 32))
  $g.DrawPath($pen, $path)
  $k = $s / 100.0
  $pts = @(
    [System.Drawing.PointF]::new(58*$k, 8*$k),  [System.Drawing.PointF]::new(24*$k, 54*$k), [System.Drawing.PointF]::new(46*$k, 54*$k),
    [System.Drawing.PointF]::new(36*$k, 92*$k), [System.Drawing.PointF]::new(78*$k, 40*$k), [System.Drawing.PointF]::new(55*$k, 40*$k),
    [System.Drawing.PointF]::new(66*$k, 8*$k)
  )
  $bolt = New-Object System.Drawing.Drawing2D.LinearGradientBrush ([System.Drawing.PointF]::new(0,8*$k)), ([System.Drawing.PointF]::new(0,92*$k)), ([System.Drawing.Color]::FromArgb(255,255,226,90)), ([System.Drawing.Color]::FromArgb(255,230,120,0))
  $g.FillPolygon($bolt, $pts)
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $pngs += ,($ms.ToArray())
  $bmp.Dispose()
}
$out = New-Object System.IO.MemoryStream
$w = New-Object System.IO.BinaryWriter $out
$w.Write([uint16]0); $w.Write([uint16]1); $w.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
  $s = $sizes[$i]; $dim = if ($s -ge 256) { 0 } else { $s }
  $w.Write([byte]$dim); $w.Write([byte]$dim); $w.Write([byte]0); $w.Write([byte]0)
  $w.Write([uint16]1); $w.Write([uint16]32); $w.Write([uint32]$pngs[$i].Length); $w.Write([uint32]$offset)
  $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $w.Write($p) }
[System.IO.File]::WriteAllBytes((Join-Path (Split-Path $PSScriptRoot -Parent) 'build\icon.ico'), $out.ToArray())
# También un PNG grande para ver el resultado.
[System.IO.File]::WriteAllBytes((Join-Path (Split-Path $PSScriptRoot -Parent) 'build\icon.png'), $pngs[0])
