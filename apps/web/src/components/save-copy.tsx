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
export function SaveCopy({ url, dir, title }: { url: string; dir: string; title: string }) {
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
      <Button variant="ghost" size="sm" onClick={() => void show()}>
        <FolderOpen aria-hidden /> Show in folder
      </Button>
    );
  }
  return (
    <Button asChild variant="ghost" size="sm">
      <a href={saveUrl(url)} download aria-label={`Save a copy of ${title}`}>
        <Download aria-hidden /> Save a copy
      </a>
    </Button>
  );
}
