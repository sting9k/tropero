# tropero

This plugin shows what the tropero daemon on this machine knows, inside the Paseo app:

- **Trees**: every Lead, Manager and Chief, the agents working for each, their state and tokens. Press a session to open it.
- **Waiting for you**: what `tropero inbox` lists. Approve or deny what only you can decide, and answer questions that wait for you.

A Claude session you open by hand in Paseo also gets tropero's tools, and becomes a Lead the first time it uses one.

The plugin keeps nothing and decides nothing: it passes what you do to the tropero daemon, which must be running (`tropero serve`). Without the plugin, everything works from the command line.
