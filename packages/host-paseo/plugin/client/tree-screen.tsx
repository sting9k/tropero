import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc, useSubscription } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { agentStop, halt, resume, seatClose, seatRenew, sessionCall, treeRaise, treeWatch, type Tree, type TreeEvent, type TreeNode } from "../shared/contracts.ts";
import { folder, tokens } from "../shared/text.ts";
import { Button, Card, Confirm, Notice, useAct, type Asking, type Theme } from "./parts.tsx";

function tint(theme: Theme, node: TreeNode): string {
  if (node.alerts.length > 0 || node.state === "failed" || node.state === "lost") return theme.colors.statusDanger;
  if (node.question !== null || node.state === "halted" || node.state === "waiting") return theme.colors.statusWarning;
  if (node.state === "running" || node.state === "working") return theme.colors.statusSuccess;
  return theme.colors.foregroundMuted;
}

/** The label of each action tropero can list in `acts`; an action without a label here is not drawn. */
const LABEL: Record<string, string> = { renew: "Renew", halt: "Halt", resume: "Resume", stop_agents: "Stop its agents", raise: "Add tokens", close: "Close", steer: "Message", stop: "Stop" };

interface RowProps {
  theme: Theme;
  node: TreeNode;
  open: boolean;
  onOpen: ((agentId: string) => void) | null;
  toggle(): void;
  press(action: string): void;
}

function Row({ theme, node, open, onOpen, toggle, press }: RowProps) {
  const notes = [node.alerts.length > 0 ? node.alerts.join(", ") : "", node.question !== null ? "has asked a question" : ""].filter(Boolean).join("; ");
  const acts = node.acts.filter((action) => action in LABEL);
  return (
    <View style={{ paddingLeft: node.depth * 16 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Pressable
          accessibilityRole={onOpen ? "button" : "text"}
          accessibilityLabel={`${node.handle}, ${node.state}${onOpen ? ". Opens the session." : ""}`}
          disabled={onOpen === null}
          onPress={() => onOpen?.(node.hostSessionId)}
          style={{ flex: 1, paddingVertical: 6, gap: 2 }}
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
        {acts.length > 0 ? (
          <Pressable accessibilityRole="button" accessibilityLabel={`Actions for ${node.handle}`} accessibilityState={{ expanded: open }} onPress={toggle} style={{ paddingVertical: 4, paddingHorizontal: 10, borderRadius: 8, backgroundColor: open ? theme.colors.surface2 : "transparent" }}>
            <Text style={{ color: theme.colors.foregroundMuted, fontWeight: "700" }}>...</Text>
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6, paddingLeft: 16, paddingBottom: 8 }}>
          {acts.map((action) => (
            <Button key={action} theme={theme} small tone={action === "close" || action === "stop" || action === "stop_agents" ? "danger" : action === "resume" ? "main" : "plain"} label={LABEL[action] as string} onPress={() => press(action)} />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The tree screen (D120, D128): every Lead, Manager, Chief and their agents, exactly as tropero's ledger says. Press a session to open
 * it; its "..." shows the actions tropero lists for it, each of them a command of the command line.
 */
export function TreeScreen({ theme, layout, navigation }: PluginScreenProps) {
  const [event, setEvent] = useState<TreeEvent | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [asking, setAsking] = useState<Asking | null>(null);
  const link = useSubscription(treeWatch, {}, setEvent);
  const done = (ok: boolean) => (ok ? setAsking(null) : undefined);
  const renewing = useAct(useRpc(seatRenew), done);
  const closing = useAct(useRpc(seatClose), done);
  const halting = useAct(useRpc(halt), done);
  const resuming = useAct(useRpc(resume), done);
  const stopping = useAct(useRpc(agentStop), done);
  const raising = useAct(useRpc(treeRaise), done);
  const calling = useAct(useRpc(sessionCall), done);
  const pending = [renewing, closing, halting, resuming, stopping, raising, calling].some((sending) => sending.isPending);
  if (link.status === "error") return <Notice theme={theme}>{`The tropero plugin stopped answering: ${link.error.message}. Reload it with "paseo plugin reload tropero".`}</Notice>;
  if (event === null) return <Loading />;
  if (!event.ok) return <Notice theme={theme}>{event.why}</Notice>;
  if (event.trees.length === 0) return <Notice theme={theme}>{'No session is open under tropero. Open a Lead with "tropero lead" in a project, or ask a Claude session you opened here for work it can give to other agents: it becomes a Lead the first time it uses a tropero tool.'}</Notice>;
  const onOpen = navigation ? (agentId: string) => navigation.openAgent({ agentId }) : null;

  const asks = (tree: Tree, node: TreeNode): Record<string, Asking> => {
    const session = node.handle;
    const reason = { label: "Your reason", placeholder: "Reason (optional)", optional: true };
    return {
      renew: {
        title: `Renew ${session}`,
        lines: [`${session} moves to a fresh session that starts from tropero's records. Its earlier session is stopped; a Lead's agents keep working.`],
        label: "Renew",
        tone: "main",
        picks: [
          ...(tree.role === "lead" ? [{ label: "Mode", options: [{ label: "Keep its mode", value: "" }, { label: "flexible", value: "flexible" }, { label: "orchestrate", value: "orchestrate" }] }] : []),
          { label: "Handoff note", options: [{ label: "Ask the earlier session for one", value: "" }, { label: "Skip it", value: "skip" }] },
        ],
        run: (_text, picked) => renewing.mutate({ session, ...(tree.role === "lead" && picked[0] ? { mode: picked[0] } : {}), ...(picked.at(-1) === "skip" ? { note: false as const } : {}) }),
      },
      halt: {
        title: `Halt ${session}`,
        lines: [`${session} and every session under it are halted: running turns are cancelled, their agents are stopped, and nothing there runs until you resume it. Nothing is deleted.`],
        label: "Halt",
        tone: "danger",
        run: () => halting.mutate({ session }),
      },
      resume: { title: `Resume ${session}`, lines: [`${session} runs again: it is told it was halted, then gets what was kept for it.`], label: "Resume", tone: "main", run: () => resuming.mutate({ session }) },
      stop_agents: {
        title: `Stop the agents of ${session}`,
        lines: [`Every agent of ${session} is stopped, with every agent they started. What each had done is kept, and ${session} is told.`],
        label: "Stop its agents",
        tone: "danger",
        input: reason,
        run: (text) => stopping.mutate({ session, ...(text ? { reason: text } : {}) }),
      },
      raise: {
        title: `Add tokens for ${session}`,
        lines: [`${session} and its agents have used ${tokens(tree.budget.used)} of ${tokens(tree.budget.limit ?? 0)} tokens. Type how many tokens to add to that limit.`],
        label: "Add",
        tone: "main",
        input: { label: "Tokens to add", placeholder: "For example 5M" },
        run: (add) => raising.mutate({ session, add }),
      },
      close: {
        title: `Close ${session}`,
        lines: [`${session} is retired: its session is stopped, and what had not reached it is listed.`, "For a Lead that a Manager gave work to, that work ends, and its worktree is removed when nothing would be lost."],
        label: "Close",
        tone: "danger",
        run: () => closing.mutate({ session }),
      },
      steer: {
        title: `Message ${session}`,
        lines: [`${session} reads this at its next step and keeps its task. ${node.owner ?? "Its owner"} is told what you wrote.`],
        label: "Send",
        tone: "main",
        input: { label: `Your message to ${session}`, placeholder: "The guidance, self-contained" },
        run: (message) => calling.mutate({ session: node.owner ?? tree.root, tool: "steer_agent", args: { agent: session, message } }),
      },
      stop: {
        title: `Stop ${session}`,
        lines: [`${session} is stopped, with every agent it started. What it had done is kept, and ${node.owner ?? "its owner"} is told.`],
        label: "Stop",
        tone: "danger",
        input: reason,
        run: (text) => stopping.mutate({ session, ...(text ? { reason: text } : {}) }),
      },
    };
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      {event.waiting > 0 ? <Text style={{ color: theme.colors.statusWarning, fontWeight: "600" }}>{event.waiting === 1 ? "1 thing is waiting for you." : `${event.waiting} things are waiting for you.`}</Text> : null}
      {event.trees.map((tree) => (
        <Card key={tree.root} theme={theme}>
          <Text style={{ color: theme.colors.foregroundMuted }}>
            {[tree.role, tree.mode, folder(tree.cwd), tree.supervisor ? `answers to ${tree.supervisor}` : "", tree.budget.limit === null ? `${tokens(tree.total.tokens)} tokens` : `${tokens(tree.budget.used)} of ${tokens(tree.budget.limit)} tokens`].filter(Boolean).join(" · ")}
          </Text>
          <View>
            {tree.nodes.map((node) => (
              <Row key={node.handle} theme={theme} node={node} open={expanded === node.handle} onOpen={onOpen} toggle={() => setExpanded(expanded === node.handle ? null : node.handle)} press={(action) => setAsking(asks(tree, node)[action] ?? null)} />
            ))}
          </View>
        </Card>
      ))}
      {asking ? <Confirm key={asking.title} theme={theme} asking={asking} pending={pending} close={() => setAsking(null)} /> : null}
    </ScrollView>
  );
}
