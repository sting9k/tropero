import type { Clock } from "@tropero/core";
import type { Ledger } from "@tropero/ledger";
import type { InboxItem } from "./types.ts";

const DAY_MS = 24 * 60 * 60_000;

/**
 * Lời gọi người (D103). Mọi thứ đang chờ người là một mục của hàng chờ (`tropero inbox`), bất kể loại: câu hỏi hết bậc, cảnh báo,
 * trần token, lời khuyên đổi phiên, mục duyệt. Mỗi mục được gọi ngay lúc nó xuất hiện, rồi nhắc lại với quãng chờ gấp đôi sau mỗi
 * lần, nhiều nhất một ngày một lần, cho tới khi nó rời hàng chờ. Số lần đã gọi nằm trong sổ cái: khởi động lại không gọi dồn.
 */
export class HumanCalls {
  private readonly deps: { ledger: Ledger; clock: Clock; repeatMs(): number; waiting(): InboxItem[]; notify(item: InboxItem): void };

  constructor(deps: HumanCalls["deps"]) {
    this.deps = deps;
  }

  /** Gọi người về mọi mục tới hạn, và quên các mục đã rời hàng chờ. Chạy khi có thứ mới chờ người, và theo nhịp quét. */
  sweep(): void {
    const { ledger } = this.deps;
    const waiting = this.deps.waiting().filter((item) => item.needsYou);
    ledger.keepHumanCalls(waiting.map((item) => item.key));
    const now = this.deps.clock.now();
    for (const item of waiting) {
      const called = ledger.humanCall(item.key);
      if (called && now - called.lastAt < Math.min(this.deps.repeatMs() * 2 ** (called.count - 1), DAY_MS)) continue;
      ledger.noteHumanCall(item.key);
      this.deps.notify(item);
    }
  }
}
