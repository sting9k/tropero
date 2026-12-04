import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { TrustStore, keyOf, loadRoster, locateProject, projectRoot, resolveRosterDirs, type AgentDefinition } from "@tropero/definitions";
import type { TriggerOverview, TriggerSource } from "@tropero/orchestrator";

import { loadConfig, shown, writeSetting } from "./config.ts";
import { parseTokens, tokens } from "./say.ts";
import { TriggerFiles, checkSource } from "./triggers.ts";

/**
 * What the command line does with tropero's own files: trust, settings, triggers, agent definitions. It calls these directly, so they
 * work while the daemon is off; the daemon calls the same functions for the plugin (D128). A change returns the sentence to print.
 */

export function setTrust(home: string, directory: string, trusted: boolean): string {
  const project = locateProject(directory);
  const store = new TrustStore(home);
  if (trusted) store.trust(keyOf(project));
  else store.untrust(keyOf(project));
  // Trusting a repository trusts every worktree of it (D80): say so, since the user named only one directory.
  const scope = project.gitCommonDir === null ? project.root : `the Git repository at ${path.dirname(project.gitCommonDir)}, every worktree of it included`;
  return `${trusted ? "trusted" : "no longer trusted"}: ${scope}`;
}

/** `text === null` puts the setting back to its default. tropero checks the value, and the whole file, before it writes. */
export function setSetting(home: string, key: string, text: string | null): string {
  const written = writeSetting(home, key, text);
  const entry = loadConfig(home).entries.find((candidate) => candidate.key === key);
  return [
    text === null ? `${key} removed from ${written.file}; the default is ${shown(written.value)}` : `${key} = ${shown(written.value)} in ${written.file}`,
    ...(entry && entry.source !== "config.json" && entry.source !== "default" ? [`Note: ${entry.source} is set and overrides the file; the value in effect is ${shown(entry.value)}.`] : []),
    key.startsWith("lead.")
      ? '"tropero lead" reads this each time it runs. The daemon read it when it started, for the Leads a Manager or the Chief opens: restart "tropero serve" for those.'
      : 'The daemon reads the file when it starts: restart "tropero serve" to apply this.',
  ].join("\n");
}

type TriggerSeen = TriggerOverview & { problem: string | null };

const describeAnswers = (answers: Record<string, number>) =>
  Object.entries(answers)
    .map(([answer, count]) => {
      const [result, reason] = answer.split(":");
      return `${count} ${result}${reason ? ` (${reason.replaceAll("_", " ")})` : ""}`;
    })
    .join(", ");

function describeTrigger(source: TriggerSource, trusted: boolean, root: string): string[] {
  return [
    `  Listens to:  ${source.on.join(", ")} in the GitHub repository ${source.repo}`,
    `  Written by:  ${source.from.length > 0 ? source.from.join(", ") : "someone GitHub marks as the owner of the repository, a member of the organization that owns it, or a collaborator invited to it"}`,
    `  Project:     ${root}${trusted ? "" : ` (not trusted: each event is held until you run "tropero trust ${root}", and an event held before that must be delivered again)`}`,
    `  You said:    "${source.say}"`,
    `  Each event:  ${source.auto ? "goes to the project's Manager without asking you (--auto)" : 'waits for your approval in "tropero inbox"'}`,
    `  Limits:      ${source.perDay} ${source.perDay === 1 ? "event" : "events"} a day${source.tokensPerDay > 0 ? `; ${tokens(source.tokensPerDay)} tokens a day across the project's sessions, counted from the day's first event` : ""}`,
    `  Manager:     the one open in the project; when none is, tropero opens one on ${source.provider}`,
  ];
}

function placeOf(home: string, directory: string): { root: string; trusted: boolean } {
  const project = keyOf(locateProject(directory));
  return { root: projectRoot(project), trusted: new TrustStore(home).isTrusted(project) };
}

export interface TriggerShown {
  name: string;
  url: string;
  lines: string[];
  /** The same in few words, as label and value, for a screen. For example `["Limits", "5 events a day"]`. */
  facts: Array<[string, string]>;
  /** What the form of the plugin starts with, each as the user would type it. */
  form: { say: string; perDay: string; tokensPerDay: string; from: string };
  /** Any of `ask` (each event waits for the user), `auto`, `change`, `remove`. Without a usable secret only `remove`. */
  acts: string[];
}

/**
 * What "tropero trigger list" prints, from the files; `seen` adds what the running daemon counted. `port`: where deliveries arrive.
 * `problem` goes to the error stream.
 */
export function listTriggers(home: string, seen: TriggerSeen | null, port: number): { shown: TriggerShown[]; notes: string[]; problem: string | null } {
  const files = new TriggerFiles(home);
  const problem = files.problem;
  const shown = files.sources().map((source): TriggerShown => {
    const place = placeOf(home, source.project);
    const lines = describeTrigger(source, place.trusted, place.root);
    const secret = problem !== null || files.secretOf(source.name) !== null;
    const facts: Array<[string, string]> = [
      ["Listens to", `${source.on.join(", ")} in ${source.repo}`],
      ["Written by", source.from.length > 0 ? source.from.join(", ") : "Owner, members, collaborators"],
      ["Project", `${place.root}${place.trusted ? "" : " (not trusted: events are held)"}`],
      ["Instruction", source.say],
      ["Each event", source.auto ? "Goes to the Manager without asking" : "Waits for your approval"],
      ["Limits", `${source.perDay} ${source.perDay === 1 ? "event" : "events"} a day${source.tokensPerDay > 0 ? `, ${tokens(source.tokensPerDay)} tokens a day` : ""}`],
      ["Manager", `Opened on ${source.provider} when none is open`],
    ];
    if (!secret) facts.push(["Secret", "Not usable: remove the trigger and add it again"]);
    if (!secret) {
      lines.push(`  Secret:      none that can be used in ${files.secretsPath} (missing, or shorter than 16 characters), so every delivery is refused. Run "tropero trigger remove ${source.name}", add the trigger again, and set its new secret in the webhook.`);
    }
    const entry = seen?.sources.find((candidate) => candidate.source.name === source.name);
    if (entry) {
      const { today } = entry;
      const took = today.taken + today.asked + today.acted;
      lines.push(
        `  Today:       ${took} passed the checks${took > 0 ? ` (${today.acted} passed on to a Manager, ${today.asked} put to you, ${today.taken} not acted on yet)` : ""}, ${today.held} held${entry.tokensToday > 0 ? `; ${tokens(entry.tokensToday)} tokens used in the project since today's first event` : ""}`,
        `  Next event:  ${seen?.stopped && source.auto ? 'is held: you halted every session with "tropero halt --all"; "tropero resume --all" lifts that' : entry.manager ? `goes to ${entry.manager}` : "opens a Manager"}`,
        `  Deliveries since the daemon started: ${describeAnswers(entry.answers) || "none"}`,
      );
      facts.push(
        ["Today", `${took} passed, ${today.held} held${entry.tokensToday > 0 ? `, ${tokens(entry.tokensToday)} tokens used` : ""}`],
        ["Next event", seen?.stopped && source.auto ? "Held: every session is halted" : entry.manager ? `Goes to ${entry.manager}` : "Opens a Manager"],
        ["Deliveries", describeAnswers(entry.answers) || "None since the start"],
      );
    }
    return {
      name: source.name,
      url: `http://127.0.0.1:${port}/hooks/${source.name}`,
      lines,
      facts,
      form: { say: source.say, perDay: String(source.perDay), tokensPerDay: source.tokensPerDay === 0 ? "0" : tokens(source.tokensPerDay), from: source.from.join(",") },
      acts: secret && problem === null ? [source.auto ? "ask" : "auto", "change", "remove"] : problem === null ? ["remove"] : [],
    };
  });
  const notes =
    shown.length === 0
      ? problem
        ? []
        : ['No trigger is set up. Add one with: tropero trigger add <name> --repo <owner/name> --on <event> --say "<your standing instruction>"']
      : !seen
        ? ['The daemon is not running: deliveries are refused until "tropero serve" runs.']
        : seen.unknown > 0
          ? [`${seen.unknown} ${seen.unknown === 1 ? "delivery" : "deliveries"} since the daemon started went to an address no trigger has.`]
          : [];
  return { shown, notes, problem };
}

export function removeTrigger(home: string, name: string): string {
  if (!new TriggerFiles(home).remove(name)) throw new Error(`No trigger is called "${name}". "tropero trigger list" shows the ones there are.`);
  return [
    `Removed the trigger "${name}" and its secret. Deliveries to its address are refused from now on, and an event from it that still waits in "tropero inbox" is not passed on if you approve it.`,
    "Remove the webhook in the repository's settings as well, or stop the forwarder: GitHub keeps sending until then.",
  ].join("\n");
}

/** What "tropero trigger add" takes, as typed. What is left out keeps the value the trigger has (with `replace`) or gets the default. */
export interface TriggerInput {
  project?: string | undefined;
  provider?: string | undefined;
  repo?: string | undefined;
  on?: string | undefined;
  say?: string | undefined;
  from?: string | undefined;
  auto?: boolean | undefined;
  perDay?: string | undefined;
  tokensPerDay?: string | undefined;
}

export interface TriggerPut {
  /** What to print first. With a new secret the command line goes on to print it, with how to set up the webhook. */
  lines: string[];
  secret: string | null;
  url: string;
  source: TriggerSource;
  /** The GitHub event types the webhook must send. For example `["issues", "issue_comment"]`. */
  types: string[];
}

const typesOf = (entry: { on: string[] }) => [...new Set(entry.on.map((event) => event.split(".")[0] as string))];

/**
 * Adds a trigger, or with `replace` changes one and keeps its secret. `cwd`: the folder a project is taken from when none is named and
 * the trigger has none yet. `keepSecret`: refuse when the change would make a new secret, since the caller has no way to show it (D128).
 * `port`: where deliveries arrive, when the caller is the daemon that listens there; left out, the port of the settings file.
 */
export function putTrigger(home: string, name: string, input: TriggerInput, options: { replace: boolean; cwd: string; keepSecret?: boolean; port?: number }): TriggerPut {
  const files = new TriggerFiles(home);
  const listed = (text: string | undefined) => text?.split(",").map((entry) => entry.trim()).filter(Boolean);
  const before = options.replace ? files.sources().find((entry) => entry.name === name) : undefined;
  if (options.keepSecret && (!before || files.secretOf(name) === null)) {
    throw new Error(
      before
        ? `The trigger "${name}" has no secret that can be used, and a new one is shown only at the command line. Run "tropero trigger remove ${name}", add the trigger again, and set its new secret in the webhook.`
        : `No trigger is called "${name}". A trigger is added at the command line, which prints its secret once: tropero trigger add ${name} --repo <owner/name> --on <event> --say "<your standing instruction>"`,
    );
  }
  const config = loadConfig(home);
  const directory = path.resolve(input.project ?? before?.project ?? options.cwd);
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`There is no folder at ${directory}.`);
  if (locateProject(directory).gitCommonDir === null) {
    throw new Error(`${directory} is not inside a Git repository. The events of a trigger go to the Manager of a project, and a Manager works by giving each piece of work to a Lead on a branch of its own.`);
  }
  const provider = input.provider ?? before?.provider ?? config.get<string>("lead.provider");
  if (typeof provider !== "string" || !provider.includes("/")) {
    throw new Error('trigger add needs --provider <provider/model> for the Manager it opens, for example "--provider claude/claude-sonnet-5-5"; or set it once with: tropero config set lead.provider <provider/model>');
  }
  const source = checkSource({
    name,
    repo: input.repo ?? before?.repo,
    project: realpathSync(directory),
    on: listed(input.on) ?? before?.on,
    say: input.say ?? before?.say,
    from: listed(input.from) ?? before?.from,
    auto: input.auto ?? before?.auto ?? false,
    perDay: input.perDay === undefined ? before?.perDay : Number(input.perDay),
    tokensPerDay: input.tokensPerDay === undefined ? before?.tokensPerDay : input.tokensPerDay.trim() === "0" ? 0 : parseTokens(input.tokensPerDay),
    provider,
  });
  const secret = files.add(source, { replace: options.replace });
  const place = placeOf(home, source.project);
  const url = `http://127.0.0.1:${options.port ?? config.get<number>("port")}/hooks/${source.name}`;
  const lines = [`${options.replace ? "Changed" : "Added"} the trigger "${source.name}".`, ...describeTrigger(source, place.trusted, place.root)];
  if (secret === null) {
    lines.push(`Its secret and its address (${url}) are unchanged.`);
    if (before && before.repo !== source.repo) lines.push(`Add the webhook to ${source.repo}, with the same secret: deliveries from ${before.repo} are ignored from now on.`);
    const added = before ? typesOf(source).filter((type) => !typesOf(before).includes(type)) : [];
    if (added.length > 0) lines.push(`The webhook must now also send: ${added.join(", ")} (its events in the repository's settings, or --events of your forwarder).`);
    if (before && (before.say !== source.say || before.repo !== source.repo || before.project !== source.project)) {
      lines.push('An event that arrived before this change is not passed on any more: approving it in "tropero inbox" does nothing. Deliver it again from the repository\'s webhook settings if you still want it.');
    }
  }
  return { lines, secret, url, source, types: typesOf(source) };
}

export interface DefinitionsShown {
  project: string;
  trusted: boolean;
  layers: ReturnType<typeof loadRoster>["layers"];
  definitions: AgentDefinition[];
  /** One row for each definition: name, enabled, provider, capabilities, agents, layers. */
  rows: string[][];
  notes: string[];
}

/** What "tropero definitions --cwd <dir>" prints: the agent types a session in that folder can delegate to. */
export function definitionsShown(home: string, cwd: string): DefinitionsShown {
  const resolved = resolveRosterDirs({ cwd, home });
  const roster = loadRoster(resolved.dirs);
  const definitions = [...roster.definitions.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    project: resolved.project.root,
    trusted: resolved.trusted,
    layers: roster.layers,
    definitions,
    rows: definitions.map((definition) => [
      definition.name,
      definition.enabled ? "yes" : "no",
      definition.provider ? `${definition.provider}${definition.model ? `/${definition.model}` : ""}` : "(inherit)",
      definition.capabilities ? definition.capabilities.join(",") || "(none)" : "(all)",
      definition.agents.join(",") || "-",
      definition.sources.map((source) => source.layer).join(" < "),
    ]),
    notes: [
      ...roster.layers.map((layer) => `${layer.layer}: ${layer.files} file(s) in ${layer.dir}`),
      ...(resolved.trusted ? [] : [`project and private layers skipped: ${resolved.project.root} is not trusted (run "tropero trust")`]),
    ],
  };
}
