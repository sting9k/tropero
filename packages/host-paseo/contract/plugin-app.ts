/**
 * Phía app của Paseo với một plugin, cho các bộ kiểm trên daemon thật: đọc danh mục plugin, gọi RPC và nghe subscription như app
 * làm. Dùng client nội bộ của SDK, vì bề mặt công khai của `@getpaseo/client` chưa có lời gọi plugin; mã của tropero không dùng nó.
 */
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

export async function connectApp(url: string, pluginId: string) {
  const client = new DaemonClient({ url, clientId: `tropero-plugin-contract-${Math.random().toString(36).slice(2, 8)}`, clientType: "cli" });
  await client.connect();
  return {
    /** Plugin như daemon phát cho app: kích thước nửa client đã biên dịch. `null`: daemon không phát plugin này. */
    async listed(): Promise<{ clientBundleChars: number } | null> {
      const entry = (await client.getPluginCatalog()).find((candidate) => candidate.id === pluginId);
      return entry ? { clientBundleChars: entry.clientBundle.length } : null;
    },
    /** Trạng thái của plugin trong daemon, ví dụ `running`. `null`: chưa cài. */
    async status(): Promise<string | null> {
      return (await client.listPlugins()).find((candidate) => candidate.id === pluginId)?.status ?? null;
    },
    rpc: <T>(method: string, input: unknown = {}) => client.invokePluginRpc(pluginId, method, input) as Promise<T>,
    /** Một màn hình bắt đầu nghe; `stop()`: người rời màn hình. */
    watch<T>(method: string) {
      const events: T[] = [];
      const subscription = client.observePluginRpc(pluginId, method, {});
      const off = subscription.subscribe({
        snapshot: () => {},
        update: (message) => {
          if (message.type === "plugin.rpc.event") events.push((message.payload as { event: T }).event);
        },
      });
      return {
        events,
        async stop(): Promise<void> {
          off();
          await subscription.release();
        },
      };
    },
    close: () => client.close(),
  };
}
