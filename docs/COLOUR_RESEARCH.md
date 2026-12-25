# Colour research

This is what two research passes in December 2026 found about grading
footage like a colourist and matching a reference look, and what we decided
because of it. One pass covered the papers on colour transfer. The other
covered how films are graded and what Premiere's Lumetri and DaVinci
Resolve actually offer. The plan that follows from it is
[COLOUR_PLAN.md](./COLOUR_PLAN.md) (#560). What the engine does today is
[COLOUR.md](./COLOUR.md).

Where a formula is a vendor's undocumented behaviour, it's our
reconstruction, marked *(likely)*. Licences named here were read from the
project's index or repo, not from a lawyer.

## 1. Where we started

`packages/grade` bakes one grade into one 33-point `.cube`: input decode,
exposure and white balance in linear light, a filmic display curve for log
footage, lift/gamma/gain/offset and contrast on display values, Fritsch-Butland
curves, Rec.709-luma saturation, then one of five looks. `render`, `scopes`
and the workspace's still share that file, so the page shows what the
render makes. That architecture is right: it's what Resolve's "3D LUT
compatible" mode and a show LUT are. We keep it.

What's missing, compared with the tools a colourist uses:

- The tone sliders (highlights, shadows, whites, blacks), vibrance,
  three-zone colour wheels and split toning.
- Resolve's secondary curves: hue against hue, saturation and luma; luma
  against saturation; saturation against saturation.
- ASC CDL, and any way to bring in or send out a `.cube`, `.cdl` or other
  LUT. Looks are a closed list of five.
- Film finishing: grain, halation, bloom, diffusion, a shaped vignette.
- Reference matching. `style-match` matches mean luma, spread and
  saturation, then picks the nearest of five looks.
- Scopes an agent can act on: per-zone colour, hue sectors, a distance
  between two pictures.

## 2. Decisions

| # | Decision | Why |
|---|---|---|
| D1 | Match references with classical maths only. No ML model in v1 | Every permissive learned method we found either does enhancement, not reference transfer, or can't ship (licence, size, non-determinism). The classical pipeline in §4 bakes into one LUT and runs in under a few seconds on a CPU |
| D2 | The match is a look on top of the clip's correction | The clip is read through its input, exposure and white balance (`correction()`), which make it neutral. Neural Preset (Ke et al. 2023) and CanonCGT (Ko et al. 2026) learn the same normalise-then-stylise split |
| D3 | Two match modes: `editable` and `exact` | `editable` fits the match into grade settings a person can change and keeps the leftover as a residual LUT. `exact` is the whole match as one LUT. Lumetri's Color Match and Resolve's Shot Match both output editable settings; that's what makes a match usable |
| D4 | Tell grade from content by cross-shot agreement, neutral anchors and balanced weighting | A desert film is orange because of sand. What every shot agrees on (black tint, white tint, skin offset, tone shape) is the grade; what varies is content. §5 |
| D5 | Work in Oklab for statistics, transfer and most metrics; CIEDE2000 only for paired comparisons | Oklab is cheap (two 3×3 matrices and a cube root) and close to perceptually uniform, with even hue spacing. CIEDE2000 is the standard for "how different are these two colours" |
| D6 | New colour controls bake into the same LUT, slotted between the old stages | Old grades bake the same file, so old renders don't change. The identity stays an exact identity LUT |
| D7 | Keep the display-referred order for now; a log working space (ACEScct) is a follow-up | Researcher B argued well for grading in log: offset is exposure, per-channel offset is white balance, contrast about the pivot is filmic. It changes how every existing grade looks, so it needs its own issue and a migration, not a side effect of this one |
| D8 | Finishing lives in the `grade` effect as settings, built as ffmpeg filters after the LUT | One effect, one hand op, one tab, one version. A LUT can't blur, so grain, halation, bloom, diffusion, vignette and sharpening are filters on the LUT's 16-bit RGB |
| D9 | The grade stays flat: numbers and strings only | The page compares grades key by key (`same`, `changed`) and the project file stores what changed. Secondary curves use the existing `x/y` string format, so they reuse `curveError` and the curve editor |
| D10 | Imported, Hald-captured and matched LUTs live in a user library, `<home>/luts`, named by `LUT_NAME` | A grade names a LUT; it never holds a path. The page can't make the engine read an arbitrary file |
| D11 | Interchange: read `.cube` (with Resolve's 1D shaper), `.3dl`, `.cdl`/`.cc`/`.ccc`, Hald CLUT PNG; write `.cube` and `.cdl`. No DRX or PowerGrade | CDL is the ten-number standard every pipeline reads. Hald lets a user capture a look from any photo app as an exact LUT. DRX has no public spec |
| D12 | Optional later: a small permissive segmenter via `mockingbird models pull` | Region correspondence (skin to skin, sky to sky) is the one thing a model would add. MODNet's person matte is already an optional pull for masks. Everything must work without it |
| D13 | Reimplement from the papers. Copy no code | Hahne's color-matcher is GPL-3.0, Neural Preset's code is CC BY-NC-SA 4.0, and several repos have no licence we could confirm. The maths is free to implement in an MIT repo |

## 3. How colourists work

**The order.** Balance first (black and white points, exposure, white
balance), then match shots within a scene to a hero shot, then the look
(once per scene or timeline), then secondaries (skin, sky, foliage,
windows), then finishing (texture, sharpening, vignette, legal levels).
Resolve's node tree mirrors it. We keep one fixed order an agent can reason
about, shaped the same way (COLOUR.md §2).

**What a colourist reads off a reference**, in order: black level and black
tint; white level and how the highlights roll off; the contrast curve
(median, spread, toe and shoulder); the colour of each tonal zone, the
split-tone signature; where skin sits against the vectorscope's 123° line,
its saturation and its luma; saturation by hue (greens to teal, reds to
orange); how far apart the warm and cool families sit; and texture: grain,
halation, softness. Texture is half of "the film look" and pure colour
matching ignores it. F4's metrics are this list as numbers.

**ASC CDL** (v1.2): per channel `out = clamp(in × slope + offset)^power`,
then `out = luma + sat × (out − luma)` with Rec.709 weights, clamped to 0-1
after each step. It travels as `.cc`, `.ccc`, `.cdl` XML (namespace
`urn:ASC:CDL:v1.2`; older Resolve writes `v0.5`) and in EDL comments
(`*ASC_SOP (s s s)(o o o)(p p p)`, `*ASC_SAT x`). Sources: Wikipedia's ASC CDL
article, the OpenRV CDL guide, Autodesk's CTF `ASC_CDL` reference.

**Lumetri** (Adobe help pages on Lumetri and Color Match):
Basic (white balance, tone sliders, saturation, vibrance), Creative (look
and intensity, faded film, sharpen, shadow and highlight tint), Curves (RGB
and the five secondary curves), Color Wheels & Match, HSL Secondary,
Vignette. Its Color Match sets the wheels and saturation from the
reference, weighting faces, and Adobe calls the result "a close match" to
fine-tune. Its highlights and shadows are believed to be global tone
curves; Lightroom's are local *(likely)*.

**Resolve**: lift/gamma/gain/offset, log wheels limited to thirds set by Low
and High Range (Resolve 18 manual), the HDR palette's zones in stops from
grey, the six secondary curves, qualifiers and power windows, the Color
Warper's hue-saturation mesh, ColorSlice's subtractive saturation, Shot
Match, chart Color Match, Magic Mask (ML), and Film Look Creator (Resolve
19), whose "3D LUT compatible" switch drops the textures, which is exactly
the LUT/filter split of D8. Sources: frame.io's and Mixing Light's
walkthroughs, the Resolve 20 new features guide.

**Existing automatic matchers fail the same ways**
(Faridul et al. 2016, CGF 35(1), and reviews of Colourlab AI and
CineMatch): content bias (a sky-heavy reference turns an overcast shot
blue), skin dragged off the skin-tone line, banding from steep maps on
8-bit, letterbox bars and burnt-in subtitles poisoning the black level, one
frame taken as a look, and texture ignored.

## 4. The match pipeline (researcher A)

1. **Sample.** Up to 60 reference frames across its shots (`scenes` gives
   the cuts) and frames of the clip read through its correction, each at
   256 px wide, letterbox cut off, as Oklab. Clipped pixels leave the chroma
   statistics but stay in the tone ones.
2. **Estimate the grade per shot** (§5): black and white tints, a mid-tone
   tint from near-neutral surfaces, skin's offset from the skin line, tone
   shape (black level p0.5, white level p99.5, slope at mid grey), per-zone
   chroma covariance, hue attractors.
3. **Aggregate.** Median across shots, weighted by shot length, then shrink
   each estimate toward neutral by how much the shots disagree:
   `θ = n + (m − n)·|m − n|² / (|m − n|² + k·s²)` with `m` the median and
   `s` the MAD. `contentTolerance` sets `k`.
4. **Closed-form transfer.** A tone curve from 1D histogram specification
   on Oklab L, `f = F_ref⁻¹ ∘ F_clip`, smoothed by pool-adjacent-violators
   and slope-limited to [1/6, 6]; then per-zone 2×2 Monge-Kantorovich maps
   on (a, b) (Pitié and Kokaram 2007):
   `T = Σs^-½ (Σs^½ Σt Σs^½)^½ Σs^-½`, regularised with `Σ + 1e-6·I`.
5. **Optional refinement.** Unbalanced, entropic optimal transport on
   64 to 256 palette clusters (Sinkhorn with marginal relaxation, Chizat et
   al. 2018; relaxed OT, Rabin, Ferradans and Papadakis 2014), or
   Grogan and Dahyot's L2 registration of Gaussian mixtures with a
   thin-plate spline (CVIU 2019). Both behave like partial matching, so a
   colour the reference lacks isn't dragged across colour space.
6. **Lattice regression** (Garcia and Gupta 2009) fits a 33³ LUT to the
   moved colours: trilinear data term, 6-neighbour Laplacian smoothness
   (`smoothness`), and a pull toward the identity where the clip has no
   colours. Conjugate gradient with a Jacobi preconditioner, the matrix
   never formed: under a second. Skin displacements are projected so skin's
   hue moves at most `skinLock` degrees.
7. **Checks.** Grey stays monotone; no cell folds (the Jacobian determinant
   per cell stays positive, or smoothness goes up and it refits); maximum
   slope; largest shift from the identity in ΔE2000.
8. **Editable mode.** Read the per-channel curves off the LUT's grey axis.
   Fit lift/gamma/gain/offset by Levenberg-Marquardt with a ridge toward
   the defaults; put the remainder into curves of at most 16 points (greedy
   knot insertion, Fritsch-Butland like `curveOf`); saturation from a
   constrained 3×3 fit; zone wheels from the zone means; hue curves from
   24 hue bins of the residual. What's left is the residual LUT, reported
   as ΔE2000 mean, p95 and max.
9. **Measure** before and after with F4's metrics.

Other methods considered: Reinhard et al. (2001), a baseline only, since
means and deviations are dominated by content; Pitié's iterative
distribution transfer (ICCV 2005, CVIU 2007), full 3D distribution matching
that takes content with it and needs a spatial "regrain" step we can't put
in a LUT; sliced optimal transport (Rabin et al. 2011, Bonneel et al. 2015),
which we use as a metric; correspondence-based fits (Hwang et al. 2014,
Oskarsson 2021) for two cameras on the same scene, a follow-up; Bonneel et
al.'s example-based video grading (TOG 2013), whose luminance curve plus
chroma affine split we follow.

## 5. Content against grade

- **Neutral anchors.** In an ungraded picture the deepest shadows and the
  speculars are close to neutral, so the median (a, b) of the darkest few
  percent is the lift tint and of the brightest unclipped few percent the
  gain tint. Iteratively reweighted grey-world over low-chroma pixels gives
  a mid-tone tint.
- **Skin.** Ungraded skin of every complexion sits in a narrow hue band:
  the vectorscope's 123° line, 45° in OkLCh (we measured 44.1° to 45.6°
  over luma 0.4 to 0.75; `SKIN_HUE` in `colour.ts`). The reference skin's
  offset from it is the grade's effect on skin. Audiences judge a grade by
  skin, so this cue weighs most.
- **Tone shape over tone level.** A night film is dark because it's night.
  Lifted blacks (p0.5 above 0), compressed whites and the slope at mid grey
  are grade signatures; the mean isn't.
- **Balanced weights.** Weighted k-means (k 8 to 16) in Oklab with each
  cluster's weight capped (square root of its share), texture weighting
  that discounts flat sky and walls, trimmed means and medians, and no
  chroma statistics from clipped pixels or neon primaries.
- **Regions without a model.** Sky: upper third, bright, hue 200° to 260°,
  flat. Foliage: hue 100° to 160°, mid L. Skin: as above. A LUT is a
  function of colour, so regions that overlap in colour get averaged.

## 6. Learned methods

| Method | Verdict |
|---|---|
| Deep Photo Style Transfer (Luan et al. 2017), PhotoWCT, WCT² | Spatial, slow, GPU. No |
| Image-adaptive 3D LUTs (Zeng et al. 2020), AdaInt | Enhancement, not reference transfer. Keep the idea of basis LUTs for explaining a match |
| NILUT (Conde et al. 2024) | Stores and blends LUTs; doesn't transfer. No |
| Neural Preset (Ke et al. 2023) | CC BY-NC-SA 4.0: can't ship |
| CanonCGT (Ko et al. 2026) | Its learned "grade vector" is the best answer to content against grade we saw. Licence not stated. Revisit if it becomes permissive |
| Deep Analog (Mu 2026), StatLUT (2026) | Watch. Deep Analog's point about colours missing from the reference is what the identity prior in §4.6 handles |
| LUT generation by diffusion (Shin et al. 2025) | Too heavy and non-deterministic for a local agent tool |
| SA-LUT (Gong et al. 2025) | A 4D, spatial LUT: can't be one `lut3d` |
| ModFlows (Larchenko et al. 2025) | A learned transport map; §4 gets most of the way classically |

## 7. Finishing (researcher B)

All after the LUT, on its 16-bit RGB. Every effect is off at 0 and the same
settings give the same frames on every run.

| Effect | Recipe |
|---|---|
| Halation | Threshold in light, red-weighted blur (radii about 1.4 : 1 : 0.7 for R, G, B per Deep Analog; Sapphire's threshold default is 1.7 in scene light), add back. Physics: the red layer sits nearest the base and catches light reflected off it (Dehancer's halation article) |
| Bloom | Threshold the highlights, sum Gaussians at σ, 2σ, 4σ, 8σ with falling weights, add or screen |
| Diffusion | Mix toward a blur, weighted to the highlights |
| Grain | Seeded noise shaped by luma, strongest in the mids, as AV1's film grain model does (Norkin; Han et al. 2020). Newson et al.'s Boolean model (IPOL 2017) is too slow per frame |
| Vignette | A mask from distance to the centre with size, feather and roundness, applied in light |
| Sharpen | `unsharp` or `cas` |

ffmpeg 9 here has `lut3d`, `gblur`, `blend`, `maskedmerge`, `geq`, `noise`,
`vignette`, `unsharp` and `cas`; it lacks `zscale`, so colour space maths
stays in our LUTs. Gate weave, flicker and print-film emulation are
follow-ups.

## 8. Metrics an agent can drive to zero

- Sliced Wasserstein-2 in Oklab over 64 fixed Fibonacci-sphere directions
  and 256 quantiles, in JNDs of ΔE_OK 0.02 (CSS Color 4). Also on L only,
  on (a, b) only, and cluster-balanced so content counts less.
- Tone: W1 and Kolmogorov-Smirnov between the L distributions, W1 with the
  medians aligned (curve shape), black and white levels.
- Per zone: signed Δa, Δb, ΔL, hue and chroma deltas. "Shadows 11° too
  green" maps straight onto a wheel.
- Skin: hue offset, chroma ratio, L.
- Palette: six-colour weighted k-means, earth mover's distance with
  ΔE2000 cost, and which reference colours have no counterpart.
- CIEDE2000 (Sharma, Wu and Dalal 2005; their 34 test pairs) for paired
  comparisons only: residual, before and after a grade, two cameras on one
  scene. Under 1 is invisible, 1 to 2 visible close up, over 5 a different
  colour (rules of thumb, not a standard).
- Colourfulness (Hasler and Süsstrunk 2003).

Targets for "matched": zone hue within 5° and chroma within 0.01, skin hue
within 3°, curve distance under 0.01. The distance has no target: two
different scenes end 6.7 and 10.6 JNDs apart, cluster-balanced, after a good
match (#1007). It compares two tries on the same clip.

## 9. Follow-ups, not in #560

- Log working space (ACEScct) and a selectable output transform (D7).
- Print-film emulation as an output transform, with presets tuned by eye
  and never sold as Kodak's measured data.
- HSL and 3D qualifiers, power windows tracked with `track`, keyed
  secondaries with blurred mattes.
- A 65-point LUT and tetrahedral interpolation, if F2's measurements show
  the 33-point trilinear LUT misses narrow hue curves.
- Same-scene camera matching from correspondences.
- An optional segmenter (D12). Gate weave and flicker.

## References

- Reinhard, Ashikhmin, Gooch, Shirley (2001). Color transfer between images. IEEE CG&A 21(5). https://doi.org/10.1109/38.946629
- Pitié, Kokaram, Dahyot (2005). N-dimensional PDF transfer and its application to colour transfer. ICCV. https://doi.org/10.1109/ICCV.2005.166
- Pitié, Kokaram, Dahyot (2007). Automated colour grading using colour distribution transfer. CVIU 107. https://doi.org/10.1016/j.cviu.2006.11.011
- Pitié, Kokaram (2007). The linear Monge-Kantorovitch linear colour mapping for example-based colour transfer. IET CVMP.
- Rabin, Peyré, Delon, Bernot (2011). Wasserstein barycenter and its application to texture mixing. SSVM. https://doi.org/10.1007/978-3-642-24785-9_37
- Bonneel, Rabin, Peyré, Pfister (2015). Sliced and Radon Wasserstein barycenters of measures. JMIV. https://doi.org/10.1007/s10851-014-0506-3
- Ferradans, Papadakis, Peyré, Aujol (2014). Regularized discrete optimal transport. SIAM J. Imaging Sci. 7(3). https://arxiv.org/abs/1307.5551
- Rabin, Ferradans, Papadakis (2014). Adaptive color transfer with relaxed optimal transport. ICIP.
- Cuturi (2013). Sinkhorn distances. https://arxiv.org/abs/1306.0895
- Chizat, Peyré, Schmitzer, Vialard (2018). Scaling algorithms for unbalanced optimal transport problems. https://arxiv.org/abs/1607.05816
- Grogan, Dahyot (2019). L2 divergence for robust colour transfer. CVIU 181. https://doi.org/10.1016/j.cviu.2019.02.002
- Alghamdi, Dahyot (2020). Iterative Nadaraya-Watson distribution transfer for colour grading. https://arxiv.org/abs/2006.09208
- Hwang, Lee, Kweon, Kim (2014). Color transfer using probabilistic moving least squares. CVPR.
- Oskarsson (2021). Robust image-to-image color transfer using optimal inlier maximization. CVPRW.
- Bonneel, Sunkavalli, Paris, Pfister (2013). Example-based video color grading. ACM TOG 32(4).
- Faridul et al. (2016). Colour mapping: a review of recent methods, extensions and applications. CGF 35(1). https://doi.org/10.1111/cgf.12671
- Garcia, Gupta (2009). Lattice regression. NIPS.
- Ottosson (2020). A perceptual color space for image processing. https://bottosson.github.io/posts/oklab/
- Sharma, Wu, Dalal (2005). The CIEDE2000 color-difference formula. Color Res. Appl. 30(1). https://doi.org/10.1002/col.20070
- Hasler, Süsstrunk (2003). Measuring colourfulness in natural images. SPIE.
- W3C, CSS Color 4 (ΔE_OK). https://www.w3.org/TR/css-color-4/
- Ke et al. (2023). Neural Preset for color style transfer. CVPR. https://arxiv.org/abs/2303.13511
- Ko, Ko, Kim (2026). CanonCGT. https://arxiv.org/abs/2606.01638
- Mu (2026). Deep Analog. https://arxiv.org/abs/2608.14702
- Zeng et al. (2020). Learning image-adaptive 3D lookup tables. https://arxiv.org/abs/2009.14468
- Conde et al. (2024). NILUT. https://arxiv.org/abs/2306.11920
- Shin et al. (2025). Video color grading via look-up table generation. https://arxiv.org/abs/2508.00548
- Gong et al. (2025). SA-LUT. https://arxiv.org/abs/2506.13465
- Larchenko et al. (2025). Color transfer with modulated flows. https://arxiv.org/abs/2503.19062
- Luan, Paris, Shechtman, Bala (2017). Deep photo style transfer. https://arxiv.org/abs/1703.07511
- Norkin, AV1 film grain synthesis. https://norkin.org/research/film_grain/ ; Han et al. (2020), A technical overview of AV1. https://arxiv.org/abs/2008.06091
- Newson, Faraj, Delon, Galerne (2017). Realistic film grain rendering. IPOL. https://www.ipol.im/pub/art/2017/192/
- Dehancer, How we build film profiles; Halation and its simulation. https://blog.dehancer.com/
- ASC CDL: https://en.wikipedia.org/wiki/ASC_CDL ; OpenRV CDL guide https://lifeart.github.io/openrv-web/docs/guides/cdl-color-correction.html
- ACES CLF guide. https://docs.acescentral.com/clf/guides/
- Adobe, Automatically match color. https://www.adobe.com/learn/premiere-pro/web/automatically-match-color
- Resolve 18 manual (log wheels); Resolve 20 new features guide; frame.io (2024) on Film Look Creator; Mixing Light on ColorSlice and Colourlab AI.
