# Third-party notices

The third-party things in this repository are each below: three.js, the
Catppuccin palette, the shadcn/ui components, the agents' logos, the YuNet face model and the
film and NASA frames in two pictures in the docs. Some of
`packages/grade` is also ported from color-grade-ai. `mockingbird models pull`,
`models pull chrome` and `models pull modnet` download the fonts, programs and
models to `~/.mockingbird/` when you run them, each pinned and checked against
its sha256 (`apps/daemon/src/install/`). The installers get the programs
mockingbird runs on.

## Fonts

From [google/fonts](https://github.com/google/fonts) at commit
`023eedd8780dd254e5905901473ed55e5475ee73`, into `~/.mockingbird/fonts/`,
for the pages and captions the engine renders (#156). Every one is under the
[SIL Open Font License 1.1](https://openfontlicense.org), which allows using,
bundling and redistributing a font with any software. Each family's
`OFL.txt` names its copyright holders, and `models pull chrome` downloads it
beside the fonts, into `~/.mockingbird/fonts/licences/` (#276). The fonts are
used as they are: never subset or converted, since Playfair Display has a
Reserved Font Name.

Noto Color Emoji is the COLRv1 build (`Noto-COLRv1.ttf`, 5 MB) from
[googlefonts/noto-emoji](https://github.com/googlefonts/noto-emoji) at commit
`99701e07d3d1fe1bdbcdb14964547f0fd592966f`, under the same licence: its
fonts are OFL 1.1 (the repository's tools are Apache 2.0, and none of them
is used).

| Family | Files | Used for |
|---|---|---|
| Inter | `Inter[opsz,wght].ttf`, `Inter-Italic[opsz,wght].ttf` | captions; a sans for pages |
| Charis SIL | Regular, Italic, Bold, BoldItalic | a serif for pages |
| JetBrains Mono | `JetBrainsMono[wght].ttf` | a monospace for pages |
| Noto Sans Bengali, Devanagari, Arabic, Hebrew, Thai, Tamil | `NotoSans<Script>[wdth,wght].ttf` | text in those scripts |
| Noto Sans SC, JP, KR | `NotoSans<SC/JP/KR>[wght].ttf` | Chinese, Japanese, Korean |
| Anton, Bebas Neue, Oswald, Archivo Black, Bangers | one file each (Oswald variable) | display type in the motion styles (#276) |
| Montserrat, Space Grotesk, Nunito | variable | geometric and rounded sans in the styles; Montserrat in caption presets |
| Playfair Display, Cormorant Garamond, Fraunces | variable, roman and italic | display serifs in the styles |
| Caveat, Kalam (Bold), Comic Neue | Caveat variable; Comic Neue Regular, Bold | handwriting and marker in the styles |
| Courier Prime, Space Mono, VT323, Silkscreen, Arvo | Regular and Bold where there are two | typewriter, terminal, pixel and slab faces in the styles |
| Noto Color Emoji | `Noto-COLRv1.ttf` (googlefonts/noto-emoji) | emoji, last in every stack |

## Models and downloads

| What | License | Where from |
|---|---|---|
| Whisper models (whisper.cpp's ggml files) | MIT | Hugging Face, `ggerganov/whisper.cpp` |
| Silero VAD | MIT | GitHub, `snakers4/silero-vad` |
| chrome-headless-shell | BSD-3-Clause (Chromium) and its third-party notices | Chrome for Testing |
| whisper.cpp's `whisper-server`, on Linux and Windows | MIT | GitHub, `ggml-org/whisper.cpp` releases |
| MODNet, only after `models pull modnet` | Apache-2.0 | [ZHKKKe/MODNet](https://github.com/ZHKKKe/MODNet); the ONNX export from Hugging Face, `Xenova/modnet` |
| YuNet, in [`packages/matte/yunet/`](packages/matte/yunet/) with its licence | MIT (Copyright © 2020 Shiqi Yu) | OpenCV Zoo |

The installers fetch Bun from `oven-sh/bun` (MIT; it links JavaScriptCore,
which is LGPL-2), and git, ffmpeg and, on macOS, whisper.cpp through Homebrew
or winget. mockingbird ships none of them. ffmpeg is LGPL or GPL, depending on
the build.

`bun run bench:grade`, a developer's benchmark, fetches frames of *Tears of
Steel*, (CC) Blender Foundation | mango.blender.org, CC-BY 3.0. `bun run
eval:blind` fetches clips from Wikimedia Commons; each one's author and licence
are in [`evals/blind/videos-tuned.tsv`](evals/blind/videos-tuned.tsv) and
[`videos-unseen.tsv`](evals/blind/videos-unseen.tsv).

## Pictures in the docs

[`match-nasa.png`](docs/assets/colour/match-nasa.png) and
[`match-fixture.png`](docs/assets/colour/match-fixture.png) each show a frame
of *Tears of Steel*, (CC) Blender Foundation | mango.blender.org,
[CC-BY 3.0](https://creativecommons.org/licenses/by/3.0/). The first also has
three frames of an interview from NASA's Astronaut Candidate Adam Fuhrmann
Resource Reel (jsc2025m000162), public domain. All are changed: cropped or
scaled, and labelled.

## npm packages

Both installers run `bun install`, which fetches the packages pinned in
`bun.lock`. Each names its licence in its own folder, nearly all MIT, ISC,
Apache-2.0 or BSD. `onnxruntime-node` (MIT) runs Silero VAD, MODNet and YuNet.
React, Radix, Tailwind and the Markdown renderer (`react-markdown`), all MIT,
and lucide (ISC) end up in the workspace page, which is bundled on your
computer. One package isn't open source: `@anthropic-ai/claude-agent-sdk`
(© Anthropic PBC, all rights reserved, under its own terms), as
[SECURITY_PRIVACY.md section 7](docs/SECURITY_PRIVACY.md#7-supply-chain--install-integrity)
says.

## Catppuccin

[`apps/web/src/themes/catppuccin.css`](apps/web/src/themes/catppuccin.css)
holds the four flavours of
[catppuccin/palette](https://github.com/catppuccin/palette) 1.8.0, MIT licence
(Copyright © 2021 Catppuccin), in `CATPPUCCIN_LICENSE` beside it.

## shadcn/ui

The components in [`apps/web/src/components/ui/`](apps/web/src/components/ui/)
started as copies of [shadcn/ui](https://github.com/shadcn-ui/ui)'s, MIT
licence (Copyright © 2023 shadcn). The licence's text is the one under
color-grade-ai below.

## Agent logos

The workspace marks each agent with its maker's own logo, in
[`apps/web/src/assets/agents/`](apps/web/src/assets/agents/). The files are as
published, fetched on 29 December 2026 and never edited; a test checks each
against its sha256. They are trademarks of their owners, aren't under this
repository's MIT licence, and only say which agent is which: none of their
owners made, sponsors or endorses mockingbird.

| Logo | Owner | From |
|---|---|---|
| Claude | Anthropic | the [press kit](https://www.anthropic.com/press-kit), "Claude Spark - Clay.svg" |
| Gemini | Google | the [Gemini web app](https://gemini.google.com/app)'s own [sparkle](https://www.gstatic.com/lamda/images/gemini_sparkle_aurora_33f86dc0c0257da337c63.svg) |
| OpenCode | Anomaly | [opencode.ai/brand](https://opencode.ai/brand), the transparent logo for light and for dark |
| Codex | OpenAI | [openai.com/brand](https://openai.com/brand/), the Blossom in black and in white |

## three.js

[three.js](https://threejs.org) 0.187.0, MIT licence (Copyright © 2010-2026
three.js authors), in
[`plugin/skills/motion-graphics/vendor/`](plugin/skills/motion-graphics/vendor/).
It's bundled into one file with `bun build --minify` from the npm package, and
its licence is in `three.LICENSE` beside it. It's shipped rather than
downloaded because motion pages run with no network; `motion` fills in a
page's `from "THREE"` with it (#270). Six of its add-ons from the same
version (`RoomEnvironment`, `EffectComposer`, `RenderPass`,
`UnrealBloomPass`, `BokehPass`, `OutputPass`) are bundled the same way into
`three-addons.min.js` for `from "THREE_ADDONS"` (#275).

## color-grade-ai

Some of `packages/grade` is ported to TypeScript from
[isaacrowntree/color-grade-ai](https://github.com/isaacrowntree/color-grade-ai)
(Python): the skin locus in `colour.ts` (`grade_metrics.py`, #576) and the
log-or-Rec.709 verdict in `footage.ts` (`footage_type.py`, #577), and
auto-balance in `balance.ts` and `balance-read.ts` (`solve_grade.py`,
`grade_metrics.py` and `auto_grade.py`, #575), with its test scenes
(`eval_scenes.py`), which `bun run bench:colour` scores (`test_eval.py`, #578); the
reference match in `match-global.ts` (`match_grade.py`, #574) and its solver in
`solve.ts` (`solve_grade.py`). The
numbers and the ideas are its; the code is rewritten. It's under the MIT
licence:

```text
MIT License

Copyright (c) 2026 Isaac Rowntree

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
