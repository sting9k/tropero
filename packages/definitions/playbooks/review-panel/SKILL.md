---
name: tropero-review-panel
description: Have several read-only agents review the same change, each looking for a different kind of problem. Load this for a change that is large or important enough that one reviewer would miss things.
---

# Review panel

Use this for a change that is large, touches several concerns at once, or will
be hard to undo. For an ordinary change one `reviewer` is enough, and for a
small one you can read the changed files yourself.

Several reviewers given the same instruction find the same things. The panel is
worth its cost only when each member looks for something different.

1. **Name the change precisely**: the diff range, the branch, or the list of
   files. Every reviewer must look at the same thing.
2. **Choose two to four lenses** that fit this change. Examples: correctness
   and missed cases; whether the change does what the user asked, no less and no
   more; security and data handling; whether the tests would fail if the change
   were wrong. Do not add a lens just to fill the panel.
3. **Delegate one `reviewer` per lens, all in one turn.** Each task states the
   change, the one lens, and that findings need an exact location and the
   evidence for them. Give all of them the original task text, so they can
   judge the change against what was asked; tropero attaches the user's own
   messages. Reviewers are read-only and need no lane.
4. **Merge the findings yourself.** Drop duplicates. A finding is a claim, not
   a fact: before you act on one that would cost real work, check it, either by
   reading the code at the location given or by asking a `validator` to
   reproduce it. Findings that two lenses reached independently are more likely
   to be real, but are still not proven.
5. **Decide and report**: which findings you confirmed, which you rejected and
   why, and which you could not settle. Send confirmed findings to
   the agent that made the change with `resume_agent`, passing the reviewers'
   result refs in `files`.

"No findings" from every lens means the reviewers found nothing, not that the
change is correct. Say which lenses were used when you report it.
