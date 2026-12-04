# Engineering lessons

Read this before you change the code or the tests. Each lesson is a rule and one case from this project that paid for it.

How to run the suites is in [testing.md](testing.md). Facts about Paseo are in [paseo-notes.md](paseo-notes.md).

## Testing against real Paseo

**A new path to the host needs a case on real Paseo.** The fake host cannot reproduce real timing.
Example: Pi asks for its tool list about 50 ms after its process starts, before tropero has written the session row. A record that needed that row was silently dropped. Only the real suite showed it.

**Touch the host adapter, run the whole host contract on real Paseo at once.**
Example: a fix for agents in a different directory moved every agent into a new workspace. Stopping a parent then no longer stopped its child. One real case caught it.

**A release statement rests on one full real run on one commit.** Results stitched from several commits prove nothing about the last one.

**When a real case is red, read the session's transcript before deciding anything.**
Red once with a wrong model call in the transcript is a model slip: write it down and run again. Red twice for the same reason is a bug in the code or in the test.
Example: the Chief suite was red twice. The real Chief had refused correctly: the test had put its repository under a directory whose name starts with a dot, which `prepare_repository` refuses.

**A red run is data to trace, not something to repeat until it is green.**
Example: one final run had five red cases with five causes. None was in the product. Three came from two suites sharing a daemon while one of them restarted it.

**Give each possible answer its own marker.**
Example: the first measurement of "does the client reload its tool list between turns" reached the wrong conclusion, because the check matched a word present in both answers. With two distinct codes the answer was clear: neither Claude Code nor Pi reloads (D66).

**Keep real cases deterministic: a passive Lead, and tools called with `tropero call`.**
A real Lead that only answers `NOTED` to system messages is far more stable than one that decides for itself. The few cases that need a deciding model say so in their names.

**Assert what the host decides, not the model's wording.**
Example: agents told "report exactly X" added evidence anyway. Tests require that the report contains X, not that it equals X.

**Measure what "everyone knows" about the host before a safety command relies on it.**
Example: `tropero halt` relied on "a message queued after a cancelled turn does not open a new turn". It was measured late. It is now a host contract case on both providers and on the fake host.

**Real suites are not part of `npm run check`, so they drift.** When you change the shape of an answer of the daemon, search `packages/*/contract/` for it before you commit.

**Keep real test trees out of temporary directories.** The reason is in [testing.md](testing.md#the-real-paseo-suite).

**Keep test processes apart.** One `clientId` per test process (two with the same id overwrite each other's routes). One real suite at a time per test daemon. Do not edit `orchestrator`, `ledger` or `cli` while a real suite runs: the daemon is started from source for each case.

## Flaky tests and time

**Count working time as a sum of steps, not as the gap between two timestamps.** Machines sleep.
Example: a task's time limit first counted the hours the machine slept. Now each step between two checks counts for at most `limits.activeStepMaxSeconds`, so a night of sleep counts as 5 minutes.

**Four green runs do not prove a flake is gone.** At a 25% failure rate, four greens in a row happen 32% of the time. Run at least twelve.

**To reproduce a timing case, run eight copies of it in parallel.**
Example: under a machine twice as slow, three cases failed. Each was traced and fixed, then run 8 to 10 times in parallel under the same load.

**Run `npm run check` on an idle machine, and on the exact commit you push.** Some cases pass alone and fail under the load of a real suite.

**Build the situation; do not wait for luck.** A seeded long run still depends on machine speed.
Example: "an event came back to the person" relied on a random close landing inside a 20 ms turn. The case now opens a Manager with a long first turn and closes it at once.

**The fake host writes an agent's words when the turn ends, and a turn lasts 20 ms.** Anything that must happen in the middle of a turn is built with `[[sleep:N]]` in the text.

**Fake sleeps leak.** `[[sleep:N]]` is read from the user's words too, and tropero copies those words into every brief (D24). So an agent inherits its Lead's long turn. Keep fake sleeps well shorter than the deadline of the wait.

**Two fake machines have two clocks.** A case about "how long has the other side been silent" advances both.

**Wait for background work explicitly.** After a task moves to the background, await `settled()` before asserting on the ledger. For something in a transcript, also wait for the receipt: a message marked sent may not be in a turn yet.

**Do not look for a just-delegated agent among open sessions.** It may have reported and closed already. Wait for its result instead.
Still open: the contract suites of `packages/cli` still do this in many places. If one is red with "timed out waiting for … to delegate", read the ledger first.

**Write down an unexplained flake with what was ruled out.** The next person starts from there, not from zero.

## Fake host and real host

**The fake host must do what the real host does to other sessions.**
Example: `tropero renew` once killed every running agent of a Lead. Paseo stops all sessions whose parent is a stopped session; the fake host did not. Now renewal detaches the agents first (D54), the fake host cascades like Paseo, and the host contract has a case for it.

**Add each host behaviour you rely on to the host contract first, and run it on both hosts.** The contract is `packages/host/src/contract.ts`; `packages/host/README.md` explains how to run it.

**Real runs show wording bugs the fake host cannot.**
Example: an agent in the middle of a tree read the user's words, which were addressed to the Lead, as addressed to itself. It saw a contradiction with its own brief and stopped to ask. The brief now says who the user was talking to.

## Crash safety

**Every command tropero runs needs three ways to stop: a timeout, a cancellation, and tropero dying.** Without the third, a restart runs on top of the previous run (D96).

**Write the intent before each step, so a restart finishes the job exactly once.**
Example: `prepare_repository` records the temporary directory before the clone, and the commit before the rename. After a crash, if the target is already that repository, only the outcome is recorded.

**Keep state in one place.** The halt flag is on the seat's row in the ledger. Every check reads it again; no copy in memory can drift.

**Check a condition where each new thing comes into being, not once at the start.**
Example: "is this seat halted?" is asked again in the transaction that writes a new seat, before an agent gets its slot, and when a seat moves to a new host session.

**The order of the layers is part of the design.** The runtime sends the outbox again before the orchestrator has looked at the session. A rule that says "do not send this yet" must sit where the outbox can ask it (D55).

**`wake()` asks for an ordinary pass; a message for one session needs `touch(id)`.** Two bugs of the form "the message does not go until the next sweep" came from mixing these.

**Do not wait for recovery inside the main loop.** The loop holds the queue that stopping an agent also needs. Waiting there is a deadlock.

**An event that arrives before anyone listens is lost.**
Example: a cancellation that arrived while a gate's log file was being opened was missed, and the gate ran until its timeout.

**A signature covers only what was signed.**
Example: the same webhook body under a new delivery id passed every signature check. Events are now also de-duplicated by the hash of the signed body (D118).

**What a person approves must be what the person read.**
Example: an approval listed one file that would be lost. An agent then wrote more files in that worktree. The approval would have deleted them all. Now an item never changes; a changed situation withdraws it and makes a new one (D95).

**A first start that fails exits; it is not retried.** A configuration error does not fix itself, and a retry loop hides it (D127).

## Text sent to agents

The rules are in [design-background.md](design-background.md). These are the cases behind them.

**Review wording separately from logic.** A wording review found two design holes the code review missed: a delegation could get around a prohibition (D42), and a spoken "yes" could widen a lane (D43).

**Any text that passed through an agent is quoted before tropero repeats it.** That includes names an agent chose, file names from Git (D97), and Git's own output.
Example: a report containing a closing tag followed by a line starting with `[tropero]` could forge a system message.

**Your words, copied to every agent, can be obeyed by the wrong agent.**
Example: "when a system message arrives, only answer NOTED" was meant for the Lead. An agent obeyed it three turns in a row and failed without a report (B21).

**The next step named in a refusal must be something that role may do.**
Example: a refusal told the Chief "choose another path". Choosing a path is your decision, not the Chief's.

**Put an instruction where it is needed, not in every turn.**
Example: how to handle mail is written in the message that carries the mail. A Lead with no supervisor pays nothing for it.

## Reviews

**Every accepted finding gets a test that is red on the old code.** Build the old code in a separate worktree and run the new test there.
Example: two of eight fixes in one round were wrong on the first attempt. Only the tests showed it.

**Review the fixes too.** A second pass over the fixes of one round found 12 more problems.
Example: a fix dropped a partial index, which turned a sweep into a full table scan.

**Bugs gather where two correct features meet.** Give reviewers such pairs by name: stop and delegate, approve and expire, daily limit and running work.
Example: a whole-project review found three major bugs, all between halting and a feature built later.

**Check a reviewer's claim against the real host.** Some are right, some are half right.

## The ledger

**Measure a migration on a large ledger when you write it.**
Example: one migration took 205 s for 32 800 sessions. With an index suited to walking down the tree it took 0.3 s.

**A copy of the ledger must include the `-wal` file.** A measurement once counted half the tasks because it copied only the main file.

**Before naming a table, search `schema.ts` for the name.**

**Long simulated runs are what find growth without limit.**
Example: the 44-day run showed that the text of approval items was the only thing still growing. It is now removed after `retention.days`, and the row stays (D64).

## Git

**Do not chain the test run and the commit through a pipe.** A pipe's exit code is its last command's. A commit once went in on a red suite. Write the result to a file, read the `fail` line, then commit.

**Resolve symlinks before comparing paths.** On macOS `/tmp` is `/private/tmp`, and "same project" is a path comparison.

**Remove worktrees of one repository one at a time.** Two removals in parallel break `git worktree list` about once in 1 500.

**"Absent" is what Git says with exit code 1.** Any other failure is an error, not "the commit does not exist".

**`git clone` and `git ls-remote` read your configuration differently.** `clone` applies your `includeIf "gitdir:…"` rules for the place the repository will live. So, to show the URL a clone will really use, tropero makes an empty repository next to the target before asking you.

**A fast-forward of a checked-out branch is not compare-and-set.** If you move the branch back in the same milliseconds, your move can be lost. Accepted as B23.

## Scope

**No mechanism for a problem that was not measured.**
Example: no stop hook for reminding agents to report. Reminders measured in the real suites: 0 when this was decided, about 1 in 54 tasks later.

**A rule written only in a document gets broken quietly.** Make it a test.
Example: "split `orchestrator.ts` above 3 000 lines" was a sentence. The file grew far past it. See [ROADMAP.md](../ROADMAP.md).

**Before a release, prefer a known small defect to a new untested path.**
Example: B44: a hard kill while tropero asks the server about a repository can leave a folder with an empty repository beside the target. Cleaning it would mean deleting by name pattern in your directory.

**An accepted defect is written down with the condition for looking again.** They are in [SPEC.md](../SPEC.md), section 8.

**Say plainly what was not tested.** [SPEC.md](../SPEC.md), section 7, ends with that list.
