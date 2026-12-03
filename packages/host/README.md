# @tropero/host

The one boundary between tropero and the place where agents run. Everything tropero knows about a host goes through `HostAdapter` (`src/adapter.ts`); no type of Paseo appears in it. `@tropero/host-paseo` implements it for Paseo over the public client SDK, and `FakeHost` (`src/fake.ts`) implements it in memory for the tests.

This page is for someone who wants tropero on another host, for example one that speaks ACP. It lists what the host must be able to do, which part of tropero depends on each thing, and what tropero does when a provider on that host cannot do it.

## How to check an adapter

`defineHostContract` (`@tropero/host/contract`) is a suite of about twenty cases on sessions, delivery, turns, transcripts, workspaces, notes and stopping. Run it against the new adapter the way `packages/host-paseo/contract/paseo.contract.ts` runs it against a real Paseo daemon and `test/fake.contract.test.ts` against the fake. It does not check MCP servers, unattended mode, token counts or `capabilities`: the Paseo suite has its own cases for those, next to the shared ones, and a new adapter needs the same.

To run tropero on an adapter that passes: `tropero serve` (`packages/cli/src/main.ts`) builds a `PaseoHost` and gives it to `startDaemon`, so that is where the new adapter is built instead; and the sentences in `packages/orchestrator/src` that tell an agent or the user to look in "the Paseo app" must name the new host's app. Nothing else knows which host it is.

## What the host must provide

| Primitive | In `HostAdapter` | What tropero builds on it |
| --- | --- | --- |
| Create a session of a given provider and model in a directory, with a system prompt added, labels, and optionally a first prompt | `createSession` | Every agent and every seat. Labels are how tropero recognises its own sessions after a restart, and how the plugin tells them from the ones a person opened |
| Give a session an MCP server over HTTP with a header | `SessionSpec.mcpServers` | All of tropero's tools. The header carries the session's own token, so a tool call says who is calling without the agent being asked |
| Run a session unattended: no permission prompts, no MCP servers but the ones given, none of the built-in tools that need a person or schedule themselves | `SessionSpec.unattended` | Agents that finish without anyone at the keyboard; without it the session is refused |
| Send a message to a session in three ways when a turn is running: after the turn, into the turn, or instead of the turn; and never deliver the same message id twice while the host is up | `deliver` with `queue`, `steer`, `interrupt` | Results and questions arriving at an owner (`queue`), `steer_agent`, `interrupt_agent`. The outbox resends under a new id after a host restart, and reads the transcript to see whether the earlier one arrived |
| Say when a turn ended and how (completed, failed, cancelled), as an event and on request | `subscribe`, `waitForTurn`, `getSession` | The report gate, reminders, recovery. Events are only an early signal: tropero re-reads state after a reconnect, because a host does not replay what was missed |
| Read a session's transcript: user text, assistant text and the names of tool calls, oldest first, and the last turn alone | `readTranscript`, `readLastTurn` | Delivery receipts (was this message read in a turn?), `read_agent_transcript`, the last message of a stopped agent, loop detection |
| A cheap mark that changes whenever the session has done one more step | `progressMark` | Telling a long tool call from a stuck agent without reading the transcript every time |
| Cancel the running turn and keep the session; stop a session for good; bring a stopped session back with its history when it gets a message | `cancelTurn`, `terminate`, `deliver` | `stop_agent`, `tropero halt`, and `resume_agent`, which continues the same session |
| A parent link between sessions, where stopping the parent stops the children in its directory, and a way to cut that link | `SessionSpec.parentId`, `detach` | The agent tree as the person sees it in the host's app; `tropero renew` cuts the link first so a Lead's agents survive the old session |
| List sessions that are not stopped, including ones an agent started by itself | `listSessions`, `getSession` | Reconciliation after a restart, and finding sessions tropero did not create |
| A workspace per root session that can be named, reused for a new session, listed and renamed | `SessionSpec.workspaceId`, `listWorkspaces`, `renameWorkspace`, `listProjects` | One named place per Lead, Manager and Chief in the host's app; `list_environment` |
| Small JSON notes kept on a workspace, patched key by key, also on another host this one is registered with | `openWorkspace`, `readWorkspace`, `findWorkspaces`, `patchWorkspace`, `directory` | Messages between two machines. Without it everything else works; `peers.remote` stays off |
| Token counts per turn or per session, and the size of the context | `turn_ended.usage`, `HostSession.usage` | Token limits of a tree and of the day, `tropero stats`, refusing to continue a session whose context is too large |
| The models a provider can run, with their reasoning levels | `listModels` | Checking `delegate.models` and a model chosen for one delegation before the session is created |

## What may be missing, per provider

`capabilities(provider)` tells tropero what a provider on this host can do. tropero reads it before it creates a session and never assumes.

| Flag | When it is false |
| --- | --- |
| `mcpServers` | The provider cannot be used for agents or seats: the adapter must refuse to create a session that names an MCP server, and without one there is no way to give the session tropero's tools. A session a person opens on that provider is left without them |
| `unattended` | The provider cannot run agents, and tropero says so when one is delegated to it: it creates no session that could stop to ask for permission |
| `restrictCapabilities` | An agent type's `capabilities` are not enforced on this provider. The Lead is told, and `serve --strict` refuses instead. A Manager, a Chief and a Lead in `orchestrate` mode are refused, because they must be unable to change files |
| `preapproveMcpTools` | Nothing today: tropero's sessions run unattended and pass no list of approved tools |
| `permissionRequests` | Nothing: tropero's sessions never ask |
| `replaceSystemPrompt` | tropero itself only adds to the system prompt. An agent type the user wrote with `systemPromptMode: replace` is reported as unsupported on this provider |
| `usage: "session"` | Tokens are counted from the session's running total, which arrives after the turn; limits act one turn later than with `"turn"` |
| `usage: "none"` | Token limits and `tropero stats` show nothing for sessions of this provider; turn limits still apply |

## What tropero does not ask of a host

- No terminal or process access. `inspect_agent` shows tropero's own records and the host's status, not a screen.
- No storage. Tasks, results, questions, receipts and the user's words are in tropero's ledger; a host restart loses none of them.
- No scheduling and no model routing. tropero decides who runs what and when; the host runs sessions.
- No plugin API. The Paseo plugin is optional and kept inside `@tropero/host-paseo`. Besides two screens, it is what gives tropero's tools to a session a person opens in the host's app (it asks `POST /control/attach` as the session opens); on a host with no such hook, only sessions tropero opens have the tools.
