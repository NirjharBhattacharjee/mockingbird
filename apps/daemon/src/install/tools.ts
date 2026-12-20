import type { Tool } from "../mcp/types.ts";

/** Install's tool: `status`, the report `cli.ts` builds and passes in. */
export function installTools(status: () => Promise<object>): Tool[] {
  return [
    {
      name: "status",
      description:
        "Whether mockingbird is ready: the transcription model in use, and whether ffmpeg and whisper-server are installed. A non-null `oldPlugin` means Claude Code still has the out-of-date mockingbird-studio plugin; tell the user how to switch.",
      inputSchema: { type: "object", properties: {} },
      run: async () => JSON.stringify(await status()),
    },
  ];
}
