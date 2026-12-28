# Runs the Windows installer in out/ twice, silently and as a double-click does, and checks each
# time that nothing of ours is running afterwards. The first time it also starts the installed app
# (test/smoke.ts). For CI: it installs for the current user, then uninstalls.
$ErrorActionPreference = "Stop"
$installer = (Get-Item out/mockingbird-*.exe).FullName
$key = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*"

function Entry { Get-ItemProperty $key | Where-Object { $_.DisplayName -like "mockingbird*" } }

# One process, not its children: an app the installer started would keep `-Wait` waiting.
function Run($exe, $arguments) {
  $began = Get-Date
  $p = if ($arguments) { Start-Process $exe $arguments -PassThru } else { Start-Process $exe -PassThru }
  $null = $p.Handle # without it, ExitCode is empty
  if (-not $p.WaitForExit(120000)) { $p.Kill(); throw "$exe $arguments was still going after 2 minutes" }
  if ($p.ExitCode -ne 0) {
    # After a crash, Windows logs which module it was in, a moment later (#1079).
    Start-Sleep 5
    $log = @{ LogName = "Application"; ProviderName = "Application Error"; StartTime = $began }
    Get-WinEvent $log -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_.Message }
    throw "$exe $arguments exited with $($p.ExitCode)"
  }
}

function Install($arguments) {
  Run $installer $arguments
  $entry = Entry
  if (-not $entry) { throw "the installer left no entry to uninstall" }
  $app = $entry.DisplayIcon -replace ",\d+$", ""
  if (-not (Test-Path $app)) { throw "$app isn't there" }
  Start-Sleep 5
  $dir = Split-Path $app
  # The folder comes from the package name; extraMetadata in package.json sets it (#824).
  if ((Split-Path $dir -Leaf) -ne "mockingbird") { throw "installed to $dir, not a folder called mockingbird" }
  $ours = Get-Process | Where-Object { $_.Path -and ($_.Path.StartsWith($dir) -or $_.Path -eq $installer) }
  if ($ours) { throw "running after the install: $($ours.Path -join ', ')" }
  Write-Host "installed to $dir, nothing of ours running"
  $app
}

function Uninstall($app) {
  $command = (Entry).QuietUninstallString
  if ($command -notmatch '^"([^"]+)" (.*)$') { throw "can't read the uninstall command: $command" }
  Run $Matches[1] $Matches[2]
  # The uninstaller goes on from a copy of itself in the temp folder.
  for ($i = 0; $i -lt 60 -and ((Test-Path $app) -or (Entry)); $i++) { Start-Sleep 1 }
  if ((Test-Path $app) -or (Entry)) { throw "the uninstaller left $app or its entry" }
  Write-Host "uninstalled"
}

Write-Host "== silent install"
$app = Install "/S"
bun test/smoke.ts --app $app
if ($LASTEXITCODE -ne 0) { exit 1 }
Uninstall $app

Write-Host "== install as a double-click does"
$app = Install
Uninstall $app
