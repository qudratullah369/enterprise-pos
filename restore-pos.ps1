# Replaces ALL shop data with a backup. Stop the POS first. A backup of the present data is made before.
param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
. (Join-Path $root 'scripts\pos-common.ps1')
$File = (Resolve-Path $File).Path
$port = Get-PosSetting (Join-Path $root 'backend\.env') 'PORT' '4000'
if (Get-NetTCPConnection -State Listen -LocalPort $port -ErrorAction SilentlyContinue) { throw 'The POS is running. Close its window first.' }
if ((Read-Host "Replace all shop data with $File ? Type YES") -cne 'YES') { return }
& (Join-Path $root 'backup-pos.ps1')
$bin = Get-PosPgBin $root
$db = Get-PosDatabase $root
$env:PGPASSWORD = $db.Password
try {
    # One transaction: either everything is restored or nothing changes
    & "$bin\pg_restore.exe" -h $db.Host -p $db.Port -U $db.User -d $db.Name --clean --if-exists --single-transaction --exit-on-error $File
    if ($LASTEXITCODE -ne 0) { throw 'Restore failed. Your data was not changed.' }
    Write-Host 'Restored. Start the POS again.'
} finally { Remove-Item Env:PGPASSWORD }
