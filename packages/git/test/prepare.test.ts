import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { GitError, buildClone, buildNewRepository, inspectRemote, isPlaced, loadedFiles, placeRepository, remoteProblem, targetProblem } from "@tropero/git";
import { gitServer, type GitServer } from "./remote.ts";

const roots: string[] = [];
let server: GitServer;
before(async () => (server = await gitServer()));
after(async () => {
  await server.close();
  roots.forEach((root) => rmSync(root, { recursive: true, force: true }));
});

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** Một thư mục trống của riêng ca kiểm; đích của repo là một tên bên trong nó. */
function place(): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-prepare-")));
  roots.push(root);
  return root;
}
const refusal = async (attempt: Promise<unknown>) => {
  let caught: unknown;
  await attempt.catch((error: unknown) => (caught = error));
  assert.ok(caught instanceof GitError, `expected Git to refuse, got ${String(caught)}`);
  return caught.message;
};

describe("the address of a repository to fetch", () => {
  it("is taken as https, as ssh, or in the form host:path, and nothing else", () => {
    for (const url of ["https://example.com/shop.git", "HTTPS://example.com/shop.git", "ssh://git@example.com:2222/team/shop.git", "git@example.com:team/shop.git", "example.com:shop.git", "https://token@example.com/shop.git"]) {
      assert.equal(remoteProblem(url), null, url);
    }
    assert.deepEqual(
      ["http://example.com/shop.git", "file:///srv/shop.git", "git://example.com/shop.git", "/srv/shop.git", "../shop", "ext::sh -c id", "-upload-pack=id", "https://example.com/a b.git", " https://example.com/a.git", "", "https://me:secret@example.com/shop.git", "host:/abs"].map(
        (url) => remoteProblem(url),
      ),
      [
        'it uses "http://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it uses "file://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it uses "git://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
        "it is empty or has a space or a control character in it",
        "it starts with a dash, which Git would read as an option",
        "it is empty or has a space or a control character in it",
        "it is empty or has a space or a control character in it",
        "it is empty or has a space or a control character in it",
        "it carries a password; Git's credential helper is the place for one",
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
      ],
    );
    assert.equal(remoteProblem("pkg::https://example.com/a"), 'it names a transport helper ("::")');
  });
});

describe("asking a server where a repository stands", () => {
  it("returns the commit and the branch its HEAD names, and the address Git really calls after the user's own rewrite rules", async () => {
    const head = server.add("shop", { "README.md": "# Shop\n" }, "trunk");
    assert.deepEqual(await inspectRemote(server.url("shop")), { url: server.url("shop"), head, branch: "trunk" });

    server.configure(`[url "${server.base}/"]\n\tinsteadOf = corp:\n`);
    assert.deepEqual(await inspectRemote("corp:shop.git"), { url: server.url("shop"), head, branch: "trunk" });
    server.configure();
  });

  it("says that a repository has no commit yet, and fails with Git's own words when there is no repository", async () => {
    server.add("empty", null);
    assert.deepEqual(await inspectRemote(server.url("empty")), { url: server.url("empty"), head: null, branch: null });
    assert.match(await refusal(inspectRemote(server.url("nowhere"))), /^git ls-remote --symref -- https:\/\/localhost:\d+\/nowhere\.git HEAD exited with 128: .*not found/s);
  });

  it("does not follow a rewrite rule of the user to a path on this machine", async () => {
    const local = path.join(place(), "local.git");
    sh(path.dirname(local), "init", "-q", "--bare", local);
    server.configure(`[url "file://${local}"]\n\tinsteadOf = corp:local\n`);
    assert.match(await refusal(inspectRemote("corp:local")), /transport 'file' not allowed/);
    server.configure();
  });
});

describe("a new repository", () => {
  it("is built beside its place with one empty commit on main, under the user's Git identity, and is moved there in one step", async () => {
    server.configure("[user]\n\tname = Ada\n\temail = ada@example.invalid\n");
    const target = path.join(place(), "shop");
    const built = await buildNewRepository(target);
    assert.equal(path.dirname(built.temp), path.dirname(target));
    assert.equal(existsSync(target), false, "nothing is at the target until it is placed");
    assert.deepEqual([built.branch, built.identity], ["main", "user"]);

    assert.deepEqual(await placeRepository(built.temp, target), { placed: true });
    assert.equal(sh(target, "log", "--format=%H %an <%ae> %s"), `${built.head} Ada <ada@example.invalid> Start of the repository`);
    assert.deepEqual([sh(target, "symbolic-ref", "--short", "HEAD"), sh(target, "status", "--porcelain"), sh(target, "ls-tree", "HEAD")], ["main", "", ""]);
    assert.deepEqual(readdirSync(path.dirname(target)), ["shop"], "the temporary folder is gone");
    // Thư mục có quyền của một thư mục mới, không phải quyền của một thư mục tạm.
    assert.equal(statSync(target).mode & 0o777, 0o777 & ~process.umask());
    assert.deepEqual([await isPlaced(target, built.head), await isPlaced(target, "0".repeat(40)), await isPlaced(path.join(target, "gone"), built.head)], [true, false, false]);
    server.configure();
  });

  it("carries a neutral identity on its one commit when the machine has none, and replaces an empty folder", async () => {
    const target = path.join(place(), "shop");
    mkdirSync(target);
    const built = await buildNewRepository(target);
    assert.equal(built.identity, "neutral");
    assert.deepEqual(await placeRepository(built.temp, target), { placed: true });
    assert.equal(sh(target, "log", "--format=%an <%ae>"), "tropero <tropero@localhost>");
    assert.equal(sh(target, "config", "--get", "--default", "none", "user.name"), "none", "the identity is not written into the repository");
  });

  it("is not moved onto a folder that has something in it, or onto a file: what is there stays as it is", async () => {
    const root = place();
    const taken = path.join(root, "shop");
    mkdirSync(taken);
    writeFileSync(path.join(taken, "notes.md"), "mine\n");
    const file = path.join(root, "plan.md");
    writeFileSync(file, "mine\n");

    for (const target of [taken, file]) {
      const built = await buildNewRepository(target);
      assert.deepEqual(await placeRepository(built.temp, target), { placed: false, why: "taken" });
      assert.equal(existsSync(built.temp), true, "the built repository is left for the caller to remove");
      rmSync(built.temp, { recursive: true });
    }
    assert.deepEqual([readdirSync(taken), readFileSync(file, "utf8")], [["notes.md"], "mine\n"]);
  });
});

describe("the place for a new repository", () => {
  it("is free when nothing is there or an empty folder is, and is not when its parent is missing, a file is there, or the folder has something in it", async () => {
    const root = place();
    mkdirSync(path.join(root, "empty"));
    mkdirSync(path.join(root, "full"));
    writeFileSync(path.join(root, "full", "a.txt"), "a\n");
    writeFileSync(path.join(root, "file"), "a\n");
    assert.deepEqual(
      await Promise.all(["new", "empty", "full", "file", "missing/new"].map((name) => targetProblem(path.join(root, name)))),
      [null, null, "the folder there is not empty", "a file is there", `the folder that would hold it, ${path.join(root, "missing")}, does not exist`],
    );
  });
});

describe("a repository fetched from a server", () => {
  it("is built beside its place at the commit the server's HEAD names, with its files checked out, and lists the files a session opened there would load", async () => {
    const head = server.add(
      "tools",
      {
        "README.md": "# Tools\n",
        ".claude/settings.json": "{}\n",
        ".claude/commands/ship.md": "ship\n",
        ".mcp.json": "{}\n",
        "CLAUDE.md": "Do this.\n",
        ".gitmodules": '[submodule "lib"]\n\tpath = lib\n\turl = ../shop.git\n',
        "assets/.gitattributes": "*.bin filter=lfs diff=lfs\n",
        ".gitattributes": "*.txt text\n",
        ".tropero/project.json": "{}\n",
        "src/.claude/x": "not at the root\n",
      },
      "trunk",
    );
    const target = path.join(place(), "tools");
    const built = await buildClone(server.url("tools"), target);
    assert.deepEqual([built.head, built.branch, path.dirname(built.temp), existsSync(target)], [head, "trunk", path.dirname(target), false]);
    assert.deepEqual(built.loaded, [
      ".claude/ (2 files): settings, hooks and commands that Claude Code loads",
      ".mcp.json: MCP servers that Claude Code starts",
      "CLAUDE.md: instructions an agent reads",
      ".gitmodules: submodules; none was fetched",
      "assets/.gitattributes: names a Git filter, which runs a program on checkout if the Git configuration of this machine defines one by that name",
      ".tropero/ (1 file): what the project declares to tropero; nothing in it runs until the project is trusted",
    ]);

    assert.deepEqual(await placeRepository(built.temp, target), { placed: true });
    assert.deepEqual([readFileSync(path.join(target, "README.md"), "utf8"), sh(target, "status", "--porcelain"), sh(target, "remote", "get-url", "origin")], ["# Tools\n", "", server.url("tools")]);
    assert.equal(await isPlaced(target, head as string), true);
    assert.deepEqual(await loadedFiles(target, head as string), built.loaded);
  });

  it("lists nothing for a repository that carries none of those files", async () => {
    server.add("plain");
    const built = await buildClone(server.url("plain"), path.join(place(), "plain"));
    assert.deepEqual(built.loaded, []);
    rmSync(built.temp, { recursive: true });
  });

  it("leaves nothing beside its place when the fetch fails, when the repository there is empty, or when it was canceled before it began", async () => {
    const root = place();
    server.add("bare", null);
    assert.match(await refusal(buildClone(server.url("missing"), path.join(root, "a"))), /exited with 128: .*not found/s);
    assert.match(await refusal(buildClone(server.url("bare"), path.join(root, "b"))), /brought no commit: the repository there is empty$/);
    const gone = new AbortController();
    gone.abort();
    const asked = server.requests.length;
    assert.match(await refusal(buildClone(server.url("plain"), path.join(root, "c"), { signal: gone.signal })), /was canceled$/);
    assert.equal(server.requests.length, asked, "the server was not asked");
    assert.deepEqual(readdirSync(root), []);
  });

  it("is stopped with the programs Git started for it when it is canceled while the server does not answer", { timeout: 20_000 }, async () => {
    const root = place();
    const asked = server.requests.length;
    server.silent(true);
    const stop = new AbortController();
    const fetching = refusal(buildClone(server.url("plain"), path.join(root, "a"), { signal: stop.signal }));
    while (server.requests.length === asked) await new Promise((resolve) => setTimeout(resolve, 10));
    stop.abort();

    assert.match(await fetching, /was canceled$/);
    server.silent(false);
    assert.deepEqual(readdirSync(root), []);
    // Không tiến trình con nào của Git còn giữ kết nối: máy chủ đóng được ngay ở `after`.
    assert.equal(spawnSync("pgrep", ["-f", `git-remote-https.*${server.base}/plain.git`], { encoding: "utf8" }).stdout.trim(), "");
  });
});
