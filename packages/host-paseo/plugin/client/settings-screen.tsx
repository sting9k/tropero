import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { configRead, configWrite, restart, type Setting } from "../shared/contracts.ts";
import { Button, Card, Confirm, Heading, Line, Notice, TROPERO, field, useAct, type Asking, type Theme } from "./parts.tsx";

const GROUP: Record<string, string> = { "": "The daemon", lead: "New sessions", retention: "Records", attach: "Sessions you open yourself", peers: "Messages between sessions", delegate: "Delegation", limits: "Limits" };
const groupOf = (key: string) => (key.includes(".") ? key.slice(0, key.indexOf(".")) : "");

function Row({ theme, setting, open, toggle, press }: { theme: Theme; setting: Setting; open: boolean; toggle(): void; press(action: string): void }) {
  return (
    <View style={{ gap: 4, paddingVertical: 6, borderTopWidth: 1, borderTopColor: theme.colors.border }}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${setting.key}: ${setting.value}`} onPress={toggle} style={{ flexDirection: "row", gap: 8, justifyContent: "space-between" }}>
        <Text style={{ color: theme.colors.foreground, fontWeight: "600", flexShrink: 1 }}>{setting.key}</Text>
        <Text selectable style={{ color: setting.waits ? theme.colors.statusWarning : theme.colors.foreground, flexShrink: 1, textAlign: "right" }}>{setting.value}</Text>
      </Pressable>
      {setting.waits ? <Line theme={theme}>{`Waits for a restart: tropero runs with ${setting.running}.`}</Line> : null}
      {open ? (
        <>
          <Line theme={theme} muted>{setting.describe}</Line>
          <Line theme={theme} muted>{setting.note}</Line>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {setting.acts.includes("set") ? <Button theme={theme} small tone="plain" label="Change" onPress={() => press("set")} /> : null}
            {setting.acts.includes("unset") ? <Button theme={theme} small tone="plain" label="Back to the default" onPress={() => press("unset")} /> : null}
          </View>
        </>
      ) : null}
    </View>
  );
}

/**
 * `tropero config` with its two commands as buttons (D128). A change is written to config.json by tropero, which checks it; the
 * daemon keeps the values it started with (D30), so the screen says what waits for a restart, and offers the restart.
 */
export function SettingsScreen({ theme, layout }: PluginScreenProps) {
  const read = useRpc(configRead);
  const listed = useQuery({ queryKey: [TROPERO, "config"], queryFn: () => read({}), refetchInterval: 5_000 });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [find, setFind] = useState("");
  const close = (ok: boolean) => (ok ? setAsking(null) : undefined);
  const writing = useAct(useRpc(configWrite), close);
  const restarting = useAct(useRpc(restart), close);
  if (listed.isError) return <Notice theme={theme}>{`The tropero plugin stopped answering: ${listed.error.message}. Reload it with "paseo plugin reload tropero".`}</Notice>;
  if (listed.data === undefined) return <Loading />;
  if (!listed.data.ok) return <Notice theme={theme}>{listed.data.why}</Notice>;
  const now = listed.data.data;
  const wanted = find.trim().toLowerCase();
  const shown = now.settings.filter((setting) => wanted === "" || setting.key.toLowerCase().includes(wanted) || setting.describe.toLowerCase().includes(wanted));
  const groups = [...new Set(shown.map((setting) => groupOf(setting.key)))];

  const asks = (setting: Setting): Record<string, Asking> => ({
    set: {
      title: `Change ${setting.key}`,
      lines: [setting.describe, setting.note],
      label: "Save",
      tone: "main",
      // With choices, the first is the value in the file now; without, the text starts as that value.
      ...(setting.choices.length > 0
        ? { picks: [{ label: "Value", options: [setting.value, ...setting.choices.filter((choice) => choice !== setting.value)].map((choice) => ({ label: choice, value: choice })) }] }
        : { fields: [{ label: "Value", placeholder: setting.hint, value: setting.text }] }),
      run: (_text, picked, fields) => writing.mutate({ key: setting.key, value: picked[0] ?? fields[0] ?? "" }),
    },
    unset: {
      title: `Put ${setting.key} back to its default`,
      lines: [`The setting is removed from config.json. Its default is ${setting.fallback}.`],
      label: "Remove",
      tone: "main",
      run: () => writing.mutate({ key: setting.key, value: null }),
    },
  });
  const again: Asking = {
    title: "Restart tropero",
    lines: ["tropero stops and starts again, and reads its settings. Every session goes on where it was: what tropero knows is in its records.", "For a few seconds the screens say that tropero is not running."],
    label: "Restart",
    tone: "danger",
    run: () => restarting.mutate({}),
  };

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Card theme={theme}>
        <Heading theme={theme}>Settings</Heading>
        <Line theme={theme} muted>{`File: ${now.file}. Times are in seconds.`}</Line>
        <Line theme={theme}>{now.said}</Line>
        {now.acts.includes("restart") ? (
          <View style={{ flexDirection: "row" }}>
            <Button theme={theme} tone={now.waiting > 0 ? "main" : "plain"} label="Restart tropero" onPress={() => setAsking(again)} />
          </View>
        ) : null}
        <TextInput accessibilityLabel="Find a setting" autoCapitalize="none" autoCorrect={false} value={find} onChangeText={setFind} placeholder="Find a setting" placeholderTextColor={theme.colors.foregroundMuted} style={field(theme)} />
      </Card>
      {groups.map((group) => (
        <Card key={group} theme={theme}>
          <Heading theme={theme}>{GROUP[group] ?? group}</Heading>
          {shown.filter((setting) => groupOf(setting.key) === group).map((setting) => (
            <Row key={setting.key} theme={theme} setting={setting} open={expanded === setting.key} toggle={() => setExpanded(expanded === setting.key ? null : setting.key)} press={(action) => setAsking(asks(setting)[action] ?? null)} />
          ))}
        </Card>
      ))}
      {asking ? <Confirm key={asking.title} theme={theme} asking={asking} pending={writing.isPending || restarting.isPending} close={() => setAsking(null)} /> : null}
    </ScrollView>
  );
}
