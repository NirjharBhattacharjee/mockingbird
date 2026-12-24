import { captionsTools } from "../captions/tools.ts";
import { colourTools } from "../colour/tools.ts";
import { effectsTools } from "../effects/tools.ts";
import { guide, PLUGIN, playbooks } from "../guide.ts";
import { inspectTools } from "../inspect/tools.ts";
import { installTools } from "../install/tools.ts";
import { motionTools } from "../motion/tools.ts";
import { projectTools, projectTranscript } from "../project/tools.ts";
import { motion, motionHost, renderTools } from "../render/tools.ts";
import { screenTools } from "../screen/tools.ts";
import { noted, transcriptTools } from "../transcript/tools.ts";
import type { Tool } from "./types.ts";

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

/**
 * Every tool, in the order clients list them: the general ones first, screen
 * recording last. A domain whose tools don't sit together in that order gives
 * them one by one; the surface snapshot pins the result.
 */
export function mcpTools(status: () => Promise<object>, log: (m: string) => void): Tool[] {
  const [transcribe, ...dictionary] = transcriptTools(log, (file, choice, progress, words) =>
    projectTranscript(file, log, choice, progress, words),
  );
  const [edit, exportProject] = projectTools(log);
  const [render, music] = renderTools(log);
  const [frames, scenes, scopes, pauses, measure, audioStats, sync, track] = inspectTools;
  return [
    transcribe,
    edit,
    render,
    ...captionsTools(log),
    ...motionTools(motion, motionHost),
    ...effectsTools,
    sync,
    track,
    exportProject,
    scopes,
    ...colourTools,
    audioStats,
    music,
    frames,
    scenes,
    pauses,
    measure,
    guideTool(),
    ...installTools(status),
    ...dictionary,
    ...screenTools(motion),
  ].map((tool) => ({ ...tool, run: noted(tool.run) }));
}
