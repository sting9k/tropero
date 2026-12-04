import { readFileSync } from "node:fs";

/** Written in one place only: the root `package.json`, which sits at the same relative place in the repository and in an install (D125). */
export const VERSION: string = (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;
