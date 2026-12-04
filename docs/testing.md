# Running the tests

There are two suites. The first runs anywhere in about a minute. The second drives real agents on a real Paseo daemon and spends quota.

| Suite | Command | Needs | What it proves |
| --- | --- | --- | --- |
| Fake host | `npm run check` | Node 24.2 or newer | Every rule of tropero, on a host the tests script: deterministic, with a fake clock. |
| Real Paseo | `npm run test:paseo` | A Paseo daemon and agent accounts | That the rules hold with real agents, real restarts and a real Paseo. |

## The fake-host suite

```bash
npm install --omit=optional
```

```bash
npm run check
```

`npm run check` type-checks and then runs every `packages/*/test/**/*.test.ts`. It needs neither Paseo nor an agent account. CI runs exactly this.

Two things to know when adding a case:

- **Long waits are simulated.** A wait of minutes or more never runs for real. On the fake host the test moves a fake clock; on real Paseo the wait is shortened to tens of seconds, just long enough to prove the mechanism.
- **Some files are printed from the code and compared.** After a deliberate change, print them again and read the diff:

  ```bash
  TROPERO_WRITE_TOOL_TABLE=1 node --test packages/orchestrator/test/roles.test.ts
  ```

  ```bash
  TROPERO_WRITE_DOCS=1 node --test packages/cli/test/docs.test.ts
  ```

  The first writes [tool-table.md](../packages/orchestrator/tool-table.md). The second writes the generated blocks of [configuration.md](configuration.md) and [cli.md](cli.md).

## The real-Paseo suite

Thirteen suites in `packages/*/contract/*.contract.ts`. They create real agents, so run them on purpose, not on every change.

1. Install with the optional dependency, which brings the Paseo CLI of the supported floor (about 700 MB):

   ```bash
   npm install
   ```

2. Start a daemon in a home of its own, so the suite never touches your own Paseo. Give it no password: the suites connect without one. The address is `daemon.listen` in that home's `config.json`:

   ```bash
   node_modules/.bin/paseo daemon start --home "$PWD/.paseo-test/home"
   ```

3. Run:

   ```bash
   TROPERO_PASEO_URL=ws://127.0.0.1:6790/ws TROPERO_PASEO_PROVIDERS=claude/claude-haiku-5-5,pi/zai/glm-5.3-flash TROPERO_PASEO_HOME="$PWD/.paseo-test/home" npm run test:paseo
   ```

Without `TROPERO_PASEO_URL` and `TROPERO_PASEO_PROVIDERS` every case is skipped, so the command is safe to run by accident.

| Variable | Meaning |
| --- | --- |
| `TROPERO_PASEO_URL` | Address of the daemon under test. |
| `TROPERO_PASEO_PROVIDERS` | `provider/model` values, separated by commas. The first one plays the Lead. |
| `TROPERO_PASEO_HOME` | Home of that daemon. With it, the cases that stop and start the daemon run; without it they are skipped. |
| `TROPERO_PASEO_PEER_URL`, `TROPERO_PASEO_PEER_HOME` | A second daemon that the first is connected with (`paseo host add`). Needed by the `remote` suite. |
| `TROPERO_PASEO_PLUGIN_URL`, `TROPERO_PASEO_PLUGIN_TROPERO_HOME` | A third daemon whose `config.json` has `"pluginsEnabled": true`, started with `TROPERO_HOME` set to an empty folder; the second variable is that folder, which the suite empties. Needed by the `plugin` suite. |
| `TROPERO_PASEO_BIN` | The `paseo` program the restart cases use. Default: the one in `node_modules`. |
| `TROPERO_PASEO_CLI` | The tropero program under test. Default: the source. Set it to `packages/cli/src/main.js` of an installed build to test that build. |
| `TROPERO_ASK_WAIT_MS` | How long an agent is left waiting for an answer in the control cases. Default 45 seconds. |

Keep the checkout outside a temporary directory. Claude Code's shell sandbox may always write to its own temporary directory (`/tmp/claude-<uid>`), so a test tree placed there cannot show that a write was blocked ([paseo-notes.md](paseo-notes.md) entry 74). The `sandbox` suite refuses to run from such a place.

## Testing a newer Paseo

The floor is fixed (D3). To check a newer daemon, install it apart and point the suite at it:

```bash
npm install --prefix .paseo-test/paseo-latest @getpaseo/cli@latest
```

Start a daemon from that install in a new home, then run the suite with `TROPERO_PASEO_BIN` set to `.paseo-test/paseo-latest/node_modules/.bin/paseo`. What was measured on each version is in [paseo-notes.md](paseo-notes.md).

## The long run

`packages/cli/contract/soak.ts` keeps tropero running for hours on real Paseo: a small task every few minutes, and every hour a renewal of the Lead's session and a halt and resume. It is not part of `npm run test:paseo`.

It samples the daemon's memory and the ledger's size, and exits with 1 when (D124):

- the daemon's memory at the end is more than 25 % above its mark (taken after 15 minutes, or after a fifth of a short run);
- the daemon log has an error line;
- a task is still open, or its result never reached the Lead's session.

The ledger's size is printed, not checked.

```bash
TROPERO_PASEO_URL=ws://127.0.0.1:6790/ws TROPERO_PASEO_PROVIDERS=claude/claude-haiku-5-5 TROPERO_SOAK_MINUTES=180 node packages/cli/contract/soak.ts
```

`TROPERO_SOAK_EVERY_SECONDS` (default 240) is the time between two tasks. `TROPERO_SOAK_OUT` names a file that receives one JSON line per sample.

## The installable build

```bash
npm run pack
```

writes `dist/tropero-<version>.tgz`. A test installs that file into an empty folder and runs it, so a broken package fails `npm run check`. Nothing is published (D125).
