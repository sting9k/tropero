import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { copyText, Loading, Modal, ScrollView, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, View } from "react-native";
import { inboxAnswer, inboxDecide, inboxList, type InboxItem } from "../shared/contracts.ts";
import { age } from "../shared/text.ts";
import { Button, Card, Notice } from "./parts.tsx";

type Theme = PluginScreenProps["theme"];
const INBOX = ["tropero", "inbox"];

/** The item the user is deciding on, by key: its content is always read from the newest queue, and the dialog closes when the item leaves the queue. */
type Draft = { key: string; approve: boolean } | null;

/** The outcome of an action, in tropero's own sentence; then the queue is read again. */
function useOutcome() {
  const toast = useToast();
  const queries = useQueryClient();
  return (done: { ok: boolean; said: string }) => {
    toast.show(done.said, { variant: done.ok ? "success" : "error", durationMs: 8_000 });
    void queries.invalidateQueries({ queryKey: INBOX });
  };
}

function field(theme: Theme) {
  return { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 } as const;
}

function Answer({ theme, agent, item }: { theme: Theme; agent: string; item: string }) {
  const [text, setText] = useState("");
  const outcome = useOutcome();
  const send = useMutation({ mutationFn: useRpc(inboxAnswer), onSuccess: outcome, onError: (error) => outcome({ ok: false, said: error.message }) });
  return (
    <View style={{ gap: 8 }}>
      <TextInput accessibilityLabel={`Your answer to ${agent}`} multiline value={text} onChangeText={setText} placeholder="Your answer" placeholderTextColor={theme.colors.foregroundMuted} style={[field(theme), { minHeight: 64 }]} />
      <View style={{ flexDirection: "row" }}>
        <Button theme={theme} tone="main" label={`Answer ${agent}`} disabled={text.trim() === "" || send.isPending} onPress={() => send.mutate({ agent, answer: text.trim(), item })} />
      </View>
    </View>
  );
}

/** The confirming step of an approval or a denial: retype the string tropero asks for to approve, or give a reason (optional) to deny. */
function Decide({ theme, item, approve, close }: { theme: Theme; item: InboxItem; approve: boolean; close(): void }) {
  const [typed, setTyped] = useState("");
  const outcome = useOutcome();
  const send = useMutation({
    mutationFn: useRpc(inboxDecide),
    onSuccess: (done: { ok: boolean; said: string }) => {
      outcome(done);
      if (done.ok) close();
    },
    onError: (error) => outcome({ ok: false, said: error.message }),
  });
  if (item.act?.kind !== "decide") return null;
  const { id, confirm } = item.act;
  const needs = approve ? confirm : null;
  const input = approve ? (confirm === null ? {} : { confirm: typed.trim() }) : typed.trim() === "" ? {} : { note: typed.trim() };
  return (
    <Modal title={approve ? "Approve" : "Deny"} open onOpenChange={(open) => (open ? undefined : close())}>
      <Modal.Content>
        <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>{item.what}</Text>
        {needs !== null ? <Text selectable style={{ color: theme.colors.foreground }}>{`This cannot be undone. Type ${needs} to approve.`}</Text> : null}
        {!approve ? <Text style={{ color: theme.colors.foregroundMuted }}>A Chief that asked for this is told your reason, in your words; for other items no reason is passed on.</Text> : null}
        {needs !== null || !approve ? (
          <TextInput accessibilityLabel={approve ? `Type ${needs} to approve` : "Your reason"} autoCapitalize="none" autoCorrect={false} value={typed} onChangeText={setTyped} placeholder={approve ? (needs ?? "") : "Reason (optional)"} placeholderTextColor={theme.colors.foregroundMuted} style={field(theme)} />
        ) : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button theme={theme} tone={approve ? "main" : "danger"} label={approve ? "Approve" : "Deny"} disabled={send.isPending || (needs !== null && typed.trim() !== needs)} onPress={() => send.mutate({ id, approve, ...input })} />
          <Button theme={theme} tone="plain" label="Cancel" onPress={close} />
        </View>
      </Modal.Content>
    </Modal>
  );
}

function Item({ theme, item, decide }: { theme: Theme; item: InboxItem; decide(approve: boolean): void }) {
  const toast = useToast();
  return (
    <Card theme={theme}>
      <Text style={{ color: theme.colors.foreground, fontWeight: "600" }}>{item.what}</Text>
      <Text style={{ color: theme.colors.foregroundMuted }}>{`${item.kind}, waiting ${age(item.waitingMs)}`}</Text>
      <Text selectable style={{ color: theme.colors.foreground, lineHeight: 20 }}>
        {item.text.trim()}
      </Text>
      <Text style={{ color: theme.colors.foregroundMuted }}>{`So far: ${item.done}`}</Text>
      {item.act?.kind === "decide" ? (
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button theme={theme} tone="main" label="Approve" onPress={() => decide(true)} />
          <Button theme={theme} tone="plain" label="Deny" onPress={() => decide(false)} />
        </View>
      ) : item.act?.kind === "answer" ? (
        <Answer theme={theme} agent={item.act.agent} item={item.key} />
      ) : (
        // The rest is done at the command line: this page only says which command, and copies it when pressed.
        item.next.map((command, position) => (
          <Pressable key={command} accessibilityRole="button" accessibilityLabel={`Copy the command ${command}`} onPress={() => void copyText(command).then(() => toast.show("Copied. Run it in a terminal."), () => {})}>
            <Text selectable style={{ color: theme.colors.accent, fontFamily: "monospace" }}>{`${position === 0 ? "Next:" : "  or:"} ${command}`}</Text>
          </Pressable>
        ))
      )}
    </Card>
  );
}

/**
 * The "waiting for you" page (D123): the very queue `tropero inbox` prints, with no second queue. Approving, denying and answering
 * can be done here; for anything else the page names the command to type.
 */
export function InboxScreen({ theme, layout }: PluginScreenProps) {
  const list = useRpc(inboxList);
  const inbox = useQuery({ queryKey: INBOX, queryFn: () => list({}), refetchInterval: 5_000 });
  const [draft, setDraft] = useState<Draft>(null);
  if (inbox.isError) return <Notice theme={theme}>{`The tropero plugin stopped answering: ${inbox.error.message}. Reload it with "paseo plugin reload tropero".`}</Notice>;
  if (inbox.data === undefined) return <Loading />;
  if (!inbox.data.ok) return <Notice theme={theme}>{inbox.data.why}</Notice>;
  const mine = inbox.data.data.inbox.filter((item) => item.needsYou);
  const deciding = draft ? mine.find((item) => item.key === draft.key) : undefined;
  const below = inbox.data.data.inbox.length - mine.length;
  const more = below > 0 ? `${below} open question(s) or alert(s) are with the agents' owners, not yours yet: "tropero inbox --all" shows them.` : "";
  if (mine.length === 0) return <Notice theme={theme}>{more === "" ? "Nothing is waiting for you, and no question or alert is open." : `Nothing is waiting for you. ${more}`}</Notice>;
  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      {mine.map((item) => (
        <Item key={item.key} theme={theme} item={item} decide={(approve) => setDraft({ key: item.key, approve })} />
      ))}
      {more !== "" ? <Text style={{ color: theme.colors.foregroundMuted }}>{more}</Text> : null}
      {deciding && draft ? <Decide key={deciding.key} theme={theme} item={deciding} approve={draft.approve} close={() => setDraft(null)} /> : null}
    </ScrollView>
  );
}
