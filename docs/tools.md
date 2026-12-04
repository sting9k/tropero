# Tools

The tools tropero gives to sessions, grouped by who uses them. A session calls them over MCP; the full text and the fields of each tool are what the session sees in its tool list.

Which role has which tool, and under what condition, is one table: [tool-table.md](../packages/orchestrator/tool-table.md). That table is printed from the code. A tool a session does not have is not in its list, and a call by name is refused (D106).

## Rules that hold for all tools

- **Nothing blocks.** A tool that starts work returns at once. The outcome arrives later as a message that starts a new turn. A session never polls.
- **Refs, not copies.** A result is named by a ref such as `result:scout-1#4`. The user's messages are named `intent:3`. To pass a result on, give its ref; tropero attaches the text (D21).
- **A refusal says what to do next.** Every error carries a category, a sentence, and a next step the caller can take.
- **The user can call most of them.** `tropero call <session> <tool> [json]` runs a tool on behalf of a Lead, a Manager or the Chief, with the same checks. The table says which tools allow it.

## Example

A Lead starts a read-only agent and gets its result two turns later:

```json
{
  "agent_type": "scout",
  "title": "Find callers of parseConfig",
  "task": "We are changing the return type of parseConfig. List every place that calls it.",
  "acceptance": ["The report lists every caller of parseConfig with file and line"],
  "constraints": ["Do not change any file"]
}
```

The call returns `scout-1` at once. Later the Lead receives a message with the status, the agent's answer to `A1` with its evidence, and the ref `result:scout-1#1`.

## For an agent

| Tool | What it does |
| --- | --- |
| `report_result` | Delivers the final report and ends the task: a status (`completed`, `partial`, `not_done`), one answer with evidence for every acceptance criterion, the gaps, the report. It is the only way to end the task. |
| `await_owner` | Asks the owner one question. The agent ends its turn; the answer arrives as a new message. |
| `notify_owner` | Sends the owner a one-way note while the agent keeps working. |
| `attach_handoff` | Chooses which results travel with the report, by ref. Each call replaces the previous choice. |
| `read_evidence` | Reads the full text behind a ref, in pages of lines. Every role has it. |

## For an owner of agents

A Lead always has these, in either mode. An agent has them when its definition lets it start agents and it is not at the deepest level, and also while it still owns agents, so that it can answer, read and stop them.

| Tool | What it does |
| --- | --- |
| `delegate_agent` | Starts an agent on a task with acceptance criteria, constraints and, for an agent that writes, a lane. Optional: a worktree of its own, several candidates, a model. |
| `list_agents` | Lists the owner's agents: working, waiting for an answer, about to deliver. |
| `reply_agent` | Answers the question an agent asked. It can also replace the agent's lane. |
| `steer_agent` | Sends guidance to a working agent without restarting it. |
| `interrupt_agent` | Makes an agent drop its task and start a different one in the same session. |
| `resume_agent` | Gives a follow-up task to an agent that already delivered a result. |
| `stop_agent` | Stops an agent and every agent under it. Returns a ref that `resume_agent` can continue. |
| `inspect_agent` | Shows what an agent is doing now. Does not disturb it. |
| `read_agent_transcript` | Reads an agent's latest steps, also after it finished. |

## For a supervisor

A Manager and the Chief have these for the sessions directly under them.

| Tool | What it does |
| --- | --- |
| `list_staff` | Lists the supervised sessions, one line each. |
| `inspect_staff` | Shows tropero's records of one session: the user's words, its agents and tasks, its results, tokens, what is waiting. |
| `read_staff_transcript` | Reads a supervised session's latest steps. |
| `message_staff` | Sends a message to a supervised session. It is information, not an order (D59). |
| `ask_user` | Puts a question in the user's inbox; the answer comes back in the user's words. |

A supervised session answers, or raises something, with `message_supervisor`.

## For a Manager that gives work

A Manager has these when its directory is in a Git repository. The flow is in [manager-work.md](manager-work.md).

| Tool | What it does |
| --- | --- |
| `delegate_work` | Gives one piece of the user's request to a new Lead, on a branch and in a worktree of its own. |
| `integrate_branch` | Decides that a submitted commit goes into the target branch. tropero moves the branch, or asks the user first. |
| `stop_lead` | Stops a Lead's tree. Its assignment, worktree and branch stay. |
| `end_work` | Ends a piece of work: closes the Lead and removes the worktree. Commits that were not integrated are kept under a Git ref. |

The Lead that carries the work hands it in with `submit_work`.

## For the Chief

| Tool | What it does |
| --- | --- |
| `list_environment` | Shows the projects known on this machine, the sessions in them, what waits for the user, and today's tokens. |
| `start_coordinator` | Opens a Manager or a Lead in a project the user trusted. |
| `prepare_repository` | Asks the user to let tropero create or clone a Git repository at a path. |
| `stop_hierarchy` | Asks the user to let tropero halt one session, all supervised sessions, or everything. |

The last two do nothing until the user approves (D101, D102).

## Between sessions of the same role

Present only when `peers.enabled` is on.

| Tool | What it does |
| --- | --- |
| `list_peers` | Lists the other sessions with the same role. With `peers.remote`, also those on the user's other machines, named like `lead-1@devbox`. |
| `message_peer` | Sends a message to a peer. It is information, not an order. |
