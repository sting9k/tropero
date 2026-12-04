import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { Said } from "../shared/contracts.ts";

export type Theme = PluginHostProps["theme"];

/** Every read of a screen sits under this key, so one action makes them all read again. */
export const TROPERO = "tropero";

/** What a screen says when the plugin's own server half does not answer. */
export const unreachable = (message: string): string => `The Tropero plugin stopped answering: ${message}. Reload it: paseo plugin reload tropero`;

export function Notice({ theme, children }: { theme: Theme; children: string }) {
  return (
    <View style={{ flex: 1, padding: 24, justifyContent: "center", backgroundColor: theme.colors.surface0 }}>
      <Text selectable style={{ color: theme.colors.foregroundMuted, textAlign: "center", lineHeight: 20 }}>
        {children}
      </Text>
    </View>
  );
}

export function Button({ theme, label, tone, disabled, small, onPress }: { theme: Theme; label: string; tone: "main" | "danger" | "plain"; disabled?: boolean; small?: boolean; onPress(): void }) {
  const fill = tone === "main" ? theme.colors.accent : tone === "danger" ? theme.colors.statusDanger : theme.colors.surface2;
  const ink = tone === "plain" ? theme.colors.foreground : theme.colors.accentForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={{ paddingVertical: small ? 5 : 10, paddingHorizontal: small ? 10 : 16, borderRadius: 8, backgroundColor: fill, opacity: disabled ? 0.4 : 1 }}
    >
      <Text style={{ color: ink, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function Card({ theme, children }: { theme: Theme; children: ReactNode }) {
  return <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 14, gap: 8 }}>{children}</View>;
}

export function field(theme: Theme) {
  return { borderWidth: 1, borderColor: theme.colors.border, borderRadius: 8, padding: 10, color: theme.colors.foreground, backgroundColor: theme.colors.surface0 } as const;
}

/**
 * One action of the user: sends it, shows tropero's own sentence, and has every screen read again (D128). The plugin remembers
 * nothing of what was done.
 */
export function useAct<Input>(call: (input: Input) => Promise<Said>, done?: (ok: boolean) => void) {
  const toast = useToast();
  const queries = useQueryClient();
  const tell = (out: Said) => {
    toast.show(out.said, { variant: out.ok ? "success" : "error", durationMs: 8_000 });
    void queries.invalidateQueries({ queryKey: [TROPERO] });
    done?.(out.ok);
  };
  return useMutation({ mutationFn: call, onSuccess: tell, onError: (error: Error) => tell({ ok: false, said: error.message }) });
}

export interface Asking {
  title: string;
  /** What will happen, in the words of the command line's help. */
  lines: string[];
  label: string;
  tone: "main" | "danger";
  /** A text the action needs. With `must`, the button stays off until it is typed exactly. */
  input?: { label: string; placeholder: string; must?: string; optional?: boolean };
  /** Choices of the action, each a row of options of which the first is the usual one. `run` gets the chosen value of each row. */
  picks?: Array<{ label: string; options: Array<{ label: string; value: string }> }>;
  /** More texts, none of them required, each with the text it starts as. `run` gets what they hold, in order. */
  fields?: Array<{ label: string; placeholder: string; value?: string }>;
  run(text: string, picked: string[], fields: string[]): void;
}

/** The step between pressing a button and the action: says what will happen, and takes the one text the action may need. */
export function Confirm({ theme, asking, pending, close }: { theme: Theme; asking: Asking; pending: boolean; close(): void }) {
  const [typed, setTyped] = useState("");
  const [picked, setPicked] = useState<string[]>((asking.picks ?? []).map((pick) => pick.options[0]?.value ?? ""));
  const [fields, setFields] = useState<string[]>((asking.fields ?? []).map((entry) => entry.value ?? ""));
  const text = typed.trim();
  const { input } = asking;
  const ready = !input || (input.must !== undefined ? text === input.must : input.optional === true || text !== "");
  return (
    <Modal title={asking.title} open onOpenChange={(open) => (open ? undefined : close())}>
      <Modal.Content>
        {asking.lines.map((line) => (
          <Text key={line} selectable style={{ color: theme.colors.foreground, lineHeight: 20 }}>
            {line}
          </Text>
        ))}
        {input && asking.fields ? <Text style={{ color: theme.colors.foregroundMuted }}>{input.label}</Text> : null}
        {input ? <TextInput accessibilityLabel={input.label} autoCapitalize="none" autoCorrect={false} value={typed} onChangeText={setTyped} placeholder={input.placeholder} placeholderTextColor={theme.colors.foregroundMuted} style={field(theme)} /> : null}
        {(asking.picks ?? []).map((pick, row) => (
          <View key={pick.label} style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted }}>{pick.label}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
              {pick.options.map((option) => (
                <Button key={option.value} theme={theme} small tone={picked[row] === option.value ? "main" : "plain"} label={option.label} onPress={() => setPicked(picked.map((value, at) => (at === row ? option.value : value)))} />
              ))}
            </View>
          </View>
        ))}
        {(asking.fields ?? []).map((entry, row) => (
          <View key={entry.label} style={{ gap: 6 }}>
            <Text style={{ color: theme.colors.foregroundMuted }}>{entry.label}</Text>
            <TextInput accessibilityLabel={entry.label} autoCapitalize="none" autoCorrect={false} value={fields[row] ?? ""} onChangeText={(value) => setFields(fields.map((kept, at) => (at === row ? value : kept)))} placeholder={entry.placeholder} placeholderTextColor={theme.colors.foregroundMuted} style={field(theme)} />
          </View>
        ))}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button theme={theme} tone={asking.tone} label={asking.label} disabled={pending || !ready} onPress={() => asking.run(text, picked, fields.map((value) => value.trim()))} />
          <Button theme={theme} tone="plain" label="Cancel" onPress={close} />
        </View>
      </Modal.Content>
    </Modal>
  );
}

/** Pairs of a label and its value, the labels in one column. */
export function Facts({ theme, rows }: { theme: Theme; rows: ReadonlyArray<readonly [string, string]> }) {
  return (
    <View style={{ gap: 4 }}>
      {rows.map(([label, value]) => (
        <View key={label} style={{ flexDirection: "row", gap: 12 }}>
          <Text style={{ color: theme.colors.foregroundMuted, width: 92, lineHeight: 20 }}>{label}</Text>
          <Text selectable style={{ color: theme.colors.foreground, flex: 1, lineHeight: 20 }}>
            {value}
          </Text>
        </View>
      ))}
    </View>
  );
}

export function Heading({ theme, children }: { theme: Theme; children: string }) {
  return <Text style={{ color: theme.colors.foreground, fontWeight: "700", fontSize: 15 }}>{children}</Text>;
}

export function Line({ theme, muted, children }: { theme: Theme; muted?: boolean; children: string }) {
  return (
    <Text selectable style={{ color: muted ? theme.colors.foregroundMuted : theme.colors.foreground, lineHeight: 20 }}>
      {children}
    </Text>
  );
}
