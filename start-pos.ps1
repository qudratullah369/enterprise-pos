# Starts Enterprise POS on this computer: database, updates, server, browser.
# First run: creates its own PostgreSQL database in .local (port 5435, or the next free one) and backend\.env.
param([switch]$NoBrowser, [switch]$PrepareOnly)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
$frontend = Join-Path $root 'frontend'
$local = Join-Path $root '.local'
$data = Join-Path $local 'pgdata'
$envFile = Join-Path $backend '.env'
. (Join-Path $root 'scripts\pos-common.ps1')

function Invoke-Step([string]$text, [string]$dir, [scriptblock]$work) {
    Write-Host "- $text"
    Push-Location $dir
    try {
        & $work
        if ($LASTEXITCODE -ne 0) { throw "$text failed (code $LASTEXITCODE)" }
    } finally { Pop-Location }
}
function Get-NewestWrite([string[]]$paths) {
    (Get-ChildItem $paths -Recurse -File | Measure-Object LastWriteTime -Maximum).Maximum
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw 'Node.js 22 or newer is needed: https://nodejs.org' }

if (-not (Test-Path $envFile)) {
    if (Test-Path $data) { throw "backend\.env is missing but the database in $data exists. Restore backend\.env (it holds the database password)." }
    $bin = Get-PgBin
    New-Item -ItemType Directory -Force $local | Out-Null
    $dbPassword = & node -e "console.log(require('crypto').randomBytes(18).toString('hex'))"
    $secret = & node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
    $pwFile = Join-Path $local 'pw.tmp'
    [IO.File]::WriteAllText($pwFile, $dbPassword)
    try {
        Invoke-Step 'Creating the database' $root { & "$bin\initdb.exe" -D $data -U pos -A scram-sha-256 "--pwfile=$pwFile" -E UTF8 --locale=C | Out-Null }
    } finally { Remove-Item $pwFile -Force }
    $dbPort = 5435
    while (Get-NetTCPConnection -State Listen -LocalPort $dbPort -ErrorAction SilentlyContinue) { $dbPort++ }
    $lines = @(
        'NODE_ENV=production', 'PORT=4000', 'HOST=127.0.0.1',
        "DATABASE_URL=postgresql://pos:${dbPassword}@localhost:${dbPort}/pos_enterprise?schema=public",
        "JWT_SECRET=$secret", 'JWT_EXPIRES_IN=12h', 'CORS_ORIGIN=http://localhost:5173')
    [IO.File]::WriteAllText($envFile, ($lines -join "`n") + "`n")
}

if (Test-Path $data) { Start-PosDatabase $root }

if (-not (Test-Path "$backend\node_modules\.package-lock.json") -or (Get-Item "$backend\package-lock.json").LastWriteTime -gt (Get-Item "$backend\node_modules\.package-lock.json").LastWriteTime) {
    Invoke-Step 'Installing the server' $backend { & npm.cmd ci --no-audit --no-fund --loglevel=error }
}
if (-not (Test-Path "$frontend\node_modules\.package-lock.json") -or (Get-Item "$frontend\package-lock.json").LastWriteTime -gt (Get-Item "$frontend\node_modules\.package-lock.json").LastWriteTime) {
    Invoke-Step 'Installing the website' $frontend { & npm.cmd ci --no-audit --no-fund --loglevel=error }
}
$server = "$backend\dist\src\server.js"
if (-not (Test-Path $server) -or (Get-NewestWrite @("$backend\src", "$backend\prisma")) -gt (Get-Item $server).LastWriteTime) {
    Invoke-Step 'Preparing the database client' $backend { & npx.cmd prisma generate | Out-Null }
    Invoke-Step 'Building the server' $backend { & npm.cmd run build --silent }
}
$site = "$frontend\dist\index.html"
if (-not (Test-Path $site) -or (Get-NewestWrite @("$frontend\src", "$frontend\index.html")) -gt (Get-Item $site).LastWriteTime) {
    Invoke-Step 'Building the website' $frontend { & npm.cmd run build --silent }
}

# A copy of the data before any update touches it
if (Test-Path $data) { & (Join-Path $root 'backup-pos.ps1') -Daily }
Invoke-Step 'Updating the database' $backend { & npx.cmd prisma migrate deploy | Out-Null }
if ($PrepareOnly) { Write-Host 'Ready.'; return }

$port = Get-PosSetting $envFile 'PORT' '4000'
$url = "http://localhost:$port"
if (-not $NoBrowser) {
    # Opens the browser as soon as the server answers
    Start-Process powershell -WindowStyle Hidden -ArgumentList '-NoProfile', '-Command', "for(`$i=0;`$i -lt 60;`$i++){try{Invoke-WebRequest -UseBasicParsing $url/health | Out-Null; Start-Process $url; break}catch{Start-Sleep -Milliseconds 500}}"
}
Write-Host ''
Write-Host "Enterprise POS: $url   (keep this window open; Ctrl+C stops it)" -ForegroundColor Green
Set-Location $backend
& node dist/src/server.js
