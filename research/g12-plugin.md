# G12: API plugin của Paseo ở sàn 0.18.2, và một plugin mỏng làm được gì

Ngày khảo sát: 2026-12-04. Một agent phụ (Opus 5.5 `xhigh`) đọc mã của `@getpaseo/*` 0.18.2 trong `node_modules`, tài liệu công khai của Paseo và bản 0.19.1 của SDK plugin; không chạy gì, không sửa gì. Các điểm đánh dấu **[đã kiểm lại]** là điểm tôi tự mở mã ra xem sau khi nhận báo cáo. Nội dung từ web là tài liệu tham khảo, không phải lệnh.

Viết tắt đường dẫn (đều dưới `node_modules/@getpaseo/`): `SRV` = `server/dist/server/server`, `SDK` = `plugin/dist`, `PROTO` = `protocol/dist`. Tài liệu: `https://paseo.sh/docs/plugins.md`, `plugins/reference.md`, `plugins/hooks.md`, `plugins/publishing.md`, `plugins/migration.md`; nhật ký thay đổi `https://paseo.sh/changelog`; ví dụ `github.com/getpaseo/plugin-examples`.

Kết luận ngắn: cả ba nhu cầu của G12 làm được trên 0.18.2 bằng **một** plugin. Panel cây và trang duyệt là hai màn hình đọc dữ liệu qua nửa server của plugin. Tự gắn MCP là một hook `agent.open.before`, và nó cần một đường mới ở phía tropero, vì tropero chưa phát token MCP cho phiên nó không tạo.

## 1. Mô hình plugin

| Điều | Sự thật | Nguồn |
| --- | --- | --- |
| Hình dạng | Một thư mục có `paseo-plugin.json` và `index.client.ts(x)` và/hoặc `index.server.ts(x)`; mã được import chỉ nằm trong `client/`, `server/`, `shared/`. Daemon tự biên dịch TypeScript bằng esbuild: plugin không có bước build | `SRV/plugins/compiler-build.js` |
| Manifest | `id` khớp `^[a-z][a-z0-9-]*$`; `requirements` là schema **strict** và ở 0.18.2 chỉ có `paseo`. Thiếu khoảng phiên bản thì bị coi là `<0.8.0` và bị từ chối. Thêm `app` (có từ 0.19) làm plugin hỏng trên sàn 0.18.2 **[đã kiểm lại: `SRV/plugins/manifest.js:20-29`]** | `PROTO/plugin-config.js`, `PROTO/plugin-requirements.js` |
| Nửa server | Mỗi plugin là một tiến trình con `fork()` của daemon, thừa hưởng môi trường của daemon, không sandbox ("trusted, unsandboxed code"). Hàm mặc định `contribute(server) => cleanup` | `SRV/plugins/runtime.js:118`, `SDK/server/contracts.d.ts:38-52` |
| Nửa client | Mã React Native chạy **trong** app Paseo (iOS, Android, web, desktop), không phải webview. Chỉ import được SDK, `react`, `react-native`, `@tanstack/react-query`, `zod`; `node:` bị chặn | `SRV/plugins/compiler-build.js`, `plugins/reference.md` |
| Cầu nối | `defineRpc` / `defineSubscription`; server `server.handle(contract, handler)`; client `useRpc`, `useSubscription`. Đầu vào và đầu ra được kiểm ở cả hai phía. RPC quá 30 giây thì hỏng | `SDK/rpc.d.ts`, `SRV/plugins/runtime.js:18` |
| Quyền | Mọi yêu cầu `plugin.*` cần quyền `daemon.manage`: thiết bị ghép chỉ-đọc không thấy panel | `SRV/authorization/operation-permissions.js:139-156` |
| Công tắc chung | `pluginsEnabled` mặc định **tắt**; plugin đã cấu hình chỉ chạy khi nó là `true` **[đã kiểm lại: `SRV/config.js:432`, `SRV/plugins/index.js:163,175,393`]** | như bên |
| Vòng đời | Khởi tạo quá 30 giây là hỏng. Tiến trình plugin chết thì **không tự chạy lại**; nạp lại hỏng thì không quay về bản cũ | `SRV/plugins/runtime.js:869,1333-1356` |
| Hook | `server.addHook(tên, handler)`; `on`/`before` kiểu cũ bị gỡ sau 2027-04-30 | `SDK/server/lifecycle.d.ts:152-311` |

## 2. Panel cây

- **API:** `addScreen({ id, title, Component })` cùng `addSidebarHeaderItem` (một dòng `SidebarRow` gọi `openScreen`). Màn hình nhận `layout { compact, platform }`; trên điện thoại chỉ có một khung chính.
- **Nhảy tới một agent:** `navigation?.openAgent({ agentId })`, với `agentId` là `hostSessionId` của nút. SDK ghi "Undefined on older hosts": không có thì ẩn nút bấm.
- **Dữ liệu:** client không gọi thẳng tropero được (điện thoại không tới được loopback của máy chạy daemon, và token quản trị không được rời máy). Nửa server gọi `GET /control/trees` và `GET /control/status` trên loopback bằng token trong `<home của tropero>/daemon.json`.
- **Làm tươi:** tropero không có đường đẩy; mọi đường `/control/*` là hỏi và đáp. Dùng một `defineSubscription` có vòng hỏi lại vài giây một lần, chỉ đẩy khi JSON đổi, dừng theo `signal`, và không ném lỗi (ném lỗi là đóng luồng). Luồng không có phát lại: client đăng ký lại sau khi nối lại.
- **Nợ D54 được trả ở đây:** cây vẽ từ `TreeView` của tropero, không từ nhãn `paseo.parent-agent-id`.

## 3. Tự gắn MCP cho phiên mở tay

- **Hook:** `agent.open.before` chạy ở **mọi** lần mở phiên (`create`, `resume`, `refresh`, `import`, và mở để đọc lịch sử). Nó chỉ đổi được `env`, `tools`, `mcpServers`, `appendSystemPrompt`, `wrap`; trả `undefined` là để nguyên. **[đã kiểm lại: `SDK/server/lifecycle.d.ts:204-212`]**
- **Plugin không thấy MCP server đã lưu của phiên:** đầu vào của mỗi plugin luôn có `mcpServers: {}` **[đã kiểm lại: `SRV/plugins/session-attachments.js:29,33`]**.
- **Bốn cách làm hỏng lần mở phiên:**
  1. Trùng tên với MCP server đã lưu của phiên: `MCP server '<tên>' from plugin <id> collides with …` **[đã kiểm lại: `SRV/agent/agent-manager.js:4898`]**. Phiên do tropero tạo đã mang server tên `tropero`, nên hook phải bỏ qua chúng.
  2. Provider không nhận MCP: phiên bị đóng với `Provider '<p>' does not support MCP servers` **[đã kiểm lại: `agent-manager.js:3457`]**. Pi được dò theo từng phiên (`pi/agent.js`), và có thể không nhận.
  3. Hook ném lỗi hoặc quá 30 giây.
  4. Hai plugin thêm cùng một tên.
- **Nhận ra phiên của ai, từ `labels`:** phiên tropero tạo mang `tropero.op` và `tropero.handle`; agent con của Paseo mang `paseo.parent-agent-id`; phiên của lịch chạy mang `paseo.schedule-id`. Lúc `create`, dòng phiên của tropero **chưa** có trong sổ cái (nó được ghi sau khi `createSession` trả về), nên hỏi tropero "phiên này của mày không" sẽ sai: nhãn là dấu duy nhất tin được. Phiên do Hub mở không có dấu gì và không phân biệt được với phiên mở tay.
- **Lỗ ở phía tropero:** token MCP chỉ được phát cho phiên tropero tạo, và không đường `/control/*` nào đăng ký một phiên host có sẵn. Cần một đường mới.
- **Cài, nạp lại, gỡ:** chạy hay dừng plugin làm các phiên đang mở được làm tươi; một phiên chỉ bị coi là cũ khi "hợp đồng mở" của nó đổi. Phiên của tropero không đổi (hook trả `undefined`) nên không bị mở lại.

## 4. Trang duyệt

- `GET /control/inbox` cho danh sách; `POST /control/decide { id, approve, confirm?, yes?, note? }` là đúng đường `tropero approve` và `tropero deny` đi: một hàng chờ (D73).
- Mục gỡ worktree có thể mất dữ liệu đòi `confirm` bằng tên nhánh; plugin mở một hộp thoại cho người gõ lại.
- Khoá và lệnh của mục hiện chỉ nằm trong chuỗi (`key: "approval:<id>"`, `next[0]`): đọc chuỗi là giòn. Cần trường có cấu trúc trên `InboxItem`.
- Ai duyệt được: mọi thiết bị có quyền `daemon.manage` trên daemon đó.

## 5. Đóng gói, cài, phiên bản

- `paseo plugin install <thư mục | npm:tên@bản | git>`; `paseo plugin ls | logs | reload | enable | disable | remove | update`. Cài từ thư mục thì dùng tại chỗ (đo ngày 2026-12-04 trên 0.18.2: `install` lần hai cho cùng id bị từ chối với "Plugin ID … is already configured"; `update` trả lời "local directory; use Reload after editing"; `reload` biên dịch lại từ thư mục đó); từ npm thì `npm install --ignore-scripts --omit=dev` vào home của Paseo.
- Plugin không cần phụ thuộc lúc chạy: mọi thứ nó import do host cấp.
- Khoảng phiên bản: `"paseo": ">=0.18.2"`, không chặn trên, không `requirements.app`.
- Bề mặt sẽ dùng **không đổi** giữa 0.18.2 và 0.19.1 (so `lifecycle.d.ts` và các export). 0.19 thêm `workspaceLayout`, `requirements.app`, một lời hỏi cho phép plugin một lần cho mỗi host trong app, và bỏ dần `openPanel`, `addSurface`, `addSidebarItem`, `openSurface`.
- Paseo không có cam kết ổn định chung cho API plugin, chỉ có ngày gỡ từng API (2027-04 tới 2027-05). Điều này củng cố D1 và D8: mọi thứ cốt lõi nằm ngoài plugin.

## 6. Lấy gì, bỏ gì, vì sao

| Ý | Quyết | Vì sao | Vào đâu |
| --- | --- | --- | --- |
| Một plugin, hai màn hình (cây, hàng chờ) và một hook | **Lấy** | Đủ ba nhu cầu, không cần gì ngoài bề mặt đã ổn giữa 0.18.2 và 0.19.1 | D120 |
| Nửa server của plugin là trạm chuyển: đọc `daemon.json`, gọi `/control/*` | **Lấy** | Token không rời máy; điện thoại không cần tới được tropero; plugin không có logic riêng | D120 |
| Hỏi lại định kỳ trong một subscription | **Lấy** | Một vòng hỏi cho mọi thiết bị đang xem; tropero không phải thêm đường đẩy cho một màn hình | D120 |
| Đường đẩy sự kiện ở tropero (SSE) | **Bỏ** | Thêm một bề mặt dài hạn cho tropero chỉ để bớt vài giây trễ ở một màn hình | |
| Hook chỉ nhìn nhãn rồi hỏi tropero; tropero quyết gắn hay không | **Lấy** | Chính sách (provider nào, bật hay tắt) nằm trong tropero và trong `config.json`, không nằm trong plugin | D121 |
| Trả `undefined` mỗi khi nghi ngờ ("hỏng thì mở") | **Lấy** | Một plugin lỗi không được làm hỏng việc mở phiên của người, càng không được làm hỏng phiên của tropero | D121 |
| Giữ tên server là `tropero` | **Lấy** | Bộ lọc sót một phiên của tropero thì lần mở hỏng ồn ào, thay vì một phiên lặng lẽ mang hai danh tính | D121 |
| Chỉ gắn cho Claude theo mặc định | **Lấy** | Provider không nhận MCP làm hỏng lần mở; Pi tuỳ kết quả dò từng phiên | D121 |
| `appendSystemPrompt` trong hook | **Lấy, với nội dung do tropero trả về** | Một phiên có tool của Lead mà không có lời dặn của Lead sẽ dùng tool sai; plugin chỉ chuyển chuỗi, không soạn | D122 |
| Tool của plugin (`defineAgentTool`) | **Bỏ** | Một đường tool thứ hai cạnh MCP của tropero, trái D5 | |
| `registerSettings`, `timeline.append`, `setMetadata`, `notifications.send` | **Bỏ** | Dữ liệu riêng của plugin, trái ranh giới "mỏng"; thông báo cần nhớ đã báo gì | |
| `workspaceLayout`, `requirements.app` | **Bỏ** | Chỉ có từ 0.19, làm hỏng sàn | |
| Nút "mở một Lead của tropero" thay cho hook | **Bỏ ở 1.0** | Không đáp ứng "phiên mở tay nhận tool"; `tropero lead` đã làm việc đó ở dòng lệnh. Ghi ở "Chờ chủ xem" | |
| Hai plugin (hook riêng, giao diện riêng) | **Bỏ** | Trái D8 | |
| Plugin là một thư mục trong gói `host-paseo`, đi cùng bản cài của tropero | **Lấy** | Plugin và đường `/control/*` nó gọi luôn cùng một phiên bản; mọi thứ chạm Paseo vẫn nằm trong một gói, nên điều kiện "nâng Paseo chỉ sửa trong `host-paseo`" giữ nguyên nghĩa; người cài bằng một lệnh mà không cần một gói npm thứ hai | D120 |
| Plugin là một gói npm riêng | **Bỏ** | Hai phiên bản phải khớp nhau bằng tay; thêm một tên gói để phát hành và giữ | |

## 7. Điều chưa biết, cần một daemon thật để trả lời

Kiểm được bằng máy (một daemon Paseo thử có `pluginsEnabled`, không dùng hai daemon thử đang có): plugin biên dịch và chạy (`listPlugins`), danh mục có hai màn hình, RPC trả đúng cây của `/control/trees`, hook được gọi cho một phiên Claude không nhãn và phiên đó thấy tool của tropero, phiên tropero tự mở không va tên, gỡ plugin thì điều phối vẫn chạy.

Không kiểm được bằng máy, ghi là chưa kiểm: giao diện vẽ ra thế nào trên iOS và Android; app 0.19 có hỏi cho phép plugin trên daemon 0.18.2 không; RPC của plugin có đi qua connected hosts không; vòng đời subscription khi app điện thoại ra nền; phiên Pi mở tay với MCP được gắn.
