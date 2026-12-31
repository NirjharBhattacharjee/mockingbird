# mockingbird — rendering

How `render`, `motion` and `music` turn a cut into a video: the filter graph, the
system ffmpeg, stream copy, the segment cache and the motion sandbox. This
was [ARCHITECTURE.md §7](./ARCHITECTURE.md#7-rendering) until it moved here
([#713](https://github.com/NirjharBhattacharjee/mockingbird/issues/713)); the
rest of the architecture stays there.

`render` builds one ffmpeg filter graph from its parameters: each clip is
its own input, the source opened at the clip's start (`-ss`) and read for
its length (`-t`), so only what's kept is decoded. Then a crop and scale per
clip for framing and zoom (or two crops stacked for a split; a `fit: "contain"` clip is
scaled inside the frame instead, and padded to it after its effects, so no grade tints
the colour round it), `concat`,
overlays for b-roll, then the captions and text as PNG overlays drawn by
`packages/captions` in the pinned Chrome, and an audio graph that mixes music and
effects under the speech with sidechain ducking. The captions are one input
however many there are (#864, `render/caption-track.ts`): a list of pictures for
the concat demuxer, padded with clear rows to one height, with a clear picture in
the gaps, and a second list only where captions overlap. As an input each, 300 took
2,961 threads and 776 MB, and about 450 failed; now 300 take 73 threads and 141 MB.
A text is still an input of its own. When there's anything to mix,
the speech is measured first and raised to −14 LUFS before the mix (#212), so
a sound's `volume` and the duck's threshold mean the same on a quiet
recording as on a loud one. The sound is written
uncompressed, then `level` brings it to the project's `loudness`, −14 LUFS
unless set (#977): it measures the file,
measures again through a 4x-oversampled limiter at −2 dB (peaks stay under
−1.5 dBTP after AAC), corrects the gain once, and copies the picture into
the final MP4 without encoding it again. The mix is made the same way at any
target, so the balance between speech and sounds doesn't change with it. With
`loudness: "off"` nothing is raised, a duck alone hears the speech raised (ffmpeg's
`level_sc`), and the limiter still holds the peaks. `motion`'s sound mix goes
through the same step, at −14 LUFS.
It never overwrites a file.

**How much one pass takes (#1356).** Each clip in a pass is an input with a decoder and
frames of its own, so a pass is held to `jobMemory()` (`src/memory.ts`): a third of the
computer's memory, 4 GB at most. `room` (`render/room.ts`) works out what a pass
takes, from the width times height of each picture:

| What | Memory |
|---|---|
| Any pass | 200 MB, and 90 bytes a pixel of the finished picture, and 12 more for each core up to 16 |
| HDR in it | 64 bytes a pixel of the biggest HDR source |
| Each clip and insert | 28 bytes a pixel of its source, 44 in RGB, 32 in 10-bit, 90 when that has all its colour or is see-through, as a graphic is; 22 and 26 for a clip in 8-bit and 10-bit that the hardware decodes with two threads; twice that for a clip that comes in with a transition, and 8 more for one that `moves`. A photo is read once: 3.3 bytes for each it decodes to, as its file is held too, so 5 a pixel for most JPEGs, 10 in RGB, 13 see-through, and twice that in 16-bit |
| A clip's effects, an insert, an adjustment layer | 48 bytes a pixel of what it's drawn on (an insert's box), and 28 for each mask; nothing for `vignette`, `sharpen`, `crop`, `freeze`, `stabilize`, `blur` without one |
| A `grade` | 12 bytes a pixel, and for its finishing `sharpen` 24, `vignette` 36, `halation` 52, `diffusion` 64, `bloom` 84, `grain` 88 |
| `reverse` | 1.6 bytes a pixel for each frame it plays; twice that with a mask or on a layer |
| `interpolate` | 300 bytes a pixel, however long the clip |

Every filter keeps pictures of its own until the pass ends, so a grade's finishing adds up clip by
clip. On 16 GB a 1080p pass takes 63 clips, 23 graded by `color_grade`, which lets the edges down
with a vignette, and 8 with grain and halation too; a 4K HDR one takes 7, 3 and 1,
or 9, 3 and 1 where the hardware decodes it. The sum is on the high side of what was measured on an
M3 with 8 cores, by up to 1.5 times:

| 1080p | MB | 4K | MB |
|---|---|---|---|
| 4 clips | 649 | 8-bit, 1 clip | 1,639 |
| 16 clips | 1,160 | 8-bit, 6 clips | 2,772 |
| 16 clips, 15 faded in | 1,766 | 8-bit, 4 clips graded | 3,969 |
| 16 clips graded | 2,414 | HDR, 1 clip | 2,222 |
| 6 s backwards | 1,016 | HDR, 8 clips | 3,899 |
| 4 clips and 3 inserts | 1,630 | HDR, 3 clips graded | 3,865 |
| 4 clips and 3 graphics in ProRes 4444 | 1,437 | HDR, 2 clips, 5 effects each | 3,051 |
| 4 clips and 20 stickers in small boxes | 665 | HDR, 1 clip with grain, halation and a vignette | 3,517 |
| 4 clips and a photo of 12 megapixels | 710 | HDR, 14 clips, before | 5,036 |
| 8 clips with grain, halation and a vignette | 3,540 | the same, in parts | 3,720 |
| 4 clips with all six finishings | 3,520 | | |

A draft, clips of a second, JPEGs and footage that's quick to decode can take half of the sum.
A photo laid over the video is read and brought to size once, then repeated in the graph (`loop`).
Read again for each frame, as ffmpeg's `-loop 1` does, that one took 1,621 MB and 6.2 s where it
takes 710 MB and 1.8 s now, and four in a row passed 3,600 MB where they take 970, with the same
frames (#1376). A photo to measure with needs a camera's grain: one drawn flat takes far less.
Decoded in software, as where there's no hardware decoder, 4 clips of 4K HEVC took 2,559 MB and
3 of HDR 2,675.

**Two threads where the hardware decodes (#1404).** ffmpeg opens a decoder thread for each core even
where the hardware does the decoding, and each holds frames of its own. So H.264 and HEVC over 1080p
are opened with `-threads 2` there. In software two would be slower (4 clips of 4K HEVC took 3.7 s
against 3.0), so all the threads stay. Only ffmpeg knows which it will be, so it's asked for
a first frame, once for each kind of picture (`render/decoding.ts`): one in `nv12` or `p010` came from
the hardware. That takes 0.2 s for a phone's HEVC and 1 s for a big H.264. At 1080p two would save
40 MB, and with ProRes nothing, so those are left as they were. In one ffmpeg, in MB:

| Clips, in and out | A thread a core | Two |
|---|---|---|
| 1 of 4K HEVC, to 1080p | 1,015 | 767 |
| 6 of 4K HDR, to 1080p | 1,950 | 1,650 |
| 1 of 4K HDR, in 4K | 2,332 | 1,955 |
| 6 of 4K HEVC, in 4K | 2,705 | 2,425 |
| 10 of 4K HDR, in 4K | 3,963 | 3,688 |

A clip with `reverse` or `interpolate` can't be drawn in parts, so it may take a third of the
computer's memory, past 4 GB too. One that takes more is refused before anything is drawn, with
the longest that works (`checkHeld`). On 16 GB with 8 cores, `reverse` has room for about 50 s at
1080p and 8 at 4K, and `interpolate` for 4K; on 8 GB, for 22 s, 1 to 2 s, and not for 4K. A longer
one split into clips in the opposite order plays the same, a part at a time.

An ffmpeg the system kills says the memory ran out, and a copy that ran out isn't tried again as a
full pass, which takes more. A segment that's full ends after its last clip that marks an end:
ending it at the last that fits, a clip taken out of 4K HDR footage drew 47 of 50 segments again,
and now 3 of 54.

**Heavy jobs take turns (#1360).** A render, a page drawn in Chrome and speech being heard each take
a place (`src/turn.ts`), and every engine on the computer shares the places: one with 16 GB or less,
two with 24, three with 32, four from 36. A job that finds none free waits, however long the others
take. Its call's progress says so at once and every 30 seconds, and says when it starts. In the
workspace the player says so, with a button to stop waiting. A place is a lock on a small file in
`~/.mockingbird/turns/`, so the system frees it however its engine ends, and a cancelled job gives
its up once its programs are gone. A question to the user is asked before a place is taken. Where
the files can't be locked, jobs run at once, as they did. Stills, measuring, `color_grade` and
`color_match` take no place. Where they read several files side by side, each is decoded with its
share of the cores, four at most, not a thread for every core, as each holds frames of its own
(`src/inspect/threads.ts`): on 8 cores three clips of 4K HDR take 1.3 GB, where they took 2.2, and
it's as fast (#1363).

**A program that hangs is ended (#1393).** An `ffmpeg` or `ffprobe` that does nothing for five minutes
is killed, its job fails saying so, and the job's place is free. There's no limit on how long one runs:
doing nothing means its processor time (with that of what it started) and the size of what it writes
stand still, as do the frames drawn or matted for one waiting on a pipe. Where processor time can't be
read, as in a sandbox that blocks `ps`, it's left alone.

It opens at most 100 clips (`CLIPS_PER_PASS`) however small, and one at least. An edit that
takes more is drawn in segments, as a project is, though only a project's are kept, and only
cuts from a source that can be copied still are. Where segments can't be used, and in an edit
of more than 100 clips that isn't a project, the clips are cut and joined in batches, encoded
near-lossless (x264 CRF 10, PCM sound), joined with the concat demuxer, and then given the
overlays, sound and loudness in one last pass.
A batch never ends at a transition, which needs both its clips in one ffmpeg.
Where one ends at a J or L cut, the sound is joined apart from the picture,
so it keeps its lead (#740).
The sound alone (`soundOnly`) has a graph of its own, the sound half of the
whole one (`render/sound-graph.ts`): no picture is decoded, drawn or encoded,
its batches hold only sound, and clips with no sound aren't opened (#906).
Measured on an M3 with a 96-clip edit of a 908 s 1080p60 recording
(#137): 152.9 s with one trimmed input, 63.4 s seeking, 103.1 s in two
batches.

**Which ffmpeg (#154): the system one.** mockingbird runs whatever `ffmpeg`
is on the `PATH` (Homebrew, apt, winget) and ships none. A build with x264
is GPL, so we can't put one in the product. An LGPL build we could download
would have to encode with the OS's hardware encoder instead, and on the same
96-clip edit (389 s of 1080p60, Apple M3, VMAF against a lossless render of
the same cut) that loses on speed, size and quality:

| Encoder | Render | Video size | VMAF |
|---|---|---|---|
| x264 CRF 18 `veryfast` (today) | 64.0 s, 61.5 s | 51 MB | 95.6 |
| VideoToolbox H.264 `-q:v 65` | 121.6 s, 120.9 s | 139 MB | 94.6 |

Encoding the lossless cut alone, VideoToolbox H.264 at x264's bitrate
(867 kb/s) took 109.6 s against x264's 45.5 s and scored 73.8 against 95.0.
HEVC VideoToolbox at that bitrate scored 83.8 in 120.8 s. OpenH264, the
other LGPL option, isn't in Homebrew's build and wasn't measured. The cost of
using the system ffmpeg is that its version differs between machines, so
`doctor` checks for the encoders and filters in `FFMPEG_NEEDS`
(`install/probes.ts`). A filter the engine starts to use goes in there.

**A file's colours (#1080).** A `grade` reads and writes BT.709, so `render`
reads each picture's YUV matrix tag (`render/colours.ts`). In an edit with a
grade, a BT.601 clip or insert that's graded is made BT.709 first, one with no tag
is labelled the BT.709 it's read as, its pixels left alone, and a solid PNG is
made BT.709 before a mask or a filter that takes no RGB. A JPEG is BT.601. Left to
itself, ffmpeg uses BT.601 at those places, and a graded red came out 255, 46, 0.
Log footage is read by its curve, whatever its tag: the first grade a clip meets,
its own or a layer's over it, says whether it's log. A file with no tag is never
guessed BT.601 from its size. An insert, a caption or a text over a clip with no tag
needs the same with no grade (#1138, #1212): ffmpeg made a red 255, 24, 0 there. So does
an edit where only some clips have a tag, whose colours it changed. So every clip with no tag
in those edits is labelled, a BT.601 one is made BT.709, and the file is tagged BT.709.
RGB footage (a PNG or Animation `.mov`, RGB in H.264 or FFV1) has no matrix, and ffmpeg made it
BT.601 with no tag to say so, up to 40 levels off (#1248). It's made BT.709, in a draft's proxy
too, and so is the rest of its edit.
When the first clip is BT.601 the file is too, what's laid over it is right, and nothing changes.
The labelled clips are encoded, and a BT.709 one beside them can still be copied (#166).
A video laid over an edit that has no tag is read as BT.709 whatever is under it (#1225).

**See-through inserts.** ffmpeg's own VP9 and VP8 decoders leave out a WebM's
transparency, so one that says it has some (`alpha_mode`) is opened with
`libvpx-vp9` or `libvpx` (#1083, `render/insert.ts`). `libvpx` drops the file's
colour tag, so it's put back (#983). Without them in this ffmpeg it's drawn
solid, and what `render` returns says so. Every other file keeps its decoder. A masked effect lasts as long as the insert's own
file, not its place in the cut (#1071).
With a blend mode, the blended picture is laid over the untouched one as
see-through as the insert is, so a logo's clear parts change nothing (#907).

**Sources that differ (#948).** Clips are joined at the widest channel layout among
them, so a mono clip first doesn't make a stereo one mono, and a mono-only edit stays
mono. A stereo edit with one 5.1 or 4-channel clip comes out as 5.1 or 4 channels. An insert's pixels are made square first, as a clip's are. Where a source's sound
runs on past its picture, a clip from there shows its last frame.

**Stream copy (#166).** When nothing is drawn over the picture (no
captions, text or inserts), there's no split or draft, and no clip has a
transition, a J or L cut or a speed, `render` copies what it can instead
of encoding it. That needs a source in H.264 yuv420p at the output's size
and rate, with every frame on that rate's grid, shown just as it's stored: a
turned or mirrored picture, or one whose pixels aren't square, is encoded,
since a copy would keep it on its side or squashed (#863). Times in the source
are counted at its exact rate (30000/1001, not 29.97), so an NTSC recording is
copied however far in the clip is (#905). Each unzoomed clip keeps
the whole groups of pictures inside it: from its first closed keyframe to
its last, copied as they are. Only the frames before the first and after
the last are encoded, with zoomed clips encoded whole. All of those are one
x264 stream with an IDR forced at each piece, split there with the segment
muxer. x264 numbers its parameter sets 1 (`sps-id=1`), so they never
overwrite the source's 0 where pieces meet. ffmpeg and AVFoundation both
decode every frame. The sound is cut to the same whole frames, mixed and
levelled as before. A clip whose last frame runs past its `to` holds the one before. Each piece's frame count is checked, and any failure
falls back to encoding everything. Copies come from the first clip's source
only. On the v2 edit (96 clips averaging 4 s, keyframes every 1.95 s), 57%
of frames are copied: 72.5 to 90.9 s became 49.7 to 51.5 s on a loaded M3.
Ten 35 s clips from the same recording went from 57.4 s to 12.4 s.
Copied frames are bit-identical to the source. Each copy seeks half a frame
before its keyframe and drops what's before that: in an MKV, or an MP4 trimmed
without encoding, the seek can land a keyframe early (#862).

**Where things land in time.** Read the comment on the function before you
change one of these:

- **Every clip is on whole frames** (`place` in `render/place.ts`, #837,
  #1089). They're set once, before any kind of render starts, and no cut is
  more than a frame from its time. Everything timed on the timeline moves with
  the clip it's on (`onClips`). Where a clip's place is longer than its sound,
  the end of that sound fills it, backwards (`fitted` in
  `render/clip-sound.ts`, #1154).
- **A clip's file is opened 0.1 s early** (`opened` in `render/camera.ts`,
  #1215), and what's before the clip is cut off again. A seek to a keyframe reads
  none of the sound ahead of it, which AAC, Opus and MP3 need to start with.
- **A slowed clip gets 11 ms of its start in front** (`early` in `packages/audio`,
  #1251), backwards and 9 dB quieter, since `atempo` plays a slowed sound early.
  Above normal speed nothing is added.
- **A clip shows its own frames** (`stretch` in `render/camera.ts`, #1152). On a
  source at a steady rate it opens on the frame nearest its `from` and shows none
  that starts less than half an output frame before its `to`, whether it's
  copied, encoded, cut in pieces or drafted. `frames` and the workspace's stills
  take the nearest frame too.
- **A source with no steady rate opens on the frame on screen** (`heldFrom` in
  `inspect/probe.ts`, #851), not on the next one. `runningAt`
  (`inspect/rate.ts`, #899) says what rate an edit of one runs at. MPEG-TS
  footage is read through a copy, since the container has no index (`seekable` in
  `inspect/stream.ts`, #900). Inserts and sounds use the file itself.
  `inspect/clock.ts` reads from the packets' times whether the file's clock starts
  again, and picks for each file how long a step forward counts as time that
  passed (#1231). If it can't read the file to its end, the call fails and the
  next one reads it again (#1233). Where no limit suits the whole file, the tools
  say where the copy has no picture, no sound or neither, read from the copy
  (`inspect/gaps.ts`, #1291).
- **A `.ts` joined on with other track numbers is read too** (#1271):
  `inspect/parts.ts` copies each recording on its own, from its bytes of the
  file, and the copies are joined, so for a moment they take twice the file's
  size. If the recordings differ in picture size, codec or sound format they
  can't be joined, and the tools say how much isn't used, and how to split it
  off.
- **A project is drawn in cached segments** (`segmented` in
  `render/segmented.ts`, #165), and `segments` (`render/segments.ts`) says what
  ends one. A clip is marked as an end by what it is, never by its place, so
  taking one out leaves the segments after it as they were (#890). The key has
  the code that builds a segment in it: a file whose change can change a
  segment goes in `ENGINE_CODE` (`render/stamp.ts`).
- **A long clip is cut in 10 s pieces** (`inPieces` in `render/pieces.ts`,
  #567, #1036) where it looks and sounds the same in pieces, so a text over a
  minute-long clip draws 10 s again.
- **A page that draws the footage gets it from the same segments** (`beneath` in
  `render/beneath.ts`, #978). Only the page can say that it does, so the first
  time it's opened and asked, and the answer is kept with what it read. Then the
  segments under it are drawn with no sound, words or adjustment layers, and
  their frames are the page's `m.video`. The page's cache key has what's under it
  in it, by its place from the page's start, so a cut elsewhere draws nothing
  again. A clip that can't be cut in pieces is drawn whole for it.
- **A photo ffmpeg can't use as it is becomes a PNG** (`asPng` in
  `inspect/stream.ts`, #898): a HEIC, an AVIF and a GIF of one frame. It's turned
  as the photo says, keeps its clear parts, and is made sRGB from Display P3 and
  SDR from HDR. ffmpeg 8.0 gives one tile of a phone's HEIC, so there the tiles
  are joined here (`inspect/photo.ts`, #1305). A moving GIF or AVIF stays a video.

What was measured, and what happens when something goes wrong:

- Rounding each clip's length alone made picture and sound drift 12 frames in 60
  clips.
- Before #851, 86 of 110 frames of a phone-style file were a frame off. A phone
  can state 30/1 twice with its frames milliseconds off, so two stated rates
  that agree prove nothing. ffprobe's `r_frame_rate` said 60 for a 240 fps clip.
- `probe` reads the time of every frame of a new source, once: 0.05 s for a
  small file, 0.64 s for an hour of 1080p (1.4 GB), 1.43 s for ten minutes of 4K (3.5 GB).
  `cache/grids/` keeps the answer.
- A 100-clip draft of a phone file took 49.4 s, against 49.2 s before #851.
- An MPEG-TS's copy took 5 to 10 s for 4 GB, and finding out whether its clock
  starts again 0.7 s for 1.5 GB. Without room for the copy and 1 GB to spare,
  the call fails and says so. The library shows how long a restarted one plays
  without a copy (#1232).
- A cut on frame 50 at 30 fps is 1.667 s in a project, a hair after that frame.
  Before #1152 an encoded clip opened on frame 51 there and held its last for
  two.
- A clip from inside its source's last frame holds that frame, which in a time
  lapse lasts seconds (#1229).
- In pieces, the sound of a clip that starts between two frames keeps step with
  the frame it opens on, up to half a frame from where one pass has it. In an `.mkv`, ffmpeg goes by one time rounded to the millisecond
  after a seek, so `soundFrames` (`inspect/sound-frames.ts`, #1148) reads where
  the sound's frames are, and a join is within a sample. Vorbis has frames of two
  lengths, and there a join can still be up to a millisecond off.
- Making a 12-megapixel photo's PNG takes 1 to 3 s on an M3, once. Display P3 comes
  out within 2 of 255 of what macOS makes. If this ffmpeg can't read a photo, or
  gives one tile of it and doesn't say where the tiles go, the call fails and asks
  for a JPEG or a PNG. An SVG isn't drawn.
- With changed speeds and J and L cuts, 5 to 9 of 23 cuts had a hole in the room
  tone, up to 58 ms long. Since #1154 none has.
- A clip that began on a keyframe had up to 41 ms of silence first (#1215).
- `atempo` alone played five voices 14 ms early on average at half speed, and 9
  at 0.8. With 11 ms in front they're 6 and 4 ms late. Above normal speed they're
  within 4 ms as they are. `atempo` moves whole 43 ms windows, so at half speed
  one sound can still be 10 ms from the mean.
- With ffmpeg's own limit on a forward step (10 s), a clock that went back 8 s
  left 8 s of nothing (#1231).
- An AAC frame a drop broke is left out of an MPEG-TS's copy. Before #1291 it
  ended the copy, and the file couldn't be read.
- On an 88 s cut, a draft after a trim went from 7.6 s to 3.1 s with segments.
  On a 75 s clip with 120 lines of text, one after a text change went from 11.3
  s to 2.2 s with pieces and each drawn line kept in `cache/captions/`.
- A 3-minute phone-style clip in pieces: 28.9 s to 11.7 s for a draft after a
  trim of its end, but 32.1 s to 43.7 s for the first.
- Trimming a clip by whole frames draws 1.0 to 1.4 segments again. After clip 5
  of 60 was taken out, 7 of 8 were reused, where ending segments by length alone
  reused none: 5.0 s against 25.3 s.
- 300 clips under one layer peaked at 3,530 MB in one ffmpeg, and 500 failed to
  open. Joined in batches first (#901), 300 took 1,701 MB, and 500 took
  1,817 MB with an adjustment layer and 1,855 MB with a logo, but 106.8 s against
  58.4 s, and any change under the layer draws all of it again. More than 100
  clips all joined by transitions, or fewer that are too much for the memory, can't be parted: they
  go in one ffmpeg, and the edit is refused only if that runs out of memory, threads or open files.
  About 450 clips did.
- Text is keyed by its words, not its pixels, because Chrome's edges vary a
  little.
- An `.mkv` rounds its length to the millisecond, so segments are counted in
  frames. A new segment or a join of the wrong length is logged, and the render
  goes on in one pass. A cached segment that changed is drawn again.
- An edit with nothing drawn over it is copied (above), not kept in segments,
  since that's faster. `soundOnly: true` doesn't use the cache either. A draft
  has its own, in `cache/segments-draft/`.

Measured on a loaded M3 (load 5 to 10) with the v2 edit (96 clips, 389 s
of 1080p60) and four texts:

| Render | Time |
|---|---|
| Today's render, no cache | 72.8 s, 78.2 s |
| First render, filling the cache (28 segments) | 81.9 s |
| Again, nothing changed (28 of 28 reused) | 11.3 s |
| One text changed (26 of 28 reused) | 16.4 s |

For the text change above, against today's render of the changed project, compared frame by frame,
every frame matches at 44 dB PSNR or better except one at 31 dB; both have
23,311 frames, the text appears and goes on the same frames, and loudness is
−14.4 against −14.3 LUFS. The cache took 214 MB for this edit, most of it
the float sound. It's held to 2 GB ([ARCHITECTURE.md §8](./ARCHITECTURE.md#8-state)); deleting the folder is safe.

A project (`packages/timeline`) compiles into the same inputs: each clip
with its own source, everything laid over the cut timed in the finished
video from the clip it's on, and captions made with `wordCaptions` from each
source's words. Its clips can differ in size and frame rate, so each is
cropped to the project's shape, scaled to its size and set to its rate
before `concat`, and a clip from a source with no sound gets silence
(`aevalsrc`). The package does no I/O beyond reading and writing the
project file; probing and rendering stay in the engine.

`motion` runs in a separate Bun process with the network denied
(`apps/daemon/src/motion/runner.ts`): under `sandbox-exec` on macOS, in a
network namespace (`unshare -rn`) on Linux where one can be made, and with
Chrome's own blocking alone on Windows (`noNetwork` in
`packages/motion/src/sandbox.ts`).

`music` uses the same sandboxed process and Chrome:
`packages/motion/src/music.ts` opens the generator module as a file page,
seeds `Math.random`, has the module schedule its sound on an
`OfflineAudioContext`, renders it, and reads the samples back over the
DevTools pipe ten seconds at a time into a float WAV. The engine then
levels it to −14 LUFS.

An HTML page is rendered by `packages/motion/src/html.ts` in the pinned
chrome-headless-shell, started from that sandboxed process, so the sandbox
covers Chrome too. It's driven over a pipe, so no port is opened. Every tab
steps through every frame and captures only its own, so a page looks the same
whichever tab draws it (`pageClock` in `packages/motion/src/clock.ts`).
