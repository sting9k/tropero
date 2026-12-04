import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { useSubscription } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";
import { useState, type ReactNode } from "react";
import { Text } from "react-native";
import { InboxScreen } from "./client/inbox-screen.tsx";
import { OverviewScreen } from "./client/overview-screen.tsx";
import { ProjectsScreen } from "./client/projects-screen.tsx";
import { SettingsScreen } from "./client/settings-screen.tsx";
import { SetupScreen } from "./client/setup-screen.tsx";
import { TreeScreen } from "./client/tree-screen.tsx";
import { treeWatch } from "./shared/contracts.ts";

function Rows({ theme, currentScreen, openScreen }: PluginSidebarItemProps) {
  const [waiting, setWaiting] = useState(0);
  useSubscription(treeWatch, {}, (event) => setWaiting(event.ok ? event.waiting : 0));
  const row = (id: string, icon: string, label: string, trailing?: ReactNode) => (
    <SidebarRow id={id} icon={icon} label={label} active={currentScreen?.screenId === id} onPress={() => openScreen({ screenId: id })} trailing={trailing} />
  );
  return (
    <>
      {row("overview", "Activity", "tropero")}
      {row("trees", "Network", "Sessions")}
      {row("projects", "Folder", "Projects")}
      {row("inbox", "Inbox", "Waiting for you", waiting > 0 ? <Text style={{ color: theme.colors.statusWarning, fontWeight: "700" }}>{waiting}</Text> : undefined)}
      {row("setup", "Webhook", "Triggers and rooms")}
      {row("settings", "SlidersHorizontal", "tropero settings")}
    </>
  );
}

/** The half that runs in the app (D120, D128): the screens and their sidebar rows. All data and every action go through the plugin's server half. */
export default function contribute(client: PluginClientContext) {
  client.addScreen({ id: "overview", title: "tropero", Component: OverviewScreen });
  client.addScreen({ id: "trees", title: "Sessions", Component: TreeScreen });
  client.addScreen({ id: "projects", title: "Projects", Component: ProjectsScreen });
  client.addScreen({ id: "inbox", title: "Waiting for you", Component: InboxScreen });
  client.addScreen({ id: "setup", title: "Triggers and rooms", Component: SetupScreen });
  client.addScreen({ id: "settings", title: "tropero settings", Component: SettingsScreen });
  client.addSidebarHeaderItem({ id: "tropero", title: "tropero", Component: Rows });
  return () => {};
}
