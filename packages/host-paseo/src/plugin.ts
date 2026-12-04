import { fileURLToPath } from "node:url";

/**
 * The directory of tropero's Paseo plugin (D120), inside the build itself: the plugin and the `/control/*` routes it calls are always
 * the same version. A person installs it with Paseo's command, for example `paseo plugin install "$(tropero plugin path)"`.
 */
export const PLUGIN_DIR = fileURLToPath(new URL("../plugin", import.meta.url));
