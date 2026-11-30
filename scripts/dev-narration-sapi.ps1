# DEVELOPMENT ONLY: synthesize placeholder narration with the local Windows SAPI voice.
# Output is clearly labelled as non-Sarvam and must not be published.
param([Parameter(Mandatory)][string]$SegmentsJson, [Parameter(Mandatory)][string]$OutDir, [string]$Voice = 'Microsoft David Desktop', [int]$Rate = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$segments = Get-Content -Raw -LiteralPath $SegmentsJson | ConvertFrom-Json
foreach ($s in $segments) {
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $synth.SelectVoice($Voice)
  $synth.Rate = $Rate
  $file = Join-Path $OutDir ($s.segmentId + '.wav')
  $synth.SetOutputToWaveFile($file)
  $synth.Speak($s.text)
  $synth.Dispose()
  Write-Output $file
}
