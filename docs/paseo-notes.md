# Notes on Paseo, Claude Code, Pi and Git

Facts about the software under tropero that the code relies on. Read this before raising the Paseo floor, the SDK version, or the version of an agent: each entry says which code depends on the fact and what to look at if it no longer holds.

- **Measured**: run on the real software, and the result recorded.
- **Read**: taken from documentation or installed source, not run.

Unless an entry says otherwise, Paseo means daemon 0.18.2 with the SDK `@getpaseo/client` 0.18.2.

## Versions

| Software | Version the facts were measured on |
| --- | --- |
| Paseo daemon | 0.18.2 (the floor, D3) and 0.19.1 (the newest tested) |
| `@getpaseo/client` | 0.18.2, also against the 0.19.1 daemon |
| Claude Code | 2.1.317 |
| Pi | 1.7.0 |
| Git | 2.54.0 (2.38 is the floor for worktree features) |
| Operating system | macOS for everything about the login and the Keychain |

Not tested: Paseo versions between 0.18.2 and 0.19.1; the SDK 0.19.x; routes through Paseo's relay (all two-daemon measurements were direct TCP on one machine); the Claude login borrow on Linux.

## How to check a new Paseo version

1. Install it apart and run the real suite against it, as [testing.md](testing.md#testing-a-newer-paseo) describes.
2. For every red case, find the entry below that names the fact it rests on.
3. Change only `packages/host-paseo`. If a fix is needed elsewhere, the boundary of `HostAdapter` leaked.
4. If you raise the floor (D3), add an entry below for each Paseo feature tropero starts to use.

Paseo promises compatibility between its app and its daemon. tropero talks to the daemon through the SDK `@getpaseo/client`, and that promise may not cover an outside SDK, so test the SDK too.

File names below are short: `paseo-host.ts` is `packages/host-paseo/src/paseo-host.ts`, `adapter.ts` is `packages/host/src/adapter.ts`, `rooms.ts` is `packages/rooms/src/rooms.ts`.

## Sessions and turns

**1. Create returns fast and the session is already running.** `agents.create` returns in 0.2–1 s with status `running` when a prompt is given. *Measured.*

The first turn can fail (no quota, login lost) before `create` has returned, so the failure event arrives before tropero has a session row for it. `packages/runtime/src/sessions.ts` keeps such failures until the row is written.

- Code: `paseo-host.ts` `createSession` (create timeout 180 000 ms; status mapped by `toSession`).
- If it changes: the create timeout and first-status handling would need review.

**2. Session statuses are `initializing`, `idle`, `running`, `error`, `closed`.** *Measured and read.*

- Code: `adapter.ts` `HostSessionStatus`; `paseo-host.ts` `toSession`.
- If it changes: status mapping in `toSession` would mislabel sessions.

**3. A root session (no parent) always gets a new workspace, even with the same cwd.** Two root sessions in one directory give two workspaces. When a root session is stopped, its workspace stays, with status `done`; Paseo does not archive it. *Measured.*

- Code: `paseo-host.ts` `createSession` (optional `workspaceId` path, D99); `adapter.ts` `SessionSpec.workspaceId`.
- If it changes: the explicit-workspace path may become unnecessary, or sessions may merge unexpectedly.

**4. A root session can be created inside an existing workspace.** It lands in that workspace and directory with no parent. A workspace with no usable directory is refused with "has no available directory". *Measured.*

- Code: `paseo-host.ts` `createSession` (`workspaceId` branch, catches `/has no available directory/i` → `target_not_found`).
- If it changes: the error-text match would stop mapping to `target_not_found`.

**5. A child created with `parent` is placed in the parent's directory and workspace; the requested cwd is silently ignored.** *Measured.*

- Code: `paseo-host.ts` `createSession` ("apart" path: `workspaces.open(spec.cwd)` then `agents.create` there); `adapter.ts` `SessionSpec.parentId` comment (D78).
- If it changes: the extra `workspaces.open` step could be dropped, or could start conflicting with Paseo's own placement.

**6. Opening the parent's directory returns the parent's workspace; opening another worktree's directory gives a new workspace; the child keeps its parent link.** *Measured.*

- Code: `paseo-host.ts` `createSession` (apart path).
- If it changes: children could end up in the wrong workspace.

**7. The first prompt of a root session appears as a plain `user` item with no agent mark.** (D100) *Measured.*

- Code: `paseo-host.ts` `readTimeline`; `packages/orchestrator/src/intent.ts` (filters user text).
- If it changes: intent extraction could treat the root prompt differently.

**8. The first prompt of a child created with `parent` is a `tool_call` named `agent_message` (text at `item.agentMessage.text`), not a user message.** *Measured.*

- Code: `paseo-host.ts` `readTimeline` (maps it to `user` with `viaAgent: true`); `adapter.ts` `TranscriptEntry.viaAgent`; `packages/orchestrator/src/intent.ts` and `transcript.ts` (use `viaAgent`).
- If it changes: child briefs would vanish from transcripts or be read as owner text.

**9. A provider error ends `waitForFinish` with status `error`; an unresponsive Pi model ends it with `timeout` while the agent keeps running.** (0.18.2, Pi 1.7.0) *Measured.*

- Code: `paseo-host.ts` `waitForTurn`; `adapter.ts` `TurnWait` ("`timeout`: the turn may still be running").
- If it changes: `timeout` could be mistaken for a finished turn.

**10. A turn killed by a daemon restart: Claude emits no turn event (running → closed), Pi emits `turn_failed` ("Pi RPC process exited…") then error/closed.** Restart takes ~14 s; all agents are closed afterwards; idle sessions resume with their memory. *Measured.*

- Code: `paseo-host.ts` `track`; orchestrator reconcile (refetch after reconnect).
- If it changes: missing-event compensation would become redundant, or new events would arrive twice.

**11. A Pi process that dies while idle produces no event; status stays `idle`; the next send throws "Pi process exited. Reload agent before sending another message."** *Read.*

- Code: `paseo-host.ts` `RUNTIME_EXITED` regex and `deliver` (calls `agent.reload` and resends once).
- If it changes: the regex would stop matching and sends would fail instead of reloading.

**12. A stopped (archived) session comes back when it receives a message**: `send()` gives no error, `archivedAt` is cleared after the turn, history is kept, old items have `turnId` null, the new turn has a `turnId`. Both providers. *Measured.*

- Code: `packages/host/src/contract.ts` case "a terminated session comes back when it receives a message, with its history intact"; `paseo-host.ts` `deliver`.
- A session stopped in the middle of a turn also comes back and remembers that turn (`packages/cli/contract/tree.contract.ts`).
- Paseo also takes a message for a stopped session whose directory was removed, and opens a turn there without an error. tropero refuses this itself: `orchestrator.ts` does not continue an agent whose worktree tropero has removed.
- If it changes: messages to stopped sessions would fail or be lost; resume-by-message would need a new call.
- Untested: sessions archived long ago, and sessions that Paseo closed by itself after an idle hour.

**13. A session started by an agent with `paseo run` is seen by tropero's reconcile** (49 to 292 s over four runs) when listing with background sessions. *Measured.*

- Code: `paseo-host.ts` `listSessions` (`includeBackground: true`, `includeArchived: false`, 200 per page, up to 50 pages).
- If it changes: agent-made sessions would go unnoticed or listing would truncate.

**14. Title set before the first turn ends is kept** (auto-naming does not overwrite it after 30 s). *Measured.*

- Code: `paseo-host.ts` `createSession` (title), `openWorkspace`/`renameWorkspace` (`setTitle`).
- If it changes: seat titles could be replaced by generated names.

## Sending messages and the queue

**15. `send` takes `activeTurnBehavior` (`queue`, `steer`, `interrupt`), `sourceAgentId`, `messageId`; all three behaviours work on Claude and Pi.** On an idle session all three open a new turn. Default for non-agent sources is `interrupt`. *Measured.*

- Code: `paseo-host.ts` `deliver` (always passes a behaviour); `adapter.ts` `DeliveryBehavior`.
- If it changes: messages could cancel running work by default.

**16. Queue for non-agent sources needs Paseo ≥ 0.18.2.** *Read.*

- Code: `paseo-host.ts` `MINIMUM_PASEO_VERSION = "0.18.2"` and `probeVersion`; `packages/host-paseo/plugin/paseo-plugin.json` `"paseo": ">=0.18.2"`.
- If it changes: the floor could move.

**17. `steer` emits no `turn_canceled`; `interrupt` emits `turn_canceled` and a new turn starts 1.0 s (Claude) / 1.6 s (Pi) later.** Pi delivers a steer after the running tool call finishes. *Measured and read.*

- Code: `paseo-host.ts` `track` (maps `turn_canceled`); `packages/runtime/src/outbox.ts` (steer/interrupt never resent).
- If it changes: a resent interrupt could cancel the new turn (measured).

**18. Resending the same `messageId` gives one copy, but the second send hangs until the original is delivered** (28 s seen on Pi; first send returned in 4 ms). *Measured.*

- Code: `paseo-host.ts` `deliver` (races send against a timeout, default 10 000 ms; returns `accepted: "unknown"`); `adapter.ts` `DeliveryAck`.
- If it changes: the timeout could be removed or might start masking real errors.

**19. After a daemon restart, a resend with an already used `messageId` is silently ignored.** *Measured.*

- Code: `packages/runtime/src/outbox.ts` (`messageId: ${message.id}.${message.attempts + 1}`); `adapter.ts` `Delivery.messageId` comment.
- If it changes: per-attempt ids would become unnecessary but harmless.

**20. Paseo's queue is lost on restart.** Claude: the queued message is gone. Pi: it is written to the timeline but never processed (empty `turnId`). The directory `agent-queues/` did not exist on disk. **Documentation disagrees:** Paseo's documentation says the queue is kept in `$PASEO_HOME/agent-queues/`, survives a restart, and holds at most 100 messages per reader. The 100 limit was not tested. *Measured.*

- Code: `packages/runtime/src/outbox.ts` (tropero keeps its own outbox and resends, D6).
- If it changes: if Paseo starts persisting the queue, resends could double-deliver unless ids still dedupe.

**21. A message queued behind a canceled turn does not open a new turn; it stays and is read with the next message, before it.** Both providers (0.18.2 and 0.19.1). *Measured.*

- Code: `packages/orchestrator/src/halts.ts` (halt cancels turns); contract case in `packages/host/src/contract.ts`.
- If it changes: halted seats could start a turn from a queued message.

## Transcripts and receipts

**22. `turnId` exists only in daemon memory: after a restart or archive every old item has `turnId` null; turn-killed items lose it; a message that never reached the agent also has none.** Turn-end events carry `turnId`. *Measured.*

- Code: `adapter.ts` `TranscriptEntry.turnId` comment and `wasProcessed` (receipt = has `turnId`, or is immediately followed by agent output); `packages/orchestrator/src/orchestrator.ts` (uses `wasProcessed`); `paseo-host.ts` `track` (`turn_ended.turnId`).
- If it changes: receipts could be simplified, or mis-read if `turnId` semantics change.

**23. A message sent to an idle session shows in the transcript within the wait tropero allows (120 s).** *Measured.*

- Code: outbox receipt checks (`packages/runtime/src/outbox.ts`).
- If it changes: receipts would be declared missing too early.

**24. tropero marks its messages in the transcript with `<tropero-message id="…"/>`.** Paseo stores the text verbatim. *Measured and read.*

- Code: `packages/runtime/src/outbox.ts` `wrapMessage`; `packages/orchestrator/src/intent.ts` (`TROPERO_MARK`).
- If it changes: if Paseo rewrote message text, receipts would fail.

**25. Subscribing right after create misses `turn_started` of the first turn; assistant text arrives in small chunks; `waitForFinish().lastMessage` and a refetch with `tail` limit 1 `wholeTurns` give the last turn.** *Measured.*

- Code: `paseo-host.ts` `readLastTurn` (tail limit 1, whole turns), `readTranscript` (tail 200), `track`; `adapter.ts` `subscribe` comment ("host does not replay missed events").
- If it changes: event-driven paths might start working without refetch.

**26. Timeline reads truncate: 64 KiB per tool call, 256 KiB per item, 200 rows default.** *Read.*

- Code: `paseo-host.ts` `readTranscript` (limit 200).
- If it changes: long outputs could be cut at a different size.

**27. There is no global turn-end event and no heartbeat; the SDK has no connection event.** *Read.*

- Code: `paseo-host.ts` `pollConnection` (every 200 ms), per-session `track`.
- If it changes: polling could be replaced by events.

**28. The SDK re-registers timeline subscriptions after a daemon restart.** (0.18.2 and 0.19.1) *Measured.*

- Code: `paseo-host.ts` `track` (on `agent.timeline.error` it forgets the track; comment cites this measurement).
- If it changes: sessions would stop reporting turn ends after a reconnect.

## Stopping, archiving and parent links

**29. `archive()` alone stops a session: cancels the turn in 3–4 s, status `closed`, `archivedAt` set, hidden from list, one fewer child process.** Other ways: CLI `paseo stop` ~2 s idle, reusable; MCP `cancel_agent` 1.5–1.7 s idle; `kill_agent` → closed but still listed; CLI `delete` removes. *Measured.*

- Code: `paseo-host.ts` `terminate` (= `archive`).
- If it changes: `terminate` might leave processes alive or delete data.

**30. Cancel-without-stop is not in the public SDK; it is reachable as MCP tool `cancel_agent` at the daemon's `/mcp/agents` (no auth on localhost, 43 tools).** Cancel on a turn running `sleep` returns in 22–70 ms on Claude and Pi, the session goes idle, the shell dies within 0.5 s, and the next message opens a normal turn. *Measured.*

- Code: `paseo-host.ts` `cancelTurn`; `packages/orchestrator/src/halts.ts`; `orchestrator.ts`.
- If it changes: halt would fail if the MCP route or tool name changed.

**31. A full stop kills the agent's shell in 0.5–1.4 s; stopping four idle sessions takes 3.45 s sequentially, 0.86 s in parallel; halt measured at 345 ms with shell death at 1 048 ms.** *Measured.*

- Code: `packages/orchestrator/src/halts.ts`.
- If it changes: halt timing expectations change.

**32. Paseo stopping a session also stops sessions whose `paseo.parent-agent-id` label points to it (same workspace) — archive cascades parent first, then children.** (D54) *Measured and read.*

- Code: `paseo-host.ts` `PARENT_LABEL`, `detach` (renew detaches agents first); tropero's own stop goes children first (`packages/orchestrator/src/halts.ts` `types.ts` `budget.ts` `stopTree`); `adapter.ts` `terminate`/`detach` comments.
- If it changes: renew could kill agents it meant to keep, or trees could leave orphans.

**33. Stopping a parent does not stop a child placed in another workspace.** *Measured.*

- Code: `adapter.ts` `terminate` comment ("Paseo 0.18.2 leaves it alive"); tropero stops children itself (`stopTree`).
- If it changes: children might be stopped twice (harmless) or tropero could rely on Paseo.

**34. The parent link is only a label (`paseo.parent-agent-id`); labels cannot be changed through the public SDK; the parent is not notified when a child finishes.** *Measured and read.*

- Code: `paseo-host.ts` `toSession` (parentId from label), `detach`; plugin `server/attach.ts` `skips`.
- If it changes: parent detection and plugin skip rules would break.

## Workspaces and metadata

**35. `workspaces.open(path)` opens a workspace with no agent (73 ms) and is idempotent; with several workspaces on one path it returns the oldest, consistently.** *Measured.*

- Code: `paseo-host.ts` `openWorkspace` (+ `setTitle`), `createSession` apart path; `adapter.ts` `openWorkspace` comment.
- If it changes: the mailbox workspace (D111) would multiply.

**36. An archived workspace leaves the list; reopening the same path returns the same workspace with its metadata (including keys written while archived) and unarchives its agents (still closed), in ~321 ms.** *Measured.*

- Code: `paseo-host.ts` `openWorkspace`; `packages/orchestrator/src/remote.ts` (mailbox).
- If it changes: mailbox records could be lost on reopen.

**37. `workspaces.ref(id).refresh()` returns null both for an archived workspace and for a nonexistent id, locally and through a route.** *Measured.*

- Code: `paseo-host.ts` `readWorkspace` (comment cites the measurement); `adapter.ts` `readWorkspace` comment.
- If it changes: tropero could no longer treat null as "gone or archived".

**38. `setMetadata` patches per key: 20 concurrent writes from each side give all 40 keys; `null` deletes a key; unknown id fails with "Workspace not found"; no size limit hit (1 M-char value 24 ms; 1000×200 keys 8 ms); ~3 ms local or via route.** *Measured.*

- Code: `paseo-host.ts` `patchWorkspace`; `adapter.ts` `patchWorkspace` comment; `packages/orchestrator/src/remote.ts` (one key per record, D112).
- If it changes: concurrent writers could overwrite each other's records.

**39. `workspaces.list` is paginated with at most 200 per page; a `workspace_update` event is sent on writes (tropero does not use it).** *Measured.*

- Code: `paseo-host.ts` `listWorkspaces`, `findWorkspaces` (200 per page).
- If it changes: listing could truncate.

**40. A linked Git worktree is a separate Paseo project keyed by its exact path; opening a workspace creates a project for that directory.** *Measured.*

- Code: `paseo-host.ts` `listProjects`; `adapter.ts` `HostProject`.
- If it changes: project grouping shown to users changes.

**41. `setTitle` on an agentless workspace shows in both `title` and `name`.** *Measured.*

- Code: `paseo-host.ts` `renameWorkspace`, `openWorkspace`.
- If it changes: workspace names shown to users differ.

**42. Archiving a Paseo-made worktree deletes the directory (including uncommitted and ignored files, without warning) and the Git worktree entry, and keeps the branch and its commits.** No merge, diff or status API in the SDK. **Documentation disagrees:** Paseo's documentation (main branch) says `archive_workspace` keeps a dirty worktree unless forced; the 0.18.2 code has no force flag. CLI help says the branch is removed; the code keeps it. *Measured and read.*

- Code: tropero makes its own worktrees with Git (`packages/git/src/worktree.ts`) instead of Paseo's.
- If it changes: nothing in tropero, unless it starts using Paseo worktrees.

**43. A session whose cwd is a `git worktree add` directory runs there, gets its own workspace, and stopping it does not touch the directory or `git worktree list`.** *Measured.*

- Code: `packages/git/src/worktree.ts` and orchestrator worktree flow.
- If it changes: stopping an agent could remove its worktree.

## Hosts and routes (two daemons)

**44. `hosts.list()` returns `self.serverId` and registered hosts; `hosts.client(serverId)` opens a route in 6 ms; a route is one hop and one way (the registered host cannot call back).** Two daemons on one machine, A registered B. A second hop fails with `unsupported_capability`. *Measured and read.*

- Code: `paseo-host.ts` `directory`, `across`; `adapter.ts` `HostPeer`, `directory` comments; `packages/orchestrator/src/remote.ts` (the side with a route carries mail both ways, D111).
- If it changes: the mail-carrying direction logic would need review.

**45. `hosts.client` with an unknown serverId fails with `host_unknown`.** *Measured.*

- Code: `paseo-host.ts` `across` (`host_unknown` → `target_not_found`).
- If it changes: unknown peers would surface as generic errors.

**46. When the remote daemon stops, route calls fail at once with `DAEMON_CONNECTION_LOST` (no hang); the first good read comes ~33 s after it is back, with no client action; metadata survives the restart.** `DAEMON_CONNECTION_LOST` does not say whether a write applied. *Measured and read.*

- Code: `paseo-host.ts` `across` (drops the route, reports `host_unavailable`; comment cites the measurement); `adapter.ts` comment ("with a write, unknown whether it applied"); `packages/orchestrator/src/remote.ts` (at-least-once delivery, receiver dedupes, D112).
- If it changes: retry and dedupe rules may need review.

**47. Two clients with the same `clientId` on one daemon: the second closes the first's routes (`DAEMON_CONNECTION_LOST`, `permission_denied`); direct calls keep working; new routes work for both.** *Measured.*

- Code: `paseo-host.ts` (clientId `"tropero"`; `across` reopens a route after a failure).
- If it changes: route churn from CLI commands would disappear or worsen.

**48. Each daemon has its own `serverId` (stable across restarts; from `$PASEO_HOME/server-id` or `PASEO_SERVER_ID`), but two daemons on one machine self-report the same label (the OS host name, which often contains the user's name). A registered host's label is what the user typed at `paseo host add --label`.** *Measured and read.*

- Code: `packages/orchestrator/src/remote.ts` (keys by `serverId`, name dedupe); `packages/cli/src/config.ts` `peers.name` (D113).
- If it changes: peer naming could collide or leak a host name into prompts.

**49. Untested: routes through Paseo's relay (two machines on different networks).** All route measurements were direct TCP on one machine. *Read.*

- Code: `packages/orchestrator/src/remote.ts`.
- If it changes: latency and reconnect time over relay are unknown.

## Plugins

**50. Plugin API surface: `addScreen`, `addSidebarHeaderItem`, `defineRpc`, `defineSubscription`, `addHook("agent.open.before")` — the same in 0.18.2 and 0.19.1. Paseo makes no stability promise for the plugin API.** *Measured and read.*

- Code: `packages/host-paseo/plugin/index.server.ts` (`server.handle`, `server.addHook("agent.open.before")`); client files under `packages/host-paseo/plugin/`.
- If it changes: the plugin would fail to load.

**51. The `agent.open.before` hook runs on every session open, including tropero's own; its input `mcpServers` is always `{}` in 0.18.2; a duplicate MCP server name makes the open fail; a hook error fails the open.** *Measured and read.*

- Code: `packages/host-paseo/plugin/server/attach.ts` `skips` (checks purpose, background, server name, labels `tropero.*`, `paseo.parent-agent-id`, `paseo.schedule-id`) and `attach` (catches all errors, returns `undefined`); `ATTACH_TIMEOUT_MS = 2500`.
- If it changes: manual sessions might fail to open.

**52. `paseo plugin install` twice on one directory is refused ("Plugin ID … is already configured"); updates go through `paseo plugin reload tropero`, which recompiles.** *Measured.*

- Code: user-facing text in `packages/host-paseo/plugin/server/tropero.ts`, `watch.ts`, `index.server.ts`; `packages/host-paseo/src/plugin.ts` (`PLUGIN_DIR`).
- If it changes: the upgrade instructions would be wrong.

**53. Plugin manifest `requirements` is strict and only knows `paseo` in 0.18.2; adding `app` breaks loading on 0.18.2.** *Read.*

- Code: `packages/host-paseo/plugin/paseo-plugin.json` (`"paseo": ">=0.18.2"` only).
- If it changes: more requirement keys could be declared.

**54. Plugins are off by default (`pluginsEnabled`), run as an unsandboxed forked child, are not restarted automatically, have a 30 s RPC timeout, and `plugin.*` needs `daemon.manage`.** *Measured and read.*

- Code: `packages/host-paseo/plugin/index.server.ts` (`ACT_TIMEOUT_MS = 120 000` for decisions); `server/tropero.ts` `ask` (own timeout, never throws).
- If it changes: long decisions could be cut at the RPC timeout. Note: the 120 s plugin timeout is longer than the 30 s RPC timeout read in source; no measurement in the sources reconciles the two.

**55. A manual session becomes `lead-1` after 5 s (6 s on 0.19.1); Paseo compiles the plugin client half to 17 478 chars; a session with the tools carries about 1 000 tokens of rules plus about 2 300 of tool descriptions on every turn; 3 h soak RSS 126→142 MB.** *Measured.*

- Code: `packages/host-paseo/plugin/server/attach.ts`.
- If it changes: cost figures in docs would be stale.

## Models, usage and context

**56. `lastUsage` covers only the latest turn and is not persisted; `usage_updated` replaces it, `turn_completed` merges into it.** *Measured and read.*

- Code: `paseo-host.ts` `toSession` (usage keys `inputTokens`, `cachedInputTokens`, `outputTokens`, `totalCostUsd`, `contextWindowUsedTokens`, `contextWindowMaxTokens`); `adapter.ts` `TurnUsage`, `HostSession.usage`.
- If it changes: usage figures could be double-counted or missing.

**57. Claude: `turn_completed` carries per-turn usage, and `totalCostUsd` is a running total of the query (must be diffed). Pi: `turn_completed` carries no usage; `PiUsagePoller` calls `get_session_stats` every 3 s and gives session totals arriving after the turn; cost 0.** (0.18.2, Pi 1.7.0) *Measured and read.*

- Code: `paseo-host.ts` `CAPABILITIES.usage` (`claude: "turn"`, `pi: "session"`), `track`; `adapter.ts` `ProviderCapabilities.usage`.
- If it changes: per-task usage accounting would be wrong.

**58. Claude reports context size (~8000 tokens for a small task); Pi does not report it per turn.** *Measured.*

A one-turn task counts far more tokens on Pi than on Claude (input plus output, cache reads not counted). Keep this in mind when you set `limits.taskMaxTokens` and `limits.treeMaxTokens`:

| Provider | Tasks | Most tokens | Average |
| --- | --- | --- | --- |
| Claude Haiku | 29 | 2 257 | 675 |
| Pi | 25 | 30 839 | 13 487 |

- Code: `packages/orchestrator/src/orchestrator.ts` (`contextWindowUsedTokens`); `packages/orchestrator/src/root-health.ts` `adviseRenew` (threshold `retireContextTokens`, D32).
- If it changes: renew advice would start or stop working for Pi.

**59. There is no pre-compaction hook; compaction must be inferred from context size.** Two compactions were seen in one real run, and the assignment was sent again each time. Pi keeps 16 384 tokens in reserve for a compaction. *Measured and read.*

- Code: `packages/orchestrator/src/root-health.ts` (context threshold).
- If it changes: a hook could replace the threshold.

**60. `listModels` gives models per provider; thinking values: Claude low/medium/high/max (+xhigh), Pi off..max; a wrong Pi value silently becomes medium. Model/thinking/mode can change mid-session only through MCP `update_agent`, CLI or internals; `setOptions` live only for Claude fast_mode/ultracode.** *Read.*

- Code: `paseo-host.ts` `listModels`; `adapter.ts` `HostModel`, `SessionSpec.thinking` (`thinkingOptionId`).
- If it changes: invalid thinking values might fail loudly.

**61. The daemon version is at `GET /api/status` (`version`); the SDK does not expose it.** *Measured.*

- Code: `paseo-host.ts` `probeVersion`.
- If it changes: version check would fail.

## Claude Code specifics

**62. MCP servers can be given per session as `{type:"http", url, headers}` (also stdio, sse); Claude names tools `mcp__<server>__<tool>`; `toolPolicy.preapproved` works on Claude; without it Claude asks permission and `pendingPermissions`/`respondToPermission` work.** (0.18.2, Claude Code 2.1.317) *Measured.*

- Code: `paseo-host.ts` `createSession` (preapproved kind mcp), `CAPABILITIES.claude` (`preapproveMcpTools`, `permissionRequests` true); `adapter.ts` `McpServerSpec`.
- If it changes: agents would block on permission prompts.

**63. Claude has 5 permission modes; tropero uses `bypassPermissions`, which works via Paseo.** *Measured.*

- Code: `paseo-host.ts` `UNATTENDED_MODE` (`claude: "bypassPermissions"`).
- If it changes: unattended sessions would ask for permission.

**64. Tool allowlist: `options.extraArgs = { tools: "Read,Glob,Grep", "strict-mcp-config": null }` gives exactly those tools and no inherited MCP; without it a default session on the test machine carried ~95 inherited MCP tools. Restriction is enforced (a scout could not create a file; an implementer could).** (0.18.2, Claude Code 2.1.317) `--tools` needs `Skill` listed for skills. *Measured and read.*

- Code: `paseo-host.ts` `CLAUDE_TOOLS`, `CLAUDE_ALWAYS = ["ToolSearch"]`, `claudeToolOptions`; `packages/orchestrator/src/orchestrator.ts` (refuses orchestrate mode when `restrictCapabilities` is false).
- If it changes: restricted seats could gain tools or lose MCP.

**65. The native subagent tool (`Agent`, formerly `Task`) and other human-in-the-loop or self-scheduling tools are banned in unattended sessions.** *Measured and read.*

- Code: `paseo-host.ts` `CLAUDE_UNATTENDED_DENY`.
- If it changes: renamed tools would slip through the deny list.

**66. An orchestrating Lead on Claude used tools Glob, Grep, Read, Skill, ToolSearch.** *Measured.*

- Code: `paseo-host.ts` `CLAUDE_ALWAYS` and capability groups.
- If it changes: group mapping may need new tools.

**67. Paseo only appends to the system prompt (preset `claude_code` append); `systemPromptMode: replace` is unsupported.** *Measured and read.*

- Code: `paseo-host.ts` `CAPABILITIES.claude.replaceSystemPrompt = false`.
- If it changes: replace mode could be enabled.

**68. Claude pushes long commands to the background and ends the turn; `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` prevents it (2 runs).** (Claude Code 2.1.317) *Measured.*

- Code: `paseo-host.ts` `CLAUDE_UNATTENDED_ENV`.
- If it changes: turns could end before work finishes.

**69. `extraArgs.settings` is merged into Claude `Options.settings`; Paseo registers its own Stop hook and uses `settingSources` user/project/local; Claude options are strict with no plugins.** *Read.*

- Code: `paseo-host.ts` `claudeOptions` (`extraArgs.settings = JSON(providerSettings)`); `adapter.ts` `SessionSpec.providerSettings`.
- If it changes: room settings such as `claudeMdExcludes` would not apply.

**70. Config dir: `CLAUDE_CONFIG_DIR` works through Paseo; login is stored in the macOS Keychain item `Claude Code-credentials`, suffixed by the first 8 hex chars of SHA-256 of the config path, so a new config dir is "Not logged in". `claude auth login/logout` work with `CLAUDE_CONFIG_DIR`; `claude auth status` prints JSON `loggedIn` in ~0.17 s (exits non-zero when logged out but still prints JSON).** (2.1.317, macOS) *Measured.*

- Code: `rooms.ts` `claude`, `askClaude` (reads stdout first), `loginCommand`.
- If it changes: room login detection would misreport.

**71. `CLAUDE_SECURESTORAGE_CONFIG_DIR=""` makes Claude Code use the default login while keeping all other config in the room. Undocumented; works direct and through Paseo; measured on macOS only, not on Linux.** (2.1.317) *Measured.*

- Code: `rooms.ts` `claude` (shared login), `askClaude` (removes the variable from the probe's inherited env).
- If it changes: rooms without their own login would fail at the first turn.

**72. `CLAUDE_CONFIG_DIR` alone does not keep the user's `CLAUDE.md` out (parent directories' `.claude/CLAUDE.md`, the user's global file and rules still load); `claudeMdExcludes: ["<user claude dir>/**"]` through `--settings` fixes it.** (2.1.317) *Measured.*

- Code: `rooms.ts` `claude` (`settings.claudeMdExcludes`); `adapter.ts` `providerSettings` example.
- If it changes: user instructions would leak into agents.

**73. Paseo stores agent env vars in plain text and reuses them on resume.** *Measured.*

- Code: `rooms.ts` `Room.env` (paths and flags only); `adapter.ts` `SessionSpec.env` comment (only exception: the session's own MCP token, D109).
- If it changes: no break; the restriction stays prudent.

**74. Sandbox (Claude Code 2.1.317): the shell's writable temp is `/tmp/claude-<uid>` (its TMPDIR); it cannot write `/tmp`, `/private/tmp`, `/var/tmp`, the user temp dir or home. Four sandbox configs measured; none enabled by default. Sandbox covers Bash only. `blockWritesOutsideWorkingDirectories` needs ≥ 2.1.314; `denyInsteadOfPrompting` needs ≥ 2.1.319 (not on 2.1.317).** *Measured and read.*

- Code: nothing at run time; `packages/cli/contract/sandbox.contract.ts` keeps the measurement, and tests that write temporary files in a sandboxed agent use that directory.
- If it changes: sandboxed tests writing temp files would fail.

**75. `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1` is set in the room env.** Source: the room code only (`rooms.ts`). *Read.*

- Code: `rooms.ts` `claude`.
- If it changes: agents may write memory into the room.

## Pi specifics

**76. Pi takes MCP servers since Pi 0.99 (installed 1.7.0) but rejects agent creation with `toolPolicy.preapproved`; Pi has no permission modes and no permission requests.** *Measured.*

- Code: `paseo-host.ts` `CAPABILITIES.pi` (`preapproveMcpTools: false`, `permissionRequests: false`), `createSession` (rejects preapproved tools for Pi), `UNATTENDED_MODE.pi = null`; `adapter.ts` `preapprovedTools` comment.
- If it changes: Pi creation would fail or gain prompts.

**77. Pi declares exactly 4 native tools (read, bash, edit, write) even with extensions, and has no per-agent option to restrict them through Paseo** (Pi itself has `--tools` flags). (Pi 1.7.0) *Measured and read.*

- Code: `paseo-host.ts` `CAPABILITIES.pi.restrictCapabilities = false`, `createSession` (rejects `capabilities` for Pi); `packages/orchestrator/src/orchestrator.ts` (orchestrate/supervisor seats refused on Pi).
- If it changes: Pi could host restricted seats.

**78. Pi 1.7.0 exposes MCP tools in `codemode` by default (the model must call `searchTools()`); an entry in the agent dir's `mcp.json` with `exposure: "direct"` wins over the server registered by the host, and the bearer token can be read from an env var.** (Pi 1.7.0, Paseo 0.18.2, D109) *Measured.*

- Code: `rooms.ts` `declareMcp`, `MCP_TOKEN_ENV = "TROPERO_MCP_TOKEN"`; `packages/orchestrator/src/orchestrator.ts` (puts the token in env); `orchestrator/src/types.ts` `mcpTokenEnv`.
- If it changes: Pi agents would not see tropero's tools directly.

**79. Pi asks for the MCP tool list ~50 ms after process start, before tropero writes the session row; Pi connects to MCP servers only at startup (an agent created just before tropero died loses its tools until restart).** *Measured.*

- Code: tropero keys the served tool list by token (D66), in the MCP server code; `orchestrator.ts`.
- If it changes: the token-keyed record could be simplified.

**80. Neither Claude Code nor Pi re-fetches the tool list between turns.** *Measured.*

- Code: ledger records the tool list served per token (MCP server side); not found in `packages/host*`.
- If it changes: tool lists could be changed mid-session.

**81. `PI_CODING_AGENT_DIR` moves the whole agent dir and works through Paseo; `auth.json` as a symlink is accepted; `pi list` is empty in a fresh room.** (Pi 1.7.0) Pi keeps keys in `auth.json` and endpoints in `models.json`. *Measured and read.*

- Code: `rooms.ts` `pi` (symlinks `auth.json` and `models.json`), `loginCommand` (unlinks the symlink before `pi auth login`).
- If it changes: Pi rooms would lose their login.

**82. An orchestrating Lead on Pi was refused (no tool restriction).** *Measured.*

- Code: `orchestrator.ts`.
- If it changes: Pi could host an `orchestrate` Lead, a Manager and the Chief.

## Git specifics

**83. `merge-tree --write-tree` exists from Git 2.38; exit code 1 does not only mean conflict.** *Measured and read.*

- Code: `packages/git/src/run.ts` `MIN_GIT = [2, 38]`; `packages/git/src/integrate.ts` (`merge-tree --write-tree --name-only -z`, `allow: [1]`).
- If it changes: candidate commits for submissions could not be built.

**84. An agent can write the shared repo config (`core.hooksPath`, `core.fsmonitor`), which would run code inside tropero's Git calls; tropero disables both on every call.** *Read.*

- Code: `packages/git/src/run.ts` `HARDENED = ["-c","core.hooksPath=/dev/null","-c","core.fsmonitor=false"]`; `packages/git/src/prepare.ts` (hooks, fsmonitor, bundle URI, submodules off on clone).
- If it changes: if Git renamed these keys, hardening would silently lapse.

**85. Two parallel worktree removals in one repo can crash `git worktree list` ("failed to read '.git/worktrees/<name>/locked'", ~1 in 1500); the state passes in milliseconds.** (Git 2.54) *Measured.*

- Code: `packages/git/src/repo.ts` `listWorktrees` (retries once after 50 ms on exit 128); `packages/orchestrator/src/work.ts` (removals per repo serialized).
- If it changes: the retry and serialization could be dropped.

**86. `rev-parse --verify --quiet` exits 1 only for "not found / not a commit"; other failures mean a broken repo or not a repo.** (Git 2.54) *Measured.*

- Code: `packages/git/src/repo.ts` `resolveCommit` (`allow: [1]`), used in `worktree.ts`.
- If it changes: a broken repo could be read as "branch gone".

**87. `git ls-remote --get-url` applies `insteadOf` rules from the local config of the repo in the current directory; `git clone` does not read it. `includeIf "gitdir:<dir>/"` applies to a clone into that dir and to `ls-remote` in a repo there, not when run from `/`. `GIT_DIR` pointing at a nonexistent path makes commands fail.** (Git 2.54.0) *Measured.*

- Code: `packages/git/src/prepare.ts` `asIfClonedTo` (asks from a temporary empty repo beside the target), `calledFrom`, `ls-remote --symref`.
- If it changes: the resolved clone URL could differ from what a clone uses.

**88. `git grep -lza -E '(^|[[:space:]])filter=' <commit> -- ':(glob)**/.gitattributes'` lists `.gitattributes` files declaring filters directly from a commit's tree, without checkout.** (Git 2.54.0) *Measured.*

- Code: `packages/git/src/prepare.ts` (with `--no-recurse-submodules`, `allow: [1]`).
- If it changes: filter detection before checkout would miss files.
