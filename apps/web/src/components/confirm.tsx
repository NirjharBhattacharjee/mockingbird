import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

/** Why a call to the server didn't work, for a dialog to show, or nothing. */
export const failed = async (call: () => Promise<unknown>) => {
  try {
    await call();
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
};

/** Asks before something is done, says what it does, and shows why it wasn't if it fails. */
export function Confirm({
  open,
  onOpenChange,
  title,
  children,
  more,
  wait,
  action,
  danger,
  next,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  children: ReactNode;
  /** Under what it says: a list, say. */
  more?: ReactNode;
  /** Holds the action back until something it says is known. */
  wait?: boolean;
  /** Left out when there's nothing to do but close it. */
  action?: string;
  danger?: boolean;
  /** What has the keyboard once it's done, by selector, when the button that opened this goes with what's deleted (#1362). */
  next?: string;
  /** Does it, and returns why it couldn't, if it couldn't. */
  onConfirm: () => Promise<string | undefined>;
}) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState<string>();
  const to = useRef<string>(undefined);
  useEffect(() => {
    if (!open) return;
    setWhy(undefined);
    to.current = undefined;
  }, [open]);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        // It stays until the answer is in, so a slow one can't close a dialog opened after it.
        if (!busy) onOpenChange(o);
      }}
    >
      <DialogContent
        onCloseAutoFocus={(e) => {
          const found = to.current && document.querySelector<HTMLElement>(to.current);
          if (!found) return;
          e.preventDefault();
          found.focus();
        }}
      >
        <div className="grid gap-1.5 pr-6">
          <DialogTitle className="wrap-anywhere">{title}</DialogTitle>
          <DialogDescription className="wrap-anywhere">{children}</DialogDescription>
        </div>
        {more}
        {why && (
          <p role="alert" className="text-sm text-destructive">
            {why}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <DialogClose asChild>
            <Button variant="ghost" disabled={busy}>
              {action ? "Cancel" : "Close"}
            </Button>
          </DialogClose>
          {action && (
            <Button
              variant={danger ? "destructive" : "default"}
              disabled={busy || wait}
              onClick={async () => {
                setBusy(true);
                const no = await onConfirm();
                setBusy(false);
                if (no) return setWhy(no);
                to.current = next; // as it was asked: what opened this may forget it now
                onOpenChange(false);
              }}
            >
              {action}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
