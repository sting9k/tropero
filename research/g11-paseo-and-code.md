# G11: connected hosts và trigger từ ngoài của Paseo 0.18.2, và chỗ chúng chạm mã tropero

Ngày: 2026-12-03

Ghi chú nghiên cứu cho G11 (liên máy và trigger từ ngoài). Chỉ nêu sự thật và phương án kèm chi phí, không chốt thiết kế.

Quy ước nhãn: **[SRC]** đọc trong mã nguồn (đường dẫn kèm dòng hoặc hàm); **[DOC]** đọc trong tài liệu (có URL); **[ĐO]** tôi đã chạy một lệnh chỉ đọc và thấy kết quả; **[SUY LUẬN]** suy ra, chưa kiểm bằng chạy thật; "chưa xem" là không tới được nguồn, không đoán.

Viết tắt đường dẫn, đều nằm trong `node_modules/@getpaseo/`: `PS/` = `server/dist/server/server/`, `PC/` = `client/dist/`, `PP/` = `protocol/dist/`, `PCLI/` = `cli/dist/chunks/`. Đường dẫn tropero tính từ gốc repo.

Bối cảnh và giới hạn:

- Bản đã cài: `cli`, `client`, `highlight`, `plugin`, `protocol`, `relay`, `server` đều là 0.18.2 [ĐO: `node -e` đọc `package.json`].
- `@getpaseo/hub` không được cài [ĐO: `ls node_modules/@getpaseo/`], nên mã Hub là **chưa xem**. Điều về Hub dưới đây là [DOC], hoặc [SRC] ở phía daemon.
- Không daemon nào được khởi động hay được gọi. Mọi lệnh hai daemon trong ghi chú này **chưa chạy**.
- Ghi chú chị em `research/g11-delivery-and-triggers.md` chưa tồn tại lúc viết [ĐO: `ls research/`], nên **chưa xem**.
- Nội dung web nói với agent:
  - `https://paseo.sh/docs/mcp.md` có một đoạn hướng dẫn điều phối viết cho agent đọc. Tôi coi nó là tài liệu về hành vi của Paseo, không làm theo.
  - `https://paseo.sh/docs/hub/triggers/github.md` có các khối `prompt:` mẫu cho agent được trigger mở. Đó là cấu hình ví dụ, không phải chỉ dẫn cho tôi.
  - Các trang khác không có lời nói với agent.

## 0. Tóm tắt

1. **`hosts.client(serverId)` mở cả một phiên daemon trên B, không chỉ "API công khai".** Phiên đó có quyền owner, giao với quyền người gọi.
   - `PaseoApi` công khai không có plugin RPC và không có kênh tuỳ ý.
   - `DaemonClient` nội bộ chạy qua cùng route thì có `invokePluginRpc` và `cancelAgent`, và tôi không thấy chỗ nào chặn plugin RPC trên phiên routed [SRC + SUY LUẬN].
   - Câu "connected hosts chỉ chở API Paseo" của `research/paseo-g6-g12.md` chỉ đúng ở lớp API công khai.
2. **Một chặng, và một chiều.** A đăng ký B thì A gọi được B; B muốn gọi A phải tự đăng ký A [SRC + SUY LUẬN]. Hai Lead trả lời nhau cần hai đăng ký. Chặng thứ hai bị từ chối với `unsupported_capability` [SRC].
3. **Mất link thì mọi RPC đang bay bị từ chối với `DAEMON_CONNECTION_LOST` (kèm `serverId`).**
   - Chính Paseo xếp lỗi này là "mơ hồ" khi gửi prompt sang host khác: tin có thể đã tới [SRC].
   - Route tự mở lại, độ trễ 1,5 s nhân đôi tới 30 s.
   - Subscription được khôi phục và phát `subscription_restored`, nhưng lịch sử có thể hụt, phải `refetch()` [SRC].
4. **Paseo có biên nhận bền cho `send` theo `(agentId, messageId)` ở `$PASEO_HOME/agent-requests/`.**
   - Gửi lại cùng id khi biên nhận còn `pending` thì nhận `agent_request_outcome_unknown`; không thấy cơ chế dọn [SRC].
   - tropero đổi id mỗi lần thử (`msg_X.N`), nên lớp chống trùng này không giúp lần gửi lại. Biên nhận thật vẫn là dấu `<tropero-message id="…"/>` trong transcript [SRC].
5. **Phiên mà tropero A tạo trên B mang cấu hình MCP `http://127.0.0.1:<port>/mcp` của A.** Trên máy B, địa chỉ đó là tropero B hoặc không gì cả [SRC + SUY LUẬN]. Trong bài thử hai daemon trên một máy, `127.0.0.1` lại trỏ đúng tropero A, nên bài thử **che** lỗi này.
6. **Mã tropero giả định đúng một host ở nhiều tầng** [SRC + SUY LUẬN]:
   - `sessions.host` là tên adapter (`"paseo"`), không phải danh tính daemon; có ràng buộc `UNIQUE(host, host_session_id)`.
   - `handle` chỉ duy nhất trong một sổ cái.
   - `mail.sender_id REFERENCES sessions(id)`, nên thư từ máy khác không có hàng người gửi để trỏ tới.
   - Outbox hoãn mọi thứ theo một cờ `isConnected()` duy nhất.
   - `toSession` bỏ qua `paseo.parent-server-id`.
   - `translate()` xếp `host_offline` vào `internal_failure`.
7. **Kênh điều khiển tropero chỉ nghe trên `127.0.0.1`, xác thực bằng một admin token trong `daemon.json` (0600).** Không có đường nào cho tropero máy khác gọi vào nếu không có đường hầm [SRC]. Mọi tiến trình cùng user hệ điều hành đều đọc được token, kể cả agent có shell [SUY LUẬN].
8. **Webhook của Paseo chỉ có qua Hub.** Daemon không có route HTTP nhận webhook [SRC]. Hub giữ endpoint, bên gửi giữ bí mật `whsec_` [DOC], đúng như ghi chú trước. Hệ quả: dòng ROADMAP "Bí mật của webhook chỉ nằm ở daemon tropero" chỉ đúng khi tropero tự nhận webhook, hoặc khi tropero là bên gửi vào Hub [SUY LUẬN].
9. **Hub tự host được trên máy (`npx @getpaseo/hub`, cổng 3000) [DOC], nhưng agent do Hub mở thì daemon tạo trực tiếp (owner `{kind:"daemon", …}`), không qua tropero** [SRC]. Agent đó không có nhãn `tropero.op`, không có ghế, không có hàng trong sổ cái. Reconciler và `findStrangers` đều không báo nó [SRC].
10. **Hub có sẵn trigger GitHub** (`github.issue_created`; `from_users` bắt buộc; lọc theo `repo`, `label`) [DOC], nhưng thứ nó mở là agent Paseo, không phải Manager tropero. Muốn "issue mới → Manager" phải có cầu nối gọi `tropero manager … "<prompt>"`. Prompt đó thành lời người dùng của ghế, và `openSeat` không kiểm độ tin cậy [SRC].
11. **Không có Hub thì daemon chỉ có schedule:** prompt cố định, nhịp `every` hoặc `cron`, cần `automation.manage`, không có payload từ ngoài [SRC]. Khi daemon offline, Hub giữ run và thử lại tới `max_runtime`; gửi lại sự kiện có thể sinh run trùng [DOC].
12. **Hai daemon trên một máy làm được theo mã.** Mỗi home có `server-id` riêng; có kiểm `self_host` và `duplicate_host`; Host header dạng IP được nhận mặc định; `connectedHosts` luôn bật. Cả hai báo cùng nhãn (tên máy), nên phải khoá theo `serverId` [SRC].

## 1. Connected hosts trong Paseo 0.18.2

### Nguồn

- Client:
  - [SRC] `PC/hosts/index.js`: `client(serverId)` ở dòng 161–215; `createHostChannelTransport` ở dòng 55–120; kiểu ở `PC/hosts/index.d.ts`.
  - [SRC] `PC/daemon-client-core.js`: hằng số ở dòng 185–187; `DaemonConnectionError` ở dòng 138; `requireConnectedHosts` ở dòng 851; các hàm route/link ở dòng 904–965; `scheduleReconnect` ở khoảng dòng 5729–5773.
  - [SRC] `PC/index.d.ts`: `PaseoApi`; `PaseoAgentHandle` với `address: AgentAddress` (dòng 328); ghi chú `subscription_restored` (dòng 290).
  - [SRC] `PP/addresses.d.ts`: `AgentAddress {serverId, agentId}`, "Agent identity is qualified by its daemon".
  - [SRC] `PC/node/index.js`: `createHostClient(connection)`, có đường hầm SSH.
- Server:
  - [SRC] `PS/connected-hosts/index.js` (`ConnectedHosts`): `load` ở dòng 37; `persist` ở dòng 70–71; `start`/`accept` ở dòng 205–244; giới hạn route ở dòng 331; đóng route khi lỗi ở dòng 374–406; lỗi dừng hẳn ở dòng 488–491.
  - [SRC] `PS/connected-hosts/session.js`: một chặng ở dòng 43; 32 phiên mỗi nguồn gọi ở dòng 156.
  - [SRC] `PS/connected-hosts/link.js` (`DaemonLinkEndpoint`): một chặng ở dòng 85.
  - [SRC] `PS/websocket-server.js`: `MessageReceipts` ở dòng 429; `ConnectedHosts` ở dòng 452; `handleHello` ở dòng 1272–1352; `buildServerInfoStatusPayload` ở khoảng dòng 1491; `hostLink` ở dòng 2142.
  - [SRC] `PS/session.js`: `isRouted()` ở dòng 242, chỉ được dùng ở dòng 7839.
  - [SRC] Quyền: `PS/session-admission-auth.js`, `PS/authorization/operation-permissions.js`.
  - [SRC] `PS/hostnames.js`: Host header được nhận.
- Giao thức và CLI:
  - [SRC] `PP/hosts.js` (schema); `PP/host-target.js` (`parseHostTarget`).
  - [SRC] `PCLI/host-KYMYRPUK.js` (lệnh `paseo host`); `PCLI/chunk-ZYJWZL5K.js` (cờ `--port`/`--listen` đã bỏ); `PCLI/chunk-L6Z5Z7DB.js` (`TARGET_AMBIGUOUS`).
- Tài liệu:
  - [DOC] `https://paseo.sh/docs/cli.md`: mục host và daemon.
  - [DOC] `https://paseo.sh/docs/connectivity.md`: SSH, relay, mật khẩu. Trang này không nói gì về connected hosts hay về việc nối lại.

### Ý chính

**1.1 API thật.**

- `client.hosts` là `PaseoHostActions`: `list`, `observe`, `add(HostAdd)`, `update(registrationId, HostUpdate)`, `remove`, `client(serverId): Promise<PaseoApi>` [SRC `PC/hosts/index.d.ts`].
- `client(serverId)` [SRC `PC/hosts/index.js:161–215`]:
  1. Gọi `origin.requireConnectedHosts()`, có thể ném `host_offline` ("The managing daemon is offline") hoặc `unsupported_capability` [SRC `daemon-client-core.js:851`].
  2. Nếu `serverId` là của chính origin thì trả api trên origin.
  3. Nếu không, tạo một `scopeId = safeRandomId()`, gọi `origin.openHostRoute(serverId, scopeId)`.
  4. Dựng `new DaemonClient({url:"ws://routed-host/ws", clientId: scopeId, transportFactory: createHostChannelTransport(origin, serverId, scopeId, routeId), reconnect:{enabled:false}})`.
  5. Sau khi `connect()` xong thì `setReconnectEnabled(true)`.

  Hỏng ở bước nào thì ném lỗi có `code` (mặc định `host_offline`) và `serverId`.
- `PaseoApi` = `{hosts, dispose, observeEvents, terminals, workspaces, projects, agents, providers, config}`: không có plugin RPC, không có `cancel`, không có kênh chở dữ liệu tuỳ ý [SRC `PC/index.d.ts`].
- Danh tính agent trong Paseo là `AgentAddress {serverId, agentId}`; mỗi `PaseoAgentHandle` có `address` [SRC].

**1.2 Ghép nối: lệnh, file, token.**

- CLI [SRC `PCLI/host-KYMYRPUK.js`]:
  - `paseo host ls|add <connection> [--label] [--meta k=v]`
  - `paseo host update <id> [--label --connection --replace-identity --meta --remove-meta]`
  - `paseo host inspect|enable|disable|rm`

  Mỗi lệnh nhận `--host` hoặc `--home`; dùng cả hai thì báo `TARGET_AMBIGUOUS` [SRC].
- Tài liệu [DOC cli.md]:
  - Ví dụ: `paseo --host localhost:6767 host add 'ssh://deploy@build-box' --label build-box --meta team=infra`.
  - "Unreachable targets remain saved and retry automatically."
  - `rm` chỉ gỡ kết nối đã lưu.
  - "Replacing a connection keeps the pinned daemon identity."
- Chuỗi `connection` được nhận [SRC `PP/host-target.js`]:
  - `ssh://` (có thể kèm `?password=`)
  - `relay://` hoặc link ghép nối `#connect=`
  - `unix://`, `pipe://` hoặc đường dẫn socket tuyệt đối
  - `tcp://host:port?password=…&ssl=true` (userinfo bị từ chối)
  - `ws(s)://…?password=`
  - `host:port` trần, hoặc chỉ một cổng (hiểu là `127.0.0.1:port`)
- SSH [DOC connectivity.md]: SSH "does not install, start, or configure Paseo on the remote host"; chỉ xác thực bằng khoá; daemon phía xa mặc định ở `127.0.0.1:6767`, đổi bằng `?daemonPort=`.
- Lưu trữ [SRC `PS/connected-hosts/index.js:37,70–71`]:
  - Đăng ký nằm ở `$PASEO_HOME/hosts.json`, ghi qua file tạm với `mode 0o600`.
  - Tối đa 128 đăng ký; cùng `sourceKey` mà khác nội dung thì báo `source_conflict`; mỗi đăng ký có `registrationId` dạng `hst_<uuid>`.
  - Chuỗi connection, kể cả `?password=`, được lưu nguyên [SUY LUẬN từ SRC: hàng đăng ký giữ trường connection].
- Danh tính daemon [SRC]:
  - `serverId` đọc từ `$PASEO_HOME/server-id`, ghi đè được bằng `PASEO_SERVER_ID`.
  - A ghim `serverId` của B lúc chấp nhận kết nối. Lệch thì báo `server_id_mismatch` (`index.js:224`). Lỗi này không tự thử lại; phải `host update --replace-identity`.
- Xác thực [SRC `PS/session-admission-auth.js`]:
  - Việc nhận phiên là nhị phân. Daemon không đặt mật khẩu thì mọi client tới được cổng đều là owner với `OWNER_PERMISSIONS`. Có mật khẩu thì đúng mật khẩu, hoặc credential cục bộ, cũng thành owner.
  - Không có token riêng cho từng host. "Token" của link là mật khẩu daemon B nằm trong chuỗi connection.
- Không cần cờ cấu hình nào: `server_info` luôn báo `features.connectedHosts: true` và `hostMultiplexing: true` [SRC `websocket-server.js` khoảng dòng 1491].

**1.3 Kết nối được dựng thế nào** [SRC `PS/connected-hosts/index.js:205–244`].

- `start(row)` nối tới B với `clientId host-link-${self.serverId}-${registrationId}`, `connectTimeoutMs 10000`.
- `accept()` kiểm lần lượt: `serverId` có khớp (`server_id_mismatch`), có phải chính mình (`self_host`), có trùng đăng ký khác (`duplicate_host`), B có tính năng `connectedHosts` và `hostMultiplexing`. Qua hết thì `status` thành `online`.
- Lỗi dừng hẳn, không thử lại: `server_id_mismatch`, `self_host`, `duplicate_host`, `authentication_failed` (dòng 488–491). Lỗi khác thử lại sau 1,5 s·2^n, tối đa 30 s.
- Link rơi thì A đóng mọi route của đăng ký đó, đặt `status` thành `offline` kèm `nextRetryAt`.
- `openRoute`:
  - Đăng ký phải tồn tại (nếu không: `host_unknown`), đang bật (`host_disabled`) và `online`. Tối đa 128 route (dòng 331). Bắt tay có hạn 15 s.
  - Lời chào gửi sang B được viết lại: `clientId: route-sha256([self.serverId, sourceId, originSessionId, scopeId])`, `routed: true`, `producer {serverId, sourceId}`, `sessionPermissions: input.permissions`, `auth: undefined`.
  - A kiểm lại `serverId` trong `server_info` của B.
- Trên B, `handleHello` [SRC `websocket-server.js:1272–1352`]: lọc quyền theo `message.sessionPermissions`, gọi `setRouted`, gán nguồn `route:principal:producer.serverId:sourceId`. Phiên có vòng đời "reconnectable", khoá theo principal và clientId.

**1.4 Giới hạn một chặng** [SRC].

- `ConnectedHostSession`: khi `this.routed()` đúng, mọi tin `hosts.route.*` nhận `HostError("unsupported_capability", "Connected hosts support one hop. Connect to the managing daemon to select a host.")` (`session.js:43`).
- `DaemonLinkEndpoint` từ chối `hosts.link.open` khi phiên cha là routed (`link.js:85`).
- `isRouted()` chỉ được dùng ở chỗ tạo `ConnectedHostSession` (`PS/session.js:7839`). Tôi không thấy hạn chế routed nào khác, nên plugin RPC không bị chặn vì cờ routed [SUY LUẬN từ chỗ vắng mặt].
- Chiều: đăng ký ở A, link do A mở. Không có mã nào cho B mở route ngược về A qua link đó; B muốn gọi A phải tự `host add` A [SUY LUẬN từ SRC].

**1.5 Quyền** [SRC `PS/authorization/operation-permissions.js`].

| Phép | Quyền cần |
| --- | --- |
| `hosts.list` | `daemon.read` |
| `hosts.add`, `hosts.update`, `hosts.remove` | `tunnel.manage`; chỉ đăng ký gốc hoặc `access.manage` mới sửa hay gỡ được |
| `hosts.link.*`, `hosts.route.*` | không cần quyền riêng |
| `plugin.rpc.invoke` | `daemon.manage` |
| `schedule/*`, `loop/*` | `automation.manage` |
| `agent.timeline.append`, `agent.metadata.update` | `workspace.write` |
| `hub.execution.*` | `hub.execute` |

Quyền trên B là phần giao của quyền link được nhận với `sessionPermissions` của người gọi. Lời chào chỉ thu hẹp được, không nới được [SRC `link.js`, `handleHello`].

**1.6 Giới hạn tài nguyên** [SRC].

| Phạm vi | Giới hạn | Lỗi khi vượt |
| --- | --- | --- |
| Đăng ký mỗi daemon | 128 | |
| Route mỗi đăng ký | 128 | |
| Phiên routed mỗi nguồn gọi | 32 | "Too many routed sessions for this caller" (`session.js:156`) |
| Đệm của client nhận | 32 MiB | `resource_limit` |
| Kênh mỗi link | 128 | |
| Đầu ra chờ của link | 256 MiB | |
| Đầu ra mỗi kênh | 64 MiB | |
| Dữ liệu mỗi frame | 100 MiB | (`PP/hosts.js`) |

Mã đóng link được ánh xạ: 1009 thành `resource_limit`, 1008 thành `permission_denied`, mã khác thành `host_offline` [SRC `link.js`].

**1.7 Khi link rơi rồi có lại.**

- Transport [SRC `PC/hosts/index.js`]:
  - Tự đóng khi kết nối origin rời "connected" (`queueMicrotask(close)`, dòng 76), hoặc khi nhận `hosts.route.closed` (dòng 63).
  - `send` lúc đang đóng ném `code:"host_offline"`, "Host X is offline" (dòng 112).
  - Factory mở lại route ở mỗi lần thử nối (dòng 91).
- `DaemonClient` [SRC `daemon-client-core.js`, `scheduleReconnect`]:
  - Mất kết nối thì mọi waiter và mọi lệnh gửi đang xếp hàng bị từ chối với `DaemonConnectionError` code `DAEMON_CONNECTION_LOST`, kèm `serverId`.
  - Độ trễ nối lại từ 1500 ms tới trần 30000 ms. Timeout RPC 60000 ms. Heartbeat 10 s, timeout 15 s, ngưỡng 2.
  - Nhận lại `server_info` thì chạy `owned.restore`, `creations.reconnect()`, `flushPendingSendQueue`.
- Subscription [SRC `PC/index.d.ts:290`]: "After reconnect, subscription_restored precedes subsequent updates. History may have been missed; use refetch()".
- Chuỗi sự kiện khi link A–B rơi [SUY LUẬN từ SRC]:
  1. `ConnectedHosts` đóng route.
  2. Client nhận `hosts.route.closed`, transport đóng.
  3. RPC đang bay bị từ chối với `DAEMON_CONNECTION_LOST`.
  4. Mỗi lần thử nối, `openRoute` trả `host_offline` cho tới khi A chấp nhận lại B (A thử lại tối đa mỗi 30 s).
  5. Client mở lại route với cùng `scopeId`.
- B có nối tiếp phiên cũ không [SUY LUẬN]: nếu `originSessionId` không đổi thì `clientId` băm ra giống nhau, và vì phiên "reconnectable" nên B có thể nối tiếp. Nếu phiên của tropero trên A bị thay thì B mở phiên mới. Chưa kiểm.
- Chính Paseo phân loại [SRC `PS/agent/host-operations/index.js`]: `isAmbiguousPromptFailure` coi `DaemonConnectionError` hoặc "Timeout waiting for message" là kết quả mơ hồ khi gửi prompt sang host khác.

**1.8 Lỗi nổi lên thế nào.**

Phía client là một `Error` có thuộc tính `code` và `serverId` [SRC `PC/hosts/index.js`]; phía server gửi `rpc_error` có `code` [SRC `connected-hosts/session.js`]. Các mã đã thấy:

| Nhóm | Mã |
| --- | --- |
| Tình trạng host | `host_offline`, `host_unknown`, `host_disabled`, `host_error` |
| Danh tính và đăng ký | `server_id_mismatch`, `self_host`, `duplicate_host`, `source_conflict`, `invalid_connection` |
| Quyền và tính năng | `authentication_failed`, `permission_denied`, `unsupported_capability` |
| Tài nguyên | `resource_limit` |
| Mất kết nối | `DAEMON_CONNECTION_LOST` |

`HostSummary` có các trạng thái `connecting|online|offline|error|disabled` [SRC `PP/hosts.js`].

**1.9 Hai daemon trên một máy, cho bài thử tự động.**

Mã cho phép [SRC]: mỗi home có `server-id` riêng; `self_host` chỉ chặn nối tới chính mình; `PS/hostnames.js` nhận localhost và mọi IP theo mặc định (tên DNS cần `daemon.hostnames`); `connectedHosts` luôn bật.

Lệnh dự kiến, **chưa chạy**:

```sh
# Thư mục tạm riêng; tránh cổng 6790 (đang dùng), 6767 (mặc định), 6810 (tropero)
paseo daemon config set daemon.listen 127.0.0.1:6801 --home "$HA"            # [DOC cli.md]
paseo daemon config set daemon.listen 127.0.0.1:6802 --home "$HB"            # [DOC cli.md]
PASEO_RELAY_ENABLED=false paseo daemon run --home "$HA" &                      # [DOC cli.md]; foreground run, đưa ra nền
PASEO_RELAY_ENABLED=false paseo daemon run --home "$HB" &
paseo host add 127.0.0.1:6802 --label B --home "$HA"                          # [SRC host-KYMYRPUK.js]; host:port trần [SRC host-target.js]
paseo host ls --json --home "$HA"                                             # đọc serverId của B
paseo host disable <hst_id> --home "$HA"; paseo host enable <hst_id> --home "$HA"   # [DOC cli.md]
```

- Cờ `--port`/`--listen` của `daemon start` đã bị bỏ; dùng `daemon.listen` [SRC `PCLI/chunk-ZYJWZL5K.js`].
- `PASEO_SERVER_ID` cố định được id cho bài thử [SRC].
- Hai daemon báo cùng nhãn `getHostName()` (`websocket-server.js:452`), nên nhãn không phân biệt được [SRC].
- Đặt `--home` sau lệnh con là [SUY LUẬN]; tài liệu chỉ có ví dụ `--host` đặt trước.
- `disable` hay dừng B khác với một lần rút mạng thật. Một proxy TCP nhỏ đặt giữa A và B, rồi tắt nó, mới giống kết nối treo nửa vời mà heartbeat phải phát hiện [SUY LUẬN].

**1.10 Kiểm chứng `research/paseo-g6-g12.md` (dòng 136–155, 194–195).**

- "connected hosts chỉ chở API Paseo, không chở tin tropero↔tropero":
  - Đúng với `PaseoApi` công khai [SRC].
  - Chưa đủ với lớp nội bộ: phiên trên B là phiên daemon đầy đủ. `DaemonClient` nội bộ qua `createHostChannelTransport` gọi được `invokePluginRpc` (`PC/daemon-client-core.d.ts:1538`) và `cancelAgent` (dòng 1110) [SRC + SUY LUẬN, chưa chạy].
  - `setMetadata` trên agent ("Data plugins stored on the agent. Paseo never reads a key") cũng là chỗ lưu khoá–giá trị đi qua được route [SRC].
- "Hub giữ endpoint, bên gửi giữ bí mật": đúng [DOC webhooks.md, security.md].
- "Mỗi tổ chức Hub chỉ có một daemon": tài liệu không nói vậy. Tài liệu nói một daemon thuộc một tổ chức tại một thời điểm; số daemon mỗi tổ chức không được nêu [DOC daemons.md, faq.md].

### Áp vào G11

- **Định danh.** Phiên ở xa được chỉ bằng `serverId` cộng `agentId`, đúng như `AgentAddress`. Nhãn host và `registrationId` (`hst_…`) đều không đủ: nhãn trùng giữa hai daemon trên một máy, còn `registrationId` khác nhau ở mỗi bên đăng ký.
- **Hai chiều tốn hai đăng ký và hai bộ quyền.** Mỗi đăng ký cần `tunnel.manage`. Mỗi daemon đích phải mở cổng ra mạng, hoặc dùng SSH, relay, Tailscale. Không đặt mật khẩu thì ai tới được cổng cũng là owner.
- **Mất link là mơ hồ, không phải thất bại.** Muốn "đúng một lần" thì phải đọc transcript của B sau khi link có lại, trước khi gửi lại. Outbox đã có bước đọc sâu này, nhưng qua đúng một host.
- **Biên nhận Paseo.** Cùng `messageId`: không gửi lại nếu đã `completed`, nhưng kẹt `agent_request_outcome_unknown` nếu còn `pending`. Id mới: Paseo coi là tin mới. Cả hai đều không thay được dấu trong transcript.
- **Chi phí đo.** Nối lại có thể mất khoảng 30 s cộng 15 s bắt tay. Mỗi lần nối lại có thể tạo phiên routed mới, mà mỗi nguồn gọi chỉ có 32 [SUY LUẬN].

## 2. Đưa một tin từ tropero máy A tới một phiên trên máy B

### Nguồn

- Đường gửi: [SRC] `PS/session.js:7268–7405` (`handleSendAgentMessageRequest`); `PS/message-receipts/index.js` dòng 8, 37–49; `PS/websocket-server.js:429`.
- Client: [SRC] `PC/daemon-client-core.d.ts:196` (`SendMessageOptions`); `PC/index.d.ts` (`PaseoAgentHandle.send`, `setMetadata`, `timeline.*`; `PaseoAgentCreateOptions` với `idempotencyKey`, `labels`, `metadata`, `parent`).
- Tool agent liên host: [SRC] `PS/agent/host-operations/index.js` (`createToolHosts`, `createHostResolver.sendPrompt`, `isAmbiguousPromptFailure`, `remoteCreate`); `PS/agent/tools/paseo-tools.js:440–533` (tool có `serverId`, mô tả ở dòng 482–486); `PP/agent-labels.js` (`PARENT_SERVER_ID_LABEL`).
- Timeline và plugin: [SRC] `PS/session.js:6918–6921`; `node_modules/@getpaseo/plugin/dist/server/contracts.d.ts`.
- tropero: [SRC] `packages/runtime/src/outbox.ts:100–228`; `packages/core/src/envelope.ts`; `packages/host-paseo/src/paseo-host.ts:451,680`; `packages/cli/src/daemon.ts`.
- Mã `@getpaseo/relay`: **chưa xem**, ngoài việc nó là một dạng transport kết nối (`relay://` trong `parseHostTarget`).

### Ý chính

**Đường gửi trên B, dùng chung cho mọi phương án đi qua Paseo** [SRC `PS/session.js:7268–7405`]:

- Có `messageId` thì đi qua `this.messageReceipts.send(...)`.
- Có `sourceAgentId`, hoặc yêu cầu là `queue`, thì đi qua `agentMessages.enqueue` với nguồn `{kind:"agent-message", agentId, serverId: msg.sourceAgentServerId}`.
- Phản hồi là `send_agent_message_response {accepted, deliveryStatus, error}`. Nếu `delivery.requestSignal` đã bị huỷ thì B không phản hồi.

**Biên nhận Paseo** [SRC `PS/message-receipts/index.js`]:

- Khoá `sha256(["send", agentId, messageId])`, file `$PASEO_HOME/agent-requests/<khoá>.json`, kèm dấu vân tay là băm của yêu cầu.
- `pending` được ghi trước khi gửi, `completed` sau khi `send` xong.
- Khi đã có biên nhận: khác vân tay thì `agent_request_key_conflict`; `completed` thì trả thành công, không gửi lại; `pending` thì `agent_request_outcome_unknown`.
- Lệnh cùng khoá trong một tiến trình được xếp nối tiếp. Không thấy hết hạn hay dọn.

**tropero hôm nay** [SRC `packages/runtime/src/outbox.ts`]:

- Mỗi lần thử dùng id host `${message.id}.${message.attempts + 1}` (dòng 228); nội dung được bọc bằng `wrapMessage` với dấu `<tropero-message id="…"/>`.
- Biên nhận là mục transcript chứa dấu và thoả `wasProcessed` (dòng 140–141, 176).
- Chỉ tin `queue` được gửi lại: chờ từ 15 s, nhân đôi tới 10 phút, trần `maxDeliveries = 5` (dòng 57).
- `flush` hoãn mọi thứ khi `!this.host.isConnected()` (dòng 115).

**Phương án (a): điều khiển B qua daemon của A, bằng client connected-host.**

- **Cách làm:** `api = await paseo.hosts.client(serverIdB)`, rồi `send(text, {messageId, activeTurnBehavior})` trên handle của agent ở B [SRC API].
- **Định danh phiên xa:** `(serverIdB, agentIdB)`, tức `AgentAddress` [SRC]. `api.agents` liệt kê được agent của B, nhưng ghế nào là "Lead của B" thì chỉ sổ cái tropero B biết [SRC + SUY LUẬN].
- **Xác nhận đã nhận:**
  - A đọc transcript của B qua `api` (timeline refetch) và tìm dấu [SUY LUẬN, cùng logic `outbox.ts:140`].
  - Phía B, `intent.ts:8,93` loại các mục có `<tropero-message id="` khỏi lời người dùng, nên tin của A không bị tính là lời người dùng của ghế B [SRC].
  - Gửi kèm `sourceAgentId` và `sourceAgentServerId` thì B hiện tin như `agent_message`, và tropero đọc thành `{role:"user", viaAgent:true}` [SRC `paseo-host.ts` `readTimeline`].
- **Cắt link giữa lúc giao:**
  - A nhận `DAEMON_CONNECTION_LOST`, hoặc `host_offline` nếu route đã đóng trước khi gửi.
  - B có thể đã nhận và ghi `completed`, hoặc kẹt `pending` nếu B chết giữa chừng [SRC + SUY LUẬN].
  - Lần thử sau với id mới tới B như tin mới; chỉ lần đọc transcript trước đó mới tránh trùng.
  - Tin `queue` nằm trong `agentMessages` của B. B khởi động lại thì tin còn hay mất: **chưa xem**.
- **Chi phí:**
  - A ghi thẳng vào phiên mà tropero B quản lý, đi vòng qua sổ cái B. Bảng thư D59, gom lô, hàng rào, việc người dừng ghế (D102) và renew đều không thấy tin đó [SUY LUẬN].
  - Outbox của B thấy một dấu `tropero-message` mà nó không có hàng [SUY LUẬN].
  - `cancelTurn` của A không với tới B (mục 4.7).

**Phương án (b): tropero A nói thẳng với tropero B.**

- **Thực tế hôm nay** [SRC]:
  - Server tropero `listen(port ?? 6810, "127.0.0.1")` (`daemon.ts:163`).
  - Mọi `/control/*` cần `Bearer adminToken` (`daemon.ts:276`). Token sinh mới bằng `randomBytes(32)` mỗi lần khởi động (dòng 152), chỉ nằm trong `<home>/daemon.json` 0600 (dòng 454–455).
  - Không có route nhận thư từ ghế ngoài sổ cái. `/mcp` dùng token của từng phiên.
- **Định danh phiên xa:** handle hoặc id ghế trong sổ B. Handle chỉ duy nhất trong một sổ (`schema.ts:102`), nên hai máy có thể trùng [SRC].
- **Xác nhận:** dấu transcript chỉ tropero B thấy. A cần xác nhận từ B, có thể hai mức: "đã ghi vào sổ B" rồi "đã có dấu trong transcript". Mã hiện không có kênh trả nào như vậy [SUY LUẬN].
- **Cắt link giữa lúc giao:** POST HTTP bị đứt cũng mơ hồ. Chống trùng phải dựa trên khoá do A sinh, lưu ở sổ B. Paseo không tham gia.
- **Chi phí:** một bề mặt mạng mới (cổng ngoài loopback, hoặc đường hầm SSH) và bí mật trao đổi giữa hai daemon tropero. Bù lại, mỗi bên giữ nguyên sổ cái và outbox của mình. Connected hosts không giúp, trừ khi dùng lại lớp transport SSH [SUY LUẬN].

**Phương án (c): những gì Paseo có thể chở như payload tuỳ ý.**

1. **Plugin RPC qua route.**
   - Plugin server có `handle` RPC, nhận `paseo: PaseoApi`, không đăng ký được route HTTP [SRC `plugin/dist/server/contracts.d.ts`].
   - `invokePluginRpc` cần `daemon.manage` và không bị cờ routed chặn theo những gì tôi đọc [SRC + SUY LUẬN].
   - Định danh: plugin và phương thức trên `serverIdB`. Xác nhận: giá trị trả về. Cắt link: `DAEMON_CONNECTION_LOST`, mơ hồ.
   - Chi phí: phải viết một plugin Paseo, và plugin đó phải nói với tropero B (chưa có cơ chế). Chưa chạy lần nào.
2. **Metadata của agent.**
   - `setMetadata` ghi khoá–giá trị trên agent B ("Paseo never reads a key"), cần `workspace.write` [SRC].
   - Định danh: `(serverId, agentId, khoá)`. Xác nhận: đọc lại.
   - tropero B có nhận sự kiện khi metadata đổi không, và giới hạn kích thước: **chưa xem**.
3. **`timeline.append`.** Bị chặn với client routed: "Only plugin sessions can append plugin timeline items" [SRC `PS/session.js:6921`].
4. **Tool agent của Paseo.**
   - `send_agent_prompt` nhận `serverId` ("Destination server ID from list_hosts; omit for this host") [SRC `paseo-tools.js:482–486`].
   - Tool có `serverId`: `create_agent`, `create_workspace`, `list_workspaces`, `update_workspace`, `send_agent_prompt`, `get_agent_status`, `get_agent_activity`, `list_agents`. `cancel_agent` thì không [SRC].
   - Tin gửi kèm `sourceAgentId` và `sourceAgentServerId` [SRC `host-operations`]. Đây là kênh agent với agent, đi vòng qua tropero.
   - Ghế tropero có được Paseo tự gắn bộ tool này không: **chưa xem**. Danh sách tool `paseo` của `mcp.md` không nhắc `serverId` [DOC].
5. **Relay.** Là transport ghép nối và kết nối thiết bị, mã hoá đầu cuối [DOC connectivity.md], không phải hàng đợi tin cho ứng dụng [SUY LUẬN; mã **chưa xem**].

### Áp vào G11

| Phương án | Định danh phiên xa | Xác nhận | Cắt giữa chừng | Chi phí chính |
| --- | --- | --- | --- | --- |
| (a) A điều khiển B qua route | `(serverIdB, agentIdB)` | Dấu trong transcript B, A đọc qua route | Mơ hồ; tránh trùng bằng đọc transcript trước khi gửi lại; biên nhận Paseo có thể kẹt `pending` | Đi vòng sổ B (D59, D102, renew); hai đăng ký cho hai chiều; MCP và cancel không với tới |
| (b) tropero↔tropero trực tiếp | Handle hoặc id trong sổ B (handle có thể trùng giữa hai sổ) | Cần xác nhận từ tropero B; dấu chỉ B thấy | Mơ hồ; khoá chống trùng lưu ở sổ B | Bề mặt mạng và bí mật mới; giữ nguyên mô hình thư và outbox mỗi bên |
| (c1) Plugin RPC qua route | Plugin và phương thức trên `serverIdB` | Giá trị RPC trả về | Mơ hồ | Phải viết plugin Paseo; chưa kiểm cờ routed và quyền `daemon.manage` |
| (c2) Metadata của agent | `(serverId, agentId, khoá)` | Đọc lại giá trị | Ghi đè được, không mất | Chưa biết B có sự kiện báo đổi không; không có hàng đợi |
| (c4) `send_agent_prompt` của agent | `serverId` cộng agent | Không có dấu tropero | Paseo coi là mơ hồ | Đi vòng tropero hoàn toàn; trái D61 (agent không có tool peer) |

- Điều kiện hoàn thành "rút mạng giữa chừng thì tin tới đúng một lần" đòi một lần đọc bằng chứng phía nhận sau khi link có lại, ở mọi phương án.
- Không cơ chế nào của Paseo 0.18.2 tự cho "đúng một lần" khi mỗi lần thử có id mới. Dùng lại cùng id thì có thể kẹt `outcome_unknown` [SRC + SUY LUẬN].

## 3. Trigger từ ngoài

### Nguồn

- Daemon Paseo:
  - [SRC] `PS/schedule/service.js` (`executeSchedule`); `PP/schedule/types.js`; `PP/loop/rpc-schemas.js` (COMPAT "retained after the v0.3.0 feature removal").
  - [SRC] `PS/hub/daemon-executions.js`, `PS/hub/relationship-remote.js`, `PS/hub/relationship-controller.js:9`.
  - [SRC] Route HTTP: `/api/files/download`, `/api/health`, `/api/status`, `/api/terminal-activity`, `/public`, `/mcp/agents`; `PS/loopback-agent-endpoint.js`; `PS/authorization/operation-permissions.js`.
  - [SRC] CLI Hub: `PCLI/hub-CXNGFES2.js`.
- Tài liệu Hub [DOC], đều dưới `https://paseo.sh/docs/hub/`: `concepts.md`, `daemons.md`, `triggers.md`, `triggers/webhooks.md`, `triggers/github.md`, `configuration/reference.md`, `security.md`, `quickstart.md`, `faq.md`. **Chưa xem**: `self-hosting.md`, `api.md`, `triggers/schedules.md`.
- tropero: [SRC] `packages/cli/src/daemon.ts`; `packages/cli/src/main.ts:243–278` (`seat()`); `packages/cli/src/config.ts`; `packages/orchestrator/src/orchestrator.ts:539, 670–759`; `packages/orchestrator/src/intent.ts:8,93`; `packages/orchestrator/src/requests.ts`; `packages/ledger/src/schema.ts:615–630`.

### Ý chính

**3.1 Không có Hub: daemon chỉ có schedule.**

- Đích là `agent {agentId}` hoặc `new-agent {config…}`; prompt là chuỗi cố định; nhịp là `every` hoặc `cron` [SRC `PP/schedule/types.js`].
- `executeSchedule` [SRC]:
  - Đích là agent: `startAgentRun(… replaceRunning:true, activeTurnBehavior:"steer")`, prompt bọc trong một thông báo hệ thống.
  - Đích là agent mới: tạo agent nhãn `paseo.schedule-id`, `paseo.schedule-run`, với `unattended: true`.
- Cần `automation.manage` [SRC]. Tạo được bằng tool `create_schedule` [DOC mcp.md]. Loop đã bị gỡ, giao thức chỉ giữ để tương thích [SRC].
- Daemon không có route HTTP nhận webhook. `/mcp/agents` dùng listener chính nếu nó là loopback; nếu không thì dùng server riêng `127.0.0.1:0`, từ chối mọi địa chỉ và Host header không phải loopback [SRC `loopback-agent-endpoint.js`].
- Vậy không có Hub thì Paseo không có đường nào cho một sự kiện ngoài kích hoạt daemon cục bộ. Chỉ còn một client có quyền gọi API daemon (tạo agent, gửi tin) [SRC + SUY LUẬN].

**3.2 Hub.**

- **Kiến trúc:**
  - Dịch vụ riêng, tự host bằng `npx @getpaseo/hub` (http://localhost:3000, cơ sở dữ liệu nhúng ở `~/.local/share/paseo-hub`) [DOC quickstart.md].
  - Daemon ghi danh bằng POST `${hubOrigin}/api/daemons/enroll` với Bearer, rồi mở WebSocket **đi ra** tới Hub (origin phải khớp) [SRC `relationship-remote.js`]. Quan hệ lưu ở `$PASEO_HOME/hub-relationship.json` [SRC `relationship-controller.js:9`].
  - Daemon không cần mở cổng vào [SUY LUẬN].
- **Lệnh** [SRC `PCLI/hub-CXNGFES2.js`, DOC daemons.md]: `paseo hub login <origin>`; `paseo hub connect [origin] --api-key --permission` (không người trông thì dùng `PASEO_HUB_URL`, `PASEO_HUB_API_KEY`); `paseo hub permissions grant|revoke|list hub.execute`; `paseo hub init|deploy|status|disconnect`.
- **`hub.execute`** áp cho cả daemon. Nó cho Hub tạo và tiếp tục agent, đọc timeline, đặt model, thinking và mode, lưu trữ hoặc khôi phục workspace. Không có quyền này thì daemon chỉ "Connected only" [DOC security.md, daemons.md].
- **Một run webhook bắt đầu thế nào** [DOC webhooks.md, concepts.md; SRC phía daemon]:
  1. Bên gửi POST tới `https://<Hub>/webhooks/wh_<32 ký tự>` với `Authorization: Bearer whsec_…`.
  2. Hub kiểm bí mật, khớp trigger `on: webhook.received: {}`, tạo run, gửi ý định khởi chạy qua RPC tới daemon đích (`run.target.daemon`).
  3. Daemon tạo agent với owner `{kind:"daemon", daemonId, executionId}`, idempotent qua `findByDaemonExecution` [SRC `PS/hub/daemon-executions.js`].
- **Giới hạn webhook** [DOC webhooks.md]: thân tối đa 32 KiB UTF-8, kiểm là JSON; `Idempotency-Key` tối đa 200 ký tự, theo từng endpoint; 60 lần mỗi phút; mã trả 202 `{status, runId}`, 400, 401, 403, 409, 413, 429.
- **Agent nhận được gì** [DOC reference.md, webhooks.md, triggers.md]:
  - Prompt viết trong YAML, với biến `${{ paseo.prompt }}`, `${{ paseo.context }}`, `paseo.inputs.*`, `paseo.execution.id`, `paseo.connections.<slug>.token`. Thân webhook được trình bày là "untrusted external data".
  - Hub gắn `executionId` vào prompt; agent phải truyền nó cho `reply` và `finish_execution`. Hub không tự viết lại prompt; allowlist "do not sandbox the agent or sanitize untrusted text".
  - Trường khác: `run.agent {provider, model, mode, thinkingOptionId, options}`, `run.env`, `run.outputs`, `run.tools`, `run.github`, `max_runtime` (mặc định 2 giờ, tối đa 24 giờ), `idle_timeout` 10 phút, `auto_archive` true.
  - Tài liệu không có trường máy chủ MCP [DOC]. Phía daemon thì tên MCP `paseo` bị giữ chỗ và chính sách tool phải trỏ tới máy chủ MCP được cung cấp, nên giao thức có chỗ cho MCP mà YAML không ghi [SRC `daemon-executions.js` + SUY LUẬN].
- **Bí mật nằm đâu** [DOC]:
  - Tạo trong dashboard, hoặc qua `POST /api/v1/triggers/webhook-secret` (cần `configuration:install`). Chỉ hiện một lần; xoay vòng thì bí mật cũ mất hiệu lực ngay.
  - "keep the Bearer secret in the sender's secret store". Hub "keeps provider tokens off your daemon" [security.md].
  - Hub phải giữ bí mật, hoặc bản băm của nó, để kiểm [SUY LUẬN; mã Hub chưa xem].
- **Daemon offline khi trigger bắn** [DOC faq.md, daemons.md]: Hub giữ run trong hàng đợi, thử gửi lại tới hạn `max_runtime`; daemon nối lại kịp thì run tự chạy. "Resending the event after a reconnect can start a duplicate run." Daemon khởi động lại giữa run thì Hub gửi lại cùng ý định tạo, và daemon trả agent đã có.
- **Tiếp tục hội thoại** [DOC triggers.md]: mặc định "Same conversation" (cùng thread, issue hay PR thì dùng lại agent cũ). Agent đang bận thì "the new prompt steers its current work". "Triggers are independent, unordered, and do not shadow each other".
- **Trigger GitHub** [DOC triggers/github.md]:
  - Sự kiện `github.issue_created`, `github.issue_comment_created`, `github.issue_label_added` và các sự kiện PR.
  - `from_users` bắt buộc, khớp login GitHub gây ra sự kiện. Lọc thêm bằng `repo`, `label`/`labels`, `contains`, `exclude_contains`, `pattern`.
  - Có tool `reply` đăng bình luận. Không có `GH_TOKEN` trừ khi có `run.github`.
  - Trang không nói về chữ ký webhook, giới hạn tần suất, hay kiểm quyền collaborator.
- **Số daemon mỗi tổ chức:** không được nêu [DOC faq.md, security.md].
- **Hub có bắt buộc không:** Paseo chạy được không cần Hub; Hub "adds event triggers, recurring schedules, inbound webhooks" [DOC faq.md]. Tài liệu không mô tả đường giao webhook thẳng vào daemon cục bộ.

**3.3 Sự thật cần biết nếu tropero tự nhận trigger.**

- **Socket điều khiển** [SRC]: HTTP trên `127.0.0.1` cổng `port ?? 6810` (`daemon.ts:163`, `config.ts:7`, biến `TROPERO_PORT`); thân tối đa 1 MiB; lease trong sổ cái `LEASE_KEY "daemon"`, TTL 30 s.
- **Xác thực** [SRC]:
  - `/control/*` cần `authorization: Bearer <adminToken>` (`daemon.ts:276`).
  - Token là `randomBytes(32)` base64url, sinh mới mỗi lần khởi động (dòng 152). Ghi vào `<home>/daemon.json` cùng `{pid, port, adminToken, startedAt}`, mode 0600 (dòng 454–455).
  - `controlRequest` đọc file đó rồi gọi `http://127.0.0.1:${port}/control/${route}` (dòng 488–490).
  - `/mcp` dùng token riêng mỗi phiên (`resolveToken`).
- **Route điều khiển** [SRC `daemon.ts`]:
  - GET: `status`, `trees`, `intent`, `audit`, `inbox`, `environment`, `budget/environment`, `budget`.
  - POST: `renew`, `budget/environment`, `budget`, `seat {role, provider, cwd, prompt?, title?, mode?}`, `close`, `decide {id, approve, confirm?, yes?, note?}`, `answer {agent, answer}`, `call {session, tool, args}`, `stop`, `halt`, `resume`.
- **Lệnh CLI mà một automation gọi được** (cần `TROPERO_HOME` trỏ đúng home để tìm `daemon.json`) [SRC `main.ts`]:
  - `tropero lead|manager|chief [--provider] [--cwd] [--title] [prompt...]`: POST `/control/seat` với `prompt = positional.slice(1).join(" ")` (`main.ts:243–278`).
  - `tropero inbox`, `approve <id>`, `deny <id> "<why>"`, `answer`, `call`, `status`, `stop`, `halt`, `resume`, `budget`.
- **Ngữ nghĩa prompt khi mở ghế:**
  - `openSeat` (`orchestrator.ts:539`) không kiểm độ tin cậy của dự án; prompt thành tin người dùng đầu tiên của ghế [SRC].
  - `intent.ts:93` tính là lời người dùng mọi mục `role === "user"` không phải `viaAgent`, không bắt đầu bằng `[tropero]`, không chứa `<tropero-(message|request) id="` [SRC].
  - Vậy văn bản automation đưa vào bằng `tropero manager "…"` được tính là lời người dùng [SRC + SUY LUẬN].
- **Đường do agent mở** (`start_coordinator`, `orchestrator.ts:670–759`) chặt hơn [SRC]: `realpath` và `stat` cục bộ; `work.owns`; `trusted(project)`; `intents.capture(caller)` (cần lời người dùng của ghế gọi); mở ghế với `recovery:"discard"`; `onCommit` gọi `intents.seed` và `ledger.noteOrigin`.
- **Hàng chờ người** (D103):
  - Bảng `approvals` có `asked_by` cho phép null (`schema.ts:620`) và chỉ mục duy nhất `approvals_open ON approvals(kind, subject) WHERE state = 'open'` (dòng 630) [SRC].
  - Nhưng `requests.ask` đòi phiên gọi và lời người dùng đã ghi nhận, luôn đặt `askedBy: caller.id` (`requests.ts:122`) [SRC].
  - Một mục duyệt không do ghế nào hỏi thì lược đồ biểu diễn được, nhưng mã hiện không có đường tạo [SUY LUẬN].
- **Đường ra cho người:** `notifyCommand` chạy `sh -c` với `TROPERO_EVENT` (`question`, `alert`, `budget`, `renew`, `approval`, `ask`), `TROPERO_SUBJECT`, `TROPERO_SESSION`, `TROPERO_TREE`, … (`daemon.ts:40, 219–226`) [SRC].

### Áp vào G11

- **Đi qua Hub:**
  - Ưu: có sẵn trigger GitHub và webhook, idempotency, hàng đợi khi daemon offline, giới hạn tần suất.
  - Nhược: thêm một dịch vụ; `hub.execute` là quyền cho cả daemon; agent do Hub mở nằm ngoài sổ cái tropero và không có tool tropero (trừ khi chỗ cho MCP trong giao thức dùng được); bí mật nằm ở bên gửi và Hub, không ở tropero.
  - Nối với tropero thì có hai cách: agent đó gọi CLI tropero, hoặc tropero quan sát agent đó qua Paseo. Cách nào cũng phải tính việc văn bản ngoài thành "lời người dùng" (`intent.ts:93`) và việc `openSeat` không kiểm độ tin cậy.
- **Schedule của daemon:** không có payload, chỉ là nhịp; không thay được webhook.
- **tropero tự nhận:**
  - Phải có listener mới ngoài loopback, hoặc một tác nhân cục bộ có token. Hôm nay token điều khiển là quyền admin toàn phần, ai đọc được `daemon.json` là có.
  - Bí mật có thể chỉ nằm ở tropero, khớp dòng ROADMAP; nhưng phải tự làm phần kiểm chữ ký, chống trùng, giới hạn và hàng đợi mà Hub đang làm.
  - Ý "khối có nhãn nguồn" trong ROADMAP chạm tới `quoteAgentText` (mục 4.6).

## 4. Chỗ G11 chạm mã tropero

### Nguồn

- [SRC] `packages/orchestrator/src/supervision.ts`: `peersOf` (dòng 35), `MailTo` (dòng 40), `send` (dòng 208–261), `view` (khoảng dòng 263).
- [SRC] `packages/orchestrator/src/tools.ts:604`; `packages/cli/src/main.ts:223`; `packages/cli/src/config.ts:97,112`.
- [SRC] `packages/ledger/src/ledger.ts`: `findSessionByHost` (738), `enqueueMessage` (931), `confirmDelivery` (983), `failMessage` (1001), `insertMail` (1675), `assignMail` (1698), `unreceivedMail` (1709), dọn thư (1930–1936), `noteOrigin`/`originOf` (2011–2016).
- [SRC] `packages/ledger/src/schema.ts`: `UNIQUE (host, host_session_id)` (21), `sessions_handle` (102), `one_manager_per_project`/`one_chief` (461–462), `mail` (467–469), `approvals` (615–630), `seat_origins` (774).
- [SRC] `packages/runtime/src/outbox.ts`; `packages/runtime/src/sessions.ts:6,63,88,240`; `packages/runtime/src/reconciler.ts:61–68,128`.
- [SRC] `packages/host/src/adapter.ts` (`HostAdapter`, `Delivery`, `wasProcessed`).
- [SRC] `packages/host-paseo/src/paseo-host.ts`: `PARENT_LABEL` (31), client (206–208), `deliver` (451), `cancelTurn` (494–499), `/api/status` (548), `isNotFound`/`translate` (671–683).
- [SRC] `packages/orchestrator/src/orchestrator.ts`: `projectOf` (185), `openSeat` (539), `startCoordinator` (670), sự kiện host (2630), `findStrangers` (3023–3040), `dispatch` (3124), cấu hình MCP (3241).
- [SRC] `packages/orchestrator/src/messages.ts`: `SYSTEM_PREFIX` (6), `quoteAgentText` (94), mẫu `<seat-message>` (815, 1279).
- [SRC] `packages/orchestrator/src/requests.ts`: dòng 74, 107, 122, 146. `packages/orchestrator/src/intent.ts`: dòng 8, 93.
- [ĐO] `grep -rn "serverId|hosts.client|parent-server-id" packages --include='*.ts'` không trả về file nào.

### Ý chính

**4.1 Kênh peer** (D61, `ROADMAP.md:84`).

- `peersOf(seat, open)` là các ghế khác cùng vai đang mở; agent không có peer (`supervision.ts:35–37`). `open` lấy từ `ledger.openSeats()`, tức chỉ sổ cái cục bộ.
- `list_peers` và `message_peer` chỉ có khi `peers.enabled` bật (`tools.ts:604`, `config.ts:112`, mặc định `false`).
- `send(sender, to, body)` (`supervision.ts:208–261`):
  1. Tìm người nhận; với peer là `requirePeer` theo handle.
  2. Kiểm `mailMaxChars`.
  3. Từ chối nếu một thư giống hệt từ cùng người gửi còn chưa đọc.
  4. Kiểm `mailMaxWaiting` và `mailPerHour`.
  5. `ledger.insertMail({senderId, senderGeneration, recipientId, relation, body})`, rồi `deps.touch(recipient)`.
  6. Báo người gửi nếu người nhận "câm", tức không có tool trả lời (D66).
- `view(mail)` tính lại quan hệ lúc giao (D68).

**4.2 Hàng thư.**

- `MailRow {id, senderId, senderGeneration, recipientId, relation:"supervisor"|"staff"|"peer", body, messageId, createdAt, expiredAt}`.
- `sender_id` và `recipient_id` đều `REFERENCES sessions(id)`, khoá ngoại bật [SRC `schema.ts:467–469`].
- Việc dọn chỉ xoá nội dung thư cũ khi người nhận đã đóng hoặc không còn chờ (`ledger.ts:1930–1936`). Thư đang chờ của ghế còn mở được giữ [SRC].
- `peers.enabled` chỉ quyết định tool có mặt; tôi không thấy mã nào xoá thư khi tắt khoá [SUY LUẬN từ chỗ vắng mặt].

**4.3 Outbox và biên nhận.**

- `enqueueMessage` tạo hàng outbox với `msg_<uuid>` (`ledger.ts:931`); `assignMail(ids, messageId)` gắn thư vào tin (1698).
- `confirmDelivery(id, evidence)` chuyển sang confirmed và ghi biên nhận (983); `failMessage` nhả thư, kết quả và thông báo để giao lại (1001).
- `unreceivedMail` là thư chưa có tin, hoặc có tin đang `pending`/`sent` (1709).
- `dispatch(ownerId)` gom thông báo, kết quả và thư vào một tin `UPDATES_KIND` loại `queue` (`orchestrator.ts:3124`).
- Lời hứa của `Delivery` (`adapter.ts`): cùng `messageId` thì không giao hai lần; sau khi khởi động lại thì id cũ bị lờ đi trong im lặng, nên mỗi lần gửi lại dùng id mới.

**4.4 Duyệt** (D103).

`requests.ask(caller, spec, build)` [SRC]:

- Cần phiên gọi và lời người dùng đã ghi nhận.
- Chống trùng theo `(kind, subject)`, từ chối lại sau một lần bị từ chối, giới hạn `approvalMaxOpen` (`requests.ts:107`).
- `approvals.put` với `askedBy: caller.id` (122); mục hiện ra với `tropero approve|deny <id>` (146); kết quả được báo lại cho ghế bằng tin nhắn (74).

**4.5 Mở ghế.**

- `openSeat` (`orchestrator.ts:539`), cho CLI và route điều khiển: không kiểm độ tin cậy.
- `startCoordinator` (670–759), cho agent: kiểm như ở 3.3.
- `seat_origins(session_id, opened_by REFERENCES sessions, part)`, ghi qua `noteOrigin` (`schema.ts:774`, `ledger.ts:2011`).
- `projectOf(cwd)` đọc hệ thống file cục bộ (`orchestrator.ts:185`). Mỗi sổ chỉ một Manager mỗi dự án và một Chief (`schema.ts:461–462`).

**4.6 `quoteAgentText` và định dạng thư.**

- `quoteAgentText` (`messages.ts:94`) thoát dấu `<` của các thẻ có tiền tố hay tên `agent-`, `tropero-`, `user-`, `seat-`, `attached-result`, `your-question`, `candidates`, `work-report`, `gate-output`, `answer>`, `guidance>`, và đổi `[tropero]` thành `[quoted: tropero]`.
- Danh sách thẻ cố định: thẻ mới ngoài danh sách thì không được thoát [SRC + SUY LUẬN].
- Thư được trình bày là `<seat-message from="${entry.from}" role=… relation=…>` (`messages.ts:1279`). `from` là handle và không đi qua `attribute()` [SRC]. Hôm nay handle do chính sổ cái cấp; handle từ máy khác sẽ là chuỗi bên ngoài cung cấp [SUY LUẬN].

**4.7 Mọi giả định "đúng một host".**

1. `HostAdapter` có một kết nối. `info()` trả `{host, version}`, với `host` là tên adapter (`adapter.ts`, `daemon.ts:251`).
2. `sessions.host` ghi bằng `host.info().host`, tức `"paseo"` (`sessions.ts:63`); ràng buộc `UNIQUE (host, host_session_id)` (`schema.ts:21`); tra bằng `findSessionByHost(host, id)` (`ledger.ts:738`). Hai daemon thì id agent có thể trùng [SUY LUẬN].
3. Reconciler bỏ qua hàng có `row.host !== hostName` và báo các phiên nhãn `tropero.op` mà sổ không có (`reconciler.ts:61–68,128`). Phiên tropero A tạo trên B sẽ hiện thành "phiên lạ" ở tropero B [SUY LUẬN].
4. `findStrangers` chỉ xét con của agent tropero trên host này (`orchestrator.ts:3023–3040`). Cha đọc chỉ từ `paseo.parent-agent-id` (`paseo-host.ts:31`); `paseo.parent-server-id` bị bỏ qua.
5. Sự kiện host được nối với ghế qua `findSessionByHost(this.host.info().host, …)` (`orchestrator.ts:2630`).
6. Outbox hoãn mọi tin khi `!this.host.isConnected()` (`outbox.ts:115`): một cờ chung cho mọi người nhận.
7. `cancelTurn` gọi HTTP `${httpOrigin}/mcp/agents` của daemon A (`paseo-host.ts:494–499`). Tool `cancel_agent` của Paseo không có `serverId`; `cancelAgent` chỉ có trên `DaemonClient` nội bộ [SRC].
8. `probeVersion` đọc `/api/status` của daemon A (`paseo-host.ts:548`).
9. Cấu hình MCP của mọi phiên là `{type:"http", url: mcpUrl, headers: {Authorization: Bearer token}}` (`orchestrator.ts:3241`), với `mcpUrl` = `http://127.0.0.1:${port}/mcp`.
10. `projectOf`, `realpath`, `stat` đọc hệ thống file của máy tropero (`orchestrator.ts:185, 670–759`). Cách `projectKey` suy ra khoá: **chưa xem chi tiết**.
11. Handle chỉ duy nhất trong một sổ (`schema.ts:102`).
12. Khoá ngoại của `mail` và `seat_origins` cần người gửi hoặc người mở có hàng trong sổ cục bộ (`schema.ts:469, 774`).
13. `peersOf` dựa trên `ledger.openSeats()`.
14. `translate()` (`paseo-host.ts:680`): chỉ `DAEMON_CONNECTION|not connected|disconnected|ECONNREFUSED|fetch failed` thành `host_unavailable`. `host_offline` ("Host X is offline") không khớp, cũng không khớp `isNotFound`, nên thành `internal_failure` [SUY LUẬN].
15. `createPaseoClient({url, clientId:"tropero", password})` dùng một URL (`paseo-host.ts:206–208`), từ một khoá `paseoUrl` (`config.ts:97`).
16. `notifyCommand`, `daemon.json` và lease là của một máy.

### Áp vào G11

Chi phí của từng chỗ chạm, nếu tin hay ghế đến từ máy khác:

- **Danh tính.** Cột `host` hiện là tên adapter. Thêm `serverId` vào danh tính thì chạm `UNIQUE (host, host_session_id)`, `findSessionByHost`, reconciler, `findStrangers` và `orchestrator.ts:2630`. Không thêm thì không biểu diễn được `AgentAddress`.
- **Thư.** Thư từ máy khác không có `sender_id` hợp lệ theo khoá ngoại. Hoặc phải có hàng đại diện cho ghế xa trong `sessions`, hoặc thư liên máy nằm ngoài bảng `mail`. Cả hai đều đụng `view()`, D68 và `formatUpdates`.
- **Thế hệ.** `senderGeneration` đã được lưu. Ý "từ chối thế hệ cũ" của ROADMAP cần bên nhận biết thế hệ hiện tại của người gửi ở máy kia, mà sổ B không có.
- **Outbox.** Cổng `isConnected()` và việc đọc transcript đều qua một host; phương án (a) cần tách theo đích.
- **Hàng chờ người.** Trigger không có phiên gọi, nên không đi qua `requests.ask` nếu giữ nguyên chữ ký. Chỉ mục `approvals_open (kind, subject)` có sẵn chống trùng theo subject.
- **Văn bản ngoài.** Thẻ mới cho "khối có nhãn nguồn" phải được thêm vào danh sách của `quoteAgentText`, nếu không agent có thể giả thẻ đó [SUY LUẬN].

## Câu hỏi còn mở

Mọi thí nghiệm dùng hai home tạm và hai cổng (6801 cho A, 6802 cho B), không đụng daemon ở cổng 6790. Tất cả **chưa chạy**.

**E1. Ghép nối và danh tính.** Dựng A và B như mục 1.9.

- Quan sát: mode của `$HA/hosts.json` (chờ đợi 0600); chuỗi connection có được lưu nguyên, kể cả mật khẩu; `serverId` trong `host ls --json` có khớp `$HB/server-id`; hai daemon có cùng `label`.
- Khởi động lại B: `serverId` có giữ nguyên.
- Khởi động B với `PASEO_SERVER_ID` khác: A có báo `server_id_mismatch` và dừng thử lại; `host update --replace-identity` có cứu được.

**E2. Chiều ngược và chặng thứ hai.**

- Từ một client nối tới B, gọi `hosts.client(<serverId của A>)` khi B chưa đăng ký A. Chờ đợi `host_unknown`.
- Thêm daemon C (6803), đăng ký B→C. Từ A, qua route tới B, gọi `hosts.client(C)`. Chờ đợi `unsupported_capability`.

**E3. Cắt link giữa lúc `send`.**

- Đặt một proxy TCP Node nhỏ giữa A và B, đăng ký A→proxy. Gửi `send(text, {messageId:"m1.1"})` qua route tới một agent B. Ngắt proxy ngay sau khi log B cho thấy tin đã tới, trước khi có phản hồi.
- Quan sát: mã lỗi ở A (`DAEMON_CONNECTION_LOST` hay `host_offline`); `$HB/agent-requests/<sha>.json` đang `pending` hay `completed`; transcript B có tin chưa.
- Bật lại proxy. Gửi lại `m1.1`: thành công hay `agent_request_outcome_unknown`? Gửi `m1.2`: transcript B có hai bản không?

**E4. Khôi phục subscription và phiên routed.**

- Subscribe timeline của agent B qua route; ngắt proxy 20 giây, trong lúc đó cho B sinh vài mục, rồi bật lại. Đếm: có `subscription_restored` không, hụt bao nhiêu mục, `refetch()` có lấy lại đủ.
- Lặp 40 lần ngắt và nối: có chạm giới hạn 32 phiên routed mỗi nguồn gọi không (tức có phiên rò).
- Đo thời gian từ khi proxy bật lại tới lúc route dùng được, so với độ trễ 1,5–30 s.

**E5. Lớp nội bộ qua route.** Dùng `@getpaseo/client/internal/hosts` và `internal/daemon-client` dựng `DaemonClient` qua route. Gọi `cancelAgent(agentIdB)` và `invokePluginRpc(…)` với một plugin thử trên B. Quan sát kết quả, mã lỗi (`permission_denied`?), và B có biết lời gọi đến từ phiên routed không.

**E6. Metadata làm kênh chở.** Từ A, `setMetadata` trên một agent B. Một client cục bộ của B (đóng vai tropero B) có nhận `agent_update` mang metadata mới không, qua `observeEvents` hay phải đọc lại. Đo giới hạn kích thước giá trị.

**E7. Tin `queue` khi B khởi động lại.** Gửi tin `activeTurnBehavior:"queue"` cho một agent B đang bận, rồi dừng và khởi động lại daemon B trước khi lượt hiện tại xong. Tin còn trong hàng đợi, đã vào transcript, hay mất? Biên nhận ở trạng thái nào?

**E8. MCP của phiên tạo từ xa.**

- Từ A, tạo qua route một agent trên B với cấu hình MCP trỏ tới `http://127.0.0.1:<cổng tropero A>/mcp`. Trên một máy, agent gọi tới được: bài thử che lỗi.
- Lặp lại với B trong máy ảo hay container, hoặc với tropero A nghe ở cổng phía B không tới được, để thấy lỗi thật.
- Ghi lại: Paseo B có gắn sẵn tool `paseo` cho agent không, và tool nào có `serverId`.

**E9. Reconciler và `findStrangers` của tropero B.** Cho tropero B nối daemon B; từ A tạo qua route một phiên nhãn `tropero.op`. tropero B có báo nó trong `unknownHostSessions` không, và làm gì tiếp. Tạo thêm một agent con mang `paseo.parent-server-id` của A: `findStrangers` của B có bỏ qua nó không.

**E10. Ánh xạ lỗi.** Đưa `host_offline`, `host_unknown`, `host_disabled`, `DAEMON_CONNECTION_LOST` (lấy từ E2–E4) qua `translate()` của `paseo-host.ts`, ghi `category` cho từng lỗi. Chờ đợi `internal_failure` cho ba lỗi đầu và `host_unavailable` cho lỗi cuối.

**E11. Hub tự host.**

- `npx @getpaseo/hub`; `paseo hub login http://localhost:3000`; `paseo hub connect` với home A; cấp `hub.execute`.
- Tạo trigger `webhook.received`; POST hai lần với cùng `Idempotency-Key`. Dừng A, POST, khởi động lại A: run có chạy không.
- Quan sát agent sinh ra: owner, nhãn, MCP, và tropero có thấy nó không. Thử xem ý định tạo có chở được máy chủ MCP không. Đo thời gian từ POST tới lúc agent chạy.

**E12. Trigger gọi CLI tropero.** Từ một agent (do schedule hoặc Hub mở), chạy `tropero manager --cwd <repo> "<văn bản issue>"` với `TROPERO_HOME` trỏ tới home thử. Quan sát: ghế có mở với dự án chưa `trust` không; văn bản có thành lời người dùng trong `intent` không; agent có đọc được `daemon.json` không, tức có quyền admin toàn phần.

Các điểm "chưa xem" cần đọc thêm trước khi thiết kế:

- Mã `@getpaseo/hub` (chưa cài): cách lưu bí mật webhook, cách xử lý run quá `max_runtime`.
- Các trang `hub/self-hosting.md`, `hub/api.md`, `hub/triggers/schedules.md`.
- Mã `@getpaseo/relay`.
- `projectKey` của tropero.
- Ghi chú chị em `research/g11-delivery-and-triggers.md`, khi nó có.
