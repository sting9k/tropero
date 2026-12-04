# Working with a Lead

A Lead is the session you talk to. It gives tasks to agents, and tropero carries the results back. This page covers one Lead and its agents: starting it, watching it, stepping in, and the limits around it.

For sessions above a Lead, see [supervision.md](supervision.md). For every command and setting, see [cli.md](cli.md) and [configuration.md](configuration.md).

## Starting

Start the daemon next to a running Paseo daemon. It stays in the foreground and restarts itself if it crashes:

```bash
tropero serve
```

Open a Lead in the project you want to work on:

```bash
tropero lead --provider claude/claude-sonnet-5-5 --cwd /path/to/project
```

Then talk to the Lead in the Paseo app. Results, questions and notes from its agents come back to it as messages that start with `[tropero]`.

`--provider` can be left out once `lead.provider` is set. Text after the options is sent as your first message, and `--title` sets the session's title on the agent host (the default is its name, `lead-1`). `tropero manager` and `tropero chief` take the same options.

Things to know:

- **Mode.** A Lead runs in one of two modes, fixed when it is opened (D31).
  - `flexible` (the default): the Lead delegates, and may also do small things itself.
  - `orchestrate`: the Lead reads, searches and delegates. It has no tool to change a file or run a command. Open one with `--mode orchestrate`.

  The mode is the list of tools the session is created with, not an instruction it could ignore. Claude Code can limit its built-in tools; Pi through Paseo cannot, so tropero refuses to open an `orchestrate` Lead on Pi.
- **Workspace.** Each Lead, Manager and Chief has one workspace in the Paseo app, named after it and its project, for example `lead-1 · shop`. When the session is closed the workspace is renamed `lead-1 (closed)` and left there; archive it in the app when you no longer want it.
- **Agents run unattended.** An agent never asks for permission. It gets only the tool groups its definition allows, and on Claude Code it loads no MCP server other than tropero's.
- **Agent types.** `tropero definitions` lists the kinds of agent a Lead can start. A project can add its own in `.tropero/agents/`; they are used only after `tropero trust` in that project.

## Watching a tree, and stepping in

A Lead and every agent under it form a tree. Three commands show a tree without asking any agent:

- `tropero status` draws each tree: every open session with its state, its task, how long it has been at it, what it has used, the paths it may change, its model, and whether it has an open question or alert.
- `tropero stats [lead-1]` adds the sessions that have finished: turns, tokens (input plus output; tokens read from cache are counted apart), and the estimated size of tropero's tool descriptions that the session carries on every turn. Below each tree it counts how often an agent had to be reminded to report, how many reports were refused, and how many tasks were stopped at a limit.
- `tropero intent lead-1` prints your own words as every agent in that tree receives them. tropero copies what you said to the Lead into each assignment unchanged, so an agent three levels down reads your request, not a retelling of it.

You can act in a session's place without going through it:

```bash
tropero call lead-1 delegate_agent '{"agent_type":"scout","title":"Map the callers","task":"List every caller of parseConfig.","acceptance":["Every caller is listed with file and line"]}'
tropero call lead-1 steer_agent '{"agent":"implementer-1","message":"Leave the tests alone."}'
tropero stop implementer-1 wrong branch
```

`call` runs one of the tools that session has for its agents (`delegate_agent`, `steer_agent`, `interrupt_agent`, `reply_agent`, `resume_agent`, `list_agents`, ...) exactly as if the session had called it. `stop` stops an agent and every agent it started; with a Lead's name it stops all of that Lead's agents. Either way the session whose agents you touched is told what you did, so it does not repeat or undo it, and the text you typed for an agent becomes part of your words on record, which later assignments in that tree carry too.

## How a task ends

An agent finishes a task by calling `report_result` (D18). Its report is the result; its plain-text messages are not delivered to its owner.

- The report gives a status: `completed`, `partial` or `not_done`. All three are valid endings (D23).
- It answers every acceptance criterion: `met` with evidence, `not_met`, or `not_checked`. A report that skips one is refused, and the error lists what is missing.
- A turn that just ends is never taken as "done". The agent is reminded to report, `limits.maxReportNudges` times at most. After that the task is recorded as failed, with the agent's last message attached and marked as unverified.

Every assignment carries a ticket, such as `tk-3f9a2c`, that the agent passes to `report_result`. Replacing an agent's task or bringing it back for a follow-up issues a new ticket, so a late report for the old task is refused instead of being taken as the result of the new one.

## Questions

An agent that asks its owner a question is paused until it gets an answer. You can answer any open question yourself at any time:

```bash
tropero answer scout-1 "Compare against main."
```

The agent continues its task, and its owner is told that you answered. What happens to a question nobody answers, and everything else that waits for you, is in [inbox.md](inbox.md).

## The token limit of a tree

A Lead and every agent working for it, at any depth, form one tree. The tree has a token limit (D35) (`limits.treeMaxTokens`, 20 million input plus output tokens by default; `0` turns it off), counted over everything its sessions ever used.

| At | What happens |
| --- | --- |
| 80% | The Lead is told once, and you get an entry in `tropero inbox`. Nothing is stopped. |
| The limit | Every agent in the tree is stopped, with the cause `tree_budget_exceeded` on its result. The Lead keeps running, since it is the session you talk to, but cannot start or continue agents. |

Raise the limit of one tree with `budget`, naming any session in it:

```bash
tropero budget lead-1 --add 5M
```

The Lead is told, and can start agents again. The agents that were stopped stay stopped, with their work kept: the Lead continues one with `resume_agent` and the reference of its result.

## The daily token limit of everything

The limit of a tree does not limit how many trees there are (D107). All sessions tropero knows, in every project, also share one limit per day (`limits.environmentTokensPerDay`, 100 million input plus output tokens by default; `0` turns it off). The day is the calendar day of this machine's clock.

| At | What happens |
| --- | --- |
| 80% | You get an entry in `tropero inbox`. Nothing is refused. |
| The limit | No new work is taken until midnight: no agent is started, continued or given a different task, no work is given to a Lead, and no Lead, Manager or Chief is opened. Nothing is stopped. Work already running goes on and its results are delivered, so the day can end above the limit; the entry says by how much at most, from the limits of the tasks and trees still at work. |

Each refusal says when work is taken again. To allow more for today only:

```bash
tropero budget --environment            # what was used today, against the limit
tropero budget --environment --add 20M
```

When work is taken again, at midnight or because you allowed more, each Lead, Manager or Chief that was refused is told once. What was refused is not kept: the session gives it again if it is still needed.

## Giving a seat a fresh session

A Lead that has worked for a long time carries a large context: it loses track of what it was told early on, and each turn costs more. When a Lead's context passes `limits.retireContextTokens`, an entry appears in `tropero inbox`. tropero never replaces a Lead's session on its own; you do (D32, D50):

```bash
tropero renew lead-1
```

The same command renews a Manager or the Chief (`tropero renew manager-1`). `lead-1` stays the same Lead, with the same agents, results and counters. Only the session on the agent host is new.

- **It starts from tropero's records**, not from the earlier session's memory: your messages word for word, the agents still working, the references of the latest results, and its recent messages with other sessions.
- **The earlier session is asked once for a handoff note**: its plan, what you decided in conversation, what it found out. The request cuts the turn it is in. The note is passed on marked as that session's own account.
- **Agents keep working**, and their results arrive in the new session. On the agent host they are cut loose from the earlier session before it is stopped, so in the Paseo app they no longer appear under the Lead (D54).

`--mode orchestrate` or `--mode flexible` changes the Lead's mode at the same time. `--no-note` skips the note, for a session that is stuck; tropero also goes on without one when the earlier session does not answer within `limits.renewNoteWaitSeconds`.

### When a Lead's session breaks

The same command is the way out (D51). If the agent host cuts short a turn in which the Lead was reading a message from tropero (an API error, a host restart), tropero delivers that message again, once, and says so in its first line. A turn you stopped yourself is left alone. If the second reading is cut short too, or the Lead's session is gone from the host, tropero does not send that message a third time, and puts a `renew` entry in `tropero inbox` (`renew: failing` or `renew: gone`); its agents keep working and their results are kept for the fresh session. The entry goes away when the session completes a turn or is renewed; `renew: gone` also when the host sees the session again. An entry for a large context goes when the context falls below the limit or the session is renewed.

## Passing results on

Every result has a reference, such as `result:scout-1#4`, shown on the result message. The report behind it stays readable after its agent is gone.

- `files` on `delegate_agent`, `interrupt_agent` and `resume_agent` takes file paths and result references. An attached report is copied into the new agent's assignment (long ones are shortened, and the agent reads the rest with `read_evidence`). If any entry cannot be used, nothing is started and every problem is listed.
- `resume_agent` brings a finished agent back in its old session for a follow-up task, so it keeps what it learned. Only the owner that delegated it can do that, and only if it ended cleanly: by its own report, stopped by that owner or by you, or stopped because its tree reached the token limit.
- When an agent finishes with a large context (80,000 tokens or more, as reported by the host), the result message says so: for follow-up work, a fresh agent given the reference is usually cheaper than `resume_agent`.
- An agent can pass results it holds up to its owner with `attach_handoff`.

## Choosing a model for one agent

Every agent runs on the model of its type or, when the type names none, on the model of the session that delegated it. To let a Lead pick another model for a single delegation, list the models it may pick:

```bash
tropero config set delegate.models claude/claude-opus-5-5,pi/zai/glm-5.3-flash
```

`delegate_agent` then takes `model`, limited to that list, and `thinking`, a reasoning level of the chosen model. Each result names the model it came from. A model the agent host cannot run, or a reasoning level the model does not have, is refused before anything starts, with the levels that exist; the daemon also warns at start about a listed model the host does not know. With the list empty, which is the default, neither parameter exists and nothing about models is added to any agent's context. Two more playbooks, for comparing models and for running several attempts, are installed only when the list is not empty.

The same check covers `thinking` in an agent definition file: a level its model does not have is left out and the Lead is told, or the delegation is refused when `strict` is on.

## A worktree for one agent

In a Git repository, `delegate_agent` takes `isolation: "worktree"`. The agent then works in a worktree of its own, on a branch `tropero/<agent>` that starts from the commit its owner is at; the owner's uncommitted changes are not in it. It cannot disturb its owner's files or another agent's, so two such agents may be given the same paths.

- Its result says what tropero read on the branch, apart from the agent's own account: the commits, the files they change, and those outside the paths it was given (`out_of_lane`). An agent cannot report `completed` or `partial` while its worktree holds work that is not committed; `not_done` is recorded with a warning.
- Nothing reaches the owner's directory until the owner merges the branch. Once it is merged, tropero removes the worktree and the branch, within ten minutes. If the owner is closed first, the worktree is removed and its commits are kept under `refs/tropero/kept/<agent>`.

## Several candidates for one task

For a hard change with more than one sound approach, a Lead can also start two or three agents on the same task and compare what they commit. That costs a full agent per candidate, so it is off until you allow it:

```bash
tropero config set delegate.candidates 3
```

`delegate_agent` of a Lead then takes `candidates` (2 or 3). An agent below a Lead is never offered it (D79, D91, D93).

1. Each candidate gets the same brief and a worktree from the same commit. None sees another's work.
2. Their results are held until all of them have ended.
3. tropero runs the project's gates on what each one committed, once for each distinct content.
4. The owner gets one comparison: for every candidate that passed, its branch, the size of its change, the files, the outcome of each gate, and what the agent claims for each criterion. The agents' reports are left out, so the work decides and not its description. Labels are shuffled.

- A candidate that fails a required gate, commits nothing, or commits exactly what another one did is named below the table with the reason (for a failed gate, also the file that holds the command's output), and its worktree is removed; its commits are kept under `refs/tropero/kept/`.
- The owner chooses by merging a branch. tropero sees the merge in Git and removes the worktrees of the others, keeping their commits the same way. A squash or a cherry-pick is not recognised as a choice: the other worktrees then stay until their owner is closed.
- It needs at least one required gate in a trusted project, and is refused without one: with no gate there is nothing but the agents' own accounts to compare. The gates are read where the work will land, never on a candidate's branch: for a Lead working on a Manager's assignment, at the tip of the target branch; for any other Lead, at the commit the candidates grew from, where a gate only filters for that Lead and opens no way to integration.
- Each candidate counts as one agent against every limit; without room for all of them the call is refused. A candidate that cannot be opened is named in the answer, and the group runs with the rest.
- With `delegate.candidates` at 1, the default, the parameter does not exist and nothing about candidates is added to any agent's context.
