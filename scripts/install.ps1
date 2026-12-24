# ASCII only: Windows PowerShell 5.1 reads a file without a BOM as ANSI.
# Sets up mockingbird on Windows in one go: the tools (Git, ffmpeg, Bun), the
# code, whisper-server and the speech models. Safe to run again: anything
# already done is skipped, and an existing install is updated to the latest
# release. macOS and Linux use install.sh.
#
#   irm https://github.com/NirjharBhattacharjee/mockingbird/releases/latest/download/install.ps1 | iex
#
# Or from a clone: .\scripts\install.ps1
#
# MOCKINGBIRD_DIR      where to clone the code (default ~\mockingbird; ignored
#                      when run from inside a clone)
# MOCKINGBIRD_HOME     where models\ goes (default ~\.mockingbird)
# MOCKINGBIRD_CHANNEL  "beta" to also install prereleases, "staging" for the
#                      head of the staging branch

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue" # Invoke-WebRequest is many times slower drawing its bar.

function Fail($message) {
  Write-Host "`nerror: $message" -ForegroundColor Red
  # Not `exit`: under `irm | iex` that ends the session, and the window with the message (#876).
  throw $message
}
function Done($message) { Write-Host "    $([char]0x2713) $message" -ForegroundColor Green }
# A native command's failure doesn't stop a script by itself.
function Run {
  & $args[0] $args[1..($args.Count - 1)]
  if ($LASTEXITCODE -ne 0) { Fail "$($args -join ' ') failed (exit $LASTEXITCODE)." }
}
function Refresh-Path {
  # The new entries, keeping this session's own (a Git only on it, say).
  $env:Path = $env:Path + ";" + [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
}

if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") {
  Fail "mockingbird on Windows needs a 64-bit Intel or AMD processor, not $env:PROCESSOR_ARCHITECTURE."
}
$mbHome = if ($env:MOCKINGBIRD_HOME) { $env:MOCKINGBIRD_HOME } else { Join-Path $HOME ".mockingbird" }
New-Item -ItemType Directory -Force (Join-Path $mbHome "bin") | Out-Null

Write-Host "`n==> Installing mockingbird" -ForegroundColor Magenta

# Git and ffmpeg from winget, which checks each installer's hash.
foreach ($tool in @(@{ Name = "git"; Id = "Git.Git" }, @{ Name = "ffmpeg"; Id = "Gyan.FFmpeg" })) {
  if (-not (Get-Command $tool.Name -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
      Fail "mockingbird needs $($tool.Name). Install it (winget install $($tool.Id)), then run this again."
    }
    Run winget install --id $tool.Id --exact --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
  }
}

# Bun: its own release, pinned and checked. One on the PATH is used instead, unless it's too old.
$bunVersion = "1.4.2"
$bunDir = Join-Path $mbHome "bin\bun-$bunVersion"
$bun = (Get-Command bun -ErrorAction SilentlyContinue).Source
# bun.lock needs Bun 1.4 to be read (#856): an older one counts as none.
if ($bun -and "$(& $bun --version)" -match '^$|^(0|1\.[0-3])\.') { $bun = $null }
if (-not $bun) {
  $bun = Join-Path $bunDir "bun.exe"
  if (-not (Test-Path $bun)) {
    $zip = Join-Path ([IO.Path]::GetTempPath()) "bun-windows-x64.zip"
    Invoke-WebRequest "https://github.com/oven-sh/bun/releases/download/bun-v$bunVersion/bun-windows-x64.zip" -OutFile $zip
    if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne "CE4C17497B2F29712A99D3D53F028DE28CD42E3BACB8589599E7F000E49B6405") {
      Remove-Item $zip
      Fail "bun-windows-x64.zip didn't match its pinned checksum. Run this again; if it keeps happening, please open an issue."
    }
    $unpacked = "$bunDir.part"
    Remove-Item -Recurse -Force $unpacked -ErrorAction SilentlyContinue
    Expand-Archive $zip $unpacked
    New-Item -ItemType Directory -Force $bunDir | Out-Null
    Move-Item -Force (Join-Path $unpacked "bun-windows-x64\bun.exe") $bun
    Remove-Item -Recurse -Force $unpacked, $zip
  }
}
Done "tools: Git, ffmpeg, Bun"

# The code: this clone as it is, or a clone at the latest release tag on main.
# Run as `irm | iex`, there's no script folder.
$here = if ($PSScriptRoot) { Split-Path -Parent $PSScriptRoot } else { "" }
$contributor = $here -and (Test-Path (Join-Path $here "package.json")) -and
  ((Get-Content (Join-Path $here "package.json") -Raw) -match '"name": "mockingbird"')
if ($contributor) {
  $dir = $here
  Done "code: this clone as it is, $dir"
} else {
  $dir = if ($env:MOCKINGBIRD_DIR) { $env:MOCKINGBIRD_DIR } else { Join-Path $HOME "mockingbird" }
  if (-not (Test-Path (Join-Path $dir ".git"))) {
    if (Test-Path $dir) { Fail "$dir already exists and isn't a clone of mockingbird. Set MOCKINGBIRD_DIR to use another folder." }
    Run git clone --quiet https://github.com/NirjharBhattacharjee/mockingbird.git $dir
  }
  $origin = try { git -C $dir remote get-url origin 2>$null } catch { "" }
  if ($origin -notmatch 'NirjharBhattacharjee/mockingbird(\.git)?$') {
    Fail "$dir is a git clone of something else ($origin). Set MOCKINGBIRD_DIR to another folder."
  }
  if (git -C $dir status --porcelain --untracked-files=no) {
    Fail "$dir has local changes, so it wasn't updated. Commit or discard them, then run this again."
  }
  Run git -C $dir fetch --quiet --tags origin
  # The newest tag on main; one with a "-" is a prerelease, skipped unless asked for.
  $tag = git -C $dir -c versionsort.suffix=- tag --list "v*.*.*" --sort=-v:refname |
    Where-Object { ($env:MOCKINGBIRD_CHANNEL -eq "beta" -or $_ -notmatch "-") } |
    Where-Object { git -C $dir merge-base --is-ancestor "$_^{commit}" origin/main; $LASTEXITCODE -eq 0 } |
    Select-Object -First 1
  # On the staging channel, the head of the staging branch instead.
  if ($env:MOCKINGBIRD_CHANNEL -eq "staging") {
    Run git -C $dir fetch --quiet origin staging
    Run git -C $dir -c advice.detachedHead=false checkout --quiet FETCH_HEAD
  } elseif ($tag) {
    Run git -C $dir -c advice.detachedHead=false checkout --quiet $tag
  } else {
    Run git -C $dir checkout --quiet main
    Run git -C $dir merge --quiet --ff-only origin/main
  }
  Done "code: $(git -C $dir describe --tags --always)"
}

Push-Location $dir
try {
  if ($contributor) { Run $bun install } else { Run $bun install --frozen-lockfile }
  Done "dependencies"
  # The models, and whisper-server: pinned and sha256-checked (apps/daemon/src/install/download.ts).
  Run $bun apps/daemon/src/cli.ts models pull
  Done "models and whisper-server"
  # The headless Chrome that captions and motion graphics draw in, and its
  # fonts. Optional, so a failed download warns instead of stopping the install.
  # A terminating error counts as a failed download too, not the end of the install.
  try { & $bun apps/daemon/src/cli.ts models pull chrome; $chromeOk = $LASTEXITCODE -eq 0 }
  catch { Write-Host "    ! Chrome: $_" -ForegroundColor Yellow; $chromeOk = $false }
  if ($chromeOk) { Done "Chrome" }
  else { Write-Host "    ! Chrome: not downloaded; captions are plain subtitles until 'mockingbird models pull chrome' works" -ForegroundColor Yellow }
} finally {
  Pop-Location
}

# The Go command, inside the clone so it finds the engine, for the release
# the clone is on and checked against its checksums.txt; built with Go when
# there's no release for it.
$cli = Join-Path $dir "apps\cli\mockingbird.exe"
# A running `mockingbird mcp` holds the old one open: stop rather than keep it.
if (Test-Path $cli) {
  try { Remove-Item -Force $cli -ErrorAction Stop }
  catch { throw "Couldn't replace $cli, probably because mockingbird is running (an agent's MCP server). Close it and run the installer again." }
}
# Windows PowerShell turns a native command's stderr into an error under "Stop".
$tag = try { git -C $dir describe --tags --exact-match 2>$null } catch { $null }
if ($tag) {
  $asset = "mockingbird-windows-x64.exe"
  $url = "https://github.com/NirjharBhattacharjee/mockingbird/releases/download/$tag"
  $sums = Join-Path ([IO.Path]::GetTempPath()) "mockingbird-checksums.txt"
  try {
    Invoke-WebRequest "$url/$asset" -OutFile "$cli.part"
    Invoke-WebRequest "$url/checksums.txt" -OutFile $sums
    $want = (Select-String -Path $sums -Pattern " $([regex]::Escape($asset))$").Line -split "\s+" | Select-Object -First 1
    if ($want -and (Get-FileHash "$cli.part" -Algorithm SHA256).Hash -eq $want.ToUpper()) { Move-Item "$cli.part" $cli }
  } catch {
    # No asset for this release: the fallbacks below.
  } finally {
    Remove-Item -Force "$cli.part", $sums -ErrorAction SilentlyContinue
  }
}
if (-not (Test-Path $cli) -and (Get-Command go -ErrorAction SilentlyContinue)) {
  Push-Location (Join-Path $dir "apps\cli")
  try { go build -o $cli . } finally { Pop-Location }
}

# `mockingbird` on the PATH: a shim in ~\.mockingbird\bin that puts Bun on
# the PATH and runs the command, or the TypeScript CLI without one.
$binDir = Join-Path $mbHome "bin"
# A % in a path would be read as a variable's, so it's doubled.
function Bat($path) { "$path".Replace("%", "%%") }
$run = if (Test-Path $cli) { "`"$(Bat $cli)`" %*" } else { "`"$(Bat $bun)`" `"$(Bat $dir)\apps\daemon\src\cli.ts`" %*" }
# cmd.exe reads a batch file in the console's code page, so a letter outside
# it (a user name in another script) breaks a path written out, and a chcp
# inside the file makes cmd misread the lines after it. So paths are written
# as variables cmd expands whole: the shim's own folder as %~dp0 (the home is
# its parent, Bun is in it) and the user's folder as %USERPROFILE%\.
# ponytail: a clone outside the user's folder with such a letter isn't covered.
$shim = @"
@echo off
rem Written by scripts\install.ps1. Run it again after moving the clone.
if not defined MOCKINGBIRD_HOME for %%i in ("%~dp0..") do set "MOCKINGBIRD_HOME=%%~fi"
set "PATH=$(Bat (Split-Path -Parent $bun));%PATH%"
$run
"@.Replace("$(Bat $binDir)\", "%~dp0").Replace("$(Bat $HOME)\", "%USERPROFILE%\")
[IO.File]::WriteAllText((Join-Path $binDir "mockingbird.cmd"), $shim, (New-Object Text.UTF8Encoding $false))
$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not (($userPath -split ";") -contains $binDir)) {
  [Environment]::SetEnvironmentVariable("Path", "$binDir;$userPath", "User")
  Done "PATH: added $binDir"
}
$env:Path = "$binDir;$env:Path"
Done "command: $(if (Test-Path $cli) { & $cli --version } else { 'the TypeScript one, no prebuilt command for this version' })"

Write-Host "`nAll set. mockingbird is installed.`n" -ForegroundColor Green
Write-Host "Give it to your AI agent. For Claude Code:`n"
Write-Host "    claude mcp add mockingbird -- mockingbird mcp`n"
Write-Host "Other agents: docs/AGENT_INSTALL.md. ``mockingbird status`` checks the install."
Write-Host "Open a new terminal for ``mockingbird`` to be on the PATH. To update later, run the install command again.`n"
