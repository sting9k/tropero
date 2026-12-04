# Command line

Every command of `tropero`, as the program prints it. Each feature has its own page; this one is the list.

Things that hold for all commands:

- Commands talk to the running daemon (`tropero serve`). A command refuses to talk to a tropero daemon of another version and says how to restart it.
- A command exits with 0 on success, 1 on failure, and 2 when it is given an option it does not have. `tropero serve` exits with 1 when its very first start fails (wrong Paseo address, port taken, bad settings); with `--no-supervise` it exits with 78.
- Text that starts with `--` and is meant as text goes after a lone `--`:

  ```bash
  tropero answer scout-1 -- --force is fine here
  ```

- `--help` on any command prints the usage below and does nothing else.
- Most listing commands take `--json` and then print the same facts as data.

<!-- usage:start -->
```text
Usage: tropero <command> [options]

Commands:
  serve [--paseo <ws-url>] [--port <n>] [--strict] [--no-rooms] [--notify <command>] [--no-supervise]
                                       Run the tropero daemon in the foreground; it restarts itself after a crash
  lead [--provider <provider/model>] [--mode <flexible|orchestrate>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open a Lead session that can delegate work; in orchestrate mode it cannot change files or run commands itself
  manager [--provider <provider/model>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open the Manager of the project in that directory: a session that supervises the project's Leads
  chief [--provider <provider/model>] [--cwd <dir>] [--title <text>] [prompt...]
                                       Open the Chief: a session that supervises the Managers, and the Leads of projects without one
  close <lead|manager|chief>           Retire a Lead, a Manager or a Chief: its session is stopped, and what had not reached it is listed.
                                       A Lead that a Manager gave work to: that work ends, and its worktree is removed when nothing would be lost
  config [--json]                      Show every setting, its value and where the value comes from
  config set <setting> <value>         Change a setting in config.json (applies when the daemon next starts)
  config unset <setting>               Remove a setting from config.json, back to its default
  status [--json]                      Show the daemon and every tree of agents: who is doing what, for how long, at what cost
  status --environment [<filter>] [--json]
                                       Show every project the agent host or tropero knows, with its sessions and standing work, what is
                                       waiting for you, and today's tokens: what a Chief reads. <filter>: part of a project's name or path
  stats [<session>] [--json]           Show what each tree used (turns, tokens), agents that have finished included
  intent <session>                     Print the user's words as the agents in that session's tree receive them
  audit <session|result-ref> [--json]  Trace one piece of work through tropero's records: your words, each hand it passed through, its result
  call <session> <tool> [json]         Call one of a session's tools in its place, for example to delegate or steer; the session is told
  renew <lead|manager|chief> [--mode <flexible|orchestrate>] [--no-note]
                                       Move a Lead, a Manager or a Chief to a fresh session that starts from tropero's records; a Lead's agents keep working
  stop <session> [reason...]           Stop an agent and every agent it started; with a Lead's name, stop all of its agents
  halt <lead|manager|chief>            Halt a session and every session under it: running turns are cancelled, their agents are stopped,
  halt --staff | --all                 and nothing there runs until you resume it. Nothing is deleted. --staff: every session under the
                                       Chief. --all: every session
  resume <lead|manager|chief> | --all  Let halted sessions run again: each is told it was halted, then gets what was kept for it
  inbox [--all] [--json]               List what is waiting for you, each with the command to deal with it; --all adds what is still with the agents' owners
  approve <item> [<branch>] [--yes]    Approve an item of the inbox that asks for your approval; one that deletes files wants the branch name repeated, or --yes
  deny <item> [reason...]              Deny it: nothing it asked for happens. A Chief that asked is told your reason, in your words; for other items no reason is passed on
  answer <session> <text...>           Answer an agent's question in place of its owner, or a question a Manager or the Chief asked you
  budget <session> [--add <tokens>]    Show the token limit of a session's tree, or raise it (for example --add 5M)
  budget --environment [--add <tokens>]  Show what all sessions used today against the daily limit, or raise it for today
  room [--json]                        Show the rooms: the agent configuration tropero's agents run with
  room login <claude|pi> [args...]     Give a room its own login, using the agent's own login command
  definitions [--cwd <dir>] [--json]   Show the effective agent definitions
  prepare <dir> [--clone <url>]        Create a new Git repository at <dir>, or fetch one there over https or ssh
  trigger add <name> --repo <owner/name> --on <event>[,<event>...] --say "<instruction>" [--project <dir>]
              [--from <login>[,<login>...]] [--auto | --no-auto] [--per-day <n>] [--tokens-per-day <tokens>] [--provider <provider/model>]
                                       Let events of a GitHub repository reach the Manager of a project, with your standing
                                       instruction. Each event waits for your approval unless --auto. Prints the webhook secret once.
                                       With --replace: change a trigger, keeping its secret and every setting you do not name
  trigger list [--json]                Show the triggers, what they took today, and how deliveries were answered
  trigger remove <name>                Remove a trigger and its secret
  plugin path                          Print the folder of tropero's Paseo plugin: the trees and your inbox inside the Paseo app, and
                                       tropero's tools in sessions you open there. Install it with: paseo plugin install "$(tropero plugin path)"
  trust [<dir>]                        Trust a project so its definitions load
  untrust [<dir>]                      Stop trusting a project
  version                              Print the version of this tropero; a command refuses to talk to a daemon of another version

Environment:
  TROPERO_HOME            Data directory (default ~/.tropero); settings live in its config.json
  TROPERO_PASEO_PASSWORD  Password of the Paseo daemon, when it has one
  Settings can also come from the environment; "tropero config" names the variable for each one that can.

```
<!-- usage:end -->

## Where each command is explained

| Commands | Page |
| --- | --- |
| `serve`, `status --json`, `version`, upgrading | [operations.md](operations.md) |
| `audit` | [operations.md](operations.md#tracing-one-piece-of-work) |
| `lead`, `status`, `stats`, `intent`, `call`, `stop`, `budget`, `renew` | [usage.md](usage.md) |
| `inbox`, `answer`, `approve`, `deny` | [inbox.md](inbox.md) |
| `definitions`, `trust`, `untrust` | [definitions.md](definitions.md) |
| `manager`, `chief`, `close`, `status --environment`, `prepare` | [supervision.md](supervision.md) |
| `halt`, `resume` | [halting.md](halting.md) |
| The work a Manager gives | [manager-work.md](manager-work.md) |
| `config` | [configuration.md](configuration.md) |
| `room` | [rooms.md](rooms.md) |
| `trigger` | [triggers.md](triggers.md) |
| `plugin path` | [plugin.md](plugin.md) |
