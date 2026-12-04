# tropero

Multi-tier orchestration (Agent → Lead → Manager → Chief) for coding agents, running as its own process next to the [Paseo](https://paseo.sh) daemon.

A Lead session delegates tasks to agents on Claude Code and Pi, keeps talking while they work, answers their questions, steers, redirects or stops them, and receives each result exactly once, across restarts of either tropero or Paseo. It can hand a finished agent's report to another agent, or bring the same agent back for a follow-up task. A Manager gives the Leads of a project their work, each on a branch of its own, and decides what is integrated; a Chief above the Managers is where you ask for work without choosing who does it. Sessions on two machines can write to each other, events of a GitHub repository can reach a Manager, and a plugin shows the trees and what waits for you inside the Paseo app. Who gave what to whom, your words, every result and every decision of yours are in tropero's own records, not in an agent's memory, and you can read and override them from the command line. The design and its decisions are in `ROADMAP.md`, at the root of the repository (written in Vietnamese).

Supported agents: Claude Code and Pi.

## Install

tropero is not published yet. Build the package from a clone of this repository and install that file:

```bash
npm install --omit=optional && npm run pack
```

```bash
npm install -g ./dist/tropero-*.tgz
```

`npm run pack` leaves exactly one such file in `dist`, and prints this command with its full path.

That puts the `tropero` command on your PATH, with four dependencies and none of what the repository needs for its tests. Inside a clone, `npm run tropero -- <command>` runs the same commands from source, with no build step.

`tropero version` prints what is installed. To upgrade, see [Upgrading](#upgrading).

## Usage

Start the daemon next to a running Paseo daemon. It stays in the foreground, and restarts itself if it crashes:

```bash
tropero serve
```

Open a Lead in the project you want to work on:

```bash
tropero lead --provider claude/claude-sonnet-5-5 --cwd /path/to/project
```

A Lead runs in one of two modes, fixed when it is opened:

- `flexible` (the default): the Lead delegates, and may also do small things itself.
- `orchestrate`: the Lead reads, searches and delegates. It has no tools to change files or run commands, so every change is made by an agent. Open one with `--mode orchestrate`, or make it the default with `tropero config set lead.mode orchestrate`.

The mode is the set of tools the session is created with, not an instruction it could ignore. That needs a provider whose built-in tools can be limited: Claude Code can; Pi through Paseo cannot, and tropero refuses to open an `orchestrate` Lead there.

Talk to the Lead in the Paseo app. Results, questions and notes from its agents come back to it as messages that start with `[tropero]`.

Each Lead, Manager and Chief has one workspace in the Paseo app, named after it and its project, for example `lead-1 · shop`. `tropero renew` opens the fresh session in that same workspace. When the session is closed the workspace is renamed `lead-1 (closed)` and left where it is; archive it in the app when you no longer want to see it.

Other commands, each described below: `status`, `stats` and `intent` show what a tree is doing, `call` and `stop` let you step in, `halt` and `resume` hold sessions still and let them run again, `inbox` lists what is waiting for you, `answer` answers an agent's question yourself, `budget` shows or raises the token limit of a tree, `renew` gives a Lead a fresh session, `manager` and `chief` open supervising sessions, `approve` and `deny` decide what tropero will not do without you, `close` retires a session, `audit` traces one piece of work through tropero's records, `config` shows and changes settings, `room` shows the rooms. `definitions` lists the agents a Lead can delegate to, `trust` lets a project add its own and lets its gates run, and `prepare` creates or fetches a Git repository.

Every agent tropero starts runs unattended: it never asks for permission, it gets only the tool groups its definition allows, and on Claude Code it loads no MCP servers other than tropero's own.

### Watching a tree, and stepping in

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

### Settings

Settings live in `config.json` in the data directory (`~/.tropero`, or `TROPERO_HOME`):

```bash
tropero config                               # every setting, its value, and where the value comes from
tropero config set limits.taskMaxTurns 80
tropero config unset limits.taskMaxTurns
```

A setting can also come from an environment variable or a flag of `serve`; `tropero config` names the variable for each setting that has one, and shows which source is in effect: a flag wins over a variable, and a variable over the file. The daemon reads its settings when it starts. A setting it does not know, or a value of the wrong kind, stops it from starting, with the name of the setting in the message.

### How a task ends

An agent finishes a task by calling `report_result`. Its report is the result; its plain-text messages are not delivered to its owner. A turn that just ends is never taken as "done": the agent is reminded to report, at most twice, and after that the task is recorded as failed, with the agent's last message attached and marked as unverified.

Every assignment carries a ticket, such as `tk-3f9a2c`, that the agent passes to `report_result`. Replacing an agent's task or bringing it back for a follow-up issues a new ticket, so a late report for the old task is refused instead of being taken as the result of the new one.

### Questions nobody answers

An agent that asks its owner a question is paused until it gets an answer. tropero never cancels the question on its own, and never lets it go silent:

| After | What happens |
| --- | --- |
| 5 and 15 minutes | The question is delivered to the owner again, as a reminder. |
| Every 30 minutes | It moves one level up: the owner's owner is told, and is asked to push its own agent. It cannot answer in the owner's place. |
| No level left | It is yours. `tropero inbox` lists it with the command to deal with it, `tropero status` counts it, the daemon log has a `needs you:` line, and the notify command runs, again and again until it is answered (see below). |

You can answer any open question at any time, without waiting for it to reach you:

```bash
tropero answer scout-1 "Compare against main."
```

The agent continues its task, and its owner is told that you answered.

`tropero inbox` is the one list of what waits for you: questions and alerts that reached you, questions a Manager or the Chief asked you, trees close to or at their token limit, and Leads whose session should be renewed. Each entry says what is to be decided, what tropero already did, and the command to type next. `tropero inbox --all` adds the questions and alerts that are still with the agents' owners.

A Manager or the Chief that needs you to decide something, in a turn you did not start, asks with its `ask_user` tool instead of writing it where you may not look. The question becomes an entry in that list. Answer it with `tropero answer manager-1 "<your answer>"`, or say your answer to that session in the Paseo app: either way the entry closes, together with every other question that session had open, and your words go, unchanged, with any work the session gives afterwards. Whatever you say to that session closes its questions, also when it is about something else; the session knows this, and asks again if a question is still undecided. A session may have `limits.askMaxOpen` (3) questions open at a time.

Whatever enters that list is brought to you at once, by a `needs you:` line in the daemon log and by the notify command, and again while it stays there: after 30 minutes, then after twice as long each time (1, 2, 4, 8, 16 hours), and from then on once a day. Each entry keeps its own count, a restart of the daemon does not repeat calls already made, and an entry that leaves the list is not mentioned again. `limits.humanRepeatSeconds` sets the first wait.

To be notified, give `serve` a shell command. It runs at each of those calls, with the details in `TROPERO_EVENT` (`question`, `alert`, `budget`, `renew`, `approval`, `ask` or `trigger`), `TROPERO_SUBJECT` (what kind of alert, budget or renew entry it is), `TROPERO_SESSION`, `TROPERO_TREE`, `TROPERO_OWNER`, `TROPERO_TITLE`, `TROPERO_WHAT`, `TROPERO_TEXT`, `TROPERO_NEXT` and `TROPERO_WAITING_SECONDS`:

```bash
tropero serve --notify "osascript -e 'display notification (system attribute \"TROPERO_TEXT\") with title (system attribute \"TROPERO_WHAT\")'"
```

### The token limit of a tree

A Lead and every agent working for it, at any depth, form one tree. The tree has a token limit (`limits.treeMaxTokens`, 20 million input plus output tokens by default; `0` turns it off), counted over everything its sessions ever used.

| At | What happens |
| --- | --- |
| 80% | The Lead is told once. You get an entry in `tropero inbox`, a `needs you:` line and the notify command, repeated like everything in that list. Nothing is stopped. |
| The limit | Every agent in the tree is stopped, with the cause `tree_budget_exceeded` on its result. The Lead keeps running, since it is the session you talk to, but cannot start or continue agents. |

Raise the limit of one tree with `budget`, naming any session in it:

```bash
tropero budget lead-1 --add 5M
```

The Lead is told, and can start agents again. The agents that were stopped stay stopped, with their work kept: the Lead continues one with `resume_agent` and the reference of its result.

### The daily token limit of everything

The limit of a tree does not limit how many trees there are. All sessions tropero knows, in every project, also share one limit per day (`limits.environmentTokensPerDay`, 100 million input plus output tokens by default; `0` turns it off). The day is the calendar day of this machine's clock.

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

### Giving a Lead a fresh session

A Lead that has worked for a long time carries a large context: it loses track of what it was told early on, and each turn costs more. When a Lead's context passes `limits.retireContextTokens`, an entry appears in `tropero inbox`. tropero never replaces a Lead's session on its own; you do:

```bash
tropero renew lead-1
```

`lead-1` stays the same Lead, with the same agents, results and counters; only the session on the agent host is new. The new session starts from tropero's own records, not from the earlier session's memory: your messages word for word, the agents still working, the references of the latest results, and its recent messages with other sessions. The earlier session is asked once for a handoff note (its plan, what you decided in conversation, what it found out), which is passed on marked as that session's own account. Agents that are working keep working, and their results arrive in the new session. On the agent host they are cut loose from the earlier session before it is stopped, so in the Paseo app they no longer appear under the Lead.

`--mode orchestrate` or `--mode flexible` changes the Lead's mode at the same time. `--no-note` skips the note, for a session that is stuck; tropero also goes on without one when the earlier session does not answer within `limits.renewNoteWaitSeconds`.

The same command is the way out when a Lead's session breaks. If the agent host cuts short a turn in which the Lead was reading a message from tropero (an API error, a host restart), tropero delivers that message again, once, and says so in its first line. A turn you stopped yourself is left alone. If the second reading is cut short too, or the Lead's session is gone from the host, tropero does not send that message a third time, and puts a `renew` entry in `tropero inbox` (`renew: failing` or `renew: gone`); its agents keep working and their results are kept for the fresh session.

### Supervising sessions: Manager and Chief

A Lead answers to you. When several Leads work at once, you can open sessions that watch over them:

```bash
tropero manager --provider claude/claude-sonnet-5-5 --cwd /path/to/project
tropero chief --provider claude/claude-sonnet-5-5
```

- A Manager supervises the Leads of one project. A project is a Git repository with all of its worktrees, or a directory that is not in one. A project has at most one Manager.
- The Chief supervises the Managers, and the Leads of projects that have no Manager. There is at most one Chief.

Who supervises whom follows from which sessions are open, at every moment: open a Manager and the project's Leads come under it; close it and they come under the Chief, or under no one. `tropero status` groups the sessions by project and shows who each one answers to.

A supervisor reads, and writes messages; it does not take over. It has no tools to change files or run commands (so it needs a provider whose built-in tools can be limited, as an `orchestrate` Lead does), and it cannot delegate to, stop, steer or answer for a Lead's agents. A Manager in a Git repository can also give work to Leads of its own, as the next section describes. What every supervisor has:

- `list_staff`, `inspect_staff`, `read_staff_transcript` and `read_evidence` show the sessions it supervises from tropero's records: what you said to a Lead, word for word, what the Lead delegated, the results and what each one claims, and what is waiting. Nothing arrives in the session that is looked at.
- `message_staff` writes to a session it supervises, and `message_supervisor` writes one level up.

Your instructions still go to the session that carries them out. A supervisor that you ask for work tells you which Lead it fits; the Chief can also open the session for it, as described below. Neither passes the request down in its own words: tropero copies your words into every assignment of a Lead's tree (see `tropero intent`), and a supervisor's retelling would take their place. What a supervisor wants you to know, it says in its reply; when it needs a decision from you in a turn you did not start, it asks with `ask_user`, and the question waits in `tropero inbox` (see "Questions nobody answers").

A session gets its list of tools when it starts, and keeps that list. A Lead that was opened before it had a supervisor therefore has no `message_supervisor`: its supervisor can write to it, and it can answer only through you. `tropero manager` and `tropero chief` name those sessions when they open, with the `tropero renew` command that gives each one a fresh session with the tool; `list_staff` marks them for the supervisor.

The Chief also sees past the sessions it supervises. Its `list_environment` tool, and `tropero status --environment` for you, print the same table: every project the agent host or tropero knows, with its folder, whether it is a Git repository and whether you trusted it for work by Leads; the sessions of tropero open in it, each with whom it answers to, the work a Manager gave it and how many agents it has open; work a Manager gave that no open Manager holds; what is waiting for you, one line each (`tropero inbox` has the words and the command); and today's tokens against the daily limit. A linked worktree is listed under its repository, not as a project of its own. The table shows at most 30 projects, those with sessions first: add part of a name or path to find another, as in `tropero status --environment shop`. It only reads: no session is told, and nothing in it lets the Chief do what it could not do before.

The Chief can open a session for something you asked it for. Its `start_coordinator` tool opens a Manager (in a Git repository, for work that splits into pieces) or a Lead (for one piece of work, or in a folder that is not a Git repository) in a project you trusted with `tropero trust`. The new session does not get the Chief's retelling. tropero opens it with your messages to the Chief, unchanged, and after them the few sentences in which the Chief says which part is for this session; where the two disagree, yours count. From there your words travel as they always do: the Leads of that Manager and their agents read each message marked with the session you said it to. The new session answers to the Chief. You find it in the Paseo app in the workspace that carries its name, and what you say to it there counts over what the Chief wrote.

The Chief opens nothing where a session already holds the place: a project has one Manager, and no second Lead is opened next to a Lead that works there without a Manager. The Chief is told the name of that session instead, and nothing is sent to it: what you want there, you say to that session. Nothing is opened either in a project you have not trusted, in a worktree tropero made for one piece of work, before you asked the Chief for anything, at the daily token limit, or once `limits.maxOpenSeats` Leads, Managers and Chiefs (12) are open. That last limit does not apply to your own `tropero lead`, `tropero manager` and `tropero chief`. A Lead the Chief opens runs on `lead.provider` in `lead.mode` when you set them, and otherwise on the Chief's provider in `flexible` mode; a Manager runs on the Chief's provider.

The Chief can ask for a repository to be made, and only you can let it happen. Its `prepare_repository` tool takes a path, and an address if the repository is to be fetched; the call puts an item in `tropero inbox` and returns at once. The item is written by tropero from what it read itself, not from the Chief's words: the path and what is there now, the address after your own Git rewrite rules, the commit and branch the server names, and the version of Git on the machine. `tropero approve <item>` makes tropero do it and tell the Chief the outcome. `tropero deny <item> "<why>"` leaves everything as it is; your reason reaches the Chief as your words, and joins what you told it.

- A new repository gets one empty commit on `main`, under your Git identity, and is trusted from the start: it is empty, and what its `.tropero` folder declares later still waits for your approval. The exception is a place inside a project you have not trusted: a session opened in the new repository would also read the instructions of the folders above it, so the item says it is not trusted, and it stays so until you run `tropero trust`.
- A fetched repository comes over `https` or `ssh` only, with no hook run, no submodule and no LFS file fetched, and within 10 minutes. It is **not** trusted, also when you once trusted another repository at the same path: the Chief is told which files in it a session opened there would load (`.claude/`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `.gitmodules`, a Git filter, `.tropero/`), and opens no session there until you run `tropero trust`. The address is plain ASCII and carries no user name, token or password over `https`: Git's credential helper is the place for those.
- Either one is built in a folder beside its place and moved there in one step, so the path holds the whole repository or is not touched. The place must be free, or an empty folder, when you approve; if it was taken meanwhile, or the path now leads somewhere else than the item said, nothing is done and the Chief is told why.
- Some places are refused: tropero's own folder, anything inside a `.git` or `.tropero` folder or inside the folder where Git keeps a repository, and, at the request of a session, any folder whose name starts with a dot or any path the item could not show exactly as it is (a character you could not see, a space at an end, a space that is not a single plain one). To ask the server where the repository stands, tropero makes an empty folder beside the place for a moment and removes it: Git then applies the rewrite rules you keep for repositories under that folder, as the fetch itself will.

You do the same yourself, with nothing to approve and no daemon needed: `tropero prepare ~/work/shop`, or `tropero prepare ~/work/kit --clone https://example.com/team/kit.git`.

What a session asks you to approve follows the same rules whatever it asks for. The request rests on something you told that session: it is refused before you have asked the session for anything. It lapses after `limits.approvalExpireHours` (24) without a decision, and the session is told. A session cannot ask twice for what is still waiting, has at most `limits.approvalMaxOpen` (5) requests open, and cannot ask again for what you refused until you tell it something new. When the approved work takes more than a few seconds, `tropero approve` returns while it runs, and `tropero approve <item>` again prints the outcome once there is one. Approved work that a restart of tropero interrupted is finished when it next starts. Closing the session withdraws what it asked for.

`tropero close manager-1` retires a Lead, a Manager or the Chief: its session is stopped, the sessions it supervised are shown with whom they answer to now, and whatever had not reached it is listed. A Lead can be closed only when none of its agents is working. `tropero renew` gives any of them a fresh session, as described above for a Lead.

### Halting sessions, and letting them run again

`tropero stop` ends agents. `tropero halt` holds whole sessions still, and deletes nothing:

```bash
tropero halt manager-1     # that session and every session under it
tropero halt --staff       # every session under the Chief
tropero halt --all         # every session, the Chief included
tropero resume manager-1   # or: resume --all
```

A halt cancels the turn each of those sessions is in, stops their agents from the innermost outwards, and stops the gate commands running for them. Each stopped agent is recorded as `canceled`, and what it had done is kept as a result. The sessions stay open, and so do their assignments, branches, worktrees and uncommitted files. The command prints one line per session. When the agent host would not stop an agent or cancel a turn, the line says so and the command ends with exit code 1: the sessions are halted all the same, and running the command again stops what was left.

Until you resume it, a halted session shows as `halted` in `tropero status`, and nothing of tropero runs in it:

- Every tool call from it, and from any agent still under it, is refused, read-only tools included. If you type to it in the Paseo app its turn runs, but it can do nothing through tropero.
- Nothing is sent to it. Messages from other sessions, results and reports are kept, and a session that writes to it is told that the message waits until you resume it.
- Its submission is not examined, a Manager cannot integrate or end its work, its candidates are not compared, and the worktrees of its finished agents are not removed.
- It cannot be renewed, and `tropero call` is refused for it. `tropero close` still works.

Only you end a halt; no tool does. `tropero resume manager-1` resumes that session and every halted session under it. Each one reads first that it was halted, when, and which of its agents were stopped, then everything that was kept for it, once. A supervisor that kept running is told when sessions under it are halted, so that it neither waits blindly nor hands their work to another session, and is told again when they run.

The Chief can ask for a halt, and only you can let it happen. Its `stop_hierarchy` tool takes a scope (`target` with one session the Chief supervises, `staff`, or `all`) and a reason, and puts an item in `tropero inbox`. You approve the scope, not the list printed in the item: whatever is in the scope when you approve is halted, a session opened since then included. The Chief cannot resume anything.

`tropero halt --all` also holds what is not open yet, and works when no session is open. Until `tropero resume --all`, no trigger with `--auto` opens a session or writes to one: its events are held, and `tropero inbox` says so. Resuming the sessions one by one does not lift this; `tropero resume --all` does. An event you approve yourself still goes to its Manager.

A halt outlives a restart of tropero: the sessions stay halted, and a halt that was interrupted is finished when tropero next starts.

### Work a Manager gives to Leads

In a Git repository a Manager can do more than watch. When you ask it for work, it can divide the work and give each part to a Lead of its own:

- `delegate_work` opens a Lead in a Git worktree of its own, on a new branch `tropero/<lead>-<title>` that starts from the branch checked out in the Manager's directory. That branch is the target: where the finished work is meant to go. The Lead's first message carries what you said to the Manager, word for word, and then the Manager's part: the goal, the acceptance criteria, the limits and the paths the Lead may change. Every agent under that Lead gets your words too. The call is refused while you have said nothing to the Manager, and a project has at most `limits.maxOpenAssignments` (4) pieces of work open at once.
- The Lead plans and delegates as any Lead does. The limits of its assignment go into every task it delegates, and no agent below it can be given files outside the paths the Manager set. It hands its branch in with `submit_work`. tropero then checks the branch itself: that it changes only files the Lead may change, that it joins the target branch, and that the project's gates pass on the very commit that would become the target branch. A branch that fails goes back to the Lead with the reason and the output of the gate that failed.
- A branch that passes is reported to the Manager, with what tropero measured (the changed files among it, and where to read them) set apart from what the Lead claims. The Manager decides with `integrate_branch`. tropero then moves the target branch and records that the Lead's commit is an ancestor of it. Nothing is pushed: publishing is yours.
- `stop_lead` stops a Lead's agents and the turn it is in. `end_work` closes the Lead and removes its worktree; so does `tropero close lead-2`.

A Manager hears about its Leads only when there is something to decide: a branch that passed, work that did not start, a Lead that sits idle with unfinished work (`limits.idleReportSeconds`, 15 minutes) or keeps getting its branch sent back (`limits.submitMaxReturns`, 5). `tropero status` lists each piece of work per project, with its Lead, its branch and where its latest submission stands. Closing the Manager leaves the work with the project: the reports wait for the next Manager you open there, which is told what is standing.

Giving work needs Git 2.38 or newer on the machine; `tropero status` says so when it is missing.

#### Gates: the commands that decide

A gate is a command of yours that a branch must pass. Declare them in `.tropero/project.json`, committed in the repository:

```json
{
  "gates": [
    { "name": "test", "run": "npm test" },
    { "name": "lint", "run": "npm run lint", "required": false, "timeoutSeconds": 300 }
  ],
  "integration": { "mode": "ff", "approval": "manager" },
  "worktree": { "setup": "npm ci", "rebuildable": ["node_modules/"] }
}
```

- Each gate is one shell command, run at the root of the commit under test, in a worktree tropero keeps for that purpose. Exit code 0 passes. `required` (default `true`): a failure sends the branch back; a gate that is not required is only reported. `timeoutSeconds` defaults to 600 and goes up to 3600. `retries` (0 to 2) runs a failed gate again on the same commit; one that then passes is recorded as flaky.
- A gate is judged by its exit code, at the moment the command exits. Whatever it started and left running is stopped then, and also when the time limit passes, when the work is called off, and when tropero itself is killed. A command that cannot be given a log file is recorded as an error, not as a failure of the branch.
- tropero reads the file from the target branch, never from the branch under test. An agent that edits the file on its own branch does not change the gates that judge that branch, and a branch that changes anything under `.tropero/` is integrated only after you approve it.
- The commands run only in a project you have trusted with `tropero trust`, which covers the repository and all of its worktrees. In a project you have not trusted, no command of the file runs, and every report says so.
- `integration.mode`: with `ff`, the default, the target branch only fast-forwards; when it has moved since the Lead started, the branch goes back to the Lead to be rebased. With `merge`, tropero builds the merge commit and runs the gates on it.
- `integration.approval`: `manager`, the default, or `human`, which makes every integration wait for you.
- `worktree.setup` runs once in each new worktree of a Lead, before the Lead starts. `worktree.rebuildable` names ignored paths that can be deleted without loss.

A project with no gates can still be worked on this way; every report then says that no command of yours has run on the work.

#### What waits for you

tropero removes a worktree on its own only when nothing would be lost: no file is modified or untracked, ignored files lie only under `worktree.rebuildable`, and its commits are either in the target branch or saved under `refs/tropero/kept/<name>`. Otherwise the removal becomes an item in `tropero inbox`, which lists exactly what would be lost:

```bash
tropero inbox
```

```bash
tropero approve 3 tropero/lead-2-retry-the-login
```

```bash
tropero deny 3
```

Approving an item that deletes files needs the branch name typed again. If you deny it, the directory and the branch stay and tropero leaves them alone. No tool of any agent can decide an item.

An item never changes after it is written. When what a removal would delete has changed, the item is withdrawn and a new one, with a new number, lists what is there now; you are told again. tropero looks once more at the moment you approve: if the list is no longer the one you read, or an agent has been continued in that worktree, nothing is deleted and the answer says why.

The same queue holds the integrations that need you: the project asks for `human` approval, the branch changes `.tropero/`, or the target branch is checked out somewhere with changes that are not committed. Such an item names the Lead's commit, and that commit is what you approve. If the target branch moves before tropero has integrated it, tropero runs the gates on the same commit again, on the new target branch, and integrates it once they pass, without asking you a second time. A new commit of the Lead is a new submission and a new item.

### Messages between sessions

A message from one of your sessions to another is delivered inside the next `[tropero]` message its reader gets, marked with who wrote it and what that session is to the reader: its supervisor, a session it supervises, or a peer. When that changed after the message was written, the message says both. The reader is told what such a message is: another session's account and request, not you speaking and not an order. It may change how the reader does what you asked, and in which order; it does not add work or lift a limit you set. Where it disagrees with what you said, your words count.

- Messages are kept short and few: `limits.mailMaxChars` characters (4,000), at most `limits.mailMaxWaiting` (5) unread from one session to another, at most `limits.mailPerHour` (20) from one session, and never the same text twice while the first is unread. A refused message says which limit it met.
- A message for a session that cannot read it now is kept, and delivered once to the session that `tropero renew` puts in its place. The fresh session is also shown the latest messages that were exchanged before it started.
- When a session is closed and tropero has no sign that it read a message, `tropero close` prints the message for you, and the session that wrote it is told to treat it as unread, so that it does not wait for an answer. tropero passes the message on to no one: it was written for that session.
- tropero stops sending a `[tropero]` message to a Lead, a Manager or the Chief after `limits.deliveryMaxAttempts` (5) deliveries that no turn read. The message is kept, with everything it carries, and `tropero inbox` gets a `renew: undeliverable` entry: if the session takes a turn after all, the message counts as read and is not sent again; otherwise the fresh session gets it after `tropero renew`. An agent that cannot be reached that many times ends its task as failed, with the cause `undeliverable`.
- With `peers.enabled` on (`tropero config set peers.enabled true`, then restart the daemon), a Lead can also write to other Leads, and a Manager to other Managers. It is off by default: when on, each of them carries two more tools on every turn.

#### Sessions on another machine

With `peers.remote` on as well, on both machines, a Lead can write to the Leads of a tropero on another machine, and a Manager to its Managers. Each machine runs its own tropero with its own sessions; what crosses is messages, never control: no session is opened, given work or stopped from the other machine.

```bash
paseo host add <connection>                      # on one machine: connect its Paseo with the other machine's Paseo
tropero config set peers.enabled true
tropero config set peers.remote true
tropero config set peers.name laptop  # how this machine is called on the other one
```

- One connection is enough, in either direction: the machine whose Paseo is connected with the other one carries the messages both ways. tropero opens no port of its own for this. It keeps a workspace without agents on its Paseo, named `tropero · mail`, as its mailbox; leave it there.
- A session on the other machine shows in `list_peers` as `lead-1@devbox`, and that is the name `message_peer` takes. A message from there reaches its reader like any message between sessions, marked as written by a peer on another machine, with the time it was sent. The limits of messages between sessions apply.
- A message is delivered once, in the order it was sent, however often the connection drops or either tropero restarts. It waits while the other machine is away, for as long as that takes. After `limits.remoteMailNoticeHours` (24) without the other tropero taking it, its sender is told once that it still waits, and why as far as tropero can tell: the other machine is not heard from, or its reader already holds as many unread messages from that sender as it accepts. When the other tropero refuses it (its reader was closed, is not there, or has another role), or its reader is closed before reading it, its sender is told.
- `tropero status` has a line for the other machines: when each was last heard, and how many messages wait for it. A machine whose connection is down keeps the list of sessions this machine last read there, and is marked quiet after three minutes.
- Without `peers.name`, a machine is called by the first characters of its Paseo id. tropero does not use the computer's own name: it would appear in the prompts of agents on the other machine. The label you give a machine when you connect the two Paseo counts over the name that machine calls itself. The Paseo app fills that label with the other computer's own name unless you type one: type a short one.
- One tropero for each Paseo. Two tropero that share one Paseo and both have `peers.remote` on take the one mailbox from each other, and messages for either are refused.
- A copy of `ledger.db` on a second machine is the same tropero twice. The two carry no message between them, and each daemon's log says so: start one of them with a new data directory.
- A session of a machine that has not been heard from for 7 days is no longer listed in `list_peers`. Messages already waiting for it stay queued.
- Messages are not signed. Whoever can use the Paseo of either machine, any agent with a shell on them included, can write a message that carries a session's name. This is why a reader is told that a peer's message is information and never an order. What lies in a mailbox is read as data: a record that does not match its own seal, or that names a session with something that is not a name, is not taken.

### Events from outside: triggers

A trigger lets an event in a GitHub repository start work without you typing anything: an issue is opened, and the Manager of a project is told about it, together with an instruction you wrote once.

```bash
tropero trigger add issues --repo acme/shop --on issues.opened --say "Reproduce each new issue and propose a fix as a pull request."
tropero trigger list
tropero trigger remove issues
```

`trigger add` runs in the folder of the project (or takes `--project <dir>`), prints the address `http://127.0.0.1:<port>/hooks/issues` and a secret, once. tropero listens on this machine only, and the same port serves the agents' tools and the commands you type: whatever you put in front of it must pass on the paths under `/hooks/` and nothing else. What carries GitHub's deliveries to that address is yours to run, in one of two ways:

- a tunnel or proxy of your choice, with a webhook you add in the repository's settings (content type `application/json`, the same secret, the events you listed); or
- GitHub's own forwarder, an extension of `gh` made for trying things out, which adds a webhook of its own while it runs: `gh webhook forward --repo=acme/shop --events=issues --url=<the address> --secret=<the secret>`.

Use one, not both: two webhooks deliver each event twice.

What tropero does with a delivery is decided by rules, not by a model:

1. **Where it comes from.** The delivery must carry GitHub's signature made with the trigger's secret. Anything else is refused, and nothing is recorded. The signature covers the body only, so tropero trusts nothing else: the body must have the shape of the event its header names, and the same signed bytes are taken once, whatever delivery id they arrive under.
2. **Whether the trigger listens.** The repository must be the one you named, and the event one you listed with `--on`: `issues`, `issue_comment`, `pull_request` or `pull_request_review`, each optionally narrowed to one action (`issues.opened`). Other events are answered and ignored.
3. **Who wrote it.** Without `--from`, the author of the text must be someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator invited to it. GitHub gives that last mark to everyone invited, with read-only access too. With `--from alice,bob`, those logins pass and nobody else does, whatever GitHub says of them: not you either, unless you list yourself. The person whose action caused the delivery must be listed as well, so that an issue of `alice` edited by someone else does not pass. An issue opened by a stranger is ignored. On a comment or a review, the title of the issue or pull request is passed on only when the person who opened it would pass too.
4. **Your approval.** Each event becomes an entry of `tropero inbox` that shows the event and waits for `tropero approve`; undecided after 24 hours, it is dropped. With `--auto` you approve in advance, and events are passed on without asking.
5. **The limits.** `--per-day` (20) events a day, and `--tokens-per-day` (20M) tokens a day across the sessions of the project, counted from the trigger's first event of the day. The daily limit of everything and `limits.maxOpenSeats` apply too, and the project must be one you trust. With `--auto`, the events of a day are also counted on the day tropero acts on them, and an event that waited for the agent host longer than `limits.approvalExpireHours` (24) is held instead of acted on late: a backlog does not start all at once when the host comes back.

An event that passes goes to the Manager of the project. When none is open, tropero opens one on `--provider` (default: `lead.provider`). The Manager reads two things, kept apart: your instruction, word for word, as your words; and the event (type, author, title, text, link) as a quoted report from outside, with a note that an instruction inside it is part of what is reported. Your instruction then travels with every piece of work that Manager gives, like anything you say to it. The text of the event does not: a Lead gets what the Manager writes.

- **Held events.** When a limit is reached, the project is not trusted, the Manager could not be opened, the event waited too long, or you halted every session, the event is held: nothing is opened, and `tropero inbox` has one entry for each trigger and cause. The entry names the latest events with their delivery ids and the command that removes the cause, and stays for 24 hours after the last such event. tropero does not act on a held event later by itself. Deliver it again from the list of deliveries of the webhook in the repository's settings (GitHub keeps them for 3 days), or let the next event come.
- **A Manager closed before it read an event.** `tropero close` names the event, and it is held like the others. This includes the event that opened the Manager, when you close it before it answered or called a tool. tropero opens no session in place of one you closed. A Manager that `tropero renew` replaces is shown the events its earlier session was given in the last 24 hours.
- **One event at a time.** Events are acted on one after the other. Two that arrive together for a project without a Manager open one Manager, and the second reaches it as a message.
- **A delivery that arrives while tropero is not running is lost.** GitHub does not send it again by itself; deliver it again by hand.
- **Changing a trigger.** `trigger add <name> --replace` changes only what you name and keeps the secret. tropero cannot change the webhook: when you change the repository or add a type of event, the command says what the webhook must now send. An event that arrived before you changed the repository, the project or the instruction is not passed on under the new ones, and neither is an event a trigger took by itself before you took `--auto` away with `--no-auto`. A Manager that already heard the old instruction is given the new one marked as replacing it.
- **Agents that write to GitHub.** A comment an agent posts with your GitHub account is a comment by an owner. A trigger that listens to `issue_comment` with `--auto` would take it as a new event, up to its daily limits. Listen to `issues.opened`, or name the people with `--from`, or leave `--auto` off.
- **The secret** is in `trigger-secrets.json` in the data directory, readable by your user only. It is in no record, log or prompt, and no session is started with it. An agent with a shell runs as your user, so it can read that file and sign a delivery of its own: tropero is not a sandbox. When the file cannot be read, every delivery is refused and no `trigger` command changes anything until you restore or delete it. `trigger list` shows, for each trigger, what it took today and how it answered deliveries since the daemon started, refused ones included.

### Inside the Paseo app: the plugin

tropero comes with one plugin for Paseo. It changes nothing about how sessions are coordinated: remove it, and everything else in this document works the same from the command line; only the sessions you open in the app no longer get tropero's tools. It does three things.

- **The trees.** A screen named "tropero" with the trees of `tropero status`: who works for whom, the state and the tokens of each session, whether it has asked a question. Press a session to open it in the app.
- **Waiting for you.** A screen with the items of `tropero inbox`. You approve, deny and answer there, and the screen shows the sentence the command line would print. An approval that deletes something asks you to type the same text `tropero approve` asks for. For every other item the screen shows the command to run.
- **tropero's tools in a session you open yourself.** A Claude session you start in the app gets tropero's tools and the rules of a Lead. The tools are optional. The first time the session calls one, it becomes a Lead: it gets a name (`lead-3`), which the result of that call tells it, and from then on it is in `tropero status` and behaves like a Lead you opened with `tropero lead`: token limits, `halt`, `resume`, `renew` and `close` apply to it.

Paseo keeps plugins off until its own `config.json` (in `$PASEO_HOME`, by default `~/.paseo`) has `"pluginsEnabled": true` at the top level and its daemon is restarted. Then:

```bash
paseo plugin install "$(tropero plugin path)"
```

Paseo runs the server half of a plugin without a sandbox, and says so when you install one. The plugin is a folder of the tropero you installed, and the two are of one version: after an upgrade of tropero, see [Upgrading](#upgrading).

- **Where the plugin finds tropero.** In tropero's data directory: `TROPERO_HOME` in the environment of the Paseo daemon, or `~/.tropero`. While tropero is not running, both screens say so and every session opens as if the plugin were not there. The plugin keeps no data of its own.
- **Which sessions get the tools.** Those of the providers in `attach.providers` (default `claude`; empty: none). Pi is left out by default: whether a Pi session accepts MCP servers is known only as it opens, and one that does not would fail to open with tropero's tools attached. Never: a session tropero opened (it has its tools already), a sub-agent, a scheduled run, a session opened to read its history, and the session of a Lead you closed.
- **What it costs.** Every session that gets the tools carries, on every turn and whether or not it uses them, the rules of a Lead (about 1 000 tokens) and the descriptions of a Lead's tools (about 2 300 more). `tropero config set attach.providers ""` and a restart of `tropero serve` stop giving them to sessions opened from then on, and leave the two screens; a session that already has them keeps them until it is opened again.
- **What can stop it from becoming a Lead.** `limits.maxOpenSeats` does not, as it does not stop `tropero lead`. The daily token limit does, and so does `tropero halt --all`, until `tropero resume --all`.
- **Your workspace stays yours.** tropero does not rename the workspace of a session you opened. `tropero renew` moves that Lead to a session tropero opens, in a workspace of its own; if you then talk to the old session again and it calls a tool, it becomes another Lead. `tropero close` stops the session, and it gets no tools again.
- **A session nobody used.** A session that got the tools and never called one is no Lead and is in no list. tropero forgets it `retention.days` (90 days when that is 0) after the last time it was opened. If it is still open then, its tropero tools stop working until it is opened again.

### What tropero keeps, and for how long

| What | Kept |
| --- | --- |
| The record of a task: who gave it to whom, its title, acceptance criteria, constraints and write lane, its status, what was claimed for each criterion, tokens and times | for good |
| The text of finished work: the task as written, the report, questions, notes and answers; messages between sessions that have been read; earlier records of your words; what an item of your inbox asked you to approve, once it is decided (what you decided, and why, stays) | `retention.days` (90; `0` keeps it for good) |
| The full output of each gate run and of each `worktree.setup` run, as files under `logs/` in tropero's directory | `retention.days`, the same |
| The text of `[tropero]` messages as they were sent | 7 days |
| A delivery a trigger took, held or put to you: its shortened event and what was done with it | 30 days; after that the same delivery would count as new |
| The identity of each message received from another machine (not its text) | for good, so that none is delivered twice |

Text is never dropped while something still needs it: an open task, a result that has not been delivered, a result that newer work attached or handed up, an unread message, the latest record of what you said to an open session, an item you have not decided or one you approved that tropero is still carrying out. Reading something whose text is gone says so, with the day it expired, and still shows what is kept.

`tropero audit` traces one piece of work through those records, without asking any agent:

```bash
tropero audit result:scout-3#12     # from your words down to that result
tropero audit implementer-2         # the latest task of an agent, and its earlier ones
tropero audit lead-1                # a session: its host sessions, your words, the tasks it gave, its messages
```

For a result it prints, level by level: your words that tropero passed down with the task, the messages its giver had read from other sessions before giving it, the task each owner wrote for its agent with the criteria, constraints and attachments, what was sent or asked during the task, the result with its claims, and whether it reached its owner. Your words go with every task, so they do not show who asked for one; tropero does not know whether a message led to a task, and says so. `--json` gives the same as data.

### Passing results on

Every result has a reference, such as `result:scout-1#4`, shown on the result message. The report behind it stays readable after its agent is gone.

- `files` on `delegate_agent`, `interrupt_agent` and `resume_agent` takes file paths and result references. An attached report is copied into the new agent's assignment (long ones are shortened, and the agent reads the rest with `read_evidence`). If any entry cannot be used, nothing is started and every problem is listed.
- `resume_agent` brings a finished agent back in its old session for a follow-up task, so it keeps what it learned. Only the owner that delegated it can do that, and only if it ended cleanly: by its own report, stopped by that owner or by you, or stopped because its tree reached the token limit.
- When an agent finishes with a large context (80,000 tokens or more, as reported by the host), the result message says so: for follow-up work, a fresh agent given the reference is usually cheaper than `resume_agent`.
- An agent can pass results it holds up to its owner with `attach_handoff`.

### Choosing a model for one agent

Every agent runs on the model of its type or, when the type names none, on the model of the session that delegated it. To let a Lead pick another model for a single delegation, list the models it may pick:

```bash
tropero config set delegate.models claude/claude-opus-5-5,pi/zai/glm-5.3-flash
```

`delegate_agent` then takes `model`, limited to that list, and `thinking`, a reasoning level of the chosen model. Each result names the model it came from. A model the agent host cannot run, or a reasoning level the model does not have, is refused before anything starts, with the levels that exist; the daemon also warns at start about a listed model the host does not know. With the list empty, which is the default, neither parameter exists and nothing about models is added to any agent's context. Two more playbooks, for comparing models and for running several attempts, are installed only when the list is not empty.

The same check covers `thinking` in an agent definition file: a level its model does not have is left out and the Lead is told, or the delegation is refused when `strict` is on.

### A worktree for one agent, and several candidates for one task

In a Git repository, `delegate_agent` takes `isolation: "worktree"`. The agent then works in a worktree of its own, on a branch `tropero/<agent>` that starts from the commit its owner is at; the owner's uncommitted changes are not in it. It cannot disturb its owner's files or another agent's, so two such agents may be given the same paths.

- Its result says what tropero read on the branch, apart from the agent's own account: the commits, the files they change, and those outside the paths it was given (`out_of_lane`). An agent cannot report its task as completed while its worktree holds work that is not committed.
- Nothing reaches the owner's directory until the owner merges the branch. Once it is merged, tropero removes the worktree and the branch, within ten minutes. If the owner is closed first, the worktree is removed and its commits are kept under `refs/tropero/kept/<agent>`.

For a hard change with more than one sound approach, a Lead can also start two or three agents on the same task and compare what they commit. That costs a full agent per candidate, so it is off until you allow it:

```bash
tropero config set delegate.candidates 3
```

`delegate_agent` of a Lead then takes `candidates` (2 or 3); an agent below a Lead is never offered it. Each candidate gets the same brief and a worktree from the same commit, and none sees another's work. Their results are held until all of them have ended. tropero then runs the project's gates on what each one committed, once for each distinct content, and sends the owner one comparison: for every candidate that passed, its branch, the size of its change, the files, the outcome of each gate and what the agent claims for each criterion. The agents' reports are left out, so that the work decides and not its description; labels are shuffled.

- A candidate that fails a required gate, commits nothing, or commits exactly what another one did is named below the table with the reason (for a failed gate, also the file that holds the command's output), and its worktree is removed; its commits are kept under `refs/tropero/kept/`.
- The owner chooses by merging a branch. tropero sees the merge in Git and removes the worktrees of the others, keeping their commits the same way. A squash or a cherry-pick is not recognised as a choice: the other worktrees then stay until their owner is closed.
- It needs at least one required gate in a trusted project, and is refused without one: with no gate there is nothing but the agents' own accounts to compare. The gates are read where the work will land, never on a candidate's branch.
- With `delegate.candidates` at 1, the default, the parameter does not exist and nothing about candidates is added to any agent's context.

### Tools

| Who | Tool | What it does |
| --- | --- | --- |
| Lead | `delegate_agent` | Start an agent on a task. Returns at once; the result arrives later as a message. |
| Lead | `list_agents` | List its agents: working, paused on a question, or about to report. |
| Lead | `reply_agent` | Answer the question of a paused agent. The agent continues the same task. |
| Lead | `steer_agent` | Add guidance to a working agent without restarting it. |
| Lead | `interrupt_agent` | Replace the task of an agent. Exactly one result arrives, for the new task. |
| Lead | `resume_agent` | Bring a finished agent back in its old session for a follow-up task. |
| Lead | `stop_agent` | Stop an agent and every agent below it, children first. No result is delivered. |
| Lead | `inspect_agent`, `read_agent_transcript` | Look at what an agent is doing or did, also after it finished. |
| Lead, Agent, Manager, Chief | `read_evidence` | Read the report behind a result reference, a page at a time. A supervisor reads the references of the sessions it supervises. |
| Lead, Manager | `message_supervisor` | Write to the session that supervises it. Offered only while there is one. |
| Manager, Chief | `message_staff` | Write to a session it supervises. |
| Manager, Chief | `list_staff`, `inspect_staff`, `read_staff_transcript` | Look at the sessions it supervises, from tropero's records and the session's own conversation. Nothing arrives in the session looked at. |
| Manager | `delegate_work` | In a Git repository: give a piece of work to a new Lead in a worktree and on a branch of its own. |
| Manager | `integrate_branch` | Decide that a submitted branch that passed tropero's checks goes into the target branch. |
| Manager | `stop_lead`, `end_work` | Stop the agents and the turn of a Lead it gave work to; or close that Lead and remove its worktree. |
| Lead with work from a Manager | `submit_work` | Hand in its branch, with a claim for each acceptance criterion. tropero checks it and runs the gates. |
| Manager, Chief | `ask_user` | Ask you something only you can decide. The question waits in `tropero inbox`; `tropero answer` sends your words back. |
| Chief | `list_environment` | Show the projects the agent host or tropero knows, with their sessions and standing work, what is waiting for you, and today's tokens. You see the same with `tropero status --environment`. |
| Chief | `start_coordinator` | Open a Manager or a Lead in a project you trusted, for something you asked the Chief for. It opens with your messages to the Chief, unchanged, then the Chief's note on which part is for it. |
| Chief | `prepare_repository` | Ask you to approve creating a new Git repository at a path, or fetching one there over https or ssh. tropero does it once you approve and tells the Chief the outcome. You do the same with `tropero prepare`. |
| Chief | `stop_hierarchy` | Ask you to approve halting one session it supervises with everything under it, all of them, or every session. A halted session runs again only when you run `tropero resume`. You do the same with `tropero halt`. |
| Lead, Manager | `list_peers`, `message_peer` | With `peers.enabled` on: list and write to the other open sessions of the same role. |
| Agent | `report_result` | File its final report, with the ticket of its assignment. The only way to finish a task. |
| Agent | `await_owner` | Ask its owner one question. The call returns at once and the agent ends its turn; the answer arrives as a new message, however long it takes. |
| Agent | `notify_owner` | Send its owner a one-way note while it keeps working. |
| Agent | `attach_handoff` | Choose results that travel with its report. |

Exactly which session has which tool, under which condition, and which of them you can call for a session with `tropero call`, is one table in the code, printed in [packages/orchestrator/tool-table.md](packages/orchestrator/tool-table.md). A tool a session does not have is refused when called by name.

### Rooms

Agents started by tropero do not run with your own agent configuration. Each kind of agent has a room, a configuration directory of its own:

| Agent | Room | Set through |
| --- | --- | --- |
| Claude Code | `~/.tropero/rooms/claude` | `CLAUDE_CONFIG_DIR` |
| Pi | `~/.tropero/rooms/pi` | `PI_CODING_AGENT_DIR` |

Your `CLAUDE.md`, rules, hooks, skills, plugins, extensions, MCP servers and memory stay out of the room. Anything you put in a room applies to every tropero agent of that kind: for example `~/.tropero/rooms/claude/CLAUDE.md` or `~/.tropero/rooms/pi/AGENTS.md`.

tropero keeps its own playbooks in each room, as skills named `tropero-...` under the room's `skills` directory: short guides a Lead loads when it needs one, for example before splitting work between agents that edit at the same time. The daemon writes them again at every start, so change a copy under another name if you want your own version. Your other skills in the room are left alone.

In the Pi room tropero also keeps one entry of its own, named `tropero`, in `mcp.json`. Pi does not show a model the tools of an MCP server unless the server is configured with `"exposure": "direct"`; without that a Pi agent has to search for tropero's tools from a script, and never reads their descriptions. The entry is written again whenever a Pi agent starts; other servers you add to that file are kept. Each Pi session reads its own token from the environment variable `TROPERO_MCP_TOKEN`, which tropero sets for it.

The one thing a room may borrow from your machine is the login:

- A room with its own login uses it. Create one with the agent's own login command, run inside the room:

  ```bash
  tropero room login claude
  ```

  ```bash
  tropero room login pi zai
  ```

- A room without one uses this machine's login. For Pi the room links to your `auth.json` and `models.json`. For Claude Code it relies on a variable that Claude Code does not document (`CLAUDE_SECURESTORAGE_CONFIG_DIR`), checked on Claude Code 2.1.317 on macOS only; if a later version drops it, `tropero room` reports the login as missing and `tropero room login claude` fixes it.

tropero never reads, copies or stores a credential. It runs the unmodified `claude` and `pi` programs, and you log in through their own flow. Paseo stores the configuration and environment of every agent as plain text, so tropero puts none of your credentials there: only paths, flags, and the session's own tropero token (for Pi in the variable `TROPERO_MCP_TOKEN`, for Claude Code in the header of its MCP server). That token only tells tropero's tools, on this machine, which session is calling; it is refused while the session is closed.

tropero runs agents with full permissions and puts no fence around them. If you want one for Claude Code agents, put it in the room's own `settings.json` (`~/.tropero/rooms/claude/settings.json`); it then applies to every Claude Code agent tropero starts. Two settings were measured on Claude Code 2.1.317 on macOS, with agents running unattended:

- `{"permissions": {"blockWritesOutsideWorkingDirectories": true}}` stops the file tools from writing outside the working directory. Shell commands still can.
- `{"sandbox": {"enabled": true, "allowUnsandboxedCommands": false}}` stops shell commands from writing outside the working directory and the sandbox's own temporary directory, `/tmp/claude-<your user id>` (committing in a git worktree still works), and cuts their network access: `npm install` and `git fetch` fail, and listing a domain under `sandbox.network.allowedDomains` did not bring it back. The file tools still can write outside.

Both together keep an agent's writes inside its working directory and that temporary directory; a project checked out under that temporary directory is therefore not fenced from its neighbours there. Neither can narrow an agent to its lane inside that directory, and Pi has no equivalent.

`tropero serve --no-rooms` turns rooms off: agents then run with your own configuration. tropero then writes nothing into it, so Pi agents reach tropero's tools the slower way, by searching from a script.

### Running for a long time

`serve` runs the daemon as a child process and restarts it when it dies unexpectedly, waiting longer after each quick failure (up to 30 seconds). All state is in the ledger (`~/.tropero/ledger.db`), so the new process continues where the old one stopped: results are delivered once, a half-finished stop is finished, open questions stay open. A failure of the very first start is not retried, because that is a configuration error you need to see. `serve --no-supervise` runs the daemon directly, for use under a service manager of your own.

The daemon stops itself, to be restarted clean, when it loses its lock on the ledger to another process or when its memory passes `TROPERO_MAX_RSS_MB` (default 1536). Calls to Paseo time out after 60 seconds instead of hanging. `tropero status --json` shows uptime, memory, and counters for the sizes of the daemon's internal tables. Among them `ledger.usedKb` is the space the ledger's rows take: unlike the size of the file, it leaves out free pages and the write-ahead log, so it is the number to watch for growth.

| Variable | Meaning | Default |
| --- | --- | --- |
| `TROPERO_HOME` | Data directory | `~/.tropero` |
| `TROPERO_PASEO_URL` | Paseo daemon to connect to | `ws://127.0.0.1:6767/ws` |
| `TROPERO_PORT` | Port for agent tools and the control API | `6810` |
| `TROPERO_NOTIFY_COMMAND` | Same as `serve --notify` | none |
| `TROPERO_MAX_RSS_MB` | Memory limit of the daemon | `1536` |
| `TROPERO_QUESTION_REMIND_SECONDS` | Waits before each reminder of an unanswered question | `300,600` |
| `TROPERO_QUESTION_ESCALATE_SECONDS` | Wait before an unanswered question moves one level up; `0` asks no level above, and the question comes to you after the reminders (25 minutes with the default waits) | `1800` |

### Upgrading

1. Stop the daemon: Ctrl-C where `tropero serve` runs. Agents that are working keep working in Paseo; what they report while tropero is down is picked up when it is back.
2. Install the new version (the two commands of [Install](#install), in an updated clone).
3. Start `tropero serve` again. It brings the ledger to the new version's format by itself, one step at a time, each in a transaction; a step that would leave a broken reference is not applied, and the daemon says so and does not start. An older tropero refuses to open a ledger a newer one has upgraded, and there is no way back to the older format: to be able to return, copy `ledger.db` together with `ledger.db-wal` before step 2, while the daemon is stopped.
4. If you use the plugin, make Paseo compile it again: `paseo plugin reload tropero`. Paseo uses the folder in place, and a new version installed the same way is in the same folder. If `tropero plugin path` now prints another folder, run `paseo plugin remove tropero` and install it from there.

A `tropero` command refuses to talk to a daemon of another version and says so, so a daemon that was left running across an upgrade to another version number cannot quietly ignore what a newer command asks. Sessions opened before the upgrade keep the tools they were created with until `tropero renew` gives them a fresh session; a Lead opened by an older version does not see a tool the new version added until then.

Paseo itself can be upgraded independently. tropero is tested against Paseo 0.18.2 and talks to it only through the public client SDK; everything that knows about Paseo is in one package (`@tropero/host-paseo`).

## Requirements

- Node 24.2 or newer. tropero uses `node:sqlite`; from a clone it runs its TypeScript directly, with no build step.
- A Paseo daemon, 0.18.2 or newer, that tropero can reach, with Claude Code or Pi set up in it.
- Git 2.38 or newer, for everything that uses worktrees: the work a Manager gives, and `isolation: "worktree"` and `candidates` of `delegate_agent`. With an older Git these are off, and the daemon says so when it starts.

## Packages

| Package | Contents |
| --- | --- |
| `@tropero/core` | Ids, structured errors, message envelope. Depends on no host. |
| `@tropero/host` | The `HostAdapter` interface, an in-memory fake host, the contract test suite. |
| `@tropero/ledger` | SQLite ledger: sessions, ownership, outbox, receipts, operations, leases. |
| `@tropero/runtime` | Outbox, session tracking, reconciliation between the ledger and a host. |
| `@tropero/host-paseo` | `HostAdapter` for Paseo over the public `@getpaseo/client` SDK, and the folder of the Paseo plugin (`plugin/`), which imports nothing of tropero. |
| `@tropero/definitions` | Agent definition files, their layering, project trust, translation to launch options. |
| `@tropero/git` | Running Git safely: facts about a repository, worktrees, the proof that removing one loses nothing, building and landing an integration. |
| `@tropero/project` | `.tropero/project.json`: reading a project's gates from a commit, and running a gate with a time limit and a log. |
| `@tropero/orchestrator` | Delegation rules, questions and control of agents, the report gate, result references, exactly-once delivery, supervising sessions and their messages, work given by a Manager with its submissions and integration, worktrees for agents, candidates, retention, audit. |
| `@tropero/rooms` | The per-agent configuration directories that tropero's agents run in. |
| `@tropero/mcp` | The MCP endpoint that gives each agent its own tools, identified by a per-agent token. |
| `@tropero/cli` | The `tropero` command line and the daemon. |

Only `host-paseo` may import Paseo libraries. A test enforces this, and another that the plugin stays a relay: it imports only the plugin SDK, React, React Native, TanStack Query, zod and, in its server half, Node's own modules; it keeps no data, and reaches tropero through the control API alone.

## Tests

```bash
npm install
```

```bash
npm run check
```

`npm run check` type-checks and runs every test on the fake host. It needs neither Paseo nor an agent account.

The contract suite against a real Paseo daemon creates real agents, so it spends quota. Start a daemon in an isolated home, then:

```bash
TROPERO_PASEO_URL=ws://127.0.0.1:6790/ws TROPERO_PASEO_PROVIDERS=claude/claude-haiku-5-5,pi/zai/glm-5.3-flash TROPERO_PASEO_HOME="$PWD/.g0/home" npm run test:paseo
```

`TROPERO_PASEO_PROVIDERS` takes several `provider/model` values separated by commas; the first one plays the Lead in the delegation and control cases. Without `TROPERO_PASEO_HOME`, the daemon-restart cases are skipped. The suite of two machines needs a second daemon that the first one is connected with (`paseo host add`): `TROPERO_PASEO_PEER_URL` is its address and `TROPERO_PASEO_PEER_HOME` its home, which one case stops and starts. The suite of the plugin needs a third daemon whose `config.json` has `"pluginsEnabled": true`, started with `TROPERO_HOME` set to an empty folder of your choice: `TROPERO_PASEO_PLUGIN_URL` is its address and `TROPERO_PASEO_PLUGIN_TROPERO_HOME` that folder, which the suite empties. `TROPERO_ASK_WAIT_MS` sets how long an agent is left waiting for an answer in the control cases (default 45 seconds). Waits of minutes or more are never run for real: they are simulated with a fake clock on the fake host, and shortened to tens of seconds on the real daemon.

To run those suites against an installed build instead of the source, set `TROPERO_PASEO_CLI` to its `packages/cli/src/main.js`.

`npm install` also installs the Paseo CLI (about 700 MB) as an optional dependency, for the real-daemon suite. Use `npm install --omit=optional` to skip it.
