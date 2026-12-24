/** What `mockingbird uninstall` says is still on the computer when it's done, that isn't its own. */

/** What setup put in agents' settings stays: reading them would start every server they list (#933). */
export const AGENTS =
  "Coding agents you added mockingbird to still list it. For Claude Code, run " +
  "`claude mcp remove --scope user mockingbird`. For Cursor, Gemini CLI, VS Code or Codex, " +
  "delete the mockingbird entry from its MCP config.";

const TOOLS: Partial<Record<NodeJS.Platform, string[]>> = {
  darwin: [
    "Bun, whisper-cpp and ffmpeg are still installed, since other things use them: " +
      "`brew uninstall bun whisper-cpp ffmpeg`.",
    "If you used dictation (v0.3.2 and earlier), System Settings → Privacy & Security may " +
      "still list mockingbird under Microphone, Accessibility and Input Monitoring. Select it " +
      "in each and click −.",
  ],
  win32: [
    "Git and ffmpeg are still installed, since other things use them: " +
      "`winget uninstall Git.Git` and `winget uninstall Gyan.FFmpeg`.",
  ],
};
const OTHER_TOOLS = [
  "ffmpeg, Git and anything else your package manager installed are still there, since other " +
    "things use them.",
];

/** The tools an install leaves, and how to remove them. */
export const toolsLeft = (platform: NodeJS.Platform) => TOOLS[platform] ?? OTHER_TOOLS;
