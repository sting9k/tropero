/**
 * The long real run before a release (D124): tropero runs continuously, a small task for a real agent every few minutes, and every hour
 * a renewal of the Lead and a halt and resume. Measures the daemon's RSS and the ledger's size over time.
 *
 * Not part of `npm run test:paseo`: run by hand, it takes hours and real quota.
 *   TROPERO_PASEO_URL=… TROPERO_PASEO_PROVIDERS=… TROPERO_SOAK_MINUTES=180 node packages/cli/contract/soak.ts
 * `TROPERO_SOAK_EVERY_SECONDS` (240): time between two tasks. `TROPERO_SOAK_OUT`: file that gets one JSON line per sample.
 * Exits 1 when a condition of D124 is not met.
 */
import { appendFileSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { asHostSessionId, sleep } from "@tropero/core";
import { PASSIVE_LEAD, createHarness, nonce, providers, skip, workerFor } from "./harness.ts";

const MINUTE = 60_000;
const minutes = Number(process.env.TROPERO_SOAK_MINUTES ?? 180);
const everyMs = Number(process.env.TROPERO_SOAK_EVERY_SECONDS ?? 240) * 1000;
const out = process.env.TROPERO_SOAK_OUT ?? null;
/** RSS is compared with this mark: after the first 15 minutes, or after a fifth of a short run. */
const baselineAt = Math.min(15 * MINUTE, (minutes * MINUTE) / 5);
/** The final RSS may not exceed the mark by more than this (D124). */
const RSS_GROWTH_MAX = 1.25;

if (skip) {
  console.error(skip);
  process.exit(2);
}

const h = createHarness("soak");
const sizeOf = (file: string) => statSync(file, { throwIfNoEntry: false })?.size ?? 0;
const ledgerBytes = () => sizeOf(path.join(h.home, "ledger.db")) + sizeOf(path.join(h.home, "ledger.db-wal"));

interface Sample {
  minute: number;
  rssMb: number;
  heapMb: number;
  ledgerKb: number;
  /** Without free pages and the WAL file, which make the file size jump with each clean-up. */
  usedKb: number;
  given: number;
  done: number;
  openSessions: number;
}
const samples: Sample[] = [];
const given: Array<{ agent: string; word: string; at: number; done: boolean }> = [];
let failures = 0;
const problem = (text: string) => {
  failures++;
  console.log(`[soak] PROBLEM: ${text}`);
};

await h.start();
const started = Date.now();
const until = started + minutes * MINUTE;
const elapsed = () => Math.round((Date.now() - started) / MINUTE);
let lead = await h.openPassiveLead();
const leadSession = async () => {
  const id = (await h.status()).sessions.find((session) => session.handle === lead.handle)?.hostSessionId;
  return id ? asHostSessionId(id) : null;
};
let nextTask = started;
let nextHourly = started + 60 * MINUTE;
let nextSample = started;

try {
  while (Date.now() < until) {
    if (Date.now() >= nextTask) {
      nextTask += everyMs;
      const provider = providers[given.length % providers.length] as string;
      const word = `SOAK-${nonce()}`;
      try {
        const agent = await h.delegate(lead.handle, { agent_type: workerFor(provider), title: `Report ${word}`, task: `Report exactly the word ${word} as your result.` });
        given.push({ agent, word, at: Date.now(), done: false });
      } catch (error) {
        problem(`task ${given.length + 1} was not accepted: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // A task is done when its result entered a turn of the Lead; not within 10 minutes, it is a task with no outcome.
    const current = await leadSession();
    for (const task of given.filter((entry) => !entry.done)) {
      const blocks = current ? await h.resultBlocks(current, task.agent).catch(() => []) : [];
      if (blocks.some((block) => block.includes(task.word))) task.done = true;
      else if (Date.now() - task.at > 10 * MINUTE) {
        task.done = true;
        problem(`${task.agent} had no result in the Lead's session after 10 minutes`);
      }
    }
    if (Date.now() >= nextHourly && given.every((entry) => entry.done)) {
      nextHourly += 60 * MINUTE;
      // Every hour: halt everything and resume, and renew the Lead. Old results are in the old session, so only when no task is in progress.
      for (const argv of [["halt", "--all"], ["resume", "--all"], ["renew", lead.handle]]) {
        const done = await h.cli(...argv);
        if (done.code !== 0) problem(`tropero ${argv.join(" ")} failed: ${done.err.trim()}`);
      }
      const now = (await h.status()).sessions.find((session) => session.handle === lead.handle);
      if (now) lead = { id: h.track(now.hostSessionId), handle: lead.handle };
      console.log(`[soak] minute ${elapsed()}: halted and resumed every session, renewed ${lead.handle}`);
    }
    if (Date.now() >= nextSample) {
      nextSample += MINUTE;
      const status = await h.status();
      const sample: Sample = {
        minute: elapsed(),
        rssMb: status.memory.rssMb,
        heapMb: status.memory.heapUsedMb,
        ledgerKb: Math.round(ledgerBytes() / 1024),
        usedKb: status.counters["ledger.usedKb"] ?? 0,
        given: given.length,
        done: given.filter((entry) => entry.done).length,
        openSessions: status.counters["ledger.openSessions"] ?? 0,
      };
      samples.push(sample);
      if (out) appendFileSync(out, `${JSON.stringify(sample)}\n`);
      if (sample.minute % 15 === 0) console.log(`[soak] ${JSON.stringify(sample)}`);
    }
    await sleep(5_000);
  }

  // Wait for the last tasks, then check the three conditions of D124.
  const deadline = Date.now() + 10 * MINUTE;
  while (given.some((entry) => !entry.done) && Date.now() < deadline) {
    const current = await leadSession();
    for (const task of given.filter((entry) => !entry.done)) {
      if (current && (await h.resultBlocks(current, task.agent).catch(() => [])).some((block) => block.includes(task.word))) task.done = true;
    }
    await sleep(5_000);
  }
  for (const task of given.filter((entry) => !entry.done)) problem(`${task.agent} had no result in the Lead's session at the end`);
  const status = await h.status();
  const baseline = samples.find((sample) => sample.minute * MINUTE >= baselineAt) ?? (samples[0] as Sample);
  const last = { rssMb: status.memory.rssMb, usedKb: status.counters["ledger.usedKb"] ?? 0 };
  const first = samples[0]?.usedKb ?? 0;
  const peak = Math.max(...samples.map((sample) => sample.rssMb), last.rssMb);
  if (last.rssMb > baseline.rssMb * RSS_GROWTH_MAX) problem(`memory grew from ${baseline.rssMb} MB at minute ${baseline.minute} to ${last.rssMb} MB at the end, more than ${Math.round((RSS_GROWTH_MAX - 1) * 100)}%`);
  const errors = readFileSync(path.join(h.home, "daemon.log"), "utf8").split("\n").filter((line) => /^(\[tropero\] )?error\b/i.test(line));
  if (errors.length > 0) problem(`${errors.length} error line(s) in the daemon log, the first: ${errors[0]}`);
  if (status.openRequests !== 0) problem(`${status.openRequests} task(s) still open at the end`);
  console.log(
    `[measure] soak: ${minutes} min on a real Paseo daemon, ${given.length} tasks given, ${given.filter((entry) => entry.done).length} with a result read by the Lead; ` +
      `daemon memory ${baseline.rssMb} MB at minute ${baseline.minute}, ${last.rssMb} MB at the end, peak ${peak} MB; ledger rows ${first} kB at the start, ${last.usedKb} kB at the end, ${given.length > 0 ? Math.round((last.usedKb - first) / given.length) : 0} kB a task; ` +
      `report reminders ${status.counters.nudges ?? 0}; problems ${failures}`,
  );
} finally {
  await h.stop();
}
process.exit(failures === 0 ? 0 : 1);
