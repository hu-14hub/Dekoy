# Generate the app icon from the DEKOY header's fox mark using Windows GDI+.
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
    $mark=[Drawing.Drawing2D.GraphicsPath]::new()
    $mark.AddLines([Drawing.Point[]]@(foreach($pair in @(@(1,1),@(15,10),@(25,10),@(39,1),@(34,26),@(20,36),@(6,26))) {
        [Drawing.Point]::new($pair[0],$pair[1])
    }))
    $mark.CloseFigure()
    $mark.AddBezier(7,17,13,18,16,20,17,25)
    $mark.AddBezier(17,25,12,24,9,21,7,17)
    $mark.CloseFigure()
    $mark.AddBezier(33,17,27,18,24,20,23,25)
    $mark.AddBezier(23,25,28,24,31,21,33,17)
    $mark.CloseFigure()
    $mark.AddLine(17,29,23,29)
    $mark.AddLine(23,29,20,32)
    $mark.CloseFigure()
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
