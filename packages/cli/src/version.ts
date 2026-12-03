import { readFileSync } from "node:fs";

/** Bản tropero của mã đang chạy. Số bản chỉ được ghi ở một nơi: `package.json` ở gốc, nằm cùng chỗ trong repo và trong bản cài (D125). */
export const VERSION: string = (JSON.parse(readFileSync(new URL("../../../package.json", import.meta.url), "utf8")) as { version: string }).version;
