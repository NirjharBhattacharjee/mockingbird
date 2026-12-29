import { READY, type State } from "@mockingbird/wire";
import { CircleAlert, Info, LoaderCircle, Unplug, X } from "lucide-react";
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ProjectLibrary } from "./components/library";
import { Needs } from "./components/needs";
import { Splitter } from "./components/shell/splitter";
import { Sidebar } from "./components/sidebar";
import { ThreadView } from "./components/thread-view";
import { Button } from "./components/ui/button";
import { type Workspace, WorkspaceContext } from "./lib/context";
import { lastUsed } from "./lib/last";
import { focusTab, SIDE, useFolding, useLayout, useLayoutKeys, useWide } from "./lib/layout";
import { pageTitle } from "./lib/questions";
import { openChat, openTab } from "./lib/surfaces";
import { DOWN, EXPIRED, type Link, type Transport } from "./lib/transport";
import { useItems } from "./lib/use-items";
import { cn } from "./lib/utils";

/** The open thread lives in the address's #, so a reload opens it again. */
function fromHash(): string | undefined {
  try {
    return decodeURIComponent(location.hash.slice(1)) || undefined;
  } catch {
    return undefined; // a # that isn't a thread, such as a cut-off link
  }
}

export function App({ transport: t }: { transport: Transport }) {
  const [state, setState] = useState<State>();
  const [current, setCurrent] = useState(fromHash);
  const items = useItems(t, current);
  const [error, setError] = useState<string>();
  const [note, setNote] = useState<string>();
  const [link, setLink] = useState<Link>("up");
  const [drawer, setDrawer] = useState(false);
  /** The project whose library is showing, over the thread, which stays as it is underneath. */
  const [library, setLibrary] = useState<string>();
  // A library whose project was archived closes for good, not until the project comes back.
  useEffect(() => {
    const open = state?.projects.some((p) => p.id === library && !p.archived);
    if (library && state && !open) setLibrary(undefined);
  }, [library, state]);
  const watched = useRef(current);
  // Goes up each time a thread is picked, so a slow "new thread" can tell it was overtaken.
  const picks = useRef(0);
  /** The projects a new thread is being made in: a second ask for one waits for the first (#411). */
  const making = useRef(new Set<string>());
  const side = useRef<HTMLElement>(null);
  const menu = useRef<HTMLButtonElement>(null);
  const [layout, setLayout] = useLayout();
  const wide = useWide();
  /** Below 1024 px the conversation and the side panel take turns filling the page. */
  const [view, setView] = useState<"chat" | "tabs">("chat");
  const rail = wide && layout.rail;

  useLayoutKeys(wide, setLayout);
  useFolding(side, rail);

  const run = useCallback(async <T,>(call: () => Promise<T>) => {
    try {
      return await call();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }, []);

  const load = useCallback(
    () => run(() => t.state()).then((s) => s && setState((now) => now ?? s)),
    [t, run],
  );

  useEffect(() => {
    const off = t.subscribe((m) => {
      if (m.type === "state") setState(m.state);
    });
    // What failed while mockingbird couldn't be reached isn't left over once it can be.
    const unlink = t.link((l) => {
      setLink(l);
      if (l === "up") setError(undefined);
    });
    load();
    return () => {
      off();
      unlink();
    };
  }, [t, load]);

  useEffect(() => {
    watched.current = current;
    // What went wrong before is about what was open then, not what's open now (#412).
    setError(undefined);
    // A thread the person opened is a step back and forward can take. A change made by one of them
    // already shows in the address, so it adds none (#416). The address never holds the token.
    // Closing one (deleted or settled) takes its step out of the history: Back would show a thread that's gone.
    if (fromHash() !== current) {
      const hash = current ? `#${encodeURIComponent(current)}` : "";
      history[current ? "pushState" : "replaceState"](
        null,
        "",
        `${location.pathname}${location.search}${hash}`,
      );
    }
  }, [current]);

  // Back and forward, and another conversation's address pasted over this one, open that conversation.
  useEffect(() => {
    const moved = () => {
      picks.current++;
      setCurrent(fromHash());
      setDrawer(false);
    };
    addEventListener("hashchange", moved);
    return () => removeEventListener("hashchange", moved);
  }, []);

  // A new window opens the conversation used last, unless its address names one (#410).
  const first = useRef(true);
  useEffect(() => {
    if (!state || !first.current) return;
    first.current = false;
    setError(undefined); // what stopped it opening before (#1276)
    const last = current ? undefined : lastUsed(state.projects);
    if (!last) return;
    // In place, so Back doesn't lead to an empty page first.
    history.replaceState(
      null,
      "",
      `${location.pathname}${location.search}#${encodeURIComponent(last)}`,
    );
    setCurrent(last);
  }, [state, current]);

  useEffect(() => {
    if (!state) return;
    document.documentElement.dataset[READY] = "true";
    // So a person in another window can tell a conversation waits on them.
    document.title = pageTitle(state.projects);
  }, [state]);

  // On a phone the list is a drawer over the page: focus goes into it, Escape
  // closes it, and focus goes back to the button that opens it.
  useEffect(() => {
    if (!drawer) return;
    const button = menu.current;
    side.current?.querySelector("button")?.focus();
    // A menu or a dialog in the drawer takes its own Escape first, and marks it as handled.
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setDrawer(false);
    };
    // At desktop width the list is always there, with nothing left to close.
    const wide = matchMedia("(min-width: 48rem)");
    const widened = () => {
      if (wide.matches) setDrawer(false);
    };
    document.addEventListener("keydown", key);
    wide.addEventListener("change", widened);
    return () => {
      document.removeEventListener("keydown", key);
      wide.removeEventListener("change", widened);
      button?.focus();
    };
  }, [drawer]);

  const w = useMemo<Workspace | undefined>(() => {
    if (!state) return undefined;
    const w: Workspace = {
      t,
      state,
      run,
      current,
      link,
      say: setNote,
      open: (thread) => {
        setNote(undefined);
        picks.current++;
        setCurrent(thread);
        setDrawer(false);
      },
      close: (thread) => {
        setNote(undefined);
        if (watched.current !== thread) return;
        setCurrent(undefined);
        setDrawer(false);
      },
      library: (project) => {
        setDrawer(false);
        const open = state.projects.find((p) => p.id === project);
        // The open project's is a tab beside its thread. A settled thread has no side panel, nor
        // does an engine with no video side, so there it's the dialog as for any other project.
        const here = open?.threads.some((x) => x.id === current);
        if (!here || !document.getElementById("review-panel")) return setLibrary(project);
        setLayout(openTab("library"));
        setView("tabs");
        focusTab("library");
      },
      sideChat: async (project, chat) => {
        const last = lastUsed(state.projects.filter((p) => p.id === project));
        // With every thread there settled, there's none it can be beside until a new one starts.
        // Until then the project on screen keeps its own tab.
        if (last) w.open(last);
        else if (!(await w.newThread(project))) return;
        setLayout((l) => openChat(l, project, chat));
        setView("tabs");
        // The row pressed goes with the project it was in, and the keyboard with it.
        focusTab("chat");
      },
      newThread: async (project) => {
        // A double click makes one conversation, not two.
        if (making.current.has(project)) return false;
        making.current.add(project);
        const before = picks.current;
        // The server picks the agent, model and effort the last conversation used.
        const made = await run(() => t.newThread(project, {})).finally(() =>
          making.current.delete(project),
        );
        // If the user picked another thread while this one was being made, they stay there.
        if (!made || picks.current !== before) return false;
        picks.current++;
        setCurrent(made.thread);
        setDrawer(false);
        return true;
      },
    };
    return w;
  }, [t, state, run, current, link, setLayout]);

  if (!w && error) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-sm">
        <p role="alert">{error}</p>
        <Button
          onClick={() => {
            setError(undefined);
            load();
          }}
        >
          Try again
        </Button>
      </div>
    );
  }
  if (!w) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <LoaderCircle className="size-4 animate-spin" aria-hidden /> Opening your projects
      </div>
    );
  }

  const project = w.state.projects.find((p) => p.threads.some((x) => x.id === current));
  const thread = project?.threads.find((x) => x.id === current);
  // A settled thread, or one whose project was archived, is no longer open.
  const gone = thread?.archived || project?.archived;
  const libraryOf = w.state.projects.find((p) => p.id === library && !p.archived);

  return (
    <WorkspaceContext value={w}>
      <div className="flex h-full overflow-hidden">
        {drawer && (
          <button
            type="button"
            aria-label="Close the list"
            className="fixed inset-0 z-30 bg-scrim md:hidden"
            onClick={() => setDrawer(false)}
          />
        )}
        <aside
          ref={side}
          id="sidebar"
          style={{ "--side": `${rail ? SIDE.rail : layout.side}px` } as CSSProperties}
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] border-r bg-sidebar transition-transform md:static md:visible md:translate-x-0",
            // The drawer starts under a notice, which would cover its close button.
            "max-md:top-[anchor(--notice_bottom,0px)]",
            "lg:relative lg:w-(--side) lg:shrink-0 lg:max-w-none",
            drawer ? "translate-x-0" : "invisible -translate-x-full",
          )}
        >
          <Sidebar
            onClose={() => setDrawer(false)}
            rail={rail}
            onRail={wide ? () => setLayout((l) => ({ rail: !l.rail })) : undefined}
          />
          {wide && !rail && (
            <Splitter
              label="Resize the list"
              axis="x"
              grow={1}
              controls="sidebar"
              className="absolute inset-y-0 -right-1 w-2"
              size={() => layout.side}
              bounds={() => [SIDE.min, SIDE.max]}
              live={(px) => side.current?.style.setProperty("--side", `${px}px`)}
              commit={(px) => setLayout({ side: px })}
              reset={() => setLayout({ side: SIDE.initial })}
            />
          )}
        </aside>
        <main className="flex min-w-0 flex-1 flex-col">
          {link !== "up" && (
            <p
              role="status"
              className="flex shrink-0 items-start gap-2 border-b bg-destructive/10 px-4 py-2 text-sm"
            >
              <Unplug className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
              {link === "down" ? DOWN : EXPIRED}
            </p>
          )}
          {/* Under the open drawer the page can't be tabbed into. The error above it still can be read. */}
          <div inert={drawer} className="contents">
            <Needs />
          </div>
          {/* A message is placed from under the bars, so one never puts it over the header. */}
          <div className="relative flex min-h-0 flex-1 flex-col">
            {error && link === "up" && (
              <div
                role="alert"
                // Above the drawer and a dialog: what went wrong in one of them has to be readable.
                className="absolute top-16 left-1/2 z-60 flex shrink-0 max-lg:relative max-lg:top-0 max-lg:my-2 [anchor-name:--notice] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-start gap-2 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-sm shadow-md"
              >
                <CircleAlert className="mt-0.5 size-4 shrink-0 text-destructive" aria-hidden />
                <p className="min-w-0 flex-1">{error}</p>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-my-1"
                  onClick={() => setError(undefined)}
                  aria-label="Dismiss"
                >
                  <X />
                </Button>
              </div>
            )}
            {/* The note and an error take the same place: the error is what has to be read. */}
            {note && !(error && link === "up") && (
              <div
                role="status"
                className="absolute top-16 left-1/2 z-60 flex shrink-0 max-lg:relative max-lg:top-0 max-lg:my-2 [anchor-name:--notice] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-start gap-2 rounded-lg border bg-card px-3 py-2 text-sm shadow-md"
              >
                <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <p className="min-w-0 flex-1">{note}</p>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  className="-my-1"
                  onClick={() => setNote(undefined)}
                  aria-label="Dismiss"
                >
                  <X />
                </Button>
              </div>
            )}
            <div inert={drawer} className="contents">
              <ThreadView
                project={gone ? undefined : project}
                thread={gone ? undefined : thread}
                items={items}
                menu={menu}
                onMenu={() => setDrawer(true)}
                layout={layout}
                setLayout={setLayout}
                view={view}
                setView={setView}
                wide={wide}
              />
            </div>
          </div>
        </main>
        {libraryOf && (
          <ProjectLibrary
            key={libraryOf.id}
            project={libraryOf}
            onClose={() => setLibrary(undefined)}
          />
        )}
      </div>
    </WorkspaceContext>
  );
}
