import { Bot } from "lucide-react";
import claude from "@/assets/agents/claude.svg";
import codex from "@/assets/agents/codex.svg";
import codexDark from "@/assets/agents/codex-dark.svg";
import gemini from "@/assets/agents/gemini.svg";
import opencode from "@/assets/agents/opencode.svg";
import opencodeDark from "@/assets/agents/opencode-dark.svg";
import { cn } from "@/lib/utils";

/**
 * Each agent's own logo, the file its maker publishes, unchanged (where each
 * came from is in NOTICE.md): never redrawn or recoloured here. `dark` is the
 * maker's own for a dark page, where the first can't be seen on one.
 */
export const LOGOS: Record<string, { light: string; dark?: string; className?: string }> = {
  claude: { light: claude },
  gemini: { light: gemini },
  opencode: { light: opencode, dark: opencodeDark },
  // Half of the file is the clear space OpenAI asks for, so it's drawn at twice the size to match the others.
  codex: { light: codex, dark: codexDark, className: "scale-200" },
};

/** An agent's logo, named for a screen reader unless its name is written beside it. One with no logo gets a plain robot. */
export function AgentLogo({
  id,
  name = "",
  className,
}: {
  id: string;
  name?: string;
  className?: string;
}) {
  const logo = Object.hasOwn(LOGOS, id) ? LOGOS[id] : undefined;
  const box = cn("size-4 shrink-0", className);
  if (!logo) {
    return (
      <Bot
        className={box}
        {...(name ? { role: "img", "aria-label": name } : { "aria-hidden": true })}
      />
    );
  }
  const img = (src: string, on?: string) => (
    <img
      src={src}
      alt={name}
      data-logo={id}
      draggable={false}
      className={cn(box, "object-contain", logo.className, on)}
    />
  );
  if (!logo.dark) return img(logo.light);
  return (
    <>
      {img(logo.light, "in-light")}
      {img(logo.dark, "in-dark")}
    </>
  );
}
