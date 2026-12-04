import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { dayRaise, halt, overviewRead, resume, type Overview } from "../shared/contracts.ts";
import { age, cap, tokens } from "../shared/text.ts";
import { Button, Card, Confirm, Facts, Heading, Line, Notice, TROPERO, unreachable, useAct, type Asking, type Theme } from "./parts.tsx";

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
  if (overview.isError) return <Notice theme={theme}>{unreachable(overview.error.message)}</Notice>;
  if (overview.data === undefined) return <Loading />;
  if (!overview.data.ok) return <Notice theme={theme}>{overview.data.why}</Notice>;
  const now = overview.data.data;
  const can = (action: string) => now.acts.includes(action);
  const waiting = now.inbox.filter((item) => item.needsYou).length;

  const asks: Record<string, Asking> = {
    halt_all: {
      title: "Halt every session",
      lines: ["Stops every session until you resume. Nothing is deleted."],
      label: "Halt everything",
      tone: "danger",
      run: () => halting.mutate({ all: true }),
    },
    halt_staff: {
      title: "Halt every session under the Chief",
      lines: ["Stops every session under the Chief until you resume. Nothing is deleted."],
      label: "Halt the Chief's staff",
      tone: "danger",
      run: () => halting.mutate({ staff: true }),
    },
    resume_all: {
      title: "Resume every session",
      lines: ["Halted sessions run again."],
      label: "Resume everything",
      tone: "main",
      run: () => resuming.mutate({ all: true }),
    },
    raise_day: {
      title: "Allow more tokens today",
      lines: ["Raises today's limit for all sessions together."],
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
        <Heading theme={theme}>{`Tropero ${now.version}`}</Heading>
        <Facts
          theme={theme}
          rows={[
            ["Running", age(now.uptimeMs)],
            [cap(now.host.name), `${now.host.version ?? "Unknown version"}, ${now.host.connected ? "connected" : "not connected"}`],
            ["Sessions", `${now.trees.length} ${now.trees.length === 1 ? "tree" : "trees"}, ${now.openRequests} ${now.openRequests === 1 ? "task" : "tasks"} in progress`],
            ...(waiting > 0 ? [["Waiting", `${waiting} for you`] as const] : []),
          ]}
        />
        {now.notes.map((note) => (
          <Line key={note} theme={theme} muted>
            {note}
          </Line>
        ))}
      </Card>
      <Card theme={theme}>
        <Heading theme={theme}>Today</Heading>
        <Day theme={theme} day={now.day} />
        <Line theme={theme}>{now.day.limit !== null && now.day.state === "open" ? `${tokens(now.day.used)} of ${tokens(now.day.limit)} tokens` : now.daySaid}</Line>
        {can("raise_day") ? (
          <View style={{ flexDirection: "row" }}>
            <Button theme={theme} tone="plain" label="Allow more today" onPress={() => open("raise_day")} />
          </View>
        ) : null}
      </Card>
      <Card theme={theme}>
        <Heading theme={theme}>All sessions</Heading>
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
