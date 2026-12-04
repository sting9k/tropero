# Agent definitions

A definition is one Markdown file that describes a kind of agent: which tools it may use, on which model it runs, and what it is told. A Lead starts an agent by the definition's name (`agent_type` of `delegate_agent`).

```bash
tropero definitions            # the kinds of agent available in this directory, and where each comes from
tropero definitions --json
```

## The file

```markdown
---
name: scout
description: Read-only exploration of a codebase
capabilities: [read, search]
agents: []
---

You are a reconnaissance agent. You read a codebase and report what
someone else needs to know in order to act. You never change anything.
```

The text below the second `---` is added to the agent's system prompt.

| Field | Meaning |
| --- | --- |
| `name` | Required. Lower-case letters, digits and `-`. The file name does not matter. |
| `description` | One line the delegating session reads when it chooses a kind of agent. |
| `capabilities` | The tool groups the agent gets: `read`, `search`, `edit`, `shell`, `web`, `skills`. Left out: all of them. `[]`: none. |
| `agents` | The kinds of agent this agent may start itself. Left out or `[]`: it cannot delegate. |
| `provider`, `model` | Where it runs, for example `provider: claude` and `model: claude-haiku-5-5`. Left out: the provider and model of the session that delegates. |
| `thinking` | A reasoning level of that model. |
| `enabled` | `false` removes the definition without deleting the file. |
| `systemPromptMode` | `append` (default) or `replace`. Paseo cannot replace a system prompt yet, so `replace` is reported as not applied. |
| `bodyMode` | Only in a file that overrides another: `append` adds its text after the lower layer's text; otherwise it replaces it. |

A field tropero does not know is an error that names the file and the line. Nothing is ignored silently.

## Layers

Definitions are read from four places. A later one overrides an earlier one with the same `name`, field by field:

| Layer | Directory | Read when |
| --- | --- | --- |
| bundled | inside tropero | always |
| global | `~/.tropero/agents` | always |
| project | `<project>/.tropero/agents` | the project is trusted |
| private | `<git common dir>/tropero/agents` (never committed) | the project is trusted |

A list field can change the lower layer's list instead of replacing it. For example, a project that wants its scouts to search the web too:

```markdown
---
name: scout
capabilities: [+web]
---
```

`+name` adds, `-name` removes, and a plain list replaces.

## Trust

A project's files can change what agents on your machine do, so they are not read until you say so:

```bash
tropero trust             # in the project's directory
tropero untrust
```

Trust is recorded for the repository, so every worktree of it is trusted too (D80). The same trust lets the project's gates run; see [manager-work.md](manager-work.md#gates).

## What a provider cannot apply

Not every agent host can do everything a definition asks. Pi through Paseo cannot limit the built-in tools, so `capabilities` has no effect there. By default the agent is started anyway and its owner is told which field was not applied. With the setting `strict` on, the delegation is refused instead.

## Depth

An agent may delegate only when its definition lists `agents` and it is above the deepest level (`limits.maxAgentDepth`, counted from the top of the chain of owners). The bundled definitions let agents start read-only kinds only (D25).
