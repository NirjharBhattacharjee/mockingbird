import type { ColourNote } from "@mockingbird/wire";
import { Bot, CircleCheck, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useWorkspace } from "@/lib/context";
import { Confirm, failed } from "../confirm";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

const day = (at: number) =>
  new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });

/** What's kept about colour from one video to the next, to say yes to or forget (#1395). */
export function ColourNotesDialog({ onClose }: { onClose: () => void }) {
  const w = useWorkspace();
  const [notes, setNotes] = useState<ColourNote[]>();
  // Why the list couldn't be read, which the next read that works takes away, and why a yes
  // wasn't kept, which stays over the list as it is now.
  const [unread, setUnread] = useState<string>();
  const [why, setWhy] = useState<string>();
  const [forgetting, setForgetting] = useState<ColourNote>();

  const load = useCallback(async () => {
    try {
      setNotes((await w.t.colourNotes()).notes);
      setUnread(undefined);
    } catch (e) {
      setUnread(e instanceof Error ? e.message : String(e));
    }
  }, [w.t]);

  useEffect(() => {
    void load();
    // An agent can write one down while this is open, and its turn's end says so.
    const off = w.t.subscribe((m) => {
      if (m.type === "state") void load();
    });
    return () => void off();
  }, [w.t, load]);

  const change = async (what: "yes" | "forget", note: ColourNote) => {
    const no = await failed(async () => setNotes((await w.t.changeColourNote(what, note)).notes));
    // As it is now, when it couldn't be done.
    if (no) await load();
    return no;
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        data-colour-notes
        className="flex max-h-[85vh] flex-col sm:max-w-lg"
        onCloseAutoFocus={(e) => {
          // At a desk it's opened from a menu, whose item is gone: the menu's button takes the keyboard.
          const more = document.querySelector<HTMLElement>('#dock-actions [aria-label="More"]');
          if (!more) return;
          e.preventDefault();
          more.focus();
        }}
      >
        <div className="grid shrink-0 gap-1.5 pr-6">
          <DialogTitle>Colour notes</DialogTitle>
          <DialogDescription>
            Your agents read these when they grade any video. Forget one that's no longer true.
          </DialogDescription>
        </div>
        {(unread ?? why) && (
          <p role="alert" className="text-sm text-destructive wrap-anywhere">
            {unread ?? why}
          </p>
        )}
        {!notes ? (
          !unread && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <LoaderCircle className="size-4 animate-spin" aria-hidden /> Reading your notes
            </p>
          )
        ) : !notes.length ? (
          <p className="text-sm text-muted-foreground">
            No notes yet. Tell your agent something about your colour, such as “My phone goes blue
            indoors”, and ask it to remember.
          </p>
        ) : (
          // Its buttons take the keyboard, and the list scrolls to each.
          <ul className="grid min-h-0 gap-2 overflow-y-auto">
            {[...notes].reverse().map((n) => (
              <li key={n.id} className="grid gap-1.5 rounded-lg border bg-card px-3 py-2.5 text-sm">
                <p className="font-medium wrap-anywhere">{n.said}</p>
                {n.liked && (
                  <p className="text-muted-foreground wrap-anywhere">
                    A grade you liked in {n.liked.video}: {n.liked.grade}
                  </p>
                )}
                <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  {n.confirmed ? (
                    <CircleCheck className="size-3.5 shrink-0 text-success" aria-hidden />
                  ) : (
                    <Bot className="size-3.5 shrink-0" aria-hidden />
                  )}
                  {n.confirmed ? "You said yes" : "An agent wrote this"} · {day(n.at)}
                </p>
                <div className="flex justify-end gap-2">
                  {!n.confirmed && (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Yes, that's right: ${n.said}`}
                      onClick={async () => setWhy(await change("yes", n))}
                    >
                      Yes, that's right
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Forget: ${n.said}`}
                    onClick={() => setForgetting(n)}
                  >
                    Forget
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <Confirm
          open={!!forgetting}
          onOpenChange={(open) => !open && setForgetting(undefined)}
          title="Forget this note?"
          action="Forget"
          danger
          next="[data-colour-notes] > button"
          onConfirm={async () => (forgetting ? change("forget", forgetting) : undefined)}
        >
          “{forgetting?.said}” won't be kept for your videos any more.
        </Confirm>
      </DialogContent>
    </Dialog>
  );
}
