# Contributing to mockingbird

> **Status:** v1.0.0 came out on 2026-11-21. Work goes into the `staging`
> branch, and releases are made from `main`. Where a check or a process
> below doesn't exist yet, it says so.
> **Owner:** bhattacharjeenirjhar26@gmail.com
> **Last updated:** 2026-12-24

Thank you for considering contributing. mockingbird is built on the belief
that useful software should be free and open to everyone — see
[docs/PHILOSOPHY.md](./docs/PHILOSOPHY.md) for why this project exists.
**Every contributor, human or AI agent, is expected to have read that
document and this one before opening an issue or a PR.** Not as a formality
— the non-negotiables in `PHILOSOPHY.md §3` (always free, open to everyone,
local-first, no exceptions) will be enforced in review, and knowing them up
front saves everyone a declined PR.

## Table of contents

1. [Required reading, in order](#1-required-reading-in-order)
2. [Code of Conduct](#2-code-of-conduct)
3. [Ways to contribute](#3-ways-to-contribute)
4. [Before you start — talk first for anything non-trivial](#4-before-you-start--talk-first-for-anything-non-trivial)
5. [Development workflow](#5-development-workflow)
6. [Coding standards](#6-coding-standards)
7. [Commit messages](#7-commit-messages)
8. [Tests & CI gate](#8-tests--ci-gate)
9. [Docs move in the same PR as the change](#9-docs-move-in-the-same-pr-as-the-change)
10. [Pull request process](#10-pull-request-process)
11. [Contributor licensing — DCO, not a CLA](#11-contributor-licensing--dco-not-a-cla)
12. [Reporting security issues](#12-reporting-security-issues)
13. [For AI agents contributing](#13-for-ai-agents-contributing)
14. [Recognition](#14-recognition)
15. [Open gaps in this process](#15-open-gaps-in-this-process)

---

## 1. Required reading, in order

Before anything else, read these — short, and they resolve most "would this
be accepted?" questions on your own:

1. [docs/PHILOSOPHY.md](./docs/PHILOSOPHY.md) — why this exists, and the
   non-negotiables (always free, open to everyone, local-first) that no PR
   may cross, regardless of how good the feature is otherwise.
2. [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) — the stack, the core
   principles (§2), and the package boundaries your code has to respect.
3. [docs/SECURITY_PRIVACY.md](./docs/SECURITY_PRIVACY.md) — the threat
   model and data-handling rules. Any change touching audio, transcripts,
   network calls, or storage is reviewed against this doc specifically.
4. [docs/MODELS.md](./docs/MODELS.md) — if you're touching ASR/VAD code,
   know what's already there before adding a fourth model or a new
   dependency.
5. This document.

If a PR description or issue makes clear the author skipped these (proposing
a paid tier, a cloud API call, a telemetry default), it will be redirected
back to `PHILOSOPHY.md` before any code review happens.

## 2. Code of Conduct

There is no `CODE_OF_CONDUCT.md` in this repository yet — tracked as a gap
in [§15](#15-open-gaps-in-this-process). Until one is formally adopted
(most likely the [Contributor Covenant](https://www.contributor-covenant.org/)),
the standard is stated plainly here and applies with full force:

- Be respectful. No harassment, discrimination, or exclusionary behavior on
  any basis — caste, gender, creed, nationality, disability, religion,
  sexuality, or anything else — in issues, PRs, code review, or any other
  project space. This is a direct extension of
  [PHILOSOPHY.md §3, point 2](./docs/PHILOSOPHY.md#3-non-negotiables).
- Assume good faith, especially with first-time contributors. Review the
  code, not the person.
- Reports of violations go to bhattacharjeenirjhar26@gmail.com until a
  dedicated reporting channel exists.

## 3. Ways to contribute

Code isn't the only contribution that matters here:

- **Code** — features, bug fixes, performance work, new platform backends
  (see the Windows/Linux gaps in
  [ARCHITECTURE.md §16](./docs/ARCHITECTURE.md#16-known-gaps)).
- **Docs** — fixing drift between the docs and reality is explicitly
  encouraged; [ARCHITECTURE.md §17](./docs/ARCHITECTURE.md#17-versioning--how-this-doc-evolves)
  treats a doc/code mismatch as a bug.
- **Bug reports** — clear repro steps matter more than a fix.
- **Design review / pushback** — disagreeing with an architectural choice,
  with reasoning, is a valid and welcome contribution on its own.
- **Triage** — reproducing open
  [issues](https://github.com/NirjharBhattacharjee/mockingbird/issues) and
  saying what you found.

## 4. Before you start — talk first for anything non-trivial

- **Small fix (typo, obvious bug, small doc correction):** just open a PR.
- **Anything that adds a dependency, changes a package boundary, adds a
  model, touches the network policy, or otherwise isn't a small fix: open
  an issue first**, or comment on an existing one, before writing code.
  This project takes the "docs are the source of truth" rule in
  `ARCHITECTURE.md` seriously — a PR that contradicts it gets asked to
  update the doc or change the approach, and that conversation is cheaper
  before the code is written than after.
- Check [ARCHITECTURE.md §16](./docs/ARCHITECTURE.md#16-known-gaps)
  first — it's a live list of decisions the project knows are open. If
  you're proposing to resolve one of those, say so explicitly in your
  issue/PR so it can be checked off there too.

## 5. Development workflow

The workspace follows
[ARCHITECTURE.md §10](./docs/ARCHITECTURE.md#10-repository-layout): the
engine in `apps/daemon`, the Go command in `apps/cli`, and reusable pieces
in `packages/*`.

1. Fork the repository, clone your fork.
2. Create a branch off `staging`, the default branch, named for what it does
   (`fix/captions-off-by-one`, `docs/models-licensing-table`).
3. `bun install` at the workspace root (Bun 1.4.2, the version CI pins).
4. Make your change inside the correct package/app — see
   [§6](#6-coding-standards) for the boundary rules.
5. Run the checks in [§8](#8-tests--ci-gate) locally before opening a PR.
6. Push to your fork and open a PR against `staging`.

A PR is merged once `ci.yml` is green
([ARCHITECTURE.md §14](./docs/ARCHITECTURE.md#14-cicd-pipeline)). Don't
rely on a maintainer catching what CI would have caught.

## 6. Coding standards

These are enforced, not stylistic suggestions:

- **TypeScript for the engine, Go for the command.** Per
  [ARCHITECTURE.md §2](./docs/ARCHITECTURE.md#2-core-principles), point 1:
  the engine in `apps/daemon` and every `packages/*` are `.ts` on Bun; the
  `mockingbird` command in `apps/cli` is Go. No other language we
  write. Third-party binaries are consumed as subprocesses or prebuilt
  native modules.
- **One UI, no Swift, no native GUI toolkit.** Point 2 of the same
  section. The workspace is a web app the engine serves (`apps/web`,
  TypeScript), and `apps/desktop` (Electron) only opens it.
- **Respect package boundaries:**
  `packages/*` never imports from `apps/*`
  ([STRUCTURE.md](./docs/STRUCTURE.md#import-rules)).
  Platform-specific code stays inside `packages/*` (`audio`, `captions`,
  `motion`), not scattered through the engine.
- **Headless-testable.** Point 4 of §2: every tool must run and be
  testable with no GUI, mic or permission prompt. If your change makes that
  untestable, that's a design problem to raise before merging, not after.
- **Files stay short.** Each file has a line limit by type (code 350,
  docs 500, tests 600, entry points 200); see
  [AGENTS.md §File size](./AGENTS.md#file-size). `bun run lint` checks it.
- **Degrade, don't break.** Point 5 of §2: a dependency dying should degrade
  functionality, not break every tool. New integrations with external
  processes (a new ASR backend, say) need a defined fallback
  behavior as part of the PR, not a follow-up.
- **New dependencies must clear the stack rule** in
  [ARCHITECTURE.md §3](./docs/ARCHITECTURE.md#3-technology-stack): consumed
  via `fetch()`, `Bun.spawn()`, or a prebuilt N-API module — never a
  `.swift`/`.mm`/`.rs` file we'd have to write or compile ourselves. In
  `apps/cli`, Go modules are added the usual way, through its `go.mod`.
- **No dependency, default, or code path that violates
  [PHILOSOPHY.md §3](./docs/PHILOSOPHY.md#3-non-negotiables)** — no
  telemetry by default, no required account, no cloud call, no usage
  metering, no feature behind a payment.

## 7. Commit messages

- Write commit messages that explain *why*, not just *what* — the diff
  already shows what changed.
- Squash noisy "fix typo" / "wip" commit chains before requesting review, or
  expect them to be squashed on merge.

## 8. Tests & CI gate

These are the checks a PR must pass
(see [ARCHITECTURE.md §14](./docs/ARCHITECTURE.md#14-cicd-pipeline)).
`ci.yml` runs on every PR and on every push to `staging` and `main`, on
macOS, Linux and Windows (see [below](#on-linux-and-windows)).
`main` only takes changes through a pull request, squash-merged, once the
`check`, `cli` and `dco` jobs pass and every review thread is resolved.

| Check | Command | In CI |
|---|---|---|
| Install (deterministic) | `bun install --frozen-lockfile` | yes |
| Typecheck, all workspaces | `bun run typecheck` | yes |
| Lint + format check (Biome), file size | `bun run lint` (`bun run format` fixes) | yes |
| Unit tests, all packages | `bun run test` | yes |
| Integration tests: real VAD, whisper-server and ffmpeg on fixtures | `bun run test:integration` | in part, see [below](#on-linux-and-windows) |
| Workspace page tests: the built page in the pinned Chrome | `MOCKINGBIRD_INTEGRATION=1 bun run test apps/web/test` | yes, Linux and Windows and, after the merge, macOS (`web`), not yet required |
| Claude Desktop bundle: `status` and a render through the `.mcpb`, with ffmpeg | `MOCKINGBIRD_INTEGRATION=1 bun test scripts/mcpb.integration.test.ts` | yes, Linux and Windows (`bundle`) and, after the merge, macOS (`web`), not yet required |
| Build smoke test | `bun build --compile` | not yet: onnxruntime's library isn't embedded |
| Go command: format, vet, tests | `cd apps/cli && gofmt -l . && go vet ./... && go test -race ./...` | yes |

`bun run test` gives each test 20 s; a plain `bun test` keeps Bun's 5 s, which a busy machine can pass.

The page tests need only `ffmpeg` and the pinned Chrome (`mockingbird models
pull chrome`). The whole of `bun run test:integration` also needs, locally:

- `whisper-server` (`brew install whisper-cpp` on macOS; `mockingbird models
  pull whisper-server` on Linux and Windows)
- `ffmpeg` (`brew install ffmpeg`, or the system's package manager), with
  libx264: `mockingbird status` says if it was built without something the
  engine uses
- `~/.mockingbird/models/silero_vad.onnx` (`mockingbird models pull`) and
  `~/.mockingbird/models/ggml-base.en.bin`, which the tests use to stay
  quick: fetch it from the same Hugging Face revision as the default model

Every `bun test`, integration runs too, gets a throwaway `MOCKINGBIRD_HOME`; an
integration run links the finished files of your real `models/` and `bin/`
into it and copies those of `fonts/` (not a half-downloaded `.part` or `.tmp`) and leaves `data.db`,
the cache, the workspace's projects folder and the rest in the throwaway. Set
`MOCKINGBIRD_HOME` for an integration run to use a home of your own instead
(CI does). Run the integration tests for
any change that touches `packages/{audio,vad,asr,captions,motion}` or a tool.

### On Linux and Windows

`ci.yml` runs typecheck, lint and `bun run test` on macOS (`check`), and on Linux
and Windows (`check-other`, where Windows runs the tests in three parts on
three machines). The Go checks run on Linux (`cli`) and Windows
(`cli-other`). `web` runs the page's Chrome tests on Linux and Windows, and on
macOS after the merge. A failure in any job fails the run (#928).
`transcribe-other` also pulls whisper-server on Linux x64, Linux arm64 and
Windows and runs the whisper-server and transcribe integration tests there
with `base.en`, and `install.yml` runs both installers on clean runners when
they change. Tests that rely on shell scripts, links, file permissions or
signals skip on Windows, such as:

| Skipped | Linux | Windows | Why |
|---|---|---|---|
| `startWhisperServer flags` (11) | no | yes | they fake whisper-server with a shell script |

A test that needs ffmpeg skips where ffmpeg isn't on the `PATH`.

The integration tests (`MOCKINGBIRD_INTEGRATION=1`: VAD, whisper-server,
ffmpeg renders, the transcribe CLI) skip in the `bun run test` jobs, since they
need local models. `transcribe-other` runs the whisper-server and transcribe
CLI ones on Linux and Windows, with base.en, and `edit-windows` runs the
render, motion and music ones on Windows. `web` and `bundle` run a few more.
The rest run only on your computer.

The repo keeps LF line endings on every OS (`.gitattributes`): Biome and
gofmt check for them, and `install.sh` and the plugin's `launch` won't run
with CRLF. Batch files (`*.cmd`) are the exception and keep CRLF.

Run whichever of these apply to your change locally before opening a PR.
A PR that only "probably passes CI" is not ready for review — run it first.
New code needs new tests; a bug fix without a regression test that would
have caught the bug is treated as incomplete.

## 9. Docs move in the same PR as the change

This project treats documentation as load-bearing, not optional:

- Any PR that changes architecture, adds/removes a dependency, or moves
  where state lives **must** update `docs/ARCHITECTURE.md` in the same PR
  ([ARCHITECTURE.md §17](./docs/ARCHITECTURE.md#17-versioning--how-this-doc-evolves)).
- Any PR that changes data handling, storage, or network behavior must
  reconcile with `docs/SECURITY_PRIVACY.md` in the same PR.
- Any PR that adds, removes, or swaps a model must update `docs/MODELS.md`.
- If review finds the docs and the code disagree, that's a bug against the
  docs, filed and fixed like any other — don't leave it for later.

## 10. Pull request process

1. **Title:** short, specific, imperative (`Fix caption timing after a jump cut`,
   not `Fixes`).
2. **Description:** what changed and why; link the issue it resolves or the
   discussion that preceded it (see [§4](#4-before-you-start--talk-first-for-anything-non-trivial)).
   State plainly if the PR touches anything in
   [PHILOSOPHY.md §3](./docs/PHILOSOPHY.md#3-non-negotiables) or
   [SECURITY_PRIVACY.md](./docs/SECURITY_PRIVACY.md) — don't make a reviewer
   go looking for that.
3. **Size:** keep PRs focused on one change. A large PR mixing a refactor
   with a feature will be asked to split.
4. **Draft PRs** are welcome for early feedback on direction before the
   work is finished — mark them as drafts so reviewers know not to do a
   final pass yet.
5. **Review:** at least one maintainer approval required before merge.
   Disagreements are resolved by checking against `PHILOSOPHY.md` and
   `ARCHITECTURE.md` first — those documents are the tie-breaker, not
   seniority or who argues longer.
6. **Merge:** every PR is squash-merged into one commit on `staging`.

GitHub auto-populates every new PR's description from
[`.github/PULL_REQUEST_TEMPLATE.md`](./.github/PULL_REQUEST_TEMPLATE.md) —
fill in its checklist rather than deleting it. This is the actual mechanism
behind "make sure everyone goes through the guidelines": the checklist is in
front of you before you can submit, not something you have to remember to
add.

## 11. Contributor licensing — DCO, not a CLA

This project does **not** use a Contributor License Agreement. A typical CLA
assigns the maintainer extra rights — often including the ability to
relicense the project later, including into something closed or paid — which
directly conflicts with
[PHILOSOPHY.md §3, point 4](./docs/PHILOSOPHY.md#3-non-negotiables): *"the
license must never allow this to be taken away from the people using it."*
Requiring a CLA would work against the reason this project exists.

Instead, contributions will use the lightweight
[Developer Certificate of Origin](https://developercertificate.org/) (DCO):
by signing off your commits (`git commit -s`), you're certifying you wrote
the contribution or otherwise have the right to submit it under the
project's open-source license. No copyright transfer, no extra rights
granted beyond what that license already gives everyone. The `dco` job in
`ci.yml` checks that every commit in a pull request has a `Signed-off-by`
line matching its author. Forgot one? `git commit --amend -s`, or
`git rebase --signoff origin/staging` for several commits, then push again.

The project is licensed under the [MIT License](./LICENSE). By contributing,
you agree that your contribution is released under it too.

## 12. Reporting security issues

**Do not open a public issue for a security vulnerability.** Report
privately per [SECURITY.md](./SECURITY.md) and
[SECURITY_PRIVACY.md §10](./docs/SECURITY_PRIVACY.md#10-reporting-a-vulnerability) —
email bhattacharjeenirjhar26@gmail.com, or use "Report a vulnerability" on the
repo's [Security tab](https://github.com/NirjharBhattacharjee/mockingbird/security).

## 13. For AI agents contributing

If you are an AI coding agent (Claude Code or otherwise) opening issues or
PRs against this repository, the following applies to you with the same
weight as everything above — you are not exempt from any of it:

- **Read [§1](#1-required-reading-in-order) in full before making changes**,
  not just this file. `PHILOSOPHY.md §5` already gives you standing
  instructions; this file is the procedural layer on top of that.
- **Disclose AI authorship in the PR description.** If a PR is primarily
  AI-written or AI-assisted, say so plainly (e.g. "drafted with Claude
  Code, reviewed by @handle"). This isn't a mark against the contribution —
  it's information a reviewer needs, the same way they'd want to know a PR
  was auto-generated from a codemod.
- **A human is accountable for every merged change.** An AI agent does not
  get commit or merge rights. Every AI-authored PR needs a human who
  reviewed it, understands it, and takes responsibility for it — "the agent
  wrote it" is never a substitute for that review.
- **No exemption from tests or docs updates.** Run the checks
  in [§8](#8-tests--ci-gate) for real and report actual results — don't
  claim a test suite passes without having run it.
- **Flag, don't silently resolve, conflicts with `PHILOSOPHY.md §3`.** If a
  request would add a paywall, telemetry default, required account, or
  cloud dependency, say so explicitly and ask, rather than either refusing
  silently or implementing it anyway.
- **Attribution:** commits authored with AI assistance should carry proper
  co-authorship trailers per the tool's own convention (e.g.
  `Co-Authored-By: <tool> <noreply-address>`), same as any other
  co-authored commit.

## 14. Recognition

Every contributor matters, regardless of contribution size — a one-line doc
fix from a first-time contributor is as welcome as a large feature. Each
release's notes on GitHub list the pull requests in it and who wrote them, and
[`CONTRIBUTORS.md`](CONTRIBUTORS.md) lists contributors, each with the merged
pull requests that earned the entry.

## 15. Open gaps in this process

Named explicitly rather than silently deferred, matching the style of
[ARCHITECTURE.md §16](./docs/ARCHITECTURE.md#16-known-gaps):

- **`CODE_OF_CONDUCT.md`** — not yet adopted; [§2](#2-code-of-conduct) states
  the standard inline in the meantime.
- **Starter issues** — the `good first issue` and `help wanted` labels exist,
  but no issue has either yet.
- **Integration tests in CI** — CI runs part of them
  ([§8](#on-linux-and-windows)). The rest run only on your computer.
