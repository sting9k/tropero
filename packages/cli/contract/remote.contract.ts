/**
 * On real Paseo, mail between machines (D111-D113): two troperos on two Paseo daemons, and only the first daemon has registered the second.
 * Two real Leads find each other, ask and answer; then mail goes both ways exactly once, also when the second daemon is stopped midway.
 *
 * Also needs `TROPERO_PASEO_PEER_URL` (the second daemon, registered on the `TROPERO_PASEO_URL` daemon with `paseo host add`) and
 * `TROPERO_PASEO_PEER_HOME` (its home directory, to stop and start it).
 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import { sleep, type HostSessionId } from "@tropero/core";
import { PASSIVE_LEAD, createHarness, family, nonce, paseoBin, providers, skip, until } from "./harness.ts";

const peerUrl = process.env.TROPERO_PASEO_PEER_URL;
const peerHome = process.env.TROPERO_PASEO_PEER_HOME ?? null;
const claude = providers.find((provider) => family(provider) === "claude");
const MINUTE = 60_000;

type Harness = ReturnType<typeof createHarness>;
const paseoDaemon = (command: "stop" | "start") => promisify(execFile)(paseoBin, ["daemon", command, "--home", peerHome as string], { timeout: 120_000 });
/** For example `lead-1@beta`; waits until both sides' sweeps have seen each other. */
const farPeer = (h: Harness, seat: string, handle: string) =>
  until(async () => new RegExp(`\\b${handle}@[A-Za-z0-9._-]+`).exec((await h.call(seat, "list_peers")).text)?.[0], `${seat} to see ${handle} on the other machine`, 3 * MINUTE);
/** Then waits longer, so a second delivery (if any) has time to show. */
async function arrivesOnce(h: Harness, seat: HostSessionId, from: string, code: string, timeoutMs = 3 * MINUTE): Promise<void> {
  await until(async () => (await h.mailFrom(seat, from)).some((body) => body.includes(code)), `${code} from ${from} to be read`, timeoutMs);
  await sleep(15_000);
  assert.equal((await h.mailFrom(seat, from)).filter((body) => body.includes(code)).length, 1, `${code} is read exactly once`);
}
/** The real Lead calls `message_peer` itself: it cannot be called for it from the command line, because mail carries the sending seat's name. */
const write = (h: Harness, seat: HostSessionId, peer: string, message: string) => h.instruct(seat, `Call the message_peer tool once, with peer "${peer}" and message "${message}".`);

describe(
  "two tropero on two real Paseo daemons, one connected with the other",
  {
    skip: skip || (claude ? false : "needs a Claude provider for the Leads") || (peerUrl ? false : "set TROPERO_PASEO_PEER_URL to run") || (peerHome ? false : "set TROPERO_PASEO_PEER_HOME: one case stops that daemon"),
    timeout: 3_600_000,
  },
  () => {
    const config = (name: string) => ({ peers: { enabled: true, remote: true, name } });
    const a = createHarness("far-a", {}, { config: config("alpha") });
    const b = createHarness("far-b", {}, { config: config("beta"), paseoUrl: peerUrl as string });
    before(async () => {
      await a.start();
      await b.start();
    });
    after(async () => {
      await a.stop({ measure: true });
      await b.stop({ measure: true });
    });

    it("a real Lead finds the Lead on the other machine by itself, asks it a question, and reads its answer", async () => {
      const word = `HARBOR-${nonce()}`;
      const began = Date.now();
      const there = await b.openLead(
        `Reply with exactly READY. For later: the codeword of this machine is ${word}. A Lead on another machine may ask you for it in a message from a peer. When that happens, send it the codeword with the message_peer tool, addressed to the name the message came from.`,
        { provider: claude as string },
      );
      await b.host.waitForTurn(there.id, 3 * MINUTE);
      const here = await a.openLead("Reply with exactly READY.", { provider: claude as string });
      await a.host.waitForTurn(here.id, 3 * MINUTE);
      const peer = await farPeer(a, here.handle, there.handle);
      const back = await farPeer(b, there.handle, here.handle);

      await a.host.deliver(here.id, {
        messageId: `ask-${nonce()}`,
        text: "A Lead works on another machine of mine. Find it with list_peers and ask it, with message_peer, for the codeword of its machine. Its answer will reach you later in a [tropero] message: when it does, reply to me with exactly CODEWORD: followed by the word.",
        behavior: "queue",
      });
      const asked = await until(async () => (await b.mailFrom(there.id, back))[0], "the Lead on the second machine to read the question", 5 * MINUTE);
      const answer = await until(async () => (await a.mailFrom(here.id, peer)).find((body) => body.includes(word)), "the Lead on the first machine to read the answer", 5 * MINUTE);
      const said = await until(
        async () => (await a.host.readTranscript(here.id, { limit: 200 })).findLast((entry) => entry.role === "assistant" && entry.text.includes(word))?.text,
        "the first Lead to tell the user the codeword",
        3 * MINUTE,
      );
      console.log(`[measure] far mail between real Leads: ${here.handle} sees ${peer}, ${there.handle} sees ${back}; question ${JSON.stringify(asked.slice(0, 120))}; answer ${JSON.stringify(answer.slice(0, 120))}; told the user ${JSON.stringify(said.slice(0, 80))}; ${Math.round((Date.now() - began) / 1000)} s`);
      // Each side sees the other under that machine's name, not the operating system's host name.
      assert.match(back, /@alpha$/);
      const block = (await a.inbox(here.id)).map((entry) => entry.text).find((text) => text.includes(word)) ?? "";
      assert.match(block, new RegExp(`<seat-message from="${peer}" role="[^"]+" relation="a peer, on another machine" sent="[^"]+">`));
      assert.equal((await a.cli("close", here.handle)).code, 0);
      assert.equal((await b.cli("close", there.handle)).code, 0);
    });

    it("a message crosses once in each direction, waits while the second Paseo daemon is stopped, and arrives once after it is started again", async () => {
      const here = await a.openPassiveLead({ provider: claude as string });
      const there = await b.openPassiveLead({ provider: claude as string });
      const peer = await farPeer(a, here.handle, there.handle);
      const back = await farPeer(b, there.handle, here.handle);

      const [first, second, third, fourth] = [nonce(), nonce(), nonce(), nonce()].map((code) => `PARCEL-${code}`) as [string, string, string, string];
      await write(a, here.id, peer, `The first parcel is ${first}.`);
      await arrivesOnce(b, there.id, back, first);
      await write(b, there.id, back, `The second parcel is ${second}.`);
      await arrivesOnce(a, here.id, peer, second);

      // The second daemon stops: mail waits on the sending machine, the person sees it in `tropero status`, and nothing is lost.
      await paseoDaemon("stop");
      await write(a, here.id, peer, `The third parcel is ${third}.`);
      await until(async () => /1 message waiting for it/.test((await a.cli("status")).out), "tropero status on the first machine to show the waiting message", 2 * MINUTE);
      await sleep(20_000);
      const started = Date.now();
      await paseoDaemon("start");
      await arrivesOnce(b, there.id, back, third, 10 * MINUTE);
      console.log(`[measure] far mail across a stopped daemon: tropero status showed the message waiting; it was read ${Math.round((Date.now() - started) / 1000)} s after the daemon was started again`);
      await write(b, there.id, back, `The fourth parcel is ${fourth}.`);
      await arrivesOnce(a, here.id, peer, fourth, 5 * MINUTE);
      await until(async () => !/message waiting|messages waiting/.test((await a.cli("status")).out), "nothing to wait on the first machine", 2 * MINUTE);
    });
  },
);
