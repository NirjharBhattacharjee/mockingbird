# Agent guide

Read [docs/PHILOSOPHY.md](./docs/PHILOSOPHY.md), [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), and [docs/STRUCTURE.md](./docs/STRUCTURE.md) before changing architecture or boundaries.

## Hard invariants

Stop and flag before crossing any of these — never implement a suggestion that breaks them:

1. **Product and workspace rules are binding:** every non-negotiable in [docs/PHILOSOPHY.md §3](./docs/PHILOSOPHY.md#3-non-negotiables) (no paywall/metering/account/telemetry/discrimination) and [docs/WORKSPACE.md §2](./docs/WORKSPACE.md#2-rules-the-workspace-is-built-inside) (no git words in UI, pictures before words, vendor-agnostic user-brought agents) applies to every change.
2. **Boundaries (`scripts/imports.ts`):** `packages/*` never imports `apps/*`; `apps/web` and `apps/desktop` import only `packages/wire` (never `bun:sqlite`). Tailwind and shadcn/ui live only in `apps/web`; motion pages, kit, and styles stay canvas and hand-written CSS.
3. **Engine-only SQLite writer ([docs/DATABASE.md §1](./docs/DATABASE.md#1-design-goals-for-this-schema)):** only `apps/daemon` via `packages/store` opens and writes `data.db` and `workspace.db`. Never run tests or experiments against the real `~/.mockingbird/data.db`.
4. **Headless testability and resilience:** every editing tool runs and tests with no GUI, mic, or permission prompt (`apps/web` tests use a scripted agent + pinned Chrome). A missing or failing dependency degrades one capability instead of breaking all tools.
5. **Local-first, MIT + DCO:** the only network calls are explicit user-approved `models pull` and `setup` downloads; the workspace server binds `127.0.0.1` with a token on every request unless the user turns remote access on. MIT licensed (no per-file headers, no GPL/incompatible code); sign off every commit (`git commit -s`, DCO-only, no CLA).
6. **Two languages, one UI:** TypeScript on Bun (`apps/daemon`, `packages/*`, `apps/web`), Electron shell (`apps/desktop`, no editing logic or updater), Go CLI (`apps/cli`, thin engine launcher only). Never add custom `.swift`, `.mm`, or `.rs` source files.

## Workflow

- **Branch from `origin/staging`** in an isolated worktree (`.worktrees/`, branch `agent/<name>`). Never commit directly to `main` or `staging`, and never use plain `--force` (only `--force-with-lease` on your own task branch).
- **Keep PRs scoped** (under 30 files target, hard cap 100; flat or stacked at most 1 level deep). Regenerate `bun.lock` instead of hand-merging it.
- **Prove changes with measured evidence:** run `bun scripts/proof-card.ts` to emit the 10-line Proof Card (`Before`/`After` numbers or local daily digest stills; `n/a` is fine for refactors/docs). Never upload private footage or push image branches to the repo.
- **The look is the owner's to approve:** a PR that can change the page waits on the `look` status. From a checkout of its head run `bun run look <PR>`, which opens each changed screen, before and after, in the owner's browser and posts their answer. An agent never answers it, never posts a `look` status any other way, and never merges while it's pending or failed. Rejections come back as a PR comment.
- **Docs:** update user-facing docs only when changing user-facing behavior, tool contracts, security/privacy, or database schema — not for internal refactors.
- **File size (`scripts/file-size.ts`):** 200 lines for entry points/tool handlers, 600 for tests, 500 for everything else; motion style files are exempt.

## Checks

| Check | Command |
|---|---|
| Install (frozen) | `bun install --frozen-lockfile` |
| Typecheck (daemon, packages, web, scripts) | `bun run typecheck` |
| Lint, format, file size, import rules | `bun run lint` (`bun run format` to fix) |
| Unit tests | `bun run test` |
| Workspace Chrome tests (ffmpeg + Chrome) | `MOCKINGBIRD_INTEGRATION=1 bun run test apps/web/test` |
| Engine integration tests (local models/ffmpeg) | `bun run test:integration` |
| End-to-end short + `eval:output` check | `MOCKINGBIRD_ASR_MODEL=ggml-base.en.bin bun bench/edit.ts edit-out` |
| Claude Desktop bundle (ffmpeg) | `MOCKINGBIRD_INTEGRATION=1 bun test scripts/mcpb.integration.test.ts` |
| Go CLI | `cd apps/cli && gofmt -l . && go vet ./... && go test -race ./...` |

Run `bun run test:integration` locally for changes to `packages/{audio,vad,asr,captions,motion}`, editing tools, or integration tests. Every `bun test` run isolates `MOCKINGBIRD_HOME` and `MOCKINGBIRD_PROJECTS` via `scripts/test-home.ts`. A workspace page that logs an error fails its test unless the test calls `page.expectError` (`apps/web/test/page-errors.ts`), and `a11y.integration.test.ts` scans every main screen: add a new screen to `apps/web/test/screens.ts`.

## Docs map

- [docs/STRUCTURE.md](./docs/STRUCTURE.md) — domains and import rules
- [docs/DATABASE.md](./docs/DATABASE.md) — `data.db` and `workspace.db` schema
- [docs/MCP.md](./docs/MCP.md), [docs/RENDER.md](./docs/RENDER.md), [docs/MODELS.md](./docs/MODELS.md) — engine tools, render pipeline, models
- [docs/WORKSPACE.md](./docs/WORKSPACE.md) — workspace UI, threads, and versions
- [docs/SECURITY_PRIVACY.md](./docs/SECURITY_PRIVACY.md) — threat model and local-first policy
