/**
 * The Paseo app's side of a plugin, for the suites on a real daemon: reads the plugin catalogue, calls RPCs and listens to
 * subscriptions as the app does. It uses the SDK's internal client, because the public surface of `@getpaseo/client` has no plugin calls yet; tropero's own code does not use it.
 */
import { DaemonClient } from "@getpaseo/client/internal/daemon-client";

export async function connectApp(url: string, pluginId: string) {
  const client = new DaemonClient({ url, clientId: `tropero-plugin-contract-${Math.random().toString(36).slice(2, 8)}`, clientType: "cli" });
  await client.connect();
  return {
    /** The plugin as the daemon serves it to the app: the size of the compiled client half. `null`: the daemon does not serve this plugin. */
    async listed(): Promise<{ clientBundleChars: number } | null> {
      const entry = (await client.getPluginCatalog()).find((candidate) => candidate.id === pluginId);
      return entry ? { clientBundleChars: entry.clientBundle.length } : null;
    },
    /** The plugin's state in the daemon, for example `running`. `null`: not installed. */
    async status(): Promise<string | null> {
      return (await client.listPlugins()).find((candidate) => candidate.id === pluginId)?.status ?? null;
    },
    rpc: <T>(method: string, input: unknown = {}) => client.invokePluginRpc(pluginId, method, input) as Promise<T>,
    /** A screen starts listening; `stop()`: the person leaves the screen. */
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
