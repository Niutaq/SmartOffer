$ErrorActionPreference = 'Stop'
$repository = Split-Path -Parent $PSScriptRoot
$composeFiles = @('-f', 'docker-compose.local.yml')
$catalog = Join-Path $repository 'demo\pim-catalog.csv'
$minProducts = if ($env:SMARTOFFER_PIM_MIN_COUNT) { [int]$env:SMARTOFFER_PIM_MIN_COUNT } else { 90000 }

Push-Location $repository
try {
    if (-not (Test-Path -LiteralPath $catalog)) {
        throw "Missing $catalog. Run scripts/export_local_pim.py first."
    }

    $relaxSql = Join-Path $repository 'migrations\20261208_relax_product_units.sql'
    Get-Content -LiteralPath $relaxSql -Raw -Encoding utf8 |
        docker compose @composeFiles exec -T postgres `
            psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local
    if ($LASTEXITCODE -ne 0) { throw 'Could not relax product unit constraints.' }

    docker compose @composeFiles cp $catalog 'postgres:/tmp/pim-catalog.csv'
    if ($LASTEXITCODE -ne 0) { throw 'Could not copy PIM catalog into Postgres.' }

    $loadSql = @'
BEGIN;
TRUNCATE public.products;
COPY public.products (
  sku,
  nazwa_wyswietlana_sklep_b2b,
  opis_produktu_producent,
  cena_katalogowa,
  application,
  unit,
  vat_basis_points
)
FROM '/tmp/pim-catalog.csv'
WITH (FORMAT csv, HEADER true, ENCODING 'UTF8');
COMMIT;
SELECT count(*) AS product_count FROM public.products;
'@
    $loadSql = $loadSql -replace "`r", ''
    $output = $loadSql | docker compose @composeFiles exec -T postgres `
        psql -v ON_ERROR_STOP=1 -U security_bootstrap -d smartoffer_local -At
    if ($LASTEXITCODE -ne 0) { throw 'Could not COPY the local PIM catalog.' }

    $countLine = ($output | Where-Object { $_ -match '^\d+$' } | Select-Object -Last 1)
    if (-not $countLine) { throw "Could not read product count after COPY. Output: $output" }
    $count = [int]$countLine
    if ($count -lt $minProducts) {
        throw "Local PIM load expected at least $minProducts products, got $count."
    }

    Write-Output "Loaded $count PIM products into local Postgres."
} finally {
    Pop-Location
}
