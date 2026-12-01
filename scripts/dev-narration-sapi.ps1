# DEVELOPMENT ONLY: synthesize placeholder narration with the local Windows SAPI voice.
# Output is clearly labelled as non-Sarvam and must not be published.
param([Parameter(Mandatory)][string]$SegmentsJson, [Parameter(Mandatory)][string]$OutDir, [string]$Voice = '', [int]$Rate = 0)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$testSynth = New-Object System.Speech.Synthesis.SpeechSynthesizer
$installed = @($testSynth.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name })
$testSynth.Dispose()
if (!$Voice -or !($installed -contains $Voice)) {
  if ($installed -contains 'Microsoft David Desktop') { $Voice = 'Microsoft David Desktop' }
  elseif ($installed -contains 'Microsoft Zira Desktop') { $Voice = 'Microsoft Zira Desktop' }
  elseif ($installed.Count -gt 0) { $Voice = $installed[0] }
}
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
