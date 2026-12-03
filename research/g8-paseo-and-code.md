# G8: Paseo 0.18.2 và mã tropero hiện tại

Tài liệu nghiên cứu cho G8 (sổ đăng ký, giám sát, peer cục bộ). Nó chỉ gom dữ kiện và không chọn thiết kế nào. Ngày lập: 2026-12-03.

Mọi khẳng định về Paseo đều đọc từ gói đang cài (`node_modules/@getpaseo/*`, bản 0.18.2), không lấy từ trí nhớ. Khi viết tài liệu này không chạy test, không chạy daemon và không mở sổ cái.

**Quy ước đường dẫn.** Mọi đường dẫn tính từ gốc repo. Ba tiền tố viết tắt:

| Viết tắt | Đường dẫn thật |
| --- | --- |
| `PC/` | `node_modules/@getpaseo/client/dist/` |
| `PP/` | `node_modules/@getpaseo/protocol/dist/` |
| `PS/` | `node_modules/@getpaseo/server/dist/server/server/` |

**Nhãn độ tin.**

| Nhãn | Nghĩa |
| --- | --- |
| (không nhãn) | Đã đọc thấy trong mã |
| [SUY LUẬN] | Rút ra từ mã nhưng chưa chạy để kiểm |
| [CHƯA RÕ] | Không kiểm được |
| [ĐÃ ĐO] | Số đo đã ghi sẵn trong ROADMAP |

---

## 0. Những chỗ kế hoạch giả định khác với thực tế

| # | Kế hoạch giả định | Thực tế |
| --- | --- | --- |
| 1 | Giám sát là chỉ đọc (ROADMAP.md:551). | Đọc timeline buộc Paseo nạp agent lên. Agent chưa archive mà chưa nạp sẽ được **resume ở chế độ interactive** (A3). |
| 2 | `message_staff` và `message_peer` chỉ gửi tin. | Gửi tin, kể cả qua hàng đợi, sẽ **tự unarchive** agent đã archive rồi nạp lại nó (A4). |
| 3 | Sổ đăng ký có thể ghi vai và thế hệ lên host. | SDK công khai không đổi được labels sau khi tạo. Chỉ metadata đổi được, và metadata đi kèm mọi snapshot (A2). |
| 4 | "Mỗi lượt chỉ lộ đúng một tool hướng lên" (ROADMAP.md:544). | Cổng MCP của tropero không giữ trạng thái và không báo `list_changed`. Client có tải lại danh sách tool giữa các lượt hay không thì [CHƯA RÕ] (B1). |
| 5 | Thế hệ của người giữ vai chặn lời gọi muộn (ROADMAP.md:549). | Lời gọi tool hiện không xét `generation`. Thứ chặn là việc **thu hồi token**. Riêng `reopenSession` lại cho token cũ hiệu lực trở lại (B1). |
| 6 | Hộp thư theo vai dùng lại hộp thư đi (ROADMAP.md:550). | `outbox.recipient_id` là FK tới `sessions(id)`, nên địa chỉ phải là một dòng phiên. Cột `state` có CHECK cố định 4 giá trị. Không có trần gửi lại. Chỗ nghẽn thật nằm ở `dispatch` (B2). |
| 7 | "Hai Lead ở hai dự án" (ROADMAP.md:560). | Mỗi sổ cái chỉ có một daemon tropero. Hai dự án ở đây phải là hai Lead trên cùng daemon tropero. `projectKey` của Paseo gộp mọi bản clone cùng remote (A1, A7). |
| 8 | Có cấp trên giám sát. | Thang leo câu hỏi đi theo **quan hệ sở hữu** (`ownerOf`). Người giám sát mà không sở hữu thì không nằm trên thang (B3). |

---

## Phần A. Paseo 0.18.2 cho gì và không cho gì

### A1. Liệt kê agent ở mọi workspace và mọi dự án

**Lời gọi.**
- SDK công khai có `agents.list` và `agents.subscribe` (`PC/index.d.ts:394–409`). Dưới chúng là `fetch_agents_request` (`PP/messages.js:1146–1171`).
- Tham số gồm: `scope: "active"`, `includeBackground`, `filter`, `sort`, `page` (`limit` tối đa 200, kèm `cursor`), `subscribe` và `sync`.
- Không có tham số workspace bắt buộc. Một lời gọi thấy agent của **mọi workspace và mọi dự án** trên daemon đó.

**Bộ lọc.** `AgentDirectoryFilterSchema` (`PP/messages.js:821–831`) có các trường:
- `labels`, `projectKeys`, `statuses`
- `includeArchived`, `requiresAttention`, `thinkingOptionId`
- `includeInternal`, `includeBackground`

Không có bộ lọc theo `workspaceId`, `cwd` hay metadata.

**Kết quả trả về.**
- Mỗi mục là `{ agent, project }`, kèm `pageInfo { nextCursor, prevCursor, hasMore }` và `sync` (`PP/messages.js:4112–4137`).
- `project` là `ProjectPlacement` (`PP/messages.js:3882–3887`), gồm:
  - `projectKey`, `projectName`, `workspaceName`
  - `checkout`, với các trường `cwd`, `isGit`, `currentBranch`, `remoteUrl`, `worktreeRoot`, `isPaseoOwnedWorktree`, `mainRepoRoot`.

**Snapshot của agent** (`AgentSnapshotPayloadSchema`, `PP/messages.js:730–773`) có các trường:
- Định danh và chỗ chạy: `id`, `provider`, `cwd`, `workspaceId?`, `model`, `title`.
- Thời điểm: `createdAt`, `updatedAt`, `lastUserMessageAt`.
- Trạng thái: `status`, `activeTurn{turnId, startedAt}`, `backgroundWork`.
- Thông tin chạy: `capabilities`, `currentModeId`, `persistence`, `runtimeInfo`, `lastUsage`, `sessionMetrics`, `lastError`.
- Nhãn: `labels` (mặc định `{}`) và `metadata`.
- Cần người: `requiresAttention`, `attentionReason` (finished, error hoặc permission), `attentionTimestamp`.
- Vòng đời và loại: `archivedAt`, `providerUnavailable`, `internal`, `background`.

Snapshot **không có trường cha riêng**. Cha nằm trong label `paseo.parent-agent-id`, kèm `paseo.parent-server-id` (`PP/agent-labels.js:1–37`).

**Agent không hiện ra.** Agent `internal` không bao giờ được liệt kê. Agent của provider không khả dụng bị loại khỏi danh sách (research/paseo-g6-g12.md:56).

**`projectKey`** (`PS/project-key.js:5–25`):
- Repo có remote: key là `remote:<host>/<path>`, thêm `#subdir:` nếu cwd là thư mục con. Với GitHub, path được hạ chữ thường.
- Repo không có remote: key là đường dẫn cục bộ đã chuẩn hoá. Worktree được quy về `mainRepoRoot`.
- Khi có `serverId`, key có thêm tiền tố `host:<serverId>:`.
- Hệ quả [SUY LUẬN]: hai bản clone của cùng một remote có cùng `projectKey`. G9 định khoá lease theo "thư mục Git chung" (ROADMAP.md:566), tức là một khoá khác với `projectKey`.

**tropero đang dùng gì.**
- `listSessions` lấy mọi agent chưa archive, với `includeBackground: true`, trang 200 mục, tối đa 50 trang (`packages/host-paseo/src/paseo-host.ts:375–392`).
- `toSession` lấy `parentId` từ label (`paseo-host.ts:146–165`).
- `HostSession` chỉ có `id, provider, cwd, status, parentId, workspaceId, title, labels, archived, lastError, usage` (`packages/host/src/adapter.ts:5–23`). Nó **không mang** `projectKey`, `metadata`, `createdAt`, `updatedAt`, `activeTurn`, `lastUserMessageAt` hay `background`.

### A2. Labels và metadata: đặt, sửa, giới hạn

**Lúc tạo.**
- `PaseoAgentCreateOptions` có `labels`, `metadata`, `parent` và `background` (`PC/index.d.ts:192–219`).
- `parent` được đổi thành label cha cộng `callerAgentId` (`PC/index.js:33–59`, `PC/index.js:546–554`).
- tropero gắn label `tropero.op` (`packages/runtime/src/sessions.ts:6`, `sessions.ts:53–120`).

**Sau khi tạo, SDK công khai.** `PaseoAgentHandle` (`PC/index.d.ts:326–393`) có:
- `setMetadata(patch)` (dòng 374–375)
- `setOptions(patch)`, `reload()`, `send()`, `archive()`
- `detach()` (dòng 391)

Handle **không có `setLabels` hay `update`**, và cũng không có thuộc tính `labels`. Chỉ có `metadata`. ROADMAP D54 đã ghi: "Paseo 0.18.2 không có lời gọi công khai nào để gắn lại label" (ROADMAP.md:77).

**Ba đường đổi labels nằm ngoài SDK công khai.**
1. `DaemonClient.updateAgent` gửi `update_agent_request { name?, labels? }` (`PC/daemon-client-core.js:2242–2254`, `PP/messages.js:848–854`). Lớp nội bộ này nhập qua `@getpaseo/client/internal/*`, và tài liệu ghi là không hỗ trợ (research/paseo-g6-g12.md:27).
2. Tool MCP `update_agent` ở cổng `/mcp/agents` của daemon, nhận `labels: record<string,string>` (`PS/agent/tools/paseo-tools.js:1739–1764`). tropero đã dùng cổng này cho `cancel_agent` (research/paseo-g6-g12.md:28).
3. App web của Paseo dùng `updateAgent` để đặt `paseo.open-agent-tab.<clientId>` (xem A6).

**Cách ghi.**
- Labels và metadata được vá bằng `applyRecordPatch`; giá trị `null` nghĩa là xoá (`PS/agent/agent-manager.js:1936–1964`).
- `setMetadata` chạy trong `runLifecycleMutation`: ghi bền xong mới phát sự kiện (`agent-manager.js:1921–1935`).
- `setLabels` ở `agent-manager.js:1914–1919`.

**Metadata.**
- Kiểu là `EntityMetadataSchema = record<string, JsonWireValue>` (`PP/messages.js:178`).
- Cần cờ tính năng `entityMetadata` (`PC/daemon-client-core.js:2070–2074`, `PP/messages.js:3680`). Daemon 0.18.2 có bật cờ này (`PS/websocket-server.js:1501`).
- Metadata nằm trong snapshot, nên đi kèm mọi upsert của directory subscription. research/paseo-capabilities.md:242 ghi "nên giữ nhỏ".

**Giới hạn.**
- Không tìm thấy giới hạn số lượng hay kích thước cho labels và metadata trong protocol.
- Title tối đa 200 ký tự (`MAX_EXPLICIT_AGENT_TITLE_CHARS`, `PP/agent-title-limits.js`).
- Giới hạn ở tầng lưu trữ thì [CHƯA RÕ].

**Lọc.** `agents.list` lọc được theo labels nhưng không lọc được theo metadata (xem A1).

### A3. Đọc transcript của agent khác

**Lời gọi.** `FetchAgentTimelineRequest` (`PP/messages.js:1749–1767`) có:
- cursor `{ epoch, seq }`
- `direction`: tail, before hoặc after
- `limit` (0 nghĩa là mọi dòng), `wholeTurns`, `projection`, `mergeWindow`

**Kết quả** (`PP/messages.js:4571–4597`) có:
- `epoch`, `reset`, `staleCursor`, `gap`
- `window { minSeq, maxSeq, nextSeq }`
- `startCursor`, `endCursor`, `hasOlder`, `hasNewer`
- các mục mang `turnId`, `seqStart`, `seqEnd`, `turnMetrics`

Mặc định đọc 200 dòng (`PS/agent/agent-timeline-store.js:4`).

**Cắt nội dung.** Lời gọi tool bị cắt ở 64 KiB, mỗi mục ở 256 KiB, dữ liệu plugin ở 64 KiB. Chỗ bị cắt có dấu `…[truncated …]` (`PS/agent/agent-timeline-content.js`). Lỗi "Logical message too large" được ném lên người gọi (`PS/session.js:6800–6890`).

**Đọc phải nạp agent trước.**
- Handler gọi `ensureAgentLoaded(purpose: "history")` (`PS/session.js:6800–6890`, `PS/agent/agent-loading.js:24–64`).
- `getTimelineRows` cũng đòi agent đã được nạp (`requireAgent`, `PS/agent/agent-manager.js:873–882`).
- Mục đích nạp được quyết ở `resolveResumePurpose` (`agent-manager.js:89–105`):

  | Tình trạng agent | Mục đích nạp |
  | --- | --- |
  | Đã archive | history |
  | Người gọi yêu cầu khác "history" | interactive |
  | Yêu cầu "history", cwd còn tồn tại | **interactive** |
  | Yêu cầu "history", cwd đã mất | history |

- Phiên history bỏ qua tools, mcpServers và instructions (research/paseo-capabilities.md:400–401; resume ở `agent-manager.js:1081, 1103–1104`).
- Phiên history bị nâng lên interactive trước khi áp bất kỳ thao tác nào lên nó (`ensureInteractiveSession`, `agent-manager.js:2419–2440`).

**Hệ quả [SUY LUẬN].**
- Đọc timeline của một agent "closed" nhưng chưa archive sẽ mở lại phiên provider ở chế độ interactive, với đủ mcpServers.
  - Ví dụ: một Lead sau khi daemon Paseo khởi động lại.
  - Ví dụ: một agent bị thu hồi runtime sau 1 giờ rảnh (research/paseo-capabilities.md:403–404).
- Agent tropero đã xong thì bị archive (`terminate = archive`, `paseo-host.ts:454–465`), nên đọc nó chỉ nạp ở chế độ history.
- Mở một phiên provider tốn gì (tiến trình Pi, token) thì [CHƯA RÕ].

**Lưu trữ timeline.**
- Timeline được lưu bền dưới dạng các dòng đã commit, qua `durableTimelineStore` (`agent-manager.js:408, 873–882, 3127–3141`).
- Khi agent được nạp, timeline còn nằm cả trong bộ nhớ (`InMemoryAgentTimelineStore`).
- Epoch là `randomUUID`. Khi timeline bị thay (`replacement`), epoch cũ mất hiệu lực (`PC/index.d.ts:289–297`).
- Agent đã archive từ lâu có đọc hay resume được không: ROADMAP.md:754 ghi "chưa đo".

**tropero hiện đọc thế nào.**
- `readTranscript` đọc từ cuối, mặc định 200 mục, không dùng cursor (`paseo-host.ts:467–473`).
- `readTimeline` chỉ giữ tin user và assistant, cộng tên tool. Nó bỏ reasoning và compaction (`paseo-host.ts:597–618`). Kiểu `TranscriptEntry` ở `packages/host/src/adapter.ts:120–131`.
- `progressMark` là chuỗi `epoch:nextSeq` (`paseo-host.ts:476–485`).

### A4. Gửi tin cho agent ở từng trạng thái

**Yêu cầu gửi.** `SendAgentMessageRequestSchema` (`PP/messages.js:1263–1278`):
- `agentId` nhận id đầy đủ, một prefix duy nhất, hoặc **title đầy đủ**. `fetch_agent_request` cũng vậy (`PP/messages.js:1257–1262`).
- Có `sourceAgentId`, `messageId`, và `activeTurnBehavior` là queue, steer hoặc interrupt (`PP/messages.js:1116`).
- Mặc định (dòng 1274): người gửi không phải agent thì interrupt; người gửi là agent thì queue.

**Cách daemon xử lý** (`PS/session.js:7246–7258`, `7268+`):
- Nguồn là agent, hoặc behavior là `queue`: tin vào `agentMessages.enqueue`.
- Còn lại: `sendPromptToAgent` với steer hoặc interrupt.
- Không tìm thấy agent: trả `accepted: false` kèm lỗi.

**Theo trạng thái người nhận.**

| Trạng thái | Điều xảy ra |
| --- | --- |
| Đang chạy | Hàng đợi tối đa **100 tin** mỗi người nhận (research/paseo-capabilities.md:137). Hàng đợi không bền qua restart (D6, ROADMAP.md:28). |
| Rảnh | Mở lượt mới. |
| Closed, chưa archive | Được nạp lại, tức là resume. |
| Đã archive | `sendPreparedPromptToAgent` dùng `unarchive ?? true`: tự unarchive rồi nạp lại. Nạp lỗi thì archive lại (`PS/agent/agent-prompt.js:150–158, 246–256`). Đường queue cũng unarchive theo mặc định (`PS/agent/agent-messages/delivery.js:112, 364, 378`). [ĐÃ ĐO ở G5 và G6: ROADMAP.md:754] |

**tropero.**
- `deliver` chạy đua giữa `send` và một hạn 10 giây. Gặp lỗi `RUNTIME_EXITED` thì gọi `reload()` rồi gửi lại (`paseo-host.ts:394–428`).
- Host giả cũng unarchive khi giao tin (`packages/host/src/fake.ts:196–199`).

**Hệ quả [SUY LUẬN].**
- Một tin `message_staff` hay `message_peer` gửi tới người đã dừng sẽ **làm sống lại** phiên đó.
- Một lần gửi lại của hộp thư đi tới một phiên host cũ (chưa xoá) cũng vậy.
- Gửi theo title có thể trúng nhầm agent trùng tiêu đề. tropero luôn gửi theo id.

### A5. Sự kiện và cái gì mất khi ngắt kết nối

**Directory subscription.**
- Dùng `agents.list({ subscribe })` cộng `agents.subscribe` (`PC/index.d.ts:394–409`).
- Nó phát `agent_update` (upsert hoặc remove, kèm `generation` và `seq`) cho **mọi** agent (`PP/messages.js:4058–4077`). Thay đổi status, archivedAt, labels hay metadata đều đi qua đây.

**Bắt kịp sau khi ngắt.**
- Gửi `sync { generation, afterSeq }`. Daemon trả `mode` (snapshot hoặc changes), `reason` (no_cursor, generation_changed, cursor_expired hoặc changes_too_large) và `removals` (`PP/messages.js:1129–1145`).
- `generation` là một `randomUUID` mới **mỗi lần daemon Paseo khởi động** (`PS/directory-sync/index.js`).
- Collection chỉ giữ trạng thái mới nhất theo seq, tối đa 5 000 tombstone. Cursor hết hạn thì daemon trả snapshot (`PS/directory-sync/internal/versioned-collection.js`).
- **Không phát lại** các bước chuyển ở giữa.

**`observeEvents`** (`PC/index.d.ts:499`, `PC/daemon-client-core.d.ts:914`, `PC/daemon-client-core.js:1678`). Các loại sự kiện có ở `PP/messages.js:3008–3030`:
- `agent_attention_required`, `agent_permission_request` / `agent_permission_resolved`
- `agent.background_work.update`, `agent.provider_subagents.update`
- `project.update`, `providers_snapshot_update`
- `checkout_status_update`, `script_status_update`, `workspace_setup_progress`
- `terminal_attention_required`, `plugin.notification`
- `status.*`, `activity_log`, `hub.execution.*`

Trong đó **không có sự kiện kết thúc lượt dùng chung cho mọi agent**.

**Kết thúc lượt.**
- Chỉ biết được qua timeline subscribe của **từng** agent (`PC/index.d.ts:289–297`), và chỉ có sự kiện live.
- Khi nối lại sẽ nhận `subscription_restored`. Phần lịch sử giữa lúc ngắt có thể đã mất, phải `refetch`.
- `AgentStreamMessage` mang `seq` và `epoch` (`PP/messages.js:4078–4089`).

**tropero.**
- Subscribe directory, rồi theo dõi từng agent bằng timeline subscribe để sinh `turn_ended` (`paseo-host.ts:204–243, 571–590`).
- Bỏ theo dõi khi agent đã archive.
- Bộ điều phối ghi usage ngay khi nhận sự kiện, vì "host không phát lại sự kiện đã lỡ" (`packages/orchestrator/src/orchestrator.ts:1689`).

**Mất khi ngắt.** Sự kiện kết thúc lượt, và mọi trạng thái trung gian. Directory chỉ trả trạng thái cuối.

### A6. Hiện diện

- **Không có heartbeat hay API hiện diện.**
- Các tín hiệu gần nhất đều nằm trong snapshot (`PP/messages.js:730–773`):
  - `status`, `activeTurn.startedAt`
  - `updatedAt`, `lastUserMessageAt`
  - `requiresAttention`, `attentionReason`, `attentionTimestamp`
  - `archivedAt`, `providerUnavailable`
- Label `paseo.open-agent-tab.<clientId>`:
  - App web đặt label này thành "true" khi mở tab và "false" khi đóng, qua `updateAgent`.
  - Đây là trạng thái tab được lưu theo từng client, **không phải** dấu hiệu có người đang xem. Nó không tự hết hạn khi app tắt [SUY LUẬN].
  - Label này còn khiến agent con bị detach thay vì bị archive dây chuyền khi cha bị archive (`shouldDetachFromArchivedParent`, `agent-manager.js:348–353`; D54, ROADMAP.md:77).
- Không có TTL hay "lần thấy cuối" của client.

### A7. Hai daemon, hai máy

**Phía tropero.**
- Mỗi sổ cái chỉ có một daemon tropero:
  - Lease `daemon` có TTL 30 giây và được gia hạn định kỳ. Mất lease thì daemon dừng (`packages/cli/src/daemon.ts:18–19, 90–104, 354–362`).
  - Muốn chạy daemon thứ hai phải dùng `TROPERO_HOME` khác (`daemon.ts:102`), tức là một sổ cái khác.
- URL MCP `http://127.0.0.1:<port>/mcp` nằm trong cấu hình của mọi phiên đã tạo. Đổi cổng thì phiên cũ mất tool (`daemon.ts:164–169, 186`).

**Phía Paseo.**
- Connected hosts chỉ đi được một chặng và chỉ chở API của Paseo (research/paseo-capabilities.md:345–347; research/paseo-g6-g12.md:140).
- Không có kênh tropero↔tropero.

**Hệ quả [SUY LUẬN].**
- "Hai Lead ở hai dự án" (ROADMAP.md:560) trong G8 nghĩa là hai Lead cùng một daemon tropero và một sổ cái, có thể nằm ở hai workspace Paseo khác nhau.
- Peer giữa hai daemon tropero trên cùng máy (hai `TROPERO_HOME`) không có đường đi sẵn. Việc đó thuộc G11.
- Một daemon Paseo phục vụ mọi workspace, nên hai Lead ở hai repo trên cùng daemon thấy nhau qua `agents.list`.

### A8. Không có, phải tự làm

| # | Không có trong Paseo 0.18.2 | Bằng chứng |
| --- | --- | --- |
| 1 | Sổ đăng ký điều phối viên: vai, người giữ vai, thế hệ | Snapshot không có trường nào như vậy (`PP/messages.js:730–773`) |
| 2 | Đổi labels sau khi tạo qua SDK công khai | `PC/index.d.ts:326–393`; chỉ có qua MCP `update_agent` hoặc lớp nội bộ |
| 3 | Heartbeat, hiện diện, TTL | A6 |
| 4 | Luồng kết thúc lượt cho mọi agent; phát lại sự kiện đã lỡ | `PP/messages.js:3008–3030`; `PC/index.d.ts:289–297` |
| 5 | Hộp thư theo vai; hàng đợi bền qua restart; trần gửi lại; hàng thư chết | D6 (ROADMAP.md:28); queue 100 tin (research/paseo-capabilities.md:137) |
| 6 | Quyền đọc hoặc nhắn giữa các agent. Mọi client của daemon đọc và nhắn được mọi agent | `fetch_agent_timeline` và `send_agent_message` không xét quan hệ giữa agent gửi và agent nhận (`PS/session.js:6800–6890, 7268+`) [SUY LUẬN: không thấy phép kiểm nào] |
| 7 | Đọc transcript mà không nạp agent | `ensureAgentLoaded` (A3) |
| 8 | Gửi tin mà không unarchive | `unarchive ?? true`; SDK `send` không lộ cờ này (`PC/index.d.ts:326–393`) |
| 9 | Khoá theo repo (lease) | `projectKey` gộp các clone (A1) |
| 10 | Kênh giữa hai daemon tropero | A7 |
| 11 | Lọc `agents.list` theo workspace hoặc metadata | `PP/messages.js:821–831` |

---

## Phần B. G8 chạm mã tropero ở đâu

### B1. Định danh và quyền

**Chuỗi định danh.**
1. Khi tạo phiên, tropero cấp token nếu `hasTools(role, provider)` đúng (`orchestrator.ts:2234`; khi renew là dòng 402).
2. Token được gắn vào cấu hình MCP của phiên host: `mcpServers.tropero.headers.Authorization = "Bearer <token>"` (`withDefaults`, `orchestrator.ts:2246–2255`).
   - Token **cố định theo phiên host**. Sổ cái ghi rõ token "nằm sẵn trong cấu hình MCP của phiên trên host, không cấp mới được" (`packages/ledger/src/ledger.ts:670–673`).
3. Mỗi `POST /mcp`:
   - Bearer token được tra bằng `resolveToken`. Token có dạng `trp_` + base64url, sổ cái lưu băm của nó (`ledger.ts:1355–1379`).
   - Kết quả là session id. Không ra session id thì trả 401 (`packages/mcp/src/handler.ts:40–42`; nối dây ở `packages/cli/src/daemon.ts:226`).
   - Bảng `tokens` không có FK (`packages/ledger/src/schema.ts:101–124`).

**Cổng MCP không giữ trạng thái.**
- Mỗi request dựng một `Server` mới, với `sessionIdGenerator: undefined` (`handler.ts:51–60`).
- Capabilities khai `{ tools: {} }`: không khai `listChanged` và không bao giờ phát `notifications/tools/list_changed`.

**Danh sách tool được tính ở đâu.**
- ListTools gọi `toolsFor(caller)` (`orchestrator.ts:1383–1386`). Hàm này gọi:
  - `identify` (`orchestrator.ts:2257–2261`): dòng phiên còn mở, hoặc mục trong bảng `starting` trong bộ nhớ;
  - rồi `identityOf` (`orchestrator.ts:2263`), với `depth` tính bằng `ancestors` (`orchestrator.ts:2268–2282`);
  - rồi `toolsOf(identity, openAgents > 0)` (`orchestrator.ts:2634–2651`).
- CallTool gọi `call` (`orchestrator.ts:1388–1407`). Hàm này kiểm lại tên tool có nằm trong `toolsOf`; không có thì trả `not_authorized`.
- Danh sách tool được **tính lại ở mỗi request**. Mỗi lần tính, roster còn được **đọc lại từ đĩa**: `delegableFor` gọi `options.rosterFor(cwd)` (`orchestrator.ts:2588–2595`), tức `loadRoster` (`daemon.ts:185`; `packages/definitions/src/roster.ts:68`).
- Danh sách tool đã đổi được giữa phiên: agent nhận thêm `OWNER_TOOLS` khi nó còn agent con (`owns`, `orchestrator.ts:2637`).

**Manager và Chief hiện chưa có gì.**
- `toolsOf` trả `[]` cho mọi vai không phải agent hay lead (`orchestrator.ts:2635`).
- `hasTools` chỉ cấp token cho agent và lead (`orchestrator.ts:2242–2244`).
- Trong khi đó schema đã cho phép `role IN ('agent','lead','manager','chief')` (`schema.ts:4–22`; `ledger.ts:22`).

**Ràng buộc về bề mặt tool.**
- `definitionHash` của Lead và của agent băm cả danh sách tool (`orchestrator.ts:358, 524`). Hash này hiện ra trong `tropero status` (`packages/orchestrator/src/views.ts:135`).
- Có trần kích thước tool theo vai: Lead 2 800, agent giao việc tiếp 3 600, agent lá 1 200 (đơn vị: số ký tự JSON chia 4). Lý do ghi trong mã: "every tool is described again on every turn of every agent" (`packages/orchestrator/test/surface.test.ts:13, 52`).

**Vai cố định lúc tạo.**
- System prompt theo vai được đặt lúc tạo phiên (`leadPrompt(mode)`, `orchestrator.ts:353–358`).
- `setOptions(patch)` có trên handle (`PC/index.d.ts:326–393`). Nó có đổi được system prompt hay mcpServers không thì [CHƯA RÕ].

**`generation`.**
- Cột này có từ migration v5 (`schema.ts:203–227`).
- Tăng ở `renewSession` (`ledger.ts:640–656`) và ở `reopenSession` khi `resume_agent` (`ledger.ts:674–687`).
- Được dùng ở:
  - intent `STOP_AGENT` mang generation; `recoverStops` bỏ qua intent cũ khi generation đã đổi (`orchestrator.ts:1069, 1173–1176`);
  - trần `maxResumes` (`orchestrator.ts:1237`);
  - `trees()` in ra generation (`views.ts:146`);
  - ca chạy dài cộng tổng generation (`packages/orchestrator/test/long-run.test.ts:105`).

**Chặn lời gọi muộn (fencing) hiện là thu hồi token, không phải `generation`.**
- `closeSession` thu hồi token (`ledger.ts:628–633`).
- `renewSession` thu hồi mọi token trừ token mới (`ledger.ts:640–656`).
- `reopenSession` **cho token cũ hiệu lực lại** (`ledger.ts:684`).
- `call` không xét `generation` (`orchestrator.ts:1388–1407`).

**`callAsUser`** cho người gọi tool thay một phiên, dùng cùng `toolsOf` nhưng trừ `WORKER_TOOLS` (`orchestrator.ts:819–841`; route ở `daemon.ts:310–317`).

### B2. Hộp thư đi (outbox)

**Bảng.**
- `outbox` (`schema.ts:54–67`):
  - `recipient_id NOT NULL REFERENCES sessions(id)`
  - `behavior CHECK IN (queue, steer, interrupt)`
  - `state CHECK IN (pending, sent, confirmed, failed)`
  - `attempts DEFAULT 0`, `ref_id`, `created_at`, `last_attempt_at`, `last_error`
  - bảng `STRICT`
- `receipts` (`schema.ts:69–74`). Các bảng `results`, `notices`, `attachments` và `handoffs` trỏ ngược về `outbox(id)` (`schema.ts:108, 140, 184, 292, 320, 420`).
- Index:

  | Index | Chỗ khai báo |
  | --- | --- |
  | `outbox_unconfirmed` | `schema.ts:67` |
  | `outbox_by_ref` | `schema.ts:148` |
  | `outbox_by_recipient` (chỉ pending và sent) | `schema.ts:158` |
  | `outbox_prunable` | `schema.ts:159` |
  | `outbox_by_kind` | `schema.ts:345` |

**Thứ tự.** `unconfirmedMessages(recipient?)` sắp theo `created_at` (`ledger.ts:781–799`). `flush` duyệt tuần tự, tin cũ trước (`packages/runtime/src/outbox.ts:89`).

**Gom tin.** Gom nằm ở bộ điều phối, không ở outbox. `dispatch` (`orchestrator.ts:2159–2198`):
- Mỗi chủ có tối đa một tin `UPDATES_KIND` chưa xác nhận, và tối đa `batchMaxResults` mục.
- Chờ chủ rảnh, chờ thêm `coalesceMs`.
- Tin và việc gắn các mục vào tin nằm trong một giao dịch.

**Các lý do hoãn trong `flush`.**

| Lý do | Dòng |
| --- | --- |
| Người nhận đã đóng: tin thành failed | `outbox.ts:91–93` |
| Luật `holdWhile` đang giữ | `outbox.ts:95–98` (đặt luật ở 67–69) |
| Mất kết nối host | `outbox.ts:100–103` |
| Không dựng được view của người nhận | `outbox.ts:115–118` |
| Tin queue mà người nhận đang chạy | `outbox.ts:143–146` |
| Còn trong thời gian ân hạn | `outbox.ts:147–151` |

**Gửi lại.**
- Chỉ tin `queue` được gửi lại. Tin steer và interrupt chờ `confirmGraceMs` (120 giây) rồi thành failed (`outbox.ts:132–141`).
- Ân hạn là `resendGraceMs × 2^(attempts−1)`, trần 10 phút (`outbox.ts:39, 147`).
- Trước khi gửi lại, outbox đọc sâu 2 000 mục transcript (`outbox.ts:152–166`).
- `messageId` phía host có dạng `${id}.${attempts+1}` (`outbox.ts:204`).

**`attempts`.**
- Chỉ tăng ở `recordAttempt` (`ledger.ts:744–754`), tức là khi lệnh gửi đã rời tiến trình.
- `noteDeliveryError` (`ledger.ts:757–759`) không tăng nó. Hàm này dùng cho lỗi `neverSent` và cho phiên gốc bị `target_not_found`.
- **Không có trần số lần gửi, không có trạng thái thư chết.** Thêm một trạng thái mới đụng CHECK của một bảng STRICT [SUY LUẬN: SQLite phải dựng lại bảng, giống lý do D51 tránh thêm giá trị cho cờ chú ý, ROADMAP.md:74].

**Người nhận mất khỏi host (`gone()`)** (`outbox.ts:188–192`; tương tự trong `attempt`, `outbox.ts:211–215`):
- Người nhận là agent: tin thành failed.
- Vai khác: tin **hoãn mãi**. ROADMAP.md:771 ghi là không ai được báo.

**Chặn đầu hàng (head-of-line).**
- Trong outbox, mỗi tin được xét độc lập.
- Mỗi vòng `flush` gọi `getSession` cộng `readTranscript(200)` một lần cho mỗi người nhận (`outbox.ts:104–113`).
- Chỗ chặn thật nằm ở `dispatch`: không gom tin `UPDATES` mới khi tin `UPDATES` cũ của chủ đó chưa xác nhận (`orchestrator.ts:2163`).
- Hệ quả [SUY LUẬN]: một tin kết quả kẹt sẽ giữ mọi kết quả và ghi chú sau đó của chủ ấy trong sổ cái. Ví dụ: người nhận không phải agent và đã `gone`.
- `holdWhile` cũng giữ toàn bộ tin của một người nhận.

**Biên nhận.**
- `confirmDelivery` ghi vào `receipts` (`ledger.ts:762–774`).
- Biên nhận là dấu tin tìm thấy trong transcript **của phiên host hiện tại** của người nhận (`outbox.ts:108–110` dùng `session.hostSessionId`).

**Truy vấn sẵn có.** `messagesTo`, `messagesByRef`, `unconfirmedMessages` (`ledger.ts:781–799`); `getMessage`.

**`Ledger.check()`** (`ledger.ts:1500–1527`) kiểm:
- `integrity_check` và `foreign_key_check`
- tin confirmed khi và chỉ khi có biên nhận
- phiên nằm đúng cây
- tổng của cây bằng tổng các phiên trong cây

### B3. Mọi chỗ giả định "phiên gốc là lead" hoặc "vai chỉ là lead hay agent"

**Sổ cái.**

| Chỗ | Giả định |
| --- | --- |
| `ledger.ts:22` | Kiểu `SessionRole` có bốn vai |
| `ledger.ts:695` (`addOwnership`) | Chỉ `agent` thừa kế cây của chủ; vai khác giữ cây riêng |
| `ledger.ts:1142` (`sessionsReadyForCleanup`) | Chỉ dọn `role = 'agent'` |
| `ledger.ts:1516` (`check`) | Luật cây theo `role = 'agent'` |
| `schema.ts:366–368` (migration v9) | Điền `tree_id` theo cùng luật |

**Hộp thư đi.** `outbox.ts:190, 211`: mất khỏi host thì agent bị đánh hỏng, mọi vai khác bị hoãn.

**Sức khoẻ phiên gốc.**

| Chỗ | Giả định |
| --- | --- |
| `root-health.ts:76` (`awaitsMending`) | Chỉ xét `role === "lead"` |
| `root-health.ts:179` (`ailing`) | Lọc `role === "lead"`. Lời khuyên `gone` (dòng 180) thì không lọc vai |
| `root-health.ts:141–175` (`item`) | Câu chữ cứng "a Lead's session" và lệnh `tropero renew` |

**Bộ điều phối (`packages/orchestrator/src/orchestrator.ts`).**

| Dòng | Giả định |
| --- | --- |
| 332, 336 | `createLead` đặt handle `lead-N` |
| 358 | `toolsOf({ role: "lead" })` |
| 371 | `renewLead` chỉ nhận `role === "lead"` |
| 402 | `hasTools("lead")` |
| 868, 880 | `stopAsUser`: agent so với "chủ" |
| 1679, 1698 | Lời khuyên đổi phiên và `noteCut` chỉ cho lead |
| 1681 | Đo usage ngay cho mọi vai khác agent |
| 2059 | `findStrangers` chỉ xét cha là agent |
| 2169 | `dispatch` báo `gone` chỉ khi chủ là lead |
| 2187 | `toRoot: owner?.role === "lead"` đổi câu chữ (`messages.ts:496, 568–575`) |
| 2243 | `hasTools` |
| 2407 | `requireDelegator`: vai khác agent là phiên gốc |
| 2592–2593 | `delegableFor` |
| 2614 | Lời khuyên khi không có định nghĩa nào |
| 2635–2645 | `toolsOf` |

**Câu chữ theo vai.** `packages/orchestrator/src/models.ts:78`; `packages/orchestrator/src/budget.ts:148`.

**Giả định "phiên gốc = phiên không có chủ".**
- Thang leo câu hỏi đi lên bằng `ownerOf` (`orchestrator.ts:2139–2140`). Hết chủ thì câu hỏi vào hàng chờ người.
- `views.notice` tìm `via` bằng `ownerOf` (`views.ts:213–216`).
- `trees()` lấy gốc là `treeId` (`views.ts:84–97`).
- `ancestors`, `rootOf`, `depthOf` đi chuỗi `everOwnerOf` (`orchestrator.ts:2268–2282`).

**CLI.** Lệnh `tropero renew <lead>` (`packages/cli/src/main.ts:21, 242–260`). `tropero lead` (`main.ts:218–240`).

### B4. `tropero renew`

**Đường đi.** CLI (`main.ts:242–260`) gọi `POST /control/renew` (`daemon.ts:262–273`). Daemon gọi `renewLead` (`orchestrator.ts:368–428`), chạy các bước:
1. Chỉ nhận Lead còn mở (dòng 371). Đánh dấu `renewing.add`.
2. `askHandoffNote` bằng một tin interrupt.
3. `intents.capture`, rồi `meter`.
4. Dựng `handoffPrompt`. Bản bàn giao chỉ kể các kết quả **đã có biên nhận** (D55).
5. Chờ các agent đang được tạo dưới phiên cũ có mặt trên host (dòng 400).
6. Cấp token mới (dòng 402).
7. Gọi `renewTrackedSession` (`packages/runtime/src/sessions.ts:149–189`):
   - Ghi intent `RENEW_SESSION`.
   - Tạo phiên host mới.
   - Gọi `ledger.renewSession`. Đây là **một giao dịch** đổi `host_session_id`, tăng `generation`, đặt mode, `definition_hash`, `usage_mark = 0`, gỡ lời khuyên và cờ chú ý, đặt `turn_state` idle, và thu hồi mọi token cũ (`ledger.ts:640–656`).
   - Gọi `onMove`, tức `intents.seal`.
   - Gọi `settleRenewal` (`sessions.ts:205–221`). Nếu đã chuyển: liệt kê phiên trên host, detach các con của phiên cũ (D54), rồi terminate phiên cũ. Nếu chưa chuyển: terminate phiên mới và thu hồi token.
8. `forget` các bảng trong bộ nhớ (dòng 414). Cuối cùng `renewing.delete` và `touch`.

**Trong lúc renew.** Outbox giữ tin cho phiên đang renew (`holdWhile`, `orchestrator.ts:246–248`). `dispatch` bỏ qua chủ đó (`orchestrator.ts:2163`).

**Hộp thư đi theo dòng phiên.**
- Renew giữ **cùng một dòng `sessions`**: id, handle, cây và mọi `result:` không đổi (D32, ROADMAP.md:55).
- Tin được gửi theo `recipient_id`, còn `hostSessionId` được đọc lúc gửi (`outbox.ts:108, 203`).
- Hệ quả [SUY LUẬN]: tin `queue` ở trạng thái `sent` mà phiên cũ chưa xử lý sẽ không tìm thấy dấu trong transcript của phiên mới. Hết ân hạn, nó được gửi lại sang phiên mới.

**Giới hạn hiện tại.**
- Chỉ áp cho vai lead.
- Không đổi provider (D50 mục (5), ROADMAP.md:73).
- Phiên mới dùng `root.cwd` (`orchestrator.ts:403`).

**Kiểm thử.**
- `packages/orchestrator/test/renew.test.ts` (6 ca, dòng 42–245).
- Ca chạy dài renew ngẫu nhiên (`long-run.test.ts:47–52, 104–106`).
- Paseo thật: `packages/cli/contract/operator.contract.ts:150–174`.

### B5. Lưu trữ: cái gì bị dọn, cái gì chặn xoá

**Cái gì bị dọn.**
- `prune(olderThanMs)` (`ledger.ts:1469–1475`) chỉ làm hai việc:
  - xoá trắng `body` của tin outbox đã confirmed hoặc failed;
  - DELETE các `operations` đã xong.
- `housekeep` gọi `prune` **mỗi giờ**, với `retentionMs` mặc định 7 ngày (`orchestrator.ts:1646–1651`; `packages/orchestrator/src/types.ts:196`).
- Sau đó là `maintain()`, gồm `PRAGMA optimize` và `wal_checkpoint(TRUNCATE)` (`ledger.ts:1478–1480`).

**Cái gì được giữ mãi.** `sessions`, `ownership_edges`, `requests`, `results`, `notices`, `intents`, `receipts`, `tokens` (cả token đã thu hồi), `attachments`, `handoffs`, `trees`, và mọi dòng `outbox` (chỉ thân tin bị xoá). Nguồn: chú thích ở `ledger.ts:1464–1467`; nợ ghi ở ROADMAP.md:759.

**FK chặn xoá một dòng `sessions`.** `PRAGMA foreign_keys = ON` (`ledger.ts:502`). Các bảng trỏ tới `sessions` gồm:
- `ownership_edges` (cả `child_id` lẫn `owner_id`)
- `requests` (`owner_id`, `target_id`)
- `results.session_id`
- `outbox.recipient_id`, `receipts.recipient_id`
- `notices` (`session_id`, `owner_id`)
- `intents.session_id`
- `trees.id`

Các chuỗi FK khác:
- `requests` bị chặn bởi `results`, `notices`, `attachments`, `handoffs`.
- `results` bị chặn bởi `handoffs.result_id`.
- `requests.intent_id` trỏ tới `intents`.
- `outbox` bị chặn bởi `receipts` và bởi các cột `message_id` (B2).

Nguồn: `schema.ts:4–74`, v5 `schema.ts:203–227`, v7 `schema.ts:235–346`, v9 `schema.ts:357–436`.

**Tổng của cây.** `check()` so tổng của bảng `trees` với tổng các phiên, nên sẽ sai khi xoá dòng phiên (ROADMAP.md:772).

**Số dòng tăng theo mỗi việc** [SUY LUẬN từ mã, chưa đếm]:

| Bảng | Tăng thêm |
| --- | --- |
| `sessions` | 1 |
| `ownership_edges` | 1 |
| `requests` | 1 |
| `results` | 1 |
| `tokens` | 1, nếu agent có tool |
| `operations` | ≥ 1 (bị dọn sau 7 ngày) |
| `outbox` | ≥ 1 (tin kết quả gom chung; nhắc, steer, trả lời, reanchor) |
| `receipts` | 1 cho mỗi tin outbox có biên nhận |
| `notices` | 1 cho mỗi câu hỏi, cảnh báo hoặc lần leo thang |
| `attachments`, `handoffs` | Khi có dùng |
| `intents` | Tăng theo lời người nói, không theo việc (`packages/orchestrator/test/tree.test.ts:1101`) |

**Các test đang khẳng định gì.**
- `orchestrator.test.ts:1208–1244`:
  - số dòng `results` bằng số việc;
  - `operations` về 0 sau 8 ngày;
  - thân tin đã bị xoá;
  - một vòng xử lý lúc rảnh **không gọi host lần nào**.
- `long-run.test.ts` **không** khẳng định số dòng. Nó chỉ kiểm các bảng trong bộ nhớ (dòng 108–114) và `openOperations` rỗng (dòng 115).

**Phía Paseo.**
- Agent đã archive vẫn nằm trong kho của Paseo, kèm timeline bền.
- `deleteAgentState` có tồn tại, nhưng chỉ thấy dùng cho agent internal khi archive và khi tạo lại (`agent-manager.js:1014, 1564, 3127`).
- Paseo có tự xoá agent đã archive sau một thời gian không thì [CHƯA RÕ].
- `resume_agent` cần phiên host cũ cộng token cũ (`ledger.ts:670–687`).

### B6. Đường nóng quét O(phiên) hoặc O(cây)

**Vòng quét đầy đủ.** Chạy mỗi `sweepMs`, mặc định 15 giây (`orchestrator.ts:251, 297`). `runPump` (`orchestrator.ts:1551–1591`) làm lần lượt:

| Bước | Dòng | Chi phí |
| --- | --- | --- |
| `recoverStops` | 1564 | Quét `openOperations` |
| `budgets.hold` | 1565 | |
| `settle` | 1566–1569 | Mỗi request đang mở |
| `reanchor` | 1570 | |
| `roots.ailing` | 1571 | `sessionsNeedingAttention` cộng `renewAdvised` (`root-health.ts:178–182`) |
| `checkHealth` | 1572–1575 | Mỗi `healthEveryMs`, mặc định 5 phút (`types.ts:357`) |
| `outbox.flush()` | 1578 | Toàn bộ tin chưa xác nhận |
| `followUpQuestions` | 1580 | Quét `openLadder` |
| `dispatch` | 1581–1582 | Mỗi chủ có mục chờ |
| `cleanup` | 1584 | |
| `housekeep` | 1585 | |

**`checkHealth`** (`orchestrator.ts:2010–2047`):
- Gọi `getSession` cộng `progressMark` cho **mỗi request đang mở**.
- Rồi gọi `findStrangers` (`orchestrator.ts:2054–2071`), tức `host.listSessions()`: **mọi agent trên daemon Paseo, ở mọi workspace**, tới 50 trang × 200 mục (`paseo-host.ts:375–392`).

**Vòng theo sự kiện.** Chỉ `flush(id)` cho những phiên vừa có sự kiện (`orchestrator.ts:1576–1579`).

**Reconciler.** Chạy lúc khởi động và **mỗi lần kết nối lại** (`packages/runtime/src/runtime.ts:35–44`):
- `listSessions` toàn host;
- `checkSessions` gọi `host.getSession` cho **mỗi phiên còn mở trong sổ cái** (`packages/runtime/src/reconciler.ts:43–73, 126–161`).

**Mỗi lời gọi MCP.**
- `resolveToken`.
- `identify` cộng `depthOf`: O(độ sâu) truy vấn (`orchestrator.ts:2257–2282`).
- `toolsOf` gọi `loadRoster(cwd)`, **đọc file định nghĩa từ đĩa**. Việc này xảy ra hai lần mỗi CallTool: một lần trong `call`, một lần khi chạy.

**`tropero status` và `trees()`** (`views.ts:84–154`):
- Quét `listOpenSessions` (dòng 88).
- Với mỗi cây: `sessionsOfTree`, và `everOwnerOf` lặp cho từng nút (dòng 104–111).
- Gọi `toolsFor` cho **mỗi nút còn mở** (dòng 136), tức đọc roster mỗi nút.
- Quét `openLadder` (dòng 101).

**`inbox()`** (`views.ts:160–170`): quét `flaggedTrees`, `renewAdvised`, `openLadder`.

**`listAgents` và `openAgents`** (`views.ts:34–78`): O(số con trực tiếp của chủ). `listAgents` gọi thêm `latestRequestFor` và `openQuestion` cho mỗi con.

### B7. Hạ tầng kiểm thử

**Host giả** (`packages/host/src/fake.ts`, 493 dòng).

| Có | Dòng |
| --- | --- |
| Tuỳ chọn mô phỏng Pi (`queueSurvivesRestart`, `restartReportsFailure`, `eventsOmitTurnId`) | 23–34 |
| Mỗi phiên gốc có `workspaceId` tự sinh (`ws_auto_N`); con thừa kế của cha | 166 |
| Labels ghi một lần lúc tạo | 168 |
| `listSessions` bỏ phiên đã archive | 187–189 |
| Giao tin thì unarchive | 196–199 |
| `terminate` = archive, **dây chuyền mọi con bất kể workspace** | 245–270 |
| `detach` | 253–260 |
| Mô phỏng restart, ngắt, nối lại, crash, context, xoá phiên | 329–407 |

| Không có |
| --- |
| `metadata`, `projectKey` |
| Sửa labels sau khi tạo |
| Sự kiện directory theo seq hay generation |
| Phân biệt nạp history và interactive |
| Ngoại lệ "khác workspace thì chỉ detach" mà Paseo có (D54) |

**Thế giới kiểm thử** (`packages/orchestrator/test/world.ts:59–173`):
- Một host giả, một sổ cái `:memory:`.
- Đồng hồ chỉnh được bằng `advance` (dòng 63–65, 165).
- `crash()` và `boot()` mô phỏng tiến trình khởi động lại (dòng 89–93).
- Một Lead ở cwd `/tmp` (dòng 96).
- Các helper: `delegate(…, from)`, `say`, `tool`/`ok`, `ticketOf`, `report`, `inboxOf`. `tool` và `ok` gọi thẳng `orchestrator.call`, **không đi qua MCP**.
- `nest()` tạo phiên con trực tiếp bằng `createTrackedSession`, chỉ với `role: "agent"` (dòng 196–208).
- `quiesce()` khẳng định không có lỗi nền và `check()` rỗng (dòng 211–217).
- Ca chạy dài đã có **ba Lead** ở `/tmp`, `/tmp/b`, `/tmp/c` trên cùng host giả và sổ cái (`long-run.test.ts:15`).

**Bộ kiểm hợp đồng trên Paseo thật** (`packages/cli/contract/harness.ts`):
- Cần các biến `TROPERO_PASEO_URL` và `TROPERO_PASEO_PROVIDERS` (dòng 17–21).
- Mỗi bộ có một thư mục dữ liệu tạm và **một** repo git (dòng 89–119).
- `tropero serve` chạy thành tiến trình con trên một cổng trống (dòng 115, 133–144).
- `openLead` luôn dùng `cwd: repoPath`, và chỉ nhận tuỳ chọn provider và mode (dòng 196–199).
- Có `openPassiveLead` / `PASSIVE_LEAD` (dòng 50–51, 209–214), `call` (dòng 162), `cli` (dòng 174).
- Một Lead thứ hai cùng repo đã được dùng để kiểm rằng Lead này không resume được agent của Lead kia (`packages/cli/contract/handoff.contract.ts:60–72`).

**Còn thiếu để kiểm "hai Lead ở hai workspace" và "một vai đổi người giữ"** [SUY LUẬN]:
- Bộ kiểm hợp đồng cần repo hoặc cwd thứ hai.
- Thế giới kiểm thử cần cách tạo phiên vai manager hoặc chief (`createLead` chỉ tạo lead, `nest` chỉ tạo agent).
- Host giả cần: dây chuyền archive có xét workspace, sửa labels, metadata, `projectKey`.
- Cần một ca chạy qua lớp MCP (`handler.ts`) để thấy danh sách tool đổi giữa các lần ListTools.
- Cơ chế đổi người giữ hiện chỉ có `renewLead`.

---

## Phần C. Các nghiên cứu trước nói gì về G8

### C1. Theo từng tệp

**`research/synthesis.md`**

| Dòng | Nội dung |
| --- | --- |
| 73 | Sửa D11 trước khi có hộp thư theo vai: tin không giao được không được chặn tin sau; cần trần gửi lại và hàng thư chết |
| 74 | Tin mang băm nội dung |
| 75 | Giám sát chỉ đọc là mặc định. `message_staff` tới agent của người khác đụng luật Demeter và D19, nên nhắn cho chủ của agent đó |
| 76 | Kiểm toán chỉ đọc dựng từ sổ cái |
| 77 | Một đợt dùng thật có số đo giữa G8 và G9 |
| 49 | Bỏ ý agent giám sát đọc trace: tốn 10–15% mỗi bước |
| 93 | Peer liên máy để sang G11 |
| 120 | Không nguồn nào đủ để đảo "worker nhắn worker = không" |

**`research/origin-lessons.md`**

| Dòng | Nội dung |
| --- | --- |
| 17, 19, 22 | Peer mặc định chỉ đọc. Bốn luật: một Manager mỗi repo; giám sát không cho quyền sở hữu; Chief chỉ chạm cấp dưới trực tiếp; mỗi phân công một worktree |
| 71, 143 | Tool quan sát mở lại đường polling; cần đếm lời gọi theo phiên |
| 105 | Tool cố định, kiểm quyền lúc gọi; tool hướng lên đổi theo lượt có thể phá prompt cache |
| 122 | Không giữ peer sống lâu |
| 148 | Sở hữu, giám sát và vị trí là ba cây khác nhau |
| 158 | Tóm tắt về G8 |
| 174 | Ghi mâu thuẫn quanh prompt cache |

**`research/orchestration-lessons.md`**

| Dòng | Nội dung |
| --- | --- |
| 18–19 | Chặn lời gọi muộn bằng ticket |
| 70, 74 | Thế hệ của người giữ vai |
| 87 | Worker nhắn worker: xem lại ở G8 |

**`research/laws-of-software.md`**

| Dòng | Nội dung |
| --- | --- |
| 40, 44 | Cấu trúc sao; bus factor |
| 80 | Theo luật Metcalfe, peer chỉ nên có giữa các Lead |
| 88, 90 | YAGNI; Demeter |
| 120, 122 | Peer đi ngược Demeter, nên cần điều kiện mở cửa |

**`research/orchestrator-survey.md`**
- Dòng 294–302 (G8):
  - bảng ai nhắn ai, kèm cờ đánh thức;
  - quá trần thì tin vào hàng chờ người;
  - biên nhận vẫn là "đã vào một lượt";
  - sổ đăng ký lưu ba tín hiệu, còn trạng thái là phép suy;
  - lease cộng thế hệ;
  - giám sát chỉ đọc và nhắn;
  - trần `message_staff` / `message_peer` mỗi giờ;
  - đọc phải sổ hỏng thì dừng và báo to;
  - không có kênh worker nhắn worker.
- Dòng 295 và 420: một tin không giao được đã chặn mọi tin sau, với 3 459 lần thử, ở một hệ được khảo sát.
- Dòng 188–189: hiện diện gồm ba tín hiệu, TTL 24 giờ.
- Dòng 270: bộ đếm thử lại nằm trong sổ cái, chỉ người được đặt lại.
- Dòng 355: theo dõi tuổi của tin chờ lâu nhất.

**`research/intent-fidelity.md`**

| Dòng | Nội dung |
| --- | --- |
| 445–456 (8.1) | Không có kênh ngang, dùng `discovery` |
| 458–467 (8.2) | `inspect_staff` nên trả chuỗi nguồn gốc |
| 587 (10.3) | Phiên kế nhiệm của Manager dùng thế hệ của G8 |
| 157 | Giám sát bằng model chỉ bắt được 42–65% |
| 621–622, 633 | Chẩn đoán từ transcript chỉ đúng 14,2% |

**`research/articles-and-talks.md`**

| Dòng | Nội dung |
| --- | --- |
| 112–116 | Giám sát đọc được transcript; ghi chú theo vai; nếu có kênh thì một chiều |
| 414–421 | Mỗi agent một hộp thư, dọn sau 7 ngày |
| 589–593 | Transcript có thể mất sau khi archive |

### C2. Bảng tool của hệ thống gốc (diễn đạt lại từ `research/reference-inventory.md`)

| Tool | Ai có | Làm gì | Dòng |
| --- | --- | --- | --- |
| `list_staff` | Manager, Chief | Đầu vào rỗng. Trả ảnh hiện tại của cấp dưới trực tiếp kèm tool chúng đang có. Với Manager có thêm phần việc đang giao. Không dùng để polling | 141 |
| `inspect_staff` | Manager, Chief | Chọn đúng một đích. Trả bằng chứng có giới hạn về trạng thái và tiến trình. Chỉ cho cấp dưới trực tiếp | 142 |
| `read_staff_transcript` | Manager, Chief | Đọc phần hội thoại và lời gọi tool nhìn thấy được, có giới hạn. Cần lịch sử đã lưu hợp lệ | 143 |
| `message_staff` | Manager → Lead được giao hoặc Lead thường trong nhóm; Chief → cấp dưới trực tiếp | Tin bền, bất đồng bộ, đi làn steer hợp tác, không huỷ tool. Vào hàng chưa phải là đã giao. Chỉ Manager có tuỳ chọn giữ lại | 144 |
| `message_manager` | Lead được giao; Lead thường có Manager đã xác minh | Không có tham số đích. Là tin dự án bền, sống qua việc thay Manager | 174 |
| `message_chief` | Lead thường không có Manager; Manager | Không có hộp thư bền cho một Chief tương lai | 175, 528 |
| `list_peers` | Lead, Manager | Trả bản thân và các peer (tên, cwd, repo, nhánh, máy), kèm cờ "chỉ trả lời" | 183 |
| `message_peer` | Lead, Manager | Tin bền cùng vai. Kiểm lại thế hệ và điều kiện dưới khoá lúc nộp. Agent và Chief không có tool này | 184 |

Các luật đi kèm:
- Danh sách tool được tính lại theo vai và theo lượt. Một lời gọi cũ thì thất bại, không được chuyển hướng (dòng 109).
- Một phiên thường đổi qua lại giữa Lead, Manager và Chief **mà không khởi động lại** phiên (dòng 43).
- Bản ghi hiện diện gắn với thế hệ (dòng 555). Peer liên lạc hai chiều theo mặc định; "chỉ trả lời" chỉ là một loại mục (dòng 562).

---

## Điều G8 phải quyết

Đây là câu hỏi, không phải lời giải. Mỗi câu kèm các dữ kiện ràng buộc nó.

1. **"Vai" là thực thể gì trong sổ cái?** Có thể là cột `role` của dòng `sessions`, hoặc một bảng riêng.
   - `outbox.recipient_id` là FK tới `sessions(id)` (`schema.ts:56`).
   - `role` có CHECK bốn giá trị (`schema.ts:4–22`).
   - Renew giữ cùng một dòng phiên (B4).
   - Token gắn với một dòng phiên (B1).

2. **Thế hệ của người giữ vai là `sessions.generation` hay một bộ đếm khác?**
   - `generation` đang tăng ở cả `renewSession` lẫn `reopenSession` (`ledger.ts:640–687`).
   - Nó đang được dùng cho intent dừng và trần `maxResumes` (`orchestrator.ts:1069, 1173–1176, 1237`).

3. **Chặn lời gọi muộn của người giữ cũ bằng gì?** Thu hồi token (đã có), hay kiểm thêm `generation` trong `call`?
   - `call` không xét `generation` (`orchestrator.ts:1388–1407`).
   - `reopenSession` cho token cũ sống lại (`ledger.ts:684`).
   - Token cố định theo phiên host (`ledger.ts:670–673`).

4. **Đổi vai trong cùng phiên host như hệ thống gốc, hay luôn qua phiên host mới như renew?**
   - Hệ thống gốc đổi vai mà không khởi động lại (reference-inventory.md:43).
   - System prompt đặt lúc tạo phiên (`orchestrator.ts:353–358`).
   - `setOptions` có đổi được system prompt hay mcpServers không: [CHƯA RÕ].

5. **"Mỗi lượt đúng một tool hướng lên" làm bằng danh sách tool đổi theo request, hay tool cố định cộng kiểm quyền lúc gọi?**
   - MCP không giữ trạng thái và không báo `list_changed` (`handler.ts:51–60`).
   - Client có tải lại danh sách tool không: [CHƯA RÕ].
   - `definitionHash` băm cả tool (`orchestrator.ts:358, 524`).
   - Có trần bề mặt tool theo vai (`surface.test.ts:13`).
   - Lo ngại về prompt cache (origin-lessons.md:105, 174).

6. **Sổ đăng ký sống ở đâu?** Trong sổ cái tropero, trên labels hoặc metadata của Paseo, hay cả hai?
   - Labels không đổi được qua SDK công khai (A2).
   - Metadata đổi được nhưng phát kèm mọi snapshot (A2).
   - Tool MCP `update_agent` có tồn tại, nhưng nằm ngoài SDK (`PS/agent/tools/paseo-tools.js:1739`).
   - Lớp tiếp hợp hiện chưa có metadata (`adapter.ts:5–23`).

7. **Hiện diện suy ra từ đâu, và hết hạn khi nào?**
   - Không có heartbeat (A6).
   - Directory chỉ giữ trạng thái cuối; `generation` đổi khi Paseo khởi động lại (A5).
   - Label open-agent-tab không phải hiện diện (A6).
   - Có gợi ý ba tín hiệu cộng TTL (orchestrator-survey.md:188–189).

8. **"Dự án" hay "workspace" của một Lead được định nghĩa bằng gì?** `cwd`, `workspaceId`, `projectKey`, hay thư mục Git chung?
   - `projectKey` gộp các bản clone (`PS/project-key.js:5–25`).
   - G9 định khoá theo thư mục Git chung (ROADMAP.md:566).
   - `HostSession` không mang `projectKey` (`adapter.ts:5–23`).

9. **Tin gửi cho một vai chưa có người giữ thì nằm ở đâu, và do ai giao khi có người nhận vai?** (ROADMAP.md:559)
   - FK `recipient_id` (B2).
   - `dispatch` chạy theo từng chủ (`orchestrator.ts:2159`).
   - `gone()` hoãn mãi (`outbox.ts:188–192`).

10. **Trần gửi lại và hàng thư chết.** Cần quyết:
    - đếm theo lần hay theo thời gian;
    - đếm cả lần hoãn hay không;
    - thêm trạng thái mới vào CHECK hay ghi ra chỗ khác;
    - ai được báo.

    Dữ kiện ràng buộc:
    - `attempts` chỉ đếm lần gửi đã rời tiến trình (`ledger.ts:744–759`).
    - `state` có CHECK trên bảng STRICT (`schema.ts:60`).
    - Chỗ chặn đầu hàng ở `dispatch` (`orchestrator.ts:2163`).
    - ROADMAP.md:771 đã ghi nợ này.

11. **Sức khoẻ phiên gốc, `holdWhile` và `gone` mở cho những vai nào?**
    - `root-health.ts:76, 179`
    - `outbox.ts:188–192`
    - `orchestrator.ts:2169`
    - B20 (ROADMAP.md:806)

12. **Tool giám sát đọc tới đâu, và có được làm agent tỉnh dậy không?**
    - Đọc agent chưa archive sẽ resume nó ở chế độ interactive; đọc agent đã archive thì nạp history (A3).
    - Giám sát phải là chỉ đọc (ROADMAP.md:551).
    - Tool quan sát dễ dẫn tới polling (origin-lessons.md:71).

13. **`message_staff` và `message_peer` tới phiên đã dừng hoặc đã archive: chặn trong sổ cái trước khi gửi, hay để Paseo hồi sinh phiên?**
    - Paseo unarchive theo mặc định (A4).
    - Hàng đợi tối đa 100 tin (A4).

14. **Cấp trên giám sát có nằm trên thang leo câu hỏi không?**
    - Thang đi theo `ownerOf` (`orchestrator.ts:2139–2140`).
    - Giám sát không cho quyền sở hữu (ROADMAP.md:558).
    - Sở hữu, giám sát và vị trí là ba cây khác nhau (origin-lessons.md:148).

15. **Chính sách lưu trữ: xoá dòng nào, giữ bằng chứng nào?**
    - Các FK chặn xoá (B5).
    - `check()` so tổng của cây (ROADMAP.md:772).
    - `resume_agent` cần phiên cũ và token cũ (`ledger.ts:670–687`).
    - Agent archive lâu chưa được đo (ROADMAP.md:754).
    - Paseo có tự xoá agent không: [CHƯA RÕ].

16. **Phạm vi peer: chỉ trong một daemon tropero?**
    - Mỗi sổ cái một daemon (`daemon.ts:90–104`).
    - Connected hosts một chặng (A7).
    - Peer liên máy thuộc G11 (synthesis.md:93).

17. **Worker nhắn worker.**
    - Mặc định là không (ROADMAP.md:552).
    - Chưa có nguồn nào đủ để đảo lại (synthesis.md:120).

18. **Chi phí quét khi có sổ đăng ký và `list_peers`.**
    - `findStrangers` liệt kê toàn bộ host mỗi 5 phút (B6).
    - Reconciler gọi `getSession` cho từng phiên mỗi lần nối lại (B6).
    - `tropero status` đọc roster cho mỗi nút (B6).

19. **Cổng dùng thật giữa G8 và G9.** Đo gì, và bao lâu (synthesis.md:77)?

---

## Chưa kiểm chứng được

- Mở phiên provider ở chế độ history hoặc interactive tốn gì (tiến trình Pi, token, thời gian).
- Claude Code và Pi có tải lại `tools/list` giữa các lượt khi server MCP không báo `list_changed` không.
- `setOptions` có đổi được system prompt hay mcpServers không.
- Giới hạn kích thước hoặc số lượng của labels và metadata ở tầng lưu trữ.
- Agent đã archive lâu có đọc hay resume được không. Paseo có tự xoá agent archive không.
- `listSessions` chạy nhanh hay chậm khi host có hàng nghìn agent.
- Tốc độ tăng số dòng mỗi việc chỉ là suy luận từ mã, chưa đếm trên một sổ cái thật.
