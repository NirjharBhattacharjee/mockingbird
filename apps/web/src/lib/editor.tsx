import type { Output, Thread, ThreadVideo, Timeline } from "@mockingbird/wire";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import type { Hand, Picked } from "@/components/video/picture";
import { useWorkspace } from "./context";
import { follow } from "./grade-draft";
import { onTimeline } from "./library";
import { stillThere } from "./pick";
import { useChange } from "./use-change";
import type { VideoState } from "./use-video";
import { type Choice, emptied, shownOf, timelineOf } from "./video";

/**
 * What the player, the timeline and the versions share: where the player
 * is, what's selected and the one change being made. Something selected on
 * the timeline is selected in the picture too, and either locks both,
 * wherever each of them is on the page.
 */
export type Editor = {
  thread: Thread;
  state: VideoState;
  video: ThreadVideo;
  player: RefObject<HTMLVideoElement | null>;
  time: number;
  /** The render showing. */
  shown?: Output;
  tl?: Timeline;
  hand: Hand;
  seek: (seconds: number) => void;
  /** Plays, or pauses what's playing. With the Video tab shut, it plays once that opens. Missing with nothing to play. */
  play?: () => void;
  /** The player's tab was closed. */
  closed: () => void;
  played: (seconds: number) => void;
  seeked: (v: HTMLVideoElement) => void;
  /** A render is ready to play; `same` when it's of the video the last one was of. */
  loaded: (same: boolean) => void;
  pickRender: (name: string) => void;
};

const EditorContext = createContext<Editor | undefined>(undefined);

/** The editor of the open thread's video; undefined until the video has loaded. */
export const useEditor = () => useContext(EditorContext);

/** What `Live` holds before the thread's video has loaded: nothing to show or change. */
const NONE: ThreadVideo = { outputs: [], versions: [], timelines: [], fonts: [], canKeep: false };

/**
 * Holds one editor for `thread` around the parts of the page that show it.
 * The wrapper is the same element before and after the video loads, so the
 * panels under it aren't remounted then and keep what's open in them (#678).
 * A new thread starts with nothing selected and the player at its start: the
 * `key` remounts everything under it when the thread changes.
 */
export function EditorProvider(props: { thread: Thread; state: VideoState; children: ReactNode }) {
  return (
    <Live key={props.thread.id} thread={props.thread} state={props.state}>
      {props.children}
    </Live>
  );
}

function Live(props: { thread: Thread; state: VideoState; children: ReactNode }) {
  const { thread, state } = props;
  const video = state.video ?? NONE;
  const w = useWorkspace();
  const player = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  // What the user picked: a render and a video. Each holds until a newer render arrives (#401).
  const [render, setRender] = useState<Choice>();
  const [chosen, setChosen] = useState<Choice>();
  const newest = video.outputs[0]?.name;
  const shown = shownOf(video.outputs, render);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Picked>();
  const working = thread.running || thread.waiting;
  const change = useChange(video, state.reload, thread.id, working);
  // A video from the last visit may have an old order, so nothing is changed until it's fetched again.
  const off = working || change.busy || !!state.stale;
  /** Where the timeline last sent the player, until the player goes somewhere of its own. */
  const sent = useRef<number>(undefined);
  // Without a render there's no player to move, and the timeline's own marker still does.
  const seek = (seconds: number) => {
    sent.current = seconds;
    if (player.current) player.current.currentTime = seconds;
    setTime(seconds);
  };
  /** Play was pressed with no player on the page. */
  const wanted = useRef(false);
  const play = () => {
    const v = player.current;
    if (!v) wanted.current = !wanted.current;
    else if (v.paused) v.play().catch(() => {});
    else v.pause();
  };
  const closed = () => {
    wanted.current = false;
  };
  const played = (seconds: number) => {
    sent.current = undefined;
    setTime(seconds);
  };
  // A render shorter than the timeline stops at its own end when it's sent past it. The
  // marker stays where the timeline put it, so a clip past that end can still be split.
  const seeked = (v: HTMLVideoElement) => {
    // Not every player that stopped at its end says it ended, and a clip's length can grow a
    // little while the seek lands, so it stops just short of the new end: hence 0.1 s (#1055).
    const past = v.ended || v.currentTime >= v.duration - 0.1;
    if (past && sent.current !== undefined && sent.current > v.currentTime) return;
    played(v.currentTime);
  };
  // Where the timeline sent the last render says nothing about another one, picked or not (#931),
  // and nor does a play that render never got to.
  // biome-ignore lint/correctness/useExhaustiveDependencies: it runs when the render changes.
  useEffect(() => {
    sent.current = undefined;
    wanted.current = false;
  }, [shown?.url, shown?.name]);
  // A new render of the same video opens where the last one was, so a change made there is seen
  // there, and so does one clicked on the timeline before it could play. Any other opens at its start.
  // `sent` and not `time`, which a click made just now may not be in yet.
  /** The video the last render was of, also after the player went with its tab and came back. */
  const of = useRef<string>(undefined);
  const loaded = (same: boolean) => {
    // A render that says no video, as an older one, is only ever the same as itself.
    const video = shown?.video ?? shown?.name;
    const again = same || (!!video && video === of.current);
    of.current = video;
    const to = sent.current ?? (again ? time : undefined);
    if (to === undefined) played(player.current?.currentTime ?? 0);
    else seek(to);
    if (wanted.current) player.current?.play().catch(() => {});
    wanted.current = false;
  };
  const tl = timelineOf(video, shown, chosen);
  // The library adds footage to the video showing here.
  const showing = tl?.name;
  useEffect(() => {
    if (showing === undefined) return;
    onTimeline.set(thread.id, showing);
    return () => void onTimeline.delete(thread.id);
  }, [thread.id, showing]);
  // What was selected and is no longer there is let go of, so it isn't back when the bar is (#416).
  useEffect(() => {
    if (picked && tl && !stillThere(tl, picked.kind, picked.id)) setPicked(undefined);
  }, [tl, picked]);
  // Unsaved grades follow their clips, with Colour shut too (#952).
  useEffect(() => {
    if (!state.stale) for (const t of video.timelines) follow(thread.id, t.name, t.clips);
  }, [video, state.stale, thread.id]);
  // A no said while the rows are shut, such as one left from before the person moved away, opens them.
  useEffect(() => {
    if (change.error) setOpen(true);
  }, [change.error]);
  const hand: Hand = {
    open,
    // What a refusal said is about what was open then, not what's open now (#416).
    setOpen: (to) => {
      change.clear();
      setOpen(to);
    },
    picked,
    busy: change.busy,
    off,
    error: change.error,
    pick: (of, to) => {
      change.clear();
      setChosen({ name: of, newest });
      setPicked(to);
      // A selection's controls are under the rows, so the rows open for it.
      if (to) setOpen(true);
    },
    edit: (of, ops) => {
      // One asked for while another is being made waits for it (#424).
      if (state.stale || ops.length === 0) return;
      // The agent may have begun since this was started, as mid-drag: said, not just dropped.
      const no = () => Promise.reject(new Error("Wait for the agent to finish first."));
      change.run(working ? no : () => w.t.edit(thread.id, { video: of, ops }));
    },
  };
  // A render picked is of its own video, so the timeline follows it, not a video picked before.
  const pickRender = (name: string) => {
    setRender({ name, newest });
    setChosen(undefined);
    // Something picked on the other video could share an id with something on this one.
    setPicked(undefined);
  };

  return (
    <EditorContext
      value={
        state.video && {
          thread,
          state,
          video,
          player,
          time,
          shown,
          tl,
          hand,
          seek,
          play: shown && !emptied(shown, tl) ? play : undefined,
          closed,
          played,
          seeked,
          loaded,
          pickRender,
        }
      }
    >
      {props.children}
    </EditorContext>
  );
}
