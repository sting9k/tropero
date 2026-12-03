import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useSubscription } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { treeWatch, type Tree, type TreeEvent, type TreeNode } from "../shared/contracts.ts";
import { folder, tokens } from "../shared/text.ts";
import { Card, Notice } from "./parts.tsx";

type Theme = PluginScreenProps["theme"];

/** Màu của một trạng thái: đỏ khi cần người xem, vàng khi đang chờ ai đó, xanh khi đang chạy. */
function tint(theme: Theme, node: TreeNode): string {
  if (node.alerts.length > 0 || node.state === "failed" || node.state === "lost") return theme.colors.statusDanger;
  if (node.question !== null || node.state === "halted" || node.state === "waiting") return theme.colors.statusWarning;
  if (node.state === "running" || node.state === "working") return theme.colors.statusSuccess;
  return theme.colors.foregroundMuted;
}

function Row({ theme, node, onOpen }: { theme: Theme; node: TreeNode; onOpen: ((agentId: string) => void) | null }) {
  const notes = [node.alerts.length > 0 ? node.alerts.join(", ") : "", node.question !== null ? "has asked a question" : ""].filter(Boolean).join("; ");
  return (
    <Pressable
      accessibilityRole={onOpen ? "button" : "text"}
      accessibilityLabel={`${node.handle}, ${node.state}${onOpen ? ". Opens the session." : ""}`}
      disabled={onOpen === null}
      onPress={() => onOpen?.(node.hostSessionId)}
      style={{ paddingLeft: node.depth * 16, paddingVertical: 6, gap: 2 }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: tint(theme, node) }} />
        <Text style={{ color: theme.colors.foreground, fontWeight: node.depth === 0 ? "700" : "500", flexShrink: 1 }} numberOfLines={1}>
          {node.handle}
        </Text>
        <Text style={{ color: tint(theme, node) }}>{node.state}</Text>
        <Text style={{ color: theme.colors.foregroundMuted, marginLeft: "auto" }}>{tokens(node.tokens)}</Text>
      </View>
      {node.title ? (
        <Text style={{ color: theme.colors.foregroundMuted, paddingLeft: 16 }} numberOfLines={2}>
          {node.title}
        </Text>
      ) : null}
      {notes ? <Text style={{ color: theme.colors.statusWarning, paddingLeft: 16 }}>{notes}</Text> : null}
    </Pressable>
  );
}

function TreeCard({ theme, tree, onOpen }: { theme: Theme; tree: Tree; onOpen: ((agentId: string) => void) | null }) {
  const about = [tree.role, tree.mode, folder(tree.cwd), tree.supervisor ? `answers to ${tree.supervisor}` : "", `${tokens(tree.total.tokens)} tokens`].filter(Boolean).join(" · ");
  return (
    <Card theme={theme}>
      <Text style={{ color: theme.colors.foregroundMuted }}>{about}</Text>
      <View>
        {tree.nodes.map((node) => (
          <Row key={node.handle} theme={theme} node={node} onOpen={onOpen} />
        ))}
      </View>
    </Card>
  );
}

/** Màn hình cây (D120): mọi Lead, Manager, Chief và các agent của chúng, đúng như sổ cái của tropero nói. Bấm một phiên để mở nó. */
export function TreeScreen({ theme, layout, navigation }: PluginScreenProps) {
  const [event, setEvent] = useState<TreeEvent | null>(null);
  const link = useSubscription(treeWatch, {}, setEvent);
  if (link.status === "error") return <Notice theme={theme}>{`The tropero plugin stopped answering: ${link.error.message}. Reload it with "paseo plugin reload tropero".`}</Notice>;
  if (event === null) return <Loading />;
  if (!event.ok) return <Notice theme={theme}>{event.why}</Notice>;
  if (event.trees.length === 0) return <Notice theme={theme}>{'No session is open under tropero. Open a Lead with "tropero lead" in a project, or ask a Claude session you opened here for work it can give to other agents: it becomes a Lead the first time it uses a tropero tool.'}</Notice>;
  const onOpen = navigation ? (agentId: string) => navigation.openAgent({ agentId }) : null;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }}>
      {event.waiting > 0 ? <Text style={{ color: theme.colors.statusWarning, fontWeight: "600" }}>{event.waiting === 1 ? "1 thing is waiting for you." : `${event.waiting} things are waiting for you.`}</Text> : null}
      {event.trees.map((tree) => (
        <TreeCard key={tree.root} theme={theme} tree={tree} onOpen={onOpen} />
      ))}
    </ScrollView>
  );
}
