import type { Output, Rendering, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import { CircleAlert, Columns2, Film } from "lucide-react";
import {
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useWorkspace } from "@/lib/context";
import { useRefocus } from "@/lib/layout";
import { useChange } from "@/lib/use-change";
import { useViewer, viewer } from "@/lib/use-grade";
import { useNow } from "@/lib/use-now";
import type { VideoState } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { emptied, kindSaid } from "@/lib/video";
import { SaveCopy } from "../save-copy";
import { Button } from "../ui/button";
import { BUTTON, Controls, fullScreen, keptSpeed, playerKeys, playOrPause } from "./controls";
import { Graded } from "./graded";
import { type Hand, Picture } from "./picture";
import { Making, once, RenderRow } from "./render-row";

/** The player beside the conversation: the render shown, its progress, and the other renders to pick from. */
export function Player(props: {
  thread: Thread;
  state: VideoState;
  video: ThreadVideo;
  /** The render the player shows, and how the user picks another. */
  shown?: Output;
  onPick: (name: string) => void;
  /** The video a preview would be of; none when its timeline is empty. */
  render?: string;
  player: RefObject<HTMLVideoElement | null>;
  /** A render is ready to play. `same` when it's of the video the last one was of. */
  onLoaded: (same: boolean) => void;
  onTime: (seconds: number) => void;
  onSeeked: (player: HTMLVideoElement) => void;
  /** The video whose timeline shows, which the picture is taken to be of when the render doesn't say. */
  tl?: Timeline;
  time: number;
  hand: Hand;
}) {
  const { thread, state, render, hand, shown } = props;
  const { outputs } = props.video;
  const w = useWorkspace();
  const graded = useViewer();
  const now = useNow();
  const asked = useChange(props.video, state.reload, `${thread.id}/preview`);
  const working = thread.running || thread.waiting;
  // The last render's shape holds the player's size while the next one loads, so a new
  // preview doesn't make everything under the player jump.
  const [shape, setShape] = useState("16 / 9");
  // A look board is of no video: nothing on it can be picked (#420).
  const of = shown?.board
    ? undefined
    : (props.video.timelines.find((t) => t.name === shown?.video) ?? props.tl);
  /** The video the render before this one was of. */
  const last = useRef<string>(undefined);
  // Which button was pressed: until the server says, that's the one on its way.
  const [full, setFull] = useState(false);
  /** A mark in the picture is being dragged. */
  const [held, setHeld] = useState(false);
  /** The picture and its controls, which go full screen together. */
  const frame = useRef<HTMLDivElement>(null);
  /** The graded still and the frame as shot are shown either side of a line. */
  const [wipe, setWipe] = useState(false);
  // Here, not in the picture, so the line is where it was left when it plays, or its first render comes.
  const [line, setLine] = useState(50);
  const lineHeld = useRef(false);
  const wiped = wipe ? { at: line, onAt: setLine, held: lineHeld } : undefined;
  // On a grading page alone. Kept, as the bar isn't drawn again for every frame that plays.
  const grading = !!graded.grade;
  const wiping = wipe && !!graded.graded && !graded.playing;
  // Playing past a cut there's none till it's paused, and the button does that.
  const nothing = !graded.graded && !graded.playing;
  const { player } = props;
  const wiper = useMemo(
    () =>
      grading && (
        <Button
          variant={wiping ? "secondary" : "ghost"}
          size="icon-sm"
          className={cn(BUTTON, "aria-disabled:opacity-50")}
          aria-label="Before and after"
          aria-pressed={wiping}
          // Not `disabled`, which would take the keyboard off it at each cut, till the next still comes.
          aria-disabled={nothing}
          title="Before and after"
          onClick={() => {
            if (nothing) return;
            // It's a still that's wiped, so a video that's playing stops for it.
            player.current?.pause();
            setWipe(!wiping);
          }}
        >
          <Columns2 />
        </Button>
      ),
    [grading, nothing, wiping, player],
  );
  /** The render that couldn't be played. */
  const [broken, setBroken] = useState<string>();
  // Asked for and not yet heard of counts as on its way, so the button can't be pressed twice.
  const making: Rendering | undefined =
    state.rendering ??
    (asked.busy && render ? { video: render, ...(full && { full: true }) } : undefined);
  const failed = asked.error ?? state.failed;
  // The full video can be stopped once the server has it (#567). A preview is over in moments, but
  // for one that waits: another video on the computer has its turn first (#1360).
  const stop =
    (state.rendering?.full || state.rendering?.waiting) &&
    (() => void w.t.stopRender(thread.id).catch(() => undefined));
  const dir = w.state.projects.find((p) => p.id === thread.project)?.dir;
  // A video swapped or taken away mid-play never sends its pause, so it stops counting as playing here.
  // Nor may its last frame's time be taken for the new one's.
  const following = useRef(0);
  const none = emptied(shown, props.tl);
  // Before anything is rendered, the colour tab's still is the only picture there is, and
  // what the box said moves under it.
  const still = !none && !!graded.graded;
  /** What holds the buttons that make a render, or what's being made in their place. */
  const make = useRef<HTMLDivElement>(null);
  // The button pressed goes, and so does Stop: the keyboard goes to what took its place.
  const find = useCallback(
    () => make.current?.querySelector<HTMLElement>("[data-make]:not(:disabled)") ?? make.current,
    [],
  );
  const place = shown && !none ? "row" : still ? "still" : "box";
  // Stopped with a change waiting, its preview is made at once: Stop goes, and the progress stays.
  useRefocus(`${place} ${making ? (stop ? "stoppable" : "making") : ""}`, find, make);
  const playingKey = shown && !none && shown.url + shown.name;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the cleanup runs when the video changes.
  useEffect(
    () => () => {
      cancelAnimationFrame(following.current);
      viewer.set({ playing: false, rate: keptSpeed() });
    },
    [playingKey],
  );

  const start = (whole: boolean) => {
    setFull(whole);
    asked.run(() =>
      w.t
        .render(thread.id, { video: render as string, ...(whole && { full: true }) })
        .catch((e) => {
          state.reload(); // a no may be news to the page: the project's folder is gone
          throw e;
        }),
    );
  };
  // Refused because the folder was gone: over once it's back (#950).
  const { away } = props.video;
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the folder's return clears it.
  useEffect(() => {
    if (!away) asked.clear();
  }, [away]);
  const button = (whole: boolean) =>
    render && (
      <Button
        size="sm"
        data-make
        variant={shown ? "outline" : "secondary"}
        className="max-lg:h-10 pointer-coarse:h-10 @max-xl:px-2 @max-lg:px-1.5"
        disabled={working || !!making}
        title={working ? "Wait for the agent to finish." : undefined}
        // Least of all may a press that was meant for Stop ask for the full video, which says yes
        // to its titles (#964).
        {...once(() => start(whole))}
      >
        {whole ? "Render the full video" : "Render a preview"}
      </Button>
    );
  const buttons = (
    <>
      {button(false)}
      {button(true)}
    </>
  );
  const alert = failed && !making && (
    <p role="alert" className="flex items-start gap-2 text-sm">
      <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
      <span className="min-w-0 wrap-anywhere">{failed}</span>
    </p>
  );

  if (!shown || none) {
    const progress = (making || render) && (
      <span
        ref={make}
        tabIndex={-1}
        className={cn(
          "outline-none",
          making
            ? "grid min-h-8 content-center gap-1.5 text-xs max-lg:min-h-10 pointer-coarse:min-h-10"
            : cn("flex flex-wrap gap-2", still ? "justify-end" : "justify-center"),
        )}
      >
        {making ? (
          <Making
            {...making}
            stop={stop || undefined}
            bar={still ? "w-40 bg-muted" : "w-40 bg-neutral-700"}
          />
        ) : (
          buttons
        )}
      </span>
    );
    return (
      <>
        {still ? (
          <Stage ratio={16 / 9} least>
            <Graded {...graded} wipe={wiped} controls={false} />
          </Stage>
        ) : (
          <div
            className="flex min-h-fit flex-col items-center justify-center gap-3 rounded-lg bg-neutral-900 px-6 py-2 text-center text-neutral-300"
            style={{ flexBasis: tall(16 / 9) }}
          >
            <Film className="size-7 text-neutral-500" aria-hidden />
            <p className="max-w-xs text-sm text-balance">
              {none
                ? "This video has no clips yet, so there's nothing to preview."
                : "Your video will show here once the agent renders it."}
            </p>
            {progress}
          </div>
        )}
        {still && (
          <div className="flex items-center gap-2">
            {wiper}
            <div className="min-w-0 flex-1">{progress}</div>
          </div>
        )}
        {alert}
      </>
    );
  }

  // Follows the playhead every frame while playing; timeupdate alone moves it in jumps. Paused and
  // played again within a frame, it's still followed once.
  const follow = (v: HTMLVideoElement) => {
    cancelAnimationFrame(following.current);
    props.onTime(v.currentTime);
    if (!v.paused) following.current = requestAnimationFrame(() => follow(v));
  };

  const key = shown.url + shown.name;
  const lost = broken === key || !shown.url;
  return (
    <>
      {/* biome-ignore lint/a11y/noStaticElementInteractions: it only hears the keys of the controls in it. */}
      <div
        ref={frame}
        data-frame
        className="flex min-h-40 flex-col bg-background [&:fullscreen]:gap-1 [&:fullscreen]:p-4"
        onKeyDown={(e) => playerKeys(e, props.player.current, of?.fps)}
      >
        <Stage ratio={ratio(shape) ?? 16 / 9}>
          {/* biome-ignore lint/a11y/useMediaCaption: the agent's renders carry their captions burned in. */}
          <video
            key={key}
            ref={props.player}
            src={shown.url || undefined}
            // A click puts the keyboard on it, for its keys; Tab goes to the controls.
            tabIndex={-1}
            preload="metadata"
            aria-label={kindSaid(shown) === "Final" ? "Final video" : kindSaid(shown)}
            className="block size-full object-contain outline-none"
            onClick={(e) => !held && playOrPause(e.currentTarget)}
            onDoubleClick={() => fullScreen(frame.current)}
            onError={(e) => {
              setBroken(key);
              // One that breaks part way still counts as playing, until it's paused.
              e.currentTarget.pause();
            }}
            onLoadedMetadata={(e) => {
              setBroken(undefined);
              const { videoWidth: vw, videoHeight: vh } = e.currentTarget;
              if (vw && vh) setShape(`${vw} / ${vh}`);
              props.onLoaded(!!shown.video && shown.video === last.current);
              last.current = shown.video;
            }}
            onPlay={(e) => {
              viewer.set({ playing: true });
              follow(e.currentTarget);
            }}
            onPause={() => viewer.set({ playing: false })}
            onRateChange={(e) => viewer.set({ rate: e.currentTarget.playbackRate })}
            onEnded={() => viewer.set({ playing: false })}
            onEmptied={() => viewer.set({ playing: false })}
            onSeeked={(e) => props.onSeeked(e.currentTarget)}
          />
          {/* The player's time picks the live view's clip, so only over a render of this timeline
            as it is now: not an older one (`stale`), another video's or a look board. */}
          <Graded
            {...graded}
            wipe={wiped}
            controls={false}
            tl={of === props.tl && !shown.stale ? of : undefined}
            time={props.time}
            framed={shown.board ? undefined : props.tl}
            shape={ratio(shape)}
          />
          {/* Over a render older than the timeline, the marks would be of things it doesn't show
            (#569), so they wait for the draft on its way. With none coming, or one that waits its
            turn (#1360), they show again. One being dragged stays until it's let go: a save may
            land mid-drag (#1104). Nor are there any behind the words that a file can't be played. */}
          {of &&
            !lost &&
            !graded.graded &&
            (held || !(shown.stale && making?.video === of.name && !making.waiting)) && (
              <Picture
                player={props.player}
                render={key}
                tl={of}
                time={props.time}
                picked={hand.open && of === props.tl ? hand.picked : undefined}
                disabled={hand.off}
                onPick={(to) => hand.pick(of.name, to)}
                onOps={(ops) => hand.edit(of.name, ops)}
                onHold={setHeld}
              />
            )}
          {lost && (
            <p
              role="alert"
              className="absolute inset-0 grid place-content-center bg-neutral-900 px-6 text-center text-sm text-balance text-neutral-300"
            >
              This video can't be played. Its file may have been moved or deleted.
            </p>
          )}
        </Stage>
        <Controls player={props.player} render={key} frame={frame} extra={wiper} />
      </div>
      <RenderRow
        outputs={outputs}
        shown={shown}
        now={now}
        onPick={props.onPick}
        making={making}
        stop={stop || undefined}
        right={make}
        save={
          shown.final &&
          dir && <SaveCopy url={shown.url} dir={dir} title={shown.video ?? "the video"} tight />
        }
        buttons={buttons}
      />
      {alert}
    </>
  );
}

/** How tall a picture as wide as the panel is, less the panel's padding. */
export const tall = (ratio: number) => `calc((100cqw - 2rem) / ${ratio})`;

/**
 * The picture's place: the picture's own shape, as wide as the panel, and smaller where the panel
 * is too short for it with everything under it. Under 1024 px, where the timeline is under the
 * player and the panel scrolls, it leaves the timeline in sight instead.
 */
function Stage(props: { ratio: number; least?: boolean; children: ReactNode }) {
  return (
    <div
      className={cn(
        "grid min-h-0 grow-0 place-items-center [container-type:size] max-lg:max-h-[min(50vh,28rem)] in-[:fullscreen]:max-h-none! in-[:fullscreen]:grow",
        props.least && "min-h-24",
      )}
      style={{ flexBasis: tall(props.ratio) }}
    >
      <div
        data-player
        className="relative overflow-hidden rounded-lg bg-neutral-950 has-[video:focus-visible]:ring-2 has-[video:focus-visible]:ring-ring"
        style={{
          aspectRatio: props.ratio,
          width: `min(100cqw, 100cqh * ${props.ratio})`,
        }}
      >
        {props.children}
      </div>
    </div>
  );
}

/** "1080 / 1920" as a number. */
const ratio = (shape: string) => {
  const [w, h] = shape.split("/").map(Number);
  return w && h ? w / h : undefined;
};
