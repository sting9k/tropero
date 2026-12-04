# Decisions

Every design decision of tropero, in the order it was taken. Numbers are permanent: code comments
and [SPEC.md](SPEC.md) refer to them as `D<n>`.

Entries are never deleted. When a later decision changes one, its status names that decision, and the
newer entry says what changed. A correction made without a new decision is written into the entry itself. Each entry has four
parts: what was chosen, why, what was rejected, and whether it is still in force. Numbers that can be
configured are not repeated here; their home is [docs/configuration.md](docs/configuration.md).

"Measured" means observed on a real Paseo daemon; the facts themselves are collected in
[docs/paseo-notes.md](docs/paseo-notes.md).

## D1. A separate process beside the Paseo daemon

- **Decision.** tropero runs as its own process next to the Paseo daemon, not as a plugin inside it.
- **Why.** Paseo's plugin API changed in almost every minor version, while its WebSocket protocol carries a written two-way compatibility promise.
- **Rejected.** Living inside the daemon as a plugin.
- **Status.** In force. D8 and D120 add one thin plugin that holds no rule and no data. The compatibility promise is written for the app and the daemon; that it holds for an outside SDK is not certain.

## D2. The public SDK only

- **Decision.** tropero talks to the daemon through the public SDK `@getpaseo/client` and never imports `@getpaseo/protocol`.
- **Why.** The protocol package describes itself as unstable.
- **Rejected.** Importing protocol types directly.
- **Status.** In force.

## D3. Supported floor: Paseo 0.18.2

- **Decision.** The oldest supported daemon is Paseo 0.18.2. The real-Paseo suite runs on the floor and on the newest release whenever there is a newer one.
- **Why.** 0.18.2 is the first version with a message queue for outside senders and a host-wide switch that turns the built-in orchestration tools off.
- **Rejected.** Staying on 0.17.6, which had been in use longer.
- **Status.** In force.

## D4. State lives in tropero's own SQLite ledger

- **Decision.** All state is kept in a SQLite database owned by tropero (the ledger). Paseo metadata is never the source of truth.
- **Why.** A Claude session has nowhere to write a durable receipt, and Paseo offers no data store to outsiders.
- **Rejected.** Keeping state in session labels or other Paseo metadata.
- **Status.** In force.

## D5. Tools reach agents through tropero's own MCP server

- **Decision.** Agents get the coordination tools from an MCP server run by tropero, attached with `mcpServers` when the session is created.
- **Why.** Both Claude Code and Pi accept MCP servers, and this does not depend on the plugin API's agent tools.
- **Rejected.** Defining tools through a Paseo plugin.
- **Status.** In force. Pi gets the tools through the room's `mcp.json` (D109).

## D6. tropero's outbox is the record; Paseo's queue is only the channel

- **Decision.** Every message is written to the ledger first and carries a unique mark in its text. A receipt is a user entry in the recipient's transcript that contains the mark and has entered a turn. A resend uses a new message id, waits until the recipient has no turn running, and backs off.
- **Why.** Measured: Paseo's queue does not survive a daemon restart, a resend with the same message id is dropped silently afterwards, and turn ids live only in the daemon's memory.
- **Rejected.** Trusting the host queue as durable; receipts based on turn ids alone.
- **Status.** In force. Resend limits are D62 and D67; the grace period of a steer or interrupt is D127.
- **Example.** tropero restarts while a result is on its way. It finds no entry with the mark in the Lead's transcript, so it sends the result again; had the entry been there, it would not.

## D7. Managed agents do not get Paseo's own tools

- **Decision.** "Paseo tools" are never enabled for a session tropero manages. On a host used only for tropero, the daemon's orchestration tool group (`daemon.tools.groups.orchestration`) can be switched off as well; this was never tried.
- **Why.** Paseo cannot remove built-in tools per agent, so the only way to make every delegation pass tropero's rules is not to hand out the native `create_agent`.
- **Rejected.** Giving agents the native tools and reconciling afterwards.
- **Status.** In force.

## D8. Exactly one thin Paseo plugin

- **Decision.** There is one Paseo plugin and it is thin: no coordination rule, no state, only display and passing commands to the tropero process. It is part of 1.0.
- **Why.** It keeps the version-bound part as small as possible; if the plugin breaks or is removed, coordination still works through the CLI.
- **Rejected.** No plugin at all (no view inside the app); a plugin that holds logic.
- **Status.** In force. Shape fixed by D120 to D123; what "thin" means is restated by D128, which also makes the plugin the main way to use tropero.

## D9. Every agent runs unattended

- **Decision.** Every session tropero starts never asks for permission, within the tool groups its definition allows. Claude runs in `bypassPermissions`; Pi has no permission prompts.
- **Why.** Nobody sits in front of a sub-agent to approve; one unanswered prompt would hang the whole tree. The limit is the tool list, not the asking.
- **Rejected.** Permission prompts relayed to the owner or to the person.
- **Status.** In force.

## D10. Native tools are an allowlist, and only tropero's MCP server is loaded

- **Decision.** On Claude the session lists exactly the tools of the groups `read`, `search`, `edit`, `shell`, `web` plus tool search, and ignores every MCP server configured on the machine.
- **Why.** Measured: a default Claude session inherited about 95 MCP tools from the user's configuration, plus tools that need a person and would hang. An allowlist does not have to chase new tools in each Claude Code release.
- **Rejected.** A denylist of unwanted tools.
- **Status.** In force. A sixth group, `skills`, was added by D49.

## D11. tropero holds a sub-agent's result until the owner is free

- **Decision.** Results wait in tropero, not in Paseo's queue. If the owner is in a turn, tropero waits for the turn to end; an owner has at most one unreceipted result message at a time; results that arrive close together travel in one message.
- **Why.** Paseo's queue is not durable (D6) and every queued message opens its own turn. Holding results means Paseo's queue limit is never reached and the owner reads results together.
- **Rejected.** Queueing each result on the host as it arrives.
- **Status.** In force. D17 extends it to questions and notes; D62 adds resend limits.

## D12. A sub-agent lives for exactly one task

- **Decision.** Once the owner has a receipt for its result, the session is stopped (archived) and closed in the ledger. Its transcript stays readable in Paseo.
- **Why.** An idle session keeps a process and memory; a Lead that delegates twenty tasks would leave twenty processes.
- **Rejected.** Keeping sub-agents alive for follow-up work. Continuing old work is `resume_agent` (D21).
- **Status.** In force.

## D13. Codex is out of scope

- **Decision.** tropero supports exactly two agents: Claude Code and Pi. The host layer does not declare `codex`; an unattended run on any other provider is refused with a clear error.
- **Why.** There was no usable Codex account to measure with, and every added agent doubles the test work of every release.
- **Rejected.** Declaring support that was never measured.
- **Status.** In force. The way back is in [ROADMAP.md](ROADMAP.md).

## D14. One room per kind of agent

- **Decision.** Each provider has a room: its own configuration directory under tropero's home, used by every session tropero starts, the Lead included. The only thing a room borrows from the machine is the login. tropero never reads, copies or stores credentials: it runs the original `claude` and `pi` programs and the person logs in through that program's own flow (`tropero room login`).
- **Why.** Personal configuration (instruction files, rules, hooks, skills, plugins, extensions, memory) makes sub-agents unpredictable and different on every machine. Running the vendor's own program with the user's own login stays inside the vendor's terms; collecting or moving login tokens would not.
- **Rejected.** Using the user's own configuration directory; copying credentials into the room.
- **Status.** In force.

## D15. A task's result is the last message of the latest turn tropero addressed

- **Decision.** The result is the last message of the most recent turn that contains a tropero message for that task, once that turn has ended, no tropero message is on its way, and the agent has no open question.
- **Why.** Questions and redirects spread a task over several turns; this rule gave exactly one result in every case tested.
- **Rejected.** "The last message of the first turn".
- **Status.** Superseded by D18 for ending a task. The rule still picks the message attached to a task that failed with `no_report`.

## D16. `await_owner` is a ticket, not a blocking call, and has no deadline

- **Decision.** The tool returns at once; the agent ends its turn and becomes blocked; the answer arrives as a new message. The owner is reminded of open questions in every later tropero message and in `list_agents`. Questions and notes per task are capped.
- **Why.** The MCP timeout of each agent cannot be controlled and a hanging call dies with its process. None of the systems surveyed recommends a default deadline for a question sent up to a decision maker.
- **Rejected.** A blocking call; a question that expires.
- **Status.** In force, completed by D19.

## D17. Questions, notes and results travel in one message to the owner

- **Decision.** They follow D11: wait until the owner is free, one unreceipted message per owner. `stop_agent` returns the result inside the call and sends nothing about the agent that was stopped.
- **Why.** The owner reads everything at once instead of being woken for each item; whoever just gave the stop order does not need a message about it.
- **Rejected.** One message per item.
- **Status.** In force.

## D18. A task ends only through a tool

- **Decision.** An agent ends its task with `report_result`; ordinary text never reaches the owner. A turn that ends with neither a report nor a question gets a reminder, a limited number of times, and then the task is recorded as `failed`, marked unverified. Every assignment (new, redirected, resumed) has its own ticket, and a report with an old ticket is refused. A second report replaces the first; a report no longer counts when guidance, an answer or a new question of the agent comes after it. A reminder says it is automatic, so it cannot be taken for an answer or an approval.
- **Why.** Inferring "done" from the end of a turn turned a question written in prose, or "waiting for the command to finish", into a result. The ticket keeps a late report of an old assignment out of the new one.
- **Rejected.** D15.
- **Status.** In force. D23 defines the report's shape; D26 adds the waiting state.
- **Example.** An agent writes "Shall I also update the docs?" and stops. Under D15 that sentence was delivered as its result; now the agent is reminded to report or to ask with `await_owner`.

## D19. An unanswered question climbs a ladder; it never cancels itself and never goes silent

- **Decision.** tropero owns the timers. First the owner is reminded by delivering the question again. Then the question climbs: each superior of the owner is told in turn and asked to press its agent, but cannot answer. Past the top it enters the person's queue and the person is notified. The person can answer any open question at any time with `tropero answer`.
- **Why.** D16 alone left a question hanging for ever when the owner forgot it. Expiry throws away the agent's unfinished work; silence at the end is the failure every on-call system warns about. A superior does not answer because each agent listens to its owner only.
- **Rejected.** Expiry by deadline; letting a superior answer.
- **Status.** In force. How often the person is reminded was changed by D103; the Chief is not a rung (D105); `limits.questionEscalateAfterSeconds = 0` was settled by D127.

## D20. The daemon is supervised and rebuilds itself from the ledger

- **Decision.** `tropero serve` runs the daemon as a child process and restarts it after an unexpected death with a doubling delay; a failed first start is not retried. The daemon stops itself in order when it loses the ledger lease, when its memory passes a limit, or after an uncaught exception. Every host call has a timeout. A stop order is written to the ledger before the host is touched, and the next process finishes it. Memory holds running work only; delivered message bodies and finished operations are pruned after a retention period.
- **Why.** Over days a process will die somehow; what can be controlled is that it resumes in the right place. Every step already re-reads the ledger and the host, so "stop and rebuild clean" is cheaper and safer than living on with doubtful state.
- **Rejected.** Trying to survive in a process whose state is suspect.
- **Status.** In force. Finished operation records are deleted after 7 days. D127 settles the failed first start.

## D21. A result is evidence with a reference; resuming is a new assignment in the old session

- **Decision.** Every result has a reference `result:<agent>#<n>`, numbered globally, never reused, readable after the agent is gone. It can be read by its writer, the owner who assigned the task, an agent it was attached to, and an owner who received it through `attach_handoff`. "Does not exist" and "not allowed" return the same error. `resume_agent` is for the assigning owner only, only after a clean end (the agent's own report, a stop by that owner or by the person, or a stop at the tree's limit), and creates a new request, a new ticket and a new session generation.
- **Why.** Passing a reference replaces the owner's summary: the receiver reads the original report, and a checker in a new session does not see how the maker got there. Measured: a message to an archived agent reopens it with its context intact, on Claude and on Pi.
- **Rejected.** Owners retelling results; resuming by anyone.
- **Status.** In force. D47 adds the stop at the tree's limit; D60 lets a supervisor read results of its staff's trees.

## D22. An assignment carries acceptance criteria that tropero numbers and keeps

- **Decision.** `delegate_agent` takes `task` (free text), `acceptance` (required, a short list of checkable statements), `constraints` (optional, what must not be done) and `writes` (optional, D27). tropero labels the criteria `A1…An`, stores them with the request, and only the assigning owner can change them, through `interrupt_agent`. The agent has no field with which to edit its own criteria.
- **Why.** It is the smallest field that gives D23 something to hold on to; most lost constraints are lost at the first hand-over, and a prompt instruction cannot enforce anything. It costs a few hundred schema tokens in every turn of the delegator.
- **Rejected.** Free text plus advice in the Lead's prompt; a multi-file specification; typed criteria (`command`, `artifact`, `judgement`) before anything could run them.
- **Status.** In force.

## D23. The report answers each criterion, and "not done" is a valid ending

- **Decision.** `report_result` takes a status (`completed`, `partial`, `not_done`), a verdict with evidence for each criterion (`met`, `not_met`, `not_checked`), the gaps (required; "none" is allowed) and the report. tropero checks the shape, not the truth, and refuses a report whose parts contradict each other. `failed` and `canceled` are written by the system only.
- **Why.** Free-text reports overstate and stay silent about what is missing. A legitimate way out reduces false claims, so `not_done` is not treated as a failure.
- **Rejected.** Free-text reports; adding only `partial`; tropero running every check itself (gates came later, D74).
- **Status.** In force.
- **Example.** `completed` with criterion A2 marked `not_checked` is refused with a list of what does not fit.

## D24. The person's words reach every agent in the tree unchanged, carried by tropero

- **Decision.** When the root session of a tree delegates, tropero reads that session's transcript, takes the messages the person wrote, stores them as an immutable intent record (`intent:<n>`) and puts it at the top of the assignment in a labelled block that says whom the person was speaking to, and that instructions about organising the work were meant for that session. Every assignment below inherits the record by reference. No tool lets an agent write or edit it. What exceeds the character limit is read with `read_evidence`. It can be switched off.
- **Why.** The Lead's retelling is exactly where drift was measured to be largest; an `intent` parameter would still be a retelling; a bare reference is often not read.
- **Rejected.** The Lead summarising; an `intent` parameter; reference only.
- **Status.** In force. Extended by D46, D70, D86 and D100. Accepted consequences: the person's words also reach the provider of the sub-agent, and old messages of a long conversation may be unrelated to the task, so the block says which part is the agent's task.

## D25. Depth is counted along the ownership chain from the root; the right to delegate is in the definition

- **Decision.** An agent may delegate when its definition lists `agents` and it sits above the maximum depth. The check uses the ledger, never an environment variable. Four more limits are kept in the ledger: agents working at once for one owner, agents open at once in a tree, delegations within one task of an agent, and resumes of one session. An agent that loses the right to delegate keeps its owner tools while it still has agents.
- **Why.** Counting from the root means a level added on top takes one away below. A Managed Lead is the root of its own tree (D69), so a Manager adds no level. Sub-agents of agents are read-only by default because the built-in definitions list only read-only kinds.
- **Rejected.** Depth counted from the Lead (a longer path from person to code that nobody stops); a token limit alone (stops spending, not drift).
- **Status.** In force.

## D26. An agent with children still working is "waiting" and cannot report

- **Decision.** A turn that ends while the agent has unfinished children, or child messages on their way, gets no reminder and does not count as stalled. `report_result` at that moment is refused with the list and two valid ways on: end the turn and wait, or `stop_agent`. When a parent's task ends without its own report (lost, failed, over a limit), tropero stops its open children and attaches their results to the parent's result.
- **Why.** Under D18 as written, every middle-level agent would be reminded and then failed on its first delegation. Orphans are stopped because nobody knows the parent's plan well enough to use their results, and their write lanes would stay held while the owner re-delegates.
- **Rejected.** Letting orphans run and report to the grandparent; moving ownership up (it changes what "the owner who assigned it" means, D21).
- **Status.** In force. Amends D18.

## D27. A write lane is a claim checked at assignment

- **Decision.** `writes` is a list of paths relative to the working directory. An assignment whose lane overlaps the lane of an open agent in the same tree is refused, naming the holder. A child's lane must lie inside its parent's. The assignment prints the lane for the agent. Letter case is ignored, as on the default disks of macOS and Windows; on Linux two paths that differ only in case count as overlapping, which is the safe side.
- **Why.** Three agents overwriting one file while every check stays green was the most expensive failure on record, and a refusal at assignment costs no agent turn.
- **Rejected.** No lanes until they could be measured; glob patterns (a path prefix is what `git diff` can check).
- **Status.** In force. Widening is D43; measured on commits since D78; the default lane changed in D92.

## D28. Budget and health are tropero's job, reported to the owner, never self-repairing

- **Decision.** Each task has limits on turns, time and tokens. At the warning level the owner is warned; at the limit tropero stops the agent and records `failed` with `budget_exceeded`. tropero also writes alerts: a stalled agent, an agent repeating one tool call, an instruction that did not arrive, an unknown agent in Paseo. Open alerts climb the same ladder as questions (D19). Every `failed` result has a reason code from a closed set.
- **Why.** The owner of an agent is already a model that can judge, so tropero reports and the owner decides.
- **Rejected.** Limits in money (a subscription login reports zero cost); a supervising agent that reads traces; restarting stuck agents automatically (a false alarm does more harm than a delay).
- **Status.** In force. tropero sees only its own tools, so loop detection counts only repeated calls to them that also got the same answer. Tokens of turns that run while tropero is off may not be counted.

## D29. After a context compaction tropero sends the assignment again

- **Decision.** When the context of a working agent drops sharply between two measurements, tropero sends an automatic message restating, word for word, the task's name, ticket, criteria, constraints, lane and the reference to the person's intent. `resume_agent` on a session past the context threshold is refused, with the way on: a new agent given the reference.
- **Why.** A one-task agent usually finishes in one turn, so there is no boundary at which to hand over to a successor; what really happens is that the agent compacts itself, and what is lost then is the assignment.
- **Rejected.** Handing over to a successor session at the end of a turn.
- **Status.** In force. Replacing a host session under the same tropero session is D32.

## D30. Configuration is one JSON file, read when the daemon starts

- **Decision.** `<TROPERO_HOME>/config.json`; existing environment variables and command-line flags override it. An unknown key or a value of the wrong type makes the daemon refuse to start, naming the key and the valid keys. `tropero config` prints the effective values with the source of each; `tropero config set` edits the file and says to restart the daemon.
- **Why.** Restarting the daemon is already safe (D20), while hot reload adds a layer of "which value is in force" that nobody can check. An unknown key is an error because a mistyped limit that silently becomes the default is exactly the kind of mistake nobody sees.
- **Rejected.** TOML or YAML (a dependency or a hand-written reader); reloading when the file changes.
- **Status.** In force.

## D31. A Lead's mode is fixed when the session opens, and it is a tool list, not an instruction

- **Decision.** `flexible` (the default): all native tool groups plus the coordination tools. `orchestrate`: only reading, searching, skills and the coordination tools; no file editing and no shell. In both modes the Lead has no native sub-agent tool. On a provider whose native tools cannot be limited, `orchestrate` is refused, and so is a Manager or the Chief.
- **Why.** Only a tool list set at creation can be verified from outside. The shell is removed in `orchestrate` because a shell can write files; in exchange the Lead cannot run tests itself and delegates that. The native sub-agent tool is removed because its work never enters the ledger: no criteria, no lane, no budget, and usage outside the numbers Paseo reports.
- **Rejected.** Telling the Lead in the prompt (it still edits "while it is there"); Claude's permission modes (a level of asking, not a tool set).
- **Status.** In force. A Lead that carries a Manager's assignment (D69) still runs in one of these two modes. D56 applies the provider rule to Manager and Chief.

## D32. A root session has a successor: the same tropero session, a new host session

- **Decision.** Renewal is for changing mode, a context grown too large, and a broken host session. The tropero session keeps its id, name, open agents and results; only the host session changes. The new session gets a handover built from the ledger: the person's words verbatim, open agents, latest results, open questions and alerts. If the old session can still run it adds a note, labelled as its own unverified account. Only the person orders a renewal.
- **Why.** A handover built from records cannot drift the way a summary does. Automatic renewal would interrupt the person's conversation with the Lead.
- **Rejected.** Changing options on the same host session (it does not cure a full context); letting the Lead summarise and open its own successor.
- **Status.** In force. The procedure is D50; it applies to every seat since D56.

## D33. The person steers a tree from the CLI with the owner's rights, and the Lead is told

- **Decision.** `tropero call <lead> <tool> [json]` calls a coordination tool in the Lead's place; `tropero stop <handle>` stops an agent with its subtree, or every agent of a Lead. What the person did is written to the ledger and reaches the Lead in the next tropero message, labelled as the person's action.
- **Why.** When the Lead is stuck, out of context or in a long turn, a person who can only message the Lead can stop nothing. `call` also frees the real-Paseo suite from depending on a model calling the right tool.
- **Rejected.** Only messaging the Lead and waiting for it to act.
- **Status.** In force. Detailed by D45.

## D34. Usage is summed per session and reported per ownership tree

- **Decision.** Every session, the Lead included, counts turns, input plus output tokens, and cached-read tokens; each task keeps its own counter (D28). Each agent session records the model that actually ran and a hash of the definition and effective tool set. `tropero stats` prints the tree: every node, the total, and behaviour counters (reminders, refused reports, alerts, stops at a limit).
- **Why.** Recomputing from host transcripts on every question is slow, and an archived agent's transcript may be gone. The hash makes "old definition against new" a comparison of numbers.
- **Rejected.** Deriving usage from transcripts on demand.
- **Status.** In force. Detailed by D44.

## D35. Every tree has a token limit; at the limit the tree stops and the matter goes to the person

- **Decision.** The limit is on the total input plus output tokens of every session in the tree. Near the limit the Lead and the person are told. At the limit every agent in the tree is stopped with `tree_budget_exceeded`, the Lead cannot delegate, and an item opens in `tropero inbox`. The person raises it with `tropero budget <lead> --add <tokens>`, recorded in the ledger.
- **Why.** A per-task budget (D28) does not stop a Lead that delegates without end. Tokens rather than money because Pi and Claude report cost differently and both are estimates. The Lead is not stopped: it is the session the person is talking to.
- **Rejected.** A limit in money; stopping the Lead as well.
- **Status.** In force. Detailed by D47.

## D36. The tool surface has a limit per role, held by a test

- **Decision.** The unit is the JSON length of names, descriptions and schemas divided by four. Each role has a ceiling; adding a tool or words beyond it means removing something elsewhere, or raising the ceiling by a recorded decision.
- **Why.** Tool schemas are sent on every turn of every agent; without a ceiling they only grow. Characters divided by four is enough to hold the trend without a network call in a test.
- **Rejected.** Counting with the real tokenizer; no ceiling.
- **Status.** In force. The ceilings are in [SPEC.md](SPEC.md), section 5, and in `packages/orchestrator/test/surface.test.ts`.

## D37. Playbooks are skills in the room; coordination rules are in the system prompt

- **Decision.** Five playbooks (maker and checker, split lanes, review panel, best of N, model council) ship with tropero as `SKILL.md` directories and are copied into the Claude and Pi rooms when the daemon starts. The last two are installed only when model choice per delegation is allowed (D52). Best of N points to `candidates` (D79) for code and keeps its own procedure for work that is not code or needs different models.
- **Why.** Five playbooks in the Lead's system prompt would cost tokens on every turn for something rarely used. The rules stay out of skills because a skill can fall out of context after a compaction and the system prompt cannot.
- **Rejected.** Everything in the system prompt; rules as skills.
- **Status.** In force.

## D38. A model can be chosen per delegation, off by default

- **Decision.** When allowed, `delegate_agent` gains `model` (`provider/model`) and `thinking`; the values are checked against what the host reports before the agent is created, and the result block carries the model. When not allowed, the two parameters are absent from the schema.
- **Why.** The model is the person's decision about cost, and two more parameters add words to every turn. The check comes first because Pi silently turns a wrong `thinking` value into `medium`.
- **Rejected.** Always offering the parameters.
- **Status.** In force. The switch became the list `delegate.models` in D52.

## D39. One queue for everything that needs the person: `tropero inbox`

- **Decision.** Each item has a kind, the agent and tree, what must be decided, what tropero already did, and the next command ready to type. It holds questions and alerts that climbed to the person, trees at their limit, Leads that need a successor, and later approvals.
- **Why.** Two commands for two kinds of item make the person remember where to look, and more kinds were coming.
- **Rejected.** `tropero questions` beside a second list.
- **Status.** In force. Detailed by D48.

## D40. A root session's reading turn that the host cut short is delivered once more

- **Decision.** The receipt is still "the message entered a turn" (D6). For a root session, if that turn ended in an error or was cancelled by something other than the person, the message is sent once more, opening with a line that says it is a repeat.
- **Why.** A middle agent does not need this: its task fails and goes up. A root session has no task to fail, so nothing else pushes it on. More than one repeat would feed a dead session forever; that case belongs to `tropero renew`.
- **Rejected.** No repeat; unlimited repeats.
- **Status.** In force. Detailed by D51; applies to every seat since D56.

## D41. Claude Code's own sandbox is a measurement, not a feature

- **Decision.** One combination is measured on real Claude through Paseo: the setting that blocks file-tool writes outside working directories, and the shell sandbox with unsandboxed commands disallowed. Whatever really blocks is switched on by default in the room; whatever does not is documented as absent.
- **Why.** The documentation says it exists, but nobody had measured it through Paseo with an agent in `bypassPermissions`. Switching on an unmeasured fence creates false safety.
- **Rejected.** Enabling the settings on the documentation's word.
- **Status.** In force. The outcome is D53, which replaced the clause that switched on by default whatever blocks.

## D42. The delegator's constraints go down to sub-agents by themselves

- **Decision.** When an agent working on a task delegates, tropero copies every `constraints` entry of that task, word for word, into the sub-agent's assignment, ahead of the constraints the delegator writes. Acceptance criteria do not go down: a sub-agent does only part of the work.
- **Why.** Without it, delegation is a way around a prohibition: the parent may not send code outside, the child may. A prohibition that binds the whole subtree is the safe side, at the price of a few lines that may not concern the child.
- **Rejected.** Telling the middle agent to copy them (a retelling, unverifiable); doing nothing.
- **Status.** In force. Extended to an assignment's constraints by D92.

## D43. An answer cannot widen a lane; widening is the `writes` parameter of `reply_agent`

- **Decision.** An agent that needs to edit outside its lane asks its owner; the owner agrees with `reply_agent` and `writes` set to the new lane. The new lane is checked for overlap as at assignment and written to the ledger in the same transaction as the answer; the agent receives the answer with a line naming the new lane. A "yes" without `writes` leaves the lane unchanged, and the agent is told so.
- **Why.** Otherwise the ledger records one lane while the agent edits in another, and the next agent is assigned that very place with no overlap reported. One path only for changing a lane mid-task.
- **Rejected.** Telling the owner to use `interrupt_agent` (the agent must drop its work for a new assignment); leaving it as it was.
- **Status.** In force.

## D44. A tree is one Lead's tree; its totals are in the ledger

- **Decision.** Every session records a tree id: an agent inherits its owner's tree, and every other role (Lead, Manager, Chief) is the root of its own. A `trees` table holds the tree's turns, tokens and behaviour counters, added in the same transaction as the session's counters; the ledger's self-check compares the tree's totals with the sum of its sessions. The configuration hash (system prompt, native tool groups, tropero's tool schemas; not the model) is recorded on the session, not on the task.
- **Why.** The tree limit is evaluated on every turn and a long-lived tree has hundreds of closed sessions, so the total must be O(1), durable, and checkable. A Lead under a Manager is still the root of its own tree so that limits and statistics are per Lead. The hash is on the session because a host session's prompt and tools do not change after it opens.
- **Rejected.** Summing sessions on every question; keeping totals in memory (lost on restart, exactly when the limit matters).
- **Status.** In force.

## D45. The person can call an owner's tools, not an agent's; the note to the owner is a verbatim record

- **Decision.** `tropero call` goes through the same checks as the tool and accepts only tools the session has in its role as owner; `report_result`, `await_owner`, `notify_owner` and `attach_handoff` are refused. The note to that session holds the tool's name, each argument, and tropero's reply word for word; read-only tools produce no note. After `tropero stop`, the note says who was stopped, which reference holds the work done, and to continue or replace that agent only when the person says so.
- **Why.** Reports, questions and notes are the agent's own testimony; spoken by the person they lose their meaning as evidence. A verbatim record has nothing that can drift from the real tool. The extra sentence after a stop exists because the usual `stop_agent` text invites resuming, which would undo what the person just did.
- **Rejected.** Hand-written notes per tool.
- **Status.** In force. D85 extends it to a Manager's tools.

## D46. Words typed at the command line join the tree's record of the person's words, labelled, and the label contains no word of an agent

- **Decision.** Assignments, instructions and answers typed through `tropero call` and `tropero answer` are appended to the intent record (D24) in time order with the messages to the root session. In later assignments the entry carries a label such as "typed at the command line as an answer to a question from scout-1". An agent assigned with those very words does not see them repeated in the block.
- **Why.** The block of the person's words is what agents trust absolutely: one word of an agent inside it is an injection path. The agent's question still reaches the Lead, verbatim, in a separate framed block.
- **Rejected.** Including the agent's question in the label for context.
- **Status.** In force.

## D47. Reaching a tree's limit is a clean stop, and the limit's marks are derived state

- **Decision.** An agent stopped because its tree reached the limit ends as `canceled` with `tree_budget_exceeded` and can be resumed once the person raises the limit. Whether the tree is "warned" or "stopped" is recomputed from usage and limit at every update and every sweep. The root session gets a message near the limit and when the limit is raised, but none at the limit itself.
- **Why.** An agent stopped because the tree ran out did nothing wrong; making its owner start again burns tokens when they are short. Recomputing catches an agent created just as the tree stopped. A message at the limit would cost one more turn exactly when there are no tokens.
- **Rejected.** Ending as `failed` like a task limit; recording the mark once and acting only then.
- **Status.** In force. Details D35.

## D48. The person's queue is one list, and each item says whether it is the person's turn yet

- **Decision.** `tropero inbox` prints what needs the person; `--all` adds questions and alerts still with the agent's owner. `tropero questions` is gone. Each time an item enters the queue, or is still there after another interval, the daemon writes a `needs you:` line and runs the notification command with the same fields; the command's environment variables are named after those fields.
- **Why.** One data shape for the log, the notification command, `status` and `inbox` lets new kinds of item be added in one place. The variable names were changed while there were no users; after 1.0 they cannot change.
- **Rejected.** Keeping `questions` next to `inbox`.
- **Status.** In force. The repeat rule was changed by D103.

## D49. `skills` is the sixth tool group, and playbooks are in the room for every agent that has it

- **Decision.** A definition without `capabilities` has all six groups; one with a list has `skills` only when it names it. An `orchestrate` Lead has `read`, `search`, `skills` and no `web`. The daemon rewrites the playbooks into each room's `skills/` at every start; without rooms there are no playbooks. An invalid mode, or `orchestrate` on a provider whose tools cannot be limited, is refused before the Lead is given a name.
- **Why.** Hiding playbooks from agents that do not delegate would break "empty means every group" and block the user's own skills in the room too; leaving them costs a few cached description lines. `orchestrate` has no `web` because research can be delegated and every extra group is one more way for the Lead to do the work itself.
- **Rejected.** A separate rule for who sees playbooks; `web` in `orchestrate`.
- **Status.** In force.

## D50. Renewing a seat records its intent first, and the command is `tropero renew`

- **Decision.** The steps, in order: ask the old session for a handover note with an interrupting message, since its running turn is lost anyway (`--no-note` skips it); save the person's words from the old transcript; record the intent; create the new host session; in one transaction switch the session, raise the generation and revoke the old token; stop the old host session. If the process dies midway, the next start finishes or cancels according to whether the switch happened. Messages of earlier host sessions are sealed and never compared with the new transcript. Renewal never changes provider and never happens by itself.
- **Why.** Switching the row before the new host session exists could leave a Lead pointing at nothing. Without the seal, a new message that happens to equal the old session's last one would count as already recorded and be lost. The provider is kept because changing it changes how usage is measured in the middle of a session.
- **Rejected.** `tropero lead renew` (ambiguous with a prompt that starts with "renew"); creating a new tropero session and moving everything to it.
- **Status.** In force. Details D32.
- **Example.** The person types "continue" in the old session and again in the new one. The seal keeps the second "continue" as a new message.

## D51. A root session's health: deliver once more, then tell the person

- **Decision.** When a root session's turn fails or is lost to a host restart, each tropero message in that turn is sent once more in its lifetime, opening with a line that says it is a repeat. A turn the person cancelled is not repeated. If the repeat is cut too, or the host session is gone, the person gets a `renew` item with the reason `failing` or `gone`.
- **Why.** After a host restart nothing guarantees the old message is still in context, so the whole message is repeated. Nothing can push a session that is truly broken, so the right end is telling the person the one command that fixes it.
- **Rejected.** A short reminder instead of the message; staying silent after the repeat.
- **Status.** In force. Details D40; applies to every seat since D56.

## D52. Models per delegation are a list set by the person, not a switch

- **Decision.** The key `delegate.models` lists the `provider/model` values a Lead or agent may choose; empty, the default, means no choice. With entries, `delegate_agent` gains `model` (the schema lists exactly those values) and `thinking`, the result block carries the model, and the two playbooks that need a model choice are installed. Before creating the agent tropero asks the host for the provider's models: a model the host lacks is refused, and a `thinking` level the model does not have is refused with the valid levels when the caller chose it or `strict` is on; a wrong level from a definition file is dropped and the delegator is told. At start the daemon warns about each listed model the host lacks.
- **Why.** The person decides cost by naming models; the schema adds exactly those names, so the Lead cannot choose wrongly; no tool is added. `thinking` stays a free string because levels differ per model, and it is checked because Pi silently runs `medium` on a wrong level.
- **Rejected.** A switch that lets the Lead pick any model on the host (it must guess, or the schema must carry the whole host list, and it may pick the most expensive); a switch plus a `list_models` tool.
- **Status.** In force. Replaces the on/off part of D38.

## D53. No Claude Code fence is on by default; the room is where the user turns one on

- **Decision.** Nothing is enabled by default. [docs/rooms.md](docs/rooms.md) names the two settings and exactly what was measured. The measurement, kept by the real-Paseo sandbox suite: with no fence, file tools and the shell both write outside the working directory; the file-tool setting blocks file tools only; the shell sandbox blocks the shell only, still allows `git commit` in a worktree, and removes network access; both together in the room's `settings.json` block both write paths, and the network stays off even with allowed domains listed. "Outside" does not include the sandbox's own temporary directory `/tmp/claude-<uid>`, which the sandboxed shell can write to.
- **Why.** Half a fence gives false safety and blocks legitimate work such as editing a file in a neighbouring repository at the person's request. The whole fence takes the network from every agent, against the rule that agents run with full permission. Documenting costs no code, no key and nobody's behaviour.
- **Rejected.** Enabling the file-tool setting by default; enabling both by default.
- **Status.** In force. Replaces the "enable what blocks" clause of D41.

## D54. Renewing a seat detaches its agents from the old host session before stopping it

- **Decision.** The host adapter can detach a session from its parent. A renewal detaches every session below the old host session, then stops the old one. While a seat is being renewed, its own `delegate_agent` and `resume_agent` are refused. The renewal waits for agents still being created, and a detach that fails leaves the intent open, to be tried again.
- **Why.** Measured: archiving an agent in Paseo archives everything whose parent label points at it, so renewing a Lead killed all its running agents.
- **Rejected.** Not stopping the old host session (a dead Lead stays in the app and can still receive messages); not setting a parent label (the app's sub-agent tree is lost).
- **Status.** In force. Accepted cost: after a renewal the old agents show at the top level in the Paseo app; `tropero status` still prints the true tree.

## D55. A message for a seat that cannot read right now waits

- **Decision.** The outbox holds messages for a seat in three situations: it is being renewed; its last turn was cut and has not been examined yet; or its host session has vanished. A held message is neither sent, nor confirmed, nor failed.
- **Why.** A message sent in those moments would reach a session about to be stopped, or open a new turn that hides which message the cut turn was reading.
- **Rejected.** Fixing the order within one processing loop (the first resend after a reconnect happens outside it); guessing the cut turn from the transcript's shape.
- **Status.** In force. The remaining limit is B20 in [SPEC.md](SPEC.md).
- **Example.** A result arrives during `tropero renew lead-1`. It waits, and the new session receives it; the handover lists only results the old session really got.

## D56. A coordinating seat is one session row; its holder is a host session

- **Decision.** Lead, Manager and Chief are seats: durable session rows that own the name, tree, mail, tokens and counters. A host session only holds the seat, and `tropero renew` changes the holder. A seat with no holder still receives mail. `tropero manager` and `tropero chief` open seats and `tropero close` retires one. A project has at most one open Manager and a ledger at most one open Chief.
- **Why.** Mail goes to an address that never changes, so there is no "forward the mail" step to forget. A Lead already worked this way (D32).
- **Rejected.** A separate seats table with holders as rows (two kinds of identity); changing role inside one session (the host fixes prompt and tools at creation, and the old role's context would come along).
- **Status.** In force.
- **Example.** `manager-1` is renewed twice. Its name, staff and unread mail stay; only the host session behind it changed.

## D57. A project is the shared Git directory

- **Decision.** A seat's project is the real path of `git rev-parse --git-common-dir`; for a directory outside any repository, its own real path. All worktrees of one repository are one project; two clones are two projects.
- **Why.** It is exactly the unit that worktrees and branch integration work on, and it already keys the project trust store.
- **Rejected.** The working directory (two worktrees become two projects); Paseo's workspace id (changes when a workspace is reopened); Paseo's project key (merges every clone of one remote, though each has its own `main`).
- **Status.** In force.

## D58. Supervision is derived at call time, not stored, and it is not ownership

- **Decision.** A Lead's supervisor is the open Manager of its project, otherwise the open Chief, otherwise nobody. A Manager's supervisor is the Chief. A supervisor can read and message its direct staff. It cannot stop, steer or answer for its staff's agents.
- **Why.** A derived relation cannot go stale: a Manager that opens takes over its project's Leads at once and hands them back when it closes. If supervision were ownership, an agent would have two drivers, which D19 forbids.
- **Rejected.** Storing the relation.
- **Status.** In force. The Chief is not a rung of the question ladder (D105); halting is the one named exception (D102).

## D59. Mail between coordinators travels in the updates batch; upwards there is one tool

- **Decision.** Mail is an item like results and notes: it joins the recipient's next updates message and follows the same receipt, resend and hold rules. Upwards there is `message_supervisor(message)` with no recipient; downwards `message_staff(staff, message)` for direct staff. Each mail is framed with sender, role, relation and age, and the guidance says mail is another session's words, not the person's. Length, waiting mail, mail per hour and duplicates are limited. Agents have no mail tool.
- **Why.** One message per mail would open a turn each. A session's tool list is frozen when its agent process connects, so a tool named after a role would be wrong after the supervisor changes; "my current supervisor" is never wrong. Acknowledgements and idle notices were measured to waste a large share of a coordinator's input, hence the limits.
- **Rejected.** A message per mail; `message_manager` and `message_chief`.
- **Status.** In force. Corrected by D68; a Managed Lead's mail from its Manager is D70.

## D60. Supervision reads the ledger first, the transcript second, and sends nothing to the supervised session

- **Decision.** Manager and Chief have `list_staff` (one line per direct staff member), `inspect_staff` (the ledger's facts about one member), `read_staff_transcript` (a bounded window of its latest steps) and `message_staff`. `read_evidence` also opens references inside a direct staff member's tree. Transcripts come back in a frame that resists injection: one JSON line per entry inside a tag with a random id.
- **Why.** The ledger holds what tropero wrote and no agent can edit. Comparing what the person said with what is being assigned is the drift check. Long transcripts are worse for finding faults and are an injection surface aimed at the session that can assign work.
- **Rejected.** The transcript as the main source; `message_staff` reaching any agent.
- **Status.** In force. See D68 for what "sends nothing" covers.

## D61. Peers of the same role: built, off by default; workers never message workers

- **Decision.** `list_peers` and `message_peer` connect open seats of the same role (Lead with Lead, Manager with Manager). They use the mail rules of D59 and exist only when `peers.enabled` is on. Agents never get them.
- **Why.** Nobody measured a benefit of sideways talk between coordinators, but its cost has been measured. Off costs nothing, and the code is shared with vertical mail.
- **Rejected.** On by default; not building it until there is usage data (cross-machine peers would have no base).
- **Status.** In force. Extended to other machines by D113.
- **Example.** An agent that finds something another lane needs tells its owner with `notify_owner`; the owner passes it on.

## D62. Resend limits depend on the kind of failure; a failed message gives back what it carried

- **Decision.** A message that left the process and got no receipt, while the recipient is idle, is resent a limited number of times with a growing pause. Lost connections, waiting behind a running turn, and held messages do not count. At the limit the message fails with `delivery_cap`, and the results, notes and mail it carried go back to "not delivered" instead of being lost. An agent that cannot be reached ends its task as `failed` with `undeliverable`.
- **Why.** Sending forever lets one broken recipient block every later result, and nobody is told. One limit for all failures treats a flaky host and a dead reader alike.
- **Rejected.** Unlimited resends with a warning; a single limit; a `retry` command for dead messages.
- **Status.** In force for agents. For seats, changed by D67.

## D63. A former holder of a seat can never get its rights back

- **Decision.** When a seat changes holder, the old holder's token is deleted from the ledger, not merely marked revoked. Its later tool calls are refused at the MCP gateway.
- **Why.** "The token is valid" then always means "this session holds the seat". Checking the generation inside every tool would only add places to forget.
- **Rejected.** A per-tool generation check.
- **Status.** In force. What the old holder did outside tropero (files, Git) is covered by stopping it first (D50) and by compare-and-swap on Git refs (D75).

## D64. Retention: bodies expire, rows stay

- **Decision.** After `retention.days`, tropero drops the large text of a finished task: the assignment, the report, questions, notes and answers. Mail, intent records and approval requests expire the same way. Rows, keys, states, titles, criteria, per-criterion claims, counters and times stay, with an `expired_at` mark. Nothing expires while it is open, unreceipted, or referenced by something that has not expired.
- **Why.** References keep pointing somewhere and the audit trail ("who gave what to whom, when, with what outcome") stays whole, while a task shrinks to a few hundred bytes.
- **Rejected.** Keeping everything; deleting rows (needs cross-table checks and loses the audit trail); `VACUUM`.
- **Status.** In force. D82 keeps the text of an open assignment's tree; D96 expires gate logs; trigger events have their own window (D114).
- **Example.** `read_evidence` on an expired result says it expired and when, and still prints the per-criterion claims; resuming or attaching it is refused.

## D65. `tropero audit`: a read-only trail built from the ledger

- **Decision.** `tropero audit <session or result reference>` prints the path of a piece of work: the person's words, the seat that received them and its changes of holder, the assignment, deliveries with receipts, questions and who answered, what the person did from the command line, the result, and where it went. It writes nothing and does not ask the host. A `past_holders` table records each holder a seat has had.
- **Why.** It answers the first principle's question directly: "through whose hands did my intent pass, and where did it change?"
- **Rejected.** Exporting to a tracing standard (PROV, OpenTelemetry) that nobody reads yet.
- **Status.** In force. D68 adds the mail read before an assignment.

## D66. The ledger records the tool list each seat's current holder actually received

- **Decision.** For every seat, tropero stores the tool names the MCP gateway returned to the holder's last `tools/list`. It uses this to say plainly when a seat cannot write upwards.
- **Why.** Measured: the client does not ask for the tool list again between turns, so a Lead opened before it had a supervisor has no `message_supervisor` until it is renewed. Recording what was served is an observed fact; anything else is a guess.
- **Rejected.** Guessing case by case; comparing opening times.
- **Status.** In force.
- **Example.** `message_staff` to such a Lead replies that the recipient has no tool to answer with, so the supervisor does not read silence as "no reply needed".

## D67. A message to a seat that hits the resend limit waits instead of failing

- **Decision.** For seats only: at the limit the message keeps its id and its items, tropero stops sending and advises a renewal. When the seat completes a turn or gets a new holder, the count starts again; the usual receipt check then confirms the message or sends it on. A host that refuses a message to a seat outright (`invalid_request`) still makes the message fail and the seat held; the inbox item says what happened.
- **Why.** Under D62 a new holder could be declared unreachable before receiving anything, and a late reader could get the same result twice under two ids.
- **Rejected.** Scanning the transcript for marks of failed messages and re-attaching their items.
- **Status.** In force. Changes D62 for seats; agents are unchanged.

## D68. Small corrections after the two reviews of supervision and mail

- **Decision.** (1) The relation printed on a mail is computed at delivery; if it changed, both are shown. (2) A supervisor's mail may change how and in what order the person's request is done; it adds no work and lifts no limit set by the person. (3) `inspect_staff` still copies the person's new words into the inspected seat's intent record, so the reference it prints can be opened. (4) In a staff transcript an entry is labelled `tropero` only if it did not pass through another agent. (5) `tropero close` closes the seat and builds its report in one step before stopping the host session. (6) An audit trail also lists mail the assigning seat read before the assignment, and says tropero does not know whether any of it led to the work.
- **Why.** Each fixes a place where a reader could draw a wrong conclusion about who asked for what.
- **Rejected.** For (3): not recording (the printed reference would not open).
- **Status.** In force. "Leaves no trace" in D60 means no message reaches the inspected session and its state does not change.

## D69. A Managed Lead is a Lead seat that carries an assignment, not a child of the Manager

- **Decision.** A Managed Lead is a seat of kind `managed` plus a row in `assignments` linking it to the project. There is no ownership edge from Manager to Lead. Each Managed Lead is the root of its own tree. The Manager's rights over it (stop, integrate, finish) are checked against the assignment row.
- **Why.** With an ownership edge all of a Manager's Leads would merge into one tree: one shared agent limit, shared lanes, and the Leads' agents pushed one level too deep to delegate.
- **Rejected.** An ownership edge; modelling the assignment as a new kind of request.
- **Status.** In force. Authority over standing work is per project (D89).

## D70. The person's words travel with the assignment; `delegate_work` is how a Manager gives work

- **Decision.** The Manager writes the goal, criteria and constraints. tropero adds, word for word, what the person said to the Manager, labelled as such. Every agent below the Managed Lead receives it too (D24). `delegate_work` is refused if the person has said nothing to the Manager since the seat opened; words the Chief passed down when it opened the Manager count (D100). A Managed Lead is told to act on what its Manager writes about the assignment, inside the assignment: for that Lead such mail is how the work goes on, not an order from outside it.
- **Why.** If each level rewrites the request, the level below has nothing to compare against. With the original beside the Manager's version, the Lead and the audit reader can see the difference.
- **Rejected.** The Manager writing the whole assignment itself.
- **Status.** In force. A Manager does not invent work. The opening cut is D86; the Chief starts work with `start_coordinator` (D100).

## D71. tropero creates and removes worktrees with Git itself, not with Paseo

- **Decision.** Worktrees live under tropero's home and are created with `git worktree add --lock` on a new branch `tropero/<name>` from a recorded commit. A branch name is never reused. The session opens with that directory as its working directory.
- **Why.** Creation and removal stay fully in tropero's hands, repeating them after a crash is safe, and a new Paseo version cannot change the behaviour. Measured: Paseo's own removal forces deletion, removes ignored files, archives every agent in the workspace, and silently renames a clashing branch.
- **Rejected.** Paseo's workspace creation; Paseo's per-agent worktree option.
- **Status.** In force.

## D72. Removing a worktree needs a proof; with the proof tropero removes it, without it the person decides

- **Decision.** tropero removes a worktree itself only when nothing can be lost: no open session in it; no modified, untracked or conflicted file; ignored files only on paths the person declared rebuildable; no hidden-change flags; no submodule; HEAD on the worktree's own branch; and the branch tip already in the target branch or saved under `refs/tropero/kept/<name>`. Otherwise an approval item lists exactly what would be lost.
- **Why.** Measured: `git worktree remove` without `--force` still deletes ignored files such as `.env` and removes a worktree with unreachable commits, so a clean `git status` proves nothing. Asking the person every time teaches them to approve without reading.
- **Rejected.** Approval for every removal; removal decided by a model.
- **Status.** In force. Tightened by D90 and D95. The promise covers tropero's tools only; an agent's shell can still run Git.

## D73. One approval queue: `tropero approve <n>` and `tropero deny <n>`

- **Decision.** An `approvals` table holds each request: its kind, project, requesting session, a body tropero builds from facts (files that would be lost, branch, commit), its state and who decided. It shows as an `approval` item in the inbox. Approving something that loses data requires typing the branch name. No agent tool can decide an item.
- **Why.** Later features need the same queue (stopping a hierarchy, preparing a repository, triggers, the plugin), so the shape chosen here is the common one.
- **Rejected.** Reusing the notes table (bound to a task); a command per kind of approval.
- **Status.** In force. Tightened by D95; extended to every kind by D103.

## D74. Quality gates belong to the person and are declared once per project

- **Decision.** Gates are shell commands in `.tropero/project.json`, read from the tip of the target branch with `git show`, never from an agent's worktree, and only for a trusted project. The file also sets the integration mode and approver, a worktree setup command, and which ignored paths are rebuildable. A gate runs on the exact commit that would become the new tip, in its own process group, without tokens or `GIT_*` in its environment. The verdict depends on the exit code only; a pass after a retry is recorded as `flaky`. A branch whose diff touches `.tropero/` is integrated only with the person's approval.
- **Why.** If the Manager declared the gates, a model would choose its own yardstick and could weaken it unseen. In the repository, a gate change is a commit that passes through the person, and an agent editing the file in its branch cannot change the gate judging that branch.
- **Rejected.** Gates in the Manager's assignment; gates in tropero's configuration outside the repository.
- **Status.** In force. Detailed by D87 and D96. No promise of soundness: a gate that exits 0 without running tests is a mistake in the gate.

## D75. Integration is a queue per project: the Lead submits, tropero checks, the Manager decides, tropero writes the ref

- **Decision.** A Managed Lead calls `submit_work`; uncommitted changes are refused. Per project, one submission at a time: verify the ref, measure the lane (D78), build the candidate commit, run the required gates on it. Failures go back to the Lead with a reason from a closed set (`out_of_lane`, `base_moved`, `conflict`, `gate_failed`, `branch_moved`, `declined`; D87) without waking the Manager. On a pass the Manager decides with `integrate_branch(staff, head)`; a different `head` is refused. tropero then moves the target branch by compare-and-swap, or by a fast-forward merge in the clean worktree that has it checked out; a dirty one becomes an item for the person.
- **Why.** Gates know nothing about whether the work matches the person's intent, so a Manager compares criteria and the person's words with the evidence. Running gates on the result of integration catches conflicts of meaning that a branch-only run misses. Measured: `update-ref` on a checked-out branch succeeds and leaves the person's checkout showing the new work as staged deletions.
- **Rejected.** Automatic integration when gates pass; tropero rebasing (rewrites commits, loses the ancestry proof); squashing; speculative batching.
- **Status.** In force. D87 settles the states and the return reasons. Modes are `ff` (default) and `merge`; integration is local, publishing is the person's.

## D76. Reports to the Manager are built by tropero from the ledger and sent only when there is something to decide

- **Decision.** A report opens when a submission passed its gates and awaits a decision, an assignment was returned too many times, the Lead's tree hit its limit, the Lead's session is lost or broken, the Lead sits idle with work on its branch not yet integrated and nothing in the queue, or a worktree could not be built. The report is an item in the updates batch. It holds the facts since the assignment's cursor, each with a reference; the Lead's own claims come after, labelled. The cursor moves only when the message has a receipt.
- **Why.** A Lead writing its own report is the "summary drifts from the record" failure and costs Lead tokens every turn. Pushing after every Lead turn multiplies the Manager's turns with nothing to decide.
- **Rejected.** Reports written by the Lead; a report after every turn.
- **Status.** In force. Amended by D88 and D89.

## D77. The Manager gets four tools and the Managed Lead one

- **Decision.** Manager: `delegate_work`, `stop_lead`, `integrate_branch`, `end_work`. Managed Lead: `submit_work`. `stop_lead` stops the Lead's agents and cancels its running turn; the assignment stays and the Lead goes on at its next mail or when the person speaks to it. `end_work` ends the assignment: it closes the Lead's seat and removes the worktree under D72.
- **Why.** Every tool is paid for in every turn. A `resume_work` would only be "send the stopped Lead a message", which `message_staff` does. A separate `remove_worktree` would allow "assignment alive, worktree gone".
- **Rejected.** Six tools; fewer tools with an `action` parameter (models pick the wrong branch of a multi-purpose tool more often than the wrong tool).
- **Status.** In force.

## D78. An agent gets its own worktree with `isolation: "worktree"`, and lanes are measured on commits

- **Decision.** The parameter exists only when the owner's directory is inside a Git repository. The worktree starts at the owner's HEAD on branch `tropero/<handle>`; the result carries the branch, its tip and the changed files. tropero measures the lane on `merge-base..tip`, counting both paths of a rename, when it delivers the result and at `submit_work`. Files outside the lane become an `out_of_lane` warning. Uncommitted changes refuse a `completed` or `partial` report and are a warning on `not_done` (D90). Lane overlap applies only between sessions sharing a worktree.
- **Why.** Commits are exact and repeatable. Measured: `git diff --name-only` shows only the new path of a rename, so a file moved into the lane from outside looked as if it had always been inside.
- **Rejected.** Measuring the working tree with `status` (an agent can hide changes); watching the file system (heavy, noisy, cannot name the agent).
- **Status.** In force. Amended by D90. For agents sharing the owner's directory the lane is still only a claim.

## D79. Best of N for agents: `candidates` 2 or 3, only with a required gate and only when the person enabled it

- **Decision.** With `delegate.candidates` above 1, a Lead's `delegate_agent` accepts `candidates`. Each candidate works in its own worktree from the same commit with the same assignment and cannot see the others. When all are done tropero runs the gates once per distinct tree, drops failures, merges identical trees, and hands the owner a table it built: shuffled labels, diffstat, files out of lane, gate verdicts and per-criterion claims, without report bodies. The owner picks and integrates the chosen branch; losers are kept under a saved ref.
- **Why.** Published gains come from small N, and the bottleneck is the selector, not generation. So: deterministic filters first, then the owning Lead choosing on structured evidence, by its merge.
- **Rejected.** A separate LLM judge; candidates at the Manager level (N times the cost of a whole tree, no supporting measurement).
- **Status.** In force. Detailed by D91, limited to Leads by D93. Off by default, like D52: multiplying cost is the person's decision.

## D80. Trust is per shared Git directory, like the project of D57

- **Decision.** `tropero trust` records the project key, so every worktree of a trusted repository is trusted.
- **Why.** Worktrees created by tropero have their own root. Under the old rule a Managed Lead lost the project's agent definitions and gates did not run.
- **Rejected.** Looking up the main checkout for Managed Leads only (two rules for one idea).
- **Status.** In force.

## D81. Every Git command of tropero goes through one layer, the package `@tropero/git`

- **Decision.** Git calls are asynchronous, with a timeout and an output limit. They always run with hooks and the file-system monitor disabled, without `GIT_*` variables, and without terminal prompts. Plumbing commands are preferred. The Git floor is 2.38, checked at start: below it the worktree and integration tools are not offered and `tropero status` says why.
- **Why.** Measured: an agent that sets `core.fsmonitor` or `core.hooksPath` in its worktree gets its script run at every later `git status`, also inside tropero's process. The older synchronous helper blocked the event loop and had no timeout.
- **Rejected.** Calling Git ad hoc from each feature.
- **Status.** In force. Paths that run only when `.gitattributes` names them, and fetch helpers, still follow the repository's configuration: see B42 in [SPEC.md](SPEC.md). Git commands the person types are not shielded: they run what an agent wrote into the shared configuration.

## D82. An assignment's limit is its Lead's tree limit; no model sets or raises it

- **Decision.** The limit of a Managed Lead's tree is the normal tree limit, raised by the person with `tropero budget`. The number of open assignments per project is limited, so a Manager's total spend is bounded by the product. Text in the tree of an open assignment does not expire (D64).
- **Why.** A Managed Lead is the root of its tree (D69), so the tree limit already is the assignment limit. A second layer would be a second place for two numbers to disagree.
- **Rejected.** A budget parameter on `delegate_work`.
- **Status.** In force.

## D83. The Manager does not choose a Managed Lead's target branch, provider or mode

- **Decision.** `delegate_work` has no branch or model parameter. The target is the branch checked out in the Manager's directory when it delegates. The provider and mode come from configuration (`lead.provider`, `lead.mode`). A detached HEAD, or a branch with no commit yet, is refused with what the person has to do.
- **Why.** The target branch is part of the person's intent, and the person stated it by where they opened the Manager. Each parameter also costs schema words on every turn.
- **Rejected.** `target` and `provider` parameters.
- **Status.** In force.
- **Example.** To integrate into `release`, open the Manager in a checkout of `release`. A second Manager at the same time needs a separate clone: a project has one.

## D84. `stop_lead` tells the Lead with an interrupting message: who stopped it, why, and which agents were stopped

- **Decision.** The message is an ordinary outbox message, so it survives a crash. It cancels the Lead's running turn and opens one in which the Lead reads it. The Manager's reason is framed like mail, not as an order.
- **Why.** After a silent cancel the Lead wakes at its next message not knowing its agents were stopped, and delegates the same work again. A queued message would wait for the very turn that must stop.
- **Rejected.** Cancelling without a message; a queued message.
- **Status.** In force.

## D85. The person can call a Manager's tools through `tropero call`

- **Decision.** The call passes the tool's normal checks. A typed `goal` is added to the Manager seat's record of the person's words, labelled as typed at the command line, and only if the work was really given. The Manager is told at its next turn what was called, with which arguments, and what tropero replied. `integrate_branch` can be called too: calling it with the exact commit is the person's approval, so no approval item is raised.
- **Why.** `tropero call` already is the way a person acts for a session (D33). A person untangling a stuck Manager has no other hand.
- **Rejected.** A separate `tropero delegate` command; forbidding it.
- **Status.** In force. Other approvals do not go this way (D73).

## D86. A Managed Lead's opening carries the newest part of the person's words; its intent record gets all of them

- **Decision.** The opening uses the same cut as an agent's assignment (D24): newest first, within the limit, the rest readable with `read_evidence`. In the same transaction the Lead's intent record receives the Manager's whole record, each message labelled as said to that Manager.
- **Why.** The opening is what the Lead re-reads after every compaction, and a long-lived Manager's record is mostly about other Leads' work. One cutting rule for every level means one rule to understand.
- **Rejected.** Copying the whole record into the opening.
- **Status.** In force.

## D87. The submission queue: states, who is told when, and what D75 left open

- **Decision.** A submission moves `queued` → `checking` → `waiting` → `integrating` → `integrated`, or ends `returned` with a reason or `withdrawn`. `submit_work` refuses a dirty worktree at once, so `uncommitted` is not a return reason; the reasons are `out_of_lane`, `base_moved`, `conflict`, `gate_failed`, `branch_moved` and `declined` (the person denied the integration). An assignment has at most one submission in the queue: a new one withdraws a queued or checking one, and is refused while one is `integrating`; `end_work` and `tropero close` withdraw the queued submission and cancel its approval item in the same transaction.
  All gates of a project run in one gates worktree (`<worktrees>/gates`, detached HEAD), reused for every check, where ignored files stay between runs. The setup command runs there before the gates of each check, as a required step. Gates run in declared order and stop at the first required failure; the return message lists the gates that did not run. A waiting submission is checked again when the decision comes, not each time the target moves. After a crash a `checking` submission goes back to `queued`, and an `integrating` one whose target already holds the commit is only recorded. A merge commit's author is the repository's Git identity.
  The Lead gets a message for every return and for integration. The Manager gets `ready` (passed, a decision is due), `integrated` or `decision_void` (the outcome of a decision that was still running when its call returned), `returned_often`, and `blocked` (once per reason, when only the person can unblock a submission). The person approves when the project says `integration.approval: "human"`, when the branch touches `.tropero/`, or when the target is checked out with changes; that last item goes on by itself at the re-check once the checkout is clean. A person who calls `integrate_branch` has given the approval (D85).
- **Why.** Re-checking every waiting branch on each change of the target runs N−1 gate suites for branches nobody has decided on. Stopping at the first failure keeps the project's queue moving, and the order is the person's. A lane-widening tool would make the lane no fence at all.
- **Rejected.** Re-checking on every target change; running all gates after a failure; a tool that widens the assignment's lane.
- **Status.** In force. Accepted: a gate can pass on a stale build cache in the gates worktree.

## D88. The remaining reports of D76, the "since last report" block, and what the Manager pulls

- **Decision.** Three more reports: `idle` (an open assignment whose Lead has stopped working with something not yet integrated, for longer than a set time), `budget` (the Lead's tree hit its limit) and `unwell` (the Lead carries renewal advice `gone`, `failing` or `undeliverable`). Each assignment in a batch gets exactly one block of facts since the cursor. `list_staff` and `inspect_staff` show assignments and submissions.
- **Why.** If every report carried the block, three reports about one Lead would repeat the same facts three times. The idle clock lives in memory and repeats are prevented by the Lead's turn count, so no extra write per turn is needed; the price is a report that can be one interval late after a restart.
- **Rejected.** Storing "last turn ended at" in the ledger for one report; a full block on every report.
- **Status.** In force.

## D89. A new Manager of a project learns the standing work from the ledger, not from the previous Manager

- **Decision.** Standing work is every unfinished assignment with its branch and latest submission, assignments still building a worktree, and the project's items waiting for the person. A renewed Manager finds it in its handover; a newly opened Manager on a project with standing work gets one message with the same list; `tropero close` on a Manager prints it for the person. The report cursor belongs to the seat that read: a new Manager's first block about each assignment starts at the assignment.
- **Why.** Without it, a submission whose `ready` report went to the previous Manager would never be looked at again, because no event opens a turn for the new one.
- **Rejected.** Doing nothing; resending old reports (stale events instead of the present state).
- **Status.** In force.

## D90. An isolated agent builds its own environment, cannot report with unfinished work in the worktree, and its result carries what tropero read on the branch

- **Decision.** The setup command is not run for an agent's worktree; the assignment says the worktree is fresh and quotes the project's setup command for a trusted project. `report_result` with `completed` or `partial` is refused while the worktree has uncommitted or untracked files; `not_done` is recorded with an `uncommitted` warning. `resume_agent` is refused when the agent's worktree is gone. tropero measures the branch at one point, when it builds the message that delivers the result, and stores branch, base, tip, commits, changed files, files out of lane and uncommitted work on the result.
- **Why.** The agent knows whether its task needs an install. A refusal at report time is fixed in seconds while the agent still has context; a warning to the owner costs a resume. `completed` with the work not on the branch is a false claim of the kind the report gate exists to stop. Measuring at delivery is one point, after the agent's turn, when the branch no longer moves.
- **Rejected.** Running setup inside `delegate_agent` (hits the MCP timeout); measuring at report time or at each of five closing paths.
- **Status.** In force. Clarifies D78.

## D91. Best of N: how it works

- **Decision.** One `delegate_agent` call with `candidates` creates a group in the ledger and N ordinary agents, each in a worktree from the same commit, with the same assignment word for word. Results are held until the whole group has reported. tropero then drops candidates with no usable report or no commit, groups the rest by tree, and runs the gates once per distinct tree. The table reaches the owner as a `<candidates>` block in the updates batch. The owner chooses by integrating: once the tip of a listed candidate is an ancestor of the owner's branch, the others are removed under D72. Each candidate counts against every limit as one agent; without room for all N the whole call is refused. A candidate that cannot be opened is named in the answer and the group runs with the rest; if none opens, the call fails. A Managed Lead's tree reads the gates at the tip of the assignment's target branch; any other Lead's tree reads them at the commit the candidates grew from, where a gate only filters for the owner and opens no way to integration.
- **Why.** A table of its own keeps the verdict (labels, who was dropped, why) fixed, so a resend shows the same table. Reading ancestry in Git costs nothing and is a fact; a `pick_candidate` tool would cost tokens every turn and be a model's claim. Two commits with the same tree give the same files, so a second gate run measures only flakiness.
- **Rejected.** A message type of its own; a `pick_candidate` tool; one model per candidate; tropero integrating for the owner.
- **Status.** In force. Details D79. Accepted cost: a squash or cherry-pick is not recognised, so those worktrees stay until the owner closes.

## D92. An assignment's constraints and lane go down the tree of the Lead that carries it

- **Decision.** When a Managed Lead delegates, tropero copies every constraint of the assignment into the agent's assignment, and the agent's lane must lie inside the assignment's lane. An agent that edits files and was given no `writes` holds its delegator's whole lane.
- **Why.** The texts already promised that the lane "holds for you and for every agent you start", but the code did not enforce it: agents edited outside and the branch came back `out_of_lane`. A limit the person set through the Manager must bind the last agent without anyone having to remember.
- **Rejected.** Changing the words to match the code, that is, telling the Lead to copy the limits itself (D42 already rejected that).
- **Status.** In force. Extends D42 and D27.

## D93. Only a Lead may open a group of candidates

- **Decision.** `candidates` is in the `delegate_agent` schema of Lead seats only. An agent below a Lead is not offered it and is refused if it tries.
- **Why.** The parameter pushed the delegating agent's tool surface over its ceiling (D36). Each candidate is a full agent; opened at a middle level, the cost multiplies with depth where the person cannot see it.
- **Rejected.** Raising the ceiling.
- **Status.** In force.

## D94. The person's approval of an integration is about the Lead's commit and survives a move of the target branch

- **Decision.** An `integrate` item names the Lead's branch and its tip. The person approves that tip. If the target moves before tropero writes, tropero rebuilds the candidate on the new target and runs the gates again: a pass integrates without asking again, a failure goes back to the Lead. The item says so in words.
- **Why.** What the person judges is the Lead's work. Whether it still merges and passes on the new target is answered by the person's own gates, not better by the person's eyes. A second question for every moved target is read worse than the first.
- **Rejected.** Tying the approval to the exact candidate commit and asking again.
- **Status.** In force. A person who wants to look again after every move uses mode `ff`.

## D95. An approval item never changes after it is written, and the approval is checked again when it is carried out

- **Decision.** The body of an open `remove_worktree` item is never overwritten. If what would be lost changes, the old item is cancelled with a reason and a new one gets a new number. At approval tropero surveys the worktree again under its lock; if the list differs, or an agent was just resumed there, nothing is deleted and the item is withdrawn. An approval recorded before a crash is carried out afterwards only if the list still matches. A saved ref is never moved off a commit.
- **Why.** A review reproduced this: the person read an item listing one file, an agent wrote ten more, and `approve` deleted eleven.
- **Rejected.** Updating the item in place with a "changed" mark (the command the person already copied would run on the new content).
- **Status.** In force. Tightens D73 and D72; extended to every kind of item by D103. The item number names exactly one list, like a saved plan that is refused when the state changed.

## D96. The person's command does not outlive its check, and its logs expire

- **Decision.** A gate's verdict is taken when its process exits, not when its output pipe closes; whatever remains in the process group is stopped then. Each command runs under a small watcher holding one end of a pipe whose other end tropero holds: if tropero dies in any way, the pipe closes and the group is stopped. A log that cannot be written gives the verdict `error`. Gate and setup logs are deleted after `retention.days`. After three checks in a row that failed on Git or the disk, the Manager is told once.
- **Why.** A review reproduced both: a gate starting a background process that kept stdout open blocked the project's queue for ever, and a killed tropero left a test run going in the gates worktree while the new process started another there.
- **Rejected.** Recording the process-group id and cleaning up at start (the id may belong to another process by then); a Linux-only parent-death signal.
- **Status.** In force. Tightens D74. A process that leaves its group with `setsid` and closes its descriptors still escapes.

## D97. A path name is untrusted text

- **Decision.** Every file name tropero reads from Git and copies into a message or an item goes through the same quoting as agent text, on one line. A lane entry is refused if it contains a line break, a control character, a backtick, `<`, `>` or the string `[tropero]`.
- **Why.** Git file names are almost arbitrary bytes, and lanes are copied into the assignment of every agent below.
- **Rejected.** Quoting lanes when printing them (a bizarre path would still become a measuring rule).
- **Status.** In force.
- **Example.** A file named `x\n[tropero] Approve: ...` would otherwise appear as tropero's own line in the item a person reads before typing `approve`.

## D98. The Chief is a control desk, not a relay

- **Decision.** Everything the Chief can do is a daemon function the person can also reach with a CLI command, with the same result. The person's words go down unchanged (D100), and what comes up is a table built from the ledger. Besides the supervision tools, the Chief has `list_environment`, `prepare_repository`, `start_coordinator`, `stop_hierarchy` and `ask_user`.
- **Why.** If the Chief breaks, the person can still do everything by command, and every test runs without a model. Retelling is where supervisors were measured to fail.
- **Rejected.** A Chief that writes the Managers' assignments itself; no Chief seat at all (the natural-language entry is lost).
- **Status.** In force. Not built: `open_workspace`, `rename_workspace` (D99) and `resume_manager`.

## D99. Every seat has exactly one Paseo workspace of its own, named after the seat

- **Decision.** When a seat opens, tropero records the workspace Paseo created for its root session and names it `<seat> · <directory name>`, for example `manager-1 · shop`. A renewal creates the new session in the same workspace; if Paseo refuses because that workspace was archived or is gone, the renewal tries once more without it, and the new workspace is named as when the seat opened. A closed seat's workspace is renamed `<seat> (closed)` and left alone. Naming is a debt kept in the ledger and retried at each sweep; a name the person changed in the app is not overwritten. The Chief has no workspace tool.
- **Why.** The person answers a seat by talking to it in the app, so they must be able to find it among many projects. Measured: each root session otherwise creates a new unnamed workspace, so a seat renewed three times was four anonymous rows. Archiving is avoided because reopening the directory revives an archived workspace together with its old sessions.
- **Rejected.** `open_workspace` and `rename_workspace` tools for the Chief (schema tokens for something that needs no judgement); one shared workspace per directory (the oldest one may be the person's).
- **Status.** In force.

## D100. `start_coordinator`: the Chief opens a Manager or a Lead, the person's words go along unchanged, and only in a trusted project

- **Decision.** Parameters: `role`, `directory`, and `part` (this seat's share of the work, written by the Chief). The new seat's intent record is seeded from the Chief's, each message labelled as said to the Chief; `part` follows, marked as the Chief's, and the person's words win a conflict. The call is refused if the person has said nothing to the Chief, if the project is not trusted, or if the seat would not be the Chief's direct staff. Open seats are limited by `limits.maxOpenSeats`; a seat still being opened counts. The Chief chooses neither provider nor mode.
- **Why.** A session opened in a directory loads that directory's hooks, environment and MCP configuration, so a model must not choose where unknown code runs. If the Chief wrote the opening, a model's words would count as the person's and would unlock `delegate_work`: the hole D70 closed.
- **Rejected.** The Chief passing nothing (the person must say everything twice); the Chief writing the opening.
- **Status.** In force. A person typing `tropero manager` is not blocked by trust: that is the person's choice.

## D101. `prepare_repository`: tropero runs Git after the person approves; a clone passes through a quarantine directory and is not trusted

- **Decision.** The tool returns an approval number at once; the work happens after approval and the Chief is told by message. New repository: `git init` plus one empty commit, under the person's Git identity or a neutral one when the machine has none, not signed; it is trusted at once because it is empty, unless an untrusted project encloses it (D110). Clone: only `https`, `ssh` and `host:path` addresses; the remote is inspected first so the item shows the real address and default branch; the clone goes into a temporary directory beside the target with hooks, submodules and LFS downloads off; tropero lists the configuration files a host would load; only then is it checked out and renamed into place. A cloned repository is not trusted: the report lists those files and the `tropero trust` command. The person's own command, `tropero prepare`, acts at once.
- **Why.** Paseo's SDK has no `git init` and no public clone. Cloning straight into the target leaves a half checkout after a failure.
- **Rejected.** Calling the Paseo CLI; only printing commands for the person to type (the Chief could not set up a project); a minimum Git version for cloning (vendor version strings do not reveal backported fixes, so the item prints the version instead).
- **Status.** In force. Corrected by D110.

## D102. Halting a tree of seats puts it in the state `halted`: nothing in it runs, nothing is deleted, only the person lets it run again

- **Decision.** `stop_hierarchy` takes a scope: one direct staff member with everything below, all staff, or everything including the Chief. The person approves a scope, not a list. In one transaction every seat in scope becomes `halted`. Then every running turn and gate command in scope is cancelled, which is what stops the spending. Then, bottom up, each seat's agents are stopped for good. A halted seat keeps its host session, assignment, branch, worktree, files and mail; its tool calls are refused with `halted`, nothing is sent to it, and its submissions are not checked. `tropero resume <seat>` is the person's only. The person's own command is `tropero halt`, which acts at once.
- **Why.** The flag is the only thing that blocks all three ways a session can be woken: tropero, another seat, and a person typing in the app. Stopping the host session would not hold, because Paseo reopens an archived session at any message.
- **Rejected.** Closing the seats (ends assignments and removes worktrees, the opposite of "stop to look"); terminating host sessions; approving a fixed list (a stop is urgent and the tree keeps growing).
- **Status.** In force. This is the named exception to D58: on the person's approved order tropero reaches a Manager's Leads. D119 adds `halt --all`.

## D103. One approval flow for everything that needs the person

- **Decision.** Nothing that cannot be undone, and nothing that widens what a session may do, happens without the person. Each kind of item registers two functions: build the item, and decide (check the facts again, then act, D95). Items are immutable; a changed request is a new item with a new number. An item requested by a model expires after a set time and the requester is told; an item built from a standing object (a worktree, a submission) does not expire. The requester always learns the outcome by message. After a denial, the same request is accepted again only once the person has said something new to the requesting seat. Reminders to the person thin out: at once, then at doubling intervals, never less than once a day. An item never leaves the inbox until it is handled.
- **Why.** A person away for eight hours who gets sixteen identical calls per item learns to switch the notifier off and misses the first call of the next item. Measured elsewhere: after the first dismissal, most repeats of the same alert are dismissed too. Silence is neither approval nor a right to keep a stale stop order pending for ever.
- **Rejected.** A steady reminder interval (D19); standing approval per kind; Paseo's own permission prompts (bound to one turn, outside the ledger, answerable by another agent).
- **Status.** In force. Extends D73 and D95; changes the repeat rule of D19 and D48.

## D104. `ask_user`: the channel from a supervising seat to the person

- **Decision.** Manager and Chief can call `ask_user(question)`. The question becomes an inbox item, the person is called at the D103 rhythm, and the seat is told to end its turn. The person answers with `tropero answer <seat> "<words>"` or by talking to the seat in the app; either closes all of the seat's open questions. Words typed for another command (`tropero call`, the reason of a `deny`) do not. The question is not recorded when tropero cannot read the conversation, or when the seat is closed or halted during the read. Open questions per seat are limited and an exact duplicate is refused.
- **Why.** Without a channel a seat either guesses for the person or stands still; both lose the person's intent at the top level. The answer is the person's words, so it travels with everything the seat delegates afterwards (D70, D100).
- **Rejected.** Telling the person after every turn (noise); approval-style questions with fixed choices (the seat must guess the answers in advance).
- **Status.** In force. A Lead has no such tool: its session is where the person already talks.

## D105. The Chief is not a rung of the question ladder; it sees everything that waits for the person

- **Decision.** The ladder of D19 is unchanged: owner, owners above it, then the person. `list_environment` shows the Chief what waits for the person: which item, whose, and how long, never the text; at most 20, the rest counted. The Chief gets no message when an item reaches the person.
- **Why.** The Chief cannot answer for an owner (D19) and cannot touch another seat's agents (D58), so as a rung it would only add delay. A Chief guessing the person's intent is wrong in a way nobody sees.
- **Rejected.** The Chief as a rung; telling the Chief in parallel (a turn spent with nothing to do); the Chief answering by quoting the person.
- **Status.** In force. Replaces the rule that the Chief joins the top of the ladder.

## D106. The tool × role table is data; the code, the tests and the documentation all read it

- **Decision.** One module states, for each tool, which roles always have it, which have it under a named condition (`delegates`, `owns`, `supervised`, `peers`, `gives_work`, `carries_work`), and that every other cell is `never`. The tool list of a session, the refusal of a call, and what the person may call for a session are all derived from it. Tests walk every `never` cell, check a hand-written list of cells that must never open, call each tool with a target outside its scope, and compare the printed table with [packages/orchestrator/tool-table.md](packages/orchestrator/tool-table.md).
- **Why.** The list used to be assembled in seven places and the call path trusted it without checking the role. The first run of the new test found a hole: a late `message_supervisor` exception let the Chief reach a tool it never has.
- **Rejected.** Keeping the code and adding a listing test that reads the same source as the code; an external policy engine.
- **Status.** In force.

## D107. A daily token limit for the whole environment: at the limit no new work is accepted, and running work is not stopped

- **Decision.** The limit counts input plus output tokens of every session, seats included, per calendar day of the machine. Near the limit the person gets an inbox item. At the limit, `delegate_agent`, `resume_agent`, `interrupt_agent`, `delegate_work`, `start_coordinator` and opening a seat are refused with `environment_budget` and the time the limit reopens. The item and `tropero status` print how much running work can still spend. The next day, or after `tropero budget --environment --add <tokens>` (for today only), refused seats get one message that new work is accepted again.
- **Why.** The tree limit does not bound the number of trees. A calendar day reopens by itself and is predictable. Running work is already bounded by task and tree limits, so the overshoot has a ceiling and can be printed.
- **Rejected.** A running total raised by hand (people set it high and it stops meaning anything); a sliding 24-hour window (work stutters); killing running work; a limit in money.
- **Status.** In force. `interrupt_agent` counts as new work because the new task brings a new task budget.

## D108. A sender is told when its unread mail was for a seat that has been closed

- **Decision.** When a seat with unread mail is closed, each open sender gets one `mail_lost` message, written in the transaction that closes the seat: when each mail was sent, to whom, and that tropero has no sign the seat read it. A closed sender is not told, nor the seat that closed the reader (a Manager's `end_work`).
- **Why.** A seat waiting for an answer that will never come stands still in the wrong place.
- **Rejected.** Forwarding the mail to the new supervisor (it was written for one particular seat; the sender decides whether to write again); one line per mail in the next updates batch (the first version).
- **Status.** In force. Closes B22.

## D109. Pi sessions get tropero's tools as their own tools, through an entry in the room's `mcp.json`

- **Decision.** The Pi room has an `mcp.json` entry for tropero with direct exposure. The session token arrives in an environment variable that the entry references. tropero rewrites the entry at each room preparation and keeps other servers the person added.
- **Why.** Measured: Pi's default exposure does not declare MCP tools to the model, which must write a script to find and call them. tropero's tool descriptions, the only place that says how to use each tool, never reached the model, and some sessions answered "no such tool".
- **Rejected.** Telling the model in the prompt to search for tools first; waiting for Paseo to pass the exposure setting through.
- **Status.** In force. Accepted cost: the token is readable by the agent's child commands; it opens only that session's own tools, and was already stored in plain form by Paseo.

## D110. A new repository is trusted from the start only when no untrusted project encloses it

- **Decision.** If the target lies inside the checkout of a repository the person has not trusted, the approval item says the new repository will not be trusted and why, and nothing is added to the trust list. The check runs at request time and again when the work is done. `tropero prepare` follows the same rule.
- **Why.** "Trusted because empty" overlooks that a session also reads instruction files of parent directories. An empty repository inside a freshly fetched one would bring unseen instructions into a "trusted" session.
- **Rejected.** Refusing every target inside another repository (blocks a legitimate sub-repository of a trusted monorepo); only mentioning it in the item.
- **Status.** In force. Corrects "trusted at once" in D101. Stated limit: a parent folder that is not a Git repository but holds instruction files does not make a new repository untrusted; the unit of trust is the project.

## D111. Mail between machines travels through a mailbox: an agent-less Paseo workspace on each side

- **Decision.** Every tropero with `peers.remote` on opens a workspace at `<home>/mailbox` on its own Paseo and keeps all cross-machine records in that workspace's metadata. The side that has a route does all the carrying: it writes into the receiver's mailbox, and it fetches what the other side published in its own. Each sweep reads the own mailbox and the mailbox of every registered host. A mark on the mailbox says which Paseo and ledger it belongs to and carries a heartbeat; the reader notes its own clock when the heartbeat changes, so the two machines' clocks are never compared.
- **Why.** Paseo already provides the listening port, the authentication and the way to find the other side, and it works for a laptop behind NAT. Writing straight into a remote seat's session would bypass that machine's ledger, so its halts, mail limits and receipts would not see the mail.
- **Rejected.** Writing into the remote session; a network channel of tropero's own; Paseo plugin RPC; metadata on each seat's workspace (the address would die with the workspace).
- **Status.** In force. Anyone with a route to a Paseo can write to the mailbox there: see D113.

## D112. Cross-machine delivery is at least once, de-duplicated for ever at the receiver, with the receipt beside the record

- **Decision.** Each mail is a metadata key whose id combines the sending ledger's id and a sequence number. It names the previous unfinished mail of the same pair of seats, so order within a pair is kept. The receiver writes a receipt (`accepted`, or `refused` with a reason code) only after the mail is durably in its ledger; from there local delivery applies every local rule. The receiver's de-duplication record is never deleted: the same id with a different hash is refused as `conflict`. The sender puts a missing record back, and deletes both keys only after noting the receipt in its own ledger. Mail has no deadline: after a set time without a receipt the sending seat is told once, and the mail still arrives late with its send time. A new tropero (another ledger) on the same Paseo takes over the mailbox; a record sent to the old ledger is answered `refused` (that tropero is no longer there) and removed once the sender has taken the answer, or after 30 days.
- **Why.** Measured: a write through a route can be applied while its reply is lost, so the sender never knows for sure. Only repeatable steps plus de-duplication are correct then. A deadline would mean comparing two machines' clocks and dropping words silently.
- **Rejected.** Two-phase commit (both sides must be alive, and metadata has no compare-and-swap); expiring mail; sending one mail at a time and waiting for each receipt.
- **Status.** In force.

## D113. A seat on another machine is keyed by (Paseo, ledger, seat) and shown as `handle@<label>`; no new tool; no signature

- **Decision.** `list_peers` also lists same-role seats on other machines, and `message_peer` accepts their names. The label is the one the person gave when registering the host, else that machine's `peers.name`, else the first characters of its Paseo id. It is never the computer's own name, which often carries the person's name and would follow mail into agent prompts. It is reduced to safe characters, with a suffix when two hosts share it. The mail limits of D59 are reused. One key, `peers.remote`, off by default. Mail from another machine arrives labelled as the words of a peer elsewhere: neither the person's words nor an order.
- **Why.** A second tool would add schema to every turn for a difference of one `@`. A signature would not help: any agent with a shell on either machine runs as the same OS user and could read a shared key, and nobody else has a route.
- **Rejected.** Bare handles (both machines have a `lead-1`); `handle@serverId` (a long meaningless string for the model to copy); signed mail.
- **Status.** In force. The real fence is the guidance on peer mail (D61): information to weigh, not an order.

## D114. tropero receives triggers itself on a loopback HTTP door, checks the signature on the raw body, and de-duplicates by delivery id

- **Decision.** `POST /hooks/<source name>` on the daemon's existing HTTP server. The signature is an HMAC over the exact bytes received, compared in constant time. A bad request (too large, missing or wrong signature, unknown source, broken JSON) gets a 4xx and only raises a counter. A valid request that does not match the source's rules gets a 2xx "ignored", so the sender does not retry. The reply is sent once the event is durably in the ledger; acting on it happens afterwards, from the ledger. The secret is generated by `tropero trigger add`, stored in a file only its owner can read, printed once, and never put in the ledger, a log, a prompt or a session's environment. Delivery ids and the trimmed event are kept 30 days: the memory against replays.
- **Why.** The secret is only an HMAC string, not a right on GitHub. An agent opened by Paseo's hub would have no seat, no words of the person, no limit and no ledger row, and a model at the gate would end determinism.
- **Rejected.** Paseo Hub webhooks; tropero polling GitHub (it would hold the person's token).
- **Status.** In force. D118 adds de-duplication by the hash of the signed body. Forwarding from the Internet to loopback is the person's job, and a delivery missed while tropero is down is lost.

## D115. A trigger passes deterministic checks; all it can do is hand the person's standing instruction and the event to the project's Manager

- **Decision.** A source is declared with `tropero trigger add`: the repository, the project directory, the events, the person's standing instruction (`--say`), and optionally who may cause it, `--auto`, and daily limits. Without `--auto` an event becomes an inbox item that the person approves. Then, if the project has an open Manager, the event reaches it as a message; otherwise tropero opens a Manager in the (trusted) project. The standing instruction is the person's words for that tree; the event is a labelled data block with every string quoted. Limits are counted before anything opens. Only GitHub is a source, and only events whose text has one author (`issues`, `issue_comment`, `pull_request`, `pull_request_review`); `push`, `workflow_run` and `release` are not accepted.
- **Why.** The text of an issue is a stranger's. The only thing that carries the person's authority is the instruction they typed when declaring the source. A Manager has no shell, so there is a shell-less layer between outside text and code, and it writes assignments in its own words. One Manager per project keeps the seat limit and never gives a project two Managers.
- **Rejected.** Opening a Lead directly (outside text reaches a session with a shell); one Manager per event (fifty issues, fifty seats).
- **Status.** In force. Tightened by D118 and D119.
- **Example.** `tropero trigger add bugs --repo acme/shop --project ~/src/shop --on issues --say "Reproduce the bug and propose a fix on a branch."`

## D116. An event sent to a Manager that is closed before any sign of reading returns to the person's queue

- **Decision.** In the transaction that closes the seat, each event whose message has no receipt changes from "forwarded" to "held" with the reason `closed`. `tropero close` names the events and the person gets an inbox item. Nothing is opened in place of the seat just closed. A sign of reading is a turn in which the session answered or called a tool, read from the host's transcript at close; a host that does not answer counts as no sign.
- **Why.** Otherwise the ledger says "forwarded" while nobody read it and nobody is told. Opening a new Manager right after the person closed one would undo what they just did.
- **Rejected.** Leaving it; forwarding to a new Manager automatically; marking "forwarded" only after a receipt (an extra in-between state for every event).
- **Status.** In force. Extended by D118.

## D117. What lies in a mailbox is data, whoever put it there

- **Decision.** A record's hash covers every field, and both sides check it. A seat name from another machine must have the form of a name, and labels and times are bounded. The receiver's waiting limit is counted per known sender; all senders outside the directory share one allowance. Each round reads a bounded number of pushed directory cards. A mail takes whichever direction works right now. Two tropero with the same ledger identity (a copied `ledger.db`) carry nothing between them and log it once.
- **Why.** With a hash over the body alone, a sender name or the ordering field could be changed unnoticed. With a limit per name, whoever can write to the mailbox invents unlimited names; a shared allowance makes names useless for that.
- **Rejected.** Signing with a shared key (D113); generating a new identity on a clash (every mail in flight would belong to a ledger that no longer exists).
- **Status.** In force. A hash does not stop someone who writes both record and hash; it stops half-written records and single-field edits.

## D118. An automatic trigger only does what the person still wants done automatically, and the checks trust only what the signature covers

- **Decision.** For unapproved events the per-day limit is checked twice: on arrival, and again on the day the event is acted on. An unapproved event that waited longer than the approval lifetime is held as `late`. The event-type and delivery-id headers are not signed, so the body must have the shape of the claimed type, and de-duplication also uses the hash of the signed body. With `--from`, the acting user must be listed too, not only the author of the text. A delivery is recorded with a stamp of the trigger's repository, project and instruction; if the trigger changed since, the delivery is held as `changed`. Every instruction label says that words the person says directly to the seat stand above it. Events are handled one at a time. On the approval path every failure ends as a held delivery with a reason; an automatic delivery waits for the host and is tried again. Held events stay visible in the inbox for `limits.approvalExpireHours`.
- **Why.** Counting only on arrival meant that after a three-day host outage three days of events all ran at reconnection. Trusting the header let a signed comment body pass as an issue, so the wrong author was checked. Handling in parallel held the second of two close events for "no seat free" although its Manager had just opened.
- **Rejected.** Dropping all received events when the host is down; a new configuration key for "how long is unattended work still valid" (the approval lifetime already answers it).
- **Status.** In force.

## D119. `tropero halt --all` also stops what is not open yet

- **Decision.** The command writes a mark to the ledger. While it stands, events of `--auto` sources are held with the reason `halted`. `tropero resume --all` clears it. Events the person approves by hand still go through.
- **Why.** The person just stopped everything because something was wrong; a minute later a new issue must not open a new Manager with full rights.
- **Rejected.** Leaving triggers running; removing `--auto` from every source (it edits the person's configuration unasked, and resume could not restore it).
- **Status.** In force. Halting one seat or `--staff` sets no mark.

## D120. The plugin is a directory inside the `host-paseo` package and ships with tropero

- **Decision.** The plugin has two screens (the tree, the queue) and one hook. Its server half reads the daemon's port and admin token from tropero's data directory on every request and only relays to `/control/*`. The token never reaches the client half. `tropero plugin path` prints the directory, and the person installs it with one Paseo command. "Thin" is checked by a test that reads every plugin file and refuses any import or call outside a short allowlist; the shapes the plugin reads are its own schemas, and a test feeds real `/control/*` output through them.
- **Why.** Everything that touches Paseo stays in one package, and plugin and tropero are always the same version.
- **Rejected.** A separate npm package (versions kept in step by hand); placing it in the `cli` package (a second package bound to Paseo's version); tools of the plugin's own (a second tool path, against D5); push notifications (the plugin would have to remember what it announced, which is data of its own); a button that opens a Lead (`tropero lead` does it).
- **Status.** In force, except two parts changed by D128: the plugin has more than two screens, and a button that opens a Lead is no longer rejected. tropero does not install the plugin itself: which daemon and which settings is between the person and their Paseo.

## D121. The plugin hook that attaches tropero's tools "fails open": the plugin looks at labels, then asks tropero, and tropero decides

- **Decision.** Before a session opens, the plugin does nothing if the session is opened to read history, is a hidden helper, already has an MCP server named `tropero`, or carries a label that marks it as tropero's, a sub-agent or a scheduled run. Otherwise it asks tropero with a short timeout; an error, a timeout or no tropero all mean "open as if there were no plugin". tropero returns an address, a token and a prompt, or a reason not to attach: a provider outside `attach.providers`, or a session of a closed seat. The token is an HMAC of host, session id and attachment generation, so every open of the same session gets the same token and Paseo does not treat the session as changed.
- **Why.** Labels are known before the session row exists; asking tropero "is this session yours" by id would be wrong at creation, exactly when it matters. Policy stays in tropero because a plugin with its own rules would not be thin (D8).
- **Rejected.** Policy in plugin settings; identifying tropero's sessions by id.
- **Status.** In force. The key behind the token moved out of the ledger by D126. A session opened by Paseo Hub has no distinguishing mark and is attached like one opened by hand.

## D122. A session opened by hand becomes a Lead at its first tropero tool call, not when the tools are attached

- **Decision.** At attachment tropero records only a placeholder row and binds the token to it. The token's tool list is that of a `flexible` Lead. The first tool call adopts the session: tropero checks the host still has it, writes a Lead row under the placeholder id with a name `lead-N`, then performs the call; the reply opens with a sentence telling the session its name. From then on it is a Lead like any other. Adoption is refused when the day's token limit is reached or after `tropero halt --all`. The workspace stays the person's and tropero does not rename it. Tokens the session used before adoption are not charged to the new Lead.
- **Why.** If every chat the person opens in the app became a seat, a dozen chats would use up the seat limit and appear in other seats' staff and peer lists without ever coordinating anything.
- **Rejected.** Recording a seat at attachment; a tool whose only job is "become a Lead".
- **Status.** In force. Accepted cost: every hand-opened Claude session carries the Lead guidance in its system prompt even if it never uses the tools.

## D123. A queue item says what can be done with it as a field, and the plugin's page does two things: decide and answer

- **Decision.** An inbox item may carry `act`: `decide` (with the text the person must retype, if any) or `answer`. The plugin's queue page lists every item as `tropero inbox` does. Items with `act` get buttons that call the same `/control/decide` and `/control/answer` as the CLI; the others show their CLI command. The plugin keeps no state and re-reads the list after each action. An answer from the plugin names the item being read and is refused when that item is closed.
- **Why.** Deciding and answering are the two actions without which an agent stands waiting. Every further screen would have to be maintained against each Paseo version for work that is easier at the machine.
- **Rejected.** The plugin parsing item numbers out of display text (breaks silently when wording changes); a page that does everything the CLI does.
- **Status.** In force for the queue page. D128 changed the rest: the plugin does more than decide and answer, and a screen for what the CLI does is no longer rejected.

## D124. Long runs before a release: many simulated days with measurable ceilings, and one bounded real run

- **Decision.** A test on the fake host runs 44 days on a fake clock with every kind of activity each day and a restart every four days. It checks what the design promises: in-memory tables are empty at the end of each day; ledger tables of running work do not grow between the first and last two weeks; and the space used by ledger rows grows by no more than 60 kB a day (40 measured). The yardstick is `ledger.usedKb` in `tropero status --json` (pages in use times page size). A separate real-Paseo run keeps the daemon working for hours and checks that memory at the end is at most 25% above memory after the first 15 minutes, that there are no background errors, and that every task ends.
- **Why.** A simulation is fast and deterministic but cannot see a leak in the real Paseo connection; a real run of many days is unaffordable. The first draft demanded "row count does not grow", which contradicts D64 (rows stay for ever), so the ceilings were restated as what the design really promises. 44 days is the longest fixed window, the 30 days delivery ids and records between machines are kept, plus two weeks to compare.
- **Rejected.** Simulation only; a multi-day real run; file size as the yardstick (it jumps with free pages and the write-ahead log).
- **Status.** In force. How to run both is in [docs/testing.md](docs/testing.md).

## D125. The installable build is one JavaScript package with the repository's own tree; the CLI refuses a daemon of another version; nothing is published

- **Decision.** `npm run pack` turns every source file into a JavaScript file in the same place, using the TypeScript API already in the dev dependencies, and rewrites imports through the syntax tree. Agent definitions, playbooks and the plugin directory are copied as they are. The package is marked `private` unless built with `--public`. The version is written in the root `package.json` only. The daemon records its version, and every CLI command refuses to talk to a daemon of a different version, saying how to restart it.
- **Why.** Node does not strip types from files under `node_modules`, so what is installed must be JavaScript. Keeping the tree means that what runs in development and what is installed differ only by the removed types. A mere warning on a version mismatch lets a new command send a field an old daemon silently ignores, and the work then differs from what the person asked.
- **Rejected.** Publishing twelve packages (internal borders become public API); bundling into one file (a build dependency, and every self-locating path needs special care).
- **Status.** In force. Publishing is the owner's step.

## D126. tropero's data directory is readable by its owner only, and no key that produces tokens lives in the ledger

- **Decision.** The key behind hand-opened sessions' tokens (D121) is a file readable by its owner only, created at first run and never written to the ledger, a log or a prompt. `tropero serve` sets the data directory to owner-only at every start and refuses to run if it cannot. The file with the admin token is written to a private temporary file and renamed into place.
- **Why.** Before, the key sat in the ledger, and the ledger was readable by every account on the machine: anyone could compute a hand-opened Lead's token and call tools as that Lead. A key in the ledger also travels with every backup or debugging copy.
- **Rejected.** Keeping the key in the ledger and only tightening file modes; the operating system's keychain (different on every system, and an unattended daemon cannot unlock it).
- **Status.** In force. Unchanged: an agent with a shell under the same account can still read the file, as it can every trigger secret (B37 in [SPEC.md](SPEC.md)).

## D127. What the person types or sets must never silently become something else

- **Decision.** Four fixes of one mistake. (1) The CLI refuses a flag the command does not have, and `--help` works on every command. (2) `limits.questionEscalateAfterSeconds = 0` skips the superiors, not the person: the question reaches the person's queue once the reminders are used up. (3) A failed first start stops instead of retrying; a daemon that ran and then died is still restarted. (4) An `interrupt` or `steer` that times out is not recorded as failed at once: it gets the same grace period to appear in the transcript as any sent message, because the host may have taken it.
- **Why.** A command that opens a paid session must not run because of a typo. A configuration error does not go away by retrying. A ledger that says "failed" while the agent is acting on the message is wrong.
- **Rejected.** Ignoring unknown flags; forbidding the value 0; retrying a first start for ever; resending a timed-out interrupt (it could cancel the new turn).
- **Status.** In force.
- **Example.** Before this, `tropero lead --help` opened a real Lead, and `--provdier x/y` put `x/y` into the prompt.

## D128. The plugin is the main way to use tropero: a screen or a button for every command that needs no terminal, and it stays thin

- **Decision.** The plugin has a screen or a button for everything the command line does, except what needs a terminal or shows a secret: `serve`, `plugin path`, `room login`, `prepare`, adding a trigger, and `call` with free JSON. For those a screen shows the command. The command line stays complete. "Thin" (D8) means six things, each held by a test: (1) the import allowlist of D120; (2) the server half is a table, and each call from the app is exactly one request to `/control/*`; (3) the plugin keeps no data and reads again after every action; (4) the plugin holds no rule: it checks no value, computes no default, and shows a button only when tropero lists it in `acts` on a tree or a session, as `act` does for a queue item (D123); (5) the outcome of an action is tropero's sentence, `said`, the one the command line prints; (6) plugin and tropero are one version. A command that works on a file with the daemon off (`config set`, `trust`, `trigger remove`) keeps doing so, and gets a route that calls the same function. Settings are still read at start (D30): the settings screen writes the file and shows which values wait for a restart, and `POST /control/restart` has the supervisor start the daemon again. `port` and `paseoUrl` are read-only on the screen: a wrong value there cuts the screen off from the daemon it would need to put it right.
- **Why.** The person works in the app. A Lead they talk to there should not send them to a terminal to renew it, stop an agent or raise a limit. The cost D123 named, more screens to keep working on each Paseo version, is accepted: every component the screens use exists at the floor, Paseo 0.18.2.
- **Rejected.** Applying settings without a restart (limits are read all over the orchestrator at start, and that file takes no new rule before it is split); a secret passing through the app, so adding a trigger and logging a room in stay in the terminal; a setting that limits the plugin to deciding and answering (whoever may use the Paseo app on this daemon already approves deletions there); checking values in the plugin (a second copy of the rules, which goes stale).
- **Status.** In force. It changes two parts of D120 (two screens; no button that opens a Lead) and two of D123 (the page does two things; no page that does what the CLI does). Still rejected: tools of the plugin's own, push notifications, a second queue. Accepted: every Paseo client that may call the plugin can now do what the command line does, except read a secret.
- **Example.** A halted Lead arrives with `acts: ["resume", "close"]`, so its card shows those two buttons. Pressing Resume sends `POST /control/resume`, and the screen shows tropero's sentence: "Resumed lead-1. It reads first that it was halted, then what was kept for it."
