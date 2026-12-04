# Work a Manager gives to Leads

In a Git repository a Manager can divide your request and give each part to a Lead of its own. Each Lead works on its own branch, tropero checks the branch with your commands, and the Manager decides what is integrated.

It needs Git 2.38 or newer; `tropero status` says so when it is missing.

## The flow

```text
you ──request──▶ Manager ──delegate_work──▶ Lead (own worktree, own branch)
                                              │ plans, runs its agents, commits
                                              ▼
                                         submit_work
                                              ▼
                 tropero checks: lane ─▶ joins target ─▶ your gates
                        │ fails: back to the Lead with the reason
                        ▼ passes
                 Manager reads the report ──integrate_branch──▶ target branch moves
```

1. **`delegate_work`** opens a Lead in a worktree of its own, on a new branch `tropero/<lead>-<title>`. The branch starts from the branch checked out in the Manager's directory; that one is the *target*, where the finished work goes.
   - The Lead's first message carries what you said to the Manager, word for word, then the Manager's part: goal, acceptance criteria, limits, and the paths the Lead may change (D70).
   - It is refused while you have said nothing to the Manager.
   - A project has at most `limits.maxOpenAssignments` pieces of work open at once.
2. **The Lead works** as any Lead does. The limits of its assignment go into every task it delegates, and no agent below it can be given files outside the Manager's paths (D92).
3. **`submit_work`** hands the branch in. tropero checks it itself (D75):
   - it changes only files the Lead may change;
   - it joins the target branch;
   - your gates pass on the very commit that would become the target branch.

   A branch that fails goes back to the Lead with the reason and the output of the gate that failed.
4. **The Manager decides.** A branch that passes is reported to the Manager. The report keeps what tropero measured apart from what the Lead claims. The Manager integrates with `integrate_branch`, naming the exact commit.
5. **tropero moves the target branch** and records that the Lead's commit is an ancestor of it. Nothing is pushed: publishing is yours.

`stop_lead` stops a Lead's agents and its turn. `end_work` closes the Lead and removes its worktree; so does `tropero close lead-2`.

## What the Manager hears

Only what needs a decision (D76):

- a branch that passed;
- work that did not start;
- a Lead that sits idle with unfinished work (`limits.idleReportSeconds`);
- a Lead whose branch keeps being sent back (`limits.submitMaxReturns` times in a row).

`tropero status` lists each piece of work per project, with its Lead, its branch and where its latest submission stands.

Closing the Manager leaves the work with the project. The reports wait for the next Manager you open there, which is told what is standing (D89).

## Gates

A gate is a command of yours that a branch must pass. Declare gates in `.tropero/project.json`, committed in the repository:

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

| Key | Meaning | Default |
| --- | --- | --- |
| `gates[].run` | One shell command, run at the root of the commit under test. Exit code 0 passes. | |
| `gates[].required` | `true`: a failure sends the branch back. `false`: the failure is only reported. | `true` |
| `gates[].timeoutSeconds` | Time limit, up to 3600. | 600 |
| `gates[].retries` | 0 to 2. Runs a failed gate again on the same commit; one that then passes is recorded as flaky. | 0 |
| `integration.mode` | `ff`: the target branch only fast-forwards; if it moved since the Lead started, the branch goes back to be rebased. `merge`: tropero builds the merge commit and runs the gates on it. | `ff` |
| `integration.approval` | `manager`, or `human`: every integration waits for you. | `manager` |
| `worktree.setup` | Runs once in each new worktree of a Lead, before the Lead starts. | |
| `worktree.rebuildable` | Ignored paths that can be deleted without loss. | |

Rules that protect the gates (D74):

- **They belong to you.** tropero reads the file from the target branch, never from the branch under test. An agent that edits the file on its own branch does not change the gates that judge that branch. A branch that changes anything under `.tropero/` is integrated only after you approve it.
- **They run only in a trusted project.** `tropero trust` covers the repository and all of its worktrees. Without it no command of the file runs, and every report says so.
- **The exit code decides**, at the moment the command exits. Whatever the command started and left running is stopped then, and also when the time limit passes, when the work is called off, and when tropero itself is killed (D96).
- **An error is not a failure.** A command that cannot be given a log file is recorded as an error, not as a failure of the branch.

A project with no gates can still be worked on this way. Every report then says that no command of yours has run on the work.

## What needs you

Two kinds of items reach `tropero inbox` from this flow. How to decide them is in [inbox.md](inbox.md#approvals).

- **Removing a worktree that would lose something.** tropero removes a worktree on its own only when nothing would be lost: no file is modified or untracked, ignored files lie only under `worktree.rebuildable`, and its commits are in the target branch or saved under `refs/tropero/kept/<name>` (D72). Otherwise the item lists exactly what would be lost.
- **An integration that needs you**: the project asks for `human` approval, the branch changes `.tropero/`, or the target branch is checked out somewhere with uncommitted changes.
