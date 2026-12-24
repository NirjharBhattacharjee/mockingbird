import { existsSync, readFileSync, writeFileSync } from "node:fs";

/** The lines scripts/install.sh adds to a shell profile, exactly. */
const LINES = '\n# Added by the mockingbird installer\nexport PATH="$HOME/.local/bin:$PATH"\n';

// Read as Latin-1, where every byte is a letter of its own, so whatever the
// file is written in comes back byte for byte.
export const hasLines = (profile: string) =>
  existsSync(profile) && readFileSync(profile, "latin1").includes(LINES);

/** Takes the installer's lines out of a shell profile, as often as they're in it. */
export const takeLines = (profile: string) =>
  writeFileSync(profile, readFileSync(profile, "latin1").replaceAll(LINES, "\n"), "latin1");

/**
 * Takes `folder`, in any of the ways it's spelled, out of the user's PATH on
 * Windows, as scripts/install.ps1 put it in, and leaves the rest as it was written: a `%USERPROFILE%` isn't
 * expanded, and the value keeps its type (#878). It all happens in PowerShell,
 * since a path read through a console's code page can lose letters. Setting a
 * variable that isn't there is what tells open programs that PATH changed.
 */
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($env:MB_KEY, $true)
$path = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
$folders = @($env:MB_FOLDER.Split(';') | ForEach-Object { $_.Replace('/', '\\').TrimEnd('\\') })
$rest = @($path.Split(';') | Where-Object { $folders -notcontains $_.Replace('/', '\\').TrimEnd('\\') }) -join ';'
if ($rest -cne $path) {
  $key.SetValue('Path', $rest, $key.GetValueKind('Path'))
  [Environment]::SetEnvironmentVariable('MB_FOLDER', $null, 'User')
  Write-Output 'removed'
}
`;

/** Whether any was there. `key` is where under HKEY_CURRENT_USER the PATH is; a test has its own. */
export function removeFromPath(folders: string[], key = "Environment"): boolean {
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
      { env: { ...process.env, MB_KEY: key, MB_FOLDER: folders.join(";") }, stderr: "pipe" },
    );
    if (r.exitCode === 0) return r.stdout.toString().includes("removed");
    error = `PowerShell exited with ${r.exitCode}`;
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  throw new Error(`${error}. ${by}`);
}
