import { kindOf, type Thread } from "@mockingbird/wire";
import { ArrowUp, FolderPlus, LoaderCircle, Paperclip, Square, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import type { Draft } from "@/lib/drafts";
import { dropped, unlessFolder } from "@/lib/library";
import { markSent } from "@/lib/sent";
import { cn, composing, fileName, within } from "@/lib/utils";
import { AgentLogo } from "./agent-logo";
import { Button } from "./ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const DEFAULT = "default";
const EFFORT: Record<NonNullable<Thread["effort"]>, string> = {
  low: "Low effort",
  medium: "Medium effort",
  high: "High effort",
  xhigh: "Extra high effort",
  max: "Most effort",
};

export function Composer(props: {
  thread: Thread;
  draft: Draft;
  update: (to: (d: Draft) => Draft) => void;
  /** The box's id, so two boxes on the page (the side chat's) don't share one. */
  id?: string;
  placeholder?: string;
}) {
  const { thread, draft, update, id = "message" } = props;
  const { files, uploading, sending } = draft;
  const w = useWorkspace();
  const [dragging, setDragging] = useState(false);
  /** A send tried while the agent works, so the box says why nothing went (#422). */
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (!thread.running) setHeld(false);
  }, [thread.running]);
  /** Set the moment a send starts, before the box can say so: a second click can come first (#411). */
  const going = useRef(false);
  /** Each file on its way into the library, so removing it waits for that. */
  const keeping = useRef(new Map<string, Promise<unknown>>());
  const area = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 240)}px`;
  });

  const add = (paths: string[]) =>
    update((d) => ({ ...d, files: [...d.files, ...paths.filter((p) => !d.files.includes(p))] }));

  // The desktop app knows where a file is; a browser has to hand the server its bytes.
  const take = async (list: FileList | File[], folders: string[] = []) => {
    if (sending) return;
    const d = desktop();
    for (const file of Array.from(list)) {
      const local = d?.pathOf(file);
      if (local) {
        add([local]);
        continue;
      }
      update((now) => ({ ...now, uploading: now.uploading + 1 }));
      const path = await w.run(() => unlessFolder(file, folders, () => w.t.upload(file)));
      update((now) => ({ ...now, uploading: now.uploading - 1 }));
      if (path) add([path]);
    }
  };

  const attach = async () => {
    const d = desktop();
    if (d) add(await d.pickFiles());
    else picker.current?.click();
  };

  const send = async () => {
    const text = draft.text.trim();
    if (text && thread.running) setHeld(true);
    // While mockingbird can't be reached the message stays in the box, to send once it can (#414).
    if (!text || thread.running || uploading || sending || going.current || w.link !== "up") return;
    const attached = files;
    going.current = true;
    update((d) => ({ ...d, text: "", files: [], sending: true }));
    const sendIt = w.run(async () => {
      await w.t.send(thread.id, { text, ...(attached.length ? { files: attached } : {}) });
      return true;
    });
    markSent(thread.id, sendIt.then(Boolean));
    const sent = await sendIt;
    going.current = false;
    // The box is locked while a message is on its way, so putting a failed one
    // back writes over nothing. Only the desktop's file dialog can still add a file.
    update((d) => {
      if (sent) return { ...d, sending: false };
      const later = d.files.filter((f) => !attached.includes(f));
      return { ...d, text, files: [...attached, ...later], sending: false };
    });
  };

  // A video, picture or sound attached here goes with this message only (#409). Added to the
  // library, it's kept with the project, and the message points at the library's copy.
  const project = w.state.projects.find((p) => p.id === thread.project);
  const loose = (f: string) => {
    const kind = kindOf(fileName(f));
    return !!project && !!kind && kind !== "fonts" && !within(project.dir, f);
  };
  // Until the message points at the library's copy it counts as a file on its way in, so Send
  // waits: the copy it was sent as is removed once it's in.
  const keep = async (f: string) => {
    if (!project) return;
    update((d) => ({ ...d, uploading: d.uploading + 1 }));
    const adding = w.run(async () => {
      const [r] = await w.t.addFiles(project.id, [f], true);
      if (!r || "error" in r) throw new Error(r?.error ?? `${fileName(f)} couldn't be added.`);
      return r;
    });
    keeping.current.set(f, adding);
    const got = await adding;
    keeping.current.delete(f);
    const sep = project.dir.includes("\\") ? "\\" : "/";
    const folder = got && (got.kind === "footage" ? ["footage"] : ["assets", got.kind]);
    const kept = got && folder ? [project.dir, ...folder, got.name].join(sep) : f;
    update((d) => ({
      ...d,
      uploading: d.uploading - 1,
      files: d.files.map((x) => (x === f ? kept : x)),
    }));
  };

  const agent = w.state.agents.find((a) => a.id === thread.agent);
  const change = (c: Parameters<typeof w.t.changeThread>[1]) =>
    w.run(() => w.t.changeThread(thread.id, c));

  return (
    <form
      className={cn(
        "rounded-2xl border bg-card shadow-sm focus-within:ring-2 focus-within:ring-ring/40",
        dragging && "ring-2 ring-primary",
      )}
      onSubmit={(e) => {
        e.preventDefault();
        send();
      }}
      // Only files are taken: dragged text is left to the box, which puts it in itself.
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        setDragging(false);
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        take(e.dataTransfer.files, dropped(e.dataTransfer).folders);
      }}
    >
      {(files.length > 0 || uploading > 0) && (
        <ul className="flex flex-wrap gap-1.5 px-3 pt-3" aria-label="Attached files">
          {files.map((f) => (
            <li
              key={f}
              className="flex max-w-full items-center gap-1 rounded-md bg-secondary py-1 pr-1 pl-2 text-xs"
            >
              <Paperclip className="size-3 shrink-0" aria-hidden />
              <span className="truncate">{fileName(f)}</span>
              {loose(f) && (
                <button
                  type="button"
                  className="rounded p-0.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Add ${fileName(f)} to the library`}
                  title="Add to the library"
                  disabled={sending || w.link !== "up"}
                  onClick={() => keep(f)}
                >
                  <FolderPlus className="size-3" />
                </button>
              )}
              <button
                type="button"
                className="rounded p-0.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Remove ${fileName(f)}`}
                disabled={sending}
                onClick={() => {
                  update((d) => ({ ...d, files: d.files.filter((x) => x !== f) }));
                  // The copy a browser sent goes too, unless something else names it (#570),
                  // once a library import reading it is done.
                  const kept = keeping.current.get(f) ?? Promise.resolve();
                  kept.then(() => w.t.discard(f)).catch(() => {});
                }}
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
          {uploading > 0 && (
            <li className="flex items-center gap-1 px-2 py-1 text-xs text-muted-foreground">
              <LoaderCircle className="size-3 animate-spin" aria-hidden /> Adding files
            </li>
          )}
        </ul>
      )}
      {files.some(loose) && (
        <p className="px-4 pt-1.5 text-xs text-muted-foreground">
          Attached files go with this message only. Press the folder on one to keep it in the
          project's library.
        </p>
      )}
      {/* Always there, so a screen reader hears it change. */}
      <p role="status" className="sr-only">
        {uploading > 0
          ? "Adding files"
          : files.length === 1
            ? "1 file attached"
            : files.length > 1 && `${files.length} files attached`}
      </p>
      {held && thread.running && (
        <p role="status" className="px-4 pt-3 text-xs text-muted-foreground">
          {thread.waiting
            ? "The agent is waiting for your answer. Answer the question above, then send."
            : "The agent is still working. Wait for it to finish, or stop it, then send."}
        </p>
      )}
      <textarea
        id={id}
        // Not a <label htmlFor>: every open side chat's box has the same id (#954).
        aria-label="Message"
        ref={area}
        rows={1}
        value={draft.text}
        readOnly={sending}
        onChange={(e) => {
          const text = e.target.value;
          update((d) => ({ ...d, text }));
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && !composing(e.nativeEvent)) {
            e.preventDefault();
            send();
          }
        }}
        placeholder={props.placeholder ?? "Tell the agent what to do with your video"}
        className="block max-h-60 w-full resize-none bg-transparent px-4 pt-3.5 pb-2 text-[15px] outline-none placeholder:text-muted-foreground"
      />
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          if (e.target.files) take(e.target.files);
          e.target.value = "";
        }}
      />
      {/* On a phone the pickers go on a second line rather than squeeze to nothing (#402). */}
      <div className="flex flex-wrap items-center gap-1 px-2 pb-2">
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={attach}
          disabled={sending}
          aria-label="Attach files"
        >
          <Paperclip />
        </Button>
        <Select value={thread.agent} onValueChange={(agent) => change({ agent })}>
          <SelectTrigger aria-label="Agent" className="shrink-0">
            <SelectValue placeholder="Pick an agent" />
          </SelectTrigger>
          <SelectContent>
            {w.state.agents.map((a) => (
              <SelectItem
                key={a.id}
                value={a.id}
                disabled={!a.ready}
                hint={a.ready ? undefined : a.why}
              >
                <span className="flex items-center gap-2">
                  <AgentLogo id={a.id} /> {a.name}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {agent && agent.models.length > 0 && (
          <Select
            value={thread.model ?? DEFAULT}
            onValueChange={(m) => change({ model: m === DEFAULT ? null : m })}
          >
            <SelectTrigger aria-label="Model" className="min-w-0 shrink">
              <SelectValue>{thread.model ?? "Default model"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>Default model</SelectItem>
              {agent.models.map((m) => (
                <SelectItem key={m} value={m}>
                  {m}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        {agent && agent.efforts.length > 0 && (
          <Select
            value={thread.effort ?? DEFAULT}
            onValueChange={(e) =>
              change({ effort: e === DEFAULT ? null : (e as NonNullable<Thread["effort"]>) })
            }
          >
            <SelectTrigger aria-label="Effort" className="min-w-0 shrink">
              <SelectValue>{thread.effort ? EFFORT[thread.effort] : "Default effort"}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={DEFAULT}>Default effort</SelectItem>
              {agent.efforts.map((e) => (
                <SelectItem key={e} value={e}>
                  {EFFORT[e]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
        <div className="ml-auto shrink-0 pl-1">
          {thread.running ? (
            <Button
              variant="secondary"
              size="sm"
              disabled={w.link !== "up"}
              onClick={() => w.run(() => w.t.stop(thread.id))}
            >
              <Square className="fill-current" /> <span className="max-sm:sr-only">Stop</span>
            </Button>
          ) : (
            <Button
              type="submit"
              size="sm"
              disabled={!draft.text.trim() || uploading > 0 || sending || w.link !== "up"}
            >
              <ArrowUp /> <span className="max-sm:sr-only">Send</span>
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
