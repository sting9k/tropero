# Halting

`tropero stop` ends agents. `tropero halt` holds whole sessions still, and deletes nothing. Use it when work must not go on and you want to look first.

```bash
tropero halt manager-1     # that session and every session under it
tropero halt --staff       # every session under the Chief
tropero halt --all         # every session, the Chief included
tropero resume manager-1   # or: tropero resume --all
```

## What a halt does

- It cancels the turn each of those sessions is in.
- It stops their agents, from the innermost outwards. Each one is recorded as `canceled`, and what it had done is kept as a result.
- It stops the gate commands running for them.
- It keeps everything else: the sessions stay open, and so do their assignments, branches, worktrees and uncommitted files.

The command prints one line per session. When the agent host would not stop an agent or cancel a turn, the line says so and the command exits with 1. The sessions are halted all the same; running the command again stops what was left.

## While a session is halted

It shows as `halted` in `tropero status`, and nothing of tropero runs in it (D102):

- **Every tool call is refused**, read-only tools included, from it and from any agent still under it. If you type to it in the Paseo app its turn runs, but it can do nothing through tropero.
- **Nothing is sent to it.** Messages, results and reports are kept. A session that writes to it is told that the message waits until you resume it.
- **Its work stands still.** Its submission is not examined, a Manager cannot integrate or end its work, its candidates are not compared, and the worktrees of its finished agents are not removed.
- It cannot be renewed, and `tropero call` is refused for it. `tropero close` still works. A renewal whose handoff turn was running when the halt came is cancelled.
- A halted Lead is not reported to its Manager as idle, and `stop_lead` is refused for it.

Three things are not held:

- A Lead you open yourself under a halted Manager runs.
- A `worktree.setup` running for work of a halted Manager is cut, no Lead is opened, and the work is recorded as not started. Give it again after you resume.
- An integration that is running when its Lead is halted does not move the target branch. The decision stands, and tropero carries it out after you resume.

A supervisor that kept running is told when sessions under it are halted, so it neither waits blindly nor hands their work to another session. It is told again when they run.

## Resuming

Only you end a halt; no tool does.

`tropero resume manager-1` resumes that session and every halted session under it. Each one reads first that it was halted, when, and which of its agents were stopped; then everything that was kept for it, once.

## `--all` also holds what is not open yet

`tropero halt --all` works when no session is open, and holds the future too (D119): until `tropero resume --all`, no trigger with `--auto` opens a session or writes to one. Its events are held, and `tropero inbox` says so. An event you approve yourself still goes to its Manager.

Resuming sessions one by one does not lift this. `tropero resume --all` does.

## The Chief can ask for a halt

Its `stop_hierarchy` tool takes a scope (`target` with one session it supervises, `staff`, or `all`) and a reason, and puts an item in `tropero inbox`. Only you can let it happen.

You approve the scope, not the list printed in the item: whatever is in the scope when you approve is halted, a session opened since then included. The Chief cannot resume anything.

## Restarts

A halt outlives a restart of tropero. The sessions stay halted, and a halt that was interrupted is finished when tropero next starts.
