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
   - The Lead's first message carries the newest part of what you said to the Manager, word for word, then the Manager's part: goal, acceptance criteria, limits, and the paths the Lead may change (D70, D86). The rest of your words is in the Lead's record, readable with `read_evidence`.
   - It is refused while you have said nothing to the Manager, and when the Manager's directory is on no branch (a detached HEAD) or its branch has no commit.
   - A project has at most `limits.maxOpenAssignments` pieces of work open at once.
2. **The Lead works** as any Lead does. The limits of its assignment go into every task it delegates, and no agent below it can be given files outside the Manager's paths (D92).
3. **`submit_work`** hands the branch in; a worktree with uncommitted files is refused at once. tropero checks the branch itself (D75, D87):
   - it changes only files the Lead may change;
   - it joins the target branch;
   - your gates pass on the very commit that would become the target branch.

   A branch that fails goes back to the Lead with the reason (`out_of_lane`, `base_moved`, `conflict`, `gate_failed`, `branch_moved`), the output of the gate that failed, and the gates that did not run. A new submission replaces one that is still waiting to be checked, and is refused while one is being integrated.
4. **The Manager decides.** A branch that passes is reported to the Manager. The report keeps what tropero measured apart from what the Lead claims. The Manager integrates with `integrate_branch`, naming the exact commit.
5. **tropero moves the target branch** and records that the Lead's commit is an ancestor of it. Nothing is pushed: publishing is yours.

`stop_lead` stops a Lead's agents and its turn. `end_work` closes the Lead and removes its worktree; so does `tropero close lead-2`.

## What the Manager hears

Only what needs a decision (D76, D87, D88):

- `ready`: a branch passed and waits for `integrate_branch`;
- `integrated` or `decision_void`: how a decision turned out, when it finished after the call returned;
- `returned_often`: a branch keeps being sent back (`limits.submitMaxReturns` times in a row);
- `blocked`: a submission only you can unblock, once per reason;
- `not_started`: work that did not start;
- `idle`: a Lead that sits idle with work not yet integrated (`limits.idleReportSeconds`);
- `budget`: the Lead's tree reached its token limit;
- `unwell`: the Lead's session is gone, keeps failing, or takes no message.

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
| `gates[].name` | Required. Lower-case letters, digits, `-` or `_`, at most 32 characters, unique in the file. | |
| `gates[].run` | One shell command, run at the root of the commit under test. Exit code 0 passes. | |
| `gates[].required` | `true`: a failure sends the branch back. `false`: the failure is only reported. | `true` |
| `gates[].timeoutSeconds` | Time limit, up to 3600. | 600 |
| `gates[].retries` | 0 to 2. Runs a failed gate again on the same commit; one that then passes is recorded as flaky. | 0 |
| `integration.mode` | `ff`: the target branch only fast-forwards; if it moved since the Lead started, the branch goes back to be rebased. `merge`: tropero builds the merge commit and runs the gates on it. | `ff` |
| `integration.approval` | `manager`, or `human`: every integration waits for you. | `manager` |
| `worktree.setup` | Runs once in each new worktree of a Lead, before the Lead starts; and in the gates worktree before the gates of each check, where a failure sends the branch back. | |
| `worktree.setupTimeoutSeconds` | Time limit of `setup`, 1 to 3600. | 600 |
| `worktree.rebuildable` | Ignored paths that can be deleted without loss, such as `node_modules/`. No wildcards. | |

An unknown key is an error; the Manager is told what is wrong with the file.

Rules that protect the gates (D74):

- **They belong to you.** tropero reads the file from the target branch, never from the branch under test. An agent that edits the file on its own branch does not change the gates that judge that branch. A branch that changes anything under `.tropero/` is integrated only after you approve it.
- **They run only in a trusted project.** `tropero trust` covers the repository and all of its worktrees. Without it no command of the file runs, and every report says so.
- **The exit code decides**, at the moment the command exits. Whatever the command started and left running is stopped then, and also when the time limit passes, when the work is called off, and when tropero itself is killed (D96). A process that left the group with `setsid` and closed its descriptors escapes. The outcome is `pass`, `fail`, `timed_out`, `error` or `flaky`.
- **An error is not a failure.** A command that cannot be given a log file is recorded as an error, not as a failure of the branch.
- **One worktree for all checks** (D87). Every check of a project runs in the same gates worktree, moved to the commit under test. Ignored files stay between runs, so a gate can pass on a stale build cache; clean it in the gate command if that matters.

A project with no gates can still be worked on this way. Every report then says that no command of yours has run on the work.

## What needs you

Two kinds of items reach `tropero inbox` from this flow. How to decide them is in [inbox.md](inbox.md#approvals).

- **Removing a worktree that would lose something.** tropero removes a worktree on its own only when nothing would be lost: no file is modified or untracked, ignored files lie only under `worktree.rebuildable`, and its commits are in the target branch or saved under `refs/tropero/kept/<name>` (D72). Otherwise the item lists exactly what would be lost.
- **An integration that needs you**: the project asks for `human` approval, the branch changes `.tropero/`, or the target branch is checked out somewhere with uncommitted changes. If you deny it, the branch goes back to the Lead as `declined`.
