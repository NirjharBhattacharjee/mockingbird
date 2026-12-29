import { useRef, useState } from "react";
import { useRefocus } from "@/lib/layout";
import type { Entry } from "@/lib/library";
import { Dialog, DialogContent, DialogTitle } from "../ui/dialog";

/** A clip, a picture or a finished video at full size, over the library. */
export function Viewer(props: {
  /** As it was when it was opened, so one that goes meanwhile still has its name. */
  file: Entry;
  /** The library no longer has it. */
  gone: boolean;
  /** It wouldn't load: the library should be read again, in case it has gone from the disk. */
  missing: () => void;
  onClose: () => void;
}) {
  const { file } = props;
  const [broken, setBroken] = useState(false);
  // A player that had the keyboard goes when it can't play. Kept here, or the library's dialog under this one takes it.
  const box = useRef<HTMLDivElement>(null);
  useRefocus(broken, () => box.current);
  const failed = () => {
    setBroken(true);
    props.missing();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent ref={box} className="max-w-3xl gap-3 p-4" aria-describedby={undefined}>
        <DialogTitle className="truncate pr-8 text-base">{file.name}</DialogTitle>
        {broken ? (
          // Gone from the disk, or a kind the library takes and the browser can't show, such as MKV or HEIC.
          <p role="alert" className="py-8 text-center text-sm text-muted-foreground">
            {props.gone
              ? "This file is gone. It may have been moved or deleted outside mockingbird."
              : "This kind of file can't be shown here. It can still be used in a video."}
          </p>
        ) : file.group === "pictures" ? (
          <img
            src={file.url}
            alt={file.name}
            className="max-h-[70vh] w-full rounded-md object-contain"
            onError={failed}
          />
        ) : (
          // biome-ignore lint/a11y/useMediaCaption: the user's own footage and renders come with no caption file.
          <video
            src={file.url || undefined}
            controls
            autoPlay
            playsInline
            aria-label={file.name}
            className="max-h-[70vh] w-full rounded-md bg-viewer"
            onError={failed}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
