# The Paseo plugin

tropero comes with one plugin for Paseo. It changes nothing about how sessions are coordinated: remove it, and everything works the same from the command line. Only the sessions you open in the app no longer get tropero's tools (D8, D120).

## What it does

- **The trees.** A screen named "tropero" with the trees of `tropero status`: who works for whom, the state and tokens of each session, whether it has asked a question. Press a session to open it in the app.
- **Waiting for you.** A screen with the items of `tropero inbox`. You approve, deny and answer there, and the screen shows the sentence the command line would print. An answer goes to the item you were reading, and is refused if that item was closed meanwhile. An approval that deletes something asks you to type the same text `tropero approve` asks for. For every other item the screen shows the command to run (D123).
- **tropero's tools in a session you open yourself.** A Claude session you start in the app gets tropero's tools and the rules of a Lead. The first time it calls one of the tools, it becomes a Lead: it gets a name, such as `lead-3`, and from then on it is in `tropero status` and behaves like a Lead opened with `tropero lead` (D122). It is a `flexible` Lead: `orchestrate` is not available, because the plugin cannot limit a session's built-in tools. Tokens it used before it became a Lead are not charged to it.

## Installing

Paseo keeps plugins off until its own `config.json` (in `$PASEO_HOME`, by default `~/.paseo`) has `"pluginsEnabled": true` at the top level and its daemon is restarted. Then:

```bash
paseo plugin install "$(tropero plugin path)"
```

Paseo runs the server half of a plugin without a sandbox, and says so when you install one. The plugin is a folder of the tropero you installed, and the two are of one version. When they differ, the plugin says so, and relays and attaches nothing until `tropero serve` is restarted and the plugin reloaded. After an upgrade of tropero, see [operations.md](operations.md#upgrading).

The plugin finds tropero through its data directory: `TROPERO_HOME` in the environment of the Paseo daemon, or `~/.tropero`. While tropero is not running, both screens say so and every session opens as if the plugin were not there. The plugin keeps no data of its own.

## Sessions you open yourself

**Which sessions get the tools.** Those of the providers in `attach.providers` (default `claude`; empty: none).

- Pi is left out by default. Whether a Pi session accepts MCP servers is known only as it opens, and one that does not would fail to open with tropero's tools attached.
- Never: a session tropero opened (it has its tools already), a sub-agent, a scheduled run, a session opened to read its history, and the session of a Lead you closed.

**What it costs.** Every session that gets the tools carries them on every turn, used or not: the rules of a Lead (about 1 000 tokens) and the descriptions of a Lead's tools (about 2 300 more). To stop giving them to new sessions and keep the two screens:

```bash
tropero config set attach.providers ""
```

then restart `tropero serve`. A session that already has the tools keeps them until it is opened again.

**What can stop it from becoming a Lead.** The daily token limit, and `tropero halt --all` until `tropero resume --all`. `limits.maxOpenSeats` does not, as it does not stop `tropero lead`.

**Your workspace stays yours.** tropero does not rename the workspace of a session you opened. `tropero renew` moves that Lead to a session tropero opens, in a workspace of its own. If you then talk to the old session again and it calls a tool, it becomes another Lead. `tropero close` stops the session, and it gets no tools again.

**A session nobody used.** A session that got the tools and never called one is no Lead and is in no list. tropero forgets it `retention.days` after the last time it was opened (90 days when that setting is 0). If it is still open then, its tropero tools stop working until it is opened again.
