import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { gitShim } from "./shim.ts";
import {
  addWorktree,
  advanceBranch,
  blockers,
  buildCandidate,
  changedPaths,
  checkoutDetached,
  diffStat,
  fileAt,
  gitVersion,
  inspectRemoval,
  isRebuildable,
  listWorktrees,
  nothingLost,
  removeWorktree,
  repoFacts,
  resolveCommit,
  treeState,
  validRebuildable,
  worktreeAt,
} from "@tropero/git";

const roots: string[] = [];
after(() => roots.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** Lệnh Git thường, như người dùng gõ: để dựng tình huống, không phải thứ được kiểm. */
const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

function write(root: string, file: string, text: string): void {
  mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
  writeFileSync(path.join(root, file), text);
}

function commit(root: string, message: string, files: Record<string, string> = {}): string {
  for (const [file, text] of Object.entries(files)) write(root, file, text);
  sh(root, "add", "-A");
  sh(root, "commit", "-q", "--allow-empty", "-m", message);
  return sh(root, "rev-parse", "HEAD");
}

/** Một repo có một commit trên `main`, và thư mục cho các worktree của nó. */
function repository(files: Record<string, string> = { "README.md": "one\n" }) {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-git-")));
  roots.push(root);
  const repo = path.join(root, "repo");
  mkdirSync(repo);
  sh(repo, "init", "-q", "-b", "main");
  sh(repo, "config", "user.name", "Test");
  sh(repo, "config", "user.email", "test@example.invalid");
  const base = commit(repo, "first", files);
  return { repo, base, at: (name: string) => path.join(root, "worktrees", name) };
}

const refs = (repo: string) => sh(repo, "for-each-ref", "--format=%(refname) %(objectname)");

describe("every Git command tropero runs", () => {
  it("runs no hook and no fsmonitor program that the repository's shared configuration names", async () => {
    const { repo, base, at } = repository();
    const marker = path.join(repo, "..", "ran");
    const script = path.join(repo, "..", "script.sh");
    writeFileSync(script, `#!/bin/sh\necho ran >> "${marker}"\n`);
    chmodSync(script, 0o755);
    // Thứ một agent có shell làm được từ worktree của nó: cấu hình dùng chung của repo.
    sh(repo, "config", "core.fsmonitor", script);
    mkdirSync(path.join(repo, "hooks"));
    writeFileSync(path.join(repo, "hooks", "post-checkout"), `#!/bin/sh\necho ran >> "${marker}"\n`);
    chmodSync(path.join(repo, "hooks", "post-checkout"), 0o755);
    sh(repo, "config", "core.hooksPath", path.join(repo, "hooks"));

    await treeState(repo);
    await addWorktree(repo, { path: at("a"), branch: "tropero/a", base, reason: "test" });
    assert.equal(existsSync(marker), false);

    // Cùng hai việc bằng Git thường thì chạy cả hai: phép kiểm trên không xanh vì cấu hình bị bỏ qua ở đâu đó khác.
    sh(repo, "status");
    sh(repo, "worktree", "add", "-q", "-b", "plain", at("plain"), base);
    assert.ok(existsSync(marker));
  });

  it("ignores GIT_ variables of the process it runs in", async () => {
    const { repo, base } = repository();
    const other = repository({ "other.txt": "x\n" });
    process.env.GIT_DIR = path.join(other.repo, ".git");
    try {
      assert.equal(await resolveCommit(repo, "HEAD"), base);
    } finally {
      delete process.env.GIT_DIR;
    }
  });

  it("knows which repository a directory belongs to, from any worktree and any subdirectory of it", async () => {
    const { repo, base, at } = repository({ "packages/a/x.txt": "x\n" });
    await addWorktree(repo, { path: at("w"), branch: "tropero/w", base, reason: "test" });
    const main = await repoFacts(path.join(repo, "packages/a"));
    const tree = await repoFacts(path.join(at("w"), "packages/a"));
    assert.deepEqual([main?.toplevel, main?.prefix, tree?.toplevel, tree?.prefix], [repo, "packages/a/", at("w"), "packages/a/"]);
    assert.equal(tree?.commonDir, main?.commonDir);
    assert.equal(await repoFacts(os.tmpdir()), null);
    assert.equal((await gitVersion())?.supported, true);
  });
});

describe("reading a repository while something else is changing it", () => {
  it("lists the worktrees again when the first listing died on a worktree that another command was removing", async () => {
    const { repo, base, at } = repository();
    await addWorktree(repo, { path: at("w"), branch: "tropero/w", base, reason: "tropero: lead-2" });
    // Lỗi đo được trên Git 2.54 khi một lệnh khác đang gỡ worktree `w`; ở đây lệnh liệt kê đầu tiên chết đúng như thế.
    const shim = gitShim(`case "$*" in *"worktree list"*) if mkdir "$SHIM/died" 2>/dev/null; then echo "fatal: failed to read '.git/worktrees/w/locked': No such file or directory" >&2; exit 128; fi;; esac`);
    try {
      assert.deepEqual((await listWorktrees(repo)).map((worktree) => worktree.path), [repo, at("w")]);
      assert.ok(existsSync(path.join(shim.dir, "died")), "the first listing died");
    } finally {
      shim.restore();
    }
  });

  it("answers that a ref is missing only when Git says so: where Git cannot read a repository at all, that is an error", async () => {
    const { repo, base } = repository();
    assert.deepEqual([await resolveCommit(repo, "main"), await resolveCommit(repo, "refs/heads/gone"), await resolveCommit(repo, `${base}^{tree}`)], [base, null, null]);
    await assert.rejects(resolveCommit(os.tmpdir(), "refs/heads/main"), /not a git repository/);
  });
});

describe("a worktree tropero creates", () => {
  it("is on a new branch at the given commit, locked, and creating it again changes nothing", async () => {
    const { repo, base, at } = repository();
    const later = commit(repo, "second", { "b.txt": "b\n" });
    const spec = { path: at("w"), branch: "tropero/w", base, reason: "tropero: lead-2" };
    await addWorktree(repo, spec);
    await addWorktree(repo, spec);
    const found = (await listWorktrees(repo)).find((worktree) => worktree.path === at("w"));
    assert.deepEqual([found?.branch, found?.head, found?.locked], ["tropero/w", base, true]);
    assert.notEqual(base, later);
    assert.equal(existsSync(path.join(at("w"), "b.txt")), false);
  });

  it("is refused when the branch name is taken, and the existing branch is left alone", async () => {
    const { repo, base, at } = repository();
    sh(repo, "branch", "tropero/w", base);
    await assert.rejects(addWorktree(repo, { path: at("w"), branch: "tropero/w", base, reason: "test" }), /already exists/);
    assert.equal(existsSync(at("w")), false);
  });
});

describe("the checkout where the user's commands run on a candidate commit", () => {
  it("is at exactly that commit each time: tracked files are reset, untracked ones go, ignored ones stay; it comes back when its directory was deleted", async () => {
    const { repo, base, at } = repository({ "README.md": "one\n", ".gitignore": "node_modules/\n" });
    const next = commit(repo, "second", { "README.md": "two\n", "new.txt": "new\n" });
    const dir = at("gates");

    await checkoutDetached(repo, { path: dir, commit: base, reason: "test" });
    assert.equal(sh(dir, "rev-parse", "HEAD"), base);
    assert.equal((await worktreeAt(repo, dir))?.branch, null);
    // Thứ một lần chạy lệnh để lại: file đã theo dõi bị sửa, file lạ, và thư mục bị ignore.
    write(dir, "README.md", "changed by a command\n");
    write(dir, "left-over.txt", "x\n");
    write(dir, "node_modules/dep/index.js", "x\n");

    await checkoutDetached(repo, { path: dir, commit: next, reason: "test" });
    assert.equal(sh(dir, "rev-parse", "HEAD"), next);
    assert.equal(readFileSync(path.join(dir, "README.md"), "utf8"), "two\n");
    assert.equal(existsSync(path.join(dir, "new.txt")), true);
    assert.equal(existsSync(path.join(dir, "left-over.txt")), false);
    assert.equal(existsSync(path.join(dir, "node_modules/dep/index.js")), true);
    assert.equal(sh(repo, "rev-parse", "main"), next, "no branch moved");

    // Người cũng có một worktree mà thư mục đang vắng (ổ đĩa rời): tropero dọn mục của mình, không đụng tới mục đó.
    sh(repo, "worktree", "add", "-q", "-b", "mine", at("mine"));
    rmSync(at("mine"), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    await checkoutDetached(repo, { path: dir, commit: base, reason: "test" });
    assert.equal(sh(dir, "rev-parse", "HEAD"), base);
    assert.equal(existsSync(path.join(dir, "new.txt")), false);
    assert.match(sh(repo, "worktree", "list"), /\[mine\]/);
  });

  it("refuses a directory that has a branch open, or that is not a worktree of the repository, and leaves it as it is", async () => {
    const { repo, base, at } = repository();
    await addWorktree(repo, { path: at("lead"), branch: "tropero/lead", base, reason: "test" });
    write(at("lead"), "work.txt", "uncommitted\n");
    await assert.rejects(checkoutDetached(repo, { path: at("lead"), commit: base, reason: "test" }), /has the branch tropero\/lead open/);
    assert.equal(existsSync(path.join(at("lead"), "work.txt")), true);

    mkdirSync(at("plain"), { recursive: true });
    write(at("plain"), "mine.txt", "x\n");
    await assert.rejects(checkoutDetached(repo, { path: at("plain"), commit: base, reason: "test" }), /not a worktree of this repository/);
    assert.equal(existsSync(path.join(at("plain"), "mine.txt")), true);
  });
});

describe("removing a worktree", () => {
  async function worktree(files: Record<string, string> = { "README.md": "one\n", ".gitignore": "node_modules/\n.env\ndist/\n" }) {
    const made = repository(files);
    const spec = { path: made.at("w"), branch: "tropero/w" };
    await addWorktree(made.repo, { ...spec, base: made.base, reason: "test" });
    const question = { ...spec, target: "main", rebuildable: ["node_modules/"] };
    return { ...made, spec, question, dir: spec.path };
  }

  it("loses nothing when its work is committed and already in the target branch: the directory and the branch go", async () => {
    const { repo, dir, spec, question } = await worktree();
    const head = commit(dir, "work", { "feature.txt": "f\n" });
    write(dir, "node_modules/pkg/index.js", "x");
    write(dir, "packages/a/node_modules/dep/index.js", "x");
    sh(repo, "merge", "-q", "--ff-only", "tropero/w");

    const findings = await inspectRemoval(repo, question);
    assert.deepEqual([nothingLost(findings), findings.head, blockers(findings)], [true, head, []]);
    await removeWorktree(repo, { ...spec, head, keepRef: null, deleteBranch: true, force: false });
    assert.equal(existsSync(dir), false);
    assert.equal(await resolveCommit(repo, "refs/heads/tropero/w"), null);
    assert.equal(await resolveCommit(repo, "main"), head);
  });

  it("names everything that would be lost: uncommitted changes, untracked files, ignored files that are not rebuildable, files hidden from git status, a stray HEAD", async () => {
    const { repo, dir, question } = await worktree({ "README.md": "one\n", "tracked.txt": "t\n", "hidden.txt": "h\n", ".gitignore": "node_modules/\n.env\ndist/\n" });
    write(dir, "tracked.txt", "changed\n");
    write(dir, "notes.txt", "new\n");
    write(dir, ".env", "SECRET=1\n");
    write(dir, "dist/out.js", "built\n");
    write(dir, "node_modules/pkg/index.js", "x");
    sh(dir, "update-index", "--skip-worktree", "hidden.txt");
    write(dir, "hidden.txt", "changed where git status does not look\n");

    const findings = await inspectRemoval(repo, question);
    assert.deepEqual(
      [findings.modified, findings.untracked, findings.ignored.sort(), findings.hidden, findings.strayHead, findings.unmerged],
      [["tracked.txt"], ["notes.txt"], [".env", "dist/"], ["hidden.txt"], null, false],
    );
    assert.equal(nothingLost(findings), false);
    assert.deepEqual(blockers(findings).length, 5);

    sh(dir, "checkout", "-q", "--detach");
    const stray = commit(dir, "on a detached HEAD", {});
    const detached = await inspectRemoval(repo, question);
    assert.deepEqual([detached.strayHead, detached.head, detached.unmerged], ["(detached)", stray, true]);
  });

  it("is refused by Git itself when something uncommitted slipped past the inspection, and nothing is removed", async () => {
    const { repo, dir, spec } = await worktree();
    const head = sh(dir, "rev-parse", "HEAD");
    write(dir, "notes.txt", "written after the inspection\n");
    await assert.rejects(removeWorktree(repo, { ...spec, head, keepRef: null, deleteBranch: true, force: false }));
    assert.equal(readFileSync(path.join(dir, "notes.txt"), "utf8"), "written after the inspection\n");
    assert.equal(await resolveCommit(repo, "refs/heads/tropero/w"), head);
  });

  it("keeps commits that are not in the target branch under a ref of their own; the ref follows a branch that went on from it, and is never moved off commits it holds", async () => {
    const { repo, dir, spec, question } = await worktree();
    const head = commit(dir, "not integrated", { "feature.txt": "f\n" });
    const findings = await inspectRemoval(repo, question);
    assert.deepEqual([findings.unmerged, blockers(findings), nothingLost(findings)], [true, [], false]);

    assert.equal(await removeWorktree(repo, { ...spec, head, keepRef: "refs/tropero/kept/w", deleteBranch: true, force: false }), "refs/tropero/kept/w");
    assert.equal(existsSync(dir), false);
    assert.equal(await resolveCommit(repo, "refs/tropero/kept/w"), head);
    assert.equal(await fileAt(repo, "refs/tropero/kept/w", "feature.txt"), "f\n");

    // Một lần gỡ dở đã để lại ref, rồi nhánh đi tiếp từ đó (agent được cho làm tiếp): ref tiến theo.
    sh(repo, "worktree", "add", "-q", "-b", "tropero/again", dir, head);
    const further = commit(dir, "went on", { "more.txt": "m\n" });
    assert.equal(await removeWorktree(repo, { path: dir, branch: "tropero/again", head: further, keepRef: "refs/tropero/kept/w", deleteBranch: true, force: false }), "refs/tropero/kept/w");
    assert.equal(await resolveCommit(repo, "refs/tropero/kept/w"), further);

    // Xin giữ dưới cùng tên một commit không chứa thứ ref đang giữ: ref đứng yên, commit mới nằm ở một ref cạnh nó.
    const main = sh(repo, "rev-parse", "main");
    assert.equal(await removeWorktree(repo, { path: dir, branch: "other", head: main, keepRef: "refs/tropero/kept/w", deleteBranch: false, force: false }), `refs/tropero/kept/w-${main.slice(0, 12)}`);
    assert.deepEqual([await resolveCommit(repo, "refs/tropero/kept/w"), await resolveCommit(repo, `refs/tropero/kept/w-${main.slice(0, 12)}`)], [further, main]);
  });

  it("leaves the branch when it moved after the inspection", async () => {
    const { repo, dir, spec } = await worktree();
    const seen = sh(dir, "rev-parse", "HEAD");
    const later = commit(dir, "after the inspection", { "late.txt": "l\n" });
    // Gỡ được thư mục, nhưng lệnh xoá nhánh so với đầu nhánh lúc xét: nhánh đã đổi thì lệnh hỏng và nhánh ở lại.
    await assert.rejects(removeWorktree(repo, { ...spec, head: seen, keepRef: null, deleteBranch: true, force: false }));
    assert.deepEqual([existsSync(dir), await resolveCommit(repo, "refs/heads/tropero/w")], [false, later]);
  });

  it("with the user's approval removes it with what was listed, after keeping the commits", async () => {
    const { repo, dir, spec } = await worktree();
    const head = commit(dir, "work", { "feature.txt": "f\n" });
    write(dir, "notes.txt", "the user agreed to lose this\n");
    await removeWorktree(repo, { ...spec, head, keepRef: "refs/tropero/kept/w", deleteBranch: true, force: true });
    assert.deepEqual([existsSync(dir), await resolveCommit(repo, "refs/tropero/kept/w"), await resolveCommit(repo, "refs/heads/tropero/w")], [false, head, null]);
  });

  it("whose directory was already deleted outside tropero is cleaned up, and its branch is still judged", async () => {
    const { repo, dir, spec, question, at } = await worktree();
    const head = commit(dir, "work", { "feature.txt": "f\n" });
    sh(repo, "worktree", "add", "-q", "-b", "mine", at("mine"));
    rmSync(at("mine"), { recursive: true, force: true });
    rmSync(dir, { recursive: true, force: true });
    const findings = await inspectRemoval(repo, question);
    assert.deepEqual([findings.present, findings.head, findings.unmerged], [false, head, true]);
    await removeWorktree(repo, { ...spec, head, keepRef: "refs/tropero/kept/w", deleteBranch: true, force: false });
    // Người cũng có một worktree mà thư mục đang vắng (ổ đĩa rời): mục của nó còn nguyên.
    assert.deepEqual((await listWorktrees(repo)).map((worktree) => worktree.path), [repo, at("mine")]);
    assert.equal(await resolveCommit(repo, "refs/tropero/kept/w"), head);
  });

  it("named through a symlink is the same worktree: what is in it is seen; and a directory the repository does not list is never taken for an empty one", async () => {
    const { repo, base, at } = repository();
    mkdirSync(path.dirname(at("w")));
    const link = path.join(repo, "..", "link");
    symlinkSync(path.dirname(at("w")), link);
    const spec = { path: path.join(link, "w"), branch: "tropero/w" };
    await addWorktree(repo, { ...spec, base, reason: "test" });
    await addWorktree(repo, { ...spec, base, reason: "test" });
    write(spec.path, "notes.txt", "what I found");
    const findings = await inspectRemoval(repo, { ...spec, target: "main", rebuildable: [] });
    assert.deepEqual([findings.present, findings.untracked, blockers(findings)], [true, ["notes.txt"], ["not tracked: notes.txt"]]);

    mkdirSync(at("stranger"));
    await assert.rejects(inspectRemoval(repo, { path: at("stranger"), branch: "tropero/w", target: "main", rebuildable: [] }), /stranger exists but is not a worktree of this repository$/);

    await removeWorktree(repo, { ...spec, head: findings.head, keepRef: null, deleteBranch: true, force: true });
    assert.deepEqual([existsSync(at("w")), await resolveCommit(repo, "refs/heads/tropero/w")], [false, null]);
  });

  it("accepts as rebuildable only named directories and paths, never a pattern that covers everything", () => {
    assert.deepEqual(["node_modules/", "dist/", "packages/a/build/", ".cache"].map(validRebuildable), [true, true, true, true]);
    assert.deepEqual(["*", "", "/", "../x/", "**/tmp/", "a/./b/", "/abs/"].map(validRebuildable), [false, false, false, false, false, false, false]);
    assert.deepEqual(
      // Tên thư mục trần khớp ở mọi độ sâu; đường dẫn có nhiều đoạn thì tính từ gốc repo.
      ["node_modules/", "packages/a/node_modules/", "build/out/", "packages/a/build/out/", "my_node_modules/", ".cache"].map((file) => isRebuildable(file, ["node_modules/", "build/out/", ".cache"])),
      [true, true, true, false, false, true],
    );
  });
});

describe("the candidate commit of a submitted branch", () => {
  function diverged() {
    const made = repository({ "a.txt": "a\n", "b.txt": "b\n" });
    sh(made.repo, "checkout", "-q", "-b", "work");
    const head = commit(made.repo, "work", { "a.txt": "a, changed on the branch\n" });
    sh(made.repo, "checkout", "-q", "main");
    return { ...made, head };
  }

  it("is the branch head itself when the target has not moved", async () => {
    const { repo, base, head } = diverged();
    const candidate = await buildCandidate(repo, { target: base, head, mode: "ff", message: "unused" });
    assert.deepEqual(candidate, { kind: "ready", commit: head, tree: sh(repo, "rev-parse", `${head}^{tree}`), merged: false });
  });

  it("when the target moved: is sent back in ff mode with the files a rebase would conflict on, and is a merge commit of both in merge mode", async () => {
    const { repo, head } = diverged();
    const target = commit(repo, "main moved", { "b.txt": "b, changed on main\n" });
    const before = [refs(repo), sh(repo, "status", "--porcelain")];

    assert.deepEqual(await buildCandidate(repo, { target, head, mode: "ff", message: "unused" }), { kind: "base_moved", conflicts: [] });
    const merged = await buildCandidate(repo, { target, head, mode: "merge", message: "Merge the work" });
    assert.equal(merged.kind, "ready");
    if (merged.kind !== "ready") return;
    assert.equal(merged.merged, true);
    assert.equal(sh(repo, "rev-list", "--parents", "-n", "1", merged.commit), `${merged.commit} ${target} ${head}`);
    assert.deepEqual([await fileAt(repo, merged.commit, "a.txt"), await fileAt(repo, merged.commit, "b.txt")], ["a, changed on the branch\n", "b, changed on main\n"]);
    assert.equal(sh(repo, "log", "-1", "--format=%s", merged.commit), "Merge the work");
    // Dựng ứng viên không đổi ref, index hay file nào.
    assert.deepEqual([refs(repo), sh(repo, "status", "--porcelain")], before);
  });

  it("when both sides changed the same lines: names the files, in either mode, and changes nothing", async () => {
    const { repo, head } = diverged();
    const target = commit(repo, "main changed the same file", { "a.txt": "a, changed on main\n" });
    const before = [refs(repo), sh(repo, "status", "--porcelain")];
    assert.deepEqual(await buildCandidate(repo, { target, head, mode: "merge", message: "m" }), { kind: "conflict", files: ["a.txt"] });
    assert.deepEqual(await buildCandidate(repo, { target, head, mode: "ff", message: "m" }), { kind: "base_moved", conflicts: ["a.txt"] });
    assert.deepEqual([refs(repo), sh(repo, "status", "--porcelain")], before);
  });

  it("is refused for something that is not a commit, instead of being read as a conflict", async () => {
    const { repo, head } = diverged();
    await assert.rejects(buildCandidate(repo, { target: "0".repeat(40), head, mode: "merge", message: "m" }), /is not a commit/);
    await assert.rejects(buildCandidate(repo, { target: "main", head, mode: "merge", message: "m" }), /is not a commit/);
  });
});

describe("advancing the target branch to a candidate", () => {
  /** `main` có một commit; `work` đi trước nó một commit. `elsewhere`: checkout chính đang mở một nhánh khác. */
  function ahead(elsewhere: boolean) {
    const made = repository({ "a.txt": "a\n" });
    sh(made.repo, "checkout", "-q", "-b", "work");
    const head = commit(made.repo, "work", { "new.txt": "n\n" });
    if (!elsewhere) sh(made.repo, "checkout", "-q", "main");
    return { ...made, head, spec: { branch: "main", from: made.base, to: head, reason: "tropero: integrate lead-2" } };
  }

  it("moves the ref when no directory has the branch open, and says so in the reflog", async () => {
    const { repo, head, spec } = ahead(true);
    assert.deepEqual(await advanceBranch(repo, spec), { kind: "advanced", checkout: null });
    assert.equal(await resolveCommit(repo, "main"), head);
    assert.match(sh(repo, "reflog", "show", "main", "-1"), /tropero: integrate lead-2/);
  });

  it("does nothing when the branch is no longer where the candidate was built", async () => {
    const { repo, head, spec } = ahead(true);
    sh(repo, "checkout", "-q", "main");
    const moved = commit(repo, "someone else", { "other.txt": "o\n" });
    sh(repo, "checkout", "-q", "work");
    assert.deepEqual(await advanceBranch(repo, spec), { kind: "moved", now: moved });
    assert.equal(await resolveCommit(repo, "main"), moved);
    assert.notEqual(moved, head);
  });

  it("when the user's checkout has the branch open and is clean: moves the files with the ref", async () => {
    const { repo, head, spec } = ahead(false);
    write(repo, "untracked.txt", "the user's scratch file\n");
    assert.deepEqual(await advanceBranch(repo, spec), { kind: "advanced", checkout: repo });
    assert.equal(await resolveCommit(repo, "main"), head);
    assert.equal(readFileSync(path.join(repo, "new.txt"), "utf8"), "n\n");
    assert.deepEqual(sh(repo, "status", "--porcelain"), "?? untracked.txt");
  });

  it("when the user's checkout has the branch open with changes: leaves the branch, the index and the files as they are", async () => {
    const { repo, base, spec } = ahead(false);
    write(repo, "a.txt", "the user is editing this\n");
    assert.deepEqual(await advanceBranch(repo, spec), { kind: "dirty_checkout", path: repo, changes: ["a.txt"] });
    assert.equal(await resolveCommit(repo, "main"), base);
    assert.equal(sh(repo, "status", "--porcelain"), "M a.txt");
    assert.equal(existsSync(path.join(repo, "new.txt")), false);
  });

  it("when an untracked file of the user is in the way: leaves everything as it is", async () => {
    const { repo, base, spec } = ahead(false);
    write(repo, "new.txt", "the user's own file of that name\n");
    const result = await advanceBranch(repo, spec);
    assert.equal(result.kind, "dirty_checkout");
    assert.equal(await resolveCommit(repo, "main"), base);
    assert.equal(readFileSync(path.join(repo, "new.txt"), "utf8"), "the user's own file of that name\n");
  });
});

describe("the paths a branch changed", () => {
  it("count a moved file at both its old and its new path, and a mode change as a change", async () => {
    const { repo, base } = repository({ "outside.txt": "same content, long enough for Git to see a rename\n".repeat(5), "lane/kept.txt": "k\n", "lane/run.sh": "#!/bin/sh\n" });
    mkdirSync(path.join(repo, "lane"), { recursive: true });
    renameSync(path.join(repo, "outside.txt"), path.join(repo, "lane/inside.txt"));
    chmodSync(path.join(repo, "lane/run.sh"), 0o755);
    const head = commit(repo, "move a file into the lane", { "lane/added.txt": "one\ntwo\n" });

    const changed = (await changedPaths(repo, base, head)).map((entry) => `${entry.status} ${entry.path}`).sort();
    assert.deepEqual(changed, ["A lane/added.txt", "A lane/inside.txt", "D outside.txt", "M lane/run.sh"]);
    // Lệnh mà người quen dùng chỉ in nơi mới của file bị dời: file ngoài làn biến mất mà không để lại dấu.
    assert.equal(sh(repo, "diff", "--name-only", "-M", base, head).includes("outside.txt"), false);
    assert.deepEqual(await diffStat(repo, base, head), { files: 4, insertions: 7, deletions: 5 });
  });
});
