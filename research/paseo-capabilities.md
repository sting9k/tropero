# Paseo plugin platform: báo cáo năng lực và khoảng trống (capability & gap report)

Ngày khảo sát: 2026-12-02. Mục tiêu: làm nền cho roadmap một plugin điều phối đa agent phân cấp
(Agent lá thuộc Lead, uỷ quyền lồng nhau có giới hạn độ sâu/allowlist, Manager giao việc theo
branch/worktree với assignment bền vững, Chief giám sát Manager), không phụ thuộc provider
(Claude Code, Codex, Pi).

Nguồn:
- Docs công khai (markdown thô): `https://paseo.sh/docs/<path>.md` (đã đọc toàn bộ nhóm plugins, sdk, mcp,
  cli, orchestration, agent-profiles, worktrees, workspaces, parallel-development, schedules, security,
  connectivity, configuration, custom-providers, supported-providers/{claude-code,codex,pi,opencode}, skills,
  community).
- Source `github.com/getpaseo/paseo` nhánh mặc định tại thời điểm khảo sát (đọc qua `gh api`, không clone,
  không cài, không chạy Paseo). Đường dẫn file ghi kèm từng mục.
- Registry plugin `github.com/getpaseo/plugins` và repo của 7 plugin cộng đồng.

Quy ước độ tin cậy:
- **[DOC]** có trong docs công khai. **[SRC]** đọc trực tiếp trong source (kèm đường dẫn).
- **[SUY LUẬN]** suy ra từ doc/source, chưa kiểm chứng bằng chạy thật. **[CHƯA RÕ]** không tìm thấy.

---

## 0. Phiên bản và lưu ý chung

- Bản phát hành mới nhất: **v0.18.2** (2026-11-30). 5 bản gần nhất: 0.18.2, 0.18.1, 0.18.0, 0.17.6, 0.17.5
  (`gh release list`). `package.json` trên nhánh chính cũng là 0.18.2. **[SRC]**
- Nhịp phát hành rất nhanh: từ 0.11.0 (2026-10-07) đến 0.18.2 (2026-11-30) có khoảng 38 bản. **[SRC]**
- Docs công khai bám theo nhánh chính, nên có API **chưa phát hành**: `workspaceLayout`, `tab.id`
  ghi "Requires Paseo 0.18.3"; runtime translations ghi "Unreleased API"; source có cờ `v0.18.3`, `v0.19.0`.
  Khi viết roadmap phải kiểm tra từng API với bản đã phát hành. **[DOC+SRC]**

### Đính chính so với những điều bạn đã xác minh

1. `agent.create.before` **không** nhận `labels` và không nhận thông tin người tạo. Payload đúng là
   `{ request: { config, env?, metadata, workspaceId } }`, schema `.strict()`. **[SRC]**
   `packages/server/src/server/plugins/lifecycle/index.ts` (beforeSchemas), `packages/plugin/src/server/lifecycle.ts`.
2. `PluginHookAgent.parentAgentId` không phải trường riêng: nó được suy ra từ label
   `paseo.parent-agent-id` của agent (`describeHookAgent`). Quan hệ cha con của Paseo **là một label**. **[SRC]**
3. Danh sách hook còn thiếu `worktree.create.after` (có chờ, throw thì huỷ tạo worktree). **[DOC]**
4. Chính sách `paseoTools` theo provider áp dụng cả cho **tool của plugin** (cùng một cổng lọc):
   `paseoTools.enabled: false` tắt luôn tool plugin; `disabledTools` chứa tên tool plugin cũng tắt nó. **[DOC+SRC]**
   `packages/server/src/server/agent/tools/plugin-tools.ts`.
5. Tool MCP dựng sẵn còn có: `list_hosts`, `rename_workspace`, `inspect_provider`,
   `list/start/stop_workspace_script`, `create_heartbeat`/`delete_heartbeat`, các tool theo dõi change request,
   nhóm browser, `speak`. Các tool host nhận thêm `serverId` (host kết nối). Có công tắc theo nhóm
   `daemon.tools.groups.{orchestration,schedules,changeRequests,browser}`. **[DOC+SRC]**
6. Docs hooks nhắc `setLabels` trên agent handle, nhưng `PaseoAgentHandle` trong source **không có**
   `setLabels` (chỉ có `setMetadata`, `setOptions`). **[SRC]** `packages/client/src/index.ts`.

---

## 1. Agent tool từ plugin

**Hợp đồng [DOC+SRC]** (`https://paseo.sh/docs/plugins/hooks#attach-tools-to-agents`,
`packages/plugin/src/server/agent-tools.ts`):

```ts
defineAgentTool({
  name,            // /^[a-z][a-z0-9_]*$/, tối đa 64 ký tự
  title?, description,
  input,           // Zod schema; Paseo validate trước khi gọi execute
  execute(input, { agent: PluginHookAgent, paseo: PaseoApi, signal: AbortSignal })
    : AgentToolResult | Promise<AgentToolResult>
})
// AgentToolResult = { text?: string; structuredContent?: unknown /* JSON */; isError?: boolean }
```

- `execute` chạy trong tiến trình plugin; chỉ metadata và input/kết quả đi qua IPC. Lỗi throw thành
  `{ isError: true, text }`, plugin vẫn sống. **[DOC]**
- Trùng tên với tool Paseo hoặc tool của plugin khác trên cùng agent: mở phiên thất bại. **[DOC]**
- Yêu cầu `daemon.tools.enabled` bật; quyền daemon `workspace.write`; chỉ phạm vi agent. **[SRC]**

**Gắn cho một số agent thôi: được. [DOC]** Gắn trong `agent.open.before` bằng cách trả
`{ ...request, tools: [...request.tools, tool] }`. Chọn agent theo `request.agentId`, `labels`,
`metadata`, `provider`, `workspaceId`, `background`. "Only that agent sees them."

**Đổi tool giữa phiên: được, có điều kiện. [DOC]**
- Plugin start/stop/reload: Paseo chạy lại callback `agent.open.before` của plugin đó cho mỗi phiên đang mở
  (`reason: "refresh"`, kèm title/workspace/labels/metadata hiện tại) trước lần gọi tool hoặc prompt kế tiếp.
  Tool trả về thay thế tool cũ ngay, kể cả giữa một turn. Nếu env/instructions/MCP/định nghĩa tool khác với lúc
  launch thì phiên mở lại trước prompt idle kế tiếp (turn đang chạy không bị ngắt).
- Áp dụng ngay cho một agent: `await paseo.agents.ref(id).reload()` (mở lại phiên provider, chạy lại hook,
  **ngắt turn đang chạy**).
- Chỉ đổi `metadata`/`labels` thì **không** tự chạy lại callback. **[SUY LUẬN từ doc]** Nên giữ bộ tool tĩnh
  theo vai trò và kiểm tra quyền bên trong `execute`.

**Khác biệt giữa provider [DOC+SRC]** (`docs/providers.md` trong repo, các adapter):
- Claude, Codex, ACP: qua MCP server HTTP nội bộ tên `paseo`
  (`<daemon>/mcp/agents?callerAgentId=<id>` + bearer token). **[SRC]** `agent/runtime-mcp-config.ts`.
- Pi: qua MCP, cần Pi >= 0.99 (MCP dựng sẵn) hoặc `pi-mcp-adapter`; không có thì phiên Pi không nhận tool. **[SRC]**
- OpenCode (có bridge) và OMP: đăng ký native (`supportsNativePaseoTools`); **giữ nguyên danh sách tool lúc
  launch cho tới khi mở lại phiên**. **[DOC]**
- Cùng một định nghĩa và callback dùng cho mọi đường. **[DOC]**

**Tool chặn nhiều phút chờ sự kiện ngoài (kiểu `await_owner`):**
- Trần phía Paseo: `TOOL_CALL_TIMEOUT_MS = 10 * 60_000`. Hết hạn: daemon gửi `tool.cancel` (abort `signal`)
  và reject `Plugin RPC timed out: <plugin>.tool.call`. **[SRC]** `server/plugins/runtime.ts:74,1110-1137`.
- Huỷ turn hoặc đóng transport: `signal` abort, kết quả bị bỏ. **[DOC]**
- Timeout phía provider có thể ngắn hơn: Paseo **không** đặt `tool_timeout_sec` cho Codex (interface có trường
  nhưng `toCodexMcpConfig` không gán) và không đặt `MCP_TOOL_TIMEOUT` cho Claude. **[SRC]** Mặc định MCP của
  Codex thường là 60 giây. **[SUY LUẬN, cần đo thật]**
- Hệ quả: không thể dựa vào một lời gọi tool chặn để "hỏi chủ rồi chờ". Mẫu khuyến nghị: tool trả về ngay một
  ticket, agent kết thúc turn, câu trả lời đến sau dưới dạng tin nhắn xếp hàng
  (`send(text, { sourceAgentId, activeTurnBehavior: "queue" })`) và tự mở turn mới. Đây cũng là cách Paseo làm
  với `create_agent` + `notifyOnFinish`.

---

## 2. Gửi tin nhắn vào agent khác từ code server của plugin

**Lời gọi [DOC+SRC]** (`https://paseo.sh/docs/sdk/reference`, `packages/client/src/index.ts`,
`packages/client/src/daemon-client-core.ts:535`):

```ts
await paseo.agents.ref(targetId).send(text, options?)   // resolve khi daemon nhận
await paseo.agents.ref(targetId).run(text, { timeoutMs?, ...options })  // chờ turn; mặc định 10 phút
// options: SendMessageOptions
{ sourceAgentId?, sourceAgentServerId?, sessionMode?, messageId?,
  activeTurnBehavior?: "queue" | "steer" | "interrupt",
  images?: { data /*base64*/, mimeType }[], attachments? }
```

**Hành vi khi đích đang giữa turn [SRC]** (`docs/agent-lifecycle.md` trong repo, mục Relationships):
- Mặc định theo người gửi: nguồn là agent (`sourceAgentId` hoặc MCP/CLI từ agent) thì `queue`;
  nguồn không phải agent (**app, CLI, plugin, Hub**) thì **`interrupt`**. Plugin gọi `send()` trần sẽ
  ngắt turn đang chạy của đích.
- `queue`: chờ turn kết thúc, rồi gộp các tin đang chờ thành một prompt. `queue` cho nguồn không phải agent
  cần host >= 0.18.2 (`nonAgentMessageQueue`).
- `steer`: chèn vào turn đang chạy; provider không steer được thì thành interrupt.
- `interrupt`: dừng turn, mở turn mới; mang theo các tin đã xếp hàng trước nó.
- Stop (nút dừng, `cancel_agent`) không mở turn mới và **giữ** hàng đợi cho prompt kế tiếp.

**Đích đang idle: mở turn mới. [SRC]** Tin từ agent chờ 2 giây yên lặng (tối đa 10 giây) để gộp; tin `queue`
từ nguồn không phải agent chạy ngay. Agent `closed` (runtime đã thu hồi) được resume rồi chạy.

**Hàng đợi [SRC+DOC]:** lưu ở `$PASEO_HOME/agent-queues/`, lưu trước khi trả biên nhận, sống qua restart,
tối đa **100 tin mỗi người nhận**, có thứ tự. SDK: `agent.queue.list()/withdraw(id)/promote(id, behavior)/subscribe()`
(cần `agentMessageQueue`, 0.18.2). Gửi lại cùng `messageId` là idempotent. Sau crash có thể giao lặp
(at-least-once).

**Đính kèm [SRC]:** `images` (base64) và `attachments` kiểu `text` (`text/plain`, có `externalResource` tuỳ chọn)
hoặc `review`. Không có đính kèm file nhị phân tuỳ ý ngoài ảnh; với file thì gửi đường dẫn (các agent cùng host
chung filesystem). `handle.send()` trả `void` (bỏ biên nhận `deliveryStatus`).

---

## 3. Mô hình trạng thái agent

- Trạng thái agent: `initializing | idle | running | error | closed`. `closed` là bản ghi còn resume được nhưng
  không có runtime. Kèm `requiresAttention`, `attentionReason: finished | error | permission`. **[DOC+SRC]**
- Trạng thái workspace (tổng hợp): `needs_input | failed | running | attention | done`. **[DOC]**
- Kết quả `run()/waitForFinish()`: `status: idle | permission | error | timeout`, `lastMessage`, `final`, `error`. **[DOC]**
- Quan sát thay đổi từ server plugin **[DOC]**:
  - Hook (đẩy, best effort, không replay): `agent.create.after`, `agent.turn.before/after`,
    `agent.permission.before/after`, `agent.close.after`, `agent.archive.after`.
  - Subscription SDK: `paseo.agents.list({ subscribe: {} })` (snapshot rồi `agent_update` upsert/remove),
    `agent.subscribe(handler)`, `agent.timeline.subscribe(handler)`, `paseo.observeEvents([...])`,
    `agent.backgroundWork.subscribe`, `agent.queue.subscribe`.
  - Không suy ra "turn xong" từ chuyển trạng thái sang `idle`; dùng `turn_completed/failed/canceled`. **[DOC]**
- Tin nhắn cuối của turn: `run()`/`waitForFinish()` trả `lastMessage`; hoặc trong `agent.turn.after`:
  `agent.timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true })` rồi lọc `entry.turnId === event.turnId`
  (cần `features.wholeTurnTimeline`). **[DOC]**
- Transcript: `agent.timeline.refetch({ direction, cursor, limit, projection, wholeTurns })` có phân trang;
  subscribe chỉ live, sau reconnect phải tự refetch. Plugin ghi được dòng riêng: `timeline.append({ type: "plugin", id, kind, version, data })`,
  data tối đa 64 KiB. **[DOC]**
- Token/chi phí: `agent.lastUsage` (`inputTokens, cachedInputTokens, outputTokens, totalCostUsd,
  contextWindowMaxTokens, contextWindowUsedTokens`) là của **turn gần nhất**; `sessionMetrics` do provider tự
  định dạng. Không có tổng chi phí cộng dồn theo agent hay theo cây con. **[SRC]** `protocol/src/agent-types.ts`.
  `paseo.providers.listUsage()` là quota tài khoản, không phải tiêu thụ của agent. **[DOC]**

---

## 4. `agent.create.before`: phủ những đường tạo nào, có biết người tạo không

- **Phủ mọi đường tạo thường. [SRC]** Hook được gọi trong `AgentManager.createAgentSession`
  (`agent/agent-manager.ts` ~dòng 2122), điểm chung của app UI, CLI `paseo run`, MCP `create_agent`, SDK
  (kể cả plugin khác), schedules, Hub. Không gọi cho agent `internal` (helper riêng của daemon), không gọi cho
  resume và import. Có gọi lại khi `createAgentFromRecord` dựng phiên đầu cho bản ghi đã lưu, nên handler phải
  idempotent. Docs chỉ nói rõ điều này cho `worktree.create.before` ("app, CLI, MCP, and agent creation"). **[DOC]**
- **Không định danh người tạo. [SRC]** Request chỉ có `config`, `env`, `metadata` (metadata do người gọi gửi),
  `workspaceId`. Không có `labels`, `callerAgentId`, `parentAgentId`.
- **Điểm sớm nhất biết cha: `agent.open.before` với `reason: "create"`. [SRC]** `request.labels` chứa label
  lúc tạo, gồm `paseo.parent-agent-id` (và `paseo.parent-server-id`). Hook này chạy trước
  `client.createSession` và `registerSession`, nên **throw ở đây chặn được việc tạo** (agent chưa được đăng ký).
  Workspace tạo kèm có thể còn sót lại. **[SUY LUẬN]**
- Sau đó: `agent.create.after` có `agent.parentAgentId`; plugin có thể `archive()` agent vi phạm (không có
  `kill` trong SDK công khai).
- Cảnh báo: danh tính người tạo là **tự khai**. `callerAgentId` là trường wire do client gửi; MCP nhận
  `?callerAgentId=`; CLI lấy từ env `PASEO_AGENT_ID`; MCP `create_agent` còn chấp nhận dạng legacy
  `relationship: detached` (đến 2027-01-17); `update_agent`/`paseo agent update` đặt được label bất kỳ và
  `setLabels` không chặn label dự trữ. Agent có shell có thể tạo agent gốc không cha. **[SRC]**
- Thiết kế khuyến nghị: mọi việc spawn đi qua tool của plugin (plugin gọi
  `workspace.agents.create({ parent, metadata: { role, depth, ownerId } })`), khi đó `agent.create.before`
  kiểm tra được qua `metadata`; `agent.open.before` làm lưới thứ hai cho agent tạo bằng đường dựng sẵn.

---

## 5. Ẩn/gỡ tool dựng sẵn của Paseo theo từng agent; bypass qua CLI

- **Từ hook: không. [DOC+SRC]** `agent.open.before` chỉ đổi được `env`, `appendSystemPrompt`, `tools` (của plugin),
  `mcpServers` (của plugin), `wrap`. Chính sách tool dựng sẵn tra theo **provider id chính xác**
  (`resolvePaseoToolPolicy(providerId)`), không theo agent.
- **Qua provider profile tuỳ biến (`extends`): được, theo provider id. [DOC]** `agents.providers.<id>.paseoTools =
  { enabled?: false, disabledTools?: [...] }`; profile tuỳ biến **không thừa kế** policy qua `extends`; con nhận
  policy của provider id của chính nó. Agent đang chạy giữ catalog lúc launch.
- **Kết hợp để gần đạt "theo agent" [SUY LUẬN từ SRC]:** `agent.create.before` được đổi `config.provider`.
  Plugin tạo sẵn các provider id theo vai trò (`claude-worker`, `codex-worker`, ...) bằng
  `paseo.config.patch({ providers: {...} })` (schema patch cho phép `providers` passthrough, gồm `paseoTools`) rồi
  ánh xạ vai trò sang provider id lúc tạo. Phải liệt kê từng tool trong `disabledTools`, đừng dùng
  `enabled: false` vì sẽ tắt cả tool plugin.
- **Toàn host:** `daemon.tools.groups.orchestration: false` gỡ toàn bộ tool điều phối dựng sẵn cho mọi agent,
  trong khi tool plugin (nhóm `plugin`) vẫn còn miễn là `daemon.tools.enabled` bật. **[SRC]**
  `agent/tools/paseo-tools.ts` (registerTool), `tools/plugin-tools.ts`.
- **Riêng Claude:** `config.options.disallowedTools` (đặt theo agent trong `agent.create.before`); tên tool MCP
  dạng `mcp__paseo__create_agent`. **[DOC cho option; tên tool là SUY LUẬN]**
- **Bypass qua CLI: luôn có thể. [DOC]** Docs nói rõ đây "is not a security boundary for an agent that can access
  the host through a shell"; đường CLI không cần Enable tools.
- `terminal.create.before` chỉ áp dụng cho terminal do Paseo tạo (kể cả terminal agent mở bằng tool Paseo),
  **không** áp dụng cho shell tool nội bộ của harness. `command.run.before` chỉ cho lệnh `setup`/`teardown`
  trong `paseo.json`. Hai hook này không chặn được `paseo run` trong Bash của agent. **[DOC]**
- `wrap` ở `agent.open.before` bọc cả harness (kèm MCP stdio và terminal ACP) trong launcher sandbox của bạn;
  đây là đường duy nhất tạo ranh giới thật (chặn socket/cổng daemon, giấu binary `paseo`). Cần provider có
  `launchWrap: true` (mọi provider dựng sẵn và ACP tuỳ biến). **[DOC]**
- Giảm thiểu mềm khác **[SUY LUẬN]**: từ chối lệnh `paseo ...` trong `agent.permission.before` (chỉ khi provider
  xin quyền, không có với Pi hay chế độ bypass); đặt env/`PATH` shim trong hook; rule `permissions.deny` của Claude;
  sandbox của Codex. Lưu ý `PASEO_AGENT_ID` được đặt **sau** hook nên hook không gỡ được.

---

## 6. Lưu trữ, vòng đời, đồng thời của plugin

- **Settings [DOC]:** `defineSettings({ id, scope: "host" | "device", version, schema, migrate? })`;
  server: `server.registerSettings(def)` trả `{ read(), subscribe() }` (server **chỉ đọc**; ghi từ client qua
  `useSettings(def).save(values, revision)`, cả tài liệu, có kiểm tra revision). Sống qua restart daemon, reload,
  disable, update; **xoá khi gỡ plugin**. Là JSON thường phía host, không phải kho bí mật.
- **Không có KV store hay thư mục dữ liệu chính thức cho plugin. [DOC+SRC]** Daemon chỉ truyền
  `settingsDirectory/<pluginId>` cho settings. Server plugin có toàn quyền Node fs, nên các plugin cộng đồng tự ghi
  file (Mesh: `<PASEO_HOME>/paseo-mesh/config.json`; Ensemble: `.agents/` trong repo).
- **Metadata agent/workspace [DOC+SRC]:** `Record<string, JsonValue>`, `setMetadata(patch)` (khoá cấp cao thay thế,
  `null` xoá), sống qua restart, có trong mọi payload hook. **Không thấy giới hạn kích thước** trong schema
  (`EntityMetadataSchema = z.record(z.string(), JsonWireValueSchema)`); nhưng nó nằm trong file JSON của agent và
  được phát kèm mọi snapshot, nên giữ nhỏ. Giới hạn có ghi: dòng timeline plugin 64 KiB; RPC 100 MiB; notification
  title 160, body 500 ký tự, 10 burst + 1/6 giây.
- **Vòng đời [DOC+SRC]:** mỗi plugin một tiến trình con Node (`fork`, IPC), khởi tạo timeout 30 giây. Reload =
  dừng bản cũ, chạy cleanup, biên dịch lại, khởi động lại; trạng thái trong bộ nhớ mất. Reload thất bại thì ở
  trạng thái failed, không quay về bundle cũ. Tiến trình plugin chết: bị gỡ khỏi runtime, các request đang chờ bị
  reject, **không thấy cơ chế tự khởi động lại** (`handleChildClose`). **[SRC]** `server/plugins/runtime.ts`.
- **Đồng thời [DOC]:** các event hook có thể chồng nhau, không đảm bảo thứ tự hoàn tất; giao event live, best
  effort, **không replay, không lưu, không retry**. Hook chờ có timeout 30 giây. Trong `agent.open.before` không
  được `await` thao tác ghi lên chính agent đang mở (deadlock).
- **Timer/việc nền: được phép. [DOC]** Docs nhắc "background watcher"; cleanup phải giải phóng timer, watcher,
  socket. Kết nối `paseo` của server plugin đóng khi plugin dừng.
- Hệ quả: assignment bền vững phải do plugin tự lưu và có vòng đối soát lúc khởi động
  (`agents.list` + metadata) vì có thể lỡ event khi plugin dừng.

---

## 7. Workspace và worktree từ SDK/plugin

- **Tạo [DOC+SRC]:**
  - Thư mục: `paseo.workspaces.create({ source: { kind: "directory", path }, title?, metadata?, background?, agent? })`.
  - Nhánh mới: `source: { kind: "worktree", cwd, action: "branch-off", refName: "origin/main", branchName, worktreeSlug? }`.
  - Nhánh có sẵn: `action: "checkout", refName: "<branch>"`.
  - PR/MR: `action: "checkout", checkoutSource: { kind: "change_request", forge: "github", number }`.
  - Kèm agent đầu tiên: tham số `agent`. `paseo.workspaces.open(cwd)` tái dùng workspace đang hoạt động.
- **Liệt kê:** `paseo.workspaces.list({ filter, page, subscribe? })`; `includeBackground` để thấy workspace nền. **[DOC]**
- **Handle [SRC]:** `setTitle`, `setMetadata`, `setPinned`, `setLabel(name, { assigned })`, `setBaseBranch({ baseRef })`,
  `archive()`, `agents.create()`, `terminals.create()/list()`. Snapshot có `kind`, `branch`, `diffStat { additions, deletions }`,
  `parentWorkspace`, `status`, `metadata`.
- **Archive làm gì [DOC]:** archive workspace và các phiên nó sở hữu; khi workspace cuối cùng dùng worktree bị
  archive, Paseo chạy `teardown` rồi **xoá thư mục worktree** (chỉ worktree do Paseo tạo). Teardown lỗi/timeout
  thì vẫn archive nhưng worktree nằm lại. MCP `archive_workspace` giữ worktree có thay đổi chưa commit trừ khi
  `force`. Có Undo trong app. **Số phận của branch: [CHƯA RÕ]** docs không nói xoá branch; cần kiểm thử.
- **Merge/tích hợp, diff/status: không có trong `PaseoApi` công khai. [SRC]** Giao thức nội bộ (`DaemonClient`)
  có `getCheckoutStatus`, `getCheckoutDiff`, `checkoutMerge`, `checkoutMergeFromBase`, `checkoutPush`,
  `checkoutPrCreate`, `checkoutPrMerge`, `checkoutPrStatus`, nhưng không lộ qua `paseo` của plugin. Cách làm:
  server plugin tự chạy `git`/`gh` bằng `execCommand` từ `@getpaseo/plugin/server` trong `workspace.directory`.
  Có cấu hình host `autoArchiveAfterMerge`.
- **`paseo.json` [DOC]:** `worktree.setup`, `worktree.teardown` (+`teardownTimeoutMs`), `worktree.terminals`,
  `scripts` (kể cả `type: "service"` với `$PASEO_PORT`), đọc từ bản đã commit của base branch. `.worktreeinclude`
  sao chép file bị gitignore. Hook liên quan: `worktree.create.before` (đổi branch/path), `worktree.create.after`,
  `command.run.before`; `server.registerWorktreeManager()` (0.17) để công cụ ngoài quản worktree.

---

## 8. Điểm đóng góp UI phía client cho dashboard điều phối

Tất cả đăng ký trong `index.client.tsx` qua `PluginClientContext` **[DOC+SRC]**
(`https://paseo.sh/docs/plugins/reference`, `packages/plugin/src/client/contracts.ts`):

| Điểm đóng góp | API | Ghi chú |
| --- | --- | --- |
| Màn hình toàn trang | `addScreen({ id, title, Component })`, `openScreen({ screenId, params })` | params nằm trong URL |
| Mục sidebar | `addSidebarHeaderItem`, `addSidebarFooterItem` | một item render nhiều hàng động, có popover |
| Thay cả sidebar | `addSidebarView` (0.16) | người dùng tự chọn trong Settings; có `useAgents/useWorkspaces` với `where/orderBy/groupBy`; ví dụ có "nested agents" |
| Badge trên hàng workspace | `addWorkspaceRowBadgeItem` | |
| Panel workspace / agent | `addWorkspacePanel`, `addAgentPanel` (0.13) | mở thành tab; `useTabState` |
| Pill trên composer | `addComposerPill({ workspaceId, agentId, button })` | nằm cùng hàng Tasks và Subagents; action/menu/popover |
| Control trong composer | `addComposerItem` + `useComposer()` | đọc/ghi prompt, model, mode, options, **metadata** của agent hoặc draft |
| Trường ở New workspace | `addNewWorkspaceItem` + `useNewWorkspace()` | đặt branch, baseRef, metadata workspace |
| Slash command | `addSlashCommand({ name, context, onSubmit })` | chạy **phía client** |
| Command Center | `addCommandCenterItem({ context: global/workspace/agent, onSelect })` | |
| Nút header | `addHeaderButton` | |
| Dòng timeline | `addTimelineTransformer`, `addTimelineRenderer`; server `timeline.append` | |
| Settings | `addSettingsScreen`, `useSettings` | |
| Thông báo | server `notifications.send` (0.18), client `onNotificationOpen` | |
| Dòng dữ liệu live | `defineRpc`/`useRpc`, `defineSubscription`/`useSubscription` (0.15) | |

- **Slash command có chạy code plugin và gửi text cho agent được không: được. [DOC + SUY LUẬN]** Text
  `/name args` không gửi cho agent; `onSubmit` nhận `{ args, agent, workspace, paseo, rpc, composers, workspaceLayout }`,
  nên có thể gọi `rpc(...)` sang server plugin và `paseo.agents.ref(agent.id).send(...)` hoặc
  `composers({ agentId })[0].setPrompt/insertText`. Paseo không chờ `onSubmit`; không chạy khi composer có đính kèm.
  Cần một client đang mở.
- **Đọc trạng thái live phía client [DOC]:** `useAgent(idOrRef, selector)`, `useWorkspace(...)`, `useAgents/useWorkspaces/
  useProjects/useTerminals(query)` đọc từ state đã chuẩn hoá của app (không RPC). Snapshot agent có `status`,
  `parentAgentId`, `labels`, `metadata`, `background`, `backgroundWork.count`, `requiresAttention`. `usePaseo()` cho
  SDK; `useHosts()` + `getPaseoClient(serverId)` cho host khác.
- **Ràng buộc đa nền tảng [DOC]:** client chạy trên iOS, Android, web (React Native Web). Chỉ dùng
  `View/Text/Pressable/ScrollView/TextInput`; không HTML, không `className`/CSS, không `window/document/localStorage`;
  màu từ `theme.colors`, bố cục theo `layout.compact`. Không import `node:*`, không import chéo `client/` và
  `server/` (lỗi biên dịch). Module client chỉ gồm danh sách host cung cấp. Lỗi không bắt được trong handler trên
  mobile có thể làm sập app nếu không có frame của plugin.
- Không có điểm đóng góp để sửa **Subagents track dựng sẵn**; chỉ thêm pill bên cạnh hoặc thay cả sidebar. **[SUY LUẬN]**

---

## 9. Quyền (permissions)

- **Được. [DOC]** `await paseo.agents.ref(agentId).respondToPermission({ requestId, response })` với
  `response: { behavior: "allow", selectedActionId?, updatedInput?, updatedPermissions? } |
  { behavior: "deny", message?, interrupt?, selectedActionId? }`. Trả lời request đã xử lý thì lỗi.
- Liệt kê request đang chờ: hook `agent.permission.before` (`{ agent, request: AgentPermissionRequest }`,
  `kind: tool | plan | question | mode | other`), hoặc `agent.refresh()` rồi `agent.pendingPermissions`, hoặc
  snapshot từ `agents.list()` (mỗi agent có `pendingPermissions`). SDK không có lời gọi "liệt kê toàn host" như
  MCP `list_pending_permissions`. **[DOC+SRC]**
- `agent.permission.after` báo mọi kết quả. Xin quyền không kết thúc turn. Hook là notification, nên luồng
  "supervisor duyệt" là bất đồng bộ; người dùng vẫn có thể trả lời trước trong app.
- Lưu ý provider: Pi không có permission mode (chỉ có câu hỏi từ extension UI); Hub chạy unattended tự từ chối
  prompt bất ngờ (0.18.2).

---

## 10. Liên host

- **Có sẵn "connected hosts" (0.13). [DOC+SRC]** `context.paseo.hosts`: `list()`, `add({ connection, label, metadata, sourceKey })`,
  `update`, `remove`, `observe()`, và `client(serverId)` trả một `PaseoApi` trỏ sang host đích qua daemon đang
  chọn. Địa chỉ hoá bằng `serverId`; quản lý bằng `registrationId`. Chỉ **một chặng** (không chọn chặng thứ hai).
- Kết nối/xác thực: daemon A lưu thông tin trong `hosts.json` (0600); chấp nhận TCP `host:port`, `ws/wss`, socket,
  `ssh://`, URL relay/pairing (E2EE Noise NK), mật khẩu daemon; danh tính host được ghim. Hai daemon phải quảng bá
  `connectedHosts` và `hostMultiplexing`. **[SRC]** `docs/connected-hosts.md`.
- MCP: `list_hosts` và `serverId` trên `create_workspace`, `list_workspaces`, `create_agent`, `send_agent_prompt`,
  `get_agent_status`, `get_agent_activity`, `list_agents`. Cha con liên host qua label `paseo.parent-server-id`;
  Subagents track hiển thị con ở host khác; SDK `parent` nhận `AgentAddress { serverId, agentId }`.
- **Hook của host B không chuyển về plugin ở A. [DOC]** Muốn hook ở B phải cài plugin ở B, hoặc từ A subscribe qua
  SDK định tuyến (`remote.agents.list({ subscribe: {} })`, `timeline.subscribe`). Theo dõi con ở xa: 3 lần quan
  sát thất bại thì kết thúc với thông báo "không quan sát được".
- Client plugin: `useHosts()`, `getPaseoClient(serverId)` mượn kết nối đã xác thực của app.
- SDK độc lập: `createPaseoClient({ url, password | authHeader, e2ee })`.
- **Paseo Mesh dựa vào gì [SRC repo jtsang4/paseo-mesh]:** không dùng connected hosts. Nó đóng gói
  `@getpaseo/client` (`DaemonClient`) để tự mở kết nối tới từng peer (relay E2EE hoặc WebSocket trực tiếp, có
  SSH tunnel), phục vụ một MCP server riêng trên 127.0.0.1 và chèn vào `mcpServers` của agent mới bằng hook cũ
  `before("agent.create")`; dùng nonce qua env để nhận diện agent gọi; lưu peer và mật khẩu trong
  `<PASEO_HOME>/paseo-mesh/config.json`. Giới hạn: chỉ agent tạo sau khi cài mới có tool; Pi không nhận.

---

## 11. Khác biệt provider

Nguồn: cờ capability trong các adapter (`agent/providers/claude/agent.ts`, `codex-app-server-agent.ts`,
`pi/agent.ts`, `opencode-agent.ts`), `docs/providers.md` trong repo, docs hooks. **[SRC]** trừ khi ghi khác.

| Khía cạnh | Claude Code | Codex | Pi | OpenCode |
| --- | --- | --- | --- | --- |
| Tích hợp | Claude Agent SDK + CLI `claude` | `codex` app-server | `pi --mode rpc` | server OpenCode + bridge plugin |
| `systemPrompt` (lưu) | Có | Có | Có, nối qua extension Paseo sinh ra | Có (`system` mỗi prompt) |
| `appendSystemPrompt` của plugin | Có | Có; cập nhật cần Codex >= 0.121.0; dạng "instruction snapshot" thêm vào thread | Có (qua extension) | Có |
| Tool plugin / tool Paseo | MCP (`paseo`) | MCP | MCP, cần Pi >= 0.99 hoặc `pi-mcp-adapter` | Native qua bridge; danh sách cố định tới khi mở lại |
| `mcpServers` | Có | Có | Có điều kiện như trên; không SSE với MCP dựng sẵn | Có (daemon tự kết nối, v2 >= 2.0.29) |
| Mode | `plan, default, acceptEdits, auto, bypassPermissions` | `auto, auto-review, full-access` (không dynamic) | **Không có mode** | `build, plan` + agent tự định nghĩa |
| Resume sau restart daemon | Có | Có | Có (file phiên JSONL) | Có (phiên native mất thì resume lỗi) |
| Steer | Có (đẩy vào query đang chạy) | Có (`turn/steer`) | Có (RPC `steer`, giao sau tool call đang chạy; slash command thì không) | Có (`prompt_async`, vào lần gọi LLM kế) |
| Interrupt | Có | Có | Có (`clear_queue` + `abort`) | Có |
| Yêu cầu quyền | Có (`canUseTool`) | Có (theo `approval_policy`) | Chỉ câu hỏi từ extension UI | Có (`permission: ask`) |
| Liệt kê model | Có | Có | Có | Có |
| Rewind | hội thoại + file | hội thoại | hội thoại | chỉ "both" |
| Provider options kiểm tra chặt | Có | Có | Tự diễn giải | Có |
| Launch wrap | Có | Có (harness chạy ở thư mục daemon) | Có (cần thấy thư mục temp) | Có (server riêng sau wrap) |

Ghi chú thêm:
- ACP (Copilot, Cursor, Gemini, ...): **không gửi system instructions** cho provider. **[DOC]**
- OMP: native tool, có mode `full, write, ask`; subagent native của OMP được nhập thành subagent Paseo.
- Subagent native của provider (Task của Claude, v.v.) **không phải** agent được quản lý: không có hook, chỉ là
  dòng chỉ đọc trong Subagents track. **[SRC]**
- Khôi phục sau restart: `agents.resumeOnStartup` **mặc định tắt**; bật thì daemon mở lại phiên và gửi
  "Resume working." cho agent đang `running` (best effort, có thể lặp hoặc mất một lần tiếp tục). **[SRC]**

---

## 12. Liên tục phiên

- `agent.open.before`: `reason: "create" | "resume" | "refresh" | "import"`, `purpose: "interactive" | "history"`
  (mở để đọc lịch sử thì bỏ qua tools, mcpServers, instructions). **[DOC]**
- Mở phiên xảy ra khi: tạo; resume sau restart daemon; resume sau khi runtime idle bị thu hồi (sau 1 giờ, tắt bằng
  `agents.idleRuntimeCleanup: false`); đọc lịch sử; import phiên ngoài; reload. Đóng runtime giữ nguyên định danh,
  timeline, labels, quan hệ cha con, hàng đợi. **[DOC+SRC]**
- Reload: `agent.reload()` đóng rồi mở lại phiên provider với cấu hình hiện tại, ngắt turn đang chạy;
  `agent.refresh()` chỉ đọc snapshot. **[DOC]**
- Compaction: do provider quản; xuất hiện như mục timeline `compaction`; **không có hook**. Có thể gửi lệnh
  `/compact` như một prompt (prompt bắt đầu bằng `/tên` được coi là command). `queue` chờ cả compaction. Việc
  instruction của plugin còn hiệu lực sau compaction tuỳ provider. **[SRC; phần hiệu lực là SUY LUẬN]**
- Fork/tiếp nối hội thoại của agent khác: app có Fork và giao thức có `agent.fork_context.request`
  (`buildAgentForkContext`), `rewindAgent`, `switchAgentProvider` (0.18.0), `importAgent`, nhưng **không lộ trong
  `PaseoApi` công khai**. **[SRC]** Cách làm trong plugin: đọc timeline agent nguồn rồi đưa bản tóm tắt vào prompt
  đầu của agent mới (kiểu skill `/paseo-handoff`), hoặc dùng `DaemonClient` nội bộ (không ổn định).
- Một agent tạo bằng SDK không "tiếp tục" phiên provider của agent khác. **[SUY LUẬN]**

---

## 13. Agent profiles

- Trường **[SRC]** `packages/protocol/src/agent-profile.ts`: `id, name, icon?, color?, provider, model?, modeId?,
  thinkingOptionId?, options?, systemPrompt? (chỉ khi tạo), notes? ("When to use")`, passthrough. Lưu theo host
  trong cấu hình daemon (`agentProfiles`).
- Plugin đọc: `(await paseo.config.get()).config.agentProfiles`; ghi: `paseo.config.patch({ agentProfiles: [...] })`
  (thay cả mảng; đây là bề mặt quản trị, ảnh hưởng mọi client). Agent đọc qua MCP `list_profiles`. **[SRC]**
- `create_agent` (MCP) và SDK **không có tham số profile**; profile chỉ là dữ liệu để người gọi tự áp vào
  `provider/model`, `modeId`, `thinkingOptionId`, options. **[DOC]**
- **Plugin tự định nghĩa role preset: được và nên làm.** Lưu preset trong settings (`defineSettings`) hoặc file
  trong repo, rồi áp ở `agent.create.before` (provider, model, modeId, thinking, `systemPrompt`,
  `providerOptions`, `mcpServers`, `toolPolicy`, `metadata`) và `agent.open.before` (`appendSystemPrompt`, `tools`).
  Team Manager và Ensemble đều làm vậy. **[DOC + tiền lệ]**

---

## 14. Background, labels, title; đổi cha

- **Background agent** (`background: true`, cố định lúc tạo): không mở tab, không vào Subagents track của cha,
  không trạng thái sidebar, không thông báo, ẩn khỏi danh sách mặc định (`includeBackground` để thấy); vẫn bền
  vững, vẫn có hook, vẫn có finish notification về người gọi. Con của cha background mặc định background. Cần
  `features.backgroundAgents` (0.15/0.16). **[DOC]**
- **Background workspace**: ẩn khỏi sidebar trừ khi bật Show background; agent bên trong đọc `background: false`
  trừ khi tạo là background agent. **[DOC]**
- **Subagents track**: thành viên = `parentAgentId === agent.id && !archivedAt` (không background); con ở workspace
  khác vẫn thuộc track của cha và còn mở thành tab ở workspace của nó. Archive cha thì archive dây chuyền các con,
  trừ con ở workspace khác hoặc đang mở tab (những con này bị detach). Trạng thái workspace: con cùng workspace
  đang chạy làm workspace `running`. **[SRC]** `docs/agent-lifecycle.md`.
- **Labels**: `Record<string,string>`, đặt lúc tạo (`labels`), lọc phía daemon `agents.list({ filter: { labels } })`.
  Label dự trữ: `paseo.parent-agent-id`, `paseo.parent-server-id`, `paseo.open-agent-tab.<clientId>`.
  Workspace có label riêng (mảng tên) qua `setLabel`. **[DOC+SRC]**
- **Title**: agent `title` lúc tạo (MCP giới hạn 60 ký tự), MCP `update_agent` đổi tên; workspace `setTitle`.
  SDK công khai không có đổi title agent sau khi tạo. **[SRC]**
- **Đặt/đổi cha từ plugin:**
  - Đặt lúc tạo: `agents.create({ parent })` hoặc `workspace.agents.create({ parent })` (id, `AgentAddress`, hoặc handle). **[DOC]**
  - Gỡ cha: `agent.detach()`. **[DOC]**
  - Đổi cha sau khi tạo: **không có API công khai**. Về kỹ thuật cha là label nên `update_agent` (MCP) hoặc
    `paseo agent update` có thể ghi đè (không thấy chặn label dự trữ), nhưng đây không phải hợp đồng được hỗ trợ. **[SRC + SUY LUẬN]**
  - Khuyến nghị: giữ cây Lead/Manager/Chief trong `metadata` và kho của plugin; chỉ dùng cha con của Paseo cho
    quan hệ trực tiếp cần Subagents track và archive dây chuyền.

---

## 15. Phiên bản và phân phối

- Hiện tại: **0.18.2**. Mốc tối thiểu (CHANGELOG + docs + chú thích COMPAT trong source):

| Tính năng | Bản tối thiểu | Nguồn |
| --- | --- | --- |
| Entry `index.client.tsx`/`index.server.ts`, `requirements.paseo` | 0.8.0 | DOC |
| Hook vòng đời (API cũ `server.before/on`), đổi provider/model/env/MCP khi tạo | 0.8.0 | CHANGELOG |
| Connected hosts | 0.13.0 | CHANGELOG |
| Tool plugin theo agent, MCP lúc mở phiên | 0.14.0 | CHANGELOG |
| `server.addHook` (tên mới) | docs ghi 0.14; CHANGELOG ghi dưới 0.15.0. Chọn >= 0.15.0 cho chắc | DOC vs CHANGELOG |
| Subscription plugin, provider options | 0.15.0 | SRC/DOC |
| `metadata` agent/workspace, composer item, background agent, sidebar view | 0.16.0 | CHANGELOG |
| `appendSystemPrompt` của plugin | 0.17.1 | CHANGELOG |
| `activeTurnBehavior` steer cho agent | 0.17.2 | SRC |
| Launch `wrap` (kèm `terminal.create.before`, `command.run.before`: suy luận cùng đợt) | 0.17.5 | CHANGELOG |
| `notifications.send`, tunnel provider, provider switching | 0.18.0 | DOC/SRC |
| `queue` cho nguồn không phải agent, `agent.queue`, nhóm `daemon.tools.groups`, metadata workspace qua MCP | 0.18.2 | CHANGELOG/SRC |
| `workspaceLayout`, `tab.id` | 0.18.3 (chưa phát hành) | DOC |

- `requirements.paseo` trong `paseo-plugin.json`: semver range của npm; bỏ trống nghĩa là `<0.8.0` (bị từ chối);
  prerelease thoả range theo lõi stable; daemon kiểm tra lúc cài, khởi động, enable, reload; **mỗi app client
  cũng tự kiểm tra** trước khi chạy code client. Khoá `requirements` lạ bị từ chối. Đề xuất `>=0.18.2`. **[DOC]**
- Khử dùng có hạn: `server.before/on` bỏ sau 2027-04-30; `openPanel` sau 2027-05-01; `event.timeline` sau 2027-05-31. **[DOC]**
- Kiểm thử **[DOC]:** không có test harness hay mock chính thức cho plugin. Scaffold (`paseo plugin init`) cho
  project TypeScript strict, `npm run typecheck`, dev dependency cho test. Hướng dẫn là kiểm thử trên daemon thật:
  `paseo plugin install <dir>`, `paseo plugin reload <id>`, `paseo plugin ls`, `paseo plugin logs <id>`; dùng home
  cô lập (`paseo daemon start --home ~/paseo-test`). Ví dụ trong repo chỉ unit test hàm thuần bằng vitest.
  Tiền lệ: paseo-mesh có e2e harness riêng với plugin provider "echo" giả. **[SRC]**
- Phát hành **[DOC]:** npm (scope riêng, `npm-shrinkwrap.json` nếu có dependency runtime) hoặc repo GitHub công khai;
  nộp registry qua issue form ở `getpaseo/plugins`, reviewer ghim đúng version/commit; cài bằng
  `paseo plugin add owner/slug`. Cài trực tiếp: `git:owner/repo[:subdir] --ref`, `npm:@scope/name@ver`, đường dẫn
  thư mục. Plugin là code tin cậy, không sandbox. Registry hiện có khoảng 754 bản ghi. **[SRC]**

---

## 16. Plugin cộng đồng trùng lặp (tiền lệ)

Tìm thấy trong `getpaseo/plugins/plugins/<owner>/<slug>.json`; đọc README/OVERVIEW và grep API trong source server.
Mức đọc: vừa phải.

| Plugin | Repo | Cách làm phân cấp | API Paseo dựa vào |
| --- | --- | --- | --- |
| **FirstMate** (gpambrozio) | `gpambrozio/paseo-plugins/firstmate` | Một "first mate" điều phối; mỗi việc là một worker (agent riêng trong worktree riêng); bảng Queued/Working/Blocked/Done; trạng thái lưu file | Hook `agent.turn.before/after`; `agents.create/list/ref`, `send`/`run`, `agent.queue`, `activeTurnBehavior`, `respondToPermission`, `config.get/patch`, `workspaces.open`; CLI `paseo ls`, `PASEO_AGENT_ID`; ghi file bằng `node:fs` |
| **Ensemble** (duegin) | `DueGin/paseo-ensemble` | Một lead (orchestrator) + thành viên theo vai trò, hai chế độ delegation/team với bảng việc chung; team định nghĩa ở `.agents/teams/<workspace>.json`; run ở `.agents/runs/` | Khoảng 16 `defineAgentTool`; hook `agent.create.before`, `agent.open.before`, `agent.turn.after`, `agent.permission.before/after`, `agent.archive.after`; `metadata` + label `workspace-agents`; `agents.create`, `send`, `timeline.refetch/append`, `registerSettings`; yêu cầu >= 0.16.0 |
| **Paseo Agent Team** (gyuha) | `gyuha/paseo-agent-team` | Orchestrator chia việc theo vai trò (mỗi vai một provider/model); cùng định dạng file team với Ensemble | Không dùng hook; `agents.create/list/ref`, `workspaces.create/list/archive`, `send`, `waitForFinish`, `registerSettings`; hướng dẫn agent dùng CLI `paseo run`/`paseo send`; >= 0.13.0 |
| **Paseo Team Manager** (kogekiplay) | `kogekiplay/paseo-team-manager` | Phiên cấp cao nhất (không có label `paseo.parent-agent-id`) thành "commander"; subagent có label/metadata vai trò chỉ nhận instruction của vai; uỷ quyền bằng **tool MCP dựng sẵn** để giữ Subagents track và `notifyOnFinish` | Hook `agent.create.before`, `agent.open.before`; `appendSystemPrompt`; 2 tool (`team_get_roster`, `team_update_member_model`); `setMetadata`; `registerSettings` |
| **Playbooks** (lerenn) | `lerenn/paseo-playbooks` | Workflow YAML trong repo; một manager agent chạy từng bước, mỗi bước là subagent hoặc script, có vòng lặp và cổng chờ người | `workspaces.create`, `agents.create` với parent, `send`, `detach` |
| **Coordinator Board** (devbrother2024) | `devbrother2024/paseo-coordinator-board` | Bảng gom phiên theo project; một coordinator đọc hội thoại, giao việc, báo cáo | 7 tool (`plan_board_assignment`, `assign_board_worker`, `report_to_board`, ...); hook `agent.open.before`, `agent.turn.after`, `agent.permission.after`, `agent.close.after`, `agent.archive.after`; `send` với `sourceAgentId` + `activeTurnBehavior`, `agent.queue`, `timeline.refetch`, `execCommand`; >= 0.16.2 |
| **Paseo Mesh** (jtsang4) | `jtsang4/paseo-mesh` | Liên host, không phân cấp: agent ở host này điều khiển agent ở host khác | Xem mục 10; `createPaseoClient`/`DaemonClient` đóng gói, MCP server riêng, hook cũ `before("agent.create")`; >= 0.11.0 |

Rút ra: (1) tool plugin + `appendSystemPrompt` + `metadata` đủ để dựng vai trò; (2) chưa plugin nào ép buộc giới
hạn độ sâu hay allowlist ở mức hệ thống, tất cả dựa vào instruction; (3) trạng thái bền vững đều tự lưu ra file;
(4) hai trường phái: dùng tool dựng sẵn để hưởng Subagents track/finish notification, hoặc tự làm tool spawn
để kiểm soát.

---

## Hard gaps and risks

Mỗi mục: điều một bộ điều phối phân cấp cần, Paseo thiếu hoặc yếu ở đâu, và cách vòng tốt nhất.

1. **Không biết người tạo ở `agent.create.before`.** Không có caller/parent/labels. *Cách vòng:* ép ở
   `agent.open.before` khi `reason === "create"` qua `request.labels["paseo.parent-agent-id"]` (throw để chặn);
   hoặc cho mọi spawn đi qua tool plugin và mang `metadata { role, depth, ownerId }` để kiểm ở `create.before`;
   lưới cuối là `agent.create.after` rồi `archive()`.
2. **Quan hệ cha con và danh tính người gọi là tự khai, giả mạo được.** `callerAgentId`, `?callerAgentId=`,
   `PASEO_AGENT_ID`, label sửa được qua `update_agent`, tạo "detached" legacy. Không có ranh giới giữa các agent.
   *Cách vòng:* coi là chính sách hợp tác; nguồn sự thật về cây nằm trong kho của plugin theo `agentId`; đối soát
   định kỳ (`agents.list`) và archive agent ngoài sổ; cần ranh giới thật thì dùng launch `wrap` sandbox.
3. **Không gỡ được tool dựng sẵn theo từng agent; shell luôn vòng qua được bằng CLI `paseo`.** Policy chỉ theo
   provider id hoặc toàn host. *Cách vòng:* tắt `daemon.tools.groups.orchestration` toàn host và cấp tool plugin
   thay thế; hoặc tạo provider profile theo vai trò bằng `config.patch` + đổi `config.provider` lúc tạo; Claude
   thêm `disallowedTools`. Với CLI: từ chối trong `agent.permission.before`, shim `PATH`, hoặc `wrap`. Không cái
   nào trừ `wrap` là ranh giới bảo mật.
4. **Không có lời gọi tool chặn đáng tin để "hỏi chủ và chờ".** Trần 10 phút phía Paseo, timeout MCP của provider
   không được Paseo cấu hình (Codex có thể chỉ 60 giây, chưa đo). *Cách vòng:* tool trả ticket ngay, kết thúc turn,
   trả lời bằng tin xếp hàng có `sourceAgentId`; lưu ticket bền vững.
5. **`send()` từ plugin mặc định là `interrupt`.** Dễ cắt ngang turn của cấp dưới. *Cách vòng:* luôn truyền
   `activeTurnBehavior: "queue"` (cần >= 0.18.2) hoặc `sourceAgentId`; dùng `steer` có chủ đích.
6. **SDK công khai thiếu thao tác điều khiển.** Không có cancel/stop turn, kill, `setLabels`, đổi mode/model,
   đổi title agent, fork/rewind/switch provider, git status/diff/merge/PR. *Cách vòng:* `send(..., { interrupt })`,
   `reload()`, `archive()`; chạy `git`/`gh` bằng `execCommand`; gọi CLI `paseo stop`/`paseo agent mode`; hoặc đóng
   gói `@getpaseo/client` và dùng `DaemonClient` nội bộ (không ổn định, có thể vỡ theo bản).
7. **Không có primitive assignment/task bền vững, không có kho dữ liệu plugin.** Settings chỉ hợp cho cấu hình;
   metadata không giới hạn nhưng bị phát kèm mọi snapshot. Event hook best effort, không replay; tiến trình plugin
   chết thì không tự khởi động lại. *Cách vòng:* tự lưu JSON/SQLite dưới `PASEO_HOME` hoặc trong repo; ghi id
   assignment vào `metadata` agent/workspace; vòng đối soát lúc khởi động và theo chu kỳ; thao tác idempotent
   (`messageId`, `idempotencyKey`).
8. **Báo cáo lên cấp trên không tự có với con tạo bằng SDK, và chỉ at-least-once.** `notifyOnFinish` thuộc đường
   MCP/CLI, không gắn với turn cụ thể, có thể lặp sau crash. *Cách vòng:* tự làm trong `agent.turn.after` (đọc turn
   cuối, gửi cho owner kèm `sourceAgentId` và `messageId` ổn định); hoặc dùng tool dựng sẵn và chấp nhận ít kiểm
   soát hơn.
9. **Không có khái niệm độ sâu, allowlist vai trò, ngân sách.** Uỷ quyền lồng nhau không giới hạn; archive dây
   chuyền dừng ở con khác workspace hoặc đang mở tab. *Cách vòng:* plugin tự theo dõi `depth`/`role` trong metadata
   và ép ở các điểm của mục 1; tự archive cây con.
10. **Khác biệt provider làm lệch hành vi.** Pi không có mode và không xin quyền tool, cần Pi >= 0.99 hoặc adapter
    mới có tool; ACP không nhận system prompt; OpenCode/OMP giữ danh sách tool tới khi mở lại; Codex cần >= 0.121.0
    để cập nhật instruction; steer mỗi nơi một kiểu. *Cách vòng:* dò capability (`providers.snapshot()`,
    `agent.capabilities`); đặt hướng dẫn vai trò cả trong prompt đầu; ép chính sách trong `execute` của tool thay vì
    trong prompt; ma trận kiểm thử theo provider.
11. **Không có primitive merge/tích hợp; số phận branch khi archive chưa rõ.** Archive xoá thư mục worktree sau
    workspace cuối; docs không nói về branch. *Cách vòng:* plugin tự merge/PR bằng `git`/`gh`; ghi branch và base
    vào metadata workspace; kiểm thử hành vi archive trước khi dựa vào.
12. **Liên host chỉ một chặng và hook không đi qua host.** *Cách vòng:* cài plugin trên từng host, hoặc subscribe
    qua `paseo.hosts.client(serverId)`; Chief và Manager cùng host ở giai đoạn đầu.
13. **UI không can thiệp được Subagents track dựng sẵn; slash command chỉ chạy phía client.** Phải viết React
    Native đa nền tảng, không DOM. *Cách vòng:* screen/panel/pill/sidebar view riêng đọc `useAgents` + metadata; mọi
    logic quan trọng đặt ở server plugin, UI chỉ gọi RPC.
14. **Chi phí/usage chỉ có của turn gần nhất.** Không có tổng theo agent hay cây con. *Cách vòng:* cộng dồn trong
    `agent.turn.after` từ `lastUsage`, lưu vào kho plugin.
15. **API đổi nhanh, docs đi trước bản phát hành, không có test harness chính thức.** *Cách vòng:* ghim
    `requirements.paseo >= 0.18.2`, dò `server_info.features`, tránh API cũ sắp bỏ, CI chạy với daemon thật ở
    `--home` cô lập và một provider giả (tham khảo fixture echo-provider của paseo-mesh).

---

## Phụ lục: đường dẫn nguồn chính

Docs: `https://paseo.sh/docs/plugins/hooks`, `/docs/plugins/reference`, `/docs/plugins/providers`,
`/docs/plugins/publishing`, `/docs/plugins/sidebar-views`, `/docs/plugins/migration`, `/docs/sdk`,
`/docs/sdk/{quickstart,agents,events,workspaces,providers,provider-options,recipes,reference}`, `/docs/mcp`,
`/docs/cli`, `/docs/orchestration`, `/docs/orchestration-workflows`, `/docs/agent-profiles`, `/docs/worktrees`,
`/docs/workspaces`, `/docs/parallel-development`, `/docs/schedules`, `/docs/security`, `/docs/connectivity`,
`/docs/configuration`, `/docs/custom-providers`, `/docs/supported-providers/{claude-code,codex,pi,opencode}`.

Source (`getpaseo/paseo`):
- `packages/plugin/src/server/{lifecycle,agent-tools,contracts,index}.ts`, `packages/plugin/src/client/contracts.ts`
- `packages/client/src/index.ts` (`PaseoApi`, `PaseoAgentHandle`), `packages/client/src/daemon-client-core.ts`
- `packages/server/src/server/plugins/{runtime,agent-tools}.ts`, `plugins/lifecycle/index.ts`
- `packages/server/src/server/agent/agent-manager.ts`, `agent/create-agent/{create,intent}.ts`
- `packages/server/src/server/agent/tools/{paseo-tools,plugin-tools}.ts`, `agent/paseo-tool-policy.ts`,
  `agent/runtime-mcp-config.ts`, `server/tools-config.ts`
- `packages/server/src/server/agent/providers/{claude/agent,codex-app-server-agent,pi/agent,opencode-agent,acp-agent}.ts`
- `packages/protocol/src/{messages,agent-types,agent-labels,agent-profile,provider-config,provider-manifest}.ts`
- Docs nội bộ trong repo: `docs/agent-lifecycle.md`, `docs/providers.md`, `docs/connected-hosts.md`, `docs/plugins.md`
- `CHANGELOG.md`
