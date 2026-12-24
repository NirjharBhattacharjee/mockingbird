# Installs and uninstalls over and over, each time from a fresh copy of the installer (#1079).
param($mode, $seconds)
$ErrorActionPreference = "Stop"
$dumps = "$env:RUNNER_TEMP\dumps"; New-Item -ItemType Directory -Force $dumps | Out-Null
$wer = "HKLM:\SOFTWARE\Microsoft\Windows\Windows Error Reporting\LocalDumps"
New-Item -Force $wer | Out-Null
Set-ItemProperty $wer DumpFolder $dumps -Type ExpandString; Set-ItemProperty $wer DumpType 2 -Type DWord; Set-ItemProperty $wer DumpCount 20 -Type DWord
Set-Location apps/desktop
$text = Get-Content test/installer.ps1 -Raw
$text = $text.Substring(0, $text.IndexOf('Write-Host "== silent install"')).Replace("Start-Sleep 5", "Start-Sleep 1")
$original = (Get-Item out/mockingbird-*.exe).FullName
. ([scriptblock]::Create($text))
function Entry { Get-ItemProperty $key -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "mockingbird*" } } # after a crash on the first run there is no key yet
$began = Get-Date; $n = 0; $bad = 0
while (((Get-Date) - $began).TotalSeconds -lt $seconds) {
  $n++; $installer = "$env:RUNNER_TEMP\mockingbird-run$n.exe"; Copy-Item $original $installer
  $t = Get-Date
  try {
    $app = if ($mode -eq "silent") { Install "/S" } else { Install }
    Uninstall $app 6>$null
    Write-Host "run $n ok $([int]((Get-Date) - $t).TotalMilliseconds) ms"
  } catch {
    $bad++; Write-Host "run $n FAILED: $_"; Start-Sleep 8
    Get-WinEvent -FilterHashtable @{ LogName = "Application"; ProviderName = "Application Error", "Windows Error Reporting"; StartTime = $t } -ErrorAction SilentlyContinue | ForEach-Object { Write-Host $_.Message }
    Get-ChildItem $dumps | ForEach-Object { Write-Host "dump $($_.Name) $($_.Length)" }
    if (Entry) { try { Uninstall ((Entry).DisplayIcon -replace ",\d+$", "") } catch { Write-Host "uninstall after it: $_" } }
  }
  Remove-Item $installer -ErrorAction SilentlyContinue
}
Write-Host "RESULT $mode runs=$n failed=$bad"
