# Colour plan (#560)

The goal is grading at the level of Premiere's Lumetri and DaVinci Resolve,
with every control a number an agent can set, measure and repeat, and one
feature above the rest: drop in a clip or still from a film and get that
look on your footage, as settings you can still change. Why each choice was
made is in [COLOUR_RESEARCH.md](./COLOUR_RESEARCH.md); what ships today is
[COLOUR.md](./COLOUR.md).

Six builders work in parallel, one feature each, each in its own worktree.
This page says what each one owns, what it gets from the foundation, what
it hands the others, and what it must prove. It's the contract: if your
feature needs something it doesn't say, ask the lead before you take it.

## 1. Rules for every builder

- Local-first. No network call in the product. Classical maths; no model.
- TypeScript on Bun, ffmpeg as a subprocess. No native code.
- Headless and deterministic: the same input gives the same bytes (a LUT's
  hash, a filter string, a render's frames). Seed anything random.
- Every control is numeric with a range, and its default is the identity.
  A grade made before #560 must bake the same `.cube` byte for byte.
- `packages/*` never import `apps/*`. Code files stay under 350 lines,
  `tools.ts` under 200, docs under 500 (`docs/MCP.md` may not grow past
  835). Split by responsibility.
- Never touch the real `~/.mockingbird`: tests use a temp `MOCKINGBIRD_HOME`.
- No personal footage as evidence. Use `bench/fixtures`, synthetic frames,
  and public-domain or CC-BY footage with the source named.
- Reimplement from the papers. Copy no code (color-matcher is GPL-3.0,
  Neural Preset's code CC BY-NC-SA).
- Edit only the files your feature owns (§3). `docs/COLOUR.md` is shared by
  section: edit only your own section, within its line budget.

## 2. Branches, order, review

- The integration branch is `agent/colour-pro-560`, which holds the
  foundation. Branch from it as `agent/colour-<feature>-<issue>` and open
  your PR into it. One level of stacking, no more.
- Merge order into the integration branch: **F2, F4, F3, F1, F5, F6**. F1
  uses F2's stages and F4's metrics; F5 calls F1 and F4; F6 calls F1, F5's
  library and every new setting. Only the PR that's next rebases, just
  before it merges.
- Until a dependency lands, code against its stub: the signatures below
  are fixed. A test that needs the real thing waits in your branch until
  you rebase onto it.
- CodeRabbit only reviews PRs into `staging`, so review each feature PR
  with a local `/code-review` at medium and fix every finding.
- When all six are in, the integration branch goes to `staging` in one PR.
- Checks for every PR: `bun install --frozen-lockfile`, `bun run
  typecheck`, `bun run lint`, `bun run test`. Engine changes to a tool or to
  `packages/grade` also run `bun run test:integration` locally. F6 runs
  `MOCKINGBIRD_INTEGRATION=1 bun test apps/web/test`.

## 3. Foundation (in this branch)

| What | Where |
|---|---|
| Every new grade setting, its range, identity default, one-line meaning and check | `packages/grade/src/index.ts`, `about.ts` |
| Types the features exchange: `Samples`, `MatchOptions`, `MATCH_RANGES`, `MatchResult`, `ColourRead`, `Metrics`, `Spread`, `ZONES` | `packages/grade/src/types.ts` |
| `correction(g)`: the grade a match reads the clip through | `index.ts` |
| Oklab, OkLCh, CIELAB, CIEDE2000, `zoneWeights`, `SKIN_HUE` (45°), `isSkin` | `packages/grade/src/colour.ts` |
| Seeded PRNG, quantiles, median, MAD, weighted k-means, `sphere(n)` | `packages/grade/src/stats.ts` |
| Stubs: `matchSamples` (F1), `read`/`compare` (F4), `finishFilter` (F3) | `match.ts`, `metrics.ts`, `finish.ts` |
| `graded(g, looks, { luts, width, tag })`, finishing hooked in after `lut3d` | `packages/grade/src/bake.ts` |
| Any `packages/grade/src/<file>.ts` importable as `@mockingbird/grade/<file>` | `packages/grade/package.json` |
| Frames as `Samples`: spread over a stretch or a still, letterbox cut, through an optional filter | `apps/daemon/src/inspect/samples.ts` |
| The LUT library: `lutPath`, `saveLut`, `listLuts`, `matchName` | `apps/daemon/src/colour/library.ts`, `userLuts()` in `guide.ts` |
| The colour domain, its tools listed (empty), stub `matchFiles` | `apps/daemon/src/colour/`, `mcp/tools.ts` |
| Domain edges colour → inspect, install; workspace → colour | `scripts/imports.ts`, `docs/STRUCTURE.md` |
| The catalog's grade entry reads its settings, words and text from the contract and passes the library and width | `apps/daemon/src/effects/catalog.ts` |
| The settings table, the order and a section per feature | `docs/COLOUR.md` |

Frozen after this branch: `index.ts`, `about.ts`, `types.ts`, `colour.ts`,
`stats.ts`, `package.json`, `samples.ts`, `mcp/tools.ts`, `imports.ts`,
`STRUCTURE.md`, `guide.ts`. Need a change? Ask the lead; put a helper in
your own file meanwhile.

### Ownership

| Feature | Issue | Owns (new files in italics) |
|---|---|---|
| F1 reference match | #561 | `packages/grade/src/match.ts`, *`estimate.ts`, `transfer.ts`, `lattice.ts`, `fit.ts`* (and more `match-*.ts` if needed), *`packages/grade/test/match*.test.ts`*, `apps/daemon/src/colour/match.ts`, *`apps/daemon/test/colour-match.integration.test.ts`*, COLOUR.md §8 |
| F2 grade maths | #562 | `packages/grade/src/bake.ts`, *`tone.ts`, `secondary.ts`, `cdl.ts`*, `packages/grade/test/bake.test.ts`, *`packages/grade/test/stages.test.ts`*, `apps/daemon/test/grade.integration.test.ts`, `apps/daemon/test/effects.test.ts` (grade lines), COLOUR.md §1 to §6 |
| F3 finishing | #563 | `packages/grade/src/finish.ts`, *`packages/grade/test/finish.test.ts`*, `apps/daemon/src/effects/catalog.ts`, `effects/filters.ts`, `apps/daemon/src/workspace/grade.ts`, the `Ctx` call sites in `apps/daemon/src/render/graph.ts` if labels need them, *`apps/daemon/test/finish.integration.test.ts`*, COLOUR.md §7 |
| F4 scopes and metrics | #564 | `packages/grade/src/metrics.ts`, *`sliced.ts`, `palette.ts`*, *`packages/grade/test/metrics.test.ts`*, `apps/daemon/src/inspect/scopes.ts`, *`inspect/scope-images.ts`*, `inspect/tools.ts`, `inspect/inspect.schema.ts`, `apps/daemon/test/scopes.test.ts`, COLOUR.md §9 |
| F5 agent surface | #565 | `apps/daemon/src/colour/tools.ts`, *`colour/colour.schema.ts`, `colour/files.ts`*, `colour/library.ts` (keep its signatures), *`packages/grade/src/interchange.ts`*, *`packages/grade/test/interchange.test.ts`*, *`apps/daemon/test/colour-tools.test.ts`*, `docs/MCP.md`, `plugin/skills/color-grade/SKILL.md`, `plugin/skills/style-match/SKILL.md`, `plugin/agents/reviewer.md` (colour lines), COLOUR.md §10 |
| F6 colour tab | #566 | `apps/web/src/components/colour/*`, `components/dock/colour-tab.tsx`, `apps/web/src/lib/grade.ts`, `lib/use-grade.ts`, `dev/fake-grade.ts`, `apps/web/test/colour*.ts`, `packages/wire/src/video.ts`, *`apps/daemon/src/workspace/colour.ts`*, `workspace/video.ts` (routes only), *`apps/daemon/test/workspace-colour.test.ts`*, `docs/WORKSPACE.md` (colour lines), COLOUR.md §11 |

COLOUR.md line budgets: §1 to §6 +80, §7 40, §8 60, §9 40, §10 40, §11 30.

## F1. Reference match engine (#561)

**Goal.** A reference (a video with shots, or a still) and a clip become a
grade that gives the clip the reference's look, robust to differences in
content, with an editable result and the leftover as a residual LUT.

**Interface (fixed).**

```ts
// packages/grade/src/match.ts
matchSamples(reference: Samples, clip: Samples, base: Grade, options?: Partial<MatchOptions>): MatchResult
// apps/daemon/src/colour/match.ts
matchFiles({ reference: Source, clip: Source, base?, options? }): Promise<MatchResult & { lutPath?: string }>
```

`clip` is read through `correction(base)`. The result's `grade` is the
clip's whole grade after the match: `base`'s input, exposure, temperature,
tint and finishing kept, every other colour setting fitted or left at the
identity, `look` cleared. When there's a LUT, `grade.lut` is
`matchName(cube)` and `grade.lutMix` is `strength`; `matchFiles` saves it
with `saveLut`. `matchFiles` gets the reference's cuts from `scenes`
(threshold 10) and reads at most 60 frames spread across them, and 30 of
the clip.

**Maths** (COLOUR_RESEARCH.md §4 and §5):

1. Oklab samples. Clipped pixels (any channel ≥ 0.995 or ≤ 0.005) leave
   the chroma statistics.
2. Per reference shot: black and white levels (L at p0.5, p99.5), black
   tint (median a, b of L ≤ p3), white tint (median a, b of p97 ≤ L < clip),
   mid tint (reweighted grey-world over low-chroma pixels), skin offset from
   `SKIN_HUE` (pixels `isSkin` widened by the shot's mid tint), slope at the
   median, per-zone 2×2 chroma covariance, chroma ratio by 12 hue sectors.
3. Median across shots by shot length; shrink each toward neutral by
   `θ = n + (m − n)·d² / (d² + k·s²)`, `d = |m − n|`, `s` the MAD, `k` from
   `contentTolerance` (0 gives k 0, 1 gives k 16). Confidence per cue is
   `d² / (d² + k·s²)`. Cluster-balanced weights: k-means k 12, each
   cluster's weight to the square root of its share.
4. Closed form: tone curve by histogram specification on L (PAV smoothing,
   slope in [1/6, 6]); zone chroma by 2×2 Monge-Kantorovich per zone; skin
   pulled to the reference's skin hue (or kept, if the reference has none)
   within `skinLock`.
5. Optional refinement, only if it lowers cluster-balanced SW: unbalanced
   Sinkhorn on 128 palette clusters, marginal relaxation from
   `contentTolerance`, displacements smoothed over a 6-nearest-neighbour
   graph.
6. Lattice regression to a 33³ LUT: trilinear data term, Laplacian
   weighted by `smoothness` (0 to 1 maps to λ 1e-4 to 1e-1), identity
   prior `ρ = 1 / (1 + density/τ)`. Conjugate gradient, Jacobi
   preconditioner, 17³ first then 33³. Checks fill `checks`; a fold raises
   λ and refits, at most three times.
7. `editable`: grey axis to per-channel curves; Levenberg-Marquardt for
   lift/gamma/gain/offset (ridge to defaults, weighted by the clip's L
   histogram); the remainder into at most 16 Fritsch-Butland knots
   (greedy insertion, error under 1/1023); saturation from a constrained
   3×3 fit; zone wheels from the zone deltas; `hueHue`, `hueSat`, `hueLuma`
   from 24 hue bins of the residual. The residual LUT maps the settings'
   output to the full match. `exact`: the LUT alone, no settings.
8. `strength`: settings scaled toward the identity, `lutMix` = strength.
9. Round statistics to 1e-9 before baking, so a last-bit difference in
   `Math.cbrt` across machines can't change the `.cube`.

**Tests.**

- Ground truth: grade a synthetic frame (and the fixture clip) with a known
  grade through `gradePixel` (zone wheels, a curve, saturation, a look),
  match back. Residual p95 ΔE2000 under 1; recovered zone wheels within
  0.005; post-match swGrade under 1 JND.
- Content: two synthetic shots with different dominant colours under one
  grade recover that grade. An orange-heavy shot under the identity
  recovers close to the identity (every zone wheel under 0.005).
- Skin: with `skinLock` 4, skin's hue moves at most 4°.
- Determinism: the same inputs give the same `.cube` hash, twice.
- Health: no folds and a monotone grey axis on all of the above.
- Integration: `matchFiles` on fixtures with a temp `MOCKINGBIRD_HOME`
  saves one LUT and returns the grade.

**Evidence.** A table of residual ΔE2000 and swGrade before and after, for
each of the five free looks used as the reference on the fixture clip and
on one public-domain clip; match time for 60 + 30 frames; stills of
reference, clip and matched clip side by side for two looks; the same
match run twice with the same hash.

## F2. Grade maths in the LUT (#562)

**Goal.** Implement every new LUT setting in `gradePixel`, in the order of
COLOUR.md §2, each skipped at its default.

**Maths.** Display values are decoded with the 2.4 power for Oklab
(`colour.ts`). Where a formula below says "suggested", F2 may change it if
the properties hold, and writes the final one in COLOUR.md §1.

- **CDL.** Per channel `v = clamp01(v·slope + offset)`, `v = v^power`; then
  `y = 0.2126R + 0.7152G + 0.0722B`, `v = clamp01(y + cdlSat·(v − y))`
  (ASC v1.2, clamped).
- **Tone.** On Rec.709 luma `y`, a monotone map `T(y)` applied as
  `c·T(y)/y` (or `c + T(y) − y` near black), so hue stays. Properties:
  monotone for every value in range (1025 points); highlights and shadows
  keep `T(0)` and `T(1)`; shadows +100 raises y 0.2 by 0.05 to 0.12 and
  moves y 0.8 by under a quarter of that, highlights the mirror image;
  blacks and whites move `T(0)` and `T(1)` by up to 0.1 with a soft knee
  and move y 0.5 by under 30% of that; Oklab hue of a coloured pixel moves
  under 0.5°. Suggested for shadows and highlights:
  `T(y) = y + 0.81·(shadows/100)·y(1−y)² + 0.81·(highlights/100)·y²(1−y)`,
  which peaks at ±0.12 and stays monotone over the whole range.
- **Colour wheels.** In Oklab, `w = zoneWeights(L, zoneBalance)`,
  `a += Σ w·zoneA`, `b += Σ w·zoneB`, L kept.
- **Secondary curves**, in OkLCh, all read the colour as it entered the
  stage (`L0, C0, h0`): `h = h0 + (fhh(h0/360) − 0.5)·120°`;
  `C = C0·2fhs(h0/360)·2fls(L0)·2fss(min(1, C0/0.32))`;
  `L = L0 + (fhl(h0/360) − 0.5)·0.4·min(1, C0/0.1)`. Hue curves wrap round:
  interpolate through the points repeated one turn either side, with the
  same never-overshooting curve as `curveOf`. A colour pushed out of gamut
  has its chroma reduced until it fits, so its hue moves under 2°.
- **Vibrance.** Suggested `C·(1 + v/100·(1 − min(1, C/0.32))²·(1 − 0.7·s(h)))`,
  `s(h) = max(0, 1 − |hueDelta(SKIN_HUE, h)|/25)`. Property: skin's chroma
  changes at least 60% less than a cyan of the same chroma.
- **Library LUT.** `lut` names `<luts>/<name>.cube` (`GradedOptions.luts`);
  any size, sampled with `sample`, mixed by `lutMix`, then the look. A
  missing file is an error naming it. `gradeLut`'s cache key includes the
  LUT file's contents hash and leaves out the finishing settings.

**Measure, then decide.** For a grade with narrow hue curves, the p99
ΔE2000 between `gradePixel` and the 33³ trilinear LUT over 10⁵ random
colours. If over 1, measure 65³ and tetrahedral, and pick the cheapest that
gets under 1 (per grade, if it pays). Report bake time at 33³ and 65³ with
every stage on; budget 150 ms at 33³ on this Mac.

**Tests.** The identity is exact at every size; each property above as a
test; each stage skipped at its default; an old grade (only pre-#560
settings) bakes the same text as `main` (keep a hash in the test); a
library LUT loads, mixes and fails loudly when missing; CDL against a few
hand-worked values.

**Evidence.** A table per setting at −100/−50/50/100 (or its range): the
change at y 0.1, 0.5, 0.9 and the hue shift; the LUT accuracy and bake
time table; stills of colour bars and one public-domain frame through each
group at a strong setting.

## F3. Film finishing (#563)

**Goal.** `finishFilter(f, { width, tag })` builds the filters for grain,
halation, bloom, vignette, diffusion and sharpening on the LUT's
`gbrp16le`, and every caller passes the real width and a stable tag.

**Requirements.**

- Every amount at 0 gives `""` for that effect; all at 0 gives `""`, so
  `gradeFilter` is byte for byte what it was.
- Radii are fractions of `width`; `grainSize` is pixels at 1080p, scaled.
- Labels (`split`, `blend`, `maskedmerge` need them) start with `tag`, are
  unique within a graph and the same on every run. Render passes the
  clip's step tag, the still and scopes their own.
- Deterministic: a fixed seed for `noise`, closed-form masks. Two renders
  of the same project give the same frames (md5).
- Halation: threshold `halationThreshold` on light, red-weighted blur
  (R:G:B radii about 1.4 : 1 : 0.7), tinted by `halationHue`, added back.
- Bloom: threshold, a sum of Gaussians at σ, 2σ, 4σ with weights 1, 0.5,
  0.25, screened.
- Diffusion: a highlight-weighted mix toward a blur.
- Grain: luma-shaped. Its standard deviation at mid grey is at least twice
  that at levels 0.05 and 0.95. `grainColor` 0 is luma-only grain.
- Vignette: size, feather and roundness as in GRADE_ABOUT, applied in light.
- Sharpen: `unsharp`, last.
- A masked grade still works (the mask's split takes the whole chain).

**Tests.** Filter strings for each effect and for none; labels unique for
two tags and stable for one; integration on the fixture clip: grain
variance by level, halation reddens round a bright patch and not elsewhere,
vignette darkens corners by the amount asked, two renders' md5s equal.

**Evidence.** Stills of one public-domain frame with each effect at a
middle and a strong setting; render time added per effect for 10 s of
1080p; the grain variance table.

## F4. Scopes and match metrics (#564)

**Goal.** `read(samples)` and `compare(clip, reference, paired)` as
`ColourRead` and `Metrics` describe them (`types.ts`), and `scopes` shows
them.

**Maths** (COLOUR_RESEARCH.md §8). SW over `sphere(64)` and 256 quantiles,
in JNDs of 0.02; `swGrade` with the cluster-balanced weights (k-means k 12,
weight to the square root of share); `swTone` on L, `swColour` on (a, b).
Tone W1 and KS on L; `curveDist` W1 with medians aligned. Zones by
`zoneWeights`. Skin by `isSkin`. Palette by `kmeans` k 6, seed 1, EMD by
an exact transport on 6×6 with ΔE2000 cost; unmatched where the nearest
counterpart is over ΔE2000 10. Colourfulness per Hasler and Süsstrunk.
Every number deterministic.

**`scopes` changes.** Today's output stays as it is by default. New
arguments: `detail: true` adds per-channel RGB p1 and p99 (black and white
tint), per-zone Oklab means and 12 hue sectors with mean chroma;
`reference: { path, from, to }` adds the comparison in words an agent acts
on ("shadows: 11° greener and 0.012 less chroma than the reference");
`images: true` writes waveform, RGB parade, vectorscope (with the skin
line) and histogram PNGs of the measured stretch to the temp folder and
lists their paths.

**Tests.** All 34 of Sharma's CIEDE2000 pairs; SW is 0 for the same
samples, symmetric, and grows with a shift; a known zone tint shows as the
right signed delta; palette EMD 0 for the same picture; determinism; the
`scopes` report unchanged without the new arguments.

**Evidence.** `scopes` output before and after on the fixture clip and a
graded copy (`warm-film`), with `reference` set; the four images; time for
`compare` on 60 + 30 frames.

## F5. Agent surface (#565)

**Goal.** Two tools, the interchange files, the LUT library and the
playbooks an agent follows.

**`color_match`.** `reference: { path, from?, to? }`, `clip: { path, from?,
to? }`, `base` (the clip's grade now), `mode`, `strength`, `skinLock`,
`contentTolerance`, `smoothness`. Calls `matchFiles`. Returns the grade as
JSON for `edit`'s `set` (it saves nothing to the project), the residual,
confidences, checks, and before and after metrics in words.

**`color_lut`.** `op`:
`list` (library names);
`import { path, name? }` for `.cube` (Resolve's 1D shaper and
`DOMAIN_MIN/MAX` included), `.3dl`, a Hald CLUT PNG (decoded with ffmpeg),
saved to the library as a canonical 33³ `.cube`, or `.cdl`/`.cc`/`.ccc`
(and EDL `*ASC_SOP`/`*ASC_SAT` lines) returned as `cdl*` settings, each
correction by its id;
`export { grade, path, format: "cube" | "cdl", size? }`, a cube of the
grade's colour part, or its CDL (refusing, with the reason, a grade that
sets more than a CDL can hold unless `force`);
`hald { path, level? }`, an identity Hald PNG for a user to grade in
another app and import back.

**Docs and playbooks.** `docs/MCP.md`: rows for both tools and the new
`scopes` arguments, within 835 lines. Rewrite `color-grade` around how a
colourist works (balance, match, look, finish) and every new setting, with
measured numbers from F2's tables, and a reference workflow (pick
reference frames, `color_match`, read the metrics, adjust, re-measure);
`style-match` sends colour to `color_match`. The reviewer's colour lines
read the new metrics.

**Tests.** Interchange round trips: `.cube` (with a shaper), `.3dl`
(sample order checked against a hand-written file), `.cdl`/`.cc`/`.ccc`
with both namespaces, Hald identity to identity LUT; the tools' argument
checks; `color_match` with `matchFiles` stubbed gives the JSON `edit`
takes.

**Evidence.** A scripted agent session: `scopes` on clip and reference,
`color_match`, `edit`, `scopes` again, with the numbers before and after;
a CDL exported here and read back equal; a Hald round trip ΔE2000 under 0.5.

## F6. Colour tab (#566)

**Goal.** People can do in the tab what agents do with the tools.

- **Match.** Drop a picture or a video on the tab (or pick one of the
  project's sources), press Match, see the matched still at once (the
  still route already applies `lut` through `userLuts`), the metrics in a
  few words and a strength slider; Keep saves it with the `grade` hand op.
  The engine route (`workspace/colour.ts`) stores the dropped file in the
  project's folder under `references/`, calls `matchFiles` and replies with
  the `MatchResult`. Refused while the agent works, like every hand change.
- **Controls** for every new setting: tone sliders and vibrance; three
  colour wheels with balance (the puck is Oklab a and b); the secondary
  curves (a flat line at 0.5, wrapping for hue); CDL numbers; finishing
  sliders; a LUT picker from the library (a route over `listLuts`).
- **Compare.** A wipe between the graded still and the clip as shot, or
  the reference, with a draggable split.
- Wire types for the routes in `packages/wire/src/video.ts`; the dev fake
  server (`dev/fake-grade.ts`) answers them.
- No git words in the UI. Keyboard and screen reader labels on every
  control.

**Tests.** Page tests in the pinned Chrome: drop, match, keep saves one
version; each new control changes the grade sent; the wipe moves; the
route refuses a bad file and works headless with a scripted agent.

**Evidence.** Before and after screenshots of the tab (`before-and-after`)
and a short recording of drop, match, keep; the still against a render of
the matched grade, mean difference under 2 in 255.
