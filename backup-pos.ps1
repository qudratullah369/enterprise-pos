# Saves a copy of all shop data to .local\backups (or -To another folder, such as a USB drive).
param([string]$To, [switch]$Daily)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
. (Join-Path $root 'scripts\pos-common.ps1')
Start-PosDatabase $root
$bin = Get-PosPgBin $root
$db = Get-PosDatabase $root
if (-not $To) { $To = Join-Path $root '.local\backups' }
New-Item -ItemType Directory -Force $To | Out-Null
$env:PGPASSWORD = $db.Password
try {
    $exists = & "$bin\psql.exe" -h $db.Host -p $db.Port -U $db.User -d postgres -At -c "SELECT 1 FROM pg_database WHERE datname = '$($db.Name)'"
    if ($LASTEXITCODE -ne 0) { throw 'Could not reach the database' }
    if ($exists -ne '1') { if ($Daily) { return } else { throw 'There is no data yet.' } }

    $name = if ($Daily) { "pos-daily-$(Get-Date -Format 'yyyy-MM-dd').dump" } else { "pos-$(Get-Date -Format 'yyyy-MM-dd_HHmmss').dump" }
    $file = Join-Path $To $name
    if ($Daily -and (Test-Path $file)) { return }
    & "$bin\pg_dump.exe" -h $db.Host -p $db.Port -U $db.User -Fc -f "$file.part" $db.Name
    if ($LASTEXITCODE -ne 0) { throw 'Backup failed' }
    & "$bin\pg_restore.exe" --list "$file.part" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'The backup file cannot be read' }
    Move-Item "$file.part" $file
    Write-Host "- Backup saved: $file"
    if ($Daily) {
        # Keeps the newest 30 daily copies; copies you made yourself are never removed
        Get-ChildItem $To -Filter 'pos-daily-*.dump' | Sort-Object Name -Descending | Select-Object -Skip 30 | Remove-Item
    }
} finally { Remove-Item Env:PGPASSWORD }
