# Renders the PWA icons (gradient tile with a rising forecast line).
# AllSigned machines: cd dev; & ([scriptblock]::Create((Get-Content -Raw .\make-icons.ps1)))
Add-Type -AssemblyName System.Drawing
$here = if ($PSScriptRoot) { $PSScriptRoot } else { (Get-Location).Path }
$out = Join-Path $here '..\site\icons'
New-Item -ItemType Directory -Force $out | Out-Null

function New-Icon([int]$size, [string]$file, [double]$inset, [bool]$rounded) {
  $bmp = New-Object System.Drawing.Bitmap $size, $size
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = 'AntiAlias'
  $g.Clear([System.Drawing.Color]::Transparent)
  $rect = New-Object System.Drawing.RectangleF 0, 0, $size, $size
  $brush = New-Object System.Drawing.Drawing2D.LinearGradientBrush $rect, ([System.Drawing.Color]::FromArgb(255, 79, 140, 255)), ([System.Drawing.Color]::FromArgb(255, 43, 182, 115)), 45.0
  if ($rounded) {
    $r = $size * 0.22
    $p = New-Object System.Drawing.Drawing2D.GraphicsPath
    $p.AddArc(0, 0, $r * 2, $r * 2, 180, 90); $p.AddArc($size - $r * 2, 0, $r * 2, $r * 2, 270, 90)
    $p.AddArc($size - $r * 2, $size - $r * 2, $r * 2, $r * 2, 0, 90); $p.AddArc(0, $size - $r * 2, $r * 2, $r * 2, 90, 90)
    $p.CloseFigure(); $g.FillPath($brush, $p)
  } else { $g.FillRectangle($brush, $rect) }
  $s = $size * (1 - 2 * $inset); $o = $size * $inset
  $pt = { param($x, $y) New-Object System.Drawing.PointF ([float]($o + $x * $s)), ([float]($o + $y * $s)) }
  $pen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), ([float]($s * 0.075))
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'; $pen.LineJoin = 'Round'
  $pts = @((& $pt 0.16 0.70), (& $pt 0.38 0.50), (& $pt 0.55 0.60), (& $pt 0.84 0.28))
  $g.DrawLines($pen, [System.Drawing.PointF[]]$pts)
  $dash = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(170, 255, 255, 255)), ([float]($s * 0.04))
  $dash.DashStyle = 'Dash'
  $g.DrawLine($dash, (& $pt 0.16 0.84), (& $pt 0.84 0.84))
  $dot = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
  $d = $s * 0.13
  $g.FillEllipse($dot, [float]($o + 0.84 * $s - $d / 2), [float]($o + 0.28 * $s - $d / 2), [float]$d, [float]$d)
  $bmp.Save((Join-Path $out $file), [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}

New-Icon 192 'icon-192.png' 0.08 $true
New-Icon 512 'icon-512.png' 0.08 $true
New-Icon 512 'maskable-512.png' 0.2 $false
New-Icon 180 'apple-touch-icon.png' 0.12 $false
Get-ChildItem $out | Select-Object Name, Length
