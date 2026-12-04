import path from "node:path";
import { TrustStore, keyOf, locateProject } from "@tropero/definitions";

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
