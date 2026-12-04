import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { dayRaise, halt, overviewRead, resume, type Overview } from "../shared/contracts.ts";
import { age, tokens } from "../shared/text.ts";
import { Button, Card, Confirm, Heading, Line, Notice, TROPERO, useAct, type Asking, type Theme } from "./parts.tsx";

function Day({ theme, day }: { theme: Theme; day: Overview["day"] }) {
  if (day.limit === null) return null;
  const share = Math.min(1, day.limit === 0 ? 1 : day.used / day.limit);
  const fill = day.state === "closed" ? theme.colors.statusDanger : day.state === "warned" ? theme.colors.statusWarning : theme.colors.statusSuccess;
  return (
    <View accessibilityLabel={`${tokens(day.used)} of ${tokens(day.limit)} tokens used today`} style={{ height: 8, borderRadius: 4, backgroundColor: theme.colors.surface2, overflow: "hidden" }}>
      <View style={{ width: `${Math.round(share * 100)}%`, height: 8, backgroundColor: fill }} />
    </View>
  );
}

/**
 * The first screen (D128): what `tropero status` prints above the trees, today's tokens against the limit, and the actions on every
 * session at once. A button is drawn only for an action tropero lists in `acts`.
 */
export function OverviewScreen({ theme, layout }: PluginScreenProps) {
  const read = useRpc(overviewRead);
  const overview = useQuery({ queryKey: [TROPERO, "overview"], queryFn: () => read({}), refetchInterval: 5_000 });
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = (ok: boolean) => (ok ? setAsking(null) : undefined);
  const halting = useAct(useRpc(halt), close);
  const resuming = useAct(useRpc(resume), close);
  const raising = useAct(useRpc(dayRaise), close);
  if (overview.isError) return <Notice theme={theme}>{`The tropero plugin stopped answering: ${overview.error.message}. Reload it with "paseo plugin reload tropero".`}</Notice>;
  if (overview.data === undefined) return <Loading />;
  if (!overview.data.ok) return <Notice theme={theme}>{overview.data.why}</Notice>;
  const now = overview.data.data;
  const can = (action: string) => now.acts.includes(action);
  const waiting = now.inbox.filter((item) => item.needsYou).length;

  const asks: Record<string, Asking> = {
    halt_all: {
      title: "Halt every session",
      lines: ["Running turns are cancelled, the agents are stopped, and nothing runs until you resume. Nothing is deleted.", "Triggers that act on their own hold their events until then."],
      label: "Halt everything",
      tone: "danger",
      run: () => halting.mutate({ all: true }),
    },
    halt_staff: {
      title: "Halt every session under the Chief",
      lines: ["Running turns are cancelled, their agents are stopped, and nothing there runs until you resume it. Nothing is deleted."],
      label: "Halt the Chief's staff",
      tone: "danger",
      run: () => halting.mutate({ staff: true }),
    },
    resume_all: {
      title: "Resume every session",
      lines: ["Each halted session is told it was halted, then gets what was kept for it."],
      label: "Resume everything",
      tone: "main",
      run: () => resuming.mutate({ all: true }),
    },
    raise_day: {
      title: "Allow more tokens today",
      lines: ["The limit for all sessions together is raised for today only. Type how many tokens to add."],
      label: "Add",
      tone: "main",
      input: { label: "Tokens to add", placeholder: "For example 5M" },
      run: (add) => raising.mutate({ add }),
    },
  };
  const open = (action: string) => setAsking(asks[action] ?? null);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Card theme={theme}>
        <Heading theme={theme}>{`tropero ${now.version}`}</Heading>
        <Line theme={theme}>{`Running for ${age(now.uptimeMs)}, memory ${now.memory.rssMb} MB.`}</Line>
        <Line theme={theme}>{`${now.host.name} ${now.host.version ?? "of an unknown version"}: ${now.host.connected ? "connected" : "not connected; tropero reads its state again when it is back"}.`}</Line>
        <Line theme={theme} muted>{`${now.trees.length} tree(s) of sessions, ${now.openRequests} task(s) in progress, ${now.unconfirmedMessages} message(s) awaiting receipt.`}</Line>
        {waiting > 0 ? <Line theme={theme}>{waiting === 1 ? "1 thing is waiting for you." : `${waiting} things are waiting for you.`}</Line> : null}
        {now.notes.map((note) => (
          <Line key={note} theme={theme} muted>
            {note}
          </Line>
        ))}
      </Card>
      <Card theme={theme}>
        <Heading theme={theme}>Today</Heading>
        <Day theme={theme} day={now.day} />
        <Line theme={theme}>{now.daySaid}</Line>
        {can("raise_day") ? (
          <View style={{ flexDirection: "row" }}>
            <Button theme={theme} tone="plain" label="Allow more today" onPress={() => open("raise_day")} />
          </View>
        ) : null}
      </Card>
      <Card theme={theme}>
        <Heading theme={theme}>Every session at once</Heading>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {can("resume_all") ? <Button theme={theme} tone="main" label="Resume everything" onPress={() => open("resume_all")} /> : null}
          {can("halt_staff") ? <Button theme={theme} tone="plain" label="Halt the Chief's staff" onPress={() => open("halt_staff")} /> : null}
          {can("halt_all") ? <Button theme={theme} tone="danger" label="Halt everything" onPress={() => open("halt_all")} /> : null}
        </View>
      </Card>
      {asking ? <Confirm key={asking.title} theme={theme} asking={asking} pending={halting.isPending || resuming.isPending || raising.isPending} close={() => setAsking(null)} /> : null}
    </ScrollView>
  );
}
