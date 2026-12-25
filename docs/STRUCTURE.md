# Code structure: domains and import rules

This page says where each capability lives in the engine and which code may
import which. The goal: to change one capability, you read its folder and
nothing unrelated. `scripts/imports.ts` checks the rules below as part of
`bun run lint`, so CI fails on a wrong import. Line limits per file are in
[AGENTS.md §File size](../AGENTS.md#file-size), checked by
`scripts/file-size.ts`.

The engine is in this layout. The files left at the root of
`apps/daemon/src/` are the commands, setup, and the few pieces that no one
domain owns, such as the guide.

## Layers

| Layer | Where | What goes in it |
|---|---|---|
| Package | `packages/*/src/` | Reusable mechanics with explicit inputs: decoding, VAD, Whisper, Chrome, project files, a project folder's versions. Knows nothing about MCP or the commands. |
| Domain | `apps/daemon/src/<domain>/` | The engine's decisions for one capability: which clips, which model, which filter graph. Knows nothing about MCP. |
| Tool surface | `apps/daemon/src/<domain>/tools.ts`, `<name>.schema.ts` | Each tool's schema and a thin handler: check the arguments, call the domain, format the reply. |
| MCP server | `apps/daemon/src/mcp/` | JSON-RPC (`server.ts`), prompts, the shared `Tool` type (`types.ts`) and argument parsers (`args.ts`), and `tools.ts`, which lists every domain's tools and defines `guide`. |
| Entry point | `apps/daemon/src/cli.ts`, `agent.ts`, `motion/runner.ts` | Started as a process; nothing imports it. |

## Domain map

`D` is `apps/daemon/src`. "Today" is where the code is before its move.

| Domain | Subdomain | Tools | Today | Folder |
|---|---|---|---|---|
| Transcript | speech to text, word cache, dictionary | transcribe, dictionary_list, dictionary_add | moved: `transcript/tools.ts`, `transcribe.ts`, `words.ts`, `clips.ts`, `dictionary.ts`; `transcribe.ts` at `D` stays as the command; `packages/{asr,vad,store}` | `D/transcript/` |
| Inspection | picture: frames, scenes, scopes | frames, scenes, scopes | moved: `inspect/tools.ts`, `frames.ts`, `scenes.ts`, `scopes.ts`, `probe.ts` | `D/inspect/` |
| | sound: pauses, measure, stats, sync | pauses, measure, audio_stats, sync | moved: `inspect/pauses.ts`, `audio-stats.ts`, `sync.ts` | `D/inspect/` |
| | tracking | track | moved: `inspect/track.ts` | `D/inspect/` |
| Screen recording | inspection | screen_frames, screen_changes, screen_privacy, screen_watch | moved: `screen/tools.ts`, `screen/inspection/` | `D/screen/` |
| | normalise, render | screen_normalize, screen_render | moved: `screen/tools.ts`, `screen/render.ts`; `packages/video` | `D/screen/` |
| Project | edit ops, export | edit, export | moved: `project/tools.ts`, `edit.ts`, `export.ts`; `packages/timeline` | `D/project/` |
| | versions and threads | (`edit` and `motion` save a version) | `packages/versions`; what changed in words is `packages/timeline/src/changes.ts` | no folder yet |
| Captions | cues from words, style, fonts | captions | moved: `captions/tools.ts`, `cues.ts`, `style.ts`, `burn.ts`; render draws them, in `render/segmented.ts` and `render/pass.ts`, and gives them to ffmpeg as one input, `render/caption-track.ts`; `packages/captions` | `D/captions/` |
| Effects | catalog, filters, masks, subject mattes | effects | moved: `effects/tools.ts`, `catalog.ts`, `filters.ts`, `masks.ts`, `subject.ts`; `packages/matte` | `D/effects/` |
| Colour | the film grade of a project or a file, reference match, the LUT library and interchange files | color_grade, color_match, color_lut | new: `colour/tools.ts`, `match.ts`, `library.ts` (#560); `see.ts` (a shot's pixels and faces), `grade.ts` (which shots share a grade), `project.ts` (a project's footage graded and saved), `sheet.ts` (the before and after); the grade's maths is `packages/grade`, the face finder `packages/matte`, the effect is in `effects/catalog.ts` | `D/colour/` |
| Motion | HTML pages, the kit, the sandbox | motion | moved: `motion/tools.ts`, `run.ts`, `kit.ts`, `runner.ts`; `packages/motion` | `D/motion/` |
| | look boards | look | moved: `motion/look.ts` | `D/motion/` |
| Render | types, camera movement (framing, moves), filter graph, mix | render, the make_short prompt | moved: the mix, `render/mix.ts`; the types, `render/types.ts`; camera movement, `render/camera.ts`; the filter graph, `render/graph.ts` | `D/render/` |
| | loudness to −14 LUFS | | moved: `render/loudness.ts` | `D/render/` |
| | music beds | music | moved: `render/tools.ts`, `render/music.ts` | `D/render/` |
| | the cut: a path and its clips, or a project | | moved: `render/cut.ts` (the checks, the batches of a long edit), `render/pass.ts` (captions and texts drawn, the last ffmpeg pass, the reply), `render/project.ts`; `render/tools.ts` has the `render` tool and `render/render.schema.ts` its input | `D/render/` |
| | stream copy, segment cache | | moved: `render/copy.ts`, `render/segments.ts`, `render/segmented.ts` | `D/render/` |
| | draft proxies | | moved: `render/proxy.ts` | `D/render/` |
| | HTML overlays on clips | | moved: `render/overlays.ts` | `D/render/` |
| Install | models, Chrome, fonts, whisper-server, runtime, the cache's caps | status | moved: `install/tools.ts` (the `status` tool), `install/status.ts` (the report, whose dictionary word count `cli.ts` passes in), `pull.ts` (`models pull`), `cache.ts` (#586), `whisper.ts` (the whisper-server build, finding, downloading and starting it), `probes.ts` (what ffmpeg was built without), `download.ts` (the pinned models and downloading one), `chrome.ts` (the pinned Chrome), `fonts.ts` and `style-fonts.ts` (the pinned fonts), `unpack.ts` (one pull at a time, unpacking), `models-command.ts` (`mockingbird models` and `models use`, whose store access `cli.ts` passes in); `runtime.ts` (paths, model and language choice) still at `D` | `D/install/` |
| Workspace | projects, their folders, the library | none: `mockingbird projects` | new: `workspace/projects.ts`, `library.ts`, `command.ts`; `packages/store` (`workspace.db`), `packages/versions` | `D/workspace/` |
| | the server: the page, its API, threads and their turns | none: `mockingbird workspace` | new: `workspace/server.ts`, `auth.ts`, `api.ts`, `runs.ts`, `agents.ts`, `usage.ts`, `page.ts`, `serve.ts`; `packages/agents`, `packages/wire` | `D/workspace/` |
| Playbooks | the plugin's skills | guide | guide.ts; the tool is in `mcp/tools.ts` | `D/guide.ts` |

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

**Package graph.** `audio`, `store`, `agents`, `grade` and `privacy` import no package.
`vad` and `matte` import `privacy`, as every file that loads a model must: it turns onnxruntime's telemetry off.
`asr`, `vad`, `video` and `motion` may import `audio` (`motion` only for
`@mockingbird/audio/children`, which kills a program and all it started); `captions` may import
`motion`; `timeline` may import `captions`; `versions` may import `timeline`;
`wire` may import `agents`, for the types an agent's events share with the page, and
`grade`, for the settings of a clip's grade.

**The workspace's page and window.** `apps/web` and `apps/desktop` are not
the engine. They import `packages/wire` and nothing else of ours: no other
package, and nothing under `apps/daemon`. What they know of the engine is
what its server sends them.

**Domain graph** (folders under `D`):

| Domain | May import |
|---|---|
| install | — |
| inspect | install |
| transcript | inspect, install |
| effects | inspect (track's path points), install |
| colour | inspect (`samples`, `scenes`, `probe`), effects (the filters a sheet is drawn through), render (a clip's framing), project (one edit saves every clip's grade), install |
| motion | inspect (`probe`, HDR to SDR), install |
| screen | motion, install |
| captions | transcript, motion, install |
| project | transcript, captions, inspect (`probe`, for export), install |
| render | effects, captions, motion, project, transcript, inspect, install |
| workspace | colour (the colour tab's Match calls `matchFiles`), render (`place` and `onClips`, for the frames a clip and what's over it are on), inspect (`probe`, for a timeline's frame rate), install (the cache's trim) |

A file at the root of `D` belongs to no domain: it may import any domain,
and any domain may import it. Any folder under `D` must be in the domain
graph.

## Adding a domain or an edge

Add the folder or the arrow to this page and to `DOMAINS` or `PACKAGES` in
`scripts/imports.ts` in the same PR, and say why in the PR description. An
edge that would make a cycle means the shared code belongs lower down:
move it instead.
