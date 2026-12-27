# mockingbird — changing the video by hand

Part of [WORKSPACE.md §4](./WORKSPACE.md#4-where-things-live): what a
change made on the page, rather than by the agent, may do, and what happens
after it.

## On the timeline and in the picture

The user can change the video by hand on its timeline too (#384). `POST
/api/threads/:id/edit` takes the edit tool's own operations and lets five
through: `trim`, `split`, `move`, `remove`, and a `set` of a text's words
and times, an overlay's times or a sound's start. A text's `set` takes its
`x`, `size` and `font` too (#461), in the bounds the edit tool keeps. A trim or a split past the
end of a clip's footage is refused when ffprobe can measure it, since only
the render would fail, and so is a text or an overlay ending past the end of
the video the whole change leaves (#423). The page refuses a number it can't
use with a sentence too, and takes a comma as a decimal point. Two
operations are the page's own. `add` puts the library's footage called
`name` at the end, whole (#407). The server looks the name up in the
library's own list, so no path from the page is used, and refuses footage
ffprobe can't read or that was renamed while measured. A thread with no
video gets one, named for the project. The library's footage has "Add to
the timeline" for the open thread's shown video, and an empty timeline opens the library.
`captions` moves the captions up or down, as the edit tool's `set` of them with the rest kept. Selected, the captions list their words from
`GET /api/threads/:id/captions`, the thread's engine's `transcribe` with `words: true`; a word retyped there is a `fix_word` by its clip and `at`, alone in its change and made by the engine's own `edit` (#408); until it's in, any other change to the thread's video, a message, going back, keeping or deleting is refused; a fix unanswered after a minute is stopped, and the page says so (#450) and reads the video again, since the fix may already be written (#454). Captions a page draws (`draw: false`) list their words the same way; there's no line to move (#1322). A change made in the picture (#387) is a `set` of a text's `x` and `y` (#462) or an
overlay's `box`. A place has to be inside the picture, and a box at least a
hundredth of it each way. A box that follows something can't be moved by
hand, and a video without captions has none to move. Each of those is
refused with a sentence saying why. The page sends one change at a time: a
change made while another is saved waits for it, and the timeline's fields
stay on meanwhile, so the one a person moved to keeps the keyboard (#424).
While a field's change is saved the inspector's buttons stay on too, so the
press that left the field, by pointer or Tab, is made after it (#957); a
button's own change turns them off until it's in. A text's words can have
several lines: Enter saves, Shift with Enter starts a new one (#915).
A refusal doesn't drop the ones waiting behind it. The page shows no change
before the server's yes, so each was worked out without the one refused,
and the refusal's sentence stays while they're made (#559).
Changes still waiting when the person opens another conversation are sent
anyway, in order. A refusal of one of those is said when that conversation
is opened again, and a change made there waits for the ones still going
before it's sent (#429). A clip clicked on the short timeline is selected
and opens the rows; one dragged along it moves there, and a selected clip,
text or overlay has ends to drag (#407); only the main button drags one,
and a press that slips a few pixels is a click and trims nothing (#918). A refusal's sentence goes when
something else is selected or the rows are shut, and a selection whose bar
is gone is let go of, so going back a version doesn't select it again (#416).

What the QA pass left (#569). A selected bar's ends sit inside it, each
less than half of it, so on a narrow clip of a long cut they never overlap or
take a click meant for the clip beside it, and its middle still moves the
player. Zoomed in, the view turns a page
when the playing playhead passes its right edge; a view the person scrolled
away from the playhead stays where it is. The arrows step one frame at the
timeline's `fps`: the project's, or, as the render takes it, its first
clip's footage's, read by ffprobe once per file. With no rate known they
step 1/30 s. Over a render made before the project file last changed
(`stale`), the picture has no marks while a draft of that video is being
made, since they'd be of the newer edit; with none coming, they show again.
Taking out the last clip makes no draft, which could only fail: the player
says once that there's nothing to preview.

The page marks each of these over the player at the moment the playhead is
on, and a mark can be clicked, dragged or moved with the arrow keys: a text
anywhere in the picture with its words kept inside it, the captions up and
down. A drag that loses the pointer, to a window switch or a cancelled
touch, ends with no change, on the timeline too. An
overlay that follows something isn't marked, because its box isn't where it
is at that moment. It's selected on the timeline, which says why it can't be
moved. A text's mark is estimated from its words, `x` and `size` (#455), and
the captions' is a band a tenth of the picture tall; the engine doesn't yet say
what it measured, and fonts aren't told apart. The player's own controls cover the bottom of the picture,
so captions near it are selected from the timeline's Captions row first. The
operations are applied all or none to the thread's project file and saved as
one version, so a change by hand is gone back to like any other. The server
then renders a draft for the page. It starts the thread's own engine the way
an agent gets it and calls its `render` tool with `draft: true`. `POST
/api/threads/:id/render` asks for a draft with no change, or with `full` the
full video (#427): `render` without `draft`. Pressing that button is the
user's yes to the video's titles and graphics (#964): the server saves it in the
project before the engine starts, and the agent's own finals don't ask again. A
thread has one on its way at a time. A new change by hand stops a draft
running and starts again. It doesn't stop the full video: its draft waits
for that to finish, the newest change's only, and the page says "Your change
will show when the render finishes" (`queued` on `render` and `Rendering`,
#567). A change that leaves no clips drops that waiting draft and leaves the
full video going. The full video has a Stop button, `POST /api/threads/:id/stop-render`,
which ends it like a killed draft, its half-made file removed, and starts the
draft waiting for it. A message to the agent stops it too, before the
turn starts, since both render in one folder and leftovers are told apart
only by age. Closing the workspace stops them all, ffmpeg included. The page
hears `render` messages on the socket: started, how far along (from the
`render` tool's progress, shown as a percentage), done or why it failed. Both routes wait while the agent is working. A draft
needs no yes. A finished full render, the page's or
the agent's, is copied once to the project's `renders/` (where the project
is when it finishes) under its video's name, and the library is told. One the
user removes or moves from there isn't copied back (#960). A
finished video offers Save a copy (`?download`), or in the desktop app Show
in folder (`renders/`), which says when there's no copy yet and offers the save.

## A text's place, size and font

Every text on `ThreadVideo`'s timelines has its `y`, and its `x`, `size`
and `font` when the project file gives them (#461). Without `x` a text is
centred across, without `size` or `font` it's set as the captions are.
`ThreadVideo.fonts` lists what a text can be set in by name: the pinned
families first, then the fonts in the project's `assets/fonts`, found from
the thread the way the edit tool finds them, so a font imported into the
library is offered once the page hears the library changed, since it then
asks for the video again. A library
font named like a pinned family is listed once, since the pinned one wins. Of two library
fonts whose names differ only in case, only the one the name finds is
listed. A text's font is saved by its listed name, however it was typed.

A `set` of a text's `x`, `size` or `font` is checked before anything is
written, and each refusal is a sentence: an `x` outside 0 to 1 would put
the text outside the picture, a `size` outside 0.25 to 4 is past what a
text can be (a quarter to four times the captions' letters), and a font
that's neither pinned nor in the library can't be used. The font is
checked by the edit tool's own `checkFonts`, as the change is saved, so
nothing is changed when it's refused. A font that goes missing later stays
in the project file, and the render draws the text in the default.

With a text selected, the inspector has a Size field and a Font list (#463).
The size is times the captions' size, typed with a point or a comma; one
outside 0.25 to 4, or that isn't a number, is refused on the page with a
sentence and never sent. The list is `ThreadVideo.fonts`, each name drawn
in its own font: a library font from its file, as the library draws it, and
a pinned family by its name, which shows in that font only where it's
installed on the computer. With no font in the library, the list's first
line says fonts added to the library show up here, and picking it opens the
library. A size typed or a font picked is one `set`, saved as a version
like the other fields.
