---
name: viral-short
description: Turn a video into vertical shorts for YouTube Shorts, Instagram Reels and TikTok, rendered on this Mac by mockingbird. Use when the user gives a video (a talk, podcast, stream, screen recording or phone clip) and wants shorts, reels, TikToks or clips cut from it.
---

# Viral short

For a product demo, feature launch or software walkthrough, use
**product-demo** first, even when the output is vertical.

You pick the moments, cut them tight, hook the first second, caption every
word, frame the speaker, add only the graphics and sound that earn their place,
render, and have the result checked before calling it done. mockingbird's MCP
tools do the mechanics; this skill and the ones it names hold the judgement.

The other skills: **hooks** (the first seconds), **retention-editing** (cutting
pauses, punch-ins, pace), **captions**, **motion-graphics** (animated titles,
captions, zooms and sound), **style-match** (copy the pace of a video that already did well). Read
each when you reach its step. For a full-length 16:9 edit, use **long-form**
instead.

## Before you start

- Call `status`. If mockingbird's tools are missing, the user needs mockingbird
  v0.3.0 or newer: call `install_mockingbird` if you have it, or follow the
  [install guide](https://raw.githubusercontent.com/NirjharBhattacharjee/mockingbird/main/docs/AGENT_INSTALL.md).
  If `render` doesn't list `focus`, `split`, `texts`, `inserts` and `audio`, or
  there's no `pauses` tool, mockingbird is older: tell the user to run the
  installer again (`brew upgrade mockingbird` if they installed it with
  Homebrew) and stop. The `motion` tool is needed only for step 7; without it
  (an older mockingbird, or Linux on ARM without `MOCKINGBIRD_CHROME`), make a
  plain captioned short and say why it isn't animated.
- Use absolute paths. Each short is a project file that `edit` makes, and its
  renders land beside it; mockingbird never overwrites a file. Outside
  mockingbird's workspace, `render` also takes `clips` straight from one file.
- If the user didn't say what kind of video this is or what they want from
  it, run **brief** first. It reads the transcript, decides the format, and
  sets the framing, pace, graphics and music this playbook leaves open.
- If the user gave a reference video they want to match, run **style-match**
  on it first.
- If the short will have several graphics that should belong together, **look**
  (`guide("look")`) covers making a look for it.

## Steps

1. **Read the video.** `transcribe` the whole file for an outline. Call
   `frames` every 30 seconds (every 10 for anything under five minutes) and
   look at the stills: who's on screen, where, and whether there are slides or
   a screen share.
2. **Pick moments.** One to three moments of 15 to 60 seconds, each making
   sense to someone who hasn't seen the rest: one idea, a hook in its first
   sentence or one you can move there (**hooks**), and a finished last
   sentence. Prefer the moment with the clearest payoff over the most
   impressive-sounding one. Tell the user which moments and why, in a line
   each, before rendering, unless they already said what they want.
3. **Cut it tight.** Follow **retention-editing**: word times from
   `transcribe` with `words: true`, pauses and clips from `pauses`, clips that
   start just before a word and end just after a sentence. Put them in the
   short's project with `edit`: an `add` op a clip, and a `set` with
   `size: "1080x1920"`, all in one call. A clip from later in the moment can
   go first as a cold open.
4. **Caption.** `captions` with the `project` gives the words as SRT. Fix
   every misheard name with `edit`'s `fix_word`. For captions drawn on the
   picture, `set` the project's `captions` (`{}` for the defaults); see
   **captions** for placement.
5. **Frame.** `frames` with `from`/`to` over each moment, every second or two.
   `set` each clip's `focus` on the speaker's face, or the project's `split` for
   a screen recording with a webcam (screen on top, webcam below, `captions.y`
   0.5).
   Punch in with `zoom` per **retention-editing**.
   Grade per `guide("color-grade", section: "Grade the project")`:
   look at the clips with `color_read`, then one `color_grade` call does
   them all.
   Read more of that page only when you need it: "Say what you
   see" when the sheet looks wrong, "Log and HDR" when a tool says a clip reads
   as log, "Across the cuts" for shots that don't sit together, "Match a
   reference" when the user gives one.
6. **Render the cut.** `render` with the `project`, one a short. Add b-roll
   only where the speech names something worth seeing, music low and ducked,
   and a sound effect only on a beat that matters. For a plain captioned short
   (or where `motion` isn't available), go to step 8. For anything that moves,
   leave captions and titles out of the project (`captions: null`) and go on.
7. **Animate.** Per **motion-graphics**: a script from its short template
   (a hook that slams in, a new framing every couple of seconds, punch-ins
   and pops on the keywords, two or three callouts, pill captions, sounds
   on the hits), run with `motion` over the cut and the SRT that
   `captions` gives for the project.
   If the video has its own look (**look**), draw the hook, callouts and
   titles with it instead of the template's `THEMES.punch`: import the built
   look the `look` tool named and call its pieces (`title`, `label`, `stat`
   and any of its own). The template's pill captions keep `THEMES.punch`;
   the look doesn't style them yet.
8. **Review.** Hand the file to the **reviewer** agent with what the short
   is meant to be. Fix what it finds and render again (a new file each time);
   don't argue with a failed check.
9. **Report.** For each short: its length, what it covers, its hook, and what
   you'd test next, and outside mockingbird's workspace, where the file is.

## The bar

A short is done when all of these hold. "Sloppy" is almost always one of
them failing.

- Starts on speech or motion in the first frame. No "hey guys", no logo, no
  fade-in, no black frame.
- Never cut mid-word, never on a breath, never one word into a sentence.
- Ends on a finished sentence, ideally one that sends the viewer back to the
  start.
- One idea. If you need "and also", it's two shorts.
- Captions on every word, spelled right, never over the face, inside the safe
  area (below).
- The face, or the thing being talked about, fills the frame; nothing
  important cropped by the 9:16 cut.
- About −14 LUFS, speech always clearly over the music.
- One caption style, one accent colour, one font, the same position throughout.
- Everything that moves eases in and out; nothing just appears or vanishes.
- Nothing on screen the viewer has to read in under a second.

## Export specs

`render` makes H.264 MP4 at 1080x1920 with the sound at about −14 LUFS, which
Shorts, Reels and TikTok all take as is.

| | YouTube Shorts | Instagram Reels | TikTok |
|---|---|---|---|
| Longest | 3 minutes | 3 minutes | 10 minutes in the app |
| Aim for | 15–60 s | 15–60 s | 15–60 s |

Keep captions and text out of the edges the apps cover with their own buttons
and caption: roughly the bottom fifth, the top tenth, and a strip down the
right side. `captions.y` between 0.5 and 0.75 and titles around 0.2 stay clear.
