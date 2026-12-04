import type { PluginHostProps } from "@getpaseo/plugin/client";
import { Modal, TextInput, useToast } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Pressable, Text, View } from "react-native";
import type { Said } from "../shared/contracts.ts";

export type Theme = PluginHostProps["theme"];

/** Every read of a screen sits under this key, so one action makes them all read again. */
export const TROPERO = "tropero";

export function Notice({ theme, children }: { theme: Theme; children: string }) {
  return (
    <View style={{ flex: 1, padding: 24, justifyContent: "center", backgroundColor: theme.colors.surface0 }}>
      <Text selectable style={{ color: theme.colors.foregroundMuted, textAlign: "center", lineHeight: 20 }}>
        {children}
      </Text>
    </View>
  );
}

export function Button({ theme, label, tone, disabled, onPress }: { theme: Theme; label: string; tone: "main" | "danger" | "plain"; disabled?: boolean; onPress(): void }) {
  const fill = tone === "main" ? theme.colors.accent : tone === "danger" ? theme.colors.statusDanger : theme.colors.surface2;
  const ink = tone === "plain" ? theme.colors.foreground : theme.colors.accentForeground;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled}
      onPress={onPress}
      style={{ paddingVertical: 10, paddingHorizontal: 16, borderRadius: 8, backgroundColor: fill, opacity: disabled ? 0.4 : 1 }}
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
  run(text: string): void;
}

/** The step between pressing a button and the action: says what will happen, and takes the one text the action may need. */
export function Confirm({ theme, asking, pending, close }: { theme: Theme; asking: Asking; pending: boolean; close(): void }) {
  const [typed, setTyped] = useState("");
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
        {input ? <TextInput accessibilityLabel={input.label} autoCapitalize="none" autoCorrect={false} value={typed} onChangeText={setTyped} placeholder={input.placeholder} placeholderTextColor={theme.colors.foregroundMuted} style={field(theme)} /> : null}
        <View style={{ flexDirection: "row", gap: 8 }}>
          <Button theme={theme} tone={asking.tone} label={asking.label} disabled={pending || !ready} onPress={() => asking.run(text)} />
          <Button theme={theme} tone="plain" label="Cancel" onPress={close} />
        </View>
      </Modal.Content>
    </Modal>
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
