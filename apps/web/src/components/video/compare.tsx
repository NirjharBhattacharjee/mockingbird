import type { Changed } from "@mockingbird/wire";
import { useId, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

/** Before and after in one frame, with a slider that wipes from one to the other. */
export function Compare(props: { change?: Changed; onClose: () => void }) {
  const c = props.change;
  const [at, setAt] = useState(50);
  const id = useId();
  return (
    <Dialog open={!!c} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="max-w-3xl gap-3">
        <div className="grid gap-1 pr-6">
          <DialogTitle>Before and after</DialogTitle>
          <DialogDescription>{c?.text}</DialogDescription>
        </div>
        {c?.before && c.after && (
          // The slider is as wide as the picture, so its handle sits on the wipe's line.
          <div className="mx-auto grid w-fit max-w-full gap-2">
            <div className="relative overflow-hidden rounded-md bg-neutral-950">
              <img
                src={c.after}
                alt={`After: ${c.text}`}
                className="block h-auto max-h-[60vh] w-[44rem] max-w-full object-contain"
              />
              <img
                src={c.before}
                alt={`Before: ${c.text}`}
                className="absolute inset-0 size-full object-contain"
                style={{ clipPath: `inset(0 ${100 - at}% 0 0)` }}
              />
              <span
                aria-hidden
                className="absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_4px_rgb(0_0_0/0.6)]"
                style={{ left: `${at}%` }}
              />
              <span className="absolute top-2 left-2 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">
                Before
              </span>
              <span className="absolute top-2 right-2 rounded bg-black/60 px-1.5 py-0.5 text-xs text-white">
                After
              </span>
            </div>
            <label htmlFor={id} className="sr-only">
              How much of the before picture to show
            </label>
            <input
              id={id}
              type="range"
              min={0}
              max={100}
              value={at}
              onChange={(e) => setAt(Number(e.target.value))}
              className="w-full accent-primary"
            />
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
