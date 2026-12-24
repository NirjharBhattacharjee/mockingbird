/**
 * Takes `folder` out of the user's PATH on Windows, as scripts/install.ps1
 * put it in, and leaves the rest as it was written: a `%USERPROFILE%` isn't
 * expanded, and the value keeps its type (#878). It all happens in PowerShell,
 * since a path read through a console's code page can lose letters. Setting a
 * variable that isn't there is what tells open programs that PATH changed.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:MB_KEY, $true)
$path = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$folder = $env:MB_FOLDER.Replace('/', '\\').TrimEnd('\\')
$rest = @($path.Split(';') | Where-Object { $_.Replace('/', '\\').TrimEnd('\\') -ne $folder }) -join ';'
if ($rest -cne $path) {
  $key.SetValue('Path', $rest, $key.GetValueKind('Path'))
  [Environment]::SetEnvironmentVariable('MB_FOLDER', $null, 'User')
}
`;

/** `key` is where under HKEY_CURRENT_USER the PATH is; a test has its own. */
export function removeFromPath(folder: string, key = "Environment"): void {
  const by = "Take it out in Settings → System → About → Advanced system settings";
  let error: string;
  try {
    const r = Bun.spawnSync(
      [
        "powershell",
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(SCRIPT, "utf16le").toString("base64"),
      ],
      { env: { ...process.env, MB_KEY: key, MB_FOLDER: folder }, stderr: "pipe" },
    );
    if (r.exitCode === 0) return;
    error = `PowerShell exited with ${r.exitCode}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  throw new Error(`${error}. ${by}`);
}
