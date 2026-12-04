# Manager and Chief

A Lead answers to you. When several Leads work at once, you can open sessions above them. This page says what those sessions are, what they can and cannot do, and how the Chief opens sessions and repositories for you.

```bash
tropero manager --provider claude/claude-sonnet-5-5 --cwd /path/to/project
tropero chief --provider claude/claude-sonnet-5-5
```

| Session | Supervises | How many |
| --- | --- | --- |
| Manager | The Leads of one project | One per project |
| Chief | The Managers, and the Leads of projects without a Manager | One |

A project is a Git repository with all of its worktrees, or a directory that is not in one (D57).

## Who supervises whom

Nobody assigns it. It follows from which sessions are open, at every moment (D58):

- Open a Manager, and the project's Leads come under it.
- Close it, and they come under the Chief, or under no one.

`tropero status` groups the sessions by project and shows who each one answers to.

## What a supervisor can do

A supervisor reads, and writes messages. It does not take over.

- It has no tool to change a file or run a command, so it needs a provider whose built-in tools can be limited (Claude Code).
- It cannot delegate to, stop, steer or answer for a Lead's agents.
- It reads tropero's records of the sessions under it with `list_staff`, `inspect_staff`, `read_staff_transcript` and `read_evidence`: your words to a Lead, what the Lead delegated, the results and what each one claims, and what is waiting. The session that is looked at notices nothing (D60).
- It writes down with `message_staff`. A session writes up with `message_supervisor`. See [messages.md](messages.md).
- When it needs your decision in a turn you did not start, it asks with `ask_user`. The question waits in `tropero inbox`; see [inbox.md](inbox.md).

A Manager in a Git repository can also give work to Leads of its own: see [manager-work.md](manager-work.md).

### Your words are never retold

Your instructions go to the session that carries them out. A supervisor you ask for work tells you which Lead fits, or, for the Chief, opens a session for it. It never passes your request down in its own words: tropero copies your words into every assignment (D24, D70), and a retelling would take their place.

### A session keeps the tools it started with

A session gets its tool list when it starts. A Lead opened before it had a supervisor therefore has no `message_supervisor`: the supervisor can write to it, but it can answer only through you. `tropero manager` and `tropero chief` name such sessions when they open, with the `tropero renew` command that fixes each one. `list_staff` marks them too.

## The Chief's view of the machine

The Chief also sees past the sessions it supervises. Its `list_environment` tool, and for you

```bash
tropero status --environment
tropero status --environment shop      # only projects whose name or path contains "shop"
```

print the same table:

- every project the agent host or tropero knows: its folder, whether it is a Git repository, whether you trusted it;
- the sessions of tropero open in it, with whom each answers to, its work and its open agents;
- work a Manager gave that no open Manager holds;
- what is waiting for you, one line each;
- today's tokens against the daily limit.

A linked worktree is listed under its repository. The table shows at most 30 projects, those with sessions first. It only reads: no session is told, and it gives the Chief no new right (D98).

## The Chief opens a session: `start_coordinator`

When you ask the Chief for work, it can open the session that does it, in a project you trusted with `tropero trust`:

- a **Manager**, in a Git repository, for work that splits into pieces;
- a **Lead**, for one piece of work, or in a folder that is not a Git repository.

The new session is opened with your messages to the Chief, unchanged, followed by a few sentences in which the Chief says which part is for this session. Where the two disagree, yours count (D100). The new session answers to the Chief. You find it in the Paseo app in the workspace that carries its name, and what you say to it there counts over what the Chief wrote. A Lead the Chief opened that needs your decision asks you there, in its own session, and tells the Chief it is waiting.

Nothing is opened:

- where a session already holds the place: a project has one Manager, and no second Lead is opened beside a Lead that works there without a Manager. The Chief gets an answer, not an error, that starts with `Already open:` and names that session; nothing is sent to it;
- in a project you have not trusted, or in a worktree tropero made for one piece of work;
- before you asked the Chief for anything;
- at the daily token limit;
- once `limits.maxOpenSeats` Leads, Managers and Chiefs are open, counting sessions still being opened; a second call for the same project meanwhile is refused as busy. Your own `tropero lead`, `tropero manager` and `tropero chief` are not limited by this.

With `limits.intentMaxChars` at 0 the session opens with the Chief's part alone, and the answer says so. A session half opened when tropero dies is discarded at the next start, not taken over.

A Lead the Chief opens runs on `lead.provider` in `lead.mode` when you set them, otherwise on the Chief's provider in `flexible` mode. A Manager runs on the Chief's provider.

## The Chief asks for a repository: `prepare_repository`

The Chief can ask for a Git repository to be created or cloned. Only you can let it happen (D101).

1. The Chief calls the tool with a path, and an address if the repository is to be fetched. The call returns at once.
2. An item appears in `tropero inbox`. tropero writes it from what it read itself, not from the Chief's words: the path and what is there now, the address after your own Git rewrite rules, the commit and branch the server names, and the version of Git.
3. `tropero approve <n>` makes tropero do it and tell the Chief the outcome. `tropero deny <n> "<why>"` leaves everything as it is, and your reason reaches the Chief as your words.

You can do the same yourself, with nothing to approve and no daemon needed:

```bash
tropero prepare ~/work/shop
tropero prepare ~/work/kit --clone https://example.com/team/kit.git
```

What you get:

| | A new repository | A fetched repository |
| --- | --- | --- |
| Content | One empty commit on `main`, not signed, under your Git identity, or under `tropero` when the machine has none | Fetched over `https` or `ssh` only, within 10 minutes; no hook is run, no submodule and no LFS file is fetched |
| Trusted | Yes, unless it lies inside a project you have not trusted (D110) | No, even if you once trusted another repository at that path |
| Next | Sessions can be opened in it | The Chief is told which files in it a session would load (`.claude/`, `.mcp.json`, `CLAUDE.md`, `AGENTS.md`, `.gitmodules`, a Git filter, `.tropero/`). No session opens there until you run `tropero trust` |

Safety rules:

- The repository is built in a folder beside its place and moved there in one step. The path holds the whole repository or is not touched.
- The folder that holds the place must exist: tropero creates no chain of folders on a model's word. The place must be free, or an empty folder, when you approve. If it was taken meanwhile, or the path now leads somewhere else than the item said, nothing is done and the Chief is told why.
- An address is plain ASCII and carries no user name, token or password over `https`. Git's credential helper is the place for those. An address that your `insteadOf` rules turn into a form tropero does not fetch is refused.
- Some places are refused: tropero's own folder; anything inside a `.git` or `.tropero` folder or inside the folder where Git keeps a repository; and, when a session asks, a folder whose name starts with a dot, or a path the item could not show exactly as it is (an invisible character, a space at an end, a space that is not a single plain one) (D101, D103).

## Closing a session

```bash
tropero close manager-1
```

retires a Lead, a Manager or the Chief. Its session is stopped, the sessions it supervised are shown with whom they answer to now, and whatever had not reached it is listed. A Lead can be closed only when none of its agents is working.

`tropero renew` gives any of them a fresh session instead; see [usage.md](usage.md#giving-a-seat-a-fresh-session).
