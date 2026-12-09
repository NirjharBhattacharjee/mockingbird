import type { AgentStatus, AgentsReport } from "@mockingbird/wire";
import { CircleAlert, CircleCheck, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { limitSentence } from "@/lib/usage";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import { Usage } from "./usage";

/**
 * The agents view (#394), shown over the page so the thread underneath keeps
 * its conversation and its video: which of the user's agents are installed, what
 * each said about the user's plan, and what they used. Every agent is shown
 * the same way.
 */
export function AgentsView({ onClose }: { onClose: () => void }) {
  const w = useWorkspace();
  const [report, setReport] = useState<AgentsReport>();
  const [failed, setFailed] = useState<string>();
  // What the view was opened from, which gets the focus back when it closes.
  const opener = useRef(document.activeElement);
  const asked = useRef(0);

  const load = useCallback(async () => {
    // Only the newest answer is shown: an older one can come back after it.
    const mine = ++asked.current;
    try {
      const r = await w.t.agents();
      if (mine !== asked.current) return;
      setReport(r);
      setFailed(undefined);
    } catch (e) {
      if (mine === asked.current) setFailed(e instanceof Error ? e.message : String(e));
    }
  }, [w.t]);

  useEffect(() => {
    load();
    // A turn that ends has used more, and the server says a thread changed when one does.
    const off = w.t.subscribe((m) => {
      if (m.type === "state") load();
    });
    return () => void off();
  }, [w.t, load]);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-agents
        className="flex h-dvh max-w-none flex-col gap-0 rounded-none border-0 p-0 max-sm:w-full sm:h-[85vh] sm:max-w-2xl sm:rounded-lg sm:border"
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          const from = opener.current as HTMLElement | null;
          from?.focus();
          // On a phone the list it was opened from is hidden again by now and can't take the
          // focus, so the button that shows the list does.
          if (document.activeElement !== from)
            document.querySelector<HTMLElement>('button[aria-label="Show projects"]')?.focus();
        }}
      >
        <header className="shrink-0 border-b py-3 pr-12 pl-4 sm:pl-6">
          <DialogTitle className="text-base">Agents</DialogTitle>
          <DialogDescription className="text-xs">
            Which of your agents are installed, and what they used on your videos.
          </DialogDescription>
        </header>
        {/* Nothing in here is pressed, so the part that scrolls takes the keyboard itself. */}
        <section
          aria-label="Your agents and what they used"
          // biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, and has nothing inside to tab to.
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto px-4 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:px-6"
        >
          {failed && (
            <p role="alert" className="mb-4 text-sm">
              {failed}{" "}
              <Button variant="outline" size="sm" onClick={load}>
                Try again
              </Button>
            </p>
          )}
          {!report && !failed && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Looking at your agents
            </p>
          )}
          {report && (
            <>
              <h3 className="text-sm font-semibold">Your agents</h3>
              <ul className="mt-2 grid gap-2">
                {report.agents.map((a) => (
                  <Agent key={a.id} agent={a} />
                ))}
              </ul>
              <h3 className="mt-8 text-sm font-semibold">What they used</h3>
              <p className="mt-1 text-sm text-muted-foreground">
                Agents count their work in tokens. A token is a small piece of text, about three
                quarters of a word. An agent reads tokens, writes them, and reads earlier ones again
                as a conversation goes on, which usually costs much less.
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                These are your own agents' numbers, as they reported them on this computer.
                mockingbird only shows them. It limits nothing by them and sends them nowhere.
              </p>
              <Usage usage={report.usage} />
            </>
          )}
        </section>
      </DialogContent>
    </Dialog>
  );
}

function Agent({ agent: a }: { agent: AgentStatus }) {
  return (
    <li className="rounded-lg border bg-card px-3 py-2.5 text-sm" data-agent={a.id}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{a.name}</span>
        {a.ready ? (
          <span className="flex items-center gap-1">
            <CircleCheck className="size-4 text-success" aria-hidden /> Installed
          </span>
        ) : (
          <span className="flex items-center gap-1">
            <CircleAlert className="size-4 text-destructive" aria-hidden /> Not installed
          </span>
        )}
        {a.version && (
          <span className="ml-auto text-xs text-muted-foreground">Version {a.version}</span>
        )}
      </div>
      {a.why && <p className="mt-1">{a.why}</p>}
      {a.limit && <p className="mt-1">{limitSentence(a.limit, a.name)}</p>}
      <p className="mt-1 text-xs text-muted-foreground">{a.pointer}</p>
    </li>
  );
}
