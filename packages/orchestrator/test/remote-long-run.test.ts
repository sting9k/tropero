import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { RouteFault } from "@tropero/host";
import type { SessionRow } from "@tropero/ledger";
import { MINUTE, project, quiesce, seeded, until, world, type World } from "./world.ts";

const HOUR = 60 * MINUTE;
const STEPS = 500;

describe("a long run of two tropero on two hosts whose sessions write to each other", () => {
  for (const seed of [20261204, 7, 4242]) {
    it(`delivers every message exactly once and in the order it was sent, through a link that fails at every point, both tropero being killed, clocks that drift apart and old text expiring; a message for a session that gets closed is read or its sender is told; nothing stays in a mailbox or in memory (seed ${seed})`, async () => {
      const random = seeded(seed);
      const pick = <T>(...options: T[]) => options[Math.floor(random() * options.length)] as T;
      const tuning = (name: string) => ({ peers: true, home: project(), expireAfterMs: 6 * HOUR, retentionMs: 2 * HOUR, remote: { enabled: true, everyMs: 24 * HOUR, name }, limits: { mailPerHour: 1_000_000 } });
      const a = await world({ serverId: "srv_alpha00000001" }, tuning("laptop"));
      const b = await world({ serverId: "srv_beta000000002" }, tuning("devbox"));
      await a.orchestrator.settled();
      await b.orchestrator.settled();
      a.host.link(b.host, "devbox");
      const open = (w: World, role: "lead" | "manager") => w.orchestrator.openSeat({ role, provider: "fake/model", cwd: project() });
      const managers = { a: await open(a, "manager"), b: await open(b, "manager") };
      // Ghế sẽ bị dừng rồi bị đóng giữa ca, lúc còn thư chưa đọc.
      const doomed = await open(b, "lead");
      const scan = (w: World) => w.orchestrator.carryRemote();
      for (const w of [a, b, a, b]) await scan(w);

      const routes = [
        { from: a, sender: a.lead, peer: "lead-1@devbox", to: b, reader: b.lead },
        { from: b, sender: b.lead, peer: "lead-1@laptop", to: a, reader: a.lead },
        { from: a, sender: managers.a, peer: "manager-1@devbox", to: b, reader: managers.b },
        { from: b, sender: managers.b, peer: "manager-1@laptop", to: a, reader: managers.a },
        { from: a, sender: a.lead, peer: "lead-2@devbox", to: b, reader: doomed },
      ];
      const sent: Array<{ body: string; route: (typeof routes)[number] }> = [];
      let refused = 0;
      const send = async (route: (typeof routes)[number]) => {
        const body = `Note ${String(sent.length + refused + 1).padStart(4, "0")} of the run.`;
        const result = await route.from.tool(route.sender, "message_peer", { peer: route.peer, message: body });
        // Một thư bị từ chối ngay ở máy gửi (quá số thư đang chờ, ghế đã rời danh bạ, máy kia im quá lâu) không được tới nơi.
        if (result.isError) refused++;
        else sent.push({ body, route });
      };
      const restart = async (w: World) => {
        await w.orchestrator.settled();
        w.crash();
        await w.boot();
      };
      const faults: RouteFault[] = ["before_write", "after_write", "read"];
      let cut = false;
      /** Thư mà ghế sắp bị đóng chưa đọc lúc nó đóng, theo báo cáo của chính lệnh đóng. */
      const unreadAtClose: string[] = [];

      for (let step = 1; step <= STEPS; step++) {
        if (step === 170) await b.orchestrator.haltSeats({ session: "lead-2" });
        if (step === 340) unreadAtClose.push(...(await b.orchestrator.closeSeat({ session: "lead-2" })).mail.map((mail) => mail.body));
        const roll = random();
        if (roll < 0.3) await send(pick(...routes));
        else if (roll < 0.55) await scan(a);
        else if (roll < 0.8) await scan(b);
        else if (roll < 0.86) a.host.failRoute(b.host.serverId, pick(...faults));
        else if (roll < 0.89) a.host.cutLink(b.host.serverId, (cut = !cut));
        else if (roll < 0.93) await restart(pick(a, b));
        else if (roll < 0.97) pick(a, b).advance(Math.floor(random() * (random() < 0.2 ? 30 * HOUR : 40 * MINUTE)));
        else await pick(a, b).orchestrator.pump();
      }

      a.host.cutLink(b.host.serverId, false);
      const queued = () => a.ledger.remote.counts().queued + b.ledger.remote.counts().queued;
      const onWire = async (w: World) => (await w.host.findWorkspaces("tropero.mailbox")).flatMap((box) => Object.keys(box.notes)).filter((key) => key.startsWith("tropero.mail.") || key.startsWith("tropero.ack."));
      await until(
        async () => {
          await scan(a);
          await scan(b);
          return queued() === 0 && (await onWire(a)).length + (await onWire(b)).length === 0;
        },
        "every record to be answered and cleared",
        10_000,
      );
      await quiesce(a);
      await quiesce(b);

      const transcript = async (w: World, seat: SessionRow) => (await w.inboxOf(seat)).join("\n");
      const texts = new Map<SessionRow, string>();
      for (const route of routes) if (!texts.has(route.reader)) texts.set(route.reader, await transcript(route.to, route.reader));
      const arrivals = (reader: SessionRow, body: string) => (texts.get(reader) as string).split(`\n${body}\n</seat-message>`).length - 1;
      await until(
        async () => {
          for (const route of routes) texts.set(route.reader, await transcript(route.to, route.reader));
          return sent.every(({ body, route }) => route.reader === doomed || arrivals(route.reader, body) > 0);
        },
        "every message for an open session to be read",
        10_000,
      );
      for (const { body, route } of sent) {
        if (route.reader !== doomed) assert.equal(arrivals(route.reader, body), 1, `${body} from ${route.sender.handle} arrives once at ${route.peer}`);
        else assert.ok(arrivals(doomed, body) <= 1, `${body} is not read twice`);
      }
      // Ghế bị đóng. Thư nó chưa đọc lúc đóng: người gửi ở máy kia được báo về từng thư đúng một lần (thư đã quá hạn lưu ở máy
      // gửi thì lời báo chỉ còn giờ gửi, nên ở đây đếm dòng). Thư tới sau lúc đóng: bị từ chối, và người gửi được báo. Không thư
      // nào rơi vào im lặng. (Thư đã vào phiên mà chưa có biên nhận lúc đóng được báo là "không có dấu hiệu đã đọc", như D108.)
      const lines = async (opening: RegExp) => (await a.inboxOf(a.lead)).filter((text) => opening.test(text)).flatMap((text) => text.split("\n").filter((line) => line.startsWith("- sent ")));
      const lost = await lines(/^\[tropero\] Automated system notice\. lead-2@devbox was closed/);
      const refusedThere = await lines(/^\[tropero\] Automated system notice\. A message you sent to lead-2@devbox was not delivered: that session was closed/);
      assert.ok(unreadAtClose.length > 0, "the run closed a session with messages it had not read");
      assert.equal(lost.length, unreadAtClose.length, "the sender is told once about each message that was unread when its reader was closed");
      for (const { body } of sent.filter((entry) => entry.route.reader === doomed)) {
        const ends = { read: arrivals(doomed, body) === 1, unread: unreadAtClose.includes(body), refused: refusedThere.filter((line) => line.includes(`"${body}"`)).length };
        assert.ok(ends.refused <= 1 && !(ends.refused === 1 && (ends.read || ends.unread)) && (ends.read || ends.unread || ends.refused === 1), `${body} was read, or reported unread, or refused: ${JSON.stringify(ends)}`);
      }
      for (const route of routes) {
        const order = sent.filter((entry) => entry.route === route && arrivals(route.reader, entry.body) === 1).map((entry) => (texts.get(route.reader) as string).indexOf(`\n${entry.body}\n</seat-message>`));
        assert.deepEqual(order, [...order].sort((x, y) => x - y), `messages from ${route.sender.handle} to ${route.peer} are read in the order they were sent`);
      }
      assert.ok(sent.length > 60, `the run sent enough messages to mean something (${sent.length}, ${refused} refused)`);

      for (const w of [a, b]) {
        const stats = w.orchestrator.stats();
        assert.ok((stats.remoteLooked ?? 0) <= 1 && (stats.remoteMet ?? 0) <= 1, `what a tropero remembers about other hosts is one entry a host (${stats.remoteLooked}, ${stats.remoteMet})`);
        assert.equal(w.ledger.remote.counts().hosts, 1);
        assert.deepEqual(w.ledger.check(), []);
      }
    });
  }
});
