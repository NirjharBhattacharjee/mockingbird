import { captionsTools } from "../captions/tools.ts";
import { colourTools } from "../colour/tools.ts";
import { effectsTools } from "../effects/tools.ts";
import { guide, PLUGIN, playbooks } from "../guide.ts";
import { inspectTools } from "../inspect/tools.ts";
import { installTools } from "../install/tools.ts";
import { engineTools, motion, motionHost } from "../mcp.ts";
import { motionTools } from "../motion/tools.ts";
import { projectTools, projectTranscript } from "../project/tools.ts";
import { renderTools } from "../render/tools.ts";
import { screenTools } from "../screen/tools.ts";
import { transcriptTools } from "../transcript/tools.ts";
import type { Tool } from "./types.ts";

/**
 * The order clients list the tools in, as it was when they all sat in mcp.ts.
 * Each domain's list is joined, then sorted to this. ponytail: delete this
 * and list the domains in order once the last tool leaves mcp.ts (#300).
 */
const ORDER = [
  ...["transcribe", "edit", "render", "captions", "look", "motion", "effects", "sync", "track"],
  ...[
    "export",
    "scopes",
    "color_match",
    "color_lut",
    "audio_stats",
    "music",
    "frames",
    "scenes",
    "pauses",
    "measure",
    "guide",
  ],
  ...["status", "dictionary_list", "dictionary_add"],
];

/** The plugin's playbooks, one job's at a time; built per call, as the plugin's folder is read. */
const guideTool = (): Tool => ({
  name: "guide",
  description: `How to edit with these tools: one job's playbook, from mockingbird's plugin. Call it before an edit and follow it. Topics: ${playbooks()
    .map((p) => p.topic)
    .join(", ")}.`,
  inputSchema: {
    type: "object",
    properties: {
      topic: { type: "string", enum: playbooks().map((p) => p.topic) },
      section: {
        type: "string",
        maxLength: 200,
        description:
          'Only the part under the first heading containing this, case ignored, e.g. "Never". Leave out for the whole playbook; a section it doesn\'t have lists its headings.',
      },
    },
    required: ["topic"],
  },
  run: async (a) =>
    guide(String(a.topic), PLUGIN, a.section == null ? undefined : String(a.section)),
});

/** Every tool, in the order clients list them: the general ones first, screen recording last. */
export function mcpTools(status: () => Promise<object>, log: (m: string) => void): Tool[] {
  const rank = (t: Tool) => ORDER.indexOf(t.name) + 1 || ORDER.length + 1;
  const general = [
    ...engineTools(log),
    guideTool(),
    ...installTools(status),
    ...captionsTools(log),
    ...effectsTools,
    ...colourTools,
    ...inspectTools,
    ...motionTools(motion, motionHost),
    ...projectTools(log),
    ...renderTools,
    ...transcriptTools(log, (file, choice, progress, words) =>
      projectTranscript(file, log, choice, progress, words),
    ),
  ].sort((a, b) => rank(a) - rank(b));
  return [...general, ...screenTools(motion)];
}
