import type { LibraryFile, LibraryItem } from "@mockingbird/wire";
import { Ellipsis, Pencil, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { NameDialog } from "./name-dialog";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "./ui/dropdown-menu";

/** Removes or renames a library file, and gives why it couldn't, or nothing if it did. */
export type ChangeFile = (
  what: "remove" | "rename",
  file: LibraryFile,
) => Promise<string | undefined>;

/**
 * The menu on a library file (#409): rename it, or remove it after saying
 * what that does. The server refuses either while a video uses the file,
 * and its sentence shows in the dialog.
 */
export function FileActions(props: { item: LibraryItem; change: ChangeFile; className?: string }) {
  const { item, change } = props;
  const [open, setOpen] = useState<"rename" | "remove">();
  /** Asked for in the menu, and opened once that has shut and its button has the keyboard, which the dialog gives back. */
  const next = useRef<"rename" | "remove">(undefined);
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string>();
  const file = { kind: item.kind, name: item.name };
  const close = (to: boolean) => {
    if (to || busy) return;
    setOpen(undefined);
    setWhy(undefined);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="secondary"
            size="icon"
            aria-label={`More for ${item.name}`}
            className={cn("shrink-0", props.className)}
          >
            <Ellipsis />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={() => {
            setOpen(next.current);
            next.current = undefined;
          }}
        >
          <DropdownMenuItem
            onSelect={() => {
              next.current = "rename";
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              next.current = "remove";
            }}
          >
            <Trash2 /> Remove from the library
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <NameDialog
        open={open === "rename"}
        onOpenChange={close}
        title={`Rename ${item.name}`}
        label="New name"
        initial={item.name}
        submit="Rename"
        onSubmit={(to) => change("rename", { ...file, to })}
      />
      <Dialog open={open === "remove"} onOpenChange={close}>
        <DialogContent>
          <div className="grid gap-1.5 pr-6">
            <DialogTitle className="break-words">Remove {item.name}?</DialogTitle>
            <DialogDescription>
              It's deleted from this project, so no video in it can use it. If you put it in the
              project's folder yourself, this may be your only copy.
            </DialogDescription>
          </div>
          {why && (
            <p role="alert" className="text-sm text-destructive">
              {why}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <DialogClose asChild>
              <Button variant="ghost" disabled={busy}>
                Cancel
              </Button>
            </DialogClose>
            <Button
              variant="destructive"
              disabled={busy || !!why}
              onClick={async () => {
                setBusy(true);
                const failed = await change("remove", file);
                setBusy(false);
                if (failed) setWhy(failed);
                else setOpen(undefined);
              }}
            >
              Remove
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
