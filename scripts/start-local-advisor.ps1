$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot

Push-Location $repository
try {
    docker info --format '{{.ServerVersion}}' | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Start Docker Desktop before running this script.' }

    $modelFile = & (Join-Path $PSScriptRoot 'get-conversation-model.ps1')
    $volume = 'smartoffer-advisor-weights'
    docker volume create $volume | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Could not create the local model volume.' }
    docker run --rm --network none `
        --mount "type=bind,source=$modelFile,target=/source.gguf,readonly" `
        --mount "type=volume,source=$volume,target=/weights" `
        node:24-alpine sh -ec '
            if ! test -f /weights/advisor.gguf; then
                tmp=$(mktemp /weights/advisor.gguf.XXXXXX)
                trap "rm -f -- $tmp" EXIT
                cp /source.gguf "$tmp"
                echo "85e4a5b7b8ef0e48af0e8658f5aaab9c2324c76c1641493f4d1e25fce54b18b9  $tmp" | sha256sum -c
                chmod 444 "$tmp"
                mv "$tmp" /weights/advisor.gguf
            fi'
    if ($LASTEXITCODE -ne 0) { throw 'Could not prepare the model volume.' }
    if (-not $env:SMARTOFFER_MODEL_IMAGE) {
        foreach ($candidate in @('smartoffer-local-llama:b13024', 'smartoffer-local-llama-fast:b13024')) {
            $localImage = docker image ls --quiet $candidate
            if ($LASTEXITCODE -eq 0 -and $localImage) {
                $env:SMARTOFFER_MODEL_IMAGE = $candidate
                break
            }
        }
    }
    docker compose -f docker-compose.local.yml -f docker-compose.conversation.yml up -d --build --wait --wait-timeout 180
    if ($LASTEXITCODE -ne 0) { throw 'SmartOffer or the conversation server failed to start.' }

    Write-Output 'SmartOffer is ready at http://127.0.0.1:3100'
} finally {
    Pop-Location
}
