# Agent workflow

> This file governs every agent working in this repository — human-invoked
> or automated, including the skills in [`agent-skills/`](./agent-skills)
> (`new-feature`, `code-structure`, `evidence-driven-testing`,
> `before-and-after`, `coderabbit-loop`, `ponytail`, `unslop`). It's the
> repo-specific fill-in that collection's own template asks for.
> **Read [docs/PHILOSOPHY.md](./docs/PHILOSOPHY.md) and
> [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) first**, plus
> [docs/STRUCTURE.md](./docs/STRUCTURE.md) for where code goes and what may import what,
> [docs/DATABASE.md](./docs/DATABASE.md) for any change touching `data.db`,
> [docs/MCP.md](./docs/MCP.md) for any change to a tool and
> [docs/WORKSPACE.md](./docs/WORKSPACE.md) for any change to the workspace — this file
> condenses them into checklist form; it doesn't replace them.

## Workflow

1. **Isolate — `/new-feature`.** Every new feature starts in a fresh Git
   worktree branched from `origin/staging`. Never build on `main`. Worktrees
   live in `.worktrees/` (already gitignored), branch prefix `agent/`.
2. **Build — `/code-structure`.** Maps onto this repo's existing split
   ([ARCHITECTURE.md §10](./docs/ARCHITECTURE.md#10-repository-layout)):
   `packages/*` (`asr`, `vad`, `matte`, `audio`, `captions`, `motion`, `store`,
   `timeline`) **is** the service layer — reusable mechanics, explicit inputs,
   structured returns. `apps/daemon` (the engine: the MCP server, its tools
   and the commands) **is** the orchestration layer — it owns *which* clips,
   *which* model, *what* filter graph. Don't let platform-specific logic
   leak out of `audio`/`captions`/`motion` into the engine, and don't let
   `packages/*` import from `apps/*` — that boundary is load-bearing, not a
   style preference. `apps/cli` (Go) only finds the engine and hands it each
   command; it never opens `data.db`.
3. **Prove — `/evidence-driven-testing`.** Evidence for an engine change is
   measured: render time, loudness, WER, a frame from the output, or the
   tool's output before and after, not a claim. A change to what a render
   looks like gets stills from the real output.
4. **Ship — `/before-and-after`, then `/coderabbit-loop`.** Use
   `before-and-after` for a change to what a render looks like (two
   stills); otherwise ship with measured before/after numbers in the PR
   description. Run `/coderabbit-loop` until the task is complete: either
   CodeRabbit's latest review has zero actionable comments and zero
   unresolved threads, or CodeRabbit can't review (rate-limited, down, or
   skipped) and a local `/code-review` at medium has every finding fixed.
   Read [§Hard invariants](#hard-invariants) first: CodeRabbit
   flags things with no awareness of this repo's constraints, so the fixing
   agent (you) is the actual check against a CodeRabbit suggestion crossing
   one of them. Every push starts a review and the free plan allows about
   one an hour across the account, so don't post `@coderabbitai review`
   after a push.

## Writing for humans

Run `/unslop` over anything a person will read before committing, posting,
or sending it: commit messages, PR title/body, doc edits, code comments,
closing replies. Apply it to text you wrote or changed, not prose you
didn't touch.

## Hard invariants

Non-negotiable. If a CodeRabbit comment, a feature request, or your own
judgment call would cross one of these, **stop and flag it — do not
silently implement it**, regardless of how reasonable the suggestion looks
in isolation. This list exists specifically so automated loops like
coderabbit-loop have something to check a "fix" against.

**Product / philosophy** — from [PHILOSOPHY.md §3](./docs/PHILOSOPHY.md#3-non-negotiables):

- No paywall, usage cap, credits, metering, license key, or "free now, paid
  later" plan, ever, for any feature — enterprise features included. Open
  source, not open core. The workspace may show what the user's own agent
  used and its provider's limits; mockingbird limits nothing by them.
- No discriminatory content or behavior, anywhere in the project, on any
  basis.
- No telemetry/analytics by default; if ever added, opt-in and separate
  from onboarding.
- No required account, login, or license server.
- No exception to local-first: the *only* network calls anywhere in the
  system are explicit, user-approved downloads: `mockingbird models pull`,
  and `mockingbird setup`, which runs that same download and `brew install`
  only after the user says yes (or passes `--yes`)
  ([ARCHITECTURE.md §9](./docs/ARCHITECTURE.md#9-everything-is-local)).
  The workspace's server makes no call out. It listens on `127.0.0.1` with
  a token on every request, and on another address only while the user has
  remote access on.
- No CLA — contributor licensing is DCO-only
  ([CONTRIBUTING.md §11](./CONTRIBUTING.md#11-contributor-licensing--dco-not-a-cla)).

**Technical** — from [ARCHITECTURE.md §2](./docs/ARCHITECTURE.md#2-core-principles):

- Two languages, each in its own place. The engine (`apps/daemon` and every
  `packages/*`) is TypeScript on Bun. The workspace's UI (`apps/web`) is
  TypeScript bundled by Bun, and its desktop shell (`apps/desktop`) is
  TypeScript on Electron. The user-facing command (`apps/cli`) is Go. Go lives nowhere else, and never a `.swift`/`.mm`/`.rs` file we
  write or compile ourselves. Third-party binaries are consumed as
  subprocesses or prebuilt native modules.
- One UI. The workspace is a web app the engine serves. `apps/desktop`
  (Electron) opens it and starts the engine: no editing logic, no updater,
  no page but the engine's. No native GUI toolkit.
- The workspace's rules ([WORKSPACE.md §2](./docs/WORKSPACE.md#2-rules-the-workspace-is-built-inside)):
  no git words in its UI (commit, branch, merge, SHA, worktree), a change
  shown in pictures before words, and no agent vendor required or favoured.
  Agents are CLIs the user brings, behind `packages/agents`' one interface.
- Tailwind and shadcn/ui only in `apps/web`. Motion pages, the kit and the
  styles stay canvas and hand-written CSS.
- `packages/*` never imports from `apps/*`, and imports follow
  [STRUCTURE.md](./docs/STRUCTURE.md)'s rules (`scripts/imports.ts`).
- Every editing tool must run and be testable with no GUI, mic or
  permission prompt — a change that breaks headless testability is a design
  problem to raise, not merge around. The workspace's server and UI are
  tested with a scripted agent and the pinned headless Chrome.
- A dependency dying degrades functionality; it never breaks every tool
  ("degrade, don't break").
- **Only the engine writes `data.db`**, through `packages/store` (any engine
  process may; WAL serialises them), and `workspace.db` the same way.
  `apps/cli`, `apps/web` and `apps/desktop` never open either; see
  [DATABASE.md §1](./docs/DATABASE.md#1-design-goals-for-this-schema).
- Any PR changing architecture, data handling, a model, or a tool must
  update the relevant doc (`ARCHITECTURE.md` / `SECURITY_PRIVACY.md` /
  `MODELS.md` / `DATABASE.md` / `MCP.md` / `WORKSPACE.md`) in the same PR
  ([ARCHITECTURE.md §17](./docs/ARCHITECTURE.md#17-versioning--how-this-doc-evolves)).

## Multi-agent rules

- Never commit directly to `main`.
- One worktree and one branch per task and per agent — never reuse or
  modify another agent's worktree, branch, or uncommitted work.
- **Scope check** before starting: `gh pr list` and skim changed files
  (`gh pr diff <n> --name-only`); check for uncommitted work in shared
  checkouts. On overlap, stop and ask for direction.
- Never force-push to `main`, never plain `--force` anywhere — only
  `--force-with-lease`, only on your own task branch.
- Resolve lockfile (`bun.lock`) conflicts by regenerating, never by
  hand-merging.
- Worktrees don't isolate shared resources: confirm a dev-server port
  answers *your* process (`lsof -i :<port>`) before trusting it, and don't
  run schema experiments against a shared `data.db`.
- If a conflict can't be resolved confidently, stop and report instead of
  guessing.

## Pacing and cost

Usage is shared across every session, so waste in one session takes work
from the others. The general rules (one engineer per project, model
choice, merge pacing, CI waiting, reporting) are in `~/.claude/CLAUDE.md`.
This repo tightens them in these ways:

- **Parallel sessions only on separate files**, each in its own worktree
  (see [Multi-agent rules](#multi-agent-rules)).
- **Keep PRs under 100 changed files** and stacked at most one level deep.
  Count with `gh pr view <n> --json changedFiles`, because `--json files`
  stops at 100.
- **CodeRabbit is the reviewer.** Run `/code-review` locally only when
  CodeRabbit can't review (rate-limited, down, or it skipped the PR). Make
  one push per review round, with every fix from that round in it, and
  don't push just to set off a review.
- **Workspace work ([#367](https://github.com/NirjharBhattacharjee/mockingbird/issues/367))
  goes into `staging`.** Branch from `origin/staging` and open the PR
  against it. The owner tries it there before `staging` is merged to `main`.
- **Run integration tests** only for a change to
  `packages/{audio,vad,asr,captions,motion}`, a tool, or an integration
  test or its setup, as in [§Commands & checks](#commands--checks).

## Completing a task

1. Keep changes limited to the assigned task.
2. Run the checks in [§Commands & checks](#commands--checks).
3. Assemble evidence into a before/after pair (measured numbers, or stills
   from a render).
4. Commit with a clear message, signed off (`git commit -s`, the `dco` CI
   job checks it; run the message through `/unslop`). If this PR is next
   to merge, rebase onto latest `origin/staging` and rerun the checks.
5. Push (`git push -u origin <branch>`; after a rebase of an
   already-pushed branch, `--force-with-lease`).
6. Open the PR — body explains what changed, how it was tested, before/after
   proof, and risks/follow-up. Run title and body through `/unslop`.
7. Run `/coderabbit-loop` until the task is complete: either CodeRabbit's
   latest review has zero actionable comments and zero unresolved threads,
   or CodeRabbit can't review (rate-limited, down, or skipped) and a local
   `/code-review` at medium has every finding fixed.
8. End by presenting the PR URL.

Do not merge the PR unless explicitly instructed. Keep the worktree until
the PR is merged or closed.

## File size

Every tracked text file has a line limit, checked by
`scripts/file-size.ts` as part of `bun run lint` (so CI runs it). The
first rule that matches a path wins:

| Files | Max lines |
|---|---|
| Generated, vendored, data (`**/vendor/**`, test snapshots, `*.cube`, `bun.lock`, `bench/fixtures/**`, the built `kit.js`/`styles.js`/`styles/index.ts`, `styles/roles.json` from `scripts/style-roles.ts`) | none |
| Entry points and tool handlers (`mcp/**`, `*/tools.ts`, `cli.ts`, `agent.ts`, `motion/runner.ts` under `apps/daemon/src`, and `apps/cli/main.go`) | 200 |
| Tests (`*.ts` under `test/`, `*.test.ts`, `*_test.go`) | 600 |
| Docs, schemas and config (`*.schema.ts`, `*.md`, `*.json`, `*.yml`, `*.toml`) | 500 |
| Everything else (code, HTML, shell) | 350 |

Files over their limit when the check landed are listed in
`scripts/file-size-allowlist.json`, each capped at its size then. That list
can only shrink: a listed file may not grow, and once it's within its limit
the check tells you to delete its entry. For a new file, split it by
responsibility. Don't split it mechanically or squeeze code onto fewer lines
just to pass. A new exception needs an entry with a `why` that a reviewer
agrees with. What's left on the list stays on purpose: the motion-graphics
style files, two self-contained tutorial pages, `scripts/install.sh` and the
music generators' library, each with its reason in the entry.

## Commands & checks

Mirrors [ARCHITECTURE.md §14](./docs/ARCHITECTURE.md#14-cicd-pipeline) /
[CONTRIBUTING.md §8](./CONTRIBUTING.md#8-tests--ci-gate), which also lists
the local setup the integration tests need.

| Check | Command | In CI |
|---|---|---|
| Install (deterministic) | `bun install --frozen-lockfile` | yes |
| Typecheck, all workspaces | `bun run typecheck` | yes |
| Lint + format (Biome), file size, import rules | `bun run lint` (`bun run format` to fix) | yes |
| Unit tests | `bun run test` | yes |
| Workspace page tests (pinned Chrome, ffmpeg) | `MOCKINGBIRD_INTEGRATION=1 bun run test apps/web/test` | yes, `web` on macOS and Linux, not yet required |
| Integration tests (real VAD, whisper-server, ffmpeg) | `bun run test:integration` | no — run locally for any change to `packages/{audio,vad,asr,captions,motion}`, a tool, or an integration test or its setup |
| Claude Desktop bundle (ffmpeg, no model) | `MOCKINGBIRD_INTEGRATION=1 bun test scripts/mcpb.integration.test.ts` | yes, `bundle` on Linux and Windows, `web` on macOS after the merge, not yet required |
| Build smoke test | `bun build --compile` | not yet — onnxruntime's dylib isn't embedded |
| Go command (`apps/cli`) | `cd apps/cli && gofmt -l . && go vet ./... && go test -race ./...` | yes |
| Whisper model comparison | `bun run bench:models` | no — run locally before changing the default model (MODELS.md §6) |

A `bun test` run, an integration one too, uses a throwaway `MOCKINGBIRD_HOME`
(`scripts/test-home.ts`). An integration run links the finished files of the real
`models/` and `bin/` into it, copies those of `fonts/`, and shares nothing else (a half-finished
`.part` or `.tmp` isn't shared, so a resumed download can't append to a real
one), so it never opens your real `data.db` or trims your real cache. The
workspace's projects folder is inside it too (`MOCKINGBIRD_PROJECTS`).

For render work, the evidence is the render's time, its loudness
(`ffmpeg -af ebur128`) and stills from it, before and after. For
transcription, WER and time from `bench:models`.

## Environment quick reference

- Runtime: Bun ≥ 1.4 — full stack table in
  [ARCHITECTURE.md §3](./docs/ARCHITECTURE.md#3-technology-stack).
- Platforms: macOS, Linux (x64, arm64) and Windows (x64). Development and
  the measured numbers are on an Apple Silicon Mac; CI runs all three.
- Data dir: `~/.mockingbird/` — `data.db` (schema:
  [DATABASE.md](./docs/DATABASE.md)), `models/`, `logs/` (install logs).
- **License: MIT** ([LICENSE](./LICENSE)). Don't add per-file license
  headers, and don't copy in code under a license that isn't MIT-compatible
  (e.g. GPL); third-party code with a different license goes in its own
  repo, like `agent-skills`.

## Local test infrastructure

- `bench/fixtures/` — two synthetic clips (`hello.wav`, `short.wav`) made
  with macOS `say`, and a two-second `clip.mp4` made with ffmpeg; regenerate with `bun run fixtures`. There's no corpus
  of real footage or edit-quality eval yet.
- Integration tests use `base.en`, not the shipping-size `large-v3`
  (see [MODELS.md](./docs/MODELS.md)).
- Tool tests (`apps/daemon/test/mcp.test.ts`) check the ffmpeg filter graph
  a tool builds as a string, and the integration tests run it on fixtures —
  copy that pattern rather than mocking modules.
- No mic, GUI or permission is needed for any tool.

## What can't be tested locally / in CI

- Whether an edit is *good* (pacing, framing, caption placement) — needs a
  person watching the render; the plugin's reviewer agent
  (`plugin/agents/reviewer.md`) checks what can be measured.
- The upgrade from v0.3.2 (`retire.ts` removing the launchd agent and giving
  Fn back) — needs a Mac that ran dictation; the unit tests fake `launchctl`
  and `defaults`.

## Skill sources

The skills live in [`agent-skills/`](./agent-skills), a git submodule of
[NirjharBhattacharjee/skills](https://github.com/NirjharBhattacharjee/skills).
It's a separate repo on purpose: it has its own history and pull requests,
and `before-and-after` is PolyForm Shield licensed, which mockingbird's
code can't be (see [PHILOSOPHY.md §3](./docs/PHILOSOPHY.md#3-non-negotiables)).
Nothing in `apps/` or `packages/` imports from it.

Fetch it and make the skills available to Claude Code in this project:

```sh
git submodule update --init
mkdir -p .claude/skills
for f in agent-skills/*/SKILL.md; do d="$(dirname "$f")"; ln -sfn "../../$d" ".claude/skills/$(basename "$d")"; done
```

To move to a newer version of the skills, run
`git -C agent-skills pull` and commit the updated `agent-skills` pointer.

| Skill | Source |
|---|---|
| `new-feature`, `code-structure`, `evidence-driven-testing` | the skills repo itself |
| `before-and-after` | vendored there from `vercel-labs/before-and-after` (PolyForm Shield 1.0.0) |
| `coderabbit-loop` | rewritten there for CodeRabbit from `greptileai/skills`' greploop (MIT) |
| `ponytail` | vendored there from `DietrichGebert/ponytail` (MIT) |
| `unslop` | vendored there from `cursor/plugins (pstack)` (MIT) |
