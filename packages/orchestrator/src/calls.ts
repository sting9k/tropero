import type { Clock } from "@tropero/core";
import type { Ledger } from "@tropero/ledger";
import type { InboxItem } from "./types.ts";

const DAY_MS = 24 * 60 * 60_000;

/**
 * Calls the user (D103) about every item in the queue (`tropero inbox`), whatever its kind. An item is called the moment it
 * appears, then again with the wait doubled each time, at most once a day, until it leaves the queue. The call count lives in the
 * ledger, so a restart does not call everything again.
 */
export class HumanCalls {
  private readonly deps: { ledger: Ledger; clock: Clock; repeatMs(): number; waiting(): InboxItem[]; notify(item: InboxItem): void };

  constructor(deps: HumanCalls["deps"]) {
    this.deps = deps;
  }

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
