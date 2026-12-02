import type { HostAdapter } from "@tropero/host";
import type { Ledger } from "@tropero/ledger";
import { Outbox, type OutboxDeps } from "./outbox.ts";
import { Reconciler, type ReconcileReport } from "./reconciler.ts";
import { attachTracker } from "./sessions.ts";

export interface RuntimeOptions {
  host: HostAdapter;
  ledger: Ledger;
  outbox?: Pick<OutboxDeps, "clock" | "deliverTimeoutMs" | "transcriptLimit" | "deepTranscriptLimit" | "resendGraceMs" | "confirmGraceMs">;
  onReconcile?: (report: ReconcileReport) => void;
  onError?: (error: unknown) => void;
}

/** Gắn sổ cái vào một host: theo dõi sự kiện, tự đối soát lúc khởi động và mỗi lần nối lại. */
export class Runtime {
  readonly outbox: Outbox;
  readonly reconciler: Reconciler;
  private readonly options: RuntimeOptions;
  private detach: Array<() => void> = [];
  private chain: Promise<unknown> = Promise.resolve();

  constructor(options: RuntimeOptions) {
    this.options = options;
    this.outbox = new Outbox({ host: options.host, ledger: options.ledger, ...options.outbox });
    this.reconciler = new Reconciler({ host: options.host, ledger: options.ledger, outbox: this.outbox });
  }

  /** Bắt đầu theo dõi và chạy lần đối soát đầu tiên. */
  async start(): Promise<ReconcileReport> {
    const { host, ledger } = this.options;
    this.detach.push(attachTracker(host, ledger));
    this.detach.push(
      host.subscribe((event) => {
        if (event.type === "connection" && event.state === "connected") void this.reconcile().catch(() => {});
      }),
    );
    return this.reconcile();
  }

  /** Xếp một lần đối soát sau các lần đang chạy; không bao giờ chạy chồng nhau. */
  reconcile(): Promise<ReconcileReport> {
    const next = this.chain.then(async () => {
      const report = await this.reconciler.run();
      this.options.onReconcile?.(report);
      return report;
    });
    this.chain = next.catch((error: unknown) => this.options.onError?.(error));
    return next;
  }

  /** Chờ mọi lần đối soát đã xếp hàng chạy xong. */
  async settled(): Promise<void> {
    let seen: Promise<unknown>;
    do {
      seen = this.chain;
      await seen;
    } while (seen !== this.chain);
  }

  stop(): void {
    for (const off of this.detach.splice(0)) off();
  }
}
