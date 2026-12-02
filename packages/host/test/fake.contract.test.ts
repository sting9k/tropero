import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { sleep } from "@tropero/core";
import { FakeHost, git } from "@tropero/host";
import { defineHostContract } from "@tropero/host/contract";

defineHostContract("fake host", async () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "tropero-fake-"));
  const repoPath = path.join(root, "repo");
  git(root, ["init", "-q", "-b", "main", repoPath]);
  writeFileSync(path.join(repoPath, "README.md"), "# test repository\n");
  git(repoPath, ["add", "README.md"]);
  git(repoPath, ["-c", "user.name=test", "-c", "user.email=test@example.invalid", "commit", "-q", "-m", "init"]);

  const host = new FakeHost({ worktreeRoot: path.join(root, "worktrees") });
  await host.connect();
  return {
    host,
    provider: "fake/model",
    cwd: repoPath,
    turnTimeoutMs: 5_000,
    quietMs: 80,
    replyPrompt: (word) => `Reply with exactly ${word} and nothing else.`,
    steerPrompt: (word) => `Additional instruction: after your reply, append the word ${word}.`,
    busySession: () => ({
      spec: {},
      busy: (word) => ({
        prompt: `[[sleep:300]] Reply with exactly ${word} and nothing else.`,
        started: () => sleep(40),
      }),
    }),
    repoPath,
    restartHost: () => host.simulateRestart(),
    dispose: async () => {
      await host.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
});
