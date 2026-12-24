# mockingbird — the workspace's agents

Part of [WORKSPACE.md §5](./WORKSPACE.md#5-agents).

`packages/agents` has one interface (start or resume a session in a folder,
send a turn, stream events, answer a request, stop) and a driver per family:

| Agent | How it's driven |
|---|---|
| Claude Code | Anthropic's Agent SDK, which runs the user's `claude` |
| Gemini CLI, OpenCode and other ACP agents | the Agent Client Protocol over stdin and stdout |
| Codex | `codex app-server` |

The Agent SDK is under Anthropic's commercial terms, not an open-source
licence. It's loaded only when the user picks Claude, and nothing else in
the workspace depends on it.

The Claude driver, the ACP driver and the Codex driver are built; Codex
isn't in the agent picker yet. An agent that isn't installed is listed and
can't be picked, with the reason.

The user's own agent may have mockingbird's tools set up too, such as
mockingbird's plugin for Claude Code, which starts an engine of its own,
whatever version is installed (#418). The instructions name the
workspace's engine, the tool server called `mockingbird`. A server of the
user's own named `mockingbird` is replaced by the workspace's, but one they
set up under another name isn't caught: only the instructions cover it. The
Claude driver leaves out the tools of mockingbird's plugin
(`mcp__plugin_mockingbird_mockingbird`). A copy under another plugin's name
can't be left out, since Claude Code's permission rules match a server by
its whole name, so the driver refuses its tools only when the agent asks
permission for them. The user's settings may already allow them, or the
agent may run with permissions bypassed, and then nobody is asked. The protocol for Gemini CLI and OpenCode has no
way to turn off a tool server the user set up, so there the instructions
are all, and an up to date engine still finds the thread from the folder
it was started in.

Claude Code cleans up its old conversations. When the one a thread carries
on is gone, the Claude driver sends the message once more, to a new
conversation, and a line in the thread says the earlier one couldn't be
picked up (#919). It does so only when nothing has come of the message yet.

The ACP driver (`packages/agents/src/acp.ts`) starts the user's own
program, `gemini --acp` or `opencode acp`, in the thread's folder and
exchanges JSON-RPC messages with it, one a line. Another agent that speaks
the protocol is one more line there. This is what the driver does:

- **What the agent is given.** The thread's folder, mockingbird's tools as
  a program it starts itself (`mockingbird mcp`), and the user's message.
  The driver tells the agent it can't read or write files for it and has no
  terminal, so the agent uses its own tools under the permissions the user
  gave it. Any other request from the agent gets a no.
- **Instructions.** The protocol has no place for them, so they go in front
  of the first message of a new conversation.
- **What shows in the conversation.** The agent's text and its tools, as
  with Claude. Its thoughts, its plans and any kind of update the driver
  doesn't know are left out.
- **Questions.** When the agent asks to run a tool, the question shows in
  the conversation. A yes picks the agent's "allow once" option and a no
  its "reject once", so one yes never becomes a standing permission. An
  agent that offers neither gets no answer and its turn ends, saying why. Every
  tool the agent asks about is a question, mockingbird's own included.
- **Stop.** The driver sends the protocol's cancel. An agent that hasn't
  ended the turn two seconds later is closed, which ends it.
- **Ending the program.** Its input closes, and it's killed if it's still
  there two seconds later. On macOS and Linux it has a process group of its
  own, so what it started is ended too, unless it runs in a group of its
  own: SIGTERM after those two seconds, SIGKILL four seconds on. Gemini CLI
  and OpenCode are closed after every turn, so for them this happens at the
  end of each turn. A small shell does that, and it still does when
  the engine quits or is killed (#959). On Windows the whole tree is
  killed. Codex is ended the same way.
- **Carrying a conversation on.** An agent that can load a session (Gemini
  CLI and OpenCode both say they can) runs for one turn at a time: each
  turn starts the program, loads the conversation and ends the program, so
  nothing is left running between turns. Gemini CLI's code answers a load
  before it has played the old conversation back, so the message waits
  until the agent has sent nothing of it for 100 ms, and for 10 seconds at
  most (#920). An agent that can't load keeps
  its program between turns, because the conversation lives nowhere else,
  until the thread changes agent or the workspace closes. If the agent no
  longer has the conversation, the turn starts a new one. OpenCode says
  that with the same error as a passing fault, so a load that fails is
  tried once more first.
- **When it goes wrong.** An agent that isn't installed, isn't signed in,
  can't start or ends mid-turn fails the turn with a sentence that says
  what to do, such as running it once in a terminal to sign in. That advice
  comes only when the agent's own words are about signing in. When it
  refuses the account or the client, which signing in again doesn't fix,
  its words show alone (#417). The cost column in the usage tables shows
  only when some agent reported a cost.

Model and effort can't be chosen for these agents yet.

The Codex driver (`packages/agents/src/codex.ts`, with the items it shows
in `codex-items.ts` and the questions it asks in `codex-asks.ts`) starts the user's own
`codex app-server` in the thread's folder and exchanges JSON-RPC messages
with it, one a line, as `codex app-server generate-ts` describes the
protocol (0.179; 0.25 has no `app-server`).

- **What Codex is given.** The thread's folder, mockingbird's tools as a
  tool server it starts itself, added to the user's own servers (one of
  theirs with the same name is replaced), the model and effort when set
  (`max` is Codex's `xhigh`), and the instructions as the thread's
  developer instructions. Codex runs under the user's own sandbox and
  approval settings. Any other request from it gets a no.
- **What shows in the conversation.** Its text and its tools: commands,
  edits, tool-server tools (named `mcp__<server>__<tool>`, as Claude names
  them), its own tools, web searches, images it views or makes, subagents
  it hands work to (named `Agent`, as Claude's are) and the conversation
  being compacted. An item with no status of its own is done once Codex
  says it's completed. Its thoughts and plans are left out, and so are
  review mode (mockingbird never starts one), a subagent's comings and
  goings, which its hand-off already shows, and a hook's prompt.
- **Questions.** Codex asks before a command, an edit or more permissions,
  and each ask is a question in the conversation. A yes accepts that one
  command or edit, never "for the session"; more permissions last the turn,
  the narrowest grant Codex has. A tool server's question (MCP
  elicitation, such as mockingbird's "is this look approved?") is a yes-or-no
  question; Codex keeps the request's `_meta` but drops schema fields it
  doesn't know, so the engine sends the look's stem in both and the card
  still shows the board. One Codex couldn't tie to a turn belongs to the
  running one; one that sends the user to a web page is declined. Codex's
  own question with choices (`request_user_input`) is the choices card, and
  the label picked or words typed go back by the question's id (questions
  with the same words, or no id, are told apart so their answers can't
  mix); a card put aside sends Codex the user's words for every question,
  so it can tell that from a blank answer. One that asks for a secret isn't
  put to the user, since the answer would be kept in the conversation: it
  gets no answer, and the conversation gets a line saying to answer it in
  a terminal. A stop answers a waiting question with cancel.
- **Stop.** The driver interrupts the turn. A turn that hasn't ended two
  seconds later ends with the program. A turn sent while one still runs
  interrupts and ends that one first, along with its two-second timer.
- **Carrying a conversation on.** One program runs for the whole session.
  Codex keeps each thread on disk, so a session given a thread's id
  resumes it in a new program. If Codex no longer has it ("no rollout
  found"), the turn starts a new thread.
- **When it goes wrong.** Codex not installed, not starting, ending
  mid-turn or failing a turn fails the turn with a sentence, and Codex's
  own first line when it gave one. Usage, limits and a sign-in message
  come with the picker.

Its tests replay a stream shaped from that protocol through a stand-in
program (`packages/agents/test/fixtures/codex-app-server.ts`). Its
answers to `initialize` and `thread/start`, and its error for a thread it
doesn't have, are what 0.179 sent with no sign-in, and so is the
elicitation it forwarded from a tool server that asked as soon as it
started. A real turn needs the owner's own sign-in, and none has been
recorded.

## What the agents used

An agent's `usage` event carries its session's totals so far for each
model: tokens read, written and read again from a cache, and the cost when
the agent gives one. The server (`workspace/usage.ts`) turns totals into
what was newly used. It keeps the last totals per thread and model in
`thread.usage` and takes them away from the next ones. Totals that went
down on any count mean the agent started again from zero, so the new
totals are all new. A new session id clears the kept totals. What was
newly used is added to that thread and model's row for the computer's
local day ([DATABASE.md](./DATABASE.md)), in the same step that saves the
new totals, so nothing is counted twice and nothing goes below zero. A
count that starts again and has already passed the old totals on every
number looks carried on, and then too little is counted.

Claude Code's usage is recorded, and no other agent's yet. Its totals
carry on across a session resumed in a new process (measured on 2.1.337,
where the second turn's totals were the first turn's plus its own), and
the SDK says they can start again from zero when the session's own record
saved none. The ACP driver drops OpenCode's `usage_update`. In the
recorded sessions its `used` was the size of the last request (what was
read plus what was read again) against a `size` of 200,000, which is how
full the conversation is and not what was used, and its cost was 0 both
times on a free model, so what that number means couldn't be told. No
Gemini CLI turn has been recorded, so what it reports isn't known.

The Agent SDK's stream has one message about the user's plan,
`rate_limit_event`, sent to people signed in with a claude.ai plan when
the plan's state changes. The driver passes it on as a `limit` event:
whether the limit is fine, close or reached, which limit, the share used
and when it starts again. The server keeps the last one per agent in
memory and the view shows it as a sentence. Nothing acts on it. The SDK
can also be asked for the plan's usage, which has `claude` fetch it from
Anthropic, so mockingbird doesn't ask. An agent that reports nothing gets
one sentence saying where its own numbers are: `/usage` in Claude Code,
`/stats` in Gemini CLI, `opencode stats` in a terminal.

`GET /api/agents` answers with every agent the server knows (name, whether
it's installed or the reason it isn't, the version its program printed for
`--version`, the last limit it reported) and the usage: each of the last 14 local days,
and everything recorded by model and by project and thread. The version is
read once per program file, given 5 seconds, and a request waits 1.5
seconds for it at most, so a slow or broken program shows no version and
fails nothing. It's asked as the engine starts, so the view's first opening
doesn't wait for it (#570). The page asks again whenever a thread's state changes. No
part of mockingbird reads these numbers to allow, slow or refuse anything.

A question reaches the user two ways: the agent's own request (to run a
tool, or to choose between options), and the engine's, when a tool needs
the user's own answer (approving a look). The engine asks through the
agent's client and never through the model, as it does in any MCP client,
and the driver puts that question in the conversation. Both kinds wait
there for the user, and a turn that ends first answers them no. A question
with choices also takes a typed answer under Other, and the user can put it
aside, which answers it no. While any question waits, the page's title and
the step held on it say so. With an
ACP agent the engine's question goes to that agent's own client, and the
protocol gives the driver no message that carries it. Whether it reaches
the user then depends on the agent, and that hasn't been checked for
Gemini CLI or OpenCode.

Every agent is told where it is: the user may not be technical, versions
are saved for them, and git is never mentioned or touched.
