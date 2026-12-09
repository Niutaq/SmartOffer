$ErrorActionPreference = 'Stop'
$directory = Join-Path $env:LOCALAPPDATA 'SmartOffer\models'
$target = Join-Path $directory 'qwen3-4b-instruct.gguf'
$partial = "$target.part"
$checksum = '85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9'

New-Item -ItemType Directory -Force -Path $directory | Out-Null
if (Test-Path -LiteralPath $target) {
    if ((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash -ne $checksum) {
        throw "The existing GGUF failed verification: $target"
    }
    Write-Output $target
    return
}

$uri = "https://registry.ollama.ai/v2/library/qwen3/blobs/sha256:$checksum"
curl.exe --fail --location --show-error --progress-bar --connect-timeout 15 --speed-limit 1024 --speed-time 45 --retry 2 --continue-at - --output $partial $uri
if ($LASTEXITCODE -ne 0) { throw 'Model download failed. Re-run this script to resume.' }
if ((Get-FileHash -LiteralPath $partial -Algorithm SHA256).Hash -ne $checksum) {
    throw "Model checksum verification failed: $partial"
}
Move-Item -LiteralPath $partial -Destination $target
Write-Output $target
