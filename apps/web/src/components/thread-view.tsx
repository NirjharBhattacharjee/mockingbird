import type { Item, Project, Thread } from "@mockingbird/wire";
import { Clapperboard, Menu, MessageSquare, Plus } from "lucide-react";
import { type CSSProperties, type Ref, useEffect, useMemo, useRef, useState } from "react";
import { useOtherTurns } from "@/lib/agent-grades";
import { useWorkspace } from "@/lib/context";
import { type Draft, EMPTY, storeDraft, storedDraft, withExample } from "@/lib/drafts";
import { EditorProvider } from "@/lib/editor";
import {
  CONVERSATION,
  HEADER,
  type Layout,
  REVIEW,
  reviewBounds,
  reviewWidth,
  type SetLayout,
} from "@/lib/layout";
import { narrowAsks } from "@/lib/use-chats";
import { useVideo } from "@/lib/use-video";
import { cn } from "@/lib/utils";
import { Bird } from "./brand";
import { Composer } from "./composer";
import { Conversation, Empty } from "./conversation";
import { Dock } from "./dock/dock";
import { ShellIcons } from "./shell/icons";
import { SidePanel } from "./shell/side-panel";
import { Splitter } from "./shell/splitter";
import { NeedsYou } from "./side-chat";
import { Button } from "./ui/button";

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
  layout: Layout;
  setLayout: SetLayout;
  /** Below 1024 px, whether the conversation or the side panel fills the page. */
  view: "chat" | "tabs";
  setView: (v: "chat" | "tabs") => void;
  /** At 1024 px and wider: the panels resize and the dock opens. */
  wide: boolean;
}) {
  const { project, thread, setLayout, view, setView, wide } = props;
  // Colour is a side panel tab only where there's no dock for it. Picked in a narrow window, it's
  // Video here, and Colour again when the window is narrow.
  const layout = useMemo(
    () =>
      wide && props.layout.picked === "colour"
        ? { ...props.layout, picked: "video" as const }
        : props.layout,
    [wide, props.layout],
  );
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
  useOtherTurns(w.state.projects, thread?.id);
  // On a wide window the side panel sits beside the conversation and can be hidden, or fill the
  // window; on a narrow one the two take turns filling it.
  const shown = layout.panel;
  const panel = !!thread && !video.missing;
  const big = panel && shown && layout.big;
  const asks = narrowAsks(layout, project, view === "tabs");
  const area = useRef<HTMLDivElement>(null);
  const areaWidth = () => area.current?.clientWidth ?? innerWidth;

  return (
    // At 1024 px and wider a grid: the conversation under its header, the side panel beside both
    // at full height, and the dock under all of it.
    <div
      ref={area}
      className="flex h-full min-h-0 min-w-0 flex-col lg:grid lg:[container-type:size]"
      style={
        {
          gridTemplateColumns:
            panel && shown && !big ? "minmax(0, 1fr) var(--review)" : "minmax(0, 1fr)",
          gridTemplateRows: "auto minmax(0, 1fr) auto",
          "--review": reviewWidth(layout.review),
          "--conversation-h": `${CONVERSATION.height + HEADER}px`,
        } as CSSProperties
      }
    >
      <header
        className={cn(
          "flex h-14 shrink-0 items-center gap-2 border-b px-3 md:px-5 lg:col-start-1 lg:row-start-1",
          big && "lg:hidden",
        )}
      >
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
              {(["chat", "tabs"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  aria-label={v === "tabs" && asks ? "Tabs, a side chat needs you" : undefined}
                  className={cn(
                    "rounded px-3 py-1 text-xs font-medium max-md:h-11 pointer-coarse:h-11 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    view === v && "bg-background text-foreground shadow-sm",
                  )}
                  onClick={() => setView(v)}
                >
                  {v === "chat" ? "Conversation" : "Tabs"}
                  {v === "tabs" && asks && <NeedsYou />}
                </button>
              ))}
            </fieldset>
            {/* With the side panel shown, its own row has them. */}
            {!shown && <ShellIcons layout={layout} set={setLayout} project={project} />}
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
        <>
          <div
            className={cn(
              "flex min-h-0 min-w-0 flex-1 flex-col lg:col-start-1 lg:row-start-2",
              panel && view === "tabs" && "max-lg:hidden",
              big && "lg:hidden",
            )}
          >
            <Conversation
              // New for each thread: where one was scrolled to says nothing about the next.
              key={thread.id}
              thread={thread}
              items={props.items}
              outputs={video.video?.outputs}
            >
              {props.items.length === 0 && (
                <Empty
                  icon={<Bird className="h-8" />}
                  title="What should we do with your video?"
                  text="Describe the edit in your own words. Attach footage with the paperclip, or drop files on the box below."
                >
                  <div className="grid w-full max-w-md gap-2">
                    {EXAMPLES.map((e) => (
                      <button
                        key={e}
                        type="button"
                        className="tile px-3 py-2 text-left text-sm"
                        onClick={() => change(thread.id, (d) => withExample(d, e))}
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
          {panel && wide && shown && !big && (
            <Splitter
              label="Resize the side panel"
              axis="x"
              grow={-1}
              controls="review-panel"
              className="z-10 col-start-2 row-span-2 row-start-1 -ml-1 w-2 justify-self-start"
              size={() => document.getElementById("review-panel")?.offsetWidth ?? 0}
              bounds={() => reviewBounds(areaWidth())}
              live={(px) => area.current?.style.setProperty("--review", `${px}px`)}
              commit={(px) => setLayout({ review: px / areaWidth() })}
              reset={() => setLayout({ review: REVIEW.initial })}
            />
          )}
          {panel && project && (
            <EditorProvider thread={thread} state={video}>
              <SidePanel
                layout={layout}
                set={setLayout}
                project={project}
                state={video}
                wide={wide}
                showing={wide ? shown : view === "tabs"}
                className={cn(
                  "flex lg:row-span-2 lg:row-start-1 max-lg:flex-1",
                  big ? "lg:col-start-1" : "lg:col-start-2 lg:border-l",
                  view === "chat" && "max-lg:hidden",
                  !shown && "lg:hidden",
                )}
              />
              {wide && (
                <Dock
                  layout={layout}
                  set={setLayout}
                  state={video}
                  className="col-span-full row-start-3 data-[open=true]:border-t"
                />
              )}
            </EditorProvider>
          )}
        </>
      )}
    </div>
  );
}
