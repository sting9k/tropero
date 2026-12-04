import path from "node:path";
import { TrustStore, keyOf, locateProject } from "@tropero/definitions";

import { loadConfig, shown, writeSetting } from "./config.ts";

/**
 * What the user changes in tropero's own files. The command line calls these directly, so they work while the daemon is off; the
 * daemon calls the same functions for the plugin (D128). Each returns the sentence to print.
 */

export function setTrust(home: string, directory: string, trusted: boolean): string {
  const project = locateProject(directory);
  const store = new TrustStore(home);
  if (trusted) store.trust(keyOf(project));
  else store.untrust(keyOf(project));
  // Trusting a repository trusts every worktree of it (D80): say so, since the user named only one directory.
  const scope = project.gitCommonDir === null ? project.root : `the Git repository at ${path.dirname(project.gitCommonDir)}, every worktree of it included`;
  return `${trusted ? "trusted" : "no longer trusted"}: ${scope}`;
}

/** `text === null` puts the setting back to its default. tropero checks the value, and the whole file, before it writes. */
export function setSetting(home: string, key: string, text: string | null): string {
  const written = writeSetting(home, key, text);
  const entry = loadConfig(home).entries.find((candidate) => candidate.key === key);
  return [
    text === null ? `${key} removed from ${written.file}; the default is ${shown(written.value)}` : `${key} = ${shown(written.value)} in ${written.file}`,
    ...(entry && entry.source !== "config.json" && entry.source !== "default" ? [`Note: ${entry.source} is set and overrides the file; the value in effect is ${shown(entry.value)}.`] : []),
    key.startsWith("lead.")
      ? '"tropero lead" reads this each time it runs. The daemon read it when it started, for the Leads a Manager or the Chief opens: restart "tropero serve" for those.'
      : 'The daemon reads the file when it starts: restart "tropero serve" to apply this.',
  ].join("\n");
}
