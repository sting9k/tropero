---
name: tropero-maker-checker
description: Have one agent do a piece of work and a second, fresh agent check it before you rely on it. Load this when a change is risky, hard to undo, or the user asked for it to be verified.
---

# Maker and checker

Use this for one piece of work that matters enough to pay for twice: a change
that is risky, that other work will build on, or that the user asked to have
verified. For a small or easily reversed change, read the changed files yourself instead;
a second agent costs more than it saves.

The checker is useful only if it does not inherit the maker's conclusions. An
agent that reads "all tests pass" tends to agree with it.

1. **Delegate the work** to an agent that edits (`implementer` or `generalist`).
   Write acceptance criteria that someone else can check without asking the
   maker: a command and its expected output, a behaviour and where to see it.
   Give it a lane in `writes`.
2. **Read its result.** If it is `partial` or `not_done`, deal with what is
   missing first: continue the same agent with `resume_agent`, or delegate the
   rest. Do not send unfinished work to a checker.
3. **Delegate the check** to a `validator` (does it work?) or a `reviewer` (is
   it right?). Put the maker's task text and its acceptance criteria in the
   checker's `task`, and name the files or the diff to look at. Do not pass the
   maker's result ref and do not summarise what the maker said: the checker
   should find out for itself. The checker's own `acceptance` asks for evidence,
   for example "each criterion of the task is answered with a command that was
   run and its output".
4. **Compare.** Where the checker confirms a criterion with its own evidence,
   treat it as checked. Where it disagrees with the maker, or could not check,
   that is the open point: send it back to the maker with `resume_agent` and the
   checker's result ref in `files`, or decide it yourself.
5. **Report** what was checked and by which agent, and what was not
   checked. A check that found nothing is worth one sentence, not silence.

One round of fixes and one re-check is normal. If the second check still fails,
stop and report what the two agents disagree about instead of starting a
third round.
