// TN6: tạo worktree qua SDK, rồi archive: thư mục và branch còn hay mất.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { connect, log, short, sleep, SANDBOX } from "./lib.mjs";
const git = (cwd, ...a) => { try { return execFileSync("git", a, { cwd, encoding: "utf8" }).trim(); } catch (e) { return "GIT LỖI: " + short(String(e.stderr || e.message), 200); } };
const c = await connect(); const res = {};
const suffix = Date.now().toString(36);
async function make(tag) {
  const branch = `g0/${tag}-${suffix}`;
  const ws = await c.workspaces.create({ source: { kind: "worktree", cwd: SANDBOX, action: "branch-off", refName: "main", branchName: branch } });
  await sleep(1500); await ws.refresh().catch(() => {});
  return { ws, branch, dir: ws.directory };
}
const state = (dir, branch) => ({ dirExists: !!dir && fs.existsSync(dir), branchExists: git(SANDBOX, "branch", "--list", branch).includes(branch.split("/").pop()), worktreeListed: git(SANDBOX, "worktree", "list").includes(dir ?? "\0") });
try {
  // A: có commit chưa merge
  const A = await make("committed");
  res.A_dir = A.dir; res.A_before = state(A.dir, A.branch); res.A_headBranch = A.dir ? git(A.dir, "rev-parse", "--abbrev-ref", "HEAD") : null;
  if (A.dir) { fs.writeFileSync(path.join(A.dir, "a.txt"), "committed work\n"); git(A.dir, "add", "a.txt"); git(A.dir, "-c", "user.name=g0", "-c", "user.email=g0@example.invalid", "commit", "-q", "-m", "g0 commit"); }
  res.A_sha = A.dir ? git(A.dir, "rev-parse", "--short", "HEAD") : null;
  const ra = await c.workspaces.archive(A.ws.id).catch((e) => ({ error: String(e.message) })); await sleep(4000);
  res.A_archive = { archivedAt: ra.archivedAt ?? null, error: ra.error ?? null }; res.A_after = state(A.dir, A.branch);
  res.A_branchStillHasCommit = git(SANDBOX, "branch", "--contains", res.A_sha ?? "HEAD").includes(A.branch.split("/").pop());
  log("A", short(res, 900));
  // B: có thay đổi chưa commit
  const B = await make("dirty");
  res.B_dir = B.dir; res.B_before = state(B.dir, B.branch);
  if (B.dir) fs.writeFileSync(path.join(B.dir, "dirty.txt"), "uncommitted work\n");
  const rb = await c.workspaces.archive(B.ws.id).catch((e) => ({ error: String(e.message) })); await sleep(4000);
  res.B_archive = { archivedAt: rb.archivedAt ?? null, error: rb.error ?? null }; res.B_after = state(B.dir, B.branch);
  res.B_dirtyFileSurvived = !!B.dir && fs.existsSync(path.join(B.dir, "dirty.txt"));
  res.branchesNow = git(SANDBOX, "branch", "--list", "g0/*");
  res.worktreesNow = git(SANDBOX, "worktree", "list");
  log("B", short({ B_dir: res.B_dir, B_before: res.B_before, B_archive: res.B_archive, B_after: res.B_after, B_dirtyFileSurvived: res.B_dirtyFileSurvived }, 700));
} catch (e) { res.error = String(e?.stack ?? e); log("LỖI", res.error); }
finally { await c.close(); }
fs.writeFileSync(new URL("./out-tn6.json", import.meta.url), JSON.stringify(res, null, 2));
console.log(res.branchesNow, "\n", res.worktreesNow);
