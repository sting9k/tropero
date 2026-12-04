# Tropero

This plugin shows what the tropero daemon on this machine knows, inside the Paseo app:

- **Tropero**: the daemon, today's tokens against the daily limit, and halting or resuming every session at once.
- **Sessions**: every Lead, Manager and Chief, the agents working for each, their state and tokens. Press a session to open it, or its `...` to renew, halt, resume, close, add tokens, or message and stop an agent.
- **Projects**: every project, its sessions and work. Trust a project, and open a Lead, the Manager or the Chief in it.
- **Waiting for you**: what `tropero inbox` lists. Approve or deny what only you can decide, and answer questions that wait for you.
- **Triggers and rooms**: each trigger with what it took today; change or remove one. The rooms tropero's agents run in.
- **Tropero settings**: every setting, what waits for a restart, and a button that restarts tropero.

A Claude session you open by hand in Paseo also gets tropero's tools, and becomes a Lead the first time it uses one.

The plugin keeps nothing and decides nothing: a button sends the tropero daemon what the command line would send, which must be running (`tropero serve`). Without the plugin, everything works from the command line.
