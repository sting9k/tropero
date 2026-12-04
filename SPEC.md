# tropero: specification

What tropero must do. Each rule is one or two sentences and names the decision behind it; the reasoning is in [DECISIONS.md](DECISIONS.md) and is not repeated here. How to use each feature, with examples, is in [docs/](docs/). Work ahead is in [ROADMAP.md](ROADMAP.md).

- [1. Goal and principles](#1-goal-and-principles)
- [2. Architecture](#2-architecture)
- [3. Words used](#3-words-used)
- [4. Requirements](#4-requirements)
- [5. Fixed limits](#5-fixed-limits)
- [6. Out of scope](#6-out-of-scope)
- [7. What was verified, and where](#7-what-was-verified-and-where)
- [8. Known defects, accepted](#8-known-defects-accepted)

## 1. Goal and principles

tropero coordinates coding agents in four tiers, on top of the [Paseo](https://paseo.sh) daemon, with Claude Code and Pi:

```text
you ─▶ Chief ─▶ Manager ─▶ Lead ─▶ agent ─▶ agent
       (one)    (one per    (many)  (does the work)
                 project)
```

- An **agent** does one task and reports.
- A **Lead** is the session you talk to. It splits work into tasks and gives them to agents.
- A **Manager** gives the Leads of one project their work, each on a branch of its own, and decides what is integrated.
- The **Chief** is where you ask for work without choosing who does it.

Every tier is optional above the Lead: one Lead with its agents is a complete setup.

Two principles run through every rule below.

1. **Downwards, your words do not change.** What you said travels to every agent as text tropero copies, never as a retelling by the session in between. A session may add to it; it cannot edit it (D24, D70, D100).
2. **Upwards, a claim is not evidence.** A result travels by reference, with the agent's account kept apart from what tropero measured itself. What a machine can check, a machine checks: criteria are numbered and answered one by one, lanes are read from commits, gates are your commands (D21, D22, D23, D74, D78).

A third follows from them: **you are asked rarely, and at the right place.** Nothing that cannot be undone, and nothing that widens what a session may do, happens without you; everything that waits for you is in one list (D39, D103).

## 2. Architecture

```text
              you
   ┌───────────┼────────────┐
 Paseo app   tropero CLI   Paseo plugin (optional)
   │           │            │
   ▼           ▼            ▼
 Paseo daemon ◀─ WebSocket ─▶ tropero daemon
   │            (public SDK)   ├─ orchestration core (imports nothing of Paseo)
   │                           ├─ SQLite ledger
   ▼                           ├─ outbox and deliverer
 Claude Code, Pi ── MCP ─────▶ └─ MCP server: tools per session
```

- tropero is its own process beside the Paseo daemon (D1). It talks to Paseo only through the public client SDK (D2), from Paseo 0.18.2 up (D3).
- All state is in tropero's own SQLite ledger (D4). Paseo's queue is only a channel (D6).
- Agents reach tropero through its MCP server; each session has its own token, and the token decides which tools it sees (D5, D106).
- There is exactly one thin Paseo plugin, and nothing depends on it (D8, D120). It is the main way to use tropero, and the command line stays complete (D128).

### Packages

| Package | Contents |
| --- | --- |
| `@tropero/core` | Ids, structured errors, the message envelope. Depends on no host. |
| `@tropero/host` | The `HostAdapter` interface, an in-memory fake host, the contract suite an adapter must pass. |
| `@tropero/ledger` | The SQLite ledger: schema, upgrades, transactions, leases. |
| `@tropero/runtime` | Outbox, session tracking, reconciliation between the ledger and a host. |
| `@tropero/host-paseo` | `HostAdapter` for Paseo, and the folder of the Paseo plugin (`plugin/`). |
| `@tropero/definitions` | Agent definition files, their layers, project trust, translation to launch options. |
| `@tropero/git` | The one layer every Git command goes through (D81): repository facts, worktrees, the proof that removing one loses nothing, building and landing an integration. |
| `@tropero/project` | `.tropero/project.json`: reading a project's gates from a commit, running a gate with a time limit and a log. |
| `@tropero/orchestrator` | Every rule of section 4. |
| `@tropero/rooms` | The per-agent configuration directories. |
| `@tropero/mcp` | The MCP endpoint. |
| `@tropero/cli` | The `tropero` command and the daemon. |

Import rules, each held by a test. What each package may import is listed in `packages/core/test/boundaries.test.ts`.

- Only `host-paseo` imports Paseo libraries.
- `HostAdapter` exposes no Paseo type, so another host can implement it. What a host must provide is listed in [packages/host/README.md](packages/host/README.md).
- The plugin is a relay: it imports only the plugin SDK, React, React Native, TanStack Query, zod and, in its server half, Node's own modules. It keeps no data and reaches tropero through the control API alone.

How each primitive maps to Paseo, with what was measured, is in [docs/paseo-notes.md](docs/paseo-notes.md).

### Structured errors

Every refusal is a structured error: a category, the operation, a sentence, and where possible the next step the caller can take. A tool never fails with a bare message.

## 3. Words used

| Word | Meaning |
| --- | --- |
| Session | One conversation on the agent host. |
| Seat | A Lead, a Manager or the Chief as tropero knows it: one row with a name such as `lead-1`. Its *holder* is a host session, and `tropero renew` changes the holder, not the seat (D32, D56). |
| Agent | A session started by `delegate_agent`. It has an *owner*: the session that started it. |
| Tree | A Lead and every agent under it, at any depth (D44). |
| Task | One assignment to an agent, with a *ticket* that names it. |
| Project | A Git repository with all of its worktrees, or a directory that is not in one (D57). |
| Lane | The paths an agent or a Lead may change (`writes`). |
| Gate | A command of yours in `.tropero/project.json`, such as the test suite, that a branch must pass before it is integrated (D74). Only these are called gates. |
| Target branch | The branch a Manager's work lands on: the branch checked out in the Manager's directory (D83). |
| Staff | The seats a supervisor supervises directly: a Manager's Leads; the Chief's Managers, and Leads of projects without a Manager (D58). |
| Updates message | The one message, starting with `[tropero]`, that carries a session's results, questions, notes and mail together (D17, D59). |
| Item | One entry of `tropero inbox`: something that waits for you (D39). |
| Assignment, work | A piece of work a Manager gave to a Lead with `delegate_work` (D69). |
| Ref | A name for stored text: `result:scout-1#4` for a result, `intent:3` for your words. |
| Room | tropero's own configuration directory for one kind of agent (D14). |
| The person, you | The human user. In messages to agents tropero says "the user". |

## 4. Requirements

### 4.1 Delegation

- **Starting an agent.** `delegate_agent` checks the caller's rights, records the intent in the ledger first, creates the session, and returns as soon as the agent is accepted. It never waits for the work. A failed creation is rolled back.
- **Who may delegate.** A Lead always. An agent when its definition lists `agents` and it is above the deepest level, counted along the chain of owners from the top (D25). An agent that cannot delegate does not see the tool.
- **Limits kept in the ledger** (D25): agents working at once for one owner, agents open at once in a tree, delegations within one task, resumes of one session, depth. Parallel calls cannot pass a limit. Lowering the depth does not stop running agents.
- **An agent that loses the right to delegate keeps its owner tools** while it still has agents, so it can answer, read and stop them (D25).
- **Acceptance criteria are required.** A delegation without `acceptance` is refused, naming the field. tropero numbers the criteria `A1…` and the agent can never change them (D22).
- **Your words go along, unchanged.** Every assignment carries what you said to the root session, copied by tropero, with a note of whom you were speaking to and that instructions about organising the work were for that session (D24, D46, D100). A re-sent or continued assignment carries them again.
- **Constraints flow down.** The delegator's constraints bind every agent below, without being retyped (D42, D92).
- **Lanes.** An agent with the `edit` group has a lane (`writes`). Two agents of the same tree working at the same time in the same directory cannot hold overlapping lanes: the second is refused, naming the first. Agents of different Leads in one directory are not checked against each other. An agent with `shell` but without `edit` holds no lane, although it can still write files. Letter case is ignored, as on the default disks of macOS and Windows; on Linux two paths that differ only in case count as overlapping. An answer cannot widen a lane; only `writes` on `reply_agent` can (D27, D43, D78).
- **A registered agent is checked again.** When a new agent's session is ready, tropero checks that its owner is still on the same task. If not, the agent is stopped and not recorded.
- **Agents run unattended**, with an allowlist of built-in tools and no MCP server but tropero's (D7, D9, D10).
- **Model per delegation.** With `delegate.models` set, `delegate_agent` takes `model` and `thinking`, checked against the list and against the host before anything starts. With the list empty the parameters do not exist (D38, D52). Each result names the model that produced it.
- **Files and results as attachments.** `files` takes paths and result refs, on every tool that gives a task. One entry that cannot be used refuses the whole call, listing every problem.
- **Playbooks are advice.** Patterns such as maker and checker, split lanes, review panel, model council and best of N are skills in the room, loaded on demand; none is an enforced rule (D37, D49).

### 4.2 Results and evidence

- **A task ends only through `report_result`** (D18). Plain text is never taken as a result. The report carries the ticket, a status (`completed`, `partial`, `not_done`), an answer for every criterion, the gaps, and the report text (D23).
- **Report checks.** A report is refused, and nothing is recorded, when: a criterion is missing or unknown; `met` has no evidence; the status is `completed` while a criterion is not `met`; evidence cites a result of an agent below that is not `completed`; an agent under the reporter is still working or being created (D23, D26).
- **The last report counts.** A second report replaces the first. A report no longer counts when guidance, an answer, or a new question of the agent comes after it (D18).
- **`not_done` is a valid ending** and reaches the owner as an ordinary result (D23).
- **A turn that ends without a report** is answered with a reminder, `limits.maxReportNudges` times; then the task is recorded as failed (`no_report`) with the last message attached as unverified (D18). An agent whose agents are still working is waiting, and is not reminded (D26).
- **Tickets fence tasks.** Every assignment, interruption and resume issues a new ticket. A report with an old ticket is refused and names the current task (D18).
- **Exactly once.** A result is recorded, placed in the outbox, sent with a message id, and marked delivered when a receipt shows it entered a turn of its owner. tropero holds results itself and sends only when the owner is free, with at most one unconfirmed message per owner (D6, D11). Results that arrive together are sent as one message; questions and notes travel in the same message (D17).
- **A receipt** is the message seen in the owner's transcript with a turn, or followed by output of the owner. A re-send uses a new message id and happens only after the transcript shows the first one was not read. tropero looks at the last 200 entries, and before a re-send once more at the last 2 000; a message older than that is re-sent, which is accepted.
- **Which message goes with a `no_report` failure**: the last message of the latest turn tropero addressed (D15). Events from another turn are ignored.
- **After a crash.** A result reported just before tropero dies is in the ledger and is delivered once after restart. When the host dies under a running agent, the task is reported once as failed with the reason; tropero never runs a task again by itself.
- **Refs.** A result is `result:<agent>#<n>`; numbers are global and never reused. The text stays readable after its agent is gone (D21). "Not yours" and "does not exist" give the same answer, so refs cannot be probed.
- **Results are framed as the agent's words.** Closing tags and system prefixes inside a report are neutralised.
- **`resume_agent`** gives a follow-up task in the old session. Only the owner may, and only for a clean ending: the agent's own report, a stop by that owner or by you, or a stop at the tree's limit (D21, D47). It is refused for a result that is not the agent's latest, while that result is still being delivered, when the context is above `limits.retireContextTokens`, when the resume limit is reached, or when the agent's worktree is gone (D25, D29, D90).
- **`attach_handoff`** chooses which results travel up with a report, by ref. Each call replaces the previous choice.
- **`read_evidence`** reads a result or your words in pages of lines, and says so when the text has expired (D64).
- **Reading an agent.** `inspect_agent` shows tropero's records and the host's status, never a terminal. `read_agent_transcript` shows text and tool names only, inside a frame that marks it as data.

### 4.3 Questions and control

- **`await_owner` is a ticket, not a blocking call** (D16). It returns at once, the agent ends its turn, and the answer arrives as a new message. It has no deadline and survives restarts of tropero and of the host. While a question is open, another question or note is refused with the instruction to end the turn.
- **Limits per task**: `limits.maxQuestionsPerTask` questions and `limits.maxNotesPerTask` notes.
- **The ladder** (D19). An unanswered question is repeated to the owner, then moves up one owner at a time, then reaches you. It never cancels itself and never goes silent. A level above cannot answer for the owner; only the owner and you can. The Chief is not a rung (D105).
- **You can answer any question** with `tropero answer`; the owner is told (D19).
- **`steer_agent`** sends guidance into the running turn and is never re-sent. Guidance that did not arrive is reported to the owner (`guidance_lost`); it does not fail the task.
- **`interrupt_agent`** replaces the whole task, criteria included, in the same session, and exactly one result arrives, for the new task. Its parameters are checked before any agent below is stopped. It resets the task's limits.
- **`stop_agent`** stops the agent and everything under it, innermost first, and leaves no orphan. No result message is sent: the tool's answer carries the agent's last message and a ref that can be resumed (D17). An agent the host would not stop is reported; its owner is kept so the call can be repeated.
- **An old command cannot hit a new task.** A stop or change addressed to an earlier task of the same agent is ignored.
- **The person acts with the owner's rights** (D33, D45). `tropero call` runs an owner's tool in its place, with the same checks; an agent's own tools cannot be called. The owner is told, word for word, what you did, and what you typed joins the tree's record of your words, labelled as said at the command line (D46). The agent gets your words as yours, from "the user, in place of lead-1", not quoted as another session's text.

### 4.4 Health and budgets

tropero watches; it reports to the owner; it never repairs by itself (D28).

- **Limits per task**: turns, tokens, working time. Over a limit the agent is stopped and its owner gets exactly one failed result that names the limit. Replacing the task resets them.
- **Working time** is counted in steps between checks, each capped at `limits.activeStepMaxSeconds`, so a sleeping machine or a stopped tropero barely counts. Waiting for the owner does not count.
- **Stalls and loops.** A running agent with no new step for `limits.stalledAfterSeconds` is reported. Calls to tropero's tools that repeat with the same arguments and get the same answer are noted to the agent at `limits.repeatNoteAt` and reported to the owner at `limits.repeatAlertAt`; the alert closes when the turn ends. tropero does not see the host's own tools, so a loop of shell commands or file reads is not counted (D28).
- **Strangers.** A session on the host that names a tropero agent as its parent but is not in the ledger is reported once to that agent's owner. tropero never stops or deletes it: Paseo stops it together with the agent that opened it. Strangers of an agent that has finished are not reported.
- **A dead agent** gives its owner one failed result with a reason code such as `turn_failed`, `quota` or `auth`; nothing is made up.
- **After a compaction** of an agent's context, tropero sends the assignment again, with the guidance and answers already given (D29).
- **Context size.** A result from an agent that ended at `limits.largeContextTokens` or more advises starting a fresh agent with the ref. Above `limits.retireContextTokens` a session cannot be continued. Both need a provider that reports context size.
- **Usage** is summed per session and reported per tree (D34). The model actually used is recorded with each agent session. Turns that run while tropero is off may not be counted.
- **The tree limit** (D35, D47). At `limits.budgetWarnRatio` the Lead and you are told. At the limit every agent in the tree is stopped with `tree_budget_exceeded`, the Lead keeps running but cannot start or continue agents, and the matter is in your inbox. `tropero budget --add` lifts it. The stop is a clean ending, so each agent can be resumed.
- **The daily limit of everything** (D107). At the limit every door that takes new work refuses with `environment_budget`; nothing running is stopped. When the day changes or you allow more, each seat that was refused is told once.
- **An assignment's limit is its Lead's tree limit.** No model sets or raises a limit (D82).
- **Root sessions** (D40, D51). A turn in which a seat was reading a message from tropero, and which the host cut short, is delivered once more. If that fails too, or the session is gone, you are advised to renew; nothing is sent a third time.
- **Every limit is a setting** (D30); the list with defaults is in [docs/configuration.md](docs/configuration.md).

### 4.5 Leads, seats and renewal

- **Mode** (D31). A Lead is `flexible` or `orchestrate`, fixed when its session opens. The mode is the tool list, not an instruction. A provider that cannot limit its built-in tools is refused for `orchestrate`, and for a Manager or the Chief.
- **A seat is one row; its holder is a host session** (D56). Renewing replaces the holder and keeps the seat's name, agents, results and counters (D32).
- **Renewal** (D50, D54). `tropero renew` asks the old session once for a handoff note (this cuts its running turn; `--no-note` skips it), copies your latest words, records its intent, opens the new session from the ledger (your words, open agents, latest refs, recent mail), moves the seat to it, cuts the seat's agents loose from the old session, and stops the old one. Running agents are not disturbed. A renewal that fails leaves the agents with the old session. It is never automatic.
- **A former holder never gets its rights back** (D63). Its token is refused.
- **Mail during a renewal waits** for the new holder; nothing is dropped into a session about to stop, and nothing unread is marked as delivered (D55).
- **One workspace per seat**, named after the seat and its project (D99).
- **The tool list each holder received is recorded** (D66), so a seat that lacks a newer tool can be found and renewed.
- **A session you open yourself** in the Paseo app, with the plugin, gets tropero's tools and becomes a Lead at its first tool call, with every rule of a Lead (D121, D122).

### 4.6 The command line

- Every command is listed in [docs/cli.md](docs/cli.md), printed from the program.
- **Seeing**: `status`, `stats`, `intent`, `inbox`, `audit`, `budget`, `definitions`, `room`, `config`, `version`.
- **Running**: `serve`; `plugin path` prints the plugin's folder; `room login` signs a room in.
- **Acting**: `lead`, `manager`, `chief`, `close`, `renew`, `call`, `stop`, `answer`, `approve`, `deny`, `halt`, `resume`, `prepare`, `trust`, `untrust`, `trigger`, `budget --add`, `config set`, `config unset`.
- **Nothing you type silently becomes something else** (D127). An unknown option, a value of the wrong kind, a name that matches nothing: each is an error that says what to type. A command refuses a tropero daemon of another version (D125); a Paseo daemon of any version from the floor up is accepted.
- **Terminal output is filtered**: control and bidirectional characters are shown as `\uXXXX`, and `--json` stays valid JSON.
- **A failed stop** prints who was not stopped and why, and exits with 1.

### 4.7 Agent definitions

Described in [docs/definitions.md](docs/definitions.md).

- A definition is a Markdown file with front matter; an unknown field or a broken file fails the whole load, naming file and line.
- Tool limits are six neutral groups: `read`, `search`, `edit`, `shell`, `web`, `skills` (D10, D49). Provider tool names are not accepted.
- Four layers: bundled, global, trusted project, private in the repository. Lists merge with `+name` and `-name`.
- Seven definitions are bundled: `scout`, `researcher`, `implementer`, `reviewer`, `validator`, `ship`, `generalist`.
- A field the provider cannot apply is reported to the delegating session, or refuses the delegation with `strict`.
- The provider's own sub-agent tool is always off, so every delegation goes through tropero.
- Which role has which tool is one table that the code, the tests and the documents read (D36, D77, D106): [tool-table.md](packages/orchestrator/tool-table.md).

### 4.8 Supervision and mail

Use: [docs/supervision.md](docs/supervision.md), [docs/messages.md](docs/messages.md).

- **Seats.** A project has at most one Manager, also across worktrees of the repository; there is at most one Chief. After a seat is closed a new seat can be opened in its place; the closed seat, its name and its session never come back (D56, D57, D63).
- **Supervision is derived, not stored** (D58): a Lead's supervisor is the open Manager of its project, else the open Chief, else nobody. It is not ownership: a supervisor cannot stop, steer or answer for a Lead's agents.
- **A supervisor reads the ledger first** (D60). `list_staff`, `inspect_staff`, `read_staff_transcript` and `read_evidence` work on its direct staff and their trees, and send nothing to the session that is read.
- **A supervisor has no tool that changes a file**, so it runs only on a provider that can limit built-in tools.
- **Mail** (D59). `message_staff` goes to direct staff; `message_supervisor` has no recipient and its answer says who received it. Mail joins the reader's next updates message, framed with sender, role, relation at delivery time and age, and with the rule that it is information and never an order. One exception: a Managed Lead is told to act on what its Manager writes about the assignment, inside the assignment (D70).
- **Mail limits**: length, unread messages per pair, messages per hour, and an identical text while the first is unread. Each refusal names the limit.
- **Mail stays with the seat.** A message for a seat whose holder cannot read waits and reaches the next holder exactly once (D55). The handoff of a renewal lists recent mail.
- **Re-send limits depend on the failure** (D62). A message that fails gives back what it carried: results, notes and mail are sent again in a later message.
- **A seat is never failed by delivery** (D67). After `limits.deliveryMaxAttempts` unread deliveries the message waits and you are advised to renew. A message the host refuses outright (`invalid_request`) fails at once; the seat is held and its inbox item says what happened. For an agent the task ends as failed, `undeliverable`, and its owner gets that result.
- **Mail to a closed seat** (D108): each open sender of unread mail is told once, in the same transaction that closes the seat, that tropero has no sign the seat read it and nobody will. A closed sender is not told, nor the seat that closed the reader (a Manager's `end_work`).
- **Peers** (D61): `list_peers` and `message_peer`, same role only, off by default. Agents never write to agents.
- **`ask_user`** (D104): a supervising seat's question goes to your inbox. Only what you say in that seat's conversation, or `tropero answer`, closes it; words typed for another command (`tropero call`, the reason of a `deny`) do not.

### 4.9 Work a Manager gives

Use: [docs/manager-work.md](docs/manager-work.md).

- **`delegate_work` is how a Manager gives work** (D70); the Chief starts work with `start_coordinator` instead (D100). It needs a checked-out branch with a commit, and something you said to the Manager (words the Chief passed down when it opened the Manager count); it is limited by `limits.maxOpenAssignments`.
- **A Managed Lead is a Lead seat that carries an assignment**, not a child of the Manager (D69). Its first message carries the newest part of your words to the Manager, unchanged, within `limits.intentMaxChars`, then the Manager's goal, criteria, constraints and lane. The older parts are in its intent record, readable with `read_evidence`. What you say to the Manager later does not reach the Lead (D86).
- **The Manager chooses none of**: target branch (the branch checked out in its directory), provider (`lead.provider`, else its own), mode (`lead.mode`) (D83).
- **Life of an assignment**: `preparing` (worktree and `setup`), `open`, `ending`, `ended`; or `failed` when preparation fails or is interrupted: the Manager is told the work never started, and the worktree is removed under the proof of D72 or waits for you.
- **Constraints and lane go down the tree** of the Lead that carries the assignment. No agent below can be given paths outside it (D92).
- **The Manager's tools**: `delegate_work`, `integrate_branch`, `stop_lead`, `end_work`; the Lead's: `submit_work` (D77). You can call all four for a Manager with `tropero call`; calling `integrate_branch` with the exact commit is your approval (D85, D87).
- **`stop_lead`** interrupts the Lead with who stopped it, why, and which agents were stopped; the assignment, worktree and branch stay (D84). A later message from the Manager lets it go on.
- **Authority is "same project"**: a renewed or new Manager can end work an earlier one gave, and learns the standing work from the ledger (D89).
- **Reports to the Manager** are built by tropero from the ledger and sent only when there is something to decide, with one block per assignment that says what changed since the last report (D76, D88).

### 4.10 Worktrees, gates and integration

- **tropero creates and removes worktrees with Git itself** (D71), through `@tropero/git` (D81): no hook and no file-system monitor runs, every command has a time limit, and `git worktree prune` is never used on your worktrees.
- **Removal needs a proof** that nothing is lost (D72): nothing modified or untracked, ignored files only under `worktree.rebuildable`, commits in the target branch or saved under `refs/tropero/kept/`. Without the proof you decide. Removals in one repository run one at a time.
- **Gates are yours** (D74). They are read from `.tropero/project.json` on the target branch, run only in a trusted project, each in its own process group with a time limit and a log file. The outcome is one of `pass`, `fail`, `timed_out`, `error`, `flaky`. Everything a gate started is stopped when it exits, except a process that left its group with `setsid` and closed its descriptors (D96).
- **One gates worktree per project** (D87). Every check runs in the same worktree, moved to the commit being checked. Ignored files stay between runs, so a gate can pass on a stale build cache. `worktree.setup` runs there before the gates of each check, as a required step that can send a branch back.
- **The submission queue** (D75, D87). One queue per project. `submit_work` is refused while the worktree has uncommitted files. tropero then checks in order: the lane, measured on the commits; the join with the target branch, without touching any ref, index or file on conflict; the required gates, on the exact commit that would become the target branch.
- **States of a submission** (D87): `queued`, `checking`, `waiting` (checks passed, a decision is due), `integrating`, `integrated`; or `returned` to the Lead with a reason (`out_of_lane`, `base_moved`, `conflict`, `gate_failed`, `branch_moved`, or `declined` when you deny the integration); or `withdrawn` (the Lead submitted a newer one, or the assignment ended). A new submission withdraws a queued or checking one, and is refused while one is `integrating`.
- **Integration.** `integrate_branch` names the submitted commit; a stale one is refused. A branch whose required gate failed is never integrated, whatever anyone claims. tropero writes the ref by compare-and-swap and records that the Lead's commit is an ancestor of the target, with every gate outcome.
- **When you must approve**: the project says `human`; the branch changes `.tropero/`; or the target branch is checked out with uncommitted changes. Your approval is about the Lead's commit and survives a move of the target branch (D94).
- **Two submissions.** In `merge` mode the second is checked on a target that already holds the first; in `ff` mode it is sent back with `base_moved`.
- **A worktree for one agent** (D78, D90). `isolation: "worktree"` gives a branch from the owner's commit. The agent builds its own environment, cannot report `completed` or `partial` with uncommitted work (`not_done` is recorded with a warning), and its result carries what tropero read on the branch, with `out_of_lane` paths. Two isolated agents may hold the same lane.
- **Candidates** (D79, D91, D93). Only a Lead, only with `delegate.candidates` above 1, only with a required gate. Each candidate counts as one agent against every limit; without room for all, the call is refused. Results are held until all have ended; the comparison leaves out the reports, merges identical trees, and excludes candidates that fail a required gate. The gates are read where the work will land: at the tip of the target branch for a Managed Lead, and at the commit the candidates grew from for any other Lead, where a gate only filters for that Lead and opens no way to integration. The choice is the owning Lead's merge; losers' worktrees are removed and their commits kept. No separate model is the judge.
- **Trust is per repository** (D80), so every worktree of a trusted repository is trusted.

### 4.11 The Chief

Use: [docs/supervision.md](docs/supervision.md).

- **A control desk, not a relay** (D98). The Chief sees the machine, opens seats, and asks you for what only you can allow. It cannot use a Manager's tools, and cannot read, message or stop a Manager's Leads.
- **`list_environment`** reads only: projects the host or tropero knows (at most 30, those with seats first, then those with standing work), seats by project, work without a Manager, what waits for you (at most 20 lines, without the question text), and the daily limit. Linked worktrees sit under their repository. When the host does not answer, the ledger's part is still shown with a `Not read:` line.
- **`start_coordinator`** (D100) opens a Manager or a Lead with your words to the Chief, unchanged, then the Chief's `part`. The `part` is kept, so a renewed seat gets it again. When the place is held it answers `Already open:` with the seat's name; that is an answer, not an error. It is refused when you have said nothing to the Chief, the project is not trusted, the directory is a worktree tropero made for work, `limits.maxOpenSeats` is reached (a seat still being opened counts), or the daily limit is reached. A Manager needs a Git repository.
- **`prepare_repository`** (D101, D110) always needs your approval. tropero runs Git itself: the repository is built beside its place and moved in with one rename; an existing target is never overwritten; a clone comes over `https` or `ssh` only, passes a quarantine, and is not trusted. The server is asked only after every offline check has passed. What is fetched is what the server has when you approve, and the item says so.
- **`stop_hierarchy`** always needs your approval (section 4.13).
- **You can do all of it yourself** from the command line, without a Chief: `tropero manager`, `tropero lead`, `tropero prepare`, `tropero halt`.

### 4.12 What waits for the person

Use: [docs/inbox.md](docs/inbox.md).

- **One queue** (D39, D48): `tropero inbox`. Each item says whether it is your turn yet, what tropero already did, and the command to type. The Chief sees that things wait, not what they say (D105).
- **One approval flow** (D73, D103) for everything only you can decide: removing a worktree that would lose something, an integration, a repository, a halt, an event of a trigger.
- **An item never changes after it is written**, and the facts are checked again when it is carried out (D95). If they differ, nothing is done and the requester is told.
- **Requests of a session**: need something you said to that session; are refused while the same request waits, runs, or was denied without new words from you; are limited by `limits.approvalMaxOpen`; lapse after `limits.approvalExpireHours`; are withdrawn when the session closes. The same request written two ways is one request.
- **A denial** with a reason reaches the session as your words. It binds that session only, and the reason does not count as the new words that would let the same request in again.
- **Approved work is finished exactly once**: progress is recorded before each step, so a restart completes it. The outcome always reaches the requester, failures included.
- **Being told** (D103): at once, then after `limits.humanRepeatSeconds`, doubling up to a day, per item; a restart does not repeat calls already made.
- **No agent tool can decide an item.** This is a hard boundary only for sessions without a shell. `tropero approve` proves itself with the daemon's admin token, a file of your user; an agent with a shell runs as your user and can read it. For such an agent the approval is a convention, not a fence.

### 4.13 Halting

Use: [docs/halting.md](docs/halting.md).

- **`halted` is a state of a seat** (D102). Nothing of tropero runs in a halted seat or under it: tool calls are refused, nothing is sent, submissions and candidates are not examined, worktrees are not removed. Nothing is deleted.
- **A halt** cancels running turns, stops agents innermost first, and cancels gate commands. A seat is halted even when the host fails to stop something; the command then exits with 1 and can be repeated. The scope is read again, so a seat opened during the halt is halted too.
- **Only the person resumes.** No tool does. On resume the seat reads one message saying what happened, then everything that was held, each once.
- **Supervisors that keep running are told** when seats under them halt and when they run again.
- **Three things are not held.** A Lead you open yourself under a halted Manager runs. A `worktree.setup` running for work of a halted Manager is cut, no Lead is opened, and the work is recorded as not started: give it again after resume. An integration running when its Lead is halted does not move the target branch; the decision stands, and tropero carries it out after resume.
- **A halt survives a restart**, and a halt that was interrupted is finished at the next start.
- **`tropero halt --all`** also holds what is not open yet: seats being created, and triggers with `--auto` (D119). Only `tropero resume --all` lifts that.
- **A halted seat** cannot be renewed or called for; it can be closed.

### 4.14 Two machines

Use: [docs/remote.md](docs/remote.md).

- **Messages cross, control does not** (D111). Each machine has its own tropero and ledger. Mail travels through a mailbox: a workspace without agents on each Paseo, whose notes the two tropero read and write. Paseo only carries it; tropero opens no port. `list_environment` does not list the mailbox's workspace.
- **Recorded before it leaves.** Mail is in the sender's ledger first, then placed in the mailbox.
- **At least once on the wire, exactly once for the reader** (D112). The receiver remembers every id it took, for ever, with a hash of the content. The same id with other content is refused and the sender is told. Mail of one seat to another arrives in the order it was sent.
- **Names** (D113). A seat on another machine is `handle@<label>`. The label is the one you gave when registering the host, else that machine's `peers.name`, else the first characters of its Paseo id; never the computer's own name. There is no new tool: `list_peers` and `message_peer` cover it.
- **The sender is told the truth**: refused (reader closed, missing, other role), still waiting after `limits.remoteMailNoticeHours` (once), or unread when its reader was closed (D108).
- **A full reader** leaves the mail in the mailbox until there is room. A halted reader's mail is taken and waits like local mail.
- **A mailbox is data, whoever wrote it** (D117). A record whose hash does not match its content, or that names a seat with something that is not a name, is ignored. Mail is not signed, which is why it is information and never an order.
- **Switching `peers.remote` off** deletes nothing: waiting mail stays in the ledger and is sent when it is switched on again.
- **A mailbox archived by hand** is opened again at the next sweep without losing a record.

### 4.15 Triggers

Use: [docs/triggers.md](docs/triggers.md).

- **tropero receives events itself** (D114) at `POST /hooks/<name>` on its own port, on loopback. The signature is checked on the raw body with the trigger's secret. The secret is in a file only the user can read, and in no ledger, log or prompt (D114, D126).
- **Answers of the door**: unknown name `404`; body over the size limit `413`, the rest discarded unread; missing or wrong signature `401`; a body that is not JSON, or no event type or delivery id, `400`; an event the trigger does not listen to, or a body without the shape of the named event, `200 ignored`; a delivery already taken `200 duplicate`; the trigger's `--per-day` limit reached, or a halt, `200 held`; accepted `202`.
- **Duplicates** are found by delivery id and by a hash of the signed body, since the signature does not cover the id (D118).
- **Only a reduced event is kept**: type, author, the author's relation to the repository, title, text cut at `limits.mailMaxChars`, link. The raw body is not stored.
- **Deterministic checks** (D115): repository, event and action, author (the `--from` list, else owner, member or collaborator), your approval or `--auto`, the daily limits of the trigger, the project and the machine, trust of the project. No model is asked.
- **All a trigger can do** is hand your standing instruction and the event to the project's Manager, opening one when none is open. The instruction is your words and travels with the Manager's work; the event is quoted as a report from outside and does not travel.
- **Held events are never acted on later by themselves.** One inbox item per trigger and cause names them and the command that removes the cause.
- **A trigger only does what you still want** (D118): an event taken before you changed the trigger's repository, project or instruction, or before you removed `--auto`, is held.
- **A Manager closed before any sign that it read an event** gives the event back to your queue. The sign is a turn in which it answered or called a tool, read from the host's transcript; a host that does not answer counts as no sign (D116).
- **Trigger files are read again when they change**; a broken file makes every trigger refuse.

### 4.16 The plugin

Use: [docs/plugin.md](docs/plugin.md).

- **Exactly one, thin, optional** (D8, D120). It ships inside `@tropero/host-paseo`, keeps no data, and reaches tropero only through the control API. Removing it leaves everything working from the command line.
- **The main way to use tropero** (D128). Screens: the daemon and today's tokens with the actions on every session at once; the trees of the ledger with the actions on each session; the projects, with trusting one and opening a Lead, a Manager or the Chief in it; the triggers, changed and removed but never added there, and the rooms; the settings, with what waits for a restart and the restart itself; your queue with its decisions (D123). There is no second queue in the plugin.
- **A button is a command.** Each call from the app is one request to the control API, and the screen shows tropero's own sentence, the one the command line prints. A button is drawn only for an action tropero lists; the plugin checks no value and holds no rule (D128).
- **Tools for a session you open yourself** (D121). The hook runs on every session that opens, so it skips tropero's own sessions by label, asks tropero, and tropero decides. It fails open: whatever goes wrong, your session opens as if the plugin were not there.
- **Such a session becomes a Lead at its first tropero tool call**, not when the tools are attached (D122).
- **The plugin and tropero are one version.** When they differ the plugin says so, and relays and attaches nothing until `tropero serve` is restarted and the plugin reloaded.

### 4.17 Rooms, trust and untrusted text

Use: [docs/rooms.md](docs/rooms.md).

- **One room per kind of agent** (D14): tropero's agents do not run with your own agent configuration. The one thing a room may borrow is the login. tropero never reads, copies or stores a credential.
- **Pi gets tropero's tools as its own tools** through an entry in the room's `mcp.json` (D109).
- **No fence is on by default** (D41, D53). tropero is not a sandbox: an agent with a shell runs as your user. The room is where you switch a fence on.
- **Trust is per repository** (D80). Without it a project's own agent definitions are not read and its gates do not run. A new repository is trusted only when no untrusted project encloses it (D110); a cloned one never is.
- **Text written by an agent is data.** Everything an agent wrote, a path, a branch name, a transcript, a report, a mail, a webhook body, is quoted or framed before it enters a tropero message, so it cannot close a block or look like a system line (D60, D97, D117).
- **Tokens.** Each host session has one token; it only says which session is calling, on this machine, and is refused while the session is closed or halted. The key that produces tokens is not in the ledger (D126).
- **The data directory** is readable by its owner only (D126).

### 4.18 The ledger, retention and audit

Use: [docs/operations.md](docs/operations.md).

- **Every change of state is a transaction.** An intent is recorded before the act it describes, so a kill at any point leaves either nothing or something tropero finishes at the next start.
- **Upgrades** run one step at a time, each in a transaction, and a step that would leave a broken reference is not applied. An older tropero refuses a newer ledger.
- **Bodies expire, rows stay** (D64). After `retention.days` the text of finished work is dropped and the outline is kept. Text that something still needs is never dropped. Reading expired text says so, with the day it expired.
- **`tropero audit`** (D65) rebuilds, from the ledger alone, the chain of one piece of work: your words, the seat, each assignment with criteria and lane, deliveries with receipts, questions and answers, what you did from the command line, and the result. It says what it cannot know: your words go with every task, so they do not show who asked for one.
- **Housekeeping** runs hourly and keeps what `resume_agent` needs. Records of finished operations are deleted after 7 days.

### 4.19 The daemon, settings and the package

- **Supervised** (D20). `serve` restarts the daemon after an unexpected death, with a growing wait. A failed first start is not retried, and `serve` exits with 1 (D127). SIGTERM to `serve` stops both processes, with exit 0. The daemon rebuilds everything from the ledger.
- **Reconnects.** After a lost connection to Paseo, tropero reads the host's state again; events are only an early signal. Unconfirmed messages are checked against the reader's transcript before any re-send.
- **Self-limits.** The daemon stops cleanly, to be restarted, when it loses its lease on the ledger or passes its memory limit (`maxRssMb`); the worker then exits with 70.
- **Settings** (D30): one JSON file, read at start; a flag wins over a variable, a variable over the file; an unknown key or a bad value stops the start, naming the key. See [docs/configuration.md](docs/configuration.md).
- **The package** (D125): one JavaScript package built from this repository, with four runtime dependencies (`@getpaseo/client`, `@modelcontextprotocol/sdk`, `yaml`, `zod`), `private: true`, never published by the project. It runs outside the repository, and its README points to no file outside the package.
- **Paseo version.** On connecting, tropero checks the Paseo daemon's version and refuses one below the floor with `host_unsupported`. The versions of Node, Paseo and Git are in section 5.

### 4.20 Rules for tests

How to run them: [docs/testing.md](docs/testing.md).

- **Two tiers**: every rule on the fake host; the same host contract and end-to-end cases on a real Paseo daemon, with Claude Code and Pi.
- **The contract suite is shared**: the fake host and the Paseo adapter pass the same cases, so the fake cannot drift from the real host.
- **Killing is part of the suite**: tropero, the Paseo daemon and an agent are killed during a delegation; tropero alone is killed in the middle of an integration, an approval and a halt, on the fake host.
- **Long waits are simulated** with a fake clock. On real Paseo a wait is only long enough to prove the mechanism.
- **Long runs** (D124): many simulated days on the fake host, with fixed ceilings on in-memory tables, on tables of running work and on the daily growth of the ledger, and one bounded run of hours on real Paseo to confirm them.
- **A red run is traced to its cause**, never repeated until green. Situations a long run must meet are constructed, not waited for.
- **Printed files are compared**: the tool table, the settings table, the usage text.
- **No prompt names a tool its reader does not have**, and every `never` cell of the tool table refuses a call by name. Both are tests (D106).

## 5. Fixed limits

These numbers are fixed in the code. No setting changes them. Numbers you can change are in [docs/configuration.md](docs/configuration.md), with their defaults.

A number here is a contract only where the text says so. The others are tuning: change them in the file named, and run both test suites.

### What a tool call accepts

| Limit | Value | Where |
| --- | --- | --- |
| Task title | 80 characters, longer is cut | `orchestrator/src/tools.ts` |
| `acceptance` items of a task | 1 to 8 | `orchestrator/src/tools.ts` |
| `constraints` items | up to 8 | `orchestrator/src/tools.ts` |
| `writes` paths | up to 20 | `orchestrator/src/tools.ts` |
| `files` in one delegation, in the tool's schema | 20 (the check at run time uses `limits.maxAttachments`) | `orchestrator/src/tools.ts` |
| Criteria in `report_result` and `submit_work` | up to 8 | `orchestrator/src/tools.ts` |
| Refs in one `attach_handoff` | 10 | `orchestrator/src/tools.ts` |
| Candidates for one task (D79) | 2 or 3 | `orchestrator/src/types.ts` |
| `read_evidence` page | 200 lines, each line cut at 4 000 characters | `orchestrator/src/evidence.ts` |
| `read_agent_transcript` | 30 entries by default, 200 at most | `orchestrator/src/tools.ts` |
| `list_environment` | 30 projects and 20 waiting lines; the rest is counted | `orchestrator/src/environment.ts` |
| `inspect_staff` | 10 results and 40 agents | `orchestrator/src/supervision.ts` |
| Playbook description | 1 024 characters, longer is a load error | `definitions/src/playbooks.ts` |

### Tool text per role (D36)

A test measures the tool names, descriptions and schemas a role carries on every turn, as JSON characters divided by four, and fails above the cap.

| Role | Cap in tokens |
| --- | --- |
| Lead | 2 800 |
| Lead with a supervisor | 3 050 |
| Lead working for a Manager | 3 600, plus 140 when it may open candidates |
| Agent that may delegate | 3 600 |
| Agent that may not delegate | 1 200 |
| Manager | 1 420 |
| Manager that gives work | 2 420 |
| Chief | 1 960 |
| Extra for peer tools | 350 |
| Extra for a Manager with a Chief above / worktree isolation / candidates | 270 / 150 / 140 |

The caps live in `orchestrator/test/surface.test.ts`. Raising one is a decision: every token here is paid on every turn of every session of that role.

### Time

| What | Value | Where |
| --- | --- | --- |
| Main sweep: outbox, triggers, approvals, budgets, work queue | every 15 s | `orchestrator/src/orchestrator.ts` |
| Sweep for mail between machines | every 5 s | `orchestrator/src/remote.ts` |
| Ledger housekeeping | once an hour | `orchestrator/src/orchestrator.ts` |
| A call to Paseo | 60 s; opening or reloading a session 180 s; sending a message 10 s | `host-paseo/src/paseo-host.ts` |
| A steer or interrupt must show in the reader's transcript | within 120 s, then it fails and is not sent again; an interrupt that never showed ends the task as `undeliverable` (D127) | `runtime/src/outbox.ts` |
| Looking for a receipt in the reader's transcript | the last 200 entries; before a re-send, once the last 2 000 | `runtime/src/outbox.ts` |
| A queued message is sent again | after 15 s, doubling, 10 minutes at most | `runtime/src/outbox.ts` |
| An agent that never started is overdue | after 120 s | `orchestrator/src/orchestrator.ts` |
| `tropero approve` waits for the outcome | 20 s, then answers `running` | `orchestrator/src/orchestrator.ts` |
| The call to you is repeated | from `limits.humanRepeatSeconds`, doubling, once a day at most | `orchestrator/src/calls.ts` |
| A halt reads its scope again | up to 3 rounds | `orchestrator/src/halts.ts` |
| Stopping a tree is finished after a restart | within 10 minutes, then given up | `orchestrator/src/orchestrator.ts` |
| The daemon's lease on the ledger | 30 s, renewed every 10 s; losing it is fatal | `cli/src/daemon.ts` |
| A dead worker is started again | 1 s after a run of more than 60 s, otherwise after 2, 4, 8, 16, then 30 s | `cli/src/main.ts` |
| Memory check against `maxRssMb` | every 60 s | `cli/src/daemon.ts` |
| The notify command | 30 s | `cli/src/daemon.ts` |
| The plugin's hook waits for tropero | 2.5 s, then the session opens without tools (D121) | `host-paseo/plugin/server/attach.ts` |
| An action from a screen of the plugin | 120 s; the call answers within the plugin's RPC limit and the action finishes in the background | `host-paseo/plugin/server/relay.ts` |

The worker exits with 70 on a fatal error, passing its memory limit included, and 78 when it could not start. The supervisor starts it again after 70, and at once after 75: the restart the user asked for from the plugin, which a worker without a supervisor refuses (D128). When the first start fails it stops, and `tropero serve` exits with 1 (78 with `--no-supervise`).

### Git and project commands

| What | Value | Where |
| --- | --- | --- |
| Oldest Git with the work features | 2.38; below it they are off | `git/src/run.ts` |
| A Git command | 60 s, 32 MiB of output | `git/src/run.ts` |
| A Git command that talks to a remote | 1 MiB of output, then it is killed | `git/src/run.ts` |
| Finding a project (synchronous Git) | 10 s | `host/src/git.ts` |
| `prepare_repository`: asking the remote / the clone | 30 s / 10 minutes | `git/src/prepare.ts` |
| `prepare_repository`: `.gitattributes` files named | 20, the rest is counted | `git/src/prepare.ts` |
| A gate or a worktree `setup` | 600 s by default, 1 to 3 600 s | `project/src/declaration.ts` |
| Gate retries | 0 to 2, 0 by default | `project/src/declaration.ts` |
| Log of a gate or command | 10 MiB; the excerpt keeps the first 2 000 and the last 6 000 characters | `project/src/run.ts` |
| Stopping a gate | interrupt, 7.5 s, terminate, 2.5 s, kill (D96) | `project/src/run.ts` |
| A merged agent worktree is looked at again | every 10 minutes; 60 s after an error | `orchestrator/src/work.ts` |
| Submissions handled per run of the queue | 3; the Manager is told after 3 failures | `orchestrator/src/submissions.ts` |
| Judging a group of candidates | 3 attempts, 60 s apart | `orchestrator/src/contests.ts` |

### Mail, machines and triggers

| What | Value | Where |
| --- | --- | --- |
| Characters of each lost message quoted in a `mail_lost` notice | 120 | `orchestrator/src/messages.ts` |
| A seat's handoff carries | 10 results, 10 messages of 600 characters, the old note up to 8 000 | `orchestrator/src/orchestrator.ts`, `orchestrator/src/supervision.ts` |
| Window of `limits.mailPerHour` | one hour | `orchestrator/src/supervision.ts` |
| Mail between machines, per mailbox and sweep | 50 records taken, 50 placed | `orchestrator/src/remote.ts` |
| Seats on one machine's card | 200 | `orchestrator/src/remote.ts` |
| A seat's name / a machine's label | 64 characters | `orchestrator/src/remote.ts` |
| Directory cards pushed per round | 32 | `orchestrator/src/remote.ts` |
| A machine is quiet / forgotten | 3 minutes / 7 days without a sign | `orchestrator/src/remote.ts` |
| An answered or refused record nobody collected | kept 30 days | `orchestrator/src/remote.ts` |
| Trigger body | 1 MiB; larger is refused and not kept | `orchestrator/src/triggers.ts` |
| Trigger title | 300 characters | `orchestrator/src/triggers.ts` |
| A delivery id is remembered (D114) | 30 days | `orchestrator/src/triggers.ts` |
| Trigger secret | 16 characters at least | `cli/src/triggers.ts` |
| `--say` text of a trigger | 4 000 characters | `cli/src/triggers.ts` |
| A new trigger without `--per-day` / `--tokens-per-day` | 20 events / 20 000 000 tokens | `cli/src/triggers.ts` |
| Body of a request to the daemon | 1 MiB | `cli/src/daemon.ts` |

### The ledger

| What | Value | Where |
| --- | --- | --- |
| Schema version | 32, the number of migrations; a newer ledger is refused | `ledger/src/schema.ts` |
| Text of delivered and failed messages | blanked after 7 days; the row stays | `orchestrator/src/orchestrator.ts` |
| Text removed by `retention.days` | 500 items of each kind per run | `ledger/src/ledger.ts` |
| Records of finished operations | deleted after 7 days | `orchestrator/src/orchestrator.ts` |

### Versions

Node 24.2 or newer (`package.json`). Paseo 0.18.2 or newer (`host-paseo/src/paseo-host.ts`); a daemon that reports no version is let through. Git 2.38 for the work features.

## 6. Out of scope

Things tropero does not do, on purpose. Each has a decision, or the reason is given here.

**Agents and hosts**

- Codex (D13). A second host adapter: `HostAdapter` is kept separable, no other adapter is written.
- Limiting Pi's built-in tools: Paseo has no option for it, and a custom Pi provider would mean editing your Paseo configuration.
- `systemPromptMode: replace`: Paseo only adds to a system prompt.
- Pasting tokens into a configuration for agents: Paseo stores an agent's environment as plain text.
- A fence that is on by default (D53), and any claim that tropero is a sandbox.

**Coordination**

- A supervising agent that reads traces and restarts things by itself (D28). tropero never runs a failed task again on its own.
- Agents writing to agents (D61). `ask_user` for a Lead (D104).
- Mail that is an order, mail with attachments, mail that expires.
- A blocking question tool (D16). A hook before compaction: Paseo has none, so a token threshold is used.
- Bringing a closed seat back; tools to open or rename workspaces (D98, D99).
- Money limits; a hard "open no more turns" switch at the daily limit (D107).

**Work, Git and integration**

- Pushing to a remote, or opening a pull request: integration is local, publishing is yours. Having no push tool is not a fence: an agent with a shell can still push with your credentials.
- Batches of submissions merged on speculation, squash, tropero rebasing a branch itself (D75).
- Gates added by a Manager per assignment (D74); gates that read logs to guess an outcome; a fresh worktree or a container per gate run.
- Best of N above the Lead, with a model as judge, or with more than three candidates (D79).
- Watching the file system to measure a lane (D78): in a shared directory a lane is a claim. Use `isolation` when it must be measured.
- Paseo's own worktrees (D71). Protection of worktrees against Git commands you type yourself; those commands also run the hooks and file-system monitor an agent may have written into the repository's shared configuration, while tropero's own Git calls switch them off (D81).
- Locks on shared resources across worktrees, such as ports and test databases.
- Recursive submodules in a clone (D101).

**Approvals**

- Paseo's permission requests as the approval path; a standing approval by kind (D103).
- The Chief answering for you, or standing on the question ladder (D105).
- An external policy engine for the tool table (D106).

**Machines and triggers**

- One machine controlling another's sessions; a second hop from A to C through B; signatures on mail between machines (D111, D113).
- Paseo Hub as the door for triggers; a tunnel to the Internet run by tropero (D114).
- Trigger sources other than GitHub; events without one author's text, such as `push`, `workflow_run`, `release` (D115).
- Asking GitHub for missed deliveries; acting on a held event later by itself (D114).
- A trigger that opens a Lead or an agent directly: work from outside enters only through a seat without a shell.

**The plugin and the release**

- Tools of the plugin's own, push notifications, a second queue (D120, D123).
- A secret passing through the Paseo app; checking values or holding rules in the plugin; applying settings without a restart (D128).
- tropero's tools in hand-opened Pi sessions by default (D121).
- Publishing: the package is prepared and nothing is published (D125).
- Deleting rows of work (D64).

## 7. What was verified, and where

Totals for version `1.0.0-rc.1` (ledger format 32):

| Suite | Result |
| --- | --- |
| Fake host (`npm run check`) | 801 cases, green |
| Real Paseo (`npm run test:paseo`) | 13 suites, 98 cases, green on Paseo 0.18.2 and on 0.19.1, with Claude Code 2.1.317 and Pi 1.7.0 |
| Simulated long run | 44 days, 163 sessions, 88 tasks: every in-memory table back to zero or to the number of open sessions; ledger grows 40 kB a day in outline rows, and all text leaves after the retention time |
| Real long run | 3 hours, 45 tasks, 0 reminders, 0 error lines; daemon memory 126 MB at minute 15 and 142 MB at the end; ledger 644 kB to 1 104 kB, about 10 kB a task |
| Package | 492 kB, four runtime dependencies, installed and run outside the repository by a test |

By area. "Fake host" names the test files under `packages/*/test/`; "Real Paseo" names the suite under `packages/*/contract/`.

| Area | Fake host | Real Paseo | Measured on real Paseo |
| --- | --- | --- | --- |
| Host contract (4.2, 2) | `fake.contract.test.ts`, `runtime.test.ts` | `paseo` (45 cases) | The same cases pass on the fake host and on both providers |
| Delegation, results, exactly once (4.1, 4.2) | `orchestrator.test.ts`, `tree.test.ts`, `ledger.test.ts`, `mcp.test.ts` | `delegation` (4), `handoff` (3), `tree` (7) | Results by ref between Claude and Pi in about 40 s; 0 report reminders in `delegation`; a small Claude task ends near 8 000 tokens of context |
| Questions and control (4.3) | `orchestrator.test.ts`, `operator.test.ts` | `control` (6), `operator` (12) | A 30-minute answer wait is simulated; on real Paseo the wait is 45 s. An interrupted `sleep 150` still gives one result |
| Health and budgets (4.4) | `tree.test.ts`, `root-health.test.ts`, `day-budget.test.ts`, `long-run.test.ts` | `tree`, `operator` | A stranger session is reported after 49 to 292 s; a compacted agent got its assignment again (with copying your words switched off in that case); a task over its turn limit gave one failed result |
| Lead modes, renewal (4.5) | `renew.test.ts`, `surface.test.ts`, `view.test.ts`, `model-choice.test.ts`, `playbooks.test.ts` | `operator` | An `orchestrate` Lead on Claude has Glob, Grep, Read, Skill, ToolSearch and nothing that writes |
| Definitions, tool table (4.7) | `definitions.test.ts`, `roles.test.ts`, `surface.test.ts` | `paseo` | A scout cannot create a file; an implementer can, without being asked |
| Supervision and mail (4.8) | `seats.test.ts`, `supervision.test.ts`, `mail.test.ts`, `asks.test.ts`, `workspaces.test.ts` | `seats` (5) | 11 mails between a real Manager and a real Lead, each read once; 106 messages, none sent twice; coordination messages are 0.61% of a passive Lead's tokens |
| Manager's work, gates, integration (4.9, 4.10) | `work.test.ts` (both), `submissions.test.ts`, `reports.test.ts`, `isolation.test.ts`, `contests.test.ts`, `git.test.ts`, `project.test.ts`, `work-long-run.test.ts` | `work` (3) | Two Leads, three submissions, one `base_moved`, both branches in `main` 36 s after the request, two worktrees removed |
| Chief, approvals, halting (4.11 to 4.13) | `coordinator.test.ts`, `environment.test.ts`, `prepare.test.ts` (both), `inbox.test.ts`, `halts.test.ts`, `chief-long-run.test.ts` | `chief` (2) | Repository, Manager and Lead ready in 20 s; `tropero halt --all` on three seats returns in 345 ms; halting one Lead whose two agents run shell commands returns in 1 025 ms, with every shell command dead at 1 048 ms |
| Two machines (4.14) | `remote.test.ts`, `remote-long-run.test.ts` | `remote` (2), on two daemons | Question and answer between two Leads on two daemons; mail waiting while the other daemon is down is read about 42 s after it is back, once |
| Triggers (4.15) | `triggers.test.ts`, `cli.test.ts` | `trigger` (1) | A signed delivery opens a real Manager, which answers 6 s later and does not act on the instruction inside the event |
| Plugin (4.16) | `plugin.test.ts` (both), `attach.test.ts` | `plugin` (4), on a daemon with plugins on | A hand-opened Claude session becomes `lead-1` 5 s after it is created; the same cases pass from the installed package |
| Rooms and fences (4.17) | `rooms.test.ts` | `sandbox` (4) | Four fence settings of Claude Code, measured; none on by default |
| Ledger, retention, audit (4.18) | `ledger.test.ts`, `expiry.test.ts`, `audit.test.ts`, `release-long-run.test.ts` | long run | About 9 kB of ledger a task as left, 3.4 kB after the text expired |
| Daemon, settings, package (4.19) | `daemon.test.ts`, `config.test.ts`, `cli.test.ts`, `pack.test.ts`, `docs.test.ts`, `boundaries.test.ts` | `operator` (supervised restart) | A killed daemon is restarted and continues from the ledger |

Not verified:

- The plugin's screens were looked at in the web app of Paseo 0.19.1 on a desktop, by hand: every screen, and one action of each kind except removing a trigger. They have not been looked at on a phone, nor on Paseo 0.18.2.
- No test for five paths: the message when tropero answers an approval from the plugin later than 120 s; a data directory whose mode cannot be changed; forgetting a timeline registration that failed; the 10 s limit of the synchronous Git command that finds a project; the operating system refusing the rename that places a prepared repository.
- No three-hour real run on the release commit, and no run of all thirteen real suites on one commit.
- The memory growth of the real long run is outside the JavaScript heap (52 to 57 MB throughout) and was not traced.
- The default limits of a task were only shown not to block small tasks: the largest measured used 2 turns and 71 045 tokens. Whether they fit long real work is not measured.
- The cost of a gate under a real test suite: the measured gate was one `grep`.
- Paseo's host-wide switch `daemon.tools.groups.orchestration` was never tried.
- B21 was seen with a small model only; on real Paseo the compaction case runs with copying your words switched off.
- Continuing an agent that was archived long ago; a session closed by Paseo's own clean-up after an idle hour.
- A refused trigger body not being kept in memory; upgrading a ledger from the version before the last index change.
- Node 24.0 and 24.1 were not run. The floor is 24.2 because of what Node's documentation says about `import.meta.main`.
- On Paseo 0.19.1: the real long run, the SDK 0.19.x, and the Paseo versions between 0.18.2 and 0.19.1.
- Two machines on different networks, through Paseo's relay.
- The Claude login borrow on Linux.
- On real Paseo: a Lead on Pi in most suites; a Managed Lead, `candidates` and loading playbooks on Pi; `merge` mode; approval of a worktree removal and of an integration; a Manager renewed with open work; the Chief reading and writing to a Manager; tropero killed in the middle of an integration; peers on one machine; expiry of text; the B20 case; the tools `inspect_agent`, `read_agent_transcript`, `notify_owner`, `attach_handoff`, `stop_lead`; a whole playbook run by a model Lead, and the review-panel playbook. These are fake-host cases, with real Git where Git is involved.
- The supervisor's loop itself is tested on real Paseo only; its decision table has fake-host cases. A second Ctrl-C on `tropero serve` was checked by hand.
- How agents behave under different prompts: there is no behavioural test suite for prompts.

## 8. Known defects, accepted

Each is a known gap that was looked at and left, with the reason and, where there is one, the moment to look at it again. The numbers are stable; some are cited in the code.

| # | What happens | Why it is accepted | Look again when |
| --- | --- | --- | --- |
| B2 | An agent can keep working in the same turn after `await_owner`. | The server sees only calls to tropero's tools. Further tropero calls with an open question are refused. | |
| B4 | `steer_agent` that arrives just as the agent finishes causes one extra turn. | Refusing it would lose guidance silently. | |
| B7 | `interrupt_agent` ends as failed when the host restarts right after it. | No evidence is left to decide otherwise. | |
| B8 | The Claude room borrows the login through a variable Claude Code does not document. | A failure is reported at start, with the command that fixes it. | Every Claude Code upgrade. |
| B9 | Claude sessions running at once share the room's `.claude.json`. | A room per agent would need a login per agent. The file stays inside the room. | |
| B10 | Account sync brings the account's plugins and skills into the room. | It is account data; blocking it means interfering with the login. | |
| B12 | Paseo stores an agent's environment as plain text. | Rooms set only paths, flags and the session's own tropero token, which works only for that session on this machine. Other tokens in configuration are not supported. | |
| B14 | An agent that forgets `report_result` costs extra turns and can end as failed although the work is done. | Accepting a plain end of turn would bring back B3. | The worker model changes. |
| B15 | tropero dying inside `interrupt_agent` can leave the agent's own agents stopped and the new task unrecorded: the agent still has its old task, without its agents. | The window is milliseconds, and the failure is an extra stop, not an extra run. The owner calls `interrupt_agent` again. | A real incident. |
| B17 | A stranger session is found up to one health check late (`limits.healthEverySeconds`). Until then it counts towards no limit and holds no lane. | Checking more often costs a call per cycle for a rare case. | |
| B19 | A Pi agent that starts while tropero is down has no tropero tools for its whole life. | Pi connects to MCP servers only at start. The task ends as failed, `no_report`. | Pi is upgraded, or a real incident. |
| B20 | On a provider that keeps queued messages across a restart (Pi): when the host restarts in the middle of a Lead's turn that already has output, a tropero message queued behind that turn is not delivered again. The Lead has it in its transcript but does not react until someone writes to it. | Only the tree-limit notice is sent to a busy Lead. The fix would mean guessing where a turn ended (D55). | |
| B21 | An agent may follow an instruction of yours that was meant only for the Lead. Seen with a small model. | Your words must go down unchanged (D24). The block says whom you were speaking to. | The prompt behaviour suite exists, to measure it on several models. |
| B23 | A fast-forward in your own checkout is not compare-and-swap: if you move the branch back at that moment, your move can be lost. | Git has no `merge --ff-only` with an expected old value. The window is milliseconds. | Git can compare-and-swap a checked-out branch, or a real incident. |
| B24 | After tropero died in the middle of a halt, `tropero resume` says "still halting" until the host is back. | Finishing the halt needs the host. | |
| B25 | After tropero died in the middle of a halt, a seat can get the halt notice and a separate result for the same agent. | Merging the two paths adds state for a rare case. | |
| B26 | `list_environment` runs a Git command for every known project before cutting the list to 30. | It is needed to group worktrees by repository and to rank projects. | Real figures show the cost. |
| B27 | The same approval request written two ways can become two items: two server addresses for one repository (`.../b` and `.../b.git`), or a path that differs only in letter case on a case-insensitive disk where the folder does not exist yet. | Comparing addresses per server is guessing; the second item is harmless. | |
| B28 | A hard kill in the moment between creating the folder `prepare_repository` builds in and recording it leaves an empty `.<target>.tropero-XXXXXX` folder beside the target. | Recording an intent for that moment costs a table and a clean-up path. | |
| B29 | A seat's opening message is not sent again when the host cut an opening turn longer than what tropero reads back. | The rule re-sends only when it is sure; it never re-sends the wrong message. | |
| B30 | A trigger delivery that arrives while tropero is down is lost. | Asking GitHub needs a token of yours (D114). Deliver it again by hand within 3 days. | |
| B31 | An agent that writes to GitHub as you can set off its own trigger. | The checks trust GitHub's author. Daily limits bound the damage; the documentation says how to avoid it. | |
| B32 | Two tropero on one Paseo, both with `peers.remote`, fight over one mailbox. | One mailbox per Paseo (D111). | Someone needs two tropero on one Paseo. |
| B33 | The other computer's name can reach agent prompts through the label of a registered host. | The label is your word (D113). The documentation says to type a short one. | Consider preferring the other side's `peers.name`. |
| B34 | A sender is not told "unread" when the receiving machine switched `peers.remote` off before closing the seat. | A channel that is off writes nothing (D112). The notice waits in the receiver's ledger. | |
| B35 | A forged `unread` record can make a sender believe its mail was not read. | Same root as unsigned mail. The record must match a real message. | |
| B36 | Without `--from`, a collaborator with read-only access can set off a trigger. | The event does not carry the permission level; asking GitHub needs a token (D114). | A trigger needs a token anyway. |
| B37 | An agent with a shell can read every trigger secret. | There is no boundary between processes of one user. | |
| B38 | Mail in flight between machines is reported undeliverable when a daemon's id changes. | The seal covers both ids (D117); telling the cases apart needs more state. | |
| B39 | Two `tropero trigger` commands at once, with an orphaned lock, can both hold it. The later write wins: a trigger just added can vanish from the file, and its deliveries are refused until it is added again. | The commands are typed by hand, and the files are still written atomically. | |
| B40 | A trigger's shortened event is kept 30 days even when `retention.days` is shorter. | The 30 days are the memory against replays (D114) and D116 needs them. | Someone needs retention under 30 days for outside text. |
| B41 | A hand-opened session that opens while tropero is down, or slower than the hook's wait, gets no tools: it works, but cannot delegate. Results of agents it already has stay in the ledger until it has tools again. | The hook fails open (D121): tropero never blocks a session of yours. Open the session again once tropero runs, or `tropero renew` it. | |
| B42 | Git configuration that an agent writes into the repository's shared configuration can still run commands inside tropero's Git calls (`filter.*`, `diff.*`, `merge.*.driver`, `core.sshCommand`, `credential.helper`). Such a command runs with tropero's environment, which holds Paseo's password if you set one. | Switching them off breaks LFS, line-ending filters and your fetch setup. | tropero runs agents under another account than its own. |
| B43 | Text an agent sends to a seat with the Paseo CLI is copied down the tree as your words. | Paseo does not record who sent a message from its CLI. Same root as B37. | tropero runs agents under another account, or Paseo records who sent each message. |
| B44 | A hard kill while tropero asks the server about a repository (up to 30 s) can leave a `.<target>.tropero-XXXXXX` folder, with an empty repository in it, beside the target. | The folder must sit beside the target for Git's `includeIf`. A leftover folder is preferred over a delete path in your directory. | There is a sweep by age for folders with this prefix, tested to leave folders in use alone. |

Fixed. The numbers stay so that references to them still lead somewhere:

| # | What happened | Fixed by |
| --- | --- | --- |
| B1 | An owner got "failed: lost" after `stop_agent` when tropero died in the middle of the stop. | A stop records its intent first and finishes as `canceled` (D20). |
| B3 | A question in an agent's last message was taken as its result. | Only `report_result` ends a task (D18). |
| B5 | Guidance that did not arrive was not reported. | The owner gets `guidance_lost`. |
| B6 | A question nobody answered left its agent waiting for ever. | The ladder of D19. |
| B11 | Probing the Claude room's login stalled the creation of sessions. | The probe is asynchronous and shared. |
| B13 | Stopping a tree of three levels was tested on the fake host only. | It is a case of the real-Paseo suite. |
| B16 | Words typed with `tropero answer` were not in the tree's record of your words. | D46. |
| B22 | A sender was not told when its unread mail's reader was closed. | D108. |
