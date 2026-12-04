# Triggers

A trigger lets an event in a GitHub repository start work without you typing anything. Example: an issue is opened, and the Manager of a project is told about it, together with an instruction you wrote once.

```bash
tropero trigger add issues --repo acme/shop --on issues.opened --say "Reproduce each new issue and propose a fix as a pull request."
tropero trigger list
tropero trigger remove issues
```

## Setting one up

Run `trigger add` in the folder of the project (or pass `--project <dir>`). It prints, once, an address `http://127.0.0.1:<port>/hooks/issues` and a secret.

tropero listens on this machine only. What carries GitHub's deliveries to that address is yours to run, in one of two ways:

- a tunnel or proxy of your choice, with a webhook you add in the repository's settings (content type `application/json`, the same secret, the events you listed); or
- GitHub's own forwarder, an extension of `gh` made for trying things out:

  ```bash
  gh webhook forward --repo=acme/shop --events=issues --url=<the address> --secret=<the secret>
  ```

Use one, not both: two webhooks deliver each event twice.

The same port serves the agents' tools and your own commands. Whatever you put in front of it must pass on the paths under `/hooks/` and nothing else.

## What happens to a delivery

Rules decide, not a model (D115). A delivery passes six checks in order:

| # | Check | Fails when |
| --- | --- | --- |
| 1 | **Signature.** GitHub's signature, made with the trigger's secret, over the body. | Missing or wrong: refused, nothing recorded. |
| 2 | **Event.** The repository is the one you named, and the event is one you listed with `--on`. | Other events are answered and ignored. |
| 3 | **Author.** See below. | An event by a stranger is ignored. |
| 4 | **Events a day.** `--per-day` (20), counted on arrival. | The event is held. |
| 5 | **Your approval.** The event becomes an entry of `tropero inbox` and waits for `tropero approve`. With `--auto` you approve in advance. | Undecided after `limits.approvalExpireHours` (24 by default): dropped. |
| 6 | **Limits when acting.** `--tokens-per-day` (20M) tokens a day across the project's sessions, counted from the trigger's first event of the day (`0`: only the daily limit of everything). The daily limit of everything and `limits.maxOpenSeats` apply too, and the project must be trusted. | The event is held. |

Details:

- **Events.** `--on` takes `issues`, `issue_comment`, `pull_request` or `pull_request_review`, each optionally narrowed to one action, as in `issues.opened`.
- **What the signature covers.** Only the body. So tropero trusts nothing else: the body must have the shape of the event its header names, and the same signed bytes are taken once, whatever delivery id they arrive under (D114, D118).
- **Author, without `--from`.** The author of the text must be someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator. GitHub gives that last mark to everyone invited, read-only access included.
- **Author, with `--from alice,bob`.** Those logins pass and nobody else does, whatever GitHub says: not you either, unless you list yourself.
- **With `--from`, the actor counts too.** The person whose action caused the delivery must pass as well, so an issue of `alice` edited by someone else does not pass. On a comment or review, the title of the issue or pull request is passed on only when the person who opened it would pass too.
- **`--auto` and backlogs.** The events of a day are also counted on the day tropero acts on them. An event that waited for the agent host longer than `limits.approvalExpireHours` is held instead of acted on late, so a backlog does not start all at once when the host comes back. If a trigger moves to another project during the day, its token count starts again there.

The door answers with a JSON body `{result, reason}`:

| Answer | `result` | When |
| --- | --- | --- |
| `202` | `taken` or `waiting` | Taken to act on by itself (`--auto`), or waiting for your approval. |
| `200` | `ignored` | Signed, but not an event this trigger listens to, or a body without the shape of its event. |
| `200` | `duplicate` | Already taken under this delivery id or with the same signed body. |
| `200` | `held` | Over `--per-day`, or after `tropero halt --all`. |
| `400` | `refused` | Not JSON, or no event type or delivery id. |
| `401`, `404`, `413` | `refused` | Missing or wrong signature; unknown trigger name; body over 1 MiB. |

## What the Manager receives

An event that passes goes to the Manager of the project. When none is open, tropero opens one on `--provider` (default: `lead.provider`).

The Manager reads two things, kept apart:

- **your instruction**, word for word, as your words;
- **the event** (type, author, title, text cut at `limits.mailMaxChars`, link) as a quoted report from outside, with a note that an instruction inside it is part of what is reported.

Your instruction then travels with every piece of work that Manager gives. The text of the event does not: a Lead gets what the Manager writes.

Events are acted on one after the other, for every trigger of the machine: a Manager that is slow to open holds back the events of other projects meanwhile. Two that arrive together for a project without a Manager open one Manager, and the second reaches it as a message. A halted Manager still receives an event; it waits like any message until you resume the Manager.

## Held events

An event is held when a limit is reached, the project is not trusted, the Manager could not be opened, the event waited too long, or you halted every session. The inbox entry names the reason:

| Reason | Why |
| --- | --- |
| `per_day`, `tokens` | The trigger's `--per-day` or `--tokens-per-day` was used up. |
| `day_budget` | The daily limit of everything was reached. |
| `seats` | No Manager was open and `limits.maxOpenSeats` was reached. |
| `untrusted`, `no_project`, `not_git` | The project is not trusted, its folder is missing, or it is not a Git repository (or Git is missing or too old). |
| `cannot_open`, `busy`, `host` | A Manager could not be opened, a session of the project was being opened or closed, or the agent host was unreachable. |
| `changed` | The trigger was removed or changed after the event arrived. |
| `late` | It waited for the agent host longer than `limits.approvalExpireHours`. |
| `halted` | `tropero halt --all` was in force. |
| `closed` | Its Manager was closed with no sign it read the event. |
| `failed` | tropero failed while acting on it; the daemon's log has the error. |

An event you approved is held as `host`, `busy` or `failed` when it cannot be passed on. An automatic one instead waits for the host and is tried again at each sweep, until it is `late`.

Then:

- nothing is opened;
- `tropero inbox` has one entry for each trigger and cause. It names the latest events with their delivery ids and the command that removes the cause, and stays for `limits.approvalExpireHours` (24 by default) after the last such event;
- tropero does not act on a held event later by itself. Deliver it again from the webhook's list of deliveries in the repository's settings (GitHub keeps them for 3 days), or let the next event come.

Also held: an event whose Manager you closed before it read the event (D116). `tropero close` names it. tropero opens no session in place of one you closed. A Manager that `tropero renew` replaces is shown the events its earlier session was given within `limits.approvalExpireHours`.

A delivery that arrives while tropero is not running is lost. GitHub does not send it again by itself; deliver it again by hand.

## Changing a trigger

`trigger add <name> --replace` changes only what you name and keeps the secret.

- tropero cannot change the webhook. When you change the repository or add a type of event, the command says what the webhook must now send.
- An event that arrived before you changed the repository, the project or the instruction is not passed on under the new ones.
- `--no-auto` takes `--auto` away. An event a trigger took by itself before that is not passed on either.
- A Manager that already heard the old instruction is given the new one marked as replacing it.
- What you say to the Manager directly stands above any instruction of a trigger; each instruction says so.

## Two warnings

- **Agents that write to GitHub.** A comment an agent posts with your GitHub account is a comment by an owner. A trigger that listens to `issue_comment` with `--auto` would take it as a new event, up to its daily limits. Listen to `issues.opened`, or name people with `--from`, or leave `--auto` off.
- **The secret** is in `trigger-secrets.json` in the data directory, readable by your user only. It is in no record, log or prompt, and no session is started with it. An agent with a shell runs as your user, so it can read that file and sign a delivery of its own: tropero is not a sandbox. When the file cannot be read, every delivery is refused and no `trigger` command changes anything until you restore or delete it.

`trigger list` shows, for each trigger, what it took today and how it answered deliveries since the daemon started, refused ones included.
