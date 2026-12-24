# The mockingbird plugin

A Claude Code plugin that edits your videos into shorts for YouTube Shorts,
Instagram Reels and TikTok, and into long-form edits for YouTube. Give it a
recording; it picks the moments, cuts the pauses, opens on a hook, captions
every word, frames the speaker, and checks the result before handing it back.
The rendering happens on your computer, with
[mockingbird](https://github.com/NirjharBhattacharjee/mockingbird).

```
> make two shorts from ~/Movies/talk.mp4
> edit ~/Movies/tutorial.mov for YouTube
> cut this like ~/Downloads/reference.mp4: ~/Movies/vlog.mov
> make a 60-second landscape product demo from ~/Movies/screen.mov
```

## What you get

**Product demos**: a brief about the audience and visible result, a shot
ledger for screen recordings with or without speech, a story cut and a
10 to 15 second style sample before the full edit. The product-demo playbook
uses the requested aspect ratio. Its review separates technical checks from
pacing and sound checks that need playback.

**Shorts**: 1080x1920 MP4s, 15–60 seconds each, with word-by-word captions
(the spoken word in yellow), the speaker kept in frame, punch-in zooms over
jump cuts, and optional b-roll, ducked music and sound effects. Anything
that moves is written as code: titles that spring in, captions that pop, zooms,
lower thirds, arrows that draw themselves on.
A screen recording with a webcam becomes screen on top, face below.

**Long-form**: the whole video with dead air, retakes and tangents cut, a
rebuilt opening, an `.srt` captions file for YouTube, chapters, three titles
and three thumbnail stills to A/B test, and a description draft.

Both come out at −14 LUFS, the loudness the platforms play at.

## Install

You need mockingbird installed on macOS, Linux or Windows. Its installers
are in [mockingbird's README](https://github.com/NirjharBhattacharjee/mockingbird#-install):
`install.sh` for macOS and Linux, `install.ps1` for Windows. On an Apple
silicon Mac, Homebrew works too:

```sh
brew install nirjharbhattacharjee/mockingbird/mockingbird
mockingbird models pull         # the speech model, once
mockingbird models pull chrome  # the Chrome that motion and captions draw in
```

Then in Claude Code:

```
/plugin marketplace add NirjharBhattacharjee/mockingbird
/plugin install mockingbird@mockingbird
```

It was called mockingbird-studio and lived in its own repo until v0.4.2. If
you installed that one, remove it (`/plugin uninstall mockingbird-studio`)
so Claude doesn't load two copies of every skill. `mockingbird doctor` and
the `status` tool say so when it's still installed.

Claude Desktop's chat doesn't run a plugin's server (Cowork and Code do). It
takes the `mockingbird.mcpb` bundle, built from this plugin's launcher; see
[MCP.md](../docs/MCP.md#claude-desktop).

Other agents (Codex, Cursor, Gemini CLI and the rest) don't need the plugin:
mockingbird's MCP server hands them the same playbooks through its `guide`
tool. See [mockingbird's MCP.md](../docs/MCP.md).

The plugin starts `mockingbird mcp` itself (`launch`, or `launch.cmd` on
Windows). A desktop app starts it with a bare PATH, so `launch` adds
`~/.local/bin`, `/opt/homebrew/bin` and `/usr/local/bin` after your own. Installed
before mockingbird is, it offers Claude one tool, `install_mockingbird`, that
gives the install command. If you already added mockingbird with `claude mcp add` (or
`mockingbird setup` did), remove that one (`claude mcp remove mockingbird`)
so Claude doesn't see every tool twice.

## What's in it

| | |
|---|---|
| `brief` | Reads the transcript, frames and cut count to work out what the video is (podcast, tutorial, talk, demo, vlog, commentary), what to make from it, and which playbook and settings fit |
| `product-demo` | Screen recordings into product demos: audience, visible actions, readable framing, a short sample and evidence for claims |
| `viral-short` | The shorts workflow, and the bar a short has to clear |
| `long-form` | The long-form workflow: cut, opening, chapters, captions file, titles, thumbnails |
| `cocktail` | Mixes every style playbook into one video: picks the best scene for each moment in the transcript (hook, list, key word, punch line, screen, call to action), recolours every template to one look, and runs them as passes over the cut |
| `faceless-tutorial` | A tutorial or explainer in a dark neon style: screens that fly in as 3D cards, lists as a neon staircase or a row of cards the camera tracks along, big letters flying in from behind the camera, duotone flashes, all in three.js with bloom and depth of field |
| `talking-tutorial` | A long talking-head tutorial in an edited creator style: two framings cut hard, keywords beside the face, card scenes, the face in a circle over screens, and three 3D moments in three.js (a video wall, a card wall with a focus pull, a tilt-back stage) |
| `hooks` | The first seconds of a short, the first minute of a long video |
| `retention-editing` | Cutting pauses and retakes, where to cut, punch-ins, pace |
| `captions` | Word-by-word captions or an SRT, spelled right, placed clear of faces and buttons |
| `motion-graphics` | Animation as code for mockingbird's `motion` tool: a design kit, templates for shorts and explainers, and sound effects, set from a frame-by-frame study of twenty professional edits |
| `look` | A look made for each video: read the transcript, settle the mood, write a style for this video using the 86 explainer styles as references, show it as a look board, and edit only once the user approves |
| `music` | Background music written as code: five generators, an energy curve drawn from the edit, mixed and ducked under the speech |
| `color-grade` | Grading a whole project in one call, `color_grade`, each scene from its own picture as a film's colourist would; then judging it before and after, saying what only an eye can (a lamp or a wrong white balance, shade or dark skin), and matching a reference |
| `style-match` | Measure a video that worked and match its pace and colour |
| `reviewer` agent | Checks every render: size, loudness, black frames, colour, opening, captions, framing |

## Privacy

Your video is cut and rendered on your computer and never uploaded. Claude reads
the transcript and the stills it looks at, which go to Anthropic like anything
else you show Claude. See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md).

## Docs

- [ARCHITECTURE.md](./docs/ARCHITECTURE.md): how the plugin and mockingbird
  split the work.
- [RESEARCH.md](./docs/RESEARCH.md): what the research says about hooks,
  cutting, captions and long-form attention, and how strong each piece is.
- [REVERSE-ENGINEERING.md](./docs/REVERSE-ENGINEERING.md): the numbers taken
  from Remotion's TikTok template and auto-editor.
- [STYLE-STUDY.md](./docs/STYLE-STUDY.md): twenty professional edits
  watched frame by frame and measured, and what the motion kit takes from
  them.

## Limits

- The Homebrew formula is for Apple silicon only; on Linux, Windows and an
  Intel Mac, use the installers.
- Off Apple silicon, Whisper runs on the CPU, so the default model is the
  smaller `small` and transcription is slower.
- It edits what you recorded. It can move your best line to the front; it
  can't add a point you didn't make.
- Music, b-roll and sound effects are yours to supply, with the rights to
  use them.

## License

MIT
