---
name: tropero-best-of-n
description: Get several independent attempts at the same problem and keep the one that passes a test decided in advance. Load this for a problem with a clear pass/fail check and more than one plausible approach.
---

# Best of N

Use this when a problem has a check that can be decided before anyone starts (a
test suite, a benchmark, a list of cases with expected answers) and there is
more than one reasonable way to attack it. Without such a check there is no way
to pick a winner except taste, and one careful attempt is the better use of the
budget.

Attempts are worth comparing only if they are independent: different approach,
or a different model, and none of them sees another's work.

1. **Write the check first** and state it in your reply or report: the exact command or
   the exact cases, and what counts as passing. Decide now how ties are broken
   (for example: fewest changed lines, then fastest). Do not change the check
   after you have seen the attempts.
2. **Keep the attempts apart.** Agents that change the same files cannot run at
   the same time in one working directory. Use this playbook for work whose
   output is an answer, a plan or a design, or give each attempt its own
   directory in `writes` (for example `attempts/a`, `attempts/b`). Several
   attempts at the same source files need a worktree each: when `delegate_agent`
   has a `candidates` parameter, use that for them instead of this playbook;
   without it, do not run several attempts at the same source files.
3. **Delegate two or three attempts in one turn.** Give each the same goal and
   the same acceptance criteria, built from the check. Make them differ on
   purpose: state a different approach in each task, or use a different `model`
   for each.
4. **Run the check on every attempt, the same way,** with one `validator`, or
   yourself if you can run commands. Do not pick a winner from what the attempts say about themselves.
5. **Keep one, and say why**: which attempt passed, on what
   evidence, and what the others got wrong. If none passes, report that; do not
   merge pieces of failed attempts into a new one without checking it again.

More than three attempts rarely changes the outcome and always changes the
cost.
