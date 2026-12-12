# Draws the Muthakir logo and writes app/icons/icon.png (512px) and a multi-size icon.ico
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$iconDir = Join-Path $root 'app\icons'
New-Item -ItemType Directory -Force $iconDir | Out-Null

function New-Logo([int]$size) {
    $bmp = New-Object Drawing.Bitmap $size, $size
    $g = [Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = 'AntiAlias'; $g.InterpolationMode = 'HighQualityBicubic'
    $s = $size / 512.0
    # rounded square with diagonal gradient
    $r = 112 * $s; $pad = 16 * $s; $w = $size - 2 * $pad
    $path = New-Object Drawing.Drawing2D.GraphicsPath
    $path.AddArc($pad, $pad, $r, $r, 180, 90)
    $path.AddArc($pad + $w - $r, $pad, $r, $r, 270, 90)
    $path.AddArc($pad + $w - $r, $pad + $w - $r, $r, $r, 0, 90)
    $path.AddArc($pad, $pad + $w - $r, $r, $r, 90, 90)
    $path.CloseFigure()
    $rect = New-Object Drawing.RectangleF $pad, $pad, $w, $w
    $brush = New-Object Drawing.Drawing2D.LinearGradientBrush $rect, ([Drawing.Color]::FromArgb(255, 99, 102, 241)), ([Drawing.Color]::FromArgb(255, 168, 85, 247)), 45.0
    $g.FillPath($brush, $path)
    # soft highlight
    $hl = New-Object Drawing.Drawing2D.LinearGradientBrush $rect, ([Drawing.Color]::FromArgb(70, 255, 255, 255)), ([Drawing.Color]::FromArgb(0, 255, 255, 255)), 90.0
    $g.FillPath($hl, $path)
    # open book
    $white = New-Object Drawing.SolidBrush ([Drawing.Color]::White)
    $page2 = New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(255, 224, 231, 255))
    $cx = 256 * $s
    $left = @(
        (New-Object Drawing.PointF ($cx - 8 * $s), (200 * $s)),
        (New-Object Drawing.PointF (104 * $s), (168 * $s)),
        (New-Object Drawing.PointF (104 * $s), (352 * $s)),
        (New-Object Drawing.PointF ($cx - 8 * $s), (384 * $s)))
    $right = @(
        (New-Object Drawing.PointF ($cx + 8 * $s), (200 * $s)),
        (New-Object Drawing.PointF (408 * $s), (168 * $s)),
        (New-Object Drawing.PointF (408 * $s), (352 * $s)),
        (New-Object Drawing.PointF ($cx + 8 * $s), (384 * $s)))
    $g.FillPolygon($white, $left)
    $g.FillPolygon($page2, $right)
    # text lines on the pages
    $pen = New-Object Drawing.Pen ([Drawing.Color]::FromArgb(150, 124, 58, 237)), (10 * $s)
    $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
    foreach ($i in 0..2) {
        $y = (232 + $i * 40) * $s
        $g.DrawLine($pen, 140 * $s, $y - 6 * $s, 216 * $s, $y + 10 * $s)
        $g.DrawLine($pen, 296 * $s, $y + 10 * $s, 372 * $s, $y - 6 * $s)
    }
    # spark (star) above the book
    $gold = New-Object Drawing.SolidBrush ([Drawing.Color]::FromArgb(255, 253, 224, 71))
    $star = New-Object Drawing.Drawing2D.GraphicsPath
    $sx = 256 * $s; $sy = 112 * $s; $R = 44 * $s; $rr = 12 * $s
    $pts = for ($k = 0; $k -lt 8; $k++) {
        $ang = [Math]::PI / 4 * $k - [Math]::PI / 2
        $rad = if ($k % 2 -eq 0) { $R } else { $rr }
        New-Object Drawing.PointF ($sx + $rad * [Math]::Cos($ang)), ($sy + $rad * [Math]::Sin($ang))
    }
    $g.FillPolygon($gold, $pts)
    $g.Dispose()
    return $bmp
}

$big = New-Logo 512
$big.Save((Join-Path $iconDir 'icon.png'), [Drawing.Imaging.ImageFormat]::Png)
$big.Save((Join-Path $root 'setup\ui\logo.png'), [Drawing.Imaging.ImageFormat]::Png)
$big.Save((Join-Path $root 'ui\logo.png'), [Drawing.Imaging.ImageFormat]::Png)

$sizes = 16, 24, 32, 48, 64, 128, 256
$pngs = foreach ($sz in $sizes) {
    $b = New-Logo $sz; $ms = New-Object IO.MemoryStream
    $b.Save($ms, [Drawing.Imaging.ImageFormat]::Png); , $ms.ToArray()
}
$ico = Join-Path $iconDir 'icon.ico'
$fs = [IO.File]::Create($ico); $bw = New-Object IO.BinaryWriter($fs)
$bw.Write([uint16]0); $bw.Write([uint16]1); $bw.Write([uint16]$sizes.Count)
$offset = 6 + 16 * $sizes.Count
for ($i = 0; $i -lt $sizes.Count; $i++) {
    $sz = $sizes[$i]; $d = if ($sz -ge 256) { 0 } else { $sz }
    $bw.Write([byte]$d); $bw.Write([byte]$d); $bw.Write([byte]0); $bw.Write([byte]0)
    $bw.Write([uint16]1); $bw.Write([uint16]32); $bw.Write([uint32]$pngs[$i].Length); $bw.Write([uint32]$offset)
    $offset += $pngs[$i].Length
}
foreach ($p in $pngs) { $bw.Write($p) }
$bw.Close()
New-Item -ItemType Directory -Force (Join-Path $root 'setup\icons') | Out-Null
Copy-Item (Join-Path $iconDir '*') (Join-Path $root 'setup\icons') -Force
"icons written to $iconDir"
