# Shared by start-pos.ps1, backup-pos.ps1 and restore-pos.ps1

function Get-PgBin {
    $found = Get-ChildItem 'C:\Program Files\PostgreSQL\*\bin\initdb.exe' -ErrorAction SilentlyContinue |
        Sort-Object { [int]($_.Directory.Parent.Name -replace '\D.*$', '') } -Descending | Select-Object -First 1
    if (-not $found) { throw 'PostgreSQL 16 or newer is needed: https://www.postgresql.org/download/windows/' }
    $found.DirectoryName
}

# The database must be run by the version that created it
function Get-PosPgBin([string]$root) {
    $version = (Get-Content (Join-Path $root '.local\pgdata\PG_VERSION')).Trim()
    $bin = "C:\Program Files\PostgreSQL\$version\bin"
    if (-not (Test-Path "$bin\pg_ctl.exe")) { throw "This database needs PostgreSQL $version, which is not installed." }
    $bin
}

function Get-PosSetting([string]$envFile, [string]$name, [string]$default = '') {
    $line = Get-Content $envFile | Where-Object { $_ -match "^$name=" } | Select-Object -First 1
    if ($line) { $line.Substring($name.Length + 1).Trim() } else { $default }
}

function Start-PosDatabase([string]$root) {
    $bin = Get-PosPgBin $root
    $data = Join-Path $root '.local\pgdata'
    & "$bin\pg_ctl.exe" status -D $data | Out-Null
    if ($LASTEXITCODE -eq 0) { return }
    Write-Host '- Starting the database'
    $port = (Get-PosDatabase $root).Port
    $log = Join-Path $root '.local\postgres.log'
    # Hidden window of its own, so closing the POS window does not kill the database
    Start-Process "$bin\pg_ctl.exe" -WindowStyle Hidden -ArgumentList "start -D `"$data`" -l `"$log`" -o `"-p $port -c listen_addresses=localhost`""
    for ($i = 0; $i -lt 60; $i++) {
        & "$bin\pg_isready.exe" -q -h localhost -p $port
        if ($LASTEXITCODE -eq 0) { return }
        Start-Sleep -Milliseconds 500
    }
    throw "The database did not start. See $log"
}

# Database address for the PostgreSQL tools; the password goes in the environment, not on the command line
function Get-PosDatabase([string]$root) {
    $url = [Uri](Get-PosSetting (Join-Path $root 'backend\.env') 'DATABASE_URL')
    $user, $password = $url.UserInfo.Split(':', 2)
    @{ Host = $url.Host; Port = $url.Port; User = $user; Password = [Uri]::UnescapeDataString($password); Name = $url.AbsolutePath.Trim('/') }
}
