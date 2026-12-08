$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
Push-Location $repository
try {
    node (Join-Path $PSScriptRoot 'start-local-advisor.mjs')
    if ($LASTEXITCODE -ne 0) { throw 'start-local-advisor.mjs failed.' }
} finally {
    Pop-Location
}
