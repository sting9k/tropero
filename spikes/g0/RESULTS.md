# Kết quả giai đoạn 0: thử nghiệm khả thi

Chạy ngày 2026-12-02 trên máy macOS, daemon Paseo **0.18.2** ở home cô lập (cổng 6790, relay tắt), SDK `@getpaseo/client` 0.18.2, Node 26.13.

Agent dùng để thử:

| Agent | Model | Tình trạng |
| --- | --- | --- |
| Claude Code 2.1.317 | `claude-haiku-5-5` | Chạy đủ bảy thử nghiệm |
| Pi 1.7.0 | `nvidia/minimaxai/minimax-m3.1-flash` | Chạy đủ bảy thử nghiệm |

Mỗi thử nghiệm chỉ chạy một lần cho mỗi agent. Kết quả "đạt" nghĩa là quan sát được một lần, chưa phải bằng chứng thống kê; G1 phải đưa các ca này vào bộ kiểm thử hợp đồng chạy lặp lại.

## Bảng kết quả

| # | Câu hỏi | Claude | Pi |
| --- | --- | --- | --- |
| 1 | SDK kết nối, tạo agent, nhận câu trả lời | Đạt | Đạt |
| 2 | MCP riêng kèm token, server nhận đúng agent gọi | Đạt | Đạt |
| 3a | `queue` từ tiến trình ngoài không cắt lượt đang chạy | Đạt | Đạt |
| 3b | Gửi lại cùng `messageId` không giao trùng | Đạt | Đạt |
| 3c | `steer` chèn vào lượt đang chạy, không huỷ lượt | Đạt | Đạt |
| 3d | `interrupt` huỷ lượt và mở lượt mới | Đạt (1,0 giây) | Đạt (1,6 giây) |
| 4a | Có sự kiện kết thúc lượt với lượt rất ngắn | Đạt một phần | Đạt một phần |
| 4b | Lấy lại văn bản cuối bằng `timeline.refetch` | Đạt | Đạt |
| 4c | Gửi tin vào phiên rảnh mở lượt mới | Đạt | Đạt |
| 5 | Dừng agent qua bốn kênh | Đạt cả bốn | Đạt cả bốn |
| 6 | Tạo worktree qua SDK, archive | Đạt, có bẫy | (không phụ thuộc agent) |
| 7a | Client tự nối lại sau khi restart daemon | Đạt | Đạt |
| 7b | Phiên resume được và còn nhớ ngữ cảnh | Đạt | Đạt |
| 7c | Lượt đang chạy sống qua restart | **Không** | **Không** |
| 7d | Tin đang xếp hàng sống qua restart | **Không (mất)** | **Không** (được ghi vào timeline nhưng agent không bao giờ xử lý) |

## Chi tiết từng thử nghiệm

### TN1. Kết nối và tạo agent

- `createPaseoClient` kết nối `ws://127.0.0.1:6790/ws` và `agents.create` trả về trong 0,2–1 giây; agent ở trạng thái `running` ngay.
- Mỗi lần `agents.create` không có `parent` tạo ra **một workspace mới**, kể cả khi cùng `cwd`.
- Lỗi phía provider (sai key, sai model) hiện ra rõ: `waitForFinish` trả `status: "error"` kèm thông điệp gốc.
- Một model Pi không phản hồi làm `waitForFinish` trả `status: "timeout"` sau đúng thời hạn; agent vẫn `running`. Tropero phải tự đặt hạn chờ.

### TN2. MCP riêng và nhận diện

- Dạng cấu hình đã chạy: `mcpServers: { tropero: { type: "http", url: "http://127.0.0.1:<cổng>/mcp/<token>" } }`. Paseo còn nhận `stdio` và `sse`.
- Server thấy đúng token của từng agent; agent trả lại đúng chuỗi mà chỉ server mới sinh được.
- `toolPolicy.preapproved` (duyệt trước một tool MCP) chạy với Claude. Với Pi thì **bị từ chối ngay lúc tạo** với lỗi rõ: provider `pi` không duyệt trước được tool MCP. Bỏ trường này thì Pi gọi tool không cần hỏi.
- Không duyệt trước thì Claude xin quyền; `agent.pendingPermissions` và `agent.respondToPermission` xử lý được từ SDK. Tên tool phía Claude là `mcp__tropero__whoami`.

### TN3. Xếp hàng, khử trùng, steer, ngắt

- `queue`: lượt đang chạy kết thúc tự nhiên (tool 20 giây chạy hết), sau đó tin xếp hàng mới được giao.
- Claude giao hai tin xếp hàng thành hai lượt riêng; Pi gộp cả hai vào một lượt.
- Gửi lại cùng `messageId`: trong timeline chỉ có một bản. **Lệnh `send` lần hai treo cho tới khi tin gốc được giao** (28 giây trong lần thử trên Pi), trong khi lệnh đầu trả về sau 4 mili giây.
- `steer`: không có `turn_canceled`, tool chạy hết, câu trả lời cuối có phần được steer.
- `interrupt`: có `turn_canceled`, lượt mới trả lời sau 1,0–1,6 giây, lượt cũ không kịp hoàn tất.
- Văn bản trợ lý đến theo từng mẩu nhỏ trong sự kiện `timeline`; phải ghép lại hoặc dùng `refetch`.

### TN4. Sự kiện lượt và quan hệ cha–con

- Đăng ký timeline ngay sau khi `create` trả về vẫn **lỡ `turn_started`** của lượt đầu trên cả hai agent (bắt được `turn_completed`). Lượt ngắn hơn nữa có thể lỡ cả hai.
- Cách bù đã chạy được: `waitForFinish()` trả `lastMessage`, và `timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true })` trả trọn lượt cuối.
- `agents.list({ subscribe: {} })` cộng `agents.subscribe` cho chuỗi trạng thái của mọi agent (`initializing → idle → running → idle …`) mà không cần đăng ký từng timeline.
- `turn_completed` của Claude mang `usage` (token, chi phí cộng dồn của phiên, mức dùng context). Của Pi thì không; `agent.lastUsage` của Pi có mức dùng context nhưng chi phí bằng 0 với model này.
- Agent con tạo bằng SDK có `parent`: vào **cùng workspace** với cha, mang nhãn `paseo.parent-agent-id`.
- **Cha không tự nhận thông báo khi con xong** (chờ 15 giây, không có lượt hay tin mới). Tropero tự báo cáo, không lo trùng với Paseo.

### TN5. Dừng agent

Đều thử trên agent đang kẹt trong một lời gọi tool 90 giây.

| Kênh | Kết quả | Agent sau đó |
| --- | --- | --- |
| CLI `paseo stop <id>` | Huỷ lượt sau khoảng 2 giây | `idle`, dùng tiếp được |
| Tool `cancel_agent` qua cổng MCP của daemon | Huỷ lượt sau 1,5–1,7 giây | `idle` |
| Tool `kill_agent` qua cổng MCP của daemon | Thành công | `closed`, vẫn nằm trong danh sách |
| SDK `agent.archive()` | Huỷ lượt sau 3–4 giây | `closed`, có `archivedAt`, khỏi danh sách mặc định, bớt một tiến trình con |
| CLI `paseo delete <id>` | Xoá hẳn | Không còn |

- Cổng MCP của daemon nằm ở `http://<daemon>/mcp/agents`, không cần xác thực trên localhost, có 43 tool.
- SDK công khai không có lệnh "chỉ huỷ lượt"; muốn huỷ mà giữ agent thì dùng CLI `stop` hoặc tool `cancel_agent`.

### TN6. Worktree

- `workspaces.create({ source: { kind: "worktree", cwd, action: "branch-off", refName: "main", branchName } })` tạo worktree ở `<home Paseo>/worktrees/<id>/<slug>` và checkout đúng branch mới.
- `workspaces.archive(id)`: thư mục worktree bị xoá, mục worktree của Git bị gỡ, **branch được giữ** cùng các commit.
- **Thay đổi chưa commit bị xoá theo, không có lỗi hay cảnh báo.** Tropero phải tự kiểm `git status` sạch trước khi archive một workspace worktree.

### TN7. Restart daemon giữa lượt

- `paseo daemon restart` mất khoảng 14 giây. Client SDK chuyển `connected → disconnected → connected` và dùng tiếp được, không cần tạo client mới.
- Sau restart mọi agent ở trạng thái `closed` và vẫn nằm trong danh sách.
- Lượt đang chạy **chết lặng lẽ**: không có `turn_canceled` hay `turn_failed`, không tự chạy lại. Pi ghi `lastError` (tiến trình RPC thoát); Claude không ghi gì.
- Phiên rảnh resume được khi nhận tin mới và còn nhớ nội dung trước restart, trên cả hai agent.
- Tin đang xếp hàng lúc restart: với Claude **mất hẳn** (không bao giờ xuất hiện trong timeline); với Pi nó được ghi vào timeline nhưng agent không bao giờ xử lý (xem phần bổ sung bên dưới). Thư mục `agent-queues` mà tài liệu nhắc tới không xuất hiện trên đĩa.

## Bổ sung khi làm giai đoạn 1

Đo thêm ngày 2026-12-02 trong lúc viết lớp tiếp hợp và hộp thư đi, trên cùng daemon 0.18.2. Mỗi điểm quan sát ít nhất hai lần.

- **Gửi lại cùng `messageId` sau restart bị bỏ qua lặng lẽ**, trên cả Claude và Pi: `send` trả về ngay trong vài mili giây, nhưng tin không bao giờ tới, kể cả khi tin gốc đã mất. Tin với `messageId` mới thì tới bình thường.
- **Pi ghi tin đang xếp hàng vào timeline lúc restart nhưng không bao giờ xử lý nó.** Mục đó có `turnId` rỗng; lượt kế tiếp chỉ trả lời tin mới.
- **Các mục của lượt bị giết mất `turnId`.** Trong lúc chạy bình thường, mọi mục user (kể cả tin steer) đều mang `turnId` của lượt đã nhận nó. Tin đang xếp hàng không xuất hiện trong timeline cho tới khi lượt của nó bắt đầu.
- **Pi và Claude báo lượt bị giết theo hai cách khác nhau.** Pi phát `turn_failed` ("Pi RPC process exited…") rồi phiên chuyển `error` và `closed`. Claude không phát sự kiện lượt nào, phiên chuyển thẳng từ `running` sang `closed`.
- **Sự kiện lúc daemon tắt tới trước khi kết nối đứt.** Lệnh restart mất khoảng 14 giây, nhưng kết nối chỉ gián đoạn khoảng 1,4 giây.
- **`GET /api/status` trả về phiên bản daemon** (`"version": "0.18.2"`); SDK công khai không lộ thông tin này.
- **Đọc lịch sử một phiên `closed` có thể đưa nó về `idle`**, nên không dựa được vào trạng thái `closed` để nhận biết lượt bị mất sau khi đã đọc transcript.

## Hệ quả cho thiết kế

1. **Sổ cái của tropero là nguồn sự thật duy nhất về tin nhắn.** Hàng đợi của Paseo không bền qua restart như tài liệu mô tả. Sau mỗi lần nối lại, tropero phải đối chiếu timeline của người nhận rồi gửi lại tin chưa có biên nhận.
2. **Biên nhận là một mục user chứa dấu của tin và có `turnId`**, không phải việc `send` trả về, và cũng không phải việc tin chỉ xuất hiện trong timeline.
3. **Mỗi lần gửi lại dùng một `messageId` mới**; việc khử trùng dựa vào dấu trong nội dung tin.
4. **Không chờ đồng bộ lệnh gửi lại.** Gửi lại cùng `messageId` có thể treo rất lâu; mọi lệnh gửi cần hạn chờ riêng.
5. **Trạng thái `lost` là bắt buộc.** Agent đang `running` trước restart mà sau đó `closed` không kèm sự kiện kết thúc lượt thì phân công của nó coi như mất, phải báo chủ.
6. **Không dựa vào sự kiện để biết lượt đầu.** Luôn kết hợp sự kiện với `refetch` sau khi tạo agent và sau khi nối lại.
7. **Dừng agent:** `archive()` cho dừng hẳn; tool `cancel_agent` qua cổng MCP của daemon cho huỷ lượt mà giữ agent.
8. **Trước khi archive worktree phải kiểm sạch**, nếu không sẽ mất việc chưa commit.
9. **Duyệt trước tool MCP là tuỳ agent.** Claude cần `toolPolicy.preapproved` cho từng tool của tropero; Pi phải bỏ trường này.
10. **Usage:** cộng dồn từ `turn_completed.usage` khi có, nếu không thì đọc `lastUsage` sau mỗi lượt.

## Chưa thử

- Lời gọi tool chặn lâu hơn 90 giây, nên quyết định làm `await_owner` kiểu phiếu vẫn dựa trên suy luận.
- Giới hạn 100 tin mỗi hàng đợi.
- Công tắc `daemon.tools.groups.orchestration`.
- Giới hạn tool gốc của Pi cho chế độ orchestrate.
- SDK bản mới hơn với daemon 0.18.2 (hiện hai bên cùng phiên bản).
- Phiên `closed` do dọn runtime sau một giờ rảnh (mới thử `closed` do restart).

## Chạy lại

```bash
cd spikes/g0 && npm install
./node_modules/.bin/paseo daemon start --home ../../.g0/home
node mcp-server.mjs &
node tn1-create.mjs && node tn2-mcp.mjs && node tn3-messaging.mjs claude
```

Các script `tn4` tới `tn7` nhận tên agent (`claude` hoặc `pi`) làm tham số. Kết quả thô nằm trong `out-*.json` và `ev-*.jsonl`, không đưa vào Git vì có chứa địa chỉ endpoint riêng trong thông báo lỗi. Tắt daemon bằng `./node_modules/.bin/paseo daemon stop --home ../../.g0/home`.

## Bổ sung khi làm giai đoạn 3

Đo ngày 2026-12-02 trên daemon 0.18.2, trong lúc chạy bộ kiểm thử uỷ quyền.

- **`turnId` chỉ nằm trong bộ nhớ của daemon.** Sau khi daemon khởi động lại, và cả sau khi một agent bị `archive`, mọi mục trong timeline của nó đều không còn `turnId`, kể cả mục của các lượt đã hoàn tất. Kết luận cũ "mục của lượt bị giết mất `turnId`" đúng nhưng chưa đủ.
- **Prompt đầu của phiên tạo kèm `parent` không phải `user_message`.** Paseo ghi nó thành một `tool_call` tên `agent_message`, nội dung nằm ở `item.agentMessage.text`, người gửi là agent cha.
- **Allowlist tool gốc của Claude đi qua được Paseo.** `config.options.extraArgs = { tools: "Read,Glob,Grep", "strict-mcp-config": null }` cho ra đúng ba tool đó và không còn tool MCP nào kế thừa từ máy. Không có hai cờ này, một phiên Claude trên máy này mang khoảng 95 tool MCP của người dùng.
- **`modeId: "bypassPermissions"` chạy được**: Bash chạy mà không có yêu cầu quyền nào.
- **Pi chỉ khai báo đúng 4 tool** (`read`, `bash`, `edit`, `write`) dù máy có cài extension riêng.
- **Model Pi:** `pi/zai/glm-5.3-flash` trả lời bình thường; `pi/nvidia/z-ai/glm-5.3-flash` treo quá 90 giây ở lần thử duy nhất.

- **Claude tự đẩy lệnh ra nền rồi kết thúc lượt.** Được giao chạy `sleep 25` rồi trả một từ, worker Claude chạy lệnh ở nền và dừng lượt với câu "đang chờ lệnh chạy xong"; lượt đó là lượt duy nhất nên câu ấy thành kết quả. Đặt biến môi trường `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` qua `env` của Paseo thì lệnh chạy ở tiền cảnh và kết quả đúng (hai lần chạy liên tiếp).

## Bổ sung khi làm giai đoạn 4

Đo ngày 2026-12-02 với Claude Code 2.1.317 và Pi 1.7.0 trên macOS, trực tiếp và qua daemon Paseo 0.18.2.

### Room: thư mục cấu hình riêng cho agent

- **Claude Code cất đăng nhập theo thư mục cấu hình.** Trên macOS, mục Keychain tên `Claude Code-credentials`; khi đặt `CLAUDE_CONFIG_DIR` thì tên có thêm hậu tố là 8 ký tự đầu của SHA-256 đường dẫn thư mục. Vì vậy một thư mục cấu hình mới luôn ở trạng thái "Not logged in" dù máy đã đăng nhập. Tài liệu của Claude Code cũng nói mỗi thư mục cấu hình cần `/login` riêng.
- **`CLAUDE_SECURESTORAGE_CONFIG_DIR=""` làm Claude Code đọc đăng nhập mặc định của máy** trong khi mọi cấu hình khác vẫn lấy từ `CLAUDE_CONFIG_DIR`. Biến này không có trong tài liệu; tìm thấy khi đọc chương trình và đã chạy được trực tiếp lẫn qua Paseo. Chưa thử trên Linux.
- **`claude auth status` trả JSON có trường `loggedIn`** trong khoảng 0,17 giây; `claude auth login` và `claude auth logout` chạy được với `CLAUDE_CONFIG_DIR` trỏ vào room.
- **`CLAUDE_CONFIG_DIR` chưa đủ để chặn `CLAUDE.md` của người dùng.** Claude Code đọc `.claude/CLAUDE.md` của mọi thư mục cha của dự án; dự án nằm dưới thư mục nhà thì `~/.claude/CLAUDE.md` và `~/.claude/rules/` vẫn lọt vào. Thêm `claudeMdExcludes: ["<thư mục ~/.claude>/**"]` qua cờ `--settings` (đi bằng `options.extraArgs` của Paseo) thì hết: agent được hỏi "chỉ dẫn nào đang áp cho bạn" trả lời không có, và khi room có `CLAUDE.md` riêng thì chỉ thấy đúng file đó.
- **Paseo lấy thư mục cấu hình của Claude và thư mục agent của Pi từ biến môi trường lúc tạo agent**, lưu các biến đó **dạng văn bản thuần** trong kho agent của nó và dùng lại khi resume. Hệ quả: chỉ đường dẫn và cờ được đi qua biến môi trường, không bao giờ là token hay khoá.
- **Pi:** `PI_CODING_AGENT_DIR` đổi toàn bộ thư mục agent (`settings.json`, `auth.json`, `models.json`, extension, skill, `AGENTS.md`, phiên). Kho đăng nhập của Pi chấp nhận `auth.json` là symlink và ghi tại chỗ. Trong room, `pi list` báo không có gói nào, dù thư mục agent của người dùng có cài extension.
- **Room không rỗng hẳn.** Sau một phiên, room Claude có `.claude.json`, `projects/`, `sessions/`, và `plugins/`, `skills/` do tài khoản đồng bộ về. Room Pi có `sessions/` và `models-store.json`.

### Điều khoản và cách đăng nhập của Claude

Đọc tài liệu Claude Code (mục authentication, settings, legal and compliance) ngày 2026-12-02. Đây là tóm tắt để ra quyết định, không phải tư vấn pháp lý.

- Thứ tự Claude Code chọn thông tin đăng nhập: Bedrock hoặc Vertex, `ANTHROPIC_AUTH_TOKEN`, `ANTHROPIC_API_KEY`, `apiKeyHelper`, `CLAUDE_CODE_OAUTH_TOKEN`, rồi mới tới đăng nhập `/login`. `claude setup-token` cấp một token dùng một năm cho môi trường không có trình duyệt.
- Trang legal and compliance: đăng nhập bằng tài khoản Claude là để dùng Claude Code và ứng dụng chính chủ. Bên thứ ba không được mời người dùng đăng nhập Claude.ai trong sản phẩm của mình, không được chuyển yêu cầu qua thông tin đăng nhập gói thuê bao, không được thu hay giữ token. Trang đó nói rõ điều này không cấm người dùng tự đăng nhập bản Claude Code nguyên gốc bằng gói của mình.
- Tropero chạy đúng chương trình `claude` nguyên gốc trên máy của người dùng, không tự gọi API của Anthropic, không đọc Keychain, không giữ token. Việc đặt `CLAUDE_CODE_OAUTH_TOKEN` vào biến môi trường của agent bị loại, vì Paseo sẽ lưu token đó dạng văn bản thuần.
- Chưa đọc: chính sách sử dụng (AUP) và điều khoản thương mại bản đầy đủ.

### Hỏi–đáp và điều khiển trên agent thật

- **Agent con gọi được tool MCP của tropero trên cả Claude và Pi**: `await_owner` trả về ngay, agent kết thúc lượt, phiên ở `idle` và không bị archive.
- **Trả lời bằng một tin `queue` mở lượt mới trên cùng phiên**, agent nhớ việc cũ và trả đúng từ trong câu trả lời. Chạy được cả khi tropero bị `SIGKILL` rồi mở lại trong lúc agent chờ.
- **`steer`** tới giữa lúc agent chạy `sleep 40`: cả hai agent đổi câu trả lời cuối theo chỉ dẫn, không tạo lượt thứ hai có kết quả riêng.
- **`interrupt`** giữa `sleep 150`: kết quả của nhiệm vụ mới về trước khi lệnh cũ kịp xong; 165 giây sau vẫn chỉ có một kết quả và không thấy từ của nhiệm vụ cũ.
- **`archive` giữa `sleep 240`** (đường của `stop_agent`): agent biến khỏi host, không có tin kết quả nào tới chủ.
