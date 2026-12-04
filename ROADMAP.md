# Roadmap

What is ahead, and what is owed. What tropero does today is in [SPEC.md](SPEC.md).

The version is `1.0.0-rc.1`. Nothing is published.

## Before 1.0

1. **Look at the plugin's two screens in the Paseo app.** They are tested through the plugin's server half only.
2. **Use a Lead for some days, then read `tropero stats` and `tropero audit`.** The share of tokens spent on coordination was measured with passive Leads, so it is a floor.
3. **One full real run on one commit.** The last run on Paseo 0.18.2 was spread over two commits.
4. **Repeat the three-hour real run.** The last one predates the final review fixes.
5. **Decide about Paseo 0.19.1.** It passes every real suite. Neither the floor nor the SDK version was raised.
6. **Read the provider's terms in full** before writing anything that tells other people how to run agents unattended.

The complete list of what is not verified is at the end of [SPEC.md](SPEC.md), section 7.

## First work after 1.0

**Split `packages/orchestrator/src/orchestrator.ts`.** It has 3 940 lines; the rule was 3 000. Do this before any feature that touches the main class. In four steps, each with both suites green:

1. Decide which object owns the `exclusive` queue and the `starting` set.
2. Move renewing and retiring a seat out (about 230 lines).
3. Move opening a seat out.
4. Move the question ladder out.

Then add a test that fails above the line limit, so the rule is no longer only a sentence.

## Open debts

| What is owed | What would pay it |
| --- | --- |
| Codex is out of scope (D13). | Add the provider to the capability table of `host-paseo`, run the real suites with a Codex model, map its sandbox modes to tool groups, add a room. |
| Pi cannot limit its built-in tools for one session. So tool groups are dropped on Pi with a notice, and an `orchestrate` Lead or a supervising session on Pi is refused (D31). | Paseo offering tools per session for Pi through the SDK. |
| The daemon cannot ask Paseo which features it has. | At the first use of a feature newer than the floor, turn the SDK's "update the host" error into `host_unsupported`. |
| After `tropero renew`, a Lead's agents show at the top level in the Paseo app. `tropero status` shows the right tree. | The plugin drawing the tree from tropero's records. |
| `systemPromptMode: replace` does nothing: Paseo only appends. | Paseo allowing a replaced system prompt. |
| Continuing an agent that was archived long ago is not measured. | A real case with an old archived session. |
| Borrowing the Claude login is not tested on Linux. `tropero room login claude` always works. | A run on Linux. |
| Pressing Ctrl-C twice on `tropero serve` is only checked by hand. | A test that sends two interrupts to the supervisor. |
| A write lane in a shared directory is a claim, not a measurement (D27). Only agents with their own worktree are measured (D78). | No fix is planned. |
| An agent's worktree with leftover files needs your approval one by one (D72). | If this is frequent: keep a snapshot under a ref, with a size limit, and remove without asking. |
| No test suite checks how prompts change behaviour. | A decision rule written first, and a token budget of its own. |
| All triggers share one lane of work (D118). | One lane per project. |
| No test that a refused trigger body is not kept in memory. | Memory figures of the daemon on request. |
| The contract suites look for a just-delegated agent among open sessions in 48 places. An agent can finish first. | Wait for the result instead, as the `operator` suite does. |
| No test upgrades a ledger from the version before the last index change. | A saved ledger of that version. |

Accepted defects, each with the condition for looking again, are in [SPEC.md](SPEC.md), section 8.

## Not planned

What tropero deliberately does not do is in [SPEC.md](SPEC.md), section 6.
