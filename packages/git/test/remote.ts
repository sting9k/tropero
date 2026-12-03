import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

/**
 * Một máy chủ Git thật trên máy này, qua HTTPS, cho các ca kiểm việc lấy repo từ xa: tropero chỉ nhận `https` và `ssh`, nên một
 * repo trên đĩa không thay được nó. Chứng chỉ tự ký; Git tin nó qua `http.sslCAInfo` trong `.gitconfig` của một thư mục nhà tạm,
 * và `HOME` của tiến trình kiểm thử trỏ vào thư mục đó cho tới `close()`. Nhờ vậy cấu hình Git của người chạy không dính vào ca
 * kiểm nào: không danh tính, không `insteadOf`, trừ thứ ca kiểm tự ghi bằng `configure`.
 */
export async function gitServer() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "tropero-remote-")));
  const home = path.join(root, "home");
  const repos = path.join(root, "repos");
  mkdirSync(home);
  mkdirSync(repos);
  const key = path.join(root, "key.pem");
  const cert = path.join(root, "cert.pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost,IP:127.0.0.1"], { stdio: "ignore" });

  /** Số lần máy chủ được hỏi, theo đường dẫn: để biết một lệnh có ra mạng hay không. */
  const requests: string[] = [];
  const state = { silent: false };
  const server: Server = createServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => {
    const url = new URL(req.url ?? "/", "https://localhost");
    requests.push(url.pathname);
    if (state.silent) return;
    // `git http-backend` là một chương trình CGI: yêu cầu vào bằng biến môi trường và stdin, trả lời ra stdout kèm phần đầu.
    const backend = spawn("git", ["http-backend"], {
      env: {
        PATH: process.env.PATH,
        GIT_PROJECT_ROOT: repos,
        GIT_HTTP_EXPORT_ALL: "1",
        PATH_INFO: url.pathname,
        QUERY_STRING: url.search.slice(1),
        REQUEST_METHOD: req.method ?? "GET",
        CONTENT_TYPE: req.headers["content-type"] ?? "",
        CONTENT_LENGTH: req.headers["content-length"] ?? "",
        HTTP_CONTENT_ENCODING: String(req.headers["content-encoding"] ?? ""),
        GIT_PROTOCOL: String(req.headers["git-protocol"] ?? ""),
      },
    });
    req.pipe(backend.stdin);
    let head = Buffer.alloc(0);
    let sent = false;
    backend.stdout.on("data", (chunk: Buffer) => {
      if (sent) return void res.write(chunk);
      head = Buffer.concat([head, chunk]);
      const end = head.indexOf("\r\n\r\n");
      if (end < 0) return;
      let status = 200;
      for (const line of head.subarray(0, end).toString().split("\r\n")) {
        const at = line.indexOf(": ");
        if (line.slice(0, at).toLowerCase() === "status") status = Number(line.slice(at + 2).split(" ")[0]);
        else res.setHeader(line.slice(0, at), line.slice(at + 2));
      }
      res.writeHead(status);
      sent = true;
      res.write(head.subarray(end + 4));
    });
    backend.stdout.on("end", () => res.end());
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `https://localhost:${(server.address() as AddressInfo).port}`;

  const before = process.env.HOME;
  /** Ghi lại `.gitconfig` của thư mục nhà tạm: chứng chỉ của máy chủ, rồi các dòng ca kiểm thêm. */
  const configure = (extra = "") => writeFileSync(path.join(home, ".gitconfig"), `[http]\n\tsslCAInfo = ${cert}\n${extra}`);
  configure();
  process.env.HOME = home;

  return {
    base,
    home,
    requests,
    configure,
    /** `true`: máy chủ nhận yêu cầu mà không trả lời, như một máy chủ treo. */
    silent: (on: boolean) => void (state.silent = on),
    url: (name: string) => `${base}/${name}.git`,
    /**
     * Thêm một repo vào máy chủ, với một commit mang các file đã cho trên nhánh `branch`. `files` bằng `null`: repo chưa có commit
     * nào. Trả về SHA của commit đó.
     */
    add(name: string, files: Record<string, string> | null = { "README.md": "# A project\n" }, branch = "main"): string | null {
      const bare = path.join(repos, `${name}.git`);
      sh(repos, "init", "-q", "--bare", "-b", branch, bare);
      if (files === null) return null;
      const work = mkdtempSync(path.join(root, "work-"));
      sh(work, "init", "-q", "-b", branch);
      for (const [file, text] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(work, file)), { recursive: true });
        writeFileSync(path.join(work, file), text);
      }
      sh(work, "add", "-A");
      sh(work, "-c", "user.name=Remote", "-c", "user.email=remote@example.invalid", "commit", "-q", "-m", "first commit");
      sh(work, "push", "-q", bare, branch);
      return sh(work, "rev-parse", "HEAD");
    },
    async close(): Promise<void> {
      if (before === undefined) delete process.env.HOME;
      else process.env.HOME = before;
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
      rmSync(root, { recursive: true, force: true });
    },
  };
}

export type GitServer = Awaited<ReturnType<typeof gitServer>>;
