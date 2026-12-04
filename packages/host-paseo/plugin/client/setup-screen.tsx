import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { roomsRead, triggerChange, triggerRemove, triggersRead, type Trigger } from "../shared/contracts.ts";
import { cap } from "../shared/text.ts";
import { Button, Card, Confirm, Facts, Heading, Line, Notice, TROPERO, unreachable, useAct, type Asking } from "./parts.tsx";

const LABEL: Record<string, string> = { ask: "Ask me first", auto: "Act without asking", change: "Change", remove: "Remove" };

/**
 * `tropero trigger list` and `tropero room` (D128). A trigger is changed and removed here; it is added at the command line, which
 * prints its secret once, and a room is logged in there too: no secret passes through the app.
 */
export function SetupScreen({ theme, layout }: PluginScreenProps) {
  const readTriggers = useRpc(triggersRead);
  const readRooms = useRpc(roomsRead);
  const triggers = useQuery({ queryKey: [TROPERO, "triggers"], queryFn: () => readTriggers({}), refetchInterval: 10_000 });
  const rooms = useQuery({ queryKey: [TROPERO, "rooms"], queryFn: () => readRooms({}), refetchInterval: 30_000 });
  const [asking, setAsking] = useState<Asking | null>(null);
  const close = (ok: boolean) => (ok ? setAsking(null) : undefined);
  const changing = useAct(useRpc(triggerChange), close);
  const removing = useAct(useRpc(triggerRemove), close);
  if (triggers.isError) return <Notice theme={theme}>{unreachable(triggers.error.message)}</Notice>;
  if (triggers.data === undefined) return <Loading />;
  if (!triggers.data.ok) return <Notice theme={theme}>{triggers.data.why}</Notice>;
  const now = triggers.data.data;

  const asks = (trigger: Trigger): Record<string, Asking> => ({
    ask: {
      title: `Ask before each event of ${trigger.name}`,
      lines: ["Each event waits for your approval."],
      label: "Ask me first",
      tone: "main",
      run: () => changing.mutate({ name: trigger.name, auto: false }),
    },
    auto: {
      title: `Let ${trigger.name} act without asking`,
      lines: ["Each event goes to the project's Manager without asking you. The daily limits still hold."],
      label: "Act without asking",
      tone: "danger",
      run: () => changing.mutate({ name: trigger.name, auto: true }),
    },
    change: {
      title: `Change ${trigger.name}`,
      lines: ["Its secret and its address stay the same."],
      label: "Save",
      tone: "main",
      fields: [
        { label: "Instruction", placeholder: "What to do with each event", value: trigger.form.say },
        { label: "Events a day", placeholder: "1 to 1000", value: trigger.form.perDay },
        { label: "Tokens a day", placeholder: "20M, or 0 for no limit", value: trigger.form.tokensPerDay },
        { label: "Written by", placeholder: "GitHub logins, or empty for owner, members, collaborators", value: trigger.form.from },
      ],
      run: (_text, _picked, [say = "", perDay = "", tokensPerDay = "", from = ""]) => changing.mutate({ name: trigger.name, say, perDay, tokensPerDay, from }),
    },
    remove: {
      title: `Remove ${trigger.name}`,
      lines: ["Removes the trigger and its secret. Remove the webhook in the repository as well."],
      label: "Remove",
      tone: "danger",
      run: () => removing.mutate({ name: trigger.name }),
    },
  });

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      <Heading theme={theme}>Triggers</Heading>
      {now.problem ? <Line theme={theme}>{now.problem}</Line> : null}
      {now.shown.map((trigger) => (
        <Card key={trigger.name} theme={theme}>
          <Heading theme={theme}>{trigger.name}</Heading>
          <Line theme={theme} muted>{trigger.url}</Line>
          <Facts theme={theme} rows={trigger.facts} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
            {trigger.acts.filter((action) => LABEL[action]).map((action) => (
              <Button key={action} theme={theme} small tone={action === "remove" ? "danger" : "plain"} label={LABEL[action] as string} onPress={() => setAsking(asks(trigger)[action] ?? null)} />
            ))}
          </View>
        </Card>
      ))}
      {now.notes.map((note) => (
        <Line key={note} theme={theme} muted>
          {note}
        </Line>
      ))}
      <Line theme={theme} muted>{now.add}</Line>
      <Heading theme={theme}>Rooms</Heading>
      {rooms.data?.ok ? (
        <>
          {rooms.data.data.rooms.map((room) => (
            <Card key={room.provider} theme={theme}>
              <Heading theme={theme}>{room.provider}</Heading>
              <Facts theme={theme} rows={[["Login", cap(room.login)], ["Folder", room.dir], ["Log in", room.command]]} />
              {room.notes.map((note) => (
                <Line key={note} theme={theme}>
                  {note}
                </Line>
              ))}
            </Card>
          ))}
        </>
      ) : (
        <Line theme={theme} muted>{rooms.data ? rooms.data.why : "Loading"}</Line>
      )}
      {asking ? <Confirm key={asking.title} theme={theme} asking={asking} pending={changing.isPending || removing.isPending} close={() => setAsking(null)} /> : null}
    </ScrollView>
  );
}
