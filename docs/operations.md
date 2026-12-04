# Running tropero

How the daemon keeps running, what to watch, how to upgrade, and what tropero keeps on disk.

## The daemon

```bash
tropero serve
```

`serve` runs the daemon as a child process and restarts it when it dies unexpectedly, waiting longer after each quick failure (up to 30 seconds) (D20).

- **All state is in the ledger** (`~/.tropero/ledger.db`). A new process continues where the old one stopped: results are delivered once, a half-finished stop is finished, open questions stay open.
- **A failed first start is not retried.** It is a configuration error you need to see: wrong Paseo address, port taken, bad setting. `serve` exits with 78.
- **`serve --no-supervise`** runs the daemon directly, for use under a service manager of your own.
- **The daemon stops itself**, to be restarted clean, when it loses its lock on the ledger to another process, or when its memory passes `maxRssMb`.
- **Calls to Paseo time out** after 60 seconds instead of hanging.
- **The data directory is yours alone.** tropero creates it readable by your user only (D126).

## What to watch

```bash
tropero status --json
```

shows uptime, memory, and counters for the sizes of the daemon's internal tables. Among them `ledger.usedKb` is the space the ledger's rows take. Unlike the size of the file, it leaves out free pages and the write-ahead log, so it is the number to watch for growth.

`tropero inbox` is where everything that needs you ends up; see [inbox.md](inbox.md). Settings and environment variables are in [configuration.md](configuration.md).

## Requirements

- Node 24.2 or newer. tropero uses `node:sqlite`. From a clone it runs its TypeScript directly, with no build step.
- A Paseo daemon, 0.18.2 or newer, that tropero can reach, with Claude Code or Pi set up in it.
- Git 2.38 or newer, for everything that uses worktrees: the work a Manager gives, and `isolation: "worktree"` and `candidates` of `delegate_agent`. With an older Git these are off, and the daemon says so when it starts.

## Upgrading

1. **Stop the daemon**: Ctrl-C where `tropero serve` runs. Agents that are working keep working in Paseo. What they report while tropero is down is picked up when it is back.
2. **Install the new version**: build and install the package again, in an updated clone (see the [README](../README.md#install)).
3. **Start `tropero serve` again.** It brings the ledger to the new format by itself, one step at a time, each in a transaction. A step that would leave a broken reference is not applied; the daemon says so and does not start.
4. **If you use the plugin**, make Paseo compile it again: `paseo plugin reload tropero`. If `tropero plugin path` now prints another folder, run `paseo plugin remove tropero` and install it from there.

Things to know:

- **There is no way back.** An older tropero refuses to open a ledger a newer one has upgraded. To be able to return, copy `ledger.db` together with `ledger.db-wal` before step 2, while the daemon is stopped.
- **Commands check the version.** A `tropero` command refuses to talk to a daemon of another version and says so (D125).
- **Old sessions keep old tools.** A session opened before the upgrade keeps the tools it was created with until `tropero renew` gives it a fresh session.
- **Paseo upgrades independently.** tropero talks to it only through the public client SDK, and everything that knows about Paseo is in one package. What was measured on which version is in [paseo-notes.md](paseo-notes.md).

## What tropero keeps, and for how long

Bodies expire, rows stay (D64):

| What | Kept |
| --- | --- |
| The record of a task: who gave it to whom, its title, acceptance criteria, constraints and write lane, its status, what was claimed for each criterion, tokens and times | for good |
| The text of finished work: the task as written, the report, questions, notes and answers; messages between sessions that have been read; earlier records of your words; what an item of your inbox asked you to approve, once it is decided (what you decided, and why, stays) | `retention.days` (90; `0` keeps it for good) |
| The full output of each gate run and of each `worktree.setup` run, as files under `logs/` in tropero's directory | `retention.days`, the same |
| The text of `[tropero]` messages as they were sent | 7 days |
| A delivery a trigger took, held or put to you: its shortened event and what was done with it | 30 days; after that the same delivery would count as new |
| The identity of each message received from another machine (not its text) | for good, so that none is delivered twice |

Text is never dropped while something still needs it: an open task, a result that has not been delivered, a result that newer work attached or handed up, an unread message, the latest record of what you said to an open session, an item you have not decided or one you approved that tropero is still carrying out. Reading something whose text is gone says so, with the day it expired, and still shows what is kept.

## Tracing one piece of work

`tropero audit` traces one piece of work through those records, without asking any agent (D65):

```bash
tropero audit result:scout-3#12     # from your words down to that result
tropero audit implementer-2         # the latest task of an agent, and its earlier ones
tropero audit lead-1                # a session: its host sessions, your words, the tasks it gave, its messages
```

For a result it prints, level by level: your words that tropero passed down with the task, the messages its giver had read from other sessions before giving it, the task each owner wrote for its agent with the criteria, constraints and attachments, what was sent or asked during the task, the result with its claims, and whether it reached its owner. Your words go with every task, so they do not show who asked for one; tropero does not know whether a message led to a task, and says so. `--json` gives the same as data.
