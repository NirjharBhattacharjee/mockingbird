# The workspace's library

Each project's footage, pictures, music, fonts and finished videos, as the
workspace lists and changes them. What a user sees is in
[WORKSPACE.md §1](./WORKSPACE.md#1-what-a-user-sees), and where its files
live in [§4](./WORKSPACE.md#4-where-things-live).

Each project has a library (#392), opened from the project in the list
and shown over the page, so the thread underneath keeps its conversation
and its video. `GET /api/projects/:id/library` lists the files in
`footage/` and `assets/{pictures,music,fonts}` by kind (a text or the
captions can be set in a font there, by its file's name: #396), each with
its name, size, length (footage and music), when it came in (kept through a
rename, #570) and address,
and the project's finished videos, its own and its threads', newest first:
every video in the folder but what the engine makes on the way to one. A
draft, a look board (`-board-N`) or a motion clip (`-motion-N`) isn't one
(#570), and a sound-only `.m4a` isn't a video. A board or clip saved under
a name the agent chose is listed. One made in a thread says which and is served by its
routes; copied to `renders/` (same size, time, ends) it's listed once, as the project's.
`POST /api/projects/:id/library` takes `{ files }`, full paths on this
computer, and brings each in with the same import `mockingbird projects
import` uses: footage to `footage/`, the rest to its folder under
`assets/`, a file the library already holds left alone, a different file
of the same name numbered. Two files of one name and size are compared by
their first megabyte, then by a SHA-1 of the whole file, kept by path,
inode, times and size. On a disk that says 0 for the inode or the change
time, the hash is read again each time (#619). It answers per file, so
one that can't come in doesn't lose the others. A refusal is a sentence
that names the file: one that isn't a file here, isn't video, sound, a
picture or a font, is empty, is footage ffprobe can't read, is a HEIC or AVIF photo
this ffmpeg can't read, or is a drawing (SVG), which has to be a PNG (#898). A name
loses a first dot, and the page says when a file came in under another
name. The desktop app gives the page a file's path. A plain
browser uploads it first, and that copy is removed once the file is in or refused (`keep: true`
keeps a refused one for the message it's attached to). The copy into the library, like one to
`renders/`, is a clone on one disk, doesn't hold the server from another, and is hidden until
whole (a crash's leftover goes at a start an hour on). A finished video put in `renders/` takes
no second copy's room where it can help it (#583). Where the disk clones (APFS), the project copy
is its own file; elsewhere it's a hard link to the thread's render, one file on disk; with no
hard links either, it's a copy. A linked render and the thread's are one file under two names, so
deleting the thread frees nothing until `renders/`' name is gone too. On a disk where the render
is linked, something that rewrites a finished render in place in the thread (the agent's own
`ffmpeg -y` to the same name) changes the project's copy too; mockingbird's own tools never do,
since they claim fresh names. A name Windows won't remove while it's playing is retried, and a
delete that still can't finish answers "Try again", and the next try finishes it (#596). A default import is a read-only copy,
never a hard link to the file given, which would make the user's own file read-only too.
`mockingbird projects import ... --link` makes a symbolic link instead. A listing runs a few
ffprobes at a time, reads an imported clip once, and tries a read again when ffprobe couldn't be
run.

Every thread reads the project's `footage/` and `assets/` through links,
so a file is in each of them as soon as it's in. A project opened from a
folder that had no `footage/` or `assets/` gets the folder on its first
import, and its threads are linked to it then. Every open page hears
`{ type: "library", project }` on the socket when a library gets a file it
didn't have, and one showing that library asks for it again. A finished
video is announced by nothing, so it shows the next time the library is
opened.

`GET /api/projects/:id/library/file?path=` serves a library file and `.../video?name=` a finished
video, both with `Range`, and `.../thumb?path=` or `?video=` a 480-pixel still of its first frame,
made and cached like a thread's. A HEIC is sent as its PNG ([RENDER.md](./RENDER.md)), since
only Safari draws one. A drawing (SVG) that's there already is its own thumbnail. A file ffmpeg can't read, or
no ffmpeg, gives no picture, and the page shows a plain tile. What these routes will and won't read
is in [SECURITY_PRIVACY.md §6](./SECURITY_PRIVACY.md#the-workspace). A font is drawn in itself on
the page. `POST .../library/remove` and `.../rename` take `{ kind, name, to? }`, refused while a
video now or in its last 200 versions, or a graphic's page, names the file (a font by name too), or
a video can't be read, or its folder is a link (#440). Remove takes a read-only file (mockingbird's
copies are) or a link; a writable one may be the user's only copy. An attached file isn't in the
library: the message box says so and can add it. Text in an imported font isn't built.
