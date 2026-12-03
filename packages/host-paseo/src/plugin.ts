import { fileURLToPath } from "node:url";

/**
 * Thư mục plugin Paseo của tropero (D120), nằm ngay trong bản cài: plugin và đường `/control/*` nó gọi luôn cùng một bản. Người cài
 * nó bằng lệnh của Paseo, ví dụ `paseo plugin install "$(tropero plugin path)"`.
 */
export const PLUGIN_DIR = fileURLToPath(new URL("../plugin", import.meta.url));
