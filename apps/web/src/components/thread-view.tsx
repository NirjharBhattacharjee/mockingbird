import type { Item, Output, Project, Thread } from "@mockingbird/wire";
import {
  Clapperboard,
  Film,
  LoaderCircle,
  Menu,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
} from "lucide-react";
import {
  type ReactNode,
  type Ref,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useWorkspace } from "@/lib/context";
import { storeDraft, storedDraft } from "@/lib/drafts";
import { doing, elapsed, steps } from "@/lib/questions";
import { useVideo } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { boardFor } from "@/lib/video";
import { Composer, type Draft, EMPTY } from "./composer";
import { ItemView } from "./items";
import { Button } from "./ui/button";
import { VideoPanel } from "./video/panel";

const EXAMPLES = [
  "Cut the pauses and add captions",
  "Make a 30 second vertical short from the best moment",
  "Add calm background music under the talking",
];

export function ThreadView(props: {
  project?: Project;
  thread?: Thread;
  items: Item[];
  /** The button that shows the list on a phone, so focus can go back to it. */
  menu?: Ref<HTMLButtonElement>;
  onMenu: () => void;
}) {
  const { project, thread } = props;
  const w = useWorkspace();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  // What was being written before a reload comes back (#422).
  const draftOf = (id: string) => drafts[id] ?? { ...EMPTY, text: storedDraft(id) };
  const change = (id: string, to: (d: Draft) => Draft) =>
    setDrafts((all) => ({ ...all, [id]: to(all[id] ?? { ...EMPTY, text: storedDraft(id) }) }));
  useEffect(() => {
    for (const [id, d] of Object.entries(drafts)) storeDraft(id, d.text);
  }, [drafts]);
  const firstProject = w.state.projects.find((p) => !p.archived);
  const video = useVideo(w.t, thread?.id, thread?.project);
  // On a wide window the panel sits beside the conversation and can be hidden; on a narrow
  // one the two take turns filling the window.
  const [shown, setShown] = useState(true);
  const [view, setView] = useState<"chat" | "video">("chat");
  const panel = !!thread && !video.missing;

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-5">
        <Button
          ref={props.menu}
          variant="ghost"
          size="icon-sm"
          className="md:hidden"
          onClick={props.onMenu}
          aria-label="Show projects"
        >
          <Menu />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className={cn("truncate text-sm font-semibold", !thread && "md:sr-only")}>
            {thread ? thread.title || "New thread" : "mockingbird"}
          </h1>
          {project && <p className="truncate text-xs text-muted-foreground">{project.name}</p>}
        </div>
        {panel && (
          <>
            <fieldset className="flex rounded-md bg-muted p-0.5 lg:hidden">
              <legend className="sr-only">Show</legend>
              {(["chat", "video"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  className={cn(
                    "rounded px-3 py-1 text-xs font-medium max-md:h-11 pointer-coarse:h-11 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view === v && "bg-background text-foreground shadow-sm",
                  )}
                  onClick={() => setView(v)}
                >
                  {v === "chat" ? "Chat" : "Video"}
                </button>
              ))}
            </fieldset>
            <Button
              variant="ghost"
              size="sm"
              className="max-lg:hidden"
              aria-pressed={shown}
              onClick={() => setShown(!shown)}
            >
              {shown ? <PanelRightClose /> : <PanelRightOpen />}
              {shown ? "Hide video" : "Show video"}
            </Button>
          </>
        )}
      </header>
      {!firstProject ? (
        <Empty
          icon={<Clapperboard />}
          title="Welcome to mockingbird"
          text="Start a project for your video, then tell an agent what you'd like done. It edits on this computer, and you see every change."
        >
          <p className="text-sm text-muted-foreground">
            Use <strong className="text-foreground">New project</strong> in the list, or open a
            folder that already holds an edit.
          </p>
          <Button className="md:hidden" onClick={props.onMenu}>
            Show projects
          </Button>
        </Empty>
      ) : !thread ? (
        <Empty
          icon={<MessageSquare />}
          title="Pick a thread"
          text="Each thread is one conversation with an agent about your video. Choose one from the list, or start a new one."
        >
          <Button disabled={w.link !== "up"} onClick={() => w.newThread(firstProject.id)}>
            <Plus /> New thread in {firstProject.name}
          </Button>
        </Empty>
      ) : (
        <div className="flex min-h-0 flex-1">
          <div
            className={cn(
              "flex min-w-0 flex-1 flex-col",
              panel && view === "video" && "max-lg:hidden",
            )}
          >
            <Conversation thread={thread} items={props.items} outputs={video.video?.outputs}>
              {props.items.length === 0 && (
                <Empty
                  icon={<Film />}
                  title="What should we do with your video?"
                  text="Describe the edit in your own words. Attach footage with the paperclip, or drop files on the box below."
                >
                  <div className="grid w-full max-w-md gap-2">
                    {EXAMPLES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        className="rounded-lg border bg-card px-3 py-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() =>
                          change(thread.id, (d) => (d.sending ? d : { ...d, text: e }))
                        }
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </Empty>
              )}
            </Conversation>
            <div className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 md:px-6 md:pb-5">
              <Composer
                key={thread.id}
                thread={thread}
                draft={draftOf(thread.id)}
                update={(to) => change(thread.id, to)}
              />
            </div>
          </div>
          {panel && (
            <VideoPanel
              thread={thread}
              state={video}
              className={cn(
                "flex lg:w-[42%] lg:max-w-2xl lg:border-l max-lg:flex-1",
                view === "chat" && "max-lg:hidden",
                !shown && "lg:hidden",
              )}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Conversation(props: {
  thread: Thread;
  items: Item[];
  /** The thread's renders, newest first: a look board goes on the question about it. */
  outputs?: Output[];
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  /** The person's latest message as of the last look, so a new one can be told from one that was there. */
  const sent = useRef<string>(undefined);
  const last = props.items.length - 1;
  const rows = useMemo(() => steps(props.items), [props.items]);
  const ticking = props.thread.running && !props.thread.waiting;
  // Keep the newest words in view, unless the user has scrolled up to read. What they've just
  // sent comes into view whatever they were reading (#416).
  useLayoutEffect(() => {
    const el = box.current;
    const mine = props.items.findLast((i) => i.kind === "user")?.id;
    if (mine && mine !== sent.current) following.current = true;
    sent.current = mine;
    if (el && following.current) el.scrollTop = el.scrollHeight;
  });

  return (
    <div
      ref={box}
      className="min-h-0 flex-1 overflow-y-auto"
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      }}
    >
      <div
        role="log"
        aria-live="polite"
        aria-label="Conversation"
        className="mx-auto grid w-full max-w-3xl gap-4 px-4 py-6 md:px-6"
      >
        {props.items.map((item, n) => (
          <ItemView
            key={item.id}
            item={item}
            thread={props.thread.id}
            streaming={props.thread.running && n === last && item.kind === "text"}
            step={rows.get(item.id)}
            board={boardFor(item, props.outputs)}
          />
        ))}
        {ticking && (
          // Until the turn ends: a model thinking or a render running can be quiet for minutes.
          // The log around it already reads changes aloud, so no role="status" of its own.
          <p data-progress className="flex items-center gap-2 text-sm text-muted-foreground">
            <LoaderCircle className="size-4 animate-spin" aria-hidden />
            <span>
              {doing(props.items)}… <Elapsed items={props.items} />
            </span>
          </p>
        )}
        {props.children}
      </div>
    </div>
  );
}

/** The turn's time so far. It ticks here, so the conversation doesn't re-render every second (#422). */
function Elapsed(props: { items: Item[] }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const every = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(every);
  }, []);
  return <span className="tabular-nums">{elapsed(props.items, now)}</span>;
}

function Empty(props: { icon: ReactNode; title: string; text: string; children?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-secondary text-primary [&_svg]:size-6">
        {props.icon}
      </div>
      <h2 className="text-lg font-semibold">{props.title}</h2>
      <p className="max-w-md text-sm text-muted-foreground">{props.text}</p>
      {props.children}
    </div>
  );
}
