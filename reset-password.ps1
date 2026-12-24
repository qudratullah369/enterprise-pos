# For a forgotten password: sets a new one for one account. Nothing else is changed.
# Only someone who can use this computer's files can run it.
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
$backend = Join-Path $root 'backend'
. (Join-Path $root 'scripts\pos-common.ps1')

if (-not (Test-Path "$backend\.env") -or -not (Test-Path "$backend\node_modules")) { throw 'Start the POS once first (Start POS.bat).' }
if (Test-Path (Join-Path $root '.local\pgdata')) { Start-PosDatabase $root }

Push-Location $backend
try {
    $admins = @(& node scripts/reset-password.mjs admins)
    if ($LASTEXITCODE -ne 0) { throw 'Could not reach the database.' }
    if ($admins.Count) { Write-Host "Admin accounts: $($admins -join ', ')" }
    $default = if ($admins.Count -eq 1) { $admins[0] } else { '' }
    $email = Read-Host ("Email of the account" + $(if ($default) { " [Enter = $default]" }))
    if (-not $email) { $email = $default }

    $first = Read-Host 'New password (at least 8 characters, nothing shows while you type)' -AsSecureString
    $again = Read-Host 'Type it again' -AsSecureString
    $password = (New-Object Net.NetworkCredential('', $first)).Password
    if ($password -cne (New-Object Net.NetworkCredential('', $again)).Password) { throw 'The two passwords are not the same. Nothing was changed.' }

    $env:POS_EMAIL = $email
    $env:POS_NEW_PASSWORD = $password
    try { & node scripts/reset-password.mjs }
    finally { Remove-Item Env:POS_EMAIL, Env:POS_NEW_PASSWORD -ErrorAction SilentlyContinue }
    if ($LASTEXITCODE -ne 0) { throw 'Nothing was changed.' }
    Write-Host 'Sign in with the new password. If the POS says to wait 15 minutes, close its window and start it again.'
} finally { Pop-Location }
