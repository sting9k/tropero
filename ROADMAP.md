# Roadmap

What is ahead, and what is owed. What tropero does today is in [SPEC.md](SPEC.md).

The version is `1.0.0-rc.1`. Nothing is published.

## Before 1.0

1. **Look at the plugin's screens on a phone, and on Paseo 0.18.2** (D128). They are built, tested through the plugin's server half, and looked at by hand in the web app of Paseo 0.19.1 on a desktop. Not built: interrupting an agent with a new task, the statistics and the audit trail of a session, and a list of models to pick from when opening a session.
2. **Use a Lead for some days, then read `tropero stats` and `tropero audit`.** The share of tokens spent on coordination was measured with passive Leads, so it is a floor.
3. **Run every real suite on the release commit**, on Paseo 0.18.2.
4. **Run the three-hour long run on the release commit** ([docs/testing.md](docs/testing.md#the-long-run)).
5. **Decide about Paseo 0.19.1.** It passes every real suite. Neither the floor nor the SDK version was raised.
6. **Read the provider's terms in full** before writing anything that tells other people how to run agents unattended.
7. **Run the Claude login borrow on Linux.** It blocks nothing: `tropero room login claude` always works.

The list of what is not verified is at the end of [SPEC.md](SPEC.md), section 7.

## First work after 1.0

**Split `packages/orchestrator/src/orchestrator.ts`.** It is far past the rule of 3 000 lines. Until it is split, no new tool body and no new rule goes into that file. Do this before any feature that touches the main class. In four steps, each with both suites green:

1. Decide which object owns the `exclusive` queue and the `starting` set. This comes first: without it, moving a part out only trades its lines for some thirty dependencies on the main class.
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
| After `tropero renew`, a Lead's agents show at the top level of Paseo's own session list. The plugin's tree screen and `tropero status` show the right tree. | Paseo letting a session's parent link be changed ([paseo-notes.md](docs/paseo-notes.md) entry 34). |
| `systemPromptMode: replace` does nothing: Paseo only appends. | Paseo allowing a replaced system prompt. |
| Continuing an agent that was archived long ago is not measured. | A real case with an old archived session. |
| Pressing Ctrl-C twice on `tropero serve` is only checked by hand. | A test that sends two interrupts to the supervisor. |
| A write lane in a shared directory is a claim, not a measurement (D27). Only agents with their own worktree are measured (D78). An agent with `shell` but no `edit` holds no lane, yet can still write files. | No fix is planned. |
| An agent's worktree with leftover files needs your approval one by one (D72). | If this is frequent: keep a snapshot under a ref, with a size limit, and remove without asking. |
| No test suite checks how prompts change behaviour. | A decision rule written first, and a token budget of its own. |
| All triggers share one lane of work (D118). | One lane per project. |
| No test that a refused trigger body is not kept in memory. | Memory figures of the daemon on request. |
| The contract suites look for a just-delegated agent among open sessions in many places. An agent can finish first. | Wait for the result instead, as the `operator` suite does. |
| No test upgrades a ledger from the version before the last index change. | A saved ledger of that version. |

Accepted defects, each with the condition for looking again, are in [SPEC.md](SPEC.md), section 8.

## Not planned

What tropero deliberately does not do is in [SPEC.md](SPEC.md), section 6.
