import { apply, type Item, READY, type State } from "@mockingbird/wire";
import { CircleAlert, LoaderCircle, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Sidebar } from "./components/sidebar";
import { ThreadView } from "./components/thread-view";
import { Button } from "./components/ui/button";
import { type Workspace, WorkspaceContext } from "./lib/context";
import type { Transport } from "./lib/transport";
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
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string>();
  const [drawer, setDrawer] = useState(false);
  const watched = useRef(current);

  const run = useCallback(async <T,>(call: () => Promise<T>) => {
    try {
      return await call();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return undefined;
    }
  }, []);

  useEffect(() => {
    const off = t.subscribe((m) => {
      if (m.type === "state") return setState(m.state);
      const thread = watched.current;
      if (thread) setItems((now) => apply(now, thread, m));
    });
    run(() => t.state()).then((s) => s && setState((now) => now ?? s));
    return off;
  }, [t, run]);

  useEffect(() => {
    watched.current = current;
    const hash = current ? `#${encodeURIComponent(current)}` : "";
    history.replaceState(null, "", `${location.pathname}${location.search}${hash}`);
    setItems([]);
    if (!current) return;
    t.watch(current);
    return () => t.unwatch(current);
  }, [t, current]);

  useEffect(() => {
    if (state) document.documentElement.dataset[READY] = "true";
  }, [state]);

  const w = useMemo<Workspace | undefined>(() => {
    if (!state) return undefined;
    return {
      t,
      state,
      run,
      current,
      open: (thread) => {
        setCurrent(thread);
        setDrawer(false);
      },
      newThread: async (project) => {
        const agent = state.agents.find((a) => a.ready)?.id;
        const made = await run(() => t.newThread(project, agent ? { agent } : {}));
        if (made) {
          setCurrent(made.thread);
          setDrawer(false);
        }
      },
    };
  }, [t, state, run, current]);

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

  return (
    <WorkspaceContext value={w}>
      <div className="flex h-full overflow-hidden">
        {drawer && (
          <button
            type="button"
            aria-label="Close the list"
            className="fixed inset-0 z-30 bg-black/40 md:hidden"
            onClick={() => setDrawer(false)}
          />
        )}
        <aside
          className={cn(
            "fixed inset-y-0 left-0 z-40 w-72 max-w-[85vw] border-r bg-sidebar transition-transform md:static md:visible md:translate-x-0",
            drawer ? "translate-x-0" : "invisible -translate-x-full",
          )}
        >
          <Sidebar onClose={() => setDrawer(false)} />
        </aside>
        <main className="relative flex min-w-0 flex-1 flex-col">
          {error && (
            <div
              role="alert"
              className="absolute top-16 left-1/2 z-20 flex w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 items-start gap-2 rounded-lg border border-destructive/40 bg-card px-3 py-2 text-sm shadow-md"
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
          <ThreadView
            project={gone ? undefined : project}
            thread={gone ? undefined : thread}
            items={items}
            onMenu={() => setDrawer(true)}
          />
        </main>
      </div>
    </WorkspaceContext>
  );
}
