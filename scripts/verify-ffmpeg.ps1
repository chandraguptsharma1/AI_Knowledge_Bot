param([string]$BinDirectory = '')
$ErrorActionPreference = 'Stop'
if (!$BinDirectory) {
  $available = Get-Command ffmpeg -ErrorAction SilentlyContinue
  if ($available) { $BinDirectory = Split-Path $available.Source }
  else {
    $installed = Get-ChildItem -LiteralPath (Join-Path $env:LOCALAPPDATA 'Microsoft\WinGet\Packages') -Filter ffmpeg.exe -Recurse -ErrorAction SilentlyContinue | Where-Object FullName -Match 'Gyan\.FFmpeg' | Select-Object -First 1
    if (!$installed) { throw 'FFmpeg missing. Install trusted Gyan.FFmpeg using WinGet, or pass -BinDirectory.' }
    $BinDirectory = $installed.DirectoryName
  }
}
$ffmpeg = Join-Path $BinDirectory 'ffmpeg.exe'
$ffprobe = Join-Path $BinDirectory 'ffprobe.exe'
& $ffmpeg -version | Select-Object -First 2
& $ffprobe -version | Select-Object -First 1
$target = Join-Path $PSScriptRoot '../output/ffmpeg-smoke.mp4'
& $ffmpeg -hide_banner -loglevel error -f lavfi -i 'testsrc=size=160x90:rate=10' -t 1 -c:v libx264 -pix_fmt yuv420p -y $target
if ($LASTEXITCODE -ne 0) { throw 'FFmpeg encoding failed' }
& $ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of json $target
if ($LASTEXITCODE -ne 0) { throw 'FFprobe inspection failed' }
