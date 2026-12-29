import { Download, FolderOpen } from "lucide-react";
import { useState } from "react";
import { desktop, useWorkspace } from "@/lib/context";
import { saveUrl } from "@/lib/video";
import { Button } from "./ui/button";

/**
 * Gets a finished video out (#427). In the desktop app it opens the
 * project's renders folder, where every full render is copied; in a browser
 * it saves the video under its own name. No path reaches the page but the
 * project's folder, which the desktop app checks with the engine. A video
 * with no copy in that folder yet (one a thread made earlier) can't be
 * shown there, so the app says so and the button becomes the save.
 */
export function SaveCopy({
  url,
  dir,
  title,
  tight,
}: {
  url: string;
  dir: string;
  title: string;
  /** Beside other buttons: only the icon where the panel is narrow. */
  tight?: boolean;
}) {
  const words = tight ? "@max-2xl:sr-only" : undefined;
  // First on its line in the narrowest: its icon is in line with the words over it.
  const size = tight
    ? "@max-2xl:px-2 @max-[440px]:-ml-2 max-lg:h-10 pointer-coarse:h-10"
    : undefined;
  const d = desktop();
  const { say } = useWorkspace();
  const [refused, setRefused] = useState(false);
  if (d && !refused) {
    const show = async () => {
      if (await d.showInFolder(dir).catch(() => false)) return;
      setRefused(true);
      say(`${title} isn't in the project's folder yet. Save a copy of it instead.`);
    };
    return (
      <Button
        variant="ghost"
        size="sm"
        className={size}
        title="Show in folder"
        onClick={() => void show()}
      >
        <FolderOpen aria-hidden /> <span className={words}>Show in folder</span>
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="sm" className={size} title="Save a copy">
      <a href={saveUrl(url)} download aria-label={`Save a copy of ${title}`}>
        <Download aria-hidden /> <span className={words}>Save a copy</span>
      </a>
    </Button>
  );
}
