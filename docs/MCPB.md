# mockingbird in Claude Desktop: the .mcpb bundle

> **Status:** plan, written 2026-12-12 for
> [#311](https://github.com/NirjharBhattacharjee/mockingbird/issues/311).
> Tasks 2 (the bundle, its packer and its test), 3 (the `bundle` CI
> job) and 4 (`release.yml` attaches it) are built, and task 5's docs are
> written. Still to do, by the owner: the manual check on a real Claude
> Desktop ([§7](#7-test-plan)) and the first release that carries the
> bundle. Then the table in §7 is filled in and this page's status becomes built. Each task in [§8](#8-tasks) updates this page in the PR that builds it, and moves the facts that outlive the plan into
> [MCP.md](./MCP.md) and [ARCHITECTURE.md](./ARCHITECTURE.md).

Claude Desktop installs a local MCP server from a `.mcpb` file by
double-click. This page plans one for mockingbird, so a Desktop user no
longer edits `claude_desktop_config.json` by hand.

In short, the bundle is the plugin's launcher in a zip, about 43 KB (nearly all of it the icon), one file
for every OS. It carries no engine. It starts the mockingbird the
installer put on the computer, and when there isn't one it tells Claude how
to install it. The reasons are in [§3](#3-the-issues-open-questions).

## 1. What a user gets

1. They download `mockingbird.mcpb` from the release page and double-click
   it. Claude Desktop shows the name, the icon and the description, and
   they click Install. There's nothing to configure.
2. With mockingbird already installed, every tool is in their next chat.
   `status` says what's ready.
3. Without it, the chat has one tool, `install_mockingbird`. Claude calls it
   and passes on the one command to paste into Terminal or PowerShell. They
   restart Claude Desktop and step 2 holds.

Updating the bundle is rare. It holds no engine, so a new mockingbird
release doesn't need a new bundle. The user updates mockingbird the way they
do today, by running the install command again.

## 2. Scope

In:

- A `mockingbird.mcpb` built from files already in the repo, attached to
  every release and every staging build, with its sha256 in `checksums.txt`.
- The launcher finding ffmpeg, whisper-server and Bun when a desktop app
  starts it.
- CI that installs the bundle the way Claude Desktop does and runs `status`
  and one `render` through it, on macOS, Linux and Windows.
- The docs a Desktop user reads.

Out, with the reason:

- The engine inside the bundle ([§4.5](#45-what-this-plan-doesnt-build)).
- Any download started by the bundle. It makes no network call at all.
- A listing in Claude's directory. Claude's docs say the directory no longer
  takes `.mcpb` submissions ([§9](#9-sources)).
- A signed bundle. It costs money ([§8](#needs-money)).
- Changes to tools so a chat with no file access can do a full edit
  ([§6](#6-risks), risk 1).

## 3. The issue's open questions

### Can the bundle run `mockingbird setup` itself?

It doesn't need to, and it shouldn't.

`setup` does two jobs. It downloads what's missing after asking, and it adds
mockingbird to each agent's config. For Claude Desktop the bundle is the
second job. The first is done by the time the bundle starts an engine.
`install.sh` and `install.ps1` run `models pull` and `models pull chrome`
themselves, and a Homebrew user runs them as that install's next step. If a
piece is still missing, `status` names it and the command that fetches it,
and Claude passes that on.

So the bundle never downloads, and the rule that a download needs the user's
yes is kept by not asking the question in a new place. Two things would get
in the way if it tried:

- On a Mac with no Homebrew, ffmpeg and whisper-cpp need Homebrew first, and
  Homebrew's installer asks for the Mac password in a terminal. No MCP
  server can answer that prompt.
- The yes has to come from the person. The engine's one question today, the
  look confirmation, uses MCP elicitation and falls back to the agent's word
  when the client can't ask. That fallback is fine for a look. It isn't for
  a 1.1 GB download.

When mockingbird isn't installed, the bundle tells the user. The agent in a
Desktop chat can't run a shell command, so the text gives one line a person
can paste.

### Which platforms, and how does the engine get in?

One bundle for macOS, Linux and Windows, and the engine doesn't get in.

The issue asks for "the engine binary" for each OS. There isn't one. The
engine ships as source and runs on Bun
([ARCHITECTURE.md §11](./ARCHITECTURE.md#11-packaging)), and the Go command
only finds it. `bun build --compile` is still out. It leaves out the
onnxruntime library VAD links against, and the engine also reads files
beside its source at run time: `guide.ts` reads `plugin/`, and
`motion/runner.ts` starts as its own process.

Putting the engine in the bundle would mean shipping Bun, the source and
`node_modules` once per platform. Measured in this checkout, Bun 1.4.2 is
55 MB and `onnxruntime-node` 1.30.0 is 287 MB with every platform's
libraries. That bundle still couldn't render, because render needs an
ffmpeg with libx264, which mockingbird never ships
([#154](https://github.com/NirjharBhattacharjee/mockingbird/issues/154)).
The user would open a terminal for ffmpeg anyway, and would now have two
engines on one computer.

The launcher is three scripts that already exist and are already tested:
`plugin/launch` (POSIX sh), `launch.cmd` and `launch.ps1`. The manifest
picks the right one per OS. Claude Desktop runs on macOS and Windows, with a
Linux beta since June 2026. The manifest lists all three, since any app that
reads MCPB can use the same file.

### Does `guide` cover every plugin playbook?

Yes for the text. `playbooks()` reads every `plugin/skills/*/SKILL.md` and
every `plugin/agents/*.md` when `guide` is called. Today that's 15 skills
and the reviewer, 16 topics, and `apps/daemon/test/guide.test.ts` lists all
16 by name, so a skill that `guide` skipped would fail the test. The
server's instructions already tell a client without the skills which topic
fits which job.

What `guide` doesn't serve is the 130 files beside the playbooks: the motion
kit, templates, sound effects and LUTs. It returns the folder they're in and
leaves the reading to the agent. With this bundle the folder is on the
user's disk, inside the installed mockingbird, so the paths are real. An
agent with file tools reads them as it does today. A Desktop chat with no
file tools can't, and that limit is risk 1 in [§6](#6-risks).

Claude's docs say the desktop app can also add this repo as a plugin
marketplace. Skills from a plugin then load in chat, but a plugin's local
server runs only in Cowork and Code sessions, not in chat. So the bundle is
what puts the tools in a chat, and `guide` is how that chat gets the
playbooks without the plugin.

## 4. Design

### 4.1 What's in the bundle

```
mockingbird.mcpb         a zip
├── manifest.json        from mcpb/manifest.json, with the version filled in
├── icon.png             512x512 256-colour PNG with transparency, made from docs/assets/logo.png
├── launch               plugin/launch, unchanged
├── launch.cmd           plugin/launch.cmd, unchanged
└── launch.ps1           plugin/launch.ps1, unchanged
```

The launch scripts are copied in when the bundle is packed. Git holds one
copy of each, in `plugin/`. The new files are `mcpb/manifest.json`,
`mcpb/icon.png` and `scripts/mcpb.ts`.

### 4.2 The manifest

```json
{
  "manifest_version": "0.3",
  "name": "mockingbird",
  "display_name": "mockingbird",
  "version": "0.0.0",
  "description": "Edit video on this computer: transcribe, cut, caption, frame and render.",
  "author": { "name": "Nirjhar Bhattacharjee", "url": "https://github.com/NirjharBhattacharjee" },
  "repository": { "type": "git", "url": "https://github.com/NirjharBhattacharjee/mockingbird.git" },
  "documentation": "https://github.com/NirjharBhattacharjee/mockingbird/blob/main/docs/MCP.md",
  "support": "https://github.com/NirjharBhattacharjee/mockingbird/issues",
  "icon": "icon.png",
  "license": "MIT",
  "server": {
    "type": "binary",
    "entry_point": "launch",
    "mcp_config": {
      "command": "/bin/sh",
      "args": ["${__dirname}/launch"],
      "platform_overrides": {
        "win32": { "command": "cmd", "args": ["/c", "${__dirname}\\launch.cmd"] }
      }
    }
  },
  "tools_generated": true,
  "prompts_generated": true,
  "compatibility": { "platforms": ["darwin", "win32", "linux"] }
}
```

Why each choice:

- `type: "binary"` is the type for a server that needs no runtime from the
  host. `/bin/sh` runs the script, so nothing depends on the zip keeping the
  file's execute bit.
- Windows goes through `cmd /c`, as `setup` already writes for every other
  agent, because many hosts can't start a `.cmd` file directly.
- There's no `tools` list. The tools come from whichever engine is
  installed, and a list copied into the manifest would go stale.
  `tools_generated` says so.
- There's no `user_config`. mockingbird has no key, account or setting to
  ask for.
- There's no `privacy_policies`. The field is for bundles that talk to a
  service, and this one talks to none.
- `version` is the release tag without its `v`. A staging build is
  `0.0.0-staging-<sha7>`, which is still semver.

### 4.3 Starting the server

Claude Desktop unpacks the bundle into its own folder, replaces
`${__dirname}` with that folder, and starts the command. From there the
launcher does what it does for the plugin. It looks for `mockingbird` on the
PATH, then in `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin`, or
on Windows in `%USERPROFILE%\.mockingbird\bin`, and becomes
`mockingbird mcp`. With none found it answers MCP itself with
`install_mockingbird`.

One change is needed. A Mac app started from the Dock gets launchd's PATH,
`/usr/bin:/bin:/usr/sbin:/sbin`, with no Homebrew folder. The installer's
shim adds only Bun's folder. When Bun didn't come from Homebrew, the engine
then can't find Homebrew's ffmpeg or whisper-server, and `status` reports
them missing on a computer that has both. Claude's docs don't say whether
Desktop adds to the PATH for an extension, so the launcher won't count on
it. Before it starts mockingbird, `launch` appends `~/.local/bin`,
`/opt/homebrew/bin` and `/usr/local/bin` to the PATH. Appended, so a PATH
the user set still wins. Windows apps inherit the user's PATH, so
`launch.cmd` stays as it is.

The not-installed text changes too. Today the sh launcher suggests
`brew install`, which needs Homebrew and an Apple silicon Mac. It should
give the `curl … install.sh | bash` line instead. That line works on macOS
and Linux, and it installs Homebrew after asking.

### 4.4 Building and releasing it

`scripts/mcpb.ts <version>` copies the five files into a temp folder, writes
the version into the manifest, validates it and packs `mockingbird.mcpb`. It
uses `@anthropic-ai/mcpb`, pinned as a dev dependency. That package is the
format's own packer, and it also exports the functions Claude Desktop uses
to unpack a bundle and work out its command, which the tests need
([§7](#7-test-plan)). It's MIT, it runs only in CI and on a contributor's
computer, and nothing in `apps/` or `packages/` imports it.

`release.yml` runs the script after it builds the Go command, runs
`scripts/mcpb.test.ts` against the packed file (`MOCKINGBIRD_MCPB`), adds it
to `checksums.txt`, and uploads it with the other assets. That covers tags
and staging pushes alike, so the owner can try the real file from a staging
build before any release has it. The link for users is
`…/releases/latest/download/mockingbird.mcpb`.

### 4.5 What this plan doesn't build

**The engine in the bundle.** Covered in [§3](#which-platforms-and-how-does-the-engine-get-in).
Three things would have to be true first: an engine that compiles to one
file, a way to get ffmpeg without a package manager that fits #154, and an
answer for two engines sharing `~/.mockingbird/data.db`, where a schema
change in the newer one could break the older. Each is its own decision for
the owner.

**The bundle running the installer after a yes in its settings.** MCPB's
`user_config` can show a checkbox that the user, not the model, ticks. That
would be an honest yes. It would save the terminal only on a Mac that
already has Homebrew, and it adds a background install to a small shell
script. Not worth it yet.

**A Node launcher.** Claude Desktop ships Node and its docs call Node the
best-supported server type. A launcher in JavaScript would be a third copy
of logic the sh and PowerShell scripts already hold, in a runtime the repo
doesn't use. If Claude Desktop refuses the sh launcher (risk 2), this is the
fallback, and the owner decides whether it fits the two-languages rule.

**`setup` writing `claude_desktop_config.json`.** `agents.ts` could add
Claude Desktop in a few lines. Then a user with the bundle and a `setup` run
sees every tool twice, and `setup` has no documented way to see an installed
extension. One way in per client is simpler.

## 5. Hard invariants

| Invariant | How the bundle meets it |
|---|---|
| Local-first, downloads only with the user's yes | The bundle makes no network call. Its one tool returns text. |
| No account, login or license | It asks for none. Claude Desktop wants its own sign-in before it installs any extension. That's the client's rule, and every other client still gets mockingbird without it. |
| Two languages | No new one. The launchers are the plugin's, and the pack script is TypeScript on Bun in `scripts/`. |
| One UI | It adds none. |
| Headless-testable | The tests in [§7](#7-test-plan) install and run it with no Claude Desktop. |
| Degrade, don't break | With no mockingbird it still starts and says how to install one. |
| Only the engine writes `data.db` | The bundle has no engine and never opens it. |
| Docs in the same PR | Each task in [§8](#8-tasks) names its docs. |

## 6. Risks

1. **A chat with no file tools can't do a full edit.** `frames` returns
   paths to stills, not pictures, and `motion`, `look` and `music` take a
   file the agent wrote. A Desktop chat has no way to read or write files
   unless the user adds a filesystem extension or works in Cowork or Code.
   What works in a plain chat is any tool that takes paths and returns
   text, such as `status`, `transcribe`, `pauses`, `scenes`, `measure`,
   `edit` and `render` from clips. That covers the issue's "done when". Closing the gap means tools that return
   images and take inline source. That changes tool results and their token
   cost, so it gets its own issue.
2. **Claude Desktop may not accept `/bin/sh` as a binary server's command.**
   The spec allows any command, and the tests use Desktop's own code to
   resolve it, but only a real install proves it. The fallback is in
   [§4.5](#45-what-this-plan-doesnt-build).
3. **Windows quoting.** Desktop's extension folder has a space in its path,
   and `cmd /c` with a quoted path is easy to get wrong. The CI test unpacks
   into a folder with a space for this reason.
4. **A Windows bug outside our control.** An open report says the install
   window closes with no message for any `.mcpb` on one Windows build of
   Claude Desktop ([§9](#9-sources)). The JSON config in MCP.md stays
   documented as the other way in.
5. **Tool time limits.** Claude's docs don't give Desktop's limit for one
   tool call. A long `transcribe` or `render` may be cut off. The manual
   check times one.
6. **Registered twice.** The bundle plus a hand-written config entry, or
   plus the plugin in a Cowork session, would show every tool twice. The
   docs say to use one.
7. **Unsigned.** A managed Team or Enterprise Desktop can block bundles that
   aren't on its allowlist, and an owner there has to upload ours. Whether
   Desktop warns a personal user about an unsigned bundle is on the manual
   check.
8. **Linux.** The Desktop beta's docs don't mention extensions. Unverified.
9. **The download link before the first release.** `latest/download/mockingbird.mcpb`
   is a 404 until the owner tags a release that has the file. Task 5 merges
   last for this reason.

## 7. Test plan

There's no headless Claude Desktop, so CI stands in for it with Desktop's
own loading code. `@anthropic-ai/mcpb` exports `unpackExtension` and
`getMcpConfigForManifest`, and its README says Claude for macOS and Windows
uses them to load bundles. The tests call those two, then speak MCP to the
command they return.

**On every PR, in `bun test`, on all three OSes** (`scripts/mcpb.test.ts`):

1. Pack the bundle. The manifest validates.
2. Unpack it into a temp folder with a space in its name.
3. Resolve the command for this OS.
4. Start it with an empty home and a short PATH. `initialize` answers, and
   `tools/list` is exactly `install_mockingbird`.
5. Start it again with a home that has the installer's shim, pointing at
   this checkout's engine. `tools/list` now has `render`, and `status`
   answers.

No ffmpeg or model is needed, so this runs in `check` and `check-other`.

**In a new `bundle` CI job, with ffmpeg, on macOS, Linux and Windows**
(`scripts/mcpb.integration.test.ts`, under `MOCKINGBIRD_INTEGRATION=1`):

1. Steps 1 to 3 again, with the shim in a temp home.
2. On macOS, start with `PATH=/usr/bin:/bin:/usr/sbin:/sbin`, as the Dock
   would. `status` must still report ffmpeg, which only passes if the
   launcher's PATH change works.
3. Call `render` on one second of `bench/fixtures/clip.mp4`. The MP4 exists,
   and `measure` gives its size, length and loudness.

The job's log carries the `status` JSON and the `measure` line per OS. Those
are the before-and-after numbers for the PR. It starts as not required, like
the other cross-OS jobs.

**At release.** `release.yml` runs the first test against the file it's
about to upload.

**By hand, on a real Claude Desktop** (the owner, from a staging build's
`mockingbird.mcpb`):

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

The results go into this table in task 5's PR.

## 8. Tasks

Five tasks, all free, each one PR under 30 files. They merge in this order
into `staging`.

| # | Task | Difficulty | Depends on | Docs in the PR |
|---|---|---|---|---|
| 1 | Make the launcher work when a desktop app starts it. `plugin/launch` appends `~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` to the PATH before it starts mockingbird, and its not-installed text gives the `install.sh` line in place of `brew install`. Tests beside the launcher's existing ones in `apps/daemon/test/setup.test.ts`: a short PATH and a stub `mockingbird` that prints the PATH it got. | easy | none | `plugin/README.md` |
| 2 | Build the bundle. `mcpb/manifest.json`, `mcpb/icon.png`, `scripts/mcpb.ts`, `@anthropic-ai/mcpb` pinned as a dev dependency, a `bun run mcpb` script, `*.mcpb` in `.gitignore`, and `scripts/mcpb.test.ts` as in [§7](#7-test-plan). | medium | none; after 1 so the packed launcher has the fix | this page, `ARCHITECTURE.md` §10 |
| 3 | Prove `status` and one `render` through the bundle in CI. `scripts/mcpb.integration.test.ts` and a `bundle` job in `ci.yml` on macOS, Linux and Windows. | medium | 1, 2 | `ARCHITECTURE.md` §14, `AGENTS.md` and `CONTRIBUTING.md` check tables |
| 4 | Attach the bundle to releases and staging builds. `release.yml` packs it, tests it, adds it to `checksums.txt` and uploads it. | easy | 2; after 3 | `ARCHITECTURE.md` §12 and §14, `SECURITY_PRIVACY.md` §7 |
| 5 | Tell users. Claude Desktop in `README.md`, `docs/README.md`, `docs/MCP.md` "Register it", `docs/AGENT_INSTALL.md` §4, `plugin/README.md` and `llms.txt`, with "use one way in, not two". Fill in the manual-check table and change this page's status to built. | easy | 4, the owner's manual check, and the first release with the bundle | those files |

Tasks 1 and 2 touch separate files, so two coders can take them at once.

### Needs money

None of the five tasks depends on these. The plan ships an unsigned bundle
with its sha256 in `checksums.txt`.

| What | Cost | What it would buy |
|---|---|---|
| A CA-issued code-signing certificate for `mcpb sign` | Set by the CA, usually a few hundred US dollars a year. No quote taken. | Claude Desktop could show who signed the bundle. `mcpb sign --self-signed` is free and proves nothing to a user, so the plan skips it. |
| Apple Developer Program, for Developer ID signing and notarization | US$99 a year | Only needed if a bundle ever carries a program we build ourselves, as the engine-in-the-bundle route would. This plan's bundle holds scripts only. |

### The owner runs these

- The manual check in [§7](#7-test-plan), from a staging build.
- The release that first carries the bundle. Task 4 changes the workflow.
  Only the owner's tag publishes it.
- A decision on risk 1, if a full edit in a plain Desktop chat matters.

Merging task 4 into `staging` makes the next staging build attach the
bundle. That's the workflow's existing per-push prerelease, not a release.

## 9. Sources

Read on 2026-12-12.

- MCPB's repository, <https://github.com/modelcontextprotocol/mcpb>:
  `README.md`, `MANIFEST.md` (spec 0.3, updated 2025-12-02), `CLI.md`,
  `src/cli/unpack.ts` and `src/shared/config.ts`. The npm package is
  `@anthropic-ai/mcpb`, at 2.1.2.
- Build a desktop extension with MCPB,
  <https://claude.com/docs/connectors/building/mcpb>: how users install a
  bundle, the platforms, the icon size, and the directory closing to MCPB.
- Install a local connector in the desktop app,
  <https://claude.com/docs/connectors/custom/add-unlisted>: the sign-in an
  install needs, and organization allowlists.
- Plugins overview, <https://claude.com/docs/plugins/overview>, and Decide
  what to include in your plugin,
  <https://claude.com/docs/connectors/building/what-to-build>: a plugin's
  local server runs in Cowork and Code, not in chat.
- Getting started with local MCP servers on Claude Desktop,
  <https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop>:
  bundles installed from a file are updated by hand, and where the logs are.
  It still mentions a directory submission form, which the page above says
  is closed.
- Claude Desktop on Linux (beta),
  <https://code.claude.com/docs/en/desktop-linux>.
- The Windows install-window report,
  <https://github.com/modelcontextprotocol/mcpb/issues/281>.
