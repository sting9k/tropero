# Configuration

Settings live in one JSON file, `config.json`, in tropero's data directory (`~/.tropero`, or `TROPERO_HOME`).

```bash
tropero config                               # every setting, its value, and where the value comes from
tropero config set limits.taskMaxTurns 80
tropero config unset limits.taskMaxTurns     # back to the default
```

A dotted name is a nested key: `limits.taskMaxTurns` is `{"limits": {"taskMaxTurns": 80}}` in the file.

## Rules

- **Read at start.** The daemon reads its settings when it starts and keeps them until it stops. After a change, restart `tropero serve`; the settings screen of the [plugin](plugin.md) shows what waits for that, and has a button for it. The two `lead.*` settings are read twice: by `tropero lead` each time it runs, and by the daemon when it starts, for the Leads a Manager gives work to and the Leads the Chief opens. For those, restart `tropero serve` too.
- **Three sources.** A flag of `serve` wins over an environment variable, and a variable wins over the file. `tropero config` shows which source is in effect for each setting.
- **No silent fallback.** A setting the daemon does not know, or a value of the wrong kind or out of range, stops it from starting, and the message names the setting. A mistyped limit never quietly becomes the default (D30).
- **Units.** Times are in seconds. Token counts are input plus output tokens; tokens read from cache are counted apart and never against a limit.
- **Zero.** For most limits `0` turns the limit off; the description says so where it applies.

## Flags of `serve`

`--paseo <ws-url>` (`paseoUrl`), `--port <n>` (`port`), `--notify <command>` (`notifyCommand`), `--strict` (`strict`), `--no-rooms` (`rooms` off). `--no-supervise` is not a setting: it runs the daemon directly, without the process that restarts it.

## Variables that are not settings

| Variable | Meaning |
| --- | --- |
| `TROPERO_HOME` | The data directory. Default `~/.tropero`. |
| `TROPERO_PASEO_PASSWORD` | Password of the Paseo daemon, when it has one. It is never written to a file. |

## Every setting

This table is printed from the code; a test fails when the two differ.

<!-- settings:start -->
| Setting | Default | Variable | What it does |
| --- | --- | --- | --- |
| `paseoUrl` | `ws://127.0.0.1:6767/ws` | `TROPERO_PASEO_URL` | Paseo daemon to connect to |
| `port` | `6810` | `TROPERO_PORT` | Port for agent tools and the control API |
| `notifyCommand` | (empty) | `TROPERO_NOTIFY_COMMAND` | Shell command to run when something needs you |
| `maxRssMb` | `1536` | `TROPERO_MAX_RSS_MB` | Memory limit; above it the daemon stops cleanly and is restarted |
| `strict` | `false` |  | Refuse a delegation when the provider cannot apply part of the agent definition |
| `rooms` | `true` |  | Run agents with tropero's own agent configuration instead of this machine's |
| `lead.provider` | (empty) | `TROPERO_LEAD_PROVIDER` | Provider and model for "tropero lead", "manager" and "chief" when --provider is not given, for a Lead a Manager gives work to or the Chief opens, and for the Manager a trigger opens; empty: that Lead runs on its Manager's provider |
| `lead.mode` | `flexible` |  | Mode for "tropero lead" when --mode is not given, and for a Lead a Manager gives work to: flexible (the Lead may also work itself) or orchestrate (it only reads and delegates) |
| `retention.days` | `90` |  | Days tropero keeps the text of finished work: each task and its report, questions and notes, messages between sessions, and older records of what you said. After that only the outline stays: who gave what to whom, when, the criteria and the status. 0 keeps the text for good |
| `attach.providers` | `claude` |  | With tropero's Paseo plugin installed: providers whose sessions get tropero's tools when you open them yourself in the Paseo app, separated by commas. Such a session becomes a Lead the first time it uses one. Empty: none |
| `peers.enabled` | `false` |  | Let Leads write to other Leads, and Managers to other Managers, with list_peers and message_peer |
| `peers.remote` | `false` |  | With peers.enabled: let Leads and Managers also write to the Leads and Managers of a tropero on another machine, over the Paseo hosts this machine's Paseo is connected with. Needs the same two settings on the other machine |
| `peers.name` | (empty) |  | Name this machine gives itself to tropero on other machines, as in lead-1@name; a machine that registered this one with "paseo host add --label" uses that label instead. Empty: a short form of the id of this machine's Paseo |
| `delegate.models` | (empty) | `TROPERO_DELEGATE_MODELS` | Models a Lead or agent may choose for one delegation, as provider/model; empty means every agent runs on the model of its type |
| `delegate.candidates` | `1` |  | Most agents a Lead may start on one task to compare what they commit; each costs a full agent, and it needs a required gate in the project. 1 turns it off |
| `limits.healthEverySeconds` | `300` |  | How often agents are checked for stalls, compaction and strangers |
| `limits.maxActiveAgents` | `5` |  | Agents one owner may run at the same time |
| `limits.maxAgentDepth` | `2` |  | Levels below a Lead: 2 is Lead, agent, agent's agent |
| `limits.maxTreeAgents` | `10` |  | Agents open at once under one Lead |
| `limits.maxDelegationsPerTask` | `20` |  | Delegations an agent may make within one task |
| `limits.maxResumes` | `5` |  | Times one agent session may be continued |
| `limits.maxOpenAssignments` | `4` |  | Pieces of work a Manager may have open in one project at the same time, each with a Lead and a worktree of its own |
| `limits.submitMaxReturns` | `5` |  | Times in a row a Lead's submitted branch may be sent back before its Manager is told |
| `limits.idleReportSeconds` | `900` |  | Time a Lead with work from a Manager may sit idle, with no agent at work and nothing submitted, before the Manager is told; 0 turns the report off |
| `limits.taskMaxTurns` | `50` |  | Turns one task may take; 0 turns the limit off |
| `limits.taskMaxTokens` | `2000000` |  | Input plus output tokens one task may use; 0 turns the limit off |
| `limits.taskMaxWallSeconds` | `28800` |  | Time one task may take, not counting waits for its owner; 0 turns the limit off |
| `limits.treeMaxTokens` | `20000000` |  | Input plus output tokens a Lead and all of its agents may use together; 0 turns the limit off |
| `limits.environmentTokensPerDay` | `100000000` |  | Input plus output tokens all sessions together may use in one day, by this machine's clock; at the limit no new work is taken until midnight. 0 turns the limit off |
| `limits.budgetWarnRatio` | `0.8` |  | Share of a limit at which the owner is warned |
| `limits.stalledAfterSeconds` | `1200` |  | A running agent with no new step for this long is reported; 0 turns it off |
| `limits.repeatNoteAt` | `3` |  | Identical tool calls in a row before the agent is told |
| `limits.repeatAlertAt` | `5` |  | Identical tool calls in a row before the owner is told |
| `limits.maxReportNudges` | `2` |  | Reminders to report before a task is recorded as failed |
| `limits.maxQuestionsPerTask` | `3` |  | Questions an agent may ask its owner within one task |
| `limits.maxNotesPerTask` | `5` |  | Notes an agent may send its owner within one task |
| `limits.questionRemindAfterSeconds` | `300,600` | `TROPERO_QUESTION_REMIND_SECONDS` | Waits before each reminder of an unanswered question |
| `limits.questionEscalateAfterSeconds` | `1800` | `TROPERO_QUESTION_ESCALATE_SECONDS` | Wait before an unanswered question moves one level up; 0 asks no level and brings it to you after the reminders |
| `limits.humanRepeatSeconds` | `1800` |  | First wait before you are told again about something still waiting for you; each later wait is twice as long, up to a day |
| `limits.intentMaxChars` | `6000` |  | Characters of your own words copied into each assignment; 0 stops copying them |
| `limits.intentStoreChars` | `60000` |  | Characters of your own words kept for agents to read back |
| `limits.resultMaxChars` | `30000` |  | Characters of one result shown to its owner; the full text stays readable by ref |
| `limits.batchMaxResults` | `8` |  | Results delivered in one message |
| `limits.evidenceMaxChars` | `600` |  | Characters of evidence shown per acceptance criterion |
| `limits.noticeMaxChars` | `4000` |  | Characters of one question or note |
| `limits.entryMaxChars` | `2000` |  | Characters of one transcript entry when an agent's work is read |
| `limits.transcriptMaxChars` | `20000` |  | Characters of one transcript read |
| `limits.maxAttachments` | `20` |  | Attachments on one assignment |
| `limits.attachmentMaxBytes` | `10485760` |  | Size of one attached file |
| `limits.attachmentInlineChars` | `8000` |  | Characters of an attached result copied into the assignment |
| `limits.largeContextTokens` | `80000` |  | Context size at which the owner is advised to start a fresh agent |
| `limits.retireContextTokens` | `150000` |  | Context size above which an agent's session cannot be continued, and at which you are advised to renew a Lead |
| `limits.compactionMinTokens` | `30000` |  | Smallest context whose halving counts as a compaction |
| `limits.renewNoteWaitSeconds` | `120` |  | How long "tropero renew" waits for the earlier session to write its handoff note |
| `limits.deliveryMaxAttempts` | `5` |  | Times tropero sends one update to a session without any sign it was read. After that an agent's task ends as failed (undeliverable), and a Lead, Manager or Chief is put in your inbox to renew |
| `limits.mailMaxChars` | `4000` |  | Most characters in one message from a Lead, Manager or Chief to another, and in the text of a trigger's event |
| `limits.mailMaxWaiting` | `5` |  | Messages from one session that may wait unread for another; the next one is refused |
| `limits.mailPerHour` | `20` |  | Messages one session may send to other sessions in an hour |
| `limits.remoteMailNoticeHours` | `24` |  | Hours a message to a session on another machine may wait undelivered before its sender is told, once; the message stays queued |
| `limits.askMaxOpen` | `3` |  | Questions one Manager or Chief may have waiting for you at once; the next one is refused |
| `limits.approvalMaxOpen` | `5` |  | Things one session may have waiting for your approval at once; the next request is refused |
| `limits.approvalExpireHours` | `24` |  | Hours a request of a session, or an event of a trigger, waits for your approval before it lapses with nothing done; also how long an event may wait for the agent host, and how long a note about held events stays in the inbox |
| `limits.maxOpenSeats` | `12` |  | Leads, Managers and Chiefs open at once, from which a Chief or a trigger can open no further one; your own commands are not limited |
| `limits.activeStepMaxSeconds` | `300` |  | Longest gap between two checks of an agent that counts as work; a longer one (the machine asleep) counts as this much. At least 60, so that an ordinary gap between checks counts in full |
<!-- settings:end -->

## Settings of a project

A project declares its gates and how its branches are integrated in `.tropero/project.json`, committed in the repository. That file is described in [manager-work.md](manager-work.md#gates).

A trigger's settings are given to `tropero trigger add` and kept in `triggers.json`; see [triggers.md](triggers.md).
