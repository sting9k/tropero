import type { PluginHostProps } from "@getpaseo/plugin/client";
import type { ReactNode } from "react";
import { Pressable, Text, View } from "react-native";

type Theme = PluginHostProps["theme"];

/** Một câu đứng một mình giữa màn hình: chưa có gì để vẽ, hoặc vì sao không vẽ được. */
export function Notice({ theme, children }: { theme: Theme; children: string }) {
  return (
    <View style={{ flex: 1, padding: 24, justifyContent: "center", backgroundColor: theme.colors.surface0 }}>
      <Text selectable style={{ color: theme.colors.foregroundMuted, textAlign: "center", lineHeight: 20 }}>
        {children}
      </Text>
    </View>
  );
}

/** Nút có chữ. `tone` chọn màu theo việc nó làm: việc chính, việc nguy hiểm, hay việc phụ. */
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

/** Một khối có viền trên nền của màn hình. */
export function Card({ theme, children }: { theme: Theme; children: ReactNode }) {
  return <View style={{ borderWidth: 1, borderColor: theme.colors.border, borderRadius: 10, backgroundColor: theme.colors.surface1, padding: 14, gap: 8 }}>{children}</View>;
}
