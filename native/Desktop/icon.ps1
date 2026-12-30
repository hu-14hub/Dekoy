# Match the torii and play symbol in index.html's #brand SVG.
param([string]$File)
Add-Type -AssemblyName System.Drawing
$images=@()
foreach ($size in 16,24,32,48,64,128,256) {
    $bitmap=[Drawing.Bitmap]::new($size,$size)
    $g=[Drawing.Graphics]::FromImage($bitmap)
    $g.SmoothingMode='AntiAlias'
    $g.ScaleTransform($size/50.0,$size/50.0)
    $background=[Drawing.Drawing2D.GraphicsPath]::new()
    $background.AddArc(0,0,22,22,180,90)
    $background.AddArc(28,0,22,22,270,90)
    $background.AddArc(28,28,22,22,0,90)
    $background.AddArc(0,28,22,22,90,90)
    $background.CloseFigure()
    $brush=[Drawing.Drawing2D.LinearGradientBrush]::new([Drawing.Rectangle]::new(0,0,50,50),
        [Drawing.Color]::FromArgb(49,52,62),[Drawing.Color]::FromArgb(8,9,13),90.0)
    $g.FillPath($brush,$background)
    $g.TranslateTransform(5,5)
    $g.ScaleTransform(40.0/32,40.0/32)
    $g.PixelOffsetMode='Half'
    $mark=[Drawing.Drawing2D.GraphicsPath]::new([Drawing.Drawing2D.FillMode]::Winding)
    # Convert the SVG roof's quadratic curves to cubic Beziers.
    $mark.AddBezier(0.0,2.0,32.0/3,5.6,64.0/3,5.6,32.0,2.0)
    $mark.AddLine(32.0,2.0,28.6,7.0)
    $mark.AddBezier(28.6,7.0,20.2,137.0/15,11.8,137.0/15,3.4,7.0)
    $mark.CloseFigure()
    foreach ($shape in @(
        @(6.8,6, 10.8,6, 9.1,27, 3.5,30, 6,15, 3.8,15, 2,12, 6.25,12),
        @(21.2,6, 25.2,6, 25.75,12, 30,12, 28.2,15, 26,15, 28.5,30, 22.9,27),
        @(7,12, 25,12, 25,15, 7,15),
        @(12.6,17.8, 20.5,22.3, 12.6,26.8)
    )) {
        $points=for ($i=0; $i -lt $shape.Count; $i+=2) {
            [Drawing.PointF]::new($shape[$i],$shape[$i+1])
        }
        $mark.AddPolygon([Drawing.PointF[]]$points)
    }
    $g.FillPath([Drawing.Brushes]::White,$mark)
    $stream=[IO.MemoryStream]::new()
    $bitmap.Save($stream,[Drawing.Imaging.ImageFormat]::Png)
    $images+=@([pscustomobject]@{Size=$size;Bytes=$stream.ToArray()})
    foreach ($item in $stream,$mark,$brush,$background,$g,$bitmap) { $item.Dispose() }
}
$writer=[IO.BinaryWriter]::new([IO.File]::Create($File))
try {
    $writer.Write([uint16]0)
    $writer.Write([uint16]1)
    $writer.Write([uint16]$images.Count)
    $offset=6+16*$images.Count
    foreach ($icon in $images) {
        $writer.Write([byte]($icon.Size%256))
        $writer.Write([byte]($icon.Size%256))
        $writer.Write([uint16]0)
        $writer.Write([uint16]1)
        $writer.Write([uint16]32)
        $writer.Write([int]$icon.Bytes.Length)
        $writer.Write([int]$offset)
        $offset+=$icon.Bytes.Length
    }
    foreach ($icon in $images) { $writer.Write([byte[]]$icon.Bytes) }
} finally { $writer.Dispose() }
