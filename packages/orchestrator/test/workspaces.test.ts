import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import type { SessionRow } from "@tropero/ledger";
import { TOOLS, quiesce, reply, shop, world, type World } from "./world.ts";

/** Workspace mà phiên host hiện tại của một ghế đang ở. */
const workspaceOf = async (w: World, seat: SessionRow) => (await w.host.getSession((w.ledger.getSession(seat.id) as SessionRow).hostSessionId))?.workspaceId as string;
/** Tên các workspace người thấy trong app của host, theo id. Workspace đã bị archive không có ở đây. */
const titles = async (w: World) => new Map((await w.host.listWorkspaces()).map((workspace) => [workspace.id, workspace.title]));
const titleOf = async (w: World, workspaceId: string) => (await titles(w)).get(workspaceId);

describe("the workspace of a seat on the host", () => {
  it("carries the name of the seat and of its project from the moment the seat opens, for a Lead, a Manager and the Lead of a piece of work", async () => {
    const s = await shop();
    const project = path.basename(s.dir);
    const lead = await s.give();

    assert.equal(await titleOf(s.w, await workspaceOf(s.w, s.w.lead)), "lead-1 · tmp");
    assert.equal(await titleOf(s.w, await workspaceOf(s.w, s.manager)), `manager-1 · ${project}`);
    // Lead của một việc chạy trong worktree riêng, và mang tên repo mà việc đó thuộc về.
    assert.equal(await titleOf(s.w, await workspaceOf(s.w, lead)), `lead-2 · ${project}`);
  });

  it("is kept when the seat moves to a fresh session: one workspace however often the seat is renewed", async () => {
    const w = await world({}, TOOLS);
    const first = await workspaceOf(w, w.lead);
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });

    assert.equal(await workspaceOf(w, w.lead), first);
    assert.deepEqual([...(await titles(w))], [[first, "lead-1 · tmp"]]);
  });

  it("is replaced by a new one, with the same name, when the user archived it before the seat was renewed, and the fresh session keeps its tools", async () => {
    const w = await world({}, TOOLS);
    const first = await workspaceOf(w, w.lead);
    w.host.archiveWorkspace(first);
    await w.orchestrator.renewSeat({ session: "lead-1", note: false });

    const second = await workspaceOf(w, w.lead);
    assert.notEqual(second, first);
    assert.deepEqual([...(await titles(w))], [[second, "lead-1 · tmp"]]);
    const fresh = w.ledger.getSession(w.lead.id) as SessionRow;
    const server = w.host.specOf(fresh.hostSessionId)?.mcpServers?.tropero;
    const token = /^Bearer (\S+)$/.exec((server?.type === "http" && server.headers?.Authorization) || "")?.[1] as string;
    assert.equal(w.ledger.resolveToken(token), w.lead.id, "the token given to the fresh session is valid");
    await quiesce(w);
  });

  it("reads as closed once the seat is closed, and stays where it is", async () => {
    const w = await world({}, TOOLS);
    const workspace = await workspaceOf(w, w.lead);
    await w.orchestrator.closeSeat({ session: "lead-1" });
    await quiesce(w);

    assert.deepEqual([...(await titles(w))], [[workspace, "lead-1 (closed)"]]);
  });

  it("is named at a later sweep when the host did not answer at the time, without failing what the user asked for", async () => {
    const w = await world({}, TOOLS);
    w.host.failRename("The host did not respond.");
    const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: "/tmp", prompt: reply("READY") });
    await w.orchestrator.closeSeat({ session: "lead-1" });
    await quiesce(w);
    assert.deepEqual([await titleOf(w, await workspaceOf(w, chief)), await titleOf(w, await workspaceOf(w, w.lead))], [reply("READY"), "lead-1 · tmp"], "the names the host had");

    w.host.failRename(null);
    await quiesce(w);
    assert.deepEqual([await titleOf(w, await workspaceOf(w, chief)), await titleOf(w, await workspaceOf(w, w.lead))], ["chief-1 · tmp", "lead-1 (closed)"]);
  });

  it("is named although the host refuses to name the workspace of another seat: one refusal does not hold the others back", async () => {
    const w = await world({}, TOOLS);
    const first = await workspaceOf(w, w.lead);
    const { renameWorkspace } = w.host;
    w.host.renameWorkspace = async (id, title) => {
      if (id === first) throw new Error("The host would not rename it.");
      return renameWorkspace.call(w.host, id, title);
    };
    await w.orchestrator.closeSeat({ session: "lead-1" });
    const chief = await w.orchestrator.openSeat({ role: "chief", provider: "fake/model", cwd: "/tmp", prompt: reply("READY") });
    assert.deepEqual([await titleOf(w, first), await titleOf(w, await workspaceOf(w, chief))], ["lead-1 · tmp", "chief-1 · tmp"]);
    // Món nợ ở lại cho vòng sau, và lần nào host từ chối cũng được báo.
    assert.deepEqual(w.ledger.workspacesOwed().map((owed) => owed.seat.handle), ["lead-1"]);
    assert.deepEqual([...new Set(w.errors.map(String))], ["Error: The host would not rename it."]);
  });

  it("is given up, without an error at every sweep, when the host no longer knows it", async () => {
    const w = await world({}, TOOLS);
    w.ledger.noteWorkspace(w.lead.id, "ws_gone");
    assert.deepEqual(w.ledger.workspacesOwed().map((owed) => owed.workspaceId), ["ws_gone"]);
    await quiesce(w);

    assert.deepEqual(w.ledger.workspacesOwed(), []);
  });

  it("is learned from the host for a seat that tropero took in without having opened it", async () => {
    const w = await world({}, TOOLS);
    // Như bộ đối soát nhận về một ghế sau khi tiến trình chết giữa lúc mở nó, hay một ghế mở trước khi tropero ghi workspace.
    const live = await w.host.createSession({ provider: "fake/model", cwd: "/tmp/notes", title: "lead-old" });
    const taken = w.ledger.insertSession({ host: w.host.info().host, hostSessionId: live.id, provider: "fake/model", role: "lead", cwd: "/tmp/notes", project: "/tmp/notes", handle: "lead-old" });
    await quiesce(w);

    assert.equal(await titleOf(w, await workspaceOf(w, taken)), "lead-old · notes");
  });
});
