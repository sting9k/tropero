# Rooms

A room is a configuration directory of tropero's own for one kind of agent. It keeps your personal agent setup out of tropero's agents, and it is the place where you set things for all of them (D14).

Agents started by tropero do not run with your own agent configuration. Each kind of agent has a room, a configuration directory of its own:

| Agent | Room | Set through |
| --- | --- | --- |
| Claude Code | `~/.tropero/rooms/claude` | `CLAUDE_CONFIG_DIR` |
| Pi | `~/.tropero/rooms/pi` | `PI_CODING_AGENT_DIR` |

Your `CLAUDE.md`, rules, hooks, skills, plugins, extensions, MCP servers and memory stay out of the room. Anything you put in a room applies to every tropero agent of that kind: for example `~/.tropero/rooms/claude/CLAUDE.md` or `~/.tropero/rooms/pi/AGENTS.md`.

A room separates configuration, not the machine. An agent can still read every file your user can read, `~/.claude` included. And the project's own `CLAUDE.md` and `.claude/` are still loaded: they are the project's configuration, not yours.

## What tropero puts in a room

tropero keeps its own playbooks in each room, as skills named `tropero-...` under the room's `skills` directory: short guides a Lead loads when it needs one, for example before splitting work between agents that edit at the same time. The daemon writes them again at every start, so change a copy under another name if you want your own version. Your other skills in the room are left alone.

In the Pi room tropero also keeps one entry of its own, named `tropero`, in `mcp.json`. Pi does not show a model the tools of an MCP server unless the server is configured with `"exposure": "direct"`; without that a Pi agent has to search for tropero's tools from a script, and never reads their descriptions. The entry is written again whenever a Pi agent starts; other servers you add to that file are kept. Each Pi session reads its own token from the environment variable `TROPERO_MCP_TOKEN`, which tropero sets for it.

## Login

The one thing a room may borrow from your machine is the login:

- A room with its own login uses it. Create one with the agent's own login command, run inside the room:

  ```bash
  tropero room login claude
  ```

  ```bash
  tropero room login pi zai
  ```

- A room without one uses this machine's login. For Pi the room links to your `auth.json` and `models.json`. For Claude Code it relies on a variable that Claude Code does not document (`CLAUDE_SECURESTORAGE_CONFIG_DIR`), checked on Claude Code 2.1.317 on macOS only; if a later version drops it, `tropero room` reports the login as missing and `tropero room login claude` fixes it.

## Credentials

tropero never reads, copies or stores a credential. It runs the unmodified `claude` and `pi` programs, and you log in through their own flow. Paseo stores the configuration and environment of every agent as plain text, so tropero puts none of your credentials there: only paths, flags, and the session's own tropero token (for Pi in the variable `TROPERO_MCP_TOKEN`, for Claude Code in the header of its MCP server). That token only tells tropero's tools, on this machine, which session is calling; it is refused while the session is closed.

## A fence for Claude Code agents

tropero runs agents with full permissions and puts no fence around them (D53). If you want one for Claude Code agents, put it in the room's own `settings.json` (`~/.tropero/rooms/claude/settings.json`); it then applies to every Claude Code agent tropero starts. Two settings were measured on Claude Code 2.1.317 on macOS, with agents running unattended:

- `{"permissions": {"blockWritesOutsideWorkingDirectories": true}}` stops the file tools from writing outside the working directory. Shell commands still can.
- `{"sandbox": {"enabled": true, "allowUnsandboxedCommands": false}}` stops shell commands from writing outside the working directory and the sandbox's own temporary directory, `/tmp/claude-<your user id>` (committing in a git worktree still works), and cuts their network access: `npm install` and `git fetch` fail, and listing a domain under `sandbox.network.allowedDomains` did not bring it back. The file tools still can write outside.

Both together keep an agent's writes inside its working directory and that temporary directory; a project checked out under that temporary directory is therefore not fenced from its neighbours there. Neither can narrow an agent to its lane inside that directory, and Pi has no equivalent.

## Without rooms

`tropero serve --no-rooms` turns rooms off: agents then run with your own configuration. tropero then writes nothing into it, so Pi agents reach tropero's tools the slower way, by searching from a script.
