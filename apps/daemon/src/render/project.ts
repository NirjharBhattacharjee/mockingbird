import { basename, dirname } from "node:path";
import { parseSrt } from "@mockingbird/captions";
import { compile, load, NEWER, UnknownField } from "@mockingbird/timeline";
import { projectFonts } from "../captions/burn.ts";
import { cutCaptions } from "../captions/cues.ts";
import { CAPTIONS_Y } from "../captions/style.ts";
import { probe } from "../inspect/probe.ts";
import { seekable } from "../inspect/stream.ts";
import { trackNotes } from "../inspect/tracks.ts";
import { type Ask, finalYes } from "../project/look.ts";
import { withTurn } from "../turn.ts";
import { beneath } from "./beneath.ts";
import { render } from "./cut.ts";
import { defaultsNote } from "./defaults.ts";
import { DUCK } from "./duck.ts";
import { levelGains, levelNote, loudness } from "./loudness.ts";
import { beds } from "./music.ts";
import { overlays } from "./overlays.ts";
import { onClips, place } from "./place.ts";
import { type Fraction, PREPARING, part } from "./progress.ts";
import { proxied } from "./proxy.ts";

/**
 * The project in `file` rendered: its clips from their sources, framed to
 * its size, with captions made for the cut as it is now and everything on
 * it timed from its clips. Saved beside the project as `<name>-render-N.mp4`.
 */
export async function renderProject(
  file: string,
  log: (m: string) => void,
  out?: string,
  draft = false,
  soundOnly = false,
  progress?: Fraction,
  /** SRT in place of the captions the project's words make (#635). */
  given?: string,
  /** Asks the user for the yes a final render with graphics needs once (#964). */
  ask?: Ask,
) {
  const { project, created } = load(file);
  if (created) throw new Error(`No project at ${file}; make one with \`edit\`.`);
  const cut = compile(project, dirname(file));
  const first = cut.clips[0]?.path;
  if (!first) throw new Error(`${file} has no clips yet; add some with \`edit\`.`);
  // The sound alone draws nothing, and a draft is how the user sees the graphics.
  const lookNote = draft || soundOnly ? undefined : await finalYes(project, file, ask);
  // Its turn (#1360) comes after the question, which can wait for hours, and covers all it draws.
  return withTurn(async () => {
    let levelled = "";
    if (project.level) {
      const gains = await levelGains(
        cut.clips.map((c) => c.path),
        project.level.target,
        (path) => loudness(path).catch(() => -Infinity),
      );
      for (const [path, { measured, db }] of gains)
        log(
          `level: ${basename(path)} ${measured.toFixed(1)} LUFS, ${db >= 0 ? "+" : ""}${db.toFixed(1)} dB`,
        );
      levelled = levelNote(
        cut.clips.map((c) => c.path),
        gains,
        project.level.target,
      );
      cut.clips = cut.clips.map((c) => {
        const db = gains.get(c.path)?.db;
        return db ? { ...c, effects: [...(c.effects ?? []), { name: "gain", db }] } : c;
      });
    }
    let trimmed = false;
    const onTrim = () => {
      trimmed = true;
    };
    // The sound alone needs nothing drawn: `given` is ignored and nothing is transcribed.
    const said = soundOnly
      ? undefined
      : (given ??
        (cut.captions
          ? await cutCaptions(
              cut,
              log,
              { ...cut.captions, onTrim },
              project.transcription,
              (d, t) => progress?.(t ? (d / t) * (PREPARING / 2) : 0),
            )
          : undefined));
    // `captions.draw: false` leaves them to a page: it gets their cues and the engine draws none.
    const drawn = cut.captions?.draw === false ? undefined : said;
    // A draft reads 4K from proxies; its size is still the source's, not the proxy's.
    const clips = draft ? await proxied(cut.clips) : cut.clips;
    const source = await probe(await seekable(first));
    // Each font found among the pinned ones and the project's library (#396).
    const set = projectFonts(file, cut);
    const fps = cut.fps ?? source.fps;
    // On the frames the render will show them for, before any page is drawn for that many (#837).
    const placed = place(clips, fps);
    const on = onClips(placed, fps);
    const inserts = cut.inserts.map(on.layer);
    // A split is always drawn tall, as `render` makes it (#896).
    const size = cut.split ? "1080x1920" : (cut.size ?? source.size);
    const laid = soundOnly
      ? { inserts: [], sounds: [], warnings: [] }
      : await overlays(
          inserts,
          { size, fps },
          log,
          part(progress, PREPARING / 2, PREPARING),
          undefined,
          parseSrt(on.captions(said)?.trim() ?? ""),
          beneath(file, placed, { size: cut.size ?? source.size, fps, split: cut.split, draft }),
        );
    const ducking = project.ducking && { ...DUCK, ...project.ducking };
    const done = await render(clips[0]?.path ?? first, clips, {
      size: cut.size ?? (draft ? source.size : undefined),
      // The rate everything was placed at, which a draft's proxy could say another way.
      fps,
      split: cut.split,
      captions: on.captions(drawn),
      captionsY: cut.captions?.y ?? CAPTIONS_Y,
      captionStyle: set.style,
      texts: soundOnly ? [] : set.texts.map(on.layer),
      inserts: laid.inserts,
      adjust: soundOnly ? [] : cut.adjust.map(on.layer),
      // A page's own sounds are timed from its insert, which is on its frames already.
      sounds: [...(await beds(cut, log)).map(on.sound), ...laid.sounds].map((s) =>
        ducking ? { ...s, ducking } : s,
      ),
      loudness: project.loudness,
      onFrames: true,
      out,
      named: file,
      kind: soundOnly ? "sound" : draft ? "draft" : "render",
      draft,
      soundOnly,
      progress: part(progress, PREPARING, 1),
      cache: true,
      // The project's language draws its Han captions; auto leaves it to the setting.
      language:
        project.transcription?.language === "auto" ? undefined : project.transcription?.language,
    }).catch((error) => {
      // An effect's or a mask's unknown field may be a newer version's, as the project file's may (#1160).
      throw error instanceof UnknownField ? new Error(`${error.message}. ${NEWER}`) : error;
    });
    const wrong = laid.warnings.length ? `. Warning: ${laid.warnings.join(" ")}` : "";
    const rate = cut.fps
      ? ""
      : `; ${fps} frames a second, ${basename(first)}'s (the project sets no fps)`;
    // The footage and sounds as the project names them: a draft's proxy has one track.
    const tracks = await trackNotes(
      [...cut.clips, ...cut.sounds].flatMap((i) => (i.path ? [i.path] : [])),
    );
    // The sound alone draws nothing: only its loudness is chosen.
    const chosen = await defaultsNote({
      levelled: project.loudness === undefined && done.includes(" LUFS, brought to "),
      size: cut.split ? undefined : (cut.size ?? source.size),
      clips: soundOnly
        ? []
        : cut.clips.map((c, i) => ({ ...c, name: `clip ${project.clips[i]?.id}` })),
      inserts: soundOnly ? [] : cut.inserts,
      captions: drawn,
      style: set.style,
      asked: cut.captions ?? {},
      trimmed: !!drawn && trimmed,
      texts: cut.texts.map((t, i) => ({ ...t, name: `text ${project.texts[i]?.id}` })),
      fields: { style: "captions.style", y: "captions.y" },
    });
    return `${done}${rate}${levelled && `; ${levelled}`}${soundOnly ? "" : set.warning}${wrong}${lookNote ? `\n${lookNote}` : ""}${tracks}${chosen}`;
  });
}
