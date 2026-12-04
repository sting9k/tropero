import type { PluginScreenProps } from "@getpaseo/plugin/client";
import { useRpc } from "@getpaseo/plugin/client";
import { Loading, ScrollView } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { View } from "react-native";
import { definitionsRead, projectTrust, projectsRead, seatOpen, type Project, type Projects } from "../shared/contracts.ts";
import { age, cap } from "../shared/text.ts";
import { Button, Card, Confirm, Heading, Line, Notice, TROPERO, unreachable, useAct, type Asking, type Theme } from "./parts.tsx";

const KIND: Record<string, string> = { git: "Git repository", folder: "Folder", missing: "Folder is gone" };
const ROLE: Record<string, string> = { lead: "Lead", manager: "Manager", chief: "Chief" };
const FOLDER = { label: "Folder", placeholder: "/work/shop" };
const OPEN: Record<string, { label: string; title: string; lines: string[] }> = {
  lead: { label: "Open a Lead", title: "Open a Lead", lines: ["Works, and delegates to agents."] },
  manager: { label: "Open the Manager", title: "Open the Manager", lines: ["Supervises the project's Leads. It cannot change files."] },
  chief: { label: "Open the Chief", title: "Open the Chief", lines: ["Supervises every Manager. It cannot change files."] },
};

/** `tropero definitions --cwd <folder>`: the agent types a session in that folder can delegate to. Read when the user asks for it. */
function AgentTypes({ theme, cwd }: { theme: Theme; cwd: string }) {
  const read = useRpc(definitionsRead);
  const listed = useQuery({ queryKey: [TROPERO, "definitions", cwd], queryFn: () => read({ cwd }) });
  if (listed.data === undefined) return <Line theme={theme} muted>{listed.isError ? listed.error.message : "Loading"}</Line>;
  if (!listed.data.ok) return <Line theme={theme} muted>{listed.data.why}</Line>;
  return (
    <View style={{ gap: 4 }}>
      {listed.data.data.rows.map(([name, enabled, provider, capabilities, agents, layers]) => (
        <Line key={name} theme={theme} muted={enabled !== "yes"}>
          {[`${name}${enabled === "yes" ? "" : " (off)"}`, (capabilities ?? "").replaceAll(",", ", "), agents === "-" ? "" : `starts ${(agents ?? "").replaceAll(",", ", ")}`, provider === "(inherit)" ? "" : `on ${provider}`, layers === "bundled" ? "" : `from ${layers}`].filter(Boolean).join(" · ")}
        </Line>
      ))}
    </View>
  );
}

/**
 * `tropero status --environment` with its buttons (D128): every project Paseo or tropero knows, the sessions and the work in each,
 * trusting it, and opening a Lead, the Manager or the Chief there. A button is drawn only for an action tropero lists in `acts`.
 */
export function ProjectsScreen({ theme, layout }: PluginScreenProps) {
  const read = useRpc(projectsRead);
  const listed = useQuery({ queryKey: [TROPERO, "projects"], queryFn: () => read({}), refetchInterval: 10_000 });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [types, setTypes] = useState<string | null>(null);
  const close = (ok: boolean) => (ok ? setAsking(null) : undefined);
  const trusting = useAct(useRpc(projectTrust), close);
  const opening = useAct(useRpc(seatOpen), close);
  if (listed.isError) return <Notice theme={theme}>{unreachable(listed.error.message)}</Notice>;
  if (listed.data === undefined) return <Loading />;
  if (!listed.data.ok) return <Notice theme={theme}>{listed.data.why}</Notice>;
  const now: Projects = listed.data.data;

  /** `project`: one of the list. Without it the form asks for the folder, as `--cwd` does. */
  const seat = (role: string, project: Project | null): Asking => ({
    title: project ? `${OPEN[role]?.title} in ${project.name}` : (OPEN[role]?.title ?? role),
    lines: OPEN[role]?.lines ?? [],
    label: "Open",
    tone: "main",
    ...(project ? {} : { input: FOLDER }),
    // tropero's own choice comes first, so leaving the row alone sends what "tropero lead" without --mode would use.
    picks: role === "lead" ? [{ label: "Mode", options: [now.seat.mode, ...now.seat.modes.filter((mode) => mode !== now.seat.mode)].map((mode) => ({ label: cap(mode), value: mode })) }] : [],
    fields: [
      { label: "Model", placeholder: "claude/claude-sonnet-5-5", value: now.seat.provider },
      { label: "Title", placeholder: "Optional" },
      { label: "First message", placeholder: "Optional" },
    ],
    run: (folder, picked, [provider, title, prompt]) =>
      opening.mutate({ role, cwd: project?.root ?? folder, ...(provider ? { provider } : {}), ...(picked[0] ? { mode: picked[0] } : {}), ...(title ? { title } : {}), ...(prompt ? { prompt } : {}) }),
  });
  const trust = (project: Project | null): Asking => ({
    title: project ? `Trust ${project.name}` : "Trust a folder",
    lines: ["Its own agent definitions are read and its gates run.", ...(project ? [project.root] : [])],
    label: "Trust",
    tone: "main",
    ...(project ? {} : { input: FOLDER }),
    run: (folder) => trusting.mutate({ dir: project?.root ?? folder, trusted: true }),
  });
  const untrust = (project: Project): Asking => ({
    title: `Stop trusting ${project.name}`,
    lines: ["Its own agent definitions are no longer read and its gates no longer run.", project.root],
    label: "Stop trusting",
    tone: "danger",
    run: () => trusting.mutate({ dir: project.root, trusted: false }),
  });
  const buttons = (acts: string[], project: Project | null) => (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
      {["lead", "manager", "chief"].filter((action) => acts.includes(action)).map((action) => (
        <Button key={action} theme={theme} small tone={action === "lead" ? "main" : "plain"} label={OPEN[action]?.label ?? action} onPress={() => setAsking(seat(action, project))} />
      ))}
      {acts.includes("trust") ? <Button theme={theme} small tone="plain" label="Trust" onPress={() => setAsking(trust(project))} /> : null}
      {project && acts.includes("untrust") ? <Button theme={theme} small tone="plain" label="Stop trusting" onPress={() => setAsking(untrust(project))} /> : null}
      {project && acts.includes("types") ? <Button theme={theme} small tone="plain" label={types === project.root ? "Hide agent types" : "Agent types"} onPress={() => setTypes(types === project.root ? null : project.root)} /> : null}
    </View>
  );

  return (
    <ScrollView style={{ flex: 1, backgroundColor: theme.colors.surface0 }} contentContainerStyle={{ padding: layout.compact ? 12 : 24, gap: 12 }} keyboardShouldPersistTaps="handled">
      {now.unread.map((line) => (
        <Line key={line} theme={theme} muted>
          {line}
        </Line>
      ))}
      {now.projects.length === 0 ? <Line theme={theme} muted>No project yet.</Line> : null}
      {now.projects.map((project) => (
        <Card key={project.root} theme={theme}>
          <Heading theme={theme}>{project.name}</Heading>
          <Line theme={theme} muted>{`${KIND[project.kind] ?? cap(project.kind)} · ${project.trusted ? "Trusted" : "Not trusted"}`}</Line>
          <Line theme={theme} muted>{project.root}</Line>
          {project.seats.length === 0 ? <Line theme={theme} muted>No session</Line> : null}
          {project.seats.map((seat) => (
            <Line key={seat.handle} theme={theme}>
              {[seat.handle, `${ROLE[seat.role] ?? cap(seat.role)}${seat.supervisor ? ` under ${seat.supervisor}` : ""}`, cap(seat.state), seat.agents > 0 ? `${seat.agents} ${seat.agents === 1 ? "agent" : "agents"}` : "", seat.work ? `"${seat.work}"` : ""].filter(Boolean).join(" · ")}
            </Line>
          ))}
          {project.work.map((work) => (
            <Line key={work.lead} theme={theme} muted>{`${work.lead} · "${work.title}" · ${work.branch} for ${work.target} · ${cap(work.state)} ${age(work.ageMs)}. ${work.standing}`}</Line>
          ))}
          {project.queue.length > 0 ? <Line theme={theme} muted>{`Waiting to be checked: ${project.queue.join(", ")}`}</Line> : null}
          {project.standing.length > 0 ? <Line theme={theme}>Work no open Manager holds</Line> : null}
          {project.standing.map((line) => (
            <Line key={line} theme={theme} muted>
              {line}
            </Line>
          ))}
          {buttons(project.acts, project)}
          {types === project.root ? <AgentTypes theme={theme} cwd={project.root} /> : null}
        </Card>
      ))}
      {now.moreProjects > 0 ? <Line theme={theme} muted>{`${now.moreProjects} more not shown`}</Line> : null}
      <Card theme={theme}>
        <Heading theme={theme}>Another folder</Heading>
        <Line theme={theme} muted>For a folder that is not listed. New repository: tropero prepare &lt;folder&gt;</Line>
        {buttons(now.acts, null)}
      </Card>
      {asking ? <Confirm key={asking.title} theme={theme} asking={asking} pending={trusting.isPending || opening.isPending} close={() => setAsking(null)} /> : null}
    </ScrollView>
  );
}
