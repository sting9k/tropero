# What waits for you

`tropero inbox` is the one list of everything that needs you (D39, D48). Each entry says what is to be decided, what tropero already did, and the command to type next.

```bash
tropero inbox          # what is yours to decide now
tropero inbox --all    # also the questions and alerts still with the agents' owners
```

What can be in it:

| Entry | Where it comes from |
| --- | --- |
| A question or an alert | An agent's question that nobody above it answered; a [health alert](#health-alerts-and-task-limits) that reached you |
| A question of a Manager or the Chief | Its `ask_user` tool |
| A tree near or at its token limit, or the daily limit | [usage.md](usage.md#the-token-limit-of-a-tree) |
| A Lead whose session should be renewed | [usage.md](usage.md#giving-a-seat-a-fresh-session) |
| An approval | Removing a worktree that would lose something, an integration, a repository, a halt, an event of a trigger |

## Questions nobody answers

An agent that asks its owner a question is paused until it gets an answer. tropero never cancels the question on its own, and never lets it go silent (D19):

| After | What happens |
| --- | --- |
| 5 minutes, then 10 more | The question is delivered to the owner again, as a reminder. |
| Every 30 minutes | It moves one level up: the owner's owner is told, and is asked to push its own agent. It cannot answer in the owner's place. |
| No level left | It is yours, and it is in `tropero inbox`. |

The waits are `limits.questionRemindAfterSeconds` and `limits.questionEscalateAfterSeconds`.

Answer a question at any time, without waiting for it to reach you:

```bash
tropero answer scout-1 "Compare against main."
```

## Questions from a Manager or the Chief

A Manager or the Chief that needs your decision, in a turn you did not start, asks with `ask_user` instead of writing it where you may not look (D104). Answer either way:

```bash
tropero answer manager-1 "Ship the smaller change first."
```

or say your answer to that session in the Paseo app.

- Either way the entry closes, together with every other question that session had open, and your words go, unchanged, with any work the session gives afterwards.
- Whatever you say to that session closes its questions, also when it is about something else. The session knows this, and asks again if a question is still undecided. Words typed for another command (`tropero call`, the reason of a `deny`) do not close a question.
- A question is not recorded when tropero cannot read the conversation, or when the session is closed or halted at that moment.
- A session may have `limits.askMaxOpen` questions open at a time.

## Approvals

Some things tropero does only after you say yes (D73, D103):

```bash
tropero approve 3
tropero approve 3 tropero/lead-2-retry-the-login    # an approval that deletes files needs the branch name typed again, or --yes
tropero deny 3 "Not this week."
```

No tool of any agent can decide an item.

- **An item never changes after it is written** (D95). When what it would do has changed, for example a removal would now delete other files, the item is withdrawn and a new one, with a new number, says what is true now. You are told again.
- **tropero looks once more when you approve.** If the facts are no longer the ones you read, nothing is done and the answer says why.
- **A denied removal leaves everything.** The directory and the branch stay, and tropero leaves them alone.
- **A denied integration** goes back to the Lead as `declined`.
- **An integration item names the Lead's commit**, and that commit is what you approve. If the target branch moves before tropero has integrated it, tropero runs the gates on the same commit again, on the new target branch, and integrates it once they pass, without asking twice. A new commit of the Lead is a new submission and a new item (D94).
- **Slow work.** When approved work takes more than a few seconds, `tropero approve` returns while it runs; `tropero approve <n>` again prints the outcome once there is one. Approved work that a restart interrupted is finished when tropero next starts.

What a session asks you to approve follows the same rules whatever it asks for:

- The request rests on something you told that session. It is refused before you have asked the session for anything.
- It lapses after `limits.approvalExpireHours` without a decision, and the session is told.
- A session cannot ask twice for what is still waiting, and has at most `limits.approvalMaxOpen` requests open.
- It cannot ask again for what you refused until you tell it something new. The reason you typed with `deny` reaches the session as your words, but does not count as something new.
- Closing the session withdraws what it asked for.

## Health alerts and task limits

tropero watches every agent and tells its owner; it never repairs anything by itself (D28). An alert that stays open climbs the same ladder as a question, so it can reach you.

| Alert | What it means | What you can do |
| --- | --- | --- |
| `stalled` | The agent runs but has shown no new step for `limits.stalledAfterSeconds`. It may be inside one long command. | Look with `tropero status`; `tropero stop <agent>` if it is stuck. |
| `repeating` | The agent called the same tropero tool with the same input `limits.repeatAlertAt` times and got the same answer. Closes when its turn ends. | Steer it with `steer_agent` through `tropero call`, or stop it. |
| `untracked_agent` | The agent started a session outside tropero. That session counts towards no limit and holds no lane; Paseo stops it with the agent. | Ask the agent what it is for, or stop the agent. |
| `guidance_lost` | Guidance sent with `steer_agent` did not arrive. The agent goes on without it. | Send it again if it still applies. |

Each task also has limits: `limits.taskMaxTurns`, `limits.taskMaxTokens` and `limits.taskMaxWallSeconds`. At a limit the agent is stopped and its owner gets one failed result, `budget_exceeded`, naming the limit. After an agent's context is compacted, tropero sends it the assignment again by itself; nothing waits for you.

## How you are told

Whatever enters the list is brought to you at once, and again while it stays there:

- a `needs you:` line in the daemon log;
- the notify command, if you set one;
- a count in `tropero status`.

The repeats come after 30 minutes (`limits.humanRepeatSeconds`), then after twice as long each time (1, 2, 4, 8, 16 hours), and from then on once a day. Each entry keeps its own count. A restart of the daemon does not repeat calls already made, and an entry that leaves the list is not mentioned again.

### The notify command

Give `serve` a shell command. It runs at each of those calls:

```bash
tropero serve --notify "osascript -e 'display notification (system attribute \"TROPERO_TEXT\") with title (system attribute \"TROPERO_WHAT\")'"
```

| Variable | Content |
| --- | --- |
| `TROPERO_EVENT` | `question`, `alert`, `budget`, `renew`, `approval`, `ask` or `trigger` |
| `TROPERO_SUBJECT` | Which kind of alert, budget or renew entry it is |
| `TROPERO_SESSION`, `TROPERO_TREE`, `TROPERO_OWNER` | The session concerned, its tree, its owner |
| `TROPERO_TITLE`, `TROPERO_WHAT`, `TROPERO_TEXT` | The task's title, a short headline, the full text |
| `TROPERO_NEXT` | The command to type next |
| `TROPERO_WAITING_SECONDS` | How long the entry has waited |
