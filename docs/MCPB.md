# mockingbird in Claude Desktop: the .mcpb bundle

> **Status:** built, waiting on the manual checks below and the first release
> that carries the bundle
> ([#526](https://github.com/NirjharBhattacharjee/mockingbird/issues/526)).

Claude Desktop installs a local MCP server from a `.mcpb` file by
double-click. `mockingbird.mcpb` is a zip with `mcpb/manifest.json`, the icon
and the plugin's three launch scripts, about 43 KB, one file for macOS,
Windows and Linux. `scripts/mcpb.ts` packs it, `release.yml` attaches it to
every release and staging build with its sha256 in `checksums.txt`, and
[MCP.md](./MCP.md) tells a user how to install it. With mockingbird installed,
every tool is in the next chat. Without it the chat has one tool,
`install_mockingbird`, which says how to get it.

## Decisions

- **No engine in the bundle.** The engine runs from source on Bun. Shipping
  both once per platform would add hundreds of megabytes, a second engine
  would share `~/.mockingbird/data.db`, and it still couldn't render, since
  mockingbird never ships ffmpeg
  ([#154](https://github.com/NirjharBhattacharjee/mockingbird/issues/154)).
- **The bundle downloads nothing** and makes no network call. `setup` and the
  installers ask before a download, and `status` names what's missing.
- **No `tools` list in the manifest.** The tools come from whichever engine is
  installed, so a copied list would go stale. `tools_generated` says so.
- **`/bin/sh` is the command**, with `cmd /c` on Windows, so nothing depends on
  the zip keeping an execute bit. `launch` adds `~/.local/bin`,
  `/opt/homebrew/bin` and `/usr/local/bin` to the end of the PATH, because an
  app started from the Dock has no Homebrew folder on it.
- **`setup` doesn't write Claude Desktop's config.** With the bundle too, every
  tool would show twice, and `setup` has no documented way to see an installed
  extension.
- **The bundle is unsigned.** A managed Team or Enterprise Desktop can block
  it until an owner there allows it. Signing costs money: a code-signing
  certificate, usually a few hundred US dollars a year.

## How it's tested

There's no headless Claude Desktop, so `scripts/mcpb-harness.ts` uses the
functions Desktop loads a bundle with, `unpackExtension` and
`getMcpConfigForManifest` from `@anthropic-ai/mcpb`. It unpacks into a folder
with a space in its name, as Desktop's extension folder has, and starts the
server with a short PATH. `scripts/mcpb.test.ts` runs on every PR.
`scripts/mcpb.integration.test.ts` also calls `status` and `render`, on macOS
with the Dock's bare PATH.

## The owner's checks

Run on a real Claude Desktop with the `mockingbird.mcpb` from a staging build.

| Check | macOS | Windows | Linux beta |
|---|---|---|---|
| Double-click opens the install window with name, icon, description | | | |
| Any warning about an unsigned bundle | | | |
| `status` in a chat, with ffmpeg and whisper-server found | | | |
| One `render` of a short clip | | | |
| With no mockingbird: `install_mockingbird`, then install, restart, `status` | | | |
| A 30-minute `transcribe`: does Desktop cut the call off, and after how long | | | |
| Approving a look: does Desktop show the question | | | |
| With the plugin also added: are tools doubled in chat or Cowork | | | |

The 30-minute `transcribe` is there because Claude Desktop doesn't document
its limit on one tool call.

## Also worth knowing

- Claude's directory no longer takes `.mcpb` files, so the release page is the
  only way to hand the bundle out.
- If Claude Desktop refuses `/bin/sh`, the fallback is a launcher in Node,
  which Desktop ships. It would repeat the sh and PowerShell scripts in a
  runtime this repo doesn't use, so it needs the owner's decision.
- Nobody has checked whether the Linux beta takes extensions.
- An open report says the install window closes without a message for any
  `.mcpb` on one Windows build of Claude Desktop:
  [mcpb issue 281](https://github.com/modelcontextprotocol/mcpb/issues/281).
  The JSON config in [MCP.md](./MCP.md) is the other way in.
- The bundle spec is `MANIFEST.md` in
  [modelcontextprotocol/mcpb](https://github.com/modelcontextprotocol/mcpb),
  version 0.3.
