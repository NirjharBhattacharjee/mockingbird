# mockingbird — rendering

How `render`, `motion` and `music` turn a cut into a video: the filter graph, the
system ffmpeg, stream copy, the segment cache and the motion sandbox. This
was [ARCHITECTURE.md §7](./ARCHITECTURE.md#7-rendering) until it moved here
([#713](https://github.com/NirjharBhattacharjee/mockingbird/issues/713)); the
rest of the architecture stays there.

`render` builds one ffmpeg filter graph from its parameters: each clip is
its own input, the source opened at the clip's start (`-ss`) and read for
its length (`-t`), so only what's kept is decoded. Then a crop and scale per
clip for framing and zoom (or two crops stacked for a split), `concat`,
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
uncompressed, then `level` brings it to −14 LUFS: it measures the file,
measures again through a 4x-oversampled limiter at −2 dB (peaks stay under
−1.5 dBTP after AAC), corrects the gain once, and copies the picture into
the final MP4 without encoding it again. `motion`'s sound mix goes through
the same step.
It never overwrites a file.

Each input costs a decoder, about 23 MB at 1080p, so one pass opens at most
100 clips (`CLIPS_PER_PASS`), unless transitions join more than that in a row. More are cut and joined in batches of up to
100, encoded near-lossless (x264 CRF 10, PCM sound), joined with the concat
demuxer, and then given the overlays, sound and loudness in one last pass.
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
`doctor` has to check for the encoder and filters the engine uses
(`libx264`, `sidechaincompress`, `aevalsrc`, `ebur128`, `alimiter`).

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

**A clip's own frames (#1152).** On a source at one rate, a clip opens on the
frame nearest its `from`, and shows none that starts less than half an output
frame before its `to`. Copied, encoded, cut in pieces or drafted, it shows the
same ones: `stretch` in `render/camera.ts` finds them once. A project's times are in
milliseconds, so a cut on frame 50 at 30 fps is 1.667 s, a hair after that
frame. An encoded clip used to open on frame 51 there and hold its last for
two. When the clip's place is a frame longer than what's left, the last one is
held, and the next shot's isn't shown. `frames` and the workspace's stills take
the nearest frame too.

**Whole frames (#837).** A cut can be at any millisecond, but a picture only
changes on a frame. `place` in `render/place.ts` puts every clip on whole
frames once, before any kind of render starts, and each one then takes its
clips' `at`, `frames` and `heard` from that. Rounding each clip's length alone let
picture and sound drift from the timeline, by 12 frames in 60 clips. Rounding
every cut from the start of the video kept them together, but taking out one
early clip moved most later cuts by a frame and drew them all again (#1089).

So some cuts are fixed points: about one every 40 s, and always the video's
start and end. A fixed point goes on the frame nearest its time on the timeline
(`frameAt` in `render/camera.ts`, half way going to the later one). A cut
between two goes on the frame nearest its time counted from the first of them.
The two can then be one frame more or less apart than the clips between them
make, and one of those clips takes that frame. It's chosen so that no cut is
more than a frame from its time, however many clips come before it, and a clip
with a single frame keeps it. A clip that gets a frame more than it has holds
its last one.

Which cuts are fixed points comes from the lengths of the clips around them, in
whole milliseconds, and nothing else: each length is stirred into a number, and
the cut after the smallest within 20 s either way is one. It's the same on every
computer. Take a clip out and the fixed points further on stay the same, and
with them what's drawn between them. Clips that are all as long as each other
have no fixed points: on whole frames nothing moves anyway, and off them every
cut after a clip that's taken out can.

Everything timed on the timeline moves with the clip it's on (`onClips` in
`render/place.ts`), once: texts, inserts, adjustment layers, captions and
sounds. One that starts or ends on a cut, to the millisecond, goes to the cut's
frame. A text, insert or layer too short to reach a frame is shown on one, its
own clip's. Zooms, moves and effects are timed inside their clip already.

A J or L cut's sound is placed from its own clip's picture, so the two are never
more than half a frame apart. The clip before it then gains or loses the
difference, up to a frame and a half. Too much sound is cut off.

Where a clip's place is longer than its sound, at any cut, silence would be heard as a hole in the
room tone. So the end of the clip's own sound is played again there, backwards (`fitted` in
`render/clip-sound.ts`, #1154). It meets itself without a click, and nothing from past the cut is
in it, where a word may have been cut out. A copied render, whose frames can start before the
clip, does the same with the clip's start. After 2 ms it's 9 dB quieter, so a consonant right at
the cut isn't as loud again. `atempo` drops the end of what it's given, so a clip at any speed
but 1 gets some of its end again before its speed is changed. It also plays a slowed sound early (#1251): five voices by 14 ms
on average at half speed, and 9 at 0.8. So a slowed clip gets 11 ms of its start in front, backwards and 9 dB
quieter (`early` in `packages/audio`), and the same voices are then 6 and 4 ms late. Above normal speed voices are
within 4 ms as they are, and more in front made them 4 to 11 ms late. A steady tone is another matter: there its middle is
5 to 8 ms early and its start 12 to 18. `atempo` moves whole 43 ms windows, so at half speed one sound can be 10 ms from the
mean, and a click is heard up to three times. Shorter windows put a tone of 110 Hz or lower off its pitch. On a 24-clip edit with
changed speeds, reversed clips and J and L cuts, 5 to 9 of the 23 cuts had a hole over 5 ms, the
longest 38 to 58 ms, depending on the frame rate. Now none has. A tone cut out right after each clip is at least 36 dB
under the speech, where it was 21, and nearly as much is there with no tone at all. Where a file's sound stops before the clip does, the rest is silent.

Each clip's file is opened 0.1 s before the clip, and what's before it is cut off again (`opened` in
`render/camera.ts`, #1215). A seek to a keyframe reads none of the sound ahead of it, which AAC, Opus
and MP3 need to start with, so a clip that began on one had up to 41 ms of silence first.

Apart from that, a clip shows no frame and plays no sound from outside its `from` and `to`:
where rounding makes it longer, by less than a frame, its last frame is held. A clip shorter than one frame is refused, by `render` and, when the project sets `fps`, by `edit`. The clip's
sound isn't stretched, and a caption is placed from the clip its word is heard in, so at normal
speed a word is within half a frame of its caption. In a transition the word can be either
clip's, and it's within about a frame.

**The rate of a source off a grid (#899).** With no `fps` set, an edit runs at
its first source's rate. A screen recorder writes a frame only when something
changes, and a webcam drops some, so frames over length says 11 a second for a
recording that scrolls at 30. `runningAt` (`inspect/rate.ts`) reads the rate
from the times of all the frames instead. A camera that keeps going, however far
its frames are off their places, has its length over the places they fall on:
frames over length when none is missing. For one that stops and starts it's how
long a frame lasts in the fastest stretch that at least 20 gaps (half of them in
a short clip) bear out, so a dozen frames that came in a burst don't count.
Within 1% of a usual rate (5 to 240) it's that one. A render says the rate it
took when the project sets none. A picture that runs above 60 but
has most of its frames missing gets 60 or less. ffprobe's `r_frame_rate` isn't
used: it said 60 for a 240 fps clip, and 8609/1316 for a recording in Matroska.
A draft, its render and its cached render have the same rate and frames.

**MPEG-TS footage (#900).** A camcorder's `.mts` and `.m2ts` and a stream
recording's `.ts` have no index, so `ffmpeg -ss` starts at the next keyframe. A
clip from 2.4 s opened on the picture from 4 s, over sound from 2.4 s, and one
near the end had no picture. `seekable` (`inspect/stream.ts`) puts the same
packets in a `.mov` under `cache/streams/` once (Matroska for a codec a `.mov`
can't hold, such as VC-1), and clips, proxies, subject
masks, stills, `frames`, `scenes`, `scopes`, `track` and colour matching read
that. It took 5 to 10 s for 4 GB on an M3 Mac. Every picture is the same and at the same
time, to a microsecond, and a recording whose clock starts again has one clock
there. Sound a `.mov` can't hold (Blu-ray PCM, Opus) is made PCM. Copies are
made one at a time, by all the engines together, and a render marks its own as in
use until it's done, as does hearing a video's words (#1233). A still at 0 s and opening a thread need none. A recording
that starts between keyframes keeps its zero, so words heard in the file itself
stay with the picture. When its clock starts again (two recordings joined, or a
stream that dropped), `transcribe`, `captions`, `pauses`, `audio_stats`, `sync`
and the workspace's trim limits read the copy too (#1170): in the file, a
stretch after the join was heard seconds off. `inspect/clock.ts` finds that out
from the times in the file's packets, once for each file: 0.7 s for 1.5 GB,
or 0.2 s when the system has it in memory. If the file can't be read to its end,
the call fails and says so, and the next one reads it again (#1233). It also chooses, for each file, how long a step
forward ffmpeg takes for time that passed (#1231). A gap in the recording stays,
up to a minute, sound stored a few seconds from its picture stays in step, and a join gets no gap: with ffmpeg's own 10 s, a clock that went
back 8 s left 8 s of nothing. Where no limit suits the whole file, the tools say
where the gap is. A recording joined on with other track numbers is read too
(#1271): `inspect/parts.ts` copies each recording on its own, from its bytes of
the file, and the copies are joined, so for a moment they take twice the file's
size. If the recordings differ in picture size, codec or sound format they can't
be joined, and the tools say how much isn't used, and how to split it off. Any
other MPEG-TS is heard without a copy. The workspace's library asks ffmpeg how long a
restarted one plays, and makes no copy for that (#1232). Without room
on the disk for the copy and 1 GB to spare, or when ffmpeg can't make it, the
call fails and says so. Inserts and sounds are read from their start, so they
use the file itself.

**Photos (#898).** ffmpeg reads a HEIC or an AVIF as a video of one frame, and a
phone's HEIC as a grid of tiles no filter takes, so an insert of one failed or was
gone after its first frame. `inspect/photo.ts` makes a PNG of it under
`cache/photos/` once for each path, size and time, and inserts, clips, `frames`,
colour matching and the workspace's library read that. It's the whole picture
(ffmpeg leaves a pixel off a tiled one with an odd size), turned as the photo says,
with its clear parts kept (#1241): a tiled HEIC keeps them in a second grid of
tiles, and an AVIF that keeps its colours darkened by them has that undone. If
ffmpeg can't read them, the call fails and asks for a PNG. Display P3, a phone's wide colour, is made sRGB as a photo viewer does it,
within 2 of 255 of what macOS makes, and a colour sRGB doesn't have is clipped. An
HDR one (PQ, HLG) is brought to SDR as footage is, from BT.2020 or Display P3. A GIF of one frame gets a PNG too. One
that moves, and a moving AVIF, stay videos. A 12-megapixel photo takes 1 to 3 s on
an M3 Mac. An ffmpeg that can't read a photo, or gives one tile of it, makes the
call fail with what to do. An SVG isn't drawn, as a clip or an insert: use a PNG,
or put it in an HTML page.

**A clip of a source off a grid (#846, #851).** A phone's video puts each
frame a few milliseconds either side of its place, and a screen recorder's
can go a while between two frames. `-ss` starts at the first frame at or
after a clip's `from`, and the clip was timed from that frame: into a gap,
its picture played early by the gap's length while its sound started on
time, and on a phone's video a frame stamped a tick after its place was
shown a frame early. So for a source without one frame rate throughout (no
`grid`), render reads the packets near each clip's `from` (`heldFrom` in
`inspect/probe.ts`, eight clips at a time), half a second past the window
(further in a slow video), so B-frames shown inside it aren't missed, and opens the clip at the frame
on screen at `from`: the last one at or before it, 0.1 ms after counting as
on it, since timestamps are rounded. The graph times every frame from that
one to the microsecond (`settb=AVTB`), and `fps=start_time=0:round=up` shows
each from its own time until the next one's, as a player would. Before the
source's first frame the clip waits for it. After its last frame, where the
sound runs on, `tpad` holds that frame for the clip's length. A source at
one rate is read and rendered as before, but for a clip from inside its last frame,
which holds that frame: seconds of a time lapse (#1229). Copying the picture is turned off
for such a clip. A large source's draft proxy starts at that frame too and
keeps every frame's time to the source's tick (`-enc_time_base demux`), and
render takes the proxy's answer without reading it again. On an
iPhone-style test file (HEVC with B-frames, a 600 timescale, frames up to
4 ms off), 86 of 110 frames of four clips were a frame off before #851, in
every kind of render, and 42 of 69 in a project's draft through a proxy; none
are after. A 100-clip draft of a 2-minute
1080p one took 49.4 s, against 49.2 s before (median of four).

A stretch under one layer (a grade, a logo) can't be cut into segments. With
more than 100 clips under it, that stretch alone is joined in batches, then
given the layer as one clip and kept as one segment (#901). The clips before
and after it are cut and kept as ever, and nothing is drawn again in a draft
with nothing changed. In one ffmpeg, 300 clips of 0.2 s from a 1080p source
under a layer peaked at 3,530 MB and 500 failed to open. In batches 300 peaked
at 1,701 MB, 500 with an adjustment layer at 1,817 MB and 500 with a logo at
1,855 MB. Batches cost time: the 300 took 106.8 s against 58.4 s, one run each
on a busy Mac. Any change under the layer draws the whole stretch again.

Where a stretch is too long only because a long clip in it is in 10 s pieces,
its pieces are joined again there, each being an input. That clip's pieces
past the layer, and every other clip's, stay as they are.

More than 100 clips in a row all joined by transitions can't be parted, so
they're rendered in one ffmpeg, over the limit. Only if that fails for want of
memory, threads or open files is the edit refused, naming the clips. About 450
is where it was seen to fail.

**Segment cache (#165).** A project's render (`segmented` in `render/segmented.ts`) is
cut into segments of whole clips. Once a segment is 6 s long it ends after the
first clip that marks an end, and at 20 s or `CLIPS_PER_PASS` clips it ends at
the next clip edge, but never where a transition joins two clips, a J or L cut
moves the sound's edge, or an insert or adjustment layer plays across it
(`segments`). Before a stretch with no such edge that would take it past 100
clips, it ends at the last edge it can. A clip marks an end by a hash of its file's name, its stretch and its settings, never its
place: always if it plays 7 s or more, and the less often the shorter it is.
So the segments after a clip that's taken out end where they did before (#890, measured below). Each
segment is rendered on its own with its part of the captions and texts over
it, in x264 CRF 18 with float sound, and kept as `<key>.mkv` in
`~/.mockingbird/cache/segments/`. Its sound has its own clips'
sample rate and channels. Where segments differ, those below the highest of each are
written again for the join, picture copied, and the cached files stay as they are (`sameSound`, #836):
with 28 segments of 13 MB, 0.25 s to find they match and 2.3 s to convert 27 of them. The key is made of its clips (each
source by path, size and modified time, a cached proxy or overlay by path alone,
as its name says what made it and a use sets its time), the captions and texts by their words and times, the inserts, the size, rate and split, the Chrome that
draws the text, and the code that builds a segment (`ENGINE_CODE` in `render/stamp.ts`, #772):
`effects/{catalog,clear,filters,masks}.ts`, `captions/{burn,style}.ts`, `inspect/{held,matrix,probe,track}.ts`, `png.ts`,
`render/{batch,camera,caption-track,clip-sound,copy,cut,duck,graph,mix,overlays,pieces,place,project,proxy,segmented,segments,types}.ts`, every `.ts` file of the captions, timeline, audio and grade packages, and the built-in look LUTs (`plugin/skills/color-grade/luts/*.cube`, #782). Text is keyed by its words, not its pixels: Chrome's antialiasing
varies a little with the line it drew before. The segments are joined by the
concat demuxer without encoding again. A segment starts at its first clip's
frame, and its length is its frames, not its file's length: an .mkv rounds
that to the millisecond, which added up. So each new segment's frames and sound are
counted before it's kept, and the joined file's again. A new segment or a
join of the wrong length is logged, and the render goes on in one pass
instead. A cached segment that has changed since is removed and drawn again
in the same render. What lies over the cut (captions, texts, inserts, adjustment
layers) covers whole frames, the same ones in every kind of render: from the
frame nearest its start up to the one nearest its end. `onFrames` in
`render/camera.ts` puts each edge half way between two frames, where a
rounded time can't move it to the next one (#835). The sounds are then mixed under the joined speech, and the
loudness is levelled over the whole video, as before. A project with nothing
drawn over it and every clip as recorded keeps #166's stream copy instead,
since copying beats encoding. `soundOnly: true` doesn't use the cache. A draft keeps its own segments in `cache/segments-draft/` (#587), each scaled and encoded as a draft, so the join still copies. A clip is keyed by its stretch, and so is a large source's proxy, so a trim of whole frames renders only that clip's segment again, and one of part of a frame a few more (#1089); on an 88 s cut, a draft after a trim took 3.1 s instead of 7.6 s. A long clip is cut into pieces on its source's 10 s grid (`render/pieces.ts`, #567) when it renders the same in pieces (its own speed, a still frame, no transition or J/L cut, only effects that do the same to every frame), so a text over a minute-long clip renders only its 10 s again. Each piece is a segment of its own and has exactly the frames the whole clip has there: each cut is half way between two frames and the pieces' frames add up to the clip's, so the picture can't drift from the sound at a join. That needs a source at one frame rate throughout, the output's. A phone's video often says 30/1 against an average of 29.998 with every frame on the 30 a second it says. So `probe` reads every new source's frame times once (kept in `cache/grids/`), and if every one is within a millisecond of the places of the rate it says (timestamps in milliseconds are), one to a place, none missing, its rate is that and it's cut too (#622). Two rates that agree aren't trusted: a phone can say 30/1 twice with its frames a few milliseconds off, on a 1/600 s clock or a 1/90000 one, and the frame on screen at a cut is then the one before (#851). A file whose two rates differ by 1% or more has no grid. The first read took 0.05 s for `bench/fixtures/clip.mp4`, 0.64 s for a one-hour 1080p file (108,000 frames, 1.4 GB) and 1.43 s for ten minutes of 4K at 48 Mb/s (3.5 GB), each just written so in the disk's cache; 0.03 to 0.05 s after that, from `cache/grids/`. A file the engine just wrote, probed only for its length, isn't read (#626). A source without a grid (a phone's a tick off, a screen recording with gaps, a rate that changes) is cut in pieces too, another way (#1036): on the output frame nearest each 10 s, counted from the clip's own start, and each piece opens at the frame on screen there (`heldFrom`, read only when the piece is drawn), as #851 does for a clip. It shows the frames the whole clip shows, at any output rate. A trim of its end, or of its start by whole frames, keeps the pieces after it; any other start shows other frames, so they're drawn again. Each piece but the last reads 50 ms of sound past its cut, which is then cut to length: without it a piece could end a sample short, and the silence there clicked. The sound is cut on a frame's own time, so a clip that starts on a frame has the sound one pass gives, to the sample (#1091). One that starts between two frames opens on the nearest, and its sound keeps step with that frame, where one pass starts it with the clip's own: up to half a frame apart (#1152). No later cut moves with the clip's start, so any trim of it keeps the pieces after the first. A piece opens half a second early and takes its sound's place from the mean of the frames there, since one frame's time can be rounded. A Matroska file's sound is timed to the millisecond, and ffmpeg goes by the one time it finds after a seek, so there each piece was up to a millisecond off. Its frames are all the same length in most codecs, so `soundFrames` reads where they are from the first 6 s and the piece's sound is put on the frame's true place, within a sample at every join (#1148). Vorbis has frames of two lengths and keeps the mean. A draft of a 3-minute 1080x1920 phone-style file took 28.9 s after a trim of its end when it rendered whole, and 11.7 s with 17 of its 18 pieces reused; the first draft went from 32.1 s to 43.7 s, one ffmpeg a piece (one run each, on a busy M3). Each drawn caption line is kept in `cache/captions/`, keyed by its page, the Chrome and the fonts, so only a changed line is drawn and Chrome starts only then: a draft of a 75 s clip with 120 lines took 2.2 s after a text change instead of 11.3 s.

Measured on a loaded M3 (load 5 to 10) with the v2 edit (96 clips, 389 s
of 1080p60) and four texts:

| Render | Time |
|---|---|
| Today's render, no cache | 72.8 s, 78.2 s |
| First render, filling the cache (28 segments) | 81.9 s |
| Again, nothing changed (28 of 28 reused) | 11.3 s |
| One text changed (26 of 28 reused) | 16.4 s |

Ending segments by their length alone, at 10 s, moved every end after a clip that was taken
out (#890). Drafts of 60 clips of 1.5 s from a 1080p source, on a busy M3:

| Draft | By length | By the clips' marks |
|---|---|---|
| First | 0 of 9 reused | 0 of 9 |
| Unchanged | 9 of 9 | 9 of 9 |
| Clip 5 taken out | 0 of 9, 25.3 s | 7 of 8, 5.0 s |
| Clip 30 trimmed by 0.2 s | 8 of 9 | 8 of 9 |
| Last clip taken out | 8 of 9 | 8 of 9 |

And simulated, 200 edits of 300 clips each with one of the first 15 taken out,
segments drawn again, mean and 90th percentile:

| Clip lengths | By length | By the clips' marks |
|---|---|---|
| 1.5 s | 42.5, 43 of 43 | 1.3, 2 of 41 |
| 1 to 2 s | 18.3, 42 of 42 | 1.3, 2 of 39 |
| 0.3 to 1 s | 9.9, 19 of 19 | 1.1, 2 of 17 |
| 2 to 6 s | 7.9, 17 of 99 | 1.5, 3 of 107 |
| 3 to 20 s | 0.7, 2 of 209 | 0.3, 1 of 251 |

Those clips last whole frames. For cuts to the millisecond, as word edges give, see the
fixed points above (#1089). Trimming a clip by whole frames redraws 1.0 to 1.4 of them.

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
covers Chrome too. It's driven over the DevTools protocol on a pipe
(`--remote-debugging-pipe`), so no port is opened. Each tab gets a script
before the page's own that freezes the page's clocks and steps them frame
by frame (`pageClock`, in `packages/motion/src/clock.ts`). Frame `i` is captured by tab `i mod n` as a PNG with
transparency, and ffmpeg gets the frames in order and lays them over the
video or over black. Every tab steps through every frame and captures only
its own, so all tabs have the same history: an animation a page starts at
frame 40 starts at frame 40 in every tab.
A project's clips can also change speed (`setpts`, `atempo`), move
(`perspective`, evaluated every frame from the frame number, after `fps`),
and come in with a transition: then the clips are joined one at a time,
`xfade` and `acrossfade` where there's a transition and `concat` where
there isn't, each step set back to one timebase (`settb`), which `xfade`
needs. The sound a transition fades in is held open until `acrossfade` asks
for more of it: before ffmpeg 8, one that ended sooner was dropped.
