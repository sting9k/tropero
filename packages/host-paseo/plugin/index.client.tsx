import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useSubscription } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Text } from "react-native";
import { InboxScreen } from "./client/inbox-screen.tsx";
import { TreeScreen } from "./client/tree-screen.tsx";
import { treeWatch } from "./shared/contracts.ts";

/** Hai dòng trên thanh bên: cây, và những gì đang chờ người kèm số mục. */
function Rows({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const [waiting, setWaiting] = useState(0);
  useSubscription(treeWatch, {}, (event) => setWaiting(event.ok ? event.waiting : 0));
  return (
    <>
      <SidebarRow id="trees" icon="Network" label="tropero" active={currentScreen?.screenId === "trees"} onPress={() => openScreen({ screenId: "trees" })} />
      <SidebarRow
        id="inbox"
        icon="Inbox"
        label="Waiting for you"
        active={currentScreen?.screenId === "inbox"}
        onPress={() => openScreen({ screenId: "inbox" })}
        trailing={waiting > 0 ? <Text style={{ color: theme.colors.statusWarning, fontWeight: "700" }}>{waiting}</Text> : undefined}
      />
    </>
  );
}

/** Nửa chạy trong app (D120): hai màn hình và hai dòng thanh bên. Mọi dữ liệu và mọi việc đi qua nửa server của plugin. */
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "trees", title: "tropero", Component: TreeScreen });
  client.addScreen({ id: "inbox", title: "Waiting for you", Component: InboxScreen });
  client.addSidebarHeaderItem({ id: "tropero", title: "tropero", Component: Rows });
  return () => {};
}
