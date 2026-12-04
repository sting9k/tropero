# tropero

Multi-tier orchestration for coding agents (Agent → Lead → Manager → Chief), running as its own process next to the [Paseo](https://paseo.sh) daemon.

You talk to a **Lead** in the Paseo app. The Lead gives tasks to **agents** on Claude Code and Pi, keeps talking to you while they work, and gets each result exactly once, across restarts of tropero or of Paseo. A **Manager** gives the Leads of a project their work, each on its own branch, and decides what is integrated. A **Chief** is where you ask for work without choosing who does it.

Two rules run through everything:

- **Downwards, your words do not change.** tropero copies what you said to every agent. No agent in between retells it.
- **Upwards, a claim is not evidence.** A report answers each acceptance criterion with what was observed, and "not done" is a normal ending.

## Requirements

Node 24.2 or newer, a Paseo daemon 0.18.2 or newer with Claude Code or Pi set up in it, and Git 2.38 or newer for worktrees. Details: [docs/operations.md](docs/operations.md#requirements).

## Install

tropero is not published. Build the package from a clone and install that file:

```bash
npm install --omit=optional && npm run pack
```

```bash
npm install -g ./dist/tropero-*.tgz
```

`npm run pack` leaves exactly one such file in `dist` and prints the install command with its full path. `tropero version` prints what is installed.

Inside a clone, `npm run tropero -- <command>` runs the same commands from source, with no build step.

## First run

```bash
tropero serve
```

```bash
tropero lead --provider claude/claude-sonnet-5-5 --cwd /path/to/project
```

The first starts the daemon, in the foreground. It looks for Paseo at `ws://127.0.0.1:6767/ws`; another address goes in `paseoUrl` ([docs/configuration.md](docs/configuration.md)). The second opens a Lead in your project. If the agent says it is not logged in, run `tropero room login claude` ([docs/rooms.md](docs/rooms.md#login)). The steps in full: [docs/usage.md](docs/usage.md#starting).

Then talk to the Lead in the Paseo app. In another terminal:

```bash
tropero status
```

```bash
tropero inbox
```

`status` draws every tree of sessions. `inbox` lists what is waiting for you.

## Documents

| You want to | Read |
| --- | --- |
| Work with one Lead and its agents | [docs/usage.md](docs/usage.md) |
| See what waits for you, answer and approve | [docs/inbox.md](docs/inbox.md) |
| Open a Manager or a Chief | [docs/supervision.md](docs/supervision.md) |
| Let a Manager give work and integrate branches | [docs/manager-work.md](docs/manager-work.md) |
| Stop everything, and let it run again | [docs/halting.md](docs/halting.md) |
| Let sessions write to each other | [docs/messages.md](docs/messages.md) |
| Connect sessions on two machines | [docs/remote.md](docs/remote.md) |
| Start work from an outside event | [docs/triggers.md](docs/triggers.md) |
| Use tropero inside the Paseo app | [docs/plugin.md](docs/plugin.md) |
| Write your own kind of agent | [docs/definitions.md](docs/definitions.md) |
| Change how agents' rooms are set up | [docs/rooms.md](docs/rooms.md) |
| Look up a command | [docs/cli.md](docs/cli.md) |
| Look up a setting | [docs/configuration.md](docs/configuration.md) |
| Look up a tool an agent has | [docs/tools.md](docs/tools.md) |
| Run it for weeks, upgrade it, audit it | [docs/operations.md](docs/operations.md) |

For people and agents who change tropero:

| You want to | Read |
| --- | --- |
| Know what the system must do | [SPEC.md](SPEC.md) |
| Know why it was built this way | [DECISIONS.md](DECISIONS.md), [docs/design-background.md](docs/design-background.md) |
| Know what is ahead and what is owed | [ROADMAP.md](ROADMAP.md) |
| Run the two test suites | [docs/testing.md](docs/testing.md) |
| Know what the code assumes about Paseo | [docs/paseo-notes.md](docs/paseo-notes.md) |
| Avoid mistakes already made once | [docs/engineering-lessons.md](docs/engineering-lessons.md) |

## License

Apache-2.0. See [LICENSE](LICENSE).
