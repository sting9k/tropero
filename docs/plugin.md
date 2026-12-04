# The Paseo plugin

tropero comes with one plugin for Paseo, and it is the main way to use tropero: you watch and drive the sessions from the Paseo app (D128). It changes nothing about how sessions are coordinated: remove it, and everything works the same from the command line. Only the sessions you open in the app no longer get tropero's tools (D8, D120).

## What it does

The plugin adds rows to the sidebar of the Paseo app, one for each screen.

- **Tropero.** What `tropero status` prints above the trees, in few words: the daemon, the connection to Paseo, the tasks in progress. Today's tokens against the daily limit, with a button to allow more for today. And the actions on every session at once: halt everything, halt the Chief's staff, resume everything.
- **Sessions.** The trees of `tropero status`: who works for whom, the state and tokens of each session, whether it has asked a question. Press a session to open it in the app. Press the `...` of a session for what you can do with it now: renew it, halt or resume it, stop its agents, add tokens to its tree, close it; for an agent, send it a message or stop it.
- **Projects.** What `tropero status --environment` prints about projects: every project Paseo or tropero knows, its sessions, the work a Manager gave there. In each: trust it or stop trusting it, and open a Lead, the Manager or the Chief. A folder that is not in the list is named by its path, as with `--cwd`. **Agent types** shows what `tropero definitions` prints for the project. The form starts with the provider of `lead.provider` and the mode of `lead.mode`; a field you leave empty is filled in by tropero, as for `tropero lead` without that flag.
- **Waiting for you.** A screen with the items of `tropero inbox`. You approve, deny and answer there, and the screen shows the sentence the command line would print. An answer goes to the item you were reading, and is refused if that item was closed meanwhile. An approval that deletes something asks you to type the same text `tropero approve` asks for. For every other item the screen shows the command to run (D123).
- **Triggers and rooms.** What `tropero trigger list` prints for each trigger, as a short table of labels and values, with buttons to have it ask you before each event or act without asking, to change its instruction and its limits for a day, and to remove it. And what `tropero room` prints. A trigger is added, and a room is logged in, at the command line: the screen shows the command.
- **Tropero settings.** What `tropero config` prints, by group, with a search. Press a setting to read what it does, change it, or put it back to its default: tropero checks the value and writes `config.json`. The daemon keeps the values it started with, so the screen marks every change that waits for a restart, and has a **Restart Tropero** button. `port` and `paseoUrl` are shown and not changed here, and a setting that a flag of `serve` or an environment variable decides is changed there.
- **tropero's tools in a session you open yourself.** A Claude session you start in the app gets tropero's tools and the rules of a Lead. The first time it calls one of the tools, it becomes a Lead: it gets a name, such as `lead-3`, and from then on it is in `tropero status` and behaves like a Lead opened with `tropero lead` (D122). It is a `flexible` Lead: `orchestrate` is not available, because the plugin cannot limit a session's built-in tools. Tokens it used before it became a Lead are not charged to it.

## What a button does

- **The same as the command.** A button sends tropero what the command would send, and the screen shows the sentence the command would print. For example "Resume everything" is `tropero resume --all`.
- **Only what is possible now.** tropero says with every answer which actions make sense, and the screen draws a button for those only. When nothing is halted, there is no "Resume everything".
- **It asks first** when the action is hard to undo, such as halting every session. The dialog says what will happen.
- **The plugin checks nothing itself.** A value you type, such as `5M`, goes to tropero as you typed it; when it is wrong, you read tropero's own refusal.
- **Restart Tropero** stops the daemon and has `tropero serve` start it again at once: it reads its settings, and every session goes on where it was. For a few seconds the screens say that tropero is not running. It is not offered when tropero runs with `--no-supervise`.
- **No secret passes through the app.** Adding a trigger prints a secret, and logging a room in runs the agent's own login: both stay at the command line, and the screen shows the command. A change that would make a new secret, for a trigger whose secret was lost, is refused on the screen for the same reason.

Everyone who may use the Paseo app on this Paseo daemon can press these buttons, from a phone too. With the plugin installed, they can do what the command line does, except read a secret.

## Installing

Paseo keeps plugins off until its own `config.json` (in `$PASEO_HOME`, by default `~/.paseo`) has `"pluginsEnabled": true` at the top level and its daemon is restarted. Then:

```bash
paseo plugin install "$(tropero plugin path)"
```

Paseo runs the server half of a plugin without a sandbox, and says so when you install one. The plugin is a folder of the tropero you installed, and the two are of one version. When they differ, the plugin says so, and relays and attaches nothing until `tropero serve` is restarted and the plugin reloaded. After an upgrade of tropero, see [operations.md](operations.md#upgrading).

The plugin finds tropero through its data directory: `TROPERO_HOME` in the environment of the Paseo daemon, or `~/.tropero`. While tropero is not running, every screen says so and every session opens as if the plugin were not there. The plugin keeps no data of its own.

## Sessions you open yourself

**Which sessions get the tools.** Those of the providers in `attach.providers` (default `claude`; empty: none).

- Pi is left out by default. Whether a Pi session accepts MCP servers is known only as it opens, and one that does not would fail to open with tropero's tools attached.
- Never: a session tropero opened (it has its tools already), a sub-agent, a scheduled run, a session opened to read its history, and the session of a Lead you closed.

**What it costs.** Every session that gets the tools carries them on every turn, used or not: the rules of a Lead (about 1 000 tokens) and the descriptions of a Lead's tools (about 2 300 more). To stop giving them to new sessions and keep the screens:

```bash
tropero config set attach.providers ""
```

then restart `tropero serve`. A session that already has the tools keeps them until it is opened again.

**What can stop it from becoming a Lead.** The daily token limit, and `tropero halt --all` until `tropero resume --all`. `limits.maxOpenSeats` does not, as it does not stop `tropero lead`.

**Your workspace stays yours.** tropero does not rename the workspace of a session you opened. `tropero renew` moves that Lead to a session tropero opens, in a workspace of its own. If you then talk to the old session again and it calls a tool, it becomes another Lead. `tropero close` stops the session, and it gets no tools again.

**A session nobody used.** A session that got the tools and never called one is no Lead and is in no list. tropero forgets it `retention.days` after the last time it was opened (90 days when that setting is 0). If it is still open then, its tropero tools stop working until it is opened again.
