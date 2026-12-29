import type { Needs } from "@mockingbird/wire";

/** What the server says is missing, by the reason named in the fake's address: `?fake&needs=tools`. */
export const NEEDS: Record<string, Needs> = {
  tools: {
    reason: "tools",
    command: "xcode-select --install",
    said: "Projects and versions need Apple's command line tools, which aren't on this Mac.",
    install: true,
  },
  none: {
    reason: "none",
    command: "sudo apt install git",
    said: "Projects and versions need a free program called Git, which isn't on this computer. Install it with your system's package manager, for example `sudo apt install git`.",
  },
};
