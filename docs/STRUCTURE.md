# Code structure: domains and import rules

This page says where each capability lives in the engine and which code may
import which. The goal: to change one capability, you read its folder and
nothing unrelated. `scripts/imports.ts` checks the rules below as part of
`bun run lint`, so CI fails on a wrong import. Line limits per file live in
[`scripts/file-size.ts`](../scripts/file-size.ts).

## Layers

| Layer | Where | What goes in it |
|---|---|---|
| Package | `packages/*/src/` | Reusable mechanics with explicit inputs: decoding, VAD, Whisper, Chrome, project files, a project folder's versions. Knows nothing about MCP or the commands. |
| Domain | `apps/daemon/src/<domain>/` | The engine's decisions for one capability: which clips, which model, which filter graph. Knows nothing about MCP. |
| Tool surface | `apps/daemon/src/<domain>/tools.ts`, `<name>.schema.ts` | Each tool's schema and a thin handler: check the arguments, call the domain, format the reply. |
| MCP server | `apps/daemon/src/mcp/` | JSON-RPC (`server.ts`), prompts, the shared `Tool` type (`types.ts`) and argument parsers (`args.ts`), and `tools.ts`, which lists every domain's tools and defines `guide`. |
| Entry point | `apps/daemon/src/cli.ts`, `agent.ts`, `motion/runner.ts` | Started as a process; nothing imports it. |

## Domain map

`D` is `apps/daemon/src`, and each domain is a folder under it.

| Folder | What it owns | Tools |
|---|---|---|
| `D/transcript/` | Speech to text, the word cache and the dictionary. | transcribe, dictionary_list, dictionary_add |
| `D/inspect/` | Reading and measuring a file: its picture, its sound, a tracked point. | frames, scenes, scopes, pauses, measure, audio_stats, sync, track |
| `D/screen/` | Screen recordings: inspecting, normalising and rendering them. | screen_frames, screen_changes, screen_privacy, screen_watch, screen_normalize, screen_render |
| `D/project/` | A project's edit ops and export. | edit, export |
| `D/captions/` | Cues from words, their style and fonts. | captions |
| `D/effects/` | The effects catalog, filters, masks and subject mattes. | effects |
| `D/colour/` | A clip's or a project's grade, reference match, the LUT library and interchange files. `read/` shows and measures footage without changing it; `notes/` keeps what the user says about colour. | color_grade, color_read, color_notes, color_match, color_lut |
| `D/motion/` | HTML pages, the kit, the sandbox and look boards. | motion, look |
| `D/render/` | The finished file: framing and moves, the filter graph, the mix, loudness, music beds, stream copy and the segment cache, draft proxies, HTML overlays. Also the make_short prompt. | render, music |
| `D/install/` | Models, Chrome, fonts, whisper-server and the cache's caps. | status |
| `D/workspace/` | Projects and their folders, the library, and the server behind the page: its API, threads and turns. | none (`mockingbird projects`, `mockingbird workspace`) |

The playbooks' tool, `guide`, is defined in `D/mcp/tools.ts` and reads them
through `D/guide.ts`.

Some things are not where you might look for them:

- **Versions and threads** are in `packages/versions`, and what changed in
  words is in `packages/timeline/src/changes.ts`.
- **Captions** are drawn by render; the captions domain only makes the cues.
- **A grade's maths** is in `packages/grade`, and its effect is in
  `effects/catalog.ts`.

Three words that mean more than one thing here:

- **Normalising** is three separate jobs: loudness to −14 LUFS (render),
  a screen recording to constant frame rate and square pixels
  (`screen_normalize`), and HDR to SDR (`inspect/hdr.ts`: `frames`,
  `scopes` and `probe` need it too, and inspect can't import effects).
- **Music** made by a generator is sound mixed under the cut, so it sits
  with loudness in render. Motion is pictures.
- **Voices**: there's no voice or speech-synthesis code, only
  `mockingbird record` (the mic to a file). A domain gets a folder when it
  has code.

The setup, doctor, agents, uninstall and retire commands stay at the root
of `D` until a change splits them. `setup-checks.ts` holds the checks
`doctor` prints and `setup` fixes from.

## Import rules

The row may import the column:

| from \ to | package | domain | tool surface | MCP server | entry point |
|---|---|---|---|---|---|
| package | the package graph below | no | no | no | no |
| domain | yes | the domain graph below | no | no | no |
| tool surface | yes | yes | its own folder's `*.schema.ts` | `mcp/types.ts`, `mcp/args.ts` | no |
| MCP server | yes | `guide.ts` | only `mcp/tools.ts`, every `*/tools.ts` | yes | no |
| entry point | yes | yes | yes | yes | no |

Tests may import anything.

`PACKAGES` and `DOMAINS` in `scripts/imports.ts` are the lists of which
package and which domain may import which, each with its reason, and lint
names a wrong import.

**The workspace's page and window.** `apps/web` and `apps/desktop` are not
the engine. They import `packages/wire` and nothing else of ours: no other
package, and nothing under `apps/daemon`. What they know of the engine is
what its server sends them.

A file at the root of `D` belongs to no domain: it may import any domain,
and any domain may import it. Any folder under `D` must be in `DOMAINS`.

## Adding a domain or an edge

A new folder gets a row in the domain map and a line in `DOMAINS`. A new
arrow goes in `DOMAINS` or `PACKAGES` in `scripts/imports.ts`, with its
reason in the comment there, and the PR description says why. An edge that
would make a cycle means the shared code belongs lower down: move it instead.
