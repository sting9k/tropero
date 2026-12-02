# Paseo 0.18.2 cho G6–G12: host cho gì, không cho gì

Ngày khảo sát: 2026-12-03. File này bổ sung `research/paseo-capabilities.md`, không nhắc lại những gì đã có ở đó.
Mục tiêu: với từng nhu cầu của G6–G12 trong `ROADMAP.md`, xác định Paseo 0.18.2 có hay không, API chính xác,
giới hạn, và có đi qua SDK công khai `@getpaseo/client` hay không.

Nguồn:
- Mã đã cài trong `node_modules/@getpaseo/*`, bản 0.18.2. Đây là nguồn chính. Viết tắt đường dẫn:
  - `client/` = `node_modules/@getpaseo/client/dist/`
  - `protocol/` = `node_modules/@getpaseo/protocol/dist/`
  - `server/` = `node_modules/@getpaseo/server/dist/server/server/`
  - `server-utils/` = `node_modules/@getpaseo/server/dist/server/utils/`
  - `plugin/` = `node_modules/@getpaseo/plugin/dist/`
  - `cli/` = `node_modules/@getpaseo/cli/dist/`
- `./node_modules/.bin/paseo <lệnh> --help`.
- Docs `https://paseo.sh/docs/<path>.md` và `https://paseo.sh/changelog`. Docs bám nhánh chính nên có thể mới hơn 0.18.2.
- Không chạy daemon, không tạo agent. Mọi nhận định về hành vi lúc chạy đều suy từ mã.

Quy ước độ tin cậy:
- **[SRC]** đã xác minh trong mã đã cài (kèm đường dẫn).
- **[DOC]** lấy từ tài liệu.
- **[SUY LUẬN]** suy ra từ mã hoặc tài liệu, chưa chạy thử.
- **[CHƯA RÕ]** không tìm thấy.

Ba đường tới daemon, dùng trong cột "Qua SDK công khai hay không":
- **Công khai**: có trong `PaseoApi` (`client/index.d.ts`, `client/hosts/index.d.ts`).
- **Nội bộ**: chỉ có trong `DaemonClient` (`client/daemon-client-core.d.ts`, import qua `@getpaseo/client/internal/*`). Tài liệu ghi là không hỗ trợ.
- **MCP daemon**: tool ở `${httpOrigin}/mcp/agents`. tropero đã dùng đường này cho `cancel_agent` (`packages/host-paseo/src/paseo-host.ts`).

`PaseoApi` công khai chỉ có: `hosts`, `observeEvents`, `terminals`, `workspaces`, `projects`, `agents`, `providers`, `config` (`client/index.d.ts` dòng 496). Không có mục cho lịch, plugin, merge hay PR. **[SRC]**

---

## 0. Đính chính file trước

1. **MCP `archive_workspace` không có `force` ở 0.18.2.** Schema chỉ có `{ workspaceId }`. Tool không kiểm thay đổi chưa commit và trả về `{ workspaceId, archivedAgentIds, removedDirectory }`. **[SRC]** `server/agent/tools/paseo-tools.js` dòng ~1185.
   File trước ghi "giữ worktree có thay đổi chưa commit trừ khi `force`". Câu đó lấy từ docs nhánh chính, không đúng với bản đã cài.
2. **Số phận của branch khi archive: được giữ lại.** Đường archive không chạy `git branch -d` hay `-D`. **[SRC]** `server-utils/worktree.js`.
   `branch -D` chỉ chạy khi tạo worktree thất bại, và chỉ với nhánh vừa fetch (dòng ~1369).
3. **`lastUsage` không đồng nghĩa với "usage của lượt gần nhất".** Ý nghĩa của nó khác nhau theo provider, và nó không được lưu bền (xem G6). **[SRC]**

---

## G6. Uỷ quyền lồng nhau và sức khoẻ

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Usage từng lượt, Claude | Có một phần **[SRC]** | `turn_completed { provider, turnId?, usage?, metrics? }` (`protocol/messages.js` dòng 648). `usage` dựng trong `ClaudeContextUsageState.buildResultUsage` (`server/agent/providers/claude/agent.js`) gồm: `inputTokens = result.usage.input_tokens`, `cachedInputTokens = cache_read_input_tokens`, `outputTokens`, `totalCostUsd = total_cost_usd`, `contextWindowMaxTokens` lấy từ `modelUsage[model].contextWindow` | Token là của lượt và chỉ tính vòng chính, không tính subagent **[SRC]** (`claude/metrics.js`, `turnTokens`). `totalCostUsd` là **tổng chạy của cả `query()`**, không phải của lượt. Chi phí riêng của lượt chỉ có dạng chuỗi trong `turnMetrics` **[SRC]** | Công khai: `turn_completed` qua `agent.subscribe`/`observeEvents`, và `agent.lastUsage` | Cộng thẳng `totalCostUsd` mỗi lượt (cách `toUsage` đang làm) sẽ đếm trùng. Phải lấy hiệu với lần đọc trước. Token thì cộng thẳng được |
| Usage từng lượt, Pi | Có, nhưng khác hẳn Claude **[SRC]** | `turn_completed` của Pi **không có `usage`** (`server/agent/providers/pi/agent.js` dòng ~2199). Usage đến từ `PiUsagePoller` (`pi/usage-poller.js`): gọi RPC `get_session_stats` 3 giây một lần khi đang chạy. Lần đọc cuối chạy **sau** khi `turn_completed` đã phát (`refreshAfterTurn`). Các trường: `inputTokens = stats.tokens.input`, `cachedInputTokens = tokens.cacheRead`, `outputTokens = tokens.output`, `totalCostUsd = stats.cost`, context lấy từ `stats.contextUsage` | Số là thống kê **của cả phiên Pi**, không phải của lượt. Sự kiện `usage_updated` chỉ có bên trong daemon: schema stream trên dây không có loại này (`protocol/messages.js` ~dòng 640–700). Client chỉ thấy usage của Pi qua `lastUsage` trong snapshot | Công khai, nhưng chỉ qua `agent.lastUsage` (snapshot `agent_state`) | `turn_ended.usage` của tropero luôn là `null` với Pi. Phải đọc `lastUsage` sau khi lượt xong (sẽ có trễ) rồi lấy hiệu với lần trước |
| Quy tắc cập nhật `lastUsage` | Có **[SRC]** | `server/agent/agent-manager.js`: `usage_updated` **thay toàn bộ** `lastUsage` (dòng ~4063). `turn_completed` **gộp** `{ ...lastUsage, ...usage }` (dòng ~4212). Trong lúc chạy, Claude phát `usage_updated` chỉ chứa `contextWindowUsedTokens` và `contextWindowMaxTokens` | Đọc `lastUsage` giữa một lượt Claude chỉ thấy số context; token và chi phí tạm thời biến mất **[SRC]** | Công khai | Lấy token và chi phí từ `turn_completed` (Claude), hoặc từ snapshot sau lượt (Pi). Không lấy mẫu giữa lượt |
| Truy vấn lại tổng usage về sau | **Không** **[SRC]** | Bản ghi lưu trong `server/agent/agent-storage.js` có `sessionMetrics`, `lastError`, `labels`, `metadata`, nhưng không có `lastUsage`. Agent nạp từ kho có `lastUsage: undefined` (`agent-manager.js` dòng ~1719). `sessionMetrics` là mảng `{ label, value }` dạng chuỗi. `providers.listUsage()` và yêu cầu `usage.list_reports` là quota tài khoản | Không có API tổng theo agent hay theo cây. Daemon khởi động lại là mất `lastUsage` | — | Sổ cái tropero là nơi duy nhất giữ tổng. Phải ghi ngay khi nhận mỗi lượt |
| Context đang dùng (cho nghỉ hưu context) | Có **[SRC]** | `lastUsage.contextWindowUsedTokens` và `contextWindowMaxTokens`. Ngoài ra `AgentModelDefinition.contextWindowMaxTokens` (`protocol/agent-types.d.ts` dòng 72) | Claude cập nhật trong lúc chạy và ở cuối lượt. Pi cập nhật theo chu kỳ 3 giây và sau lượt | Công khai | Đủ để kiểm ngưỡng ở cuối lượt. Với Pi phải đọc trễ một nhịp |
| Phân biệt tiến trình chết với rảnh, Claude | Có một phần **[SRC]** | `handleRuntimeExit` (`claude/agent.js` dòng ~3761–3795) xử lý ba trường hợp, xem ghi chú ngay dưới bảng | Không có PID, không có probe. `runtimeInfo` chỉ có `provider, sessionId, model, thinkingOptionId, modeId, extra` (`protocol/messages.js` dòng 713) | Công khai: `status`, `lastError`, sự kiện | Với Claude, gắn `lost` khi gặp `turn_failed` hoặc `status: "error"`. Thoát êm lúc rảnh không phải mất mát |
| Phân biệt tiến trình chết với rảnh, Pi | **Không** **[SRC]** | `handleProcessExit` (`pi/agent.js` dòng ~1828). Khi rảnh: chỉ đặt `runtimeDead = true`, không phát sự kiện nào, status vẫn là `idle`. Lần gửi kế tiếp ném lỗi `"Pi process exited. Reload agent before sending another message."` (dòng ~949). Khi đang chạy: phát `turn_failed` | Không biết được trước khi gửi | — | Pi chết lúc rảnh chỉ lộ ra khi `deliver` lỗi với đúng câu trên. Khi đó tropero gọi `agent.reload()` (công khai) rồi gửi lại, hoặc gắn `lost` |
| `closed` không có nghĩa là chết | Có **[SRC]** | Daemon khởi động lại, hoặc bộ dọn runtime rảnh chạy, thì snapshot thành `closed` nhưng vẫn mở lại được. Bộ dọn ở `server/agent/idle-runtime-cleanup/index.js`, với `IDLE_PERIOD_MS = 60 * 60000`. Nó bật mặc định; tắt bằng `idleRuntimeCleanup: false` (`server/bootstrap.js` dòng ~1120) | Bộ dọn xét cả họ cha–con. Nó bỏ qua agent còn người chờ `waitForFinish` hoặc còn tin đang chờ | Công khai: `config.patch` | Không được coi `closed` là `lost`. Gửi tin vào agent `closed` thì daemon mở lại phiên **[SUY LUẬN]** |
| Liệt kê mọi agent kèm cha, labels, cwd | Có, nhưng có lỗ **[SRC]** | `agents.list({ includeBackground: true, filter: { includeArchived: true, labels?, statuses?, projectKeys? }, page: { limit (tối đa 200), cursor } })` (`FetchAgentsRequestMessageSchema`, `AgentDirectoryFilterSchema` trong `protocol/messages.js`). Snapshot có `cwd, workspaceId, labels, status, archivedAt, background, title, createdAt` | Không có trường `parentAgentId`: cha là label `paseo.parent-agent-id`, cộng `paseo.parent-server-id` (vắng nghĩa là cùng host) (`protocol/agent-labels.js`). Agent `internal` không bao giờ được liệt kê. Agent trong kho mà provider không khả dụng bị loại (`server/agent/directory.js`). `owner` của Hub không lên dây | Công khai | `listSessions` hiện tại không truyền `includeBackground` nên bỏ sót agent nền. Cần thêm cờ này cho đối soát |
| Phát hiện agent tự gõ `paseo run` | Có dấu vết **[SRC]** | CLI đọc `PASEO_AGENT_ID`, kiểm agent đó có thật, rồi gửi `callerAgentId` (`cli/chunks/chunk-HELCKLNQ.js` hàm `m`, được `paseo run` dùng trong `cli/chunks/chunk-J3FEDTBD.js`). Daemon đặt label cha theo caller (`server/agent/create-agent/intent.js` dòng 14–19) | Agent có thể xoá biến môi trường. `paseo agent detach` gỡ label cha (`agent-manager.js` dòng ~356) | Công khai (đọc label) | Đối soát: agent có label cha là agent của tropero mà không có trong sổ cái thì báo chủ. Agent không mang label cha chỉ còn đối chiếu được theo `cwd` và thời điểm **[SUY LUẬN]** |
| Fork | Không có trong SDK công khai **[SRC]** | Nội bộ: `DaemonClient.buildAgentForkContext({ agentId, boundaryCursor?, boundaryMessageId? })`, trả `attachment: TextAttachment`. Nó dựng bằng `buildAgentForkContextAttachment` (`server/agent/activity-curator.js`): bản chép đã lọc, bọc trong `<chat-history-summary>`, tối đa 100 000 ký tự | Đây không phải fork phiên của provider, chỉ là văn bản. Không có tool MCP tương ứng; không thấy trong `paseo agent --help` | Nội bộ | tropero tự làm: đọc `agent.timeline.refetch`, dựng bản bàn giao, tạo agent mới với `prompt` và `attachments` văn bản (công khai, có trong `PaseoAgentCreateOptions`) |
| Compact | Có, qua prompt **[SRC]** | Gửi tin `"/compact"`. Với Claude, lệnh được chuyển nguyên cho Claude Code (`CLAUDE_ROOT_ONLY_COMMANDS` gồm `clear, compact, context, …`, `claude/agent.js` dòng 232). Với Pi, Paseo tự xử lý `/compact` và `/autocompact`. Timeline có `CompactionTimelineItem { status: loading/completed, trigger: auto/manual, preTokens? }` (`protocol/agent-types.d.ts`) | Compact là một lượt và tốn token. Không có API riêng | Công khai (`agent.send("/compact")`) | Chỉ là phương án phụ. ROADMAP chọn nghỉ hưu bằng bàn giao sang phiên mới |
| Clear | Claude: có lệnh, nhưng hiệu lực khi chạy dưới SDK **[CHƯA RÕ]**. Pi: không có | `"/clear"` cũng nằm trong `CLAUDE_ROOT_ONLY_COMMANDS` và được chuyển nguyên. `/rewind` do Paseo xử lý (`revertFiles` và `revertConversation`, có nhánh `startFreshConversationSession`); đường gọi là `rewindAgent`, chỉ có trong `DaemonClient` **[SRC]** | — | Công khai (gửi prompt) / Nội bộ (`rewindAgent`) | Không dựa vào `/clear`. Nghỉ hưu context nghĩa là tạo agent mới |
| Agent đứng lâu, cần chú ý | Có **[SRC]** | Snapshot có `activeTurn { turnId, startedAt }`, `lastUserMessageAt`, `updatedAt`, `requiresAttention`, `attentionReason`, `pendingPermissions`, `backgroundWork { count, … }` (`AgentSnapshotPayloadSchema`, `protocol/messages.js` dòng ~730) | `updatedAt` cũng đổi vì những thay đổi không phải tiến triển **[SUY LUẬN]** | Công khai | Đo "đứng lâu" bằng `activeTurn.startedAt` và thời điểm timeline có mục mới gần nhất |
| Dừng ba tầng (B13) | Có **[SRC]** | (1) Huỷ lượt: MCP `cancel_agent`. (2) Đóng runtime: MCP `kill_agent`, mô tả là "Terminate an agent session permanently", nhưng thực chất gọi `closeAgentCommand`. (3) Archive: `agent.archive()` công khai, hoặc MCP `archive_agent` ("soft-delete"). Cả ba nằm ở `server/agent/tools/paseo-tools.js` dòng ~1680–1738 | Không có xoá cứng công khai (`deleteAgent` chỉ có trong `DaemonClient`). Sau `kill_agent`, agent về `closed` **[SRC]**; có mở lại được không thì **[CHƯA RÕ]** | Hai tầng qua MCP daemon, một tầng công khai | Đủ cho kiểm thử B13 |

Ghi chú G6:
- **Claude chết khi nào thì lộ ra** (`handleRuntimeExit`) **[SRC]**:
  - Thoát mã 0 lúc rảnh, không còn việc nền: im lặng. Lần ghi sau tự mở tiến trình mới.
  - Thoát bất thường lúc rảnh: phát `turn_failed` với lỗi `"Claude stopped unexpectedly (signal …/exit code …)"`. Status thành `error`, và `lastError` mang câu đó.
  - Chết giữa lượt: `turn_failed`.
- **Hiệu chi phí của Claude.** `claude/metrics.js` viết: "The SDK reports cost as a running total for the query, so a turn's cost is the change since the last result". Cũng file đó: "A new query() may start its running total from a saved one". **[SRC]**
  - Vậy mỗi lần query mới bắt đầu (reload, resume, tiến trình chết rồi mở lại, daemon khởi động lại), mốc có thể về 0 hoặc tiếp từ số đã lưu.
  - Quy tắc an toàn cho tropero: hiệu = tổng mới − tổng trước, nếu tổng mới ≥ tổng trước. Nếu tổng mới nhỏ hơn thì coi là mốc mới và ghi lượt đó là "không rõ chi phí" thay vì đoán. **[SUY LUẬN]**
- **Hiệu của Pi.** Hiệu giữa hai lần đọc `lastUsage` sau hai lượt liên tiếp. Khi tiến trình Pi mở lại, tổng của phiên có tiếp tục từ số cũ không thì chưa rõ. **[SUY LUẬN]**

---

## G7. Chế độ Lead và giao diện người dùng

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Đổi tool gốc giữa phiên | **Không**, với Claude khi query đã chạy, và với Pi **[SRC]** | Công khai: `agent.setOptions(patch)` (`client/index.d.ts` dòng ~373: "a provider that cannot apply a key live rejects it"). `applyOptions` của Claude (`claude/agent.js` dòng ~2558) chỉ cho đổi `fast_mode` và `ultracode` khi đã có query (`assertChangesAreLive`). Pi không có `applyOptions`, nên mọi khoá bị từ chối: `"cannot change on a running session; it applies when the agent is opened"` (`agent-manager.js` dòng ~1808) | Query của Claude mở lười: chỉ khởi động ở lượt đầu, ở `commands()`, `setMode` hoặc `setModel` (`ensureQuery`). Ngay sau `reload()` có thể chưa có query, và khi đó `setOptions({ allowedTools })` có thể được nhận **[SUY LUẬN, chưa chạy]** | Công khai (`setOptions`, `reload`) | Giữ hướng của ROADMAP: đổi chế độ Lead bằng phiên mới và một lần chuyển giao. Đường `reload()` rồi `setOptions` chỉ dùng nếu có kiểm thử chứng minh |
| Đổi model giữa phiên | Có, nhưng không qua SDK công khai **[SRC]** | MCP daemon: `update_agent { agentId, name?, labels?, settings: { modeId?, model?, thinkingOptionId?, features? } }` gọi `agentManager.setAgentModel` (`paseo-tools.js` dòng ~1739). Nội bộ: `DaemonClient.setAgentModel`. `paseo agent update` không có cờ model (chỉ có `--name`, `--thinking`, `--label`). Pi có `setModel` (`pi/agent.js` dòng ~1370) | Đổi model của Claude có thể khởi động lại query; mã có chú thích về "model/thinking/rewind-driven restart". Hệ quả: việc nền bị dừng, mốc chi phí bị đặt lại **[SUY LUẬN]** | MCP daemon (cùng `/mcp/agents` tropero đang dùng) | Ghi đè model theo lần giao nên đặt ngay lúc tạo (`config.provider = "claude/<model>"`). Khi buộc phải đổi giữa phiên thì đi qua `update_agent` |
| Đổi thinking giữa phiên | Có, ngoài SDK công khai **[SRC]** | `update_agent.settings.thinkingOptionId`; CLI `paseo agent update --thinking`; nội bộ `setAgentThinkingOption`. Claude đổi effort trực tiếp qua `query.applyFlagSettings({ effortLevel })` khi được (`claude/agent.js` dòng ~2540–2555); không được thì khởi động lại query. Pi có `setThinkingOption` (dòng ~1383) | Pi nhận giá trị sai thì lặng lẽ đặt thành `medium` **[SRC]** | MCP daemon / CLI | Đặt lúc tạo bằng `thinkingOptionId`, với giá trị lấy từ `listModels` |
| Đổi mode giữa phiên | Có, ngoài SDK công khai **[SRC]** | `update_agent.settings.modeId`, MCP `set_agent_mode`, CLI `paseo agent mode <id> [mode]`, nội bộ `setAgentMode`. Mode của Claude: `plan, default, acceptEdits, auto, bypassPermissions` (`DEFAULT_MODES`, `claude/agent.js` dòng ~200). Pi: `setMode` ném `"Pi does not expose selectable modes"` | Mode của Claude là mức hỏi quyền, không phải tập tool | MCP daemon / CLI | Chế độ `orchestrate` không làm bằng mode được |
| System prompt | Chỉ đặt lúc tạo **[SRC]** | `config.systemPrompt` trở thành `systemPrompt: { type: "preset", preset: "claude_code", append }` (`claude/agent.js` dòng ~3392): chỉ nối thêm, không thay được. Hook plugin `agent.open.before` có `appendSystemPrompt?: string[]` cho từng lần mở; giá trị này không được lưu (`plugin/server/lifecycle.d.ts` dòng 128) | Không đổi được giữa phiên. `reload()` chạy lại hook mở phiên | Lúc tạo: công khai. Theo lần mở: chỉ qua plugin | Đổi lời dặn của Lead giữa phiên chỉ có hai đường: plugin cộng `reload()`, hoặc phiên mới |
| Giá trị model và thinking hợp lệ | Có **[SRC]** | `providers.listModels(provider)` trả `AgentModelDefinition { id, aliases?, thinkingOptions?, defaultThinkingOptionId?, contextWindowMaxTokens?, isDefault?, legacy? }`. Ngoài ra có `providers.listModes(provider)` (`client/index.d.ts` dòng 447; `protocol/agent-types.d.ts` dòng 72) | Danh sách phụ thuộc bản Claude Code đã cài và từng model, nên phải hỏi lúc chạy. Bảng giá trị ở ghi chú dưới | Công khai | Kiểm `SessionSpec.thinking` bằng `listModels` trước khi tạo, và báo lỗi rõ |
| Skill trong config dir | Có, theo cơ chế của Claude Code **[SRC]** | `settingSources: ["user", "project", "local"]` (`claude/agent.js` dòng 56). `agent.commands()` liệt kê lệnh và skill đã nạp; `kind: "skill"` chỉ là đoán theo tên (`classifyClaudeSlashCommand`) | `commands()` gọi `ensureQuery()` (dòng 2808), tức khởi động tiến trình; từ đó không đổi tool được nữa. Skill điều phối của chính Paseo được cài vào HOME (`~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`, `~/.gemini/config/skills`; `server/orchestration-skills/internal/paths.js`), không theo `CLAUDE_CONFIG_DIR` | Công khai (`commands`) | Playbook của Lead đặt trong `skills/` của config dir room, hoặc trong `.claude/skills` của dự án. Tool `Skill` phải có trong danh sách `--tools` của tropero. Không gọi `commands()` trước khi đặt xong tool. Phiên trong room không thấy skill của Paseo **[SUY LUẬN]** |
| Plugin của Claude Code | Không truyền được qua Paseo **[SRC]** | `ClaudeProviderOptionsSchema` là `.strict()` và không có khoá `plugins` (`claude/options.js`) | Chỉ còn đường bật qua settings của config dir **[SUY LUẬN]** | — | Không dựa vào plugin Claude Code ở G7 |
| Sandbox qua cài đặt provider | Claude có, Pi không **[SRC]** | Các khoá `sandbox` và `settings` của Claude, xem ghi chú dưới. Chúng được trải thẳng vào Options của Claude Agent SDK (`...providerOptions`, `claude/agent.js` dòng ~3415) | Chỉ đặt lúc tạo, không đổi giữa phiên. `PiProviderOptionsSchema` chỉ có `sessionDir, rpcTimeoutMs, extensionTimeoutMs` | Công khai (`config.options` lúc tạo) | Thử nghiệm sandbox của G7 nên dùng khoá `sandbox` hoặc `settings` chính thức thay vì nhét vào `--settings`. Sandbox có chặn thật trên máy hay không thì chưa kiểm |
| Mở lại phiên với cấu hình hiện tại | Có **[SRC]** | `agent.reload()`: "Reopens the provider session with current configuration, rerunning session-open hooks. Interrupts a running turn" (`client/index.d.ts` dòng ~359) | Không đổi cấu hình | Công khai | Dùng khi Pi chết lúc rảnh, và để plugin gắn lại MCP hoặc lời dặn |

Ghi chú G7:
- **Giá trị thinking theo provider [SRC]:**
  - Claude (`claude/model-manifest.js`): effort là `low, medium, high, max`, hoặc thêm `xhigh` tuỳ model. `off` chỉ có với model hỗ trợ tắt suy luận. `ultracode` phụ thuộc bản Claude Code. Mặc định là `high`; `claude-opus-5-5` mặc định `medium`.
  - Pi: `off, minimal, low, medium, high, xhigh, max`.
- **Khoá `sandbox` và `settings` của Claude [SRC]** (`claude/options.js` dòng 30–90):
  - `sandbox { enabled, failIfUnavailable, autoAllowBashIfSandboxed, excludedCommands, allowUnsandboxedCommands, network { allowedDomains, deniedDomains, … }, filesystem { allowWrite, denyWrite, denyRead, allowRead, … }, … }`.
  - `settings { permissions { allow, ask, deny }, sandbox }`.
- **`--settings` của tropero vẫn còn tác dụng [SRC].** tropero đang đặt `extraArgs.settings`. Khi Paseo cần đặt cờ (fast mode, ultracode, hook nội bộ), nó gộp `extraArgs.settings` vào `Options.settings` (`buildSettingsOptions`, `claude/agent.js` dòng ~3452) thay vì đánh rơi.
- **Thống kê cho `tropero stats`:** dùng quy tắc hiệu ở G6.

---

## G9. Manager

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Tạo worktree thành workspace | Có **[SRC]** | `workspaces.create({ source: { kind: "worktree", cwd?, projectId?, action: "branch-off" hoặc "checkout", refName?, baseBranch?, branchName?, checkoutSource?, worktreeSlug? }, title?, metadata?, background?, idempotencyKey?, agent? })` (`WorkspaceCreateRequestSchema`, `protocol/messages.js` dòng ~2532; `PaseoWorkspaceCreateOptions`, `client/index.d.ts` dòng 92) | Thư mục nằm ở `$PASEO_HOME/worktrees/<projectHash>/<slug>` (`server-utils/worktree.js`). Với branch-off: tên nhánh là `branchName ?? worktreeSlug ?? "worktree"`; base là `refName`, không có thì lấy nhánh mặc định (`server/resolve-worktree-creation-intent.js`) | Công khai | `createWorktree` hiện tại đã đi đúng đường này |
| Tạo agent thẳng trong worktree | Có **[SRC]** | `agents.create({ worktree, autoArchive?, … })`. `worktree` là một trong ba dạng: `{ mode: "branch-off", newBranch, base? }`, `{ mode: "checkout-branch", branch }`, `{ mode: "checkout-pr", prNumber }` (`CreateAgentWorktreeTargetSchema`). Daemon tạo worktree rồi tạo agent trong đó (`server/session.js` dòng ~3693; `create-agent-lifecycle-dispatch.js`, `createWorktreeForRequest`: `worktreeSlug = newBranch`, `refName = base`). Tạo agent lỗi thì worktree được dọn | `workspaces.create({ agent })` không nhận `worktree` (bị `Omit`). Trường cũ `git` và `worktreeName` bị từ chối: "Legacy git/worktreeName agent placement was removed…" (`client/daemon-client-core.js` dòng ~2096) | Công khai | `isolation: "worktree"` làm được trong một lời gọi. Tách hai bước (workspace trước, agent sau) thì giữ được id workspace để kiểm và gỡ |
| Liệt kê worktree | Một phần **[SRC]** | Công khai: `workspaces.list()` trả descriptor với `workspaceKind` (một trong `directory, local_checkout, checkout, worktree`), `workspaceDirectory`, `worktreeSlug`, `gitRuntime { currentBranch, isPaseoOwnedWorktree, isDirty, aheadBehind, … }`, `diffStat`, `githubRuntime.pullRequest` (`protocol/messages.js` dòng ~3977). Nội bộ: `listCheckoutWorktrees` ("Every git worktree of the repository cwd is in, whoever created it") và `getPaseoWorktreeList` | Danh sách công khai chỉ có worktree đã thành workspace | Công khai một phần | Lease theo repo và đối soát worktree: tropero tự chạy `git worktree list` |
| Archive và thay đổi chưa commit | Có, **không có rào** **[SRC]** | `workspaces.archive(id)` hoặc `handle.archive()` trả `{ requestId, workspaceId, archivedAt, error }` (`client/index.d.ts` dòng 97). Phía daemon, `deletePaseoWorktree` chạy `git worktree remove <path> --force`, xoá thư mục (có thử lại), rồi `prune` (`server-utils/worktree.js` dòng ~1123). `server/workspace-archive-operations.js` và `workspace-archive-service.js` không kiểm dirty | Lời cảnh báo "unsaved files and unpushed commits" chỉ có trong app (changelog 0.16.0 **[DOC]**; chuỗi này nằm trong bundle web-ui **[SRC]**). Daemon chỉ xoá worktree do Paseo sở hữu ("Refusing to delete non-Paseo worktree"). Plugin worktree manager có thể nhận việc xoá | Công khai | `requireClean` của tropero là rào duy nhất. Kiểm ngay trước khi gọi, vì giữa lúc kiểm và lúc xoá không có khoá **[SUY LUẬN]**. Kết quả công khai không có `removedDirectory`: muốn chứng minh worktree đã gỡ thì tự kiểm thư mục và `git worktree list` |
| Số phận của branch | Giữ lại **[SRC]** | Đường archive không xoá nhánh (xem mục 0) | Commit trên nhánh còn. File chưa commit thì mất | — | Dọn nhánh là việc của tropero |
| Hoàn tác và khôi phục | Có, nhưng không cứu file **[SRC]**, **[DOC]** | Nội bộ: `undoWorkspaceArchive`, `restoreWorkspace`. `server/session/workspace-recovery/workspace-recovery-service.js` dựng lại worktree từ nhánh, từ commit, hoặc từ base với nhánh `restored/<id>`. Changelog 0.16.0: "Archive undo restores the workspace, not uncommitted files removed with its worktree" | — | Nội bộ | Không coi undo là lưới an toàn |
| `autoArchive` | Có, và nguy hiểm **[SRC]** | `agents.create({ autoArchive: true })`. `registerAgentAutoArchive` kích hoạt ở `turn_completed`, `turn_failed` hoặc `turn_canceled` **đầu tiên**, rồi chạy `archiveAutoCreatedWorktree` (`create-agent-lifecycle-dispatch.js`) | Archive cả worktree sau lượt đầu, kể cả khi lượt bị huỷ hay lỗi, và không kiểm dirty | Công khai | Không bao giờ bật cho agent của tropero |
| `autoArchiveAfterMerge` | Có, an toàn **[SRC]** | Cấu hình daemon `autoArchiveAfterMerge`, mặc định `false` (`protocol/messages.js` dòng 130). `server/auto-archive-on-merge/archive-if-safe.js` chỉ archive khi PR đã merge, head khớp, cây sạch, và nhánh đồng bộ với origin | Cài đặt chung cho cả daemon, không đặt theo workspace | Công khai (`config.patch`) | tropero không cần. Nếu người dùng bật, worktree có thể biến mất sau khi PR merge, nên đối soát phải chịu được việc đó |
| Merge và PR | Chỉ nội bộ **[SRC]** | `DaemonClient.checkoutMerge`, `checkoutMergeFromBase`, `checkoutPush`, `checkoutPrCreate`, `checkoutPrMerge`, `checkoutPrStatus` (`client/daemon-client-core.d.ts`) | Không có trong `PaseoApi`, không có tool MCP tương ứng (danh sách tool trong `paseo-tools.js`), không thấy trong `paseo --help` | Nội bộ | `integrate_branch` tự chạy `git merge-tree` và `git merge --ff-only`, đúng như ROADMAP đã định |
| Trạng thái git của worktree | Có, nhưng không chắc tức thời **[SRC]** | `gitRuntime.isDirty`, `aheadBehind`, `aheadOfOrigin`, `behindOfOrigin`, `diffStat` trong descriptor workspace | Do bộ quan sát git của daemon cập nhật, nên có trễ **[SUY LUẬN]** | Công khai | Chỉ dùng để hiển thị. Cổng quyết định thì chạy `git status --porcelain` thật |
| Đổi base branch | Có **[SRC]** | `handle.setBaseBranch({ baseRef })` (`client/index.d.ts` dòng 136) | Có lẽ chỉ đổi base dùng để so diff và PR **[SUY LUẬN]** | Công khai | Ghi base trong `ProjectAssignment` của tropero, không dựa vào Paseo |

---

## G10. Chief

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Liệt kê project | Có **[SRC]** | `projects.list()` trả `{ projects }`; mỗi phần tử có `projectId, projectKey, projectDisplayName, projectCustomName, projectRootPath, projectKind` (một trong `git, non_git, directory`). Ngoài ra có `projects.subscribe(handler)` (`protocol/messages.js` dòng ~4166 và ~4314; `client/index.d.ts` dòng 151) | — | Công khai | `list_environment` dựng được hoàn toàn bằng SDK |
| Liệt kê workspace | Có **[SRC]** | `workspaces.list({ filter?, page?, subscribe? })`; phản hồi có thêm `emptyProjects` | — | Công khai | Như trên |
| Mở workspace cho thư mục có sẵn | Có **[SRC]** | `workspaces.open(cwd)` gọi `openProject`, rồi `findOrCreateWorkspaceForDirectory`. Project được tự đăng ký nếu chưa có (`server/session.js`, `handleOpenProjectRequest`, dòng ~5998) | Thư mục phải tồn tại, không thì lỗi `directory_not_found` | Công khai | `open_workspace` và việc "thêm một project có sẵn" là cùng một lời gọi |
| Đổi tên workspace | Có **[SRC]** | `handle.setTitle(title)` (`client/index.d.ts` dòng 123); MCP `rename_workspace`; CLI `paseo workspace rename` | — | Công khai | `rename_workspace` dùng SDK |
| Đổi tên project | Không có trong SDK công khai **[SRC]** | Nội bộ: `renameProject` (`ProjectRenameRequest`). CLI: `paseo project rename` | — | Nội bộ / CLI | Không cần cho G10. Nếu cần thì gọi CLI |
| Clone | Không có trong SDK công khai **[SRC]** | Nội bộ: `cloneGithubProject` (`ProjectGithubCloneRequest { repo, cloneProtocol, targetDirectory }`). Daemon chạy `git clone` vào thư mục tạm, đổi tên, đăng ký project, với hạn 5 phút (`server/session.js`, `handleProjectGithubCloneRequest`). CLI: `paseo clone <repo>` nhận `owner/repo` hoặc URL, có `--dir` và `--protocol` | Tên hàm và tên schema đều mang chữ GitHub | Nội bộ / CLI | `prepare_repository` tự chạy `git clone`, rồi gọi `workspaces.open(path)`. Không cần đường nội bộ |
| Init repo mới | **Không có `git init`** **[SRC]** | Nội bộ: `createProjectDirectory({ parentPath, name })` chỉ tạo thư mục rồi đăng ký (`server/project-directory-service.js`). CLI: `paseo project create [path]` | — | Nội bộ / CLI | tropero tự `mkdir` và `git init`, rồi gọi `workspaces.open` |
| Xoá project | Không có trong SDK công khai **[SRC]** | Nội bộ `removeProject`; CLI `paseo project delete` | — | Nội bộ / CLI | Không cần cho G10 |

---

## G11. Liên máy và trigger từ ngoài

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Gọi daemon ở máy khác | Có **[SRC]** | `hosts.client(serverId): Promise<PaseoApi>` (`client/hosts/index.d.ts`). `hosts.list()` trả `HostDirectory { self { serverId, label }, hosts }`. Mỗi `HostSummary` có `registrationId, serverId, label, source, metadata, enabled, status, targetDescription, lastOnlineAt, nextRetryAt, error`; `status` là một trong `connecting, online, offline, error, disabled` (`protocol/hosts.js`) | Chỉ một chặng: "Connected hosts support one hop" (`server/connected-hosts/session.js`). Tối đa 128 kênh mỗi liên kết, 256 MiB đầu ra đang chờ, khung tối đa 100 MiB. Cả hai daemon cần `features.connectedHosts` | Công khai | Lead ở máy A điều khiển được agent ở máy B bằng `PaseoApi` của B |
| Thêm host, sửa host, xác thực | Có **[SRC]** | `hosts.add({ connection (tối đa 16384 ký tự), label?, metadata?, sourceKey? })`, `hosts.update(registrationId, { label, metadata, enabled, connection, replaceIdentity })`, `hosts.remove(registrationId)`. Chuỗi kết nối có thể là ssh, socket (`ws://`, `wss://`, `host:port`) hoặc ghép cặp qua relay; mật khẩu đi trong tham số `?password=` (`protocol/host-target.js`). Daemon lưu vào `hosts.json` với quyền `0600` | Mật khẩu nằm trong chuỗi kết nối lưu trên đĩa | Công khai | tropero không phải giữ bí mật của host. Nên dùng host người dùng đã thêm, không tự thêm |
| Chở tin giữa hai tropero | **Không** **[SRC]** | Kênh chỉ chở API của Paseo (agents, workspaces, …). `PaseoApi` không có mục plugin, cũng không có kênh tuỳ ý | — | — | Tin liên máy phải đi vào agent ở máy kia: `hosts.client(B).agents.ref(id).send(...)`. Biên nhận, id và thế hệ phải dựng trên timeline của agent nhận. tropero ở máy B không nhận được gì qua kênh này |
| Webhook của Hub: ai giữ gì | Có theo docs; không có dấu vết trong gói đã cài **[DOC]**, **[SRC]** | Trigger `on: { webhook.received: {} }`. Hub cấp endpoint `/webhooks/wh_<32 ký tự>`. Secret là Bearer `whsec_…`, tạo hoặc xoay ở dashboard hay qua `POST /api/v1/triggers/webhook-secret`, chỉ hiện một lần; bên gửi giữ secret (`https://paseo.sh/docs/hub/triggers/webhooks.md`). Chuỗi "webhook" không xuất hiện trong các gói 0.18.2 **[SRC]** | Hub là dịch vụ đứng ngoài daemon, có bản hosted và bản tự host. Daemon chỉ nhận ý định khởi chạy qua RPC (`hub/concepts.md`) | — | Giả định "bí mật của webhook chỉ nằm ở daemon tropero" không khớp: Hub giữ endpoint và kiểm secret, bên gửi giữ secret, tropero không thấy secret nào |
| Payload của webhook | Có **[DOC]** | Body UTF-8, tối đa 32 KiB, được kiểm là JSON. `Idempotency-Key` tuỳ chọn. Tối đa 60 lần mỗi phút. Thành công trả `202 { status, runId }`; lỗi là 400, 401, 403, 409, 413 hoặc 429. Nội dung được đóng khung là dữ liệu không tin cậy, chèn vào prompt qua `${{ paseo.prompt }}` và `${{ paseo.context }}` (`hub/triggers/webhooks.md`) | — | — | Hub đã làm một phần việc "nội dung ngoài là dữ liệu". tropero vẫn phải bọc lại khi chuyển tiếp |
| Hub làm gì khi trigger kích hoạt | Khởi động một **agent**, không gọi ra ngoài **[DOC]**, **[SRC]** | Hub khớp trigger và gửi ý định chạy tới daemon. Daemon tạo agent với `prompt, cwd, provider/model, mode, thinking, env, mcpServers, providerOptions, toolPolicy, worktree` (`server/hub/daemon-executions.js`); tên MCP `paseo` được giữ chỗ. Agent nhận MCP của Hub (`reply`, `finish_execution`). Cấu hình là `run { target { daemon, cwd, worktree }, agent, continuation, prompt, max_runtime (tối đa 24h), idle_timeout, auto_archive, tools, env, outputs }` (`hub/configuration/reference.md`) | Không có callback tới URL tuỳ ý. API không có endpoint liệt kê run (`hub/api.md`). `owner { daemonId, executionId }` lưu trong bản ghi nhưng không lên dây. Docs không nói tới MCP tuỳ chỉnh trong cấu hình trigger | — | "Issue mới thì khởi động một Manager" không làm thẳng được: Hub chỉ khởi động một agent Paseo thường. Xem ghi chú dưới |
| Lịch (schedule) | Có, nhưng không qua SDK công khai **[SRC]** | `cadence` là `every { everyMs }` hoặc `cron { expression, timezone? }`. `target` là `agent { agentId }` hoặc `new-agent { config { provider, cwd, modeId, model, thinkingOptionId, archiveOnFinish, isolation (local hoặc worktree), title, providerOptions, systemPrompt, mcpServers } }`. Có `maxRuns` và `expiresAt` (`protocol/schedule/types.js`). Đường gọi: MCP `create_schedule`…, CLI `paseo schedule …`, nội bộ `schedule*`. Hub có thêm `schedule.tick` **[DOC]** | — | MCP daemon / CLI / Nội bộ | Lịch của tropero tự làm trong daemon của mình là đơn giản hơn |
| Quyền | Có **[SRC]**, **[DOC]** | `DAEMON_PERMISSIONS`: `daemon.read, daemon.manage, tunnel.manage, access.manage, workspace.read, workspace.write, workspace.manage, automation.manage, hub.execute` (`protocol/messages.js`). Ghi danh daemon bằng `paseo hub connect`; cấp quyền bằng `paseo hub permissions grant hub.execute`. Với `hub.execute`, Hub được tạo và tiếp tục agent, xem timeline, đặt model, thinking và mode, archive hay khôi phục workspace (`hub/security.md`). Mỗi tổ chức Hub chỉ có một daemon (`hub/daemons.md`) | — | CLI | Bật Hub là trao cho một dịch vụ ngoài quyền tạo agent trên máy. Tài liệu G11 phải ghi rõ |
| Lời hỏi quyền trong run không người | Có **[DOC]** | Changelog 0.18.2: run Hub không người tự từ chối lời hỏi quyền bất ngờ | — | — | Agent do Hub khởi động không treo vì hỏi quyền |

Ghi chú G11, về cách đưa trigger của Hub vào tropero **[SUY LUẬN]**:
- Agent do Hub khởi động là agent Paseo thường. tropero chỉ biết tới nó theo hai cách:
  - (a) Agent có MCP của tropero, gắn qua hook `agent.open.before` của plugin G12. Hook này chạy cho mọi lần mở, nên có lẽ chạy cả cho agent Hub tạo.
  - (b) Đối soát thấy một agent lạ.
- Cổng "nguồn chưa duyệt thì vào hàng chờ người" không chặn được trước khi agent chạy. Nó chỉ đặt được ở chỗ agent Hub gọi vào tropero, ví dụ: tool tropero từ chối khởi động Manager và tạo mục chờ duyệt.
- Nếu muốn đúng nghĩa "webhook vào tropero, bí mật ở daemon tropero" thì tropero phải tự dựng endpoint. Khi đó Hub không còn là một phần của đường đi.

---

## G12. Plugin mỏng và phát hành 1.0

| Nhu cầu | Có ở 0.18.2 không | API chính xác (đường dẫn file trong node_modules hoặc URL tài liệu) | Giới hạn | Qua SDK công khai hay không | Hệ quả cho tropero |
| --- | --- | --- | --- | --- | --- |
| Manifest | Có **[SRC]** | `paseo-plugin.json`: `{ id, name?, description?, icon? (png), media?, requirements? (strict), build? }` (`server/plugins/manifest.js`). `requirements.paseo` là semver; thiếu thì bị coi là "<0.8.0" và bị từ chối (`protocol/plugin-requirements.js`). Entry là `index.client.ts(x)` và `index.server.ts(x)` (`server/plugins/compiler-build.js`) | — | Gói `@getpaseo/plugin` | Đặt `requirements.paseo` là `">=0.18.2"` |
| Nơi cài | Có **[SRC]** | Cài từ git hoặc npm thì vào `$PASEO_HOME/plugins/<id>/<uuid>` (thêm `/checkout` với git), có ghi `sources.json`. Thư mục cục bộ được dùng tại chỗ (`server/plugins/managed-source.js`) | — | — | Bản phát triển trỏ thẳng vào thư mục trong repo tropero |
| Giao diện trên desktop và mobile | Có **[SRC]**, **[DOC]** | `PluginClientContext` (`plugin/client/contracts.d.ts`) có: `addScreen, addSidebarView, addSidebarHeaderItem, addSidebarFooterItem, addAgentPanel, addWorkspacePanel, addWorkspaceRowBadgeItem, addCommandCenterItem, addSlashCommand, addHeaderButton, addComposerPill, addComposerItem, addAttachmentSource, addNewWorkspaceItem, addSettingsScreen, addTheme, addFilePanel, onNotificationOpen, openPanel`. Client viết bằng React Native, chạy trên iOS, Android và web qua React Native Web (`https://paseo.sh/docs/plugins/reference.md`) | `workspaceLayout` và `tab.id` cần 0.18.3 (đã ghi ở file trước) | — | Panel cây điều phối: `addSidebarView` hoặc `addScreen`. Trang duyệt: `addScreen` cộng `onNotificationOpen` |
| Nói chuyện với tiến trình tropero cục bộ | Có **[SRC]**, **[DOC]** | Server của plugin chạy trong tiến trình con `fork()` của daemon, là Node đầy đủ và toàn quyền trên máy (docs: trusted, không sandbox). Client gọi server qua RPC: `PluginServerContext.handle(contract, handler)` cho request và subscription (`plugin/server/contracts.d.ts`). Hạn chờ: request 30 giây, gọi tool 10 phút (`server/plugins/runtime.js`) | Client trên điện thoại không nói thẳng với tropero; mọi thứ đi qua server plugin trên máy chạy daemon | — | Server plugin làm cầu: nối tới socket hoặc HTTP cục bộ của tropero, phơi một subscription cho panel. Khớp với ranh giới "mỏng" |
| Gắn MCP cho phiên mở tay | Có từ 0.14 **[SRC]**, **[DOC]** | Hook `agent.open.before` nhận `PluginSessionOpenRequest { agentId, workspaceId, provider, cwd, reason, purpose, title, background, labels, metadata, appendSystemPrompt?, tools, env, mcpServers, wrap? }` và trả về cùng dạng (`plugin/server/lifecycle.d.ts` dòng 116–139 và 211). `reason` là một trong `create, resume, refresh, import`; `purpose` là `interactive` hoặc `history` | Hook chạy cho **mọi** lần mở: agent do tropero tạo, do Hub hay lịch tạo, lúc resume, refresh, import, và cả lần mở chỉ để đọc lịch sử (`purpose: "history"`). Không có trường nào nói "mở tay". Agent trợ giúp tạm thời thì bị bỏ qua (chú thích ở `protocol/messages.js` dòng ~1599) | — | Phải lọc: bỏ `purpose: "history"`, bỏ agent mang label của tropero, và chỉ gắn cho provider nhận MCP. Với Pi, việc nhận MCP còn tuỳ bản Pi **[SUY LUẬN]** |
| Vòng đời | Có **[SRC]** | Khi tiến trình con thoát, `handleChildClose` (`server/plugins/runtime.js` dòng ~1333) gỡ plugin, từ chối mọi request đang chờ và gửi thông báo "Plugin process exited". Trong hàm này không có bước tự chạy lại. CLI có `paseo plugin reload/enable/disable/logs` | Plugin chết thì nằm đó tới khi có người tải lại **[SUY LUẬN]** | — | Panel phải chịu được server plugin chết. tropero không được phụ thuộc vào plugin (điều kiện "gỡ plugin ra vẫn chạy") |
| Quyền | Không có quyền chi tiết **[SRC]**, **[SUY LUẬN]** | Phiên của chủ nhận `OWNER_PERMISSIONS` (`server/authorization/index.js`). Phiên plugin cũng nhận quyền này **[SUY LUẬN]** | Không có hộp cát | — | Ghi rõ trong tài liệu cài đặt rằng plugin chạy với toàn quyền |
| Phân phối | Có **[DOC]**, **[SRC]** | Registry `github.com/getpaseo/plugins`, npm, git, hoặc thư mục cục bộ. Lệnh: `paseo plugin install` (hoặc `add`), `update`, `remove` | — | CLI | Phát hành qua npm, cài bằng một lệnh |

Ghi chú G12:
- Cả hai việc ROADMAP giao cho plugin (panel cây điều phối kể cả trên mobile, và tự gắn MCP cho phiên mở tay) đều làm được ở 0.18.2. **[SRC]**, **[DOC]**
- Có ba chỗ khác với mô tả, cần biết trước khi thiết kế. **[SRC]**, **[SUY LUẬN]**
  - (a) Hook gắn MCP không phân biệt được "mở tay" với "Hub/lịch tạo". Chỉ lọc được bằng label và `purpose`.
  - (b) App trên điện thoại không chạm trực tiếp tới tropero; nó đi qua server plugin trên máy daemon (và qua relay nếu ở xa).
  - (c) Server plugin chết thì không tự sống lại.

---

## Giả định trong ROADMAP không khớp với 0.18.2

1. **G6, ngân sách và "cộng dồn usage từng lượt".** Không cộng thẳng được.
   - Với Claude, `totalCostUsd` là tổng chạy của query.
   - Với Pi, mọi số đều là tổng phiên, `turn_completed` không có usage, và usage tới sau khi lượt xong.
   - Không có tổng nào được daemon lưu bền. **[SRC]**
2. **G6, "giết tiến trình của một Agent thì chủ nhận `lost`".** Với Pi đang rảnh, daemon không phát gì và status vẫn là `idle`. Chỉ khi gửi tin mới lộ ra. **[SRC]**
3. **G6, nghỉ hưu context.** Paseo không có fork phiên công khai. Bàn giao phải tự dựng từ timeline. `/clear` không dùng được làm cơ chế. **[SRC]**
4. **G7, đổi tool và sandbox giữa phiên.** Không làm được (đúng như ROADMAP giả định).
   - Model, thinking và mode đổi được giữa phiên, nhưng chỉ qua MCP daemon `update_agent`, CLI, hoặc `DaemonClient` nội bộ, không qua SDK công khai. **[SRC]**
   - Sandbox gốc của Claude có khoá riêng trong Paseo (`sandbox`, `settings`), không cần đi qua `--settings`. **[SRC]**
5. **G9, archive.** Daemon không có rào dirty. Undo không trả lại file. Kết quả archive công khai không xác nhận thư mục đã bị xoá. Merge và PR chỉ có trong `DaemonClient`. **[SRC]**
6. **G10, `prepare_repository`.** Clone, init và đổi tên project không có trong SDK công khai. Daemon cũng không có `git init`. **[SRC]**
7. **G11, peer liên máy.** Connected hosts chỉ chở API Paseo, không chở tin tropero↔tropero. **[SRC]**
8. **G11, webhook.** Giả định "bí mật webhook chỉ nằm ở daemon tropero" sai với Hub: Hub giữ endpoint, bên gửi giữ secret. Hub khởi động một agent Paseo chứ không khởi động "Manager", và không gọi ngược về tropero. **[DOC]**
9. **G12.** Plugin API khớp mô tả. Hook gắn MCP áp cho mọi lần mở, không riêng phiên mở tay. **[SRC]**

---

## Điều không có và phải tự làm

1. **Sổ usage.**
   - Logic hiệu theo provider. Claude: token cộng thẳng, chi phí lấy hiệu. Pi: lấy hiệu của tổng phiên, đọc từ `lastUsage` sau lượt.
   - Lưu bền trong sổ cái, cộng theo agent, cây, phân công và môi trường.
2. **Phát hiện chết.**
   - Pi chết lúc rảnh: bắt lỗi `"Pi process exited…"` khi giao, rồi `reload()` hoặc gắn `lost`.
   - Claude: dựa vào `turn_failed` và `status: "error"`.
   - Không coi `closed` là chết.
3. **Bàn giao context:** đọc timeline, dựng bản bàn giao, tạo agent mới với `attachments`.
4. **Đổi chế độ Lead:** tạo phiên mới. Nếu cần đổi model hay thinking giữa phiên, gọi `update_agent` qua `/mcp/agents`.
5. **Kiểm giá trị `thinking`** bằng `providers.listModels` trước khi tạo.
6. **Worktree.**
   - Rào `git status` sạch trước archive.
   - Tự xác minh thư mục worktree đã gỡ và `git worktree list` đã sạch.
   - Tự dọn nhánh.
   - Không bao giờ dùng `autoArchive`.
7. **Tích hợp:** `git merge-tree`, fast-forward, hàng đợi merge, chạy cổng chất lượng. Paseo không giúp được gì ở đây qua đường công khai.
8. **Chuẩn bị repo:** tự `git clone` hoặc `mkdir` cộng `git init`, rồi `workspaces.open(path)`.
9. **Kênh tropero↔tropero liên máy:** nếu cần thì tự dựng. Còn tin tới agent ở máy kia thì đi qua `hosts.client`.
10. **Webhook có bí mật nằm ở tropero:** nếu giữ yêu cầu này thì tropero tự dựng endpoint. Nếu dùng Hub, cổng duyệt đặt ở tool tropero mà agent Hub gọi.
11. **Lịch:** tự làm trong daemon tropero, hoặc gọi MCP `create_schedule` (không qua SDK công khai).
12. **Plugin:** lọc lần mở trong `agent.open.before`, nối cầu tới tropero, panel chịu được việc server plugin chết.

---

## Điều chưa xác minh được

1. Sau `reload()` mà chưa có lượt mới, `setOptions({ allowedTools, disallowedTools, sandbox })` có được Claude nhận và áp ở query kế tiếp không. Mã gợi ý là có, nhưng chưa chạy.
2. `/clear` gửi qua Claude Agent SDK có thật sự xoá ngữ cảnh không, và timeline hay usage phản ánh nó ra sao.
3. Gửi tin vào agent `closed` (sau khi bị dọn rảnh, sau `kill_agent`, sau khi daemon khởi động lại) có tự mở lại phiên không.
4. Mốc `totalCostUsd` của Claude sau resume: về 0 hay tiếp từ số đã lưu. Mã chỉ nói "may start its running total from a saved one".
5. Với Pi, sau khi tiến trình mở lại, `get_session_stats` có tiếp tổng cũ không.
6. Sandbox của Claude chạy qua Paseo có thật sự chặn ghi ngoài `filesystem.allowWrite` trên macOS không.
7. Hub:
   - Webhook có từ bản nào. Changelog chỉ cho thấy Hub CLI xuất hiện từ 0.17.5.
   - Agent do Hub tạo có mang label hay metadata nào để nhận diện không.
   - Cấu hình trigger có cho thêm MCP tuỳ chỉnh không.
   - Hub làm gì khi daemon đang offline.
8. RPC của plugin có đi xuyên connected host được không (`invokePluginRpc` chỉ có trong `DaemonClient`).
9. Hook `agent.open.before` có chạy cho agent do Hub và do lịch tạo không. Suy ra là có, vì hook áp cho mọi lần mở trừ agent trợ giúp tạm thời.
10. Pi bản đang dùng có nhận `mcpServers` do plugin gắn vào không.
11. `gitRuntime.isDirty` trong descriptor workspace trễ bao lâu so với đĩa.
12. Archive một workspace nằm trên worktree không do Paseo tạo: có phải chỉ gỡ bản ghi và để nguyên thư mục không.
13. Đổi model của Claude giữa phiên có khởi động lại query, và do đó dừng việc nền, không.
