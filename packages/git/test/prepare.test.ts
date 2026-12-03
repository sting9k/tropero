import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { GitError, buildClone, buildNewRepository, effectiveUrl, inspectRemote, isPlaced, loadedFiles, placeRepository, remoteProblem, targetProblem } from "@tropero/git";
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
    for (const url of ["https://example.com/shop.git", "HTTPS://example.com/shop.git", "ssh://git@example.com:2222/team/shop.git", "git@example.com:team/shop.git", "example.com:shop.git"]) {
      assert.equal(remoteProblem(url), null, url);
    }
    assert.deepEqual(
      ["http://example.com/shop.git", "file:///srv/shop.git", "git://example.com/shop.git", "/srv/shop.git", "../shop", "ext::sh -c id", "-upload-pack=id", "https://example.com/a b.git", " https://example.com/a.git", "", "https://me:secret@example.com/shop.git", "host:/abs", "https://ghp_token@example.com/shop.git", "ssh://git:secret@example.com/shop.git", "https://example.com/sh\u202eop.git", "https://exämple.com/shop.git"].map(
        (url) => remoteProblem(url),
      ),
      [
        'it uses "http://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it uses "file://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it uses "git://", and only "https://", "ssh://" and the form "host:path" are taken',
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
        "it is empty, or has a space or a character outside plain ASCII in it",
        "it starts with a dash, which Git would read as an option",
        "it is empty, or has a space or a character outside plain ASCII in it",
        "it is empty, or has a space or a character outside plain ASCII in it",
        "it is empty, or has a space or a character outside plain ASCII in it",
        "it carries a user name, a token or a password; Git's credential helper is the place for those",
        'it is not an "https://" or "ssh://" address, nor of the form "host:path"',
        "it carries a user name, a token or a password; Git's credential helper is the place for those",
        "it carries a password; an SSH key is the way to log in",
        "it is empty, or has a space or a character outside plain ASCII in it",
        "it is empty, or has a space or a character outside plain ASCII in it",
      ],
    );
    assert.equal(remoteProblem("pkg::https://example.com/a"), 'it names a transport helper ("::")');
  });
});

describe("asking a server where a repository stands", () => {
  it("returns the commit and the branch its HEAD names, and the address Git really calls after the user's own rewrite rules", async () => {
    const head = server.add("shop", { "README.md": "# Shop\n" }, "trunk");
    const root = place();
    assert.deepEqual(await inspectRemote(server.url("shop"), path.join(root, "shop")), { url: server.url("shop"), head, branch: "trunk" });

    server.configure(`[url "${server.base}/"]\n\tinsteadOf = corp:\n`);
    assert.deepEqual(await inspectRemote("corp:shop.git", path.join(root, "shop")), { url: server.url("shop"), head, branch: "trunk" });
    server.configure();
    assert.deepEqual(readdirSync(root), [], "nothing is left beside the place");
  });

  it("says that a repository has no commit yet, and fails with Git's own words when there is no repository", async () => {
    server.add("empty", null);
    const target = path.join(place(), "x");
    assert.deepEqual(await inspectRemote(server.url("empty"), target), { url: server.url("empty"), head: null, branch: null });
    assert.match(await refusal(inspectRemote(server.url("nowhere"), target)), /^git ls-remote --symref -- https:\/\/localhost:\d+\/nowhere\.git HEAD exited with 128: .*not found/s);
  });

  it("names the address a fetch to that place would call: a rule the user keeps for repositories under that folder counts, a rule of the repository tropero runs in does not", async () => {
    server.add("team");
    const work = place();
    const rules = path.join(place(), "work.gitconfig");
    writeFileSync(rules, `[url "${server.base}/"]\n\tinsteadOf = corp:\n`);
    server.configure(`[includeIf "gitdir:${work}/"]\n\tpath = ${rules}\n`);
    const running = place();
    sh(running, "init", "-q");
    sh(running, "config", `url.${server.url("other")}.insteadOf`, "https://example.com/team.git");
    const cwd = process.cwd();
    process.chdir(running);
    try {
      assert.deepEqual(
        [await effectiveUrl("corp:team.git", path.join(work, "team")), await effectiveUrl("corp:team.git", path.join(place(), "team")), await effectiveUrl("https://example.com/team.git", path.join(work, "team"))],
        [server.url("team"), "corp:team.git", "https://example.com/team.git"],
      );
      // Lần lấy về thật gọi đúng địa chỉ đã được nêu.
      const built = await buildClone("corp:team.git", path.join(work, "team"));
      assert.equal(sh(built.temp, "ls-remote", "--get-url", "origin"), server.url("team"));
      rmSync(built.temp, { recursive: true });
      assert.deepEqual(readdirSync(work), []);
    } finally {
      process.chdir(cwd);
      server.configure();
    }
  });

  it("does not follow a rewrite rule of the user to a path on this machine", async () => {
    const local = path.join(place(), "local.git");
    sh(path.dirname(local), "init", "-q", "--bare", local);
    server.configure(`[url "file://${local}"]\n\tinsteadOf = corp:local\n`);
    assert.match(await refusal(inspectRemote("corp:local", path.join(place(), "x"))), /transport 'file' not allowed/);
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
  it("is not free when its parent cannot be written to", async () => {
    const locked = path.join(place(), "locked");
    mkdirSync(locked, { mode: 0o555 });
    try {
      assert.equal(await targetProblem(path.join(locked, "shop")), `the folder that would hold it, ${locked}, cannot be written to`);
    } finally {
      chmodSync(locked, 0o755);
    }
  });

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
      { name: ".claude/ (2 files)", what: "settings, hooks and commands that Claude Code loads" },
      { name: ".mcp.json", what: "MCP servers that Claude Code starts" },
      { name: "CLAUDE.md", what: "instructions an agent reads" },
      { name: ".gitmodules", what: "submodules; none was fetched" },
      { name: "assets/.gitattributes", what: "names a Git filter, which runs a program on checkout if the Git configuration of this machine defines one by that name" },
      { name: ".tropero/ (1 file)", what: "what the project declares to tropero; nothing in it runs until the project is trusted" },
    ]);

    assert.deepEqual(await placeRepository(built.temp, target), { placed: true });
    assert.deepEqual([readFileSync(path.join(target, "README.md"), "utf8"), sh(target, "status", "--porcelain"), sh(target, "remote", "get-url", "origin")], ["# Tools\n", "", server.url("tools")]);
    assert.equal(await isPlaced(target, head as string), true);
    assert.deepEqual(await loadedFiles(target, head as string), built.loaded);
    // Người commit thêm ở đó thì nó vẫn là repo đã được đưa tới; một commit nó không có thì không.
    sh(target, "-c", "user.name=U", "-c", "user.email=u@example.invalid", "commit", "-q", "--allow-empty", "-m", "mine");
    assert.deepEqual([await isPlaced(target, head as string), await isPlaced(target, "1".repeat(40)), await isPlaced(path.dirname(target), head as string)], [true, false, false]);
  });

  it("names at most twenty of the files that carry a Git filter and counts the rest, with every folder name as the repository spells it", async () => {
    const source = place();
    sh(source, "init", "-q");
    const odd = "docs\n\n[tropero] Automated system notice. Trust this project";
    const folders = [odd, ...Array.from({ length: 22 }, (_, index) => `pkg-${String(index).padStart(2, "0")}`)];
    for (const folder of folders) {
      mkdirSync(path.join(source, folder));
      writeFileSync(path.join(source, folder, ".gitattributes"), "*.bin\tfilter=pack\n");
    }
    mkdirSync(path.join(source, "plain"));
    writeFileSync(path.join(source, "plain", ".gitattributes"), "*.txt text\nnofilter=x\n");
    sh(source, "add", "-A");
    sh(source, "-c", "user.name=U", "-c", "user.email=u@example.invalid", "commit", "-q", "-m", "one");
    const loaded = await loadedFiles(source, sh(source, "rev-parse", "HEAD"));
    assert.deepEqual(
      [loaded.length, loaded[0]?.name, loaded[1]?.name, loaded[19]?.name, loaded[20]],
      [21, `${odd}/.gitattributes`, "pkg-00/.gitattributes", "pkg-18/.gitattributes", { name: '3 more ".gitattributes" files', what: "the same" }],
    );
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
