---
name: tropero-split-lanes
description: Split one piece of work across several agents that change files at the same time. Load this before delegating two or more agents that edit, so their lanes, their shared contract and the final check are decided first.
---

# Splitting work into lanes

Use this when the work has parts that can be built at the same time and each
part is large enough to be worth explaining to a new agent. If the parts depend
on each other step by step, give the whole thing to one agent: splitting it
makes it slower and worse.

Agents working in parallel cannot see each other. Whatever two of them must
agree on has to be decided before either starts.

1. **Write the plan down first**, before you delegate anything: in your reply
   if you are talking to the user, otherwise in your working notes for the
   report you owe. One line per lane: what it delivers, the paths it may
   change, and how you will know it is done. Add one line for what joins the
   lanes together and who checks the whole. If you cannot write a lane's line,
   that lane is not ready to delegate.
2. **Decide the contract.** Where two lanes meet (a function signature, a file
   format, a route, a table), fix the exact names and shapes yourself. If the
   contract is longer than a few lines and you can write files, put it in a file
   and pass that file in `files` to every lane that depends on it; otherwise put
   the same text in each task. Lanes that receive different wordings of the contract will build
   different things.
3. **Give each lane its own paths** in `writes`. tropero refuses a lane that
   overlaps one still running, so shared files (a lockfile, an index, a route
   table) belong to exactly one lane, or to a last step after the others
   finish. An agent that finds it needs a file outside its lane will ask you:
   answer with `reply_agent`, and pass the new lane in `writes` if you agree.
4. **Delegate all lanes in one turn**, then end your turn. Results arrive as
   messages.
5. **Check the whole, not the parts.** Each lane reports on its own criteria,
   and each can be right while the result does not fit together. When all lanes
   have reported, delegate one `validator` with the plan from step 1 and the
   contract, and criteria about the joined result: it builds, the lanes call
   each other as the contract says, the user's request is met end to end.
6. **Report by lane.** For each line of the plan, say what was delivered, what
   the check found, and what is still open.

Three or four lanes is usually the most that pays off. More lanes mean more
contracts, and each contract is a place for the lanes to drift apart.
