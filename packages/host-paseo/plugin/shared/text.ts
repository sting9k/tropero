/** A compact token count for a narrow line. For example `1234567` → `"1.2M"`, `45678` → `"46k"`, `912` → `"912"`. */
export function tokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(1)}M`;
  if (count >= 1_000) return `${Math.round(count / 1_000)}k`;
  return String(count);
}

/** A duration in one unit, as the command line prints it. For example `45_000` → `"45s"`, `360_000` → `"6m"`, `7_200_000` → `"2h"`. */
export function age(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 90) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/** A word of tropero's as a label. For example `"idle"` → `"Idle"`. */
export const cap = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** The last directory name of a path: enough to recognise a project on a narrow screen. For example `/work/shop` → `"shop"`. */
export function folder(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;
}
