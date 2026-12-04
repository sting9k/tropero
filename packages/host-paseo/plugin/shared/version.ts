/**
 * The tropero version this plugin directory belongs to. The plugin imports nothing of tropero, so the number is copied here; a test
 * keeps it equal to `version` in the root `package.json`. The server half compares it with the running daemon's version before each request (D125).
 */
export const VERSION = "1.0.0-rc.1";
