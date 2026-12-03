# G10: Paseo 0.18.2 và mã tropero hiện tại

Tài liệu nghiên cứu cho G10 (Chief: đọc môi trường, chuẩn bị repo, mở workspace, khởi động và dừng các ghế bên dưới, một luồng duyệt chung, bảng tool × vai, Chief là đỉnh thang leo, trần chi phí toàn môi trường). Tài liệu chỉ gom dữ kiện và nêu các lựa chọn. Phần C có đề xuất, và mỗi đề xuất được ghi rõ là đề xuất, chưa phải quyết định. Ngày lập: 2026-12-03.

Mọi khẳng định về Paseo đều đọc từ gói đang cài (`node_modules/@getpaseo/*`, mọi gói đều bản 0.18.2), không lấy từ trí nhớ. Khi viết chỉ chạy `paseo --help` và help của các lệnh con, cùng một file kiểm thử tạm nằm ngoài repo (trong scratchpad của phiên). File đó dùng `world()` và `shop()` của `T/world.ts`, chạy trên host giả với sổ cái `:memory:`, bằng `node --test`, để đo bề mặt tool theo vai. Không chạy daemon Paseo, không tạo agent hay workspace, không mở sổ cái thật.

**Mã nguồn được đọc ở HEAD d1dbbe8.** Trong lúc viết, HEAD tiến lên a652fab. Commit đó chỉ đổi `PROGRESS.md` và hai file trong `packages/cli/contract/`; mọi file `packages/*/src` giống hệt d1dbbe8, nên số dòng ở đây vẫn đúng. Cây làm việc còn một thay đổi chưa commit ở `packages/cli/contract/control.contract.ts`; tài liệu này không đụng tới nó. Tên hàm là neo chính, số dòng là neo phụ.

**Quy ước đường dẫn.** Đường dẫn tính từ gốc repo. Các tiền tố viết tắt:

| Viết tắt | Đường dẫn thật |
| --- | --- |
| `PC/` | `node_modules/@getpaseo/client/dist/` |
| `PP/` | `node_modules/@getpaseo/protocol/dist/` |
| `PS/` | `node_modules/@getpaseo/server/dist/server/server/` |
| `PCLI/` | `node_modules/@getpaseo/cli/dist/chunks/` |
| `O/` | `packages/orchestrator/src/` |
| `T/` | `packages/orchestrator/test/` |
| `L/` | `packages/ledger/src/` |
| `H/` | `packages/host/src/` |
| `HP/` | `packages/host-paseo/src/` |
| `C/` | `packages/cli/src/` |

**Nhãn độ tin.**

| Nhãn | Nghĩa |
| --- | --- |
| (không nhãn) | Đã đọc thấy trong mã |
| [SUY LUẬN] | Rút ra từ mã, chưa chạy để kiểm |
| [CHƯA RÕ] | Không kiểm được; lý do ghi ngay tại chỗ |
| [ĐÃ ĐO] | Đo khi viết tài liệu này, trên host giả hoặc trên máy này |

"Bản kiểm kê" là `research/reference-inventory.md`, mô tả hệ thống gốc mà G10 lấy cảm hứng. Các phép đo S1 tới S3 trên Paseo thật nằm ở phần D của `research/g9-paseo-and-code.md`; ở đây chỉ trích, không lặp lại.

---

## 0. Những chỗ kế hoạch giả định khác với thực tế

| # | Kế hoạch giả định | Thực tế |
| --- | --- | --- |
| 1 | `open_workspace` rồi `start_coordinator` trong workspace đó (ROADMAP.md:797–798). | `SessionSpec` không có trường workspace (`H/adapter.ts:36–67`), và `HostAdapter` không có thao tác workspace nào (`H/adapter.ts:172–213`). Ghế mở bằng `client.agents.create({ cwd })` không cha (`HP/paseo-host.ts:351`). Paseo khi đó luôn tạo workspace **mới**, kể cả khi thư mục đã có workspace (`PS/session/workspace-provisioning/workspace-provisioning-service.js:261`, `resolveOrCreateWorkspaceIdForCreateAgent` gọi `createWorkspaceForDirectory`, hàm không bao giờ khử trùng). Mỗi lần `tropero lead`, `manager`, `chief` và mỗi lần `renew` vì thế để lại một workspace riêng. tropero không archive workspace nào kể từ D71 [SUY LUẬN: workspace dồn lại; đo ở D1]. Muốn đặt ghế vào một workspace có sẵn thì adapter cần đường mới: `client.workspaces.ref(id).agents.create(...)` (công khai, `PC/index.js:273–281`). (A1.3, A4) |
| 2 | `prepare_repository` (init hoặc clone) dựa vào Paseo (ROADMAP.md:797). | Daemon không có `git init` ở đâu cả. Clone chỉ có qua RPC nội bộ mang tên GitHub và qua CLI `paseo clone` (`PS/session.js:6243`, `handleProjectGithubCloneRequest`). **Sửa một dòng của `research/paseo-g6-g12.md`:** `paseo project create [path]` gọi `addProject`, tức chỉ đăng ký một thư mục **đã có** (`PCLI/project-C35ROK6W.js`, hàm `g`), không phải `createProjectDirectory`. `packages/git` của tropero cũng chưa có hàm init hay clone. (A3) |
| 3 | "Dự án" của Paseo và của tropero là một. | Dự án Paseo khoá theo **đúng đường dẫn** được mở: `rootPath = resolve(cwd)`, so khớp bằng đường dẫn tương đương (`PS/workspace-registry.js:285`, `getOrCreateActiveByRoot`). Mở một thư mục con hay một worktree liên kết thì thành dự án Paseo riêng [SUY LUẬN: đo ở D8]. Dự án tropero là thư mục Git chung (D57, `packages/definitions/src/trust.ts:37`, `projectKey`), nên mọi worktree là một dự án. Một Managed Lead mở trong worktree của tropero là một dự án Paseo khác với Manager của nó [SUY LUẬN]. (A1.2) |
| 4 | `stop_hierarchy` dừng mà giữ phân công, nhánh, worktree và lịch sử (bản kiểm kê, dòng 168). | tropero không có ghế "đã dừng mà còn mở". Đóng một Managed Lead (`O/orchestrator.ts:651`, `closeSeat`) **kết thúc phân công** và bắt đầu gỡ worktree (`O/work.ts:555`, `end`). Giữ ghế mở mà dừng phiên host thì cũng không ổn: phiên Paseo đã archive **sống lại khi nhận bất kỳ tin nào** (`PS/agent/agent-prompt.js:245–256`, `unarchive` mặc định `true`, và `SendAgentMessageRequestSchema` ở `PP/messages.js:1263` không có trường tắt). Hộp thư đi sẽ đánh thức nó ở tin kế tiếp. (A5, B4, C8) |
| 5 | Chief là đỉnh thang leo của D19 (ROADMAP.md:806). | Thang leo đi theo **cạnh sở hữu** (`O/orchestrator.ts:2661`, `followUpQuestions`, gọi `ownerOf`). Chuỗi đó dừng ở phiên gốc của cây. Các ghế chỉ nối với nhau bằng quan hệ giám sát suy ra (D58, D69), không có cạnh sở hữu. Hôm nay một câu hỏi trong cây của Lead đi thẳng từ Lead tới người. Manager và Chief không bao giờ nằm trên thang. (B2.1, B6) |
| 6 | Luồng duyệt chung có "lời nhắc không bao giờ im" (ROADMAP.md:804). | Mục duyệt chỉ báo người **một lần** (`told_at`, `O/work.ts:623–626`, `O/submissions.ts:576–577`). Mục trần cây và mục đổi phiên chỉ báo khi trạng thái đổi. Chỉ câu hỏi và cảnh báo trên thang mới được báo lại sau mỗi `humanRepeatMs` (`O/orchestrator.ts:2651–2655`). `Work.decide` ném `internal_failure` với mọi loại lạ (`O/work.ts:729`), và `Work.item` vẽ mọi mục không phải `integrate` thành "gỡ worktree" (`O/work.ts:687–706`). (B2.3) |
| 7 | "Chief chỉ tác động lên cấp dưới trực tiếp" và `stop_hierarchy target` (ROADMAP.md:799–800). | Cấp dưới trực tiếp được **tính lại ở mỗi lần hỏi** (`O/supervision.ts:21`, `supervisorOf`). Một Manager vừa mở thì mọi Lead của dự án đó rời Chief ngay lập tức. Một mục duyệt tạo lúc trước có thể nói về một tập nút khác với tập nút lúc người duyệt. Ngoài ra, dừng cây con của một Manager nghĩa là chạm vào Lead của Manager đó: đây là một ngoại lệ của D58 phải được viết ra (bản kiểm kê cũng ghi ngoại lệ này, dòng 449). (B3, C8) |
| 8 | Thêm bảy tool cho Chief. | Bề mặt tool của Chief nay là **977 trên trần 1 000** [ĐÃ ĐO], còn dư 23. (Tài liệu G9 đo được 906; mô tả `list_staff` và `inspect_staff` đã dài thêm ở G9.) Tool giám sát hiện có nặng từ 105 tới 631. Thêm nữa, Manager trong repo Git **khi có Chief** dùng **2 492**, vượt `WORK_CAPS.manager` 2 300 [ĐÃ ĐO]. `surface.test.ts` chỉ đo Manager trong Git khi chưa có Chief (`T/surface.test.ts:55–62`), nên lỗ này không có ca kiểm nào bắt. Ở G10 thì Chief luôn có mặt. (B1) |
| 9 | `resume_manager` mở lại đúng phiên Manager đã lưu (ROADMAP.md:798; bản kiểm kê, dòng 167). | Ghế tropero đóng là đóng hẳn, không có đường mở lại. Việc còn đứng của một dự án được Manager mở **sau** nhận lại bằng một tin (D89, `O/orchestrator.ts:446–449`). Đổi phiên host của một ghế đang mở là `tropero renew`, và chỉ người làm (D50: "tropero never replaces a session on its own", `O/root-health.ts:154`). (B3, C7) |
| 10 | "Luôn cần người xác nhận" là một ranh giới. | `tropero approve` gọi API điều khiển bằng admin token đọc từ `daemon.json`, quyền 0600 (`C/daemon.ts:421`; `controlRequest`, `C/daemon.ts:452`). Agent có `shell` chạy dưới `bypassPermissions` cùng người dùng hệ điều hành (`HP/paseo-host.ts:134`) [SUY LUẬN: đọc được file đó nếu không bị sandbox chặn; đo ở D10]. Với agent có `shell`, lệnh duyệt là quy ước chứ không phải ranh giới cứng. Chief (`orchestrate`: chỉ `read`, `search`, `skills`) thì không chạy được lệnh. (B2.3) |
| 11 | "Chief dựng dự án từ số không … Manager giao việc" (ROADMAP.md:813). | `delegate_work` đòi **lời của người** trong transcript của Manager (`O/work.ts:269–272`; D70). Prompt đầu của một phiên tạo không cha là một mục `user` thường: adapter chỉ gắn `viaAgent` cho tin tới qua tool call `agent_message` (`HP/paseo-host.ts:566–568`). Nếu Chief truyền một lời mở qua `openSeat({ prompt })`, lời đó sẽ được ghi thành lời của người (`O/intent.ts:91–93`). Ngược lại, nếu không truyền gì thì Manager không giao được việc cho tới khi người nói chuyện với nó. (A4, C6) |
| 12 | "Mỗi tropero daemon một ghế Chief" là việc của G10 (PROGRESS: "Lease một Chief"). | Đã có. Chỉ mục duy nhất `one_chief` (`L/schema.ts:462`), lease của daemon trên sổ cái (`C/daemon.ts`, `LEASE_KEY`), và `requireVacant` (`O/orchestrator.ts:515`). (B3) |
| 13 | Trần chi phí toàn môi trường "không mở thêm việc mới". | Trần cây hôm nay chỉ chặn ở `delegate_agent` và `resume_agent` (`O/orchestrator.ts:2949–2950`, `requireDelegator`). `openSeat`, `delegate_work`, việc mở Managed Lead, `interrupt_agent` và thư đều không qua phép kiểm trần nào. Sổ cái chỉ có tổng cộng dồn, không có nhật ký usage theo thời gian (`L/schema.ts:389`, bảng `trees`), nên một trần "theo ngày" phải thêm bảng mới. (B5) |

---

## Phần A. Paseo 0.18.2 cho gì

### A1. Đọc môi trường

**A1.1 Các lời gọi.** Mọi lời gọi dưới đây đều có trong `PaseoApi` (`PC/index.d.ts:496–506`), trừ chỗ ghi "nội bộ".

| Muốn biết | Lời gọi | Kết quả chính | Công khai? |
| --- | --- | --- | --- |
| Các host nối vào daemon | `client.hosts.list()`; `hosts.client(serverId)` cho một `PaseoApi` của host khác (`PC/hosts/index.d.ts:6–13`) | `HostDirectory` | Công khai. Liên máy là việc của G11 |
| Provider và model | `providers.listModels(provider)` (adapter đã dùng, `HP/paseo-host.ts:281`); `providers.snapshot()`, `listAvailable()`, `waitForReady()` (`PC/index.d.ts:447–473`) | danh sách model, tình trạng provider | Công khai |
| Dự án | `projects.list()` → `{ projects }` (`PC/index.d.ts:151–154`, `PC/index.js:183`) | mỗi dự án: `projectId`, `projectKey`, `projectDisplayName`, `projectCustomName`, `projectRootPath`, `projectKind` ∈ `git`, `non_git`, `directory` (`PP/messages.js:4166`) | Công khai |
| Workspace | `workspaces.list({ filter: { query, projectId, includeBackground }, sort, page: { limit ≤ 200, cursor } })` (`PP/messages.js:1179`) | `entries: PaseoWorkspace[]`, `pageInfo`; phản hồi gốc có thêm `emptyProjects` (`PP/messages.js:4183`) | Công khai. `idPrefix` có trong lược đồ nhưng server bỏ qua |
| Agent | `agents.list({ includeBackground, filter: { labels, projectKeys, statuses, includeArchived }, page })` (`PP/messages.js:821`, `PP/messages.js:1146`) | mỗi agent mang `workspaceId` | Công khai. **Không lọc theo workspace được**: phải lấy hết rồi gom theo `workspaceId` |
| Gợi ý dự án | `project.suggestions.request` (`PS/project-suggestions.js`) | các repo từng có phiên của provider trong 30 ngày | Nội bộ |

Một mục `PaseoWorkspace` là `WorkspaceDescriptorPayload` (`PP/messages.js:3977`). Các trường có ích cho G10:

- nhận diện: `id`, `projectId`, `projectDisplayName`, `projectCustomName`, `projectRootPath`, `workspaceDirectory`, `name`, `title`;
- loại: `projectKind`, `workspaceKind` ∈ `directory`, `local_checkout`, `checkout`, `worktree`, cùng `worktreeSlug`;
- trạng thái: `status` ∈ `needs_input`, `failed`, `running`, `attention`, `done`, cùng `statusEnteredAt`, `activityAt`, `archivingAt`, `background`;
- trình bày: `labels`, `metadata`, `pinnedAt`;
- Git: `gitRuntime` gồm `currentBranch`, `remoteUrl`, `isPaseoOwnedWorktree`, `isDirty`, `aheadBehind`, `aheadOfOrigin`, `behindOfOrigin` (`PP/messages.js:3916`); và `diffStat`.

`gitRuntime` được dựng ở nền sau khi mở (`PS/session.js:5998`, `handleOpenProjectRequest`, cuối hàm có một lần chụp Git chạy ở nền). Ngay sau `open` nó có thể còn rỗng [SUY LUẬN].

**A1.2 Một thư mục thành dự án nào.** `findOrCreateProjectForDirectory(cwd)` (`PS/session/workspace-provisioning/workspace-provisioning-service.js:94`):

- `rootPath = resolve(cwd)`, đúng thư mục được đưa, không đi lên gốc repo;
- loại là `git` hoặc `non_git` theo `getCheckout`;
- `projectKey` từ `deriveProjectKey` (`PS/project-key.js:5`): có remote thì `remote:<host>/<path>`, kèm `#subdir:<đường dẫn>` khi thư mục nằm dưới gốc checkout; không có remote thì `host:<serverId>:<đường dẫn>`;
- `getOrCreateActiveByRoot` (`PS/workspace-registry.js:285`) trả dự án đang hoạt động có `rootPath` tương đương; `projectKey` chỉ được cập nhật lên dự án đó, **không dùng để khớp**.

Vậy hai thư mục khác nhau luôn là hai dự án Paseo, dù cùng một repo. Ngược lại, tropero gom mọi worktree của một repo vào một dự án (D57). Bảng so:

| | Paseo | tropero |
| --- | --- | --- |
| Khoá dự án | đường dẫn đã mở | thư mục Git chung, hoặc chính thư mục nếu không phải repo |
| Thư mục con của repo | dự án riêng [SUY LUẬN] | cùng dự án |
| Worktree liên kết (kể cả của tropero) | dự án riêng [SUY LUẬN] | cùng dự án |
| Hai bản clone | hai dự án, chung `projectKey` nếu chung remote | hai dự án |

**A1.3 Một thư mục thành workspace nào.** Có ba đường, và chúng khác nhau ở chỗ khử trùng:

| Đường | Hàm | Khử trùng theo thư mục? |
| --- | --- | --- |
| `workspaces.open(dir)` | `findOrCreateWorkspaceForDirectory` (`…/workspace-provisioning-service.js:242`) | **Có.** Bỏ workspace nền, lấy workspace đang hoạt động **cũ nhất** ở đúng đường dẫn đó. Không có thì hồi sinh workspace đã archive (A2.1). Không có nữa thì tạo mới |
| `workspaces.create({ source: directory })` | `createWorkspaceForDirectory` (`…:134`) | **Không.** Lược đồ ghi rõ "never deduplicates by directory" (`PP/messages.js:2529–2531`) |
| `agents.create({ cwd })` không cha, không workspace | `resolveOrCreateWorkspaceIdForCreateAgent` (`…:261`) → `createWorkspaceForDirectory` | **Không.** Mỗi lời gọi một workspace mới, hiện ra (không phải nền) |

Loại workspace do `deriveWorkspaceKind` quyết (`PS/workspace-registry-model.js:11`): thư mục không phải Git là `directory`; checkout chính là `local_checkout`; worktree liên kết (có `mainRepoRoot`) là `worktree`. Worktree do tropero tạo (D71) vì thế hiện là `worktree` với `isPaseoOwnedWorktree: false`. Tên hiển thị là tên nhánh, không có nhánh thì là đoạn cuối của đường dẫn (`PS/workspace-registry-model.js:17`).

Hệ quả cho `open_workspace`: trên một thư mục đã có nhiều workspace (của người, của các ghế cũ), `open` trả workspace cũ nhất, không chắc là của ai. Phản hồi `open` cũng **không cho biết** workspace vừa được tạo hay được dùng lại (`PP/messages.js:4403`). Muốn có cờ "dùng lại" thì phải so danh sách trước và sau, hoặc so `createdAt` [SUY LUẬN].

**A1.4 Agent đang chạy trong một workspace.** Không có lời gọi riêng. `agents.list` rồi gom theo `workspaceId` (A1.1). Adapter đã đọc `workspaceId` vào `HostSession.workspaceId` (`H/adapter.ts:12`). Sổ cái tropero **không lưu** workspace nào: không bảng nào, không cột nào mang chữ "workspace" (`L/schema.ts`, `L/ledger.ts`), và lớp điều phối không đọc trường đó.

### A2. Workspace: mở, đổi tên, archive

**A2.1 Mở.** `workspaces.open(cwd)` → `openProject` (`PC/index.js:525`) → `handleOpenProjectRequest` (`PS/session.js:5998`).

- Đường dẫn được mở rộng `~`. Thư mục không tồn tại thì trả `errorCode: "directory_not_found"` và SDK ném lỗi.
- Thư mục **không phải Git vẫn được nhận**: dự án `non_git`, workspace `directory`.
- Mở lại cùng đường dẫn trả lại đúng workspace đang hoạt động: **idempotent**. G9 S2b đã đo điều này trên Paseo thật.
- Đường dẫn của một workspace đã archive thì workspace đó được **hồi sinh** (`ensureWorkspaceRecordUnarchived`, `…/workspace-provisioning-service.js:350`). Kèm theo, `commitUnarchivedWorkspaceAndAgents` (`…:318`) gọi `unarchiveWorkspaceAgents`: **các agent đã bị archive cùng workspace cũng sống lại** (`PS/session.js:396`). Nếu dự án của nó cũng đã archive thì một dự án và workspace mới được tạo.

**A2.2 Đổi tên.**

- Workspace: `handle.setTitle(title | null)` → `setWorkspaceTitle` (`PC/index.js:288`), công khai. `null` hoặc chuỗi rỗng trả về tên suy ra. Cùng việc này có ở MCP `rename_workspace` (`PS/agent/tools/paseo-tools.js:1770`; từ chối workspace đã archive) và CLI `paseo workspace rename`.
- Dự án: `ProjectRenameRequestSchema { projectId, customName }` (`PP/messages.js:861`) → `handleProjectRenameRequest` (`PS/session.js:2984`). SDK công khai **không** có; chỉ có CLI `paseo project rename <project-id> [name] [--reset]`.
- Tự đặt tên: workspace thư mục được tạo kèm agent có prompt thì Paseo lên lịch tự đặt tên (`PS/session.js:3764–3769`, `workspaceAutoName.scheduleForDirectory`). Tên tự đặt có đè một tên đã đặt bằng `setTitle` không thì [CHƯA RÕ]: mã tự đặt tên nằm ngoài các file đã đọc. Đo ở D7.

**A2.3 Archive và "đóng".** `workspaces.archive(id)` → `archiveByScope` (`PS/workspace-archive-service.js:39`):

1. Dừng lệnh setup đang chạy của workspace.
2. `archiveWorkspaceContents` (`…:420`): archive **mọi agent** trong workspace **song song** (`Promise.allSettled`), và giết terminal.
3. Archive bản ghi workspace.
4. Gỡ thư mục **chỉ khi** nó là worktree do Paseo sở hữu và không workspace nào khác còn trỏ vào (`maybeRemoveDirectory`, `…:294`). Worktree của tropero không có dấu sở hữu, nên thư mục ở lại; phản hồi MCP có `directoryLeftBehind` (`…:60–88`, `…:305`).

Workspace không có thao tác "đóng" riêng. Gần nhất là `kill_agent` của MCP (`PS/agent/tools/paseo-tools.js:1723`, `closeAgentCommand`): đóng tiến trình của **một agent** mà không archive. Không tìm thấy cơ chế tự archive một workspace khi agent cuối của nó bị archive [SUY LUẬN: workspace của một ghế đã đóng vẫn hiện trong danh sách; đo ở D1]. Có một khoá daemon `autoArchiveAfterMerge`, mặc định `false` (`PS/config.js:353`); nó archive workspace sau khi một PR được merge. Nó có chạm tới workspace của một ghế tropero không thì [CHƯA RÕ].

### A3. Chuẩn bị repo

Kiểm lại kết luận của `research/paseo-g6-g12.md` (G10, dòng 121–132):

- **Không có `git init`** ở đâu trong daemon. Tìm `"init"` trong `PS/` chỉ ra lệnh `paseo hub init`, không dính tới Git.
- `createProjectDirectory({ parentPath, name })` (`PP/messages.js:2495`, `PS/session.js:6130`): tạo thư mục rồi đăng ký dự án, không chạy Git. Nội bộ.
- Clone (`PP/messages.js:2517`, `PS/session.js:6243`, `handleProjectGithubCloneRequest`):
  - nhận `repo` (`owner/repo` hoặc URL), `cloneProtocol` ∈ `https`, `ssh`, và `targetDirectory`;
  - tạo thư mục cha, từ chối khi đường dẫn đích đã là một checkout;
  - chạy `git clone` vào thư mục tạm `.paseo-clone-*` với hạn 5 phút và trần đầu ra 1 MiB, rồi đổi tên và đăng ký dự án.
  - Nội bộ. CLI: `paseo clone <repo> [--dir <cha>] [--protocol https|ssh]`.
- `addProject(cwd)` (`PS/session.js:6078`): đăng ký một thư mục **đã có**, trả `directory_not_found` nếu thiếu, không tạo workspace. CLI: `paseo project create [path]` gọi đúng hàm này (sửa dòng tương ứng ở `paseo-g6-g12.md`). Nội bộ trong SDK.

Một đường không qua Paseo trông như sau [SUY LUẬN]:

1. Init: `git init -b <nhánh> <dir>`, rồi `git -C <dir> commit --allow-empty -m "…"`. `delegate_work` từ chối nhánh chưa có commit nào (`O/work.ts:256`), nên commit đầu là bắt buộc. Máy chưa đặt `user.name` hay `user.email` thì `commit` hỏng; khi đó phải truyền `-c user.name=… -c user.email=…`.
2. Clone: `git clone <url> <dir>`. Bộ chạy `git` của tropero (`packages/git/src/run.ts:44–58`) bỏ mọi biến `GIT_*`, đặt `GIT_TERMINAL_PROMPT=0` và hạn mặc định 60 giây. Clone cần hạn dài hơn. Repo riêng tư chỉ clone được khi SSH agent hay credential helper đã sẵn sàng, vì Git không được hỏi mật khẩu.
3. Rồi `workspaces.open(dir)` nếu cần một workspace.

Khi một thư mục repo mới xuất hiện trên đĩa, Paseo **không làm gì**: không có bộ theo dõi hệ file nào trong `PS/`. Gợi ý dự án (`PS/project-suggestions.js`) chỉ đọc lịch sử phiên của các provider.

### A4. Mở một phiên gốc ở thư mục hay workspace khác

**Lời gọi.** Có ba đường, cả ba công khai:

| Đường | Agent nằm ở đâu |
| --- | --- |
| `client.agents.create({ config, cwd, title, labels, env, prompt, background?, metadata? })` không `parent` | Thư mục `cwd` (phải tồn tại), trong một **workspace mới** (A1.3) |
| `client.workspaces.ref(id).agents.create(opts)` với `opts` không có `cwd` (`PC/index.d.ts:220`) | Thư mục của workspace: SDK lấy `workspaceDirectory` từ snapshot rồi truyền `workspaceId` (`PC/index.js:273–281`). Không chọn được thư mục con |
| `(await client.workspaces.open(dir)).agents.create(opts)` | Như trên, với workspace cũ nhất ở `dir` |

`resolvePlacement` (`PS/agent/create-agent/intent.js:29`) xếp ưu tiên như sau: `workspaceId` tường minh thắng; không có thì có người gọi (agent cha) mà không có workspace là lỗi, có thì agent con vào workspace và `cwd` của cha (đã đo ở G9 S2); không có nữa thì tạo workspace.

**Các trường của `config`** do adapter dựng (`HP/paseo-host.ts:321–340`):

- `provider`, `modeId`, `thinkingOptionId`, `systemPrompt`, `mcpServers`;
- `toolPolicy.preapproved` (tool MCP dùng không cần hỏi);
- `options` riêng cho Claude: `--tools` và `--strict-mcp-config` (`claudeToolOptions`).

Giới hạn theo provider nằm ở `CAPABILITIES` (`HP/paseo-host.ts:49–53`): Claude giới hạn được tool gốc và cho trước tool MCP; Pi thì không làm được cả hai. `unattended` chọn `bypassPermissions` cho Claude (`HP/paseo-host.ts:134`) và thêm `CLAUDE_UNATTENDED_ENV`.

**Adapter làm gì cho `tropero lead`, `manager`, `chief` hôm nay.**

1. CLI `seat` gửi `POST /control/seat` (`C/main.ts:234–262`).
2. `openSeat` (`O/orchestrator.ts:439`) gọi `seatSetup` (`O/orchestrator.ts:533`). Hàm này dựng system prompt theo vai, đặt `unattended: true`, và với chế độ `orchestrate` chỉ cho `read`, `search`, `skills` (`O/orchestrator.ts:172`). Manager và Chief luôn ở `orchestrate` (`O/orchestrator.ts:174`).
3. `launch` cấp token MCP và gọi `createSession` **không** `parentId`, nên `client.agents.create({ …, cwd })` tạo một workspace mới. Tiêu đề là tên ghế.

**Prompt đầu.** Một phiên tạo không cha mà có `prompt` thì prompt đó vào transcript như một mục `user` thường. Adapter chỉ đánh dấu `viaAgent` cho tin tới qua tool call `agent_message` (`HP/paseo-host.ts:566–568`). `Intents.capture` coi mọi mục `user` không có `viaAgent` và không mang dấu của tropero là lời của người (`O/intent.ts:91–93`). Với `tropero manager "<lời>"` thì đúng là lời của người. Với lời Chief đưa thì không (xem 0.11).

### A5. Dừng nhiều phiên

**Các bậc dừng của Paseo.**

| Bậc | Đường | Nghĩa |
| --- | --- | --- |
| Huỷ lượt | MCP `cancel_agent` ở `/mcp/agents` (`PS/agent/tools/paseo-tools.js:1687`); adapter dùng nó cho `cancelTurn` (`HP/paseo-host.ts:441`); CLI `paseo stop` | Huỷ lượt đang chạy, giữ agent. SDK công khai không có |
| Archive | SDK `agents.ref(id).archive()` (`PC/index.js:501`); adapter dùng nó cho `terminate` (`HP/paseo-host.ts:458`); CLI `paseo archive [--force]` | Xoá mềm: huỷ lượt, đóng tiến trình, gỡ khỏi danh sách, transcript còn |
| Đóng | MCP `kill_agent` (`…/paseo-tools.js:1723`, `closeAgentCommand`) | Đóng tiến trình mà không archive [SUY LUẬN: agent vẫn được liệt kê] |
| Xoá | CLI `paseo delete` | Xoá hẳn |

**Thứ tự lan.** `archiveAgentUnlocked` (`PS/agent/agent-manager.js:1553`) đánh dấu bản ghi, đóng tiến trình của **cha trước**, rồi mới `cascadeArchiveChildren` (`…:1592`). Hàm này đi đệ quy, nên cascade của Paseo là **cha trước con sau**. Con ở workspace khác, hoặc con đang mở thành tab trong app, thì **bị cắt khỏi cha** thay vì bị archive (`…:349`, `shouldDetachFromArchivedParent`). Đây là lý do của G9 S2c. Archive một workspace thì mọi agent bên trong bị archive song song (A2.3).

`stopTree` của tropero tự đi **con trước cha sau** và gọi `terminate` trên từng nút (`O/orchestrator.ts:1501`). Nó không dựa vào cascade, nên con ở workspace khác cũng bị dừng (S1, S2c).

**Tốc độ xác nhận.** G0 đo được `archive()` huỷ lượt trong 3–4 giây và tiến trình biến mất (ROADMAP.md:182). `stopTree` đi tuần tự; với mỗi nút nó gọi `getSession` (nếu nút còn nhiệm vụ mở), `readLastTurn`, rồi `terminate`. Một cây 40 nút vì thế mất cỡ vài phút [SUY LUẬN; đo ở D5].

**Tin tới sau khi archive.** `sendPreparedPromptToAgent` (`PS/agent/agent-prompt.js:245`) có `unarchive = params.unarchive ?? true`, và wire không có trường để tắt (`PP/messages.js:1263`). Vậy **mọi** tin hồi sinh phiên đã archive rồi mở một lượt. Hợp đồng của tropero đã khoá điều này: "a terminated session comes back when it receives a message" (`H/contract.ts:281`). G9 S3 bổ sung: thư mục đã bị gỡ thì phiên nhận tin (`accepted: true`), về `idle`, nhưng vẫn `archived: true`.

Ai gửi được tin như thế: người trong app Paseo, CLI `paseo send`, và MCP `send_agent_prompt` của Paseo. Phía tropero:

- Hộp thư đi không gửi gì cho phiên đã đóng trong sổ cái.
- `closeSession` thu hồi token (`L/ledger.ts:773–777`), nên phiên host sống lại không còn tool tropero nào. Nó vẫn còn tool gốc của mình: một Lead `flexible` sống lại vẫn sửa file được [SUY LUẬN; đo ở D6].

### A6. Lời xin quyền của Paseo

**Paseo có gì.**

- Kiểu `AgentPermissionRequest { id, provider, name, kind: tool|plan|question|mode|other, title?, description?, input?, detail?, suggestions?, actions? }` và `AgentPermissionResponse` ở dạng `allow` hoặc `deny` (`PP/agent-types.d.ts:446–470`).
- Sự kiện `permission_requested`, `permission_resolved`, và `attention_required` với lý do `permission`; thông báo đẩy mang cùng lý do (`PP/agent-attention-notification.d.ts`).
- Trả lời: SDK `handle.pendingPermissions` và `respondToPermission({ requestId, response })` (`PC/index.js:481`), CLI `paseo permit ls|allow|deny`, MCP `list_pending_permissions` và `respond_to_permission` (`PS/agent/tools/paseo-tools.js:2609–2648`).

**tropero hôm nay.** Mọi phiên đều `unattended`, tức Claude chạy `bypassPermissions` và tool MCP của tropero được cho trước. Pi không có lời xin quyền (`permissionRequests: false`, `HP/paseo-host.ts:52`). `TurnWait.status` có giá trị `permission` (`H/adapter.ts:134`), nhưng không đường nào dùng nó cho việc duyệt.

**Vì sao không nên dùng lại cho "cần người xác nhận"** [SUY LUẬN]:

- Một lời xin quyền thuộc về **một agent và một lượt**, và nó **chặn** lượt đó. Điều này ngược với luật của bản kiểm kê ("A model request never blocks waiting for approval", dòng 465) và với D73, nơi tool trả về ngay còn quyết định tới sau.
- Nó không nằm trong sổ cái tropero, nên không có bản ghi ai duyệt cái gì. Nó còn sống qua một lần khởi động lại daemon Paseo không thì [CHƯA RÕ] (đo ở D9).
- Agent khác trả lời được nó: qua MCP `respond_to_permission` nếu thấy MCP của Paseo, hoặc qua `paseo permit allow` nếu có `shell`.
- Pi không có cơ chế này.
- Muốn dùng nó, ghế Chief phải bỏ `bypassPermissions` và không cho trước tool `stop_hierarchy`. Khi đó mọi tool khác cũng phải được liệt kê lại.

Chỗ duy nhất nó có thể giúp: một lớp nhắc phụ trong app Paseo (thông báo đẩy), không phải nguồn của quyết định.

---

## Phần B. Mã tropero hiện tại (bản đồ cho người dựng G10)

### B1. Bảng tool × vai

**B1.1 Số đo** [ĐÃ ĐO]. Đơn vị: số ký tự JSON của tên, mô tả và lược đồ, chia 4, như `size()` của `T/surface.test.ts:27`. Có hai model người cho chọn (`CHOICES`) và các loại agent đi kèm tropero, giống ca kiểm thật. Mỗi tool kèm cỡ riêng của nó.

| Vai | Tool | Tổng | Trần trong `surface.test.ts` |
| --- | --- | --- | --- |
| Agent lá | `report_result` 521, `await_owner` 175, `notify_owner` 95, `read_evidence` 194, `attach_handoff` 139 | 1 124 | `CAPS.leaf` 1 200 |
| Agent tầng giữa, ngoài Git | 5 tool của agent lá + `delegate_agent` 869, `list_agents` 76, `reply_agent` 214, `steer_agent` 140, `interrupt_agent` 278, `resume_agent` 328, `stop_agent` 146, `inspect_agent` 101, `read_agent_transcript` 143 | 3 419 | `CAPS.delegating` 3 600 |
| Agent tầng giữa, trong Git | như trên, `delegate_agent` 1 008 | 3 558 | `CAPS.delegating` 3 600 |
| Lead thường ngoài Git, không cấp trên (`flexible` hay `orchestrate` đều vậy) | `delegate_agent` 1 084, `list_agents`, `reply_agent`, `steer_agent`, `interrupt_agent`, `resume_agent`, `stop_agent`, `inspect_agent`, `read_agent_transcript`, `read_evidence` | 2 705 | `CAPS.lead` 2 800 |
| Lead có Manager phía trên, ngoài Git | + `message_supervisor` 261 | 2 965 | `SEAT_CAPS.supervisedLead` 3 050 |
| Lead thường trong Git, có Manager | `delegate_agent` 1 223 (có `isolation`) + `message_supervisor` | 3 104 | không có trần riêng; `WORK_CAPS.isolation` 150 chặn phần tăng (139) |
| Managed Lead | như Lead trong Git + `submit_work` 452 | 3 556 | `WORK_CAPS.managedLead` 3 600 |
| Manager ngoài Git, chưa có Chief | `list_staff` 105, `inspect_staff` 258, `read_staff_transcript` 188, `read_evidence` 195, `message_staff` 230 | 977 | (chưa đo riêng) |
| Manager ngoài Git, có Chief | + `message_supervisor` | 1 237 | `SEAT_CAPS.manager` 1 250 |
| Manager trong Git, chưa có Chief | 5 tool giám sát + `delegate_work` 631, `integrate_branch` 258, `stop_lead` 185, `end_work` 181 | 2 232 | `WORK_CAPS.manager` 2 300 |
| Manager trong Git, **có Chief** | + `message_supervisor` | **2 492** | **không ca nào đo**; vượt 2 300 |
| Chief (có hay không cấp dưới) | 5 tool giám sát | 977 | `SEAT_CAPS.chief` 1 000 |
| Kênh peer bật | Lead và Manager thêm `list_peers` 80, `message_peer` 241 (+322); Chief thêm 0 | | `SEAT_CAPS.peers` 350 |

Chế độ `orchestrate` không đổi danh sách tool của tropero. Nó chỉ đổi tool gốc (`read`, `search`, `skills`) và system prompt (`O/orchestrator.ts:549–553`, `seatSetup`).

**B1.2 Bảng không có một nguồn duy nhất.** Danh sách của một phiên được ráp từ:

1. `toolsOf` (`O/orchestrator.ts:3206`). Ghế giám sát lấy `supervision.tools` + `work.tools`. Agent và Lead lấy `AGENT_TOOLS`; thêm `delegateTool(...)` + `OWNER_TOOLS` khi `delegableFor` không rỗng; thêm `OWNER_TOOLS` khi còn con (`owns`).
2. `delegableFor` (`O/orchestrator.ts:3160`), phụ thuộc độ sâu (`maxAgentDepth` 2), roster của thư mục, và trường `agents` của định nghĩa.
3. `Supervision.tools` (`O/supervision.ts:105`): `message_supervisor` chỉ khi **lúc hỏi** có cấp trên; peer chỉ khi `peers.enabled` và không phải Chief.
4. `Work.tools` (`O/work.ts:199`): `submit_work` cho Managed Lead; bốn tool giao việc cho Manager khi dự án là repo Git (kiểm `HEAD` và `objects` trong thư mục Git chung); không gì cả khi việc giao bị tắt (`options === null`).
5. Tham số của `delegate_agent`: `isolation` khi đứng trong repo Git; `candidates` chỉ cho Lead (`O/orchestrator.ts:3222`).
6. Ba tập lọc của `callAsUser`: `WORKER_TOOLS`, `MAIL_TOOLS`, `submit_work` (`O/orchestrator.ts:139–143`, `O/orchestrator.ts:1208–1209`).
7. Ngoại lệ `message_supervisor` "tới trễ" của `call` (`O/orchestrator.ts:1826`).

Danh sách tool của một phiên **đóng băng từ lúc nó nối vào** (D59, D66). `tokens.listed` ghi thứ phiên đã thấy, và `Supervision.has` đọc nó (`O/supervision.ts:124`).

**B1.3 Lời gọi bị cấm bị từ chối thế nào.**

- `call` (`O/orchestrator.ts:1820`) dựng lại `toolsOf` cho phiên. Tool không có trong đó thì trả `not_authorized`: "Tool "X" is not available to this session." Lỗi này cũng được tính vào bộ đếm lặp (`noteRepeat`).
- Qua được lớp đó, từng tool còn tự kiểm: `requireStaff` (`O/supervision.ts:134`), `requireWork` (`O/work.ts:475`, khớp theo dự án), `requireDelegator`, `resolveAgent`, `requirePeer`.
- `run` (`O/orchestrator.ts:1844`) **không kiểm vai**: nó tin vào danh sách. Một bảng khai sai là một lỗ thật.
- Các ca kiểm cho lời gọi bị cấm nằm rải rác: tám chỗ khẳng định chuỗi "not available to this session" trong năm file kiểm thử. Không có ca nào đi hết bảng.

**B1.4 Trần.** `T/surface.test.ts:13–25` có `CAPS = { lead 2800, delegating 3600, leaf 1200 }`, `SEAT_CAPS = { supervisedLead 3050, manager 1250, chief 1000, peers 350 }` và `WORK_CAPS = { manager 2300, managedLead 3600, isolation 150, candidates 140 }`. Bốn ca:

1. Ba vai của một Lead ở `/tmp`.
2. Ba ghế, với và không với peer. Manager ở đây nằm ngoài Git.
3. Manager trong Git **khi chưa có Chief**, Managed Lead, và phần tăng của `isolation` và `candidates`.
4. Danh sách của Lead ngoài Git không đổi khi bật việc giao và `candidates`.

Ca thứ năm kiểm playbook chỉ dùng từ có thật. Ghi chú đầu file: "Nâng một trần là một quyết định có ghi lý do trong ROADMAP".

### B2. Hàng chờ của người

**B2.1 Câu hỏi và thang D19.** `followUpQuestions` (`O/orchestrator.ts:2634`), chạy ở mỗi vòng xử lý:

- **Nhắc.** `questionRemindAfterMs = [5 phút, 10 phút]` (`O/types.ts:655`), tức nhắc ở phút 5 và phút 15, chỉ khi chủ đã thật sự nhận câu hỏi và host còn nối.
- **Leo.** Mỗi `questionEscalateAfterMs` (30 phút), tính từ lần leo trước, câu hỏi đi tới **tổ tiên thứ n theo cạnh sở hữu**: vòng `superior = ownerOf(superior)` ở dòng 2661. Người nhận được một notice loại `escalation` và chỉ được thúc agent của chính mình. Phiên gốc không có chủ, nên bậc kế tiếp là người.
- **Tới người.** `escalateQuestion(id, true)` rồi `onNeedsHuman`. Sau đó báo lại mỗi `humanRepeatMs` (30 phút) cho tới khi câu hỏi đóng.
- **Người trả lời** bằng `tropero answer <agent> "<lời>"` (`answerAsUser`, `O/orchestrator.ts:1180`).

Với một agent nằm ngay dưới một Lead: phút 0–30 ở Lead, kèm hai lần nhắc; phút 30 tới người. Agent ở độ sâu 2: phút 30 tới Lead, phút 60 tới người.

Cảnh báo (`alert`, mở với `open: true`) đi cùng thang này (`O/orchestrator.ts:2517`).

**B2.2 Lời khuyên đổi phiên và `undeliverable`.** `RootHealth` (`O/root-health.ts`) giữ lý do trên dòng ghế: `large`, `failing`, `gone`, `undeliverable`.

- `adviseRenew` (dòng 85) đặt `large` khi context vượt `retireContextTokens` (150k).
- `mend` đặt `failing` hoặc `gone`.
- `undeliverable` có khi một tin chạm trần số lần gửi (D67, `deliveryMaxAttempts` 5), hoặc khi host từ chối hẳn một tin (`O/orchestrator.ts:2082`, `O/orchestrator.ts:2107`).
- `advise` (dòng 92) chỉ báo người khi một lý do **mới** xuất hiện.
- Mục trong hàng chờ là `item` (dòng 141), loại `renew`, lệnh kế tiếp `tropero renew <ghế>`.

**B2.3 Mục chờ duyệt (D73).** Bảng `approvals` (`L/schema.ts:615–631`) có các cột:

- `kind`: văn bản tự do, do mã kiểm, nên thêm loại mới không cần dựng lại bảng;
- `project`, `subject` (ví dụ `worktree:12`, `submission:7`), `asked_by` (phiên, có thể null);
- `body`: tropero dựng từ sự thật;
- `confirm`: chữ người phải gõ lại;
- `state` ∈ `open`, `approved`, `denied`, `canceled`;
- `decided_by`, `note`, `created_at`, `told_at`, `decided_at`.

Chỉ mục `approvals_open` bảo đảm mỗi cặp (`kind`, `subject`) có nhiều nhất một mục đang mở.

Ai tạo một mục: **chỉ mã của tropero**, ở hai nơi.

- `Work.settleNow` (`O/work.ts:621`) tạo `remove_worktree` khi phép chứng minh thấy thứ sẽ mất. `askedBy` là Manager đã gọi `end_work`, hoặc null.
- `Submissions.ask` (`O/submissions.ts:569`) tạo `integrate` khi cần người duyệt lần tích hợp. `askedBy` luôn null.

Không tool nào của agent tạo hay quyết một mục. Agent chỉ gây ra một mục gián tiếp, qua `end_work` hay `submit_work`.

Quyết thế nào:

1. CLI `tropero approve <n> [confirm] [--yes]` hoặc `deny <n>` (`C/main.ts:292`).
2. `POST /control/decide`, có kiểm admin token (`C/daemon.ts:270`, `C/daemon.ts:330`).
3. `Orchestrator.decide` (`O/orchestrator.ts:1312`), rồi `Work.decide` (`O/work.ts:713`).
   - Loại `integrate`: chuyển sang `Submissions.decide` (`O/submissions.ts:681`).
   - Loại `remove_worktree`: chờ việc đang chạy trên worktree đó xong (`settling`), kiểm `confirm` (phải là tên nhánh), ghi quyết định bằng `decideApproval` (`L/work.ts:803`, chỉ một lệnh thắng). Từ chối thì worktree thành `kept`. Duyệt thì `inspect` lại ngay rồi `remove(…, force: true)`. Git hỏng thì `reopenApproval` (`L/work.ts:808`) đưa mục về `open`.

Sau khi khởi động lại [SUY LUẬN]:

- Quyết định và hiệu lực chạy trong cùng lệnh của người. Chết giữa hai bước thì mục ở `approved` mà worktree vẫn `ready`.
- Vòng `advance` (`O/work.ts:411`) sẽ `settle` lại. Không còn mục `open` nào, nên `askApproval` tạo một mục **mới** và người bị hỏi lại.
- Với `integrate`, lần nộp ở `integrating` với cờ `approved` đã ghi; `Submissions.advance` đẩy tiếp hàng đợi của dự án.

**B2.4 `tropero inbox` và lệnh thông báo.** `Views.inbox` (`O/views.ts:180`) gom bốn nguồn:

1. cây gần chạm hoặc đã chạm trần (`budget`);
2. ghế được khuyên đổi phiên (`renew`);
3. câu hỏi và cảnh báo trên thang (`question`, `alert`);
4. mục duyệt (`approval`, do `Work.items` dựng).

Mục cần người đứng trước, cũ trước. Trường của một mục: `InboxItem` (`O/types.ts:139–168`).

Lệnh thông báo (`notifyCommand`, D48) chạy bằng `sh -c` mỗi lần `onNeedsHuman` được gọi (`C/daemon.ts:203–236`), với các biến `TROPERO_EVENT`, `TROPERO_SUBJECT`, `TROPERO_SESSION`, `TROPERO_TREE`, `TROPERO_OWNER`, `TROPERO_TITLE`, `TROPERO_WHAT`, `TROPERO_TEXT`, `TROPERO_NEXT`, `TROPERO_WAITING_SECONDS`. Khi nào thì gọi:

| Nguồn | Lúc gọi `onNeedsHuman` |
| --- | --- |
| Trần cây | Khi mốc đổi (`O/budget.ts:111`) |
| Đổi phiên | Khi có lý do mới (`O/root-health.ts:93`) |
| Thang | Lúc tới người, rồi mỗi 30 phút (`O/orchestrator.ts:2652–2654`, `2671–2672`) |
| Duyệt | Một lần, khi `told_at` còn null (`O/work.ts:623–624`, `O/submissions.ts:576–577`) |

**B2.5 Thứ dùng lại được cho `stop_hierarchy` và `prepare_repository`, và thứ chỉ của việc gỡ worktree.**

| Dùng lại được nguyên | Riêng của việc gỡ worktree hôm nay |
| --- | --- |
| Bảng `approvals`; `askApproval`, `openApprovals`, `decideApproval`, `reopenApproval`, `noteApprovalTold` (`L/work.ts:766–814`) | Chữ của mục: `what`, `done` (`O/work.ts:687–706`) |
| Lệnh `tropero approve` và `deny`, route `decide`, đối số `--yes` | Nhánh xử lý trong `Work.decide`; `confirm` là tên nhánh |
| Loại `approval` trong `InboxItem`, cùng `next: ["tropero approve <n> …", "tropero deny <n>"]` | Subject `worktree:<id>`; bảng `settling` và `retries` |
| `onNeedsHuman` và lệnh thông báo | Phép chứng minh "không mất gì" của D72 |

Còn thiếu cho một luồng chung: bảng đăng ký loại (dựng mục, quyết, áp hiệu lực); lời nhắc lặp; một tin báo cho phiên đã xin (`asked_by`) khi mục được quyết. Hôm nay Manager biết kết cục qua báo cáo công việc (D76), không qua tin của luồng duyệt.

### B3. Ghế

**Mở.** CLI `tropero chief|manager|lead [--provider] [--cwd] [--mode] [--title] ["<lời>"]` (`C/main.ts:234`) → `openSeat` (`O/orchestrator.ts:439`).

- `requireVacant` (`O/orchestrator.ts:515`): mỗi sổ cái một Chief, mỗi dự án một Manager; sổ cái giữ cùng luật bằng hai chỉ mục duy nhất (`L/schema.ts:461–462`). Lead không bị giới hạn số lượng.
- Manager mở trên một dự án còn việc đứng thì nhận việc đó bằng một tin `work_standing`, ghi cùng giao dịch (D89, `O/orchestrator.ts:446–449`).
- CLI in ra cấp dưới và các ghế "câm": cấp dưới mở trước khi có cấp trên nên không có tool viết lên (`C/main.ts:259–266`).

**Đổi phiên.** `tropero renew <ghế>` → `renewSeat` (`O/orchestrator.ts:579`):

1. Hỏi phiên cũ một ghi chú bàn giao.
2. Chép lời người vào sổ cái.
3. Chờ các agent đang được tạo dưới phiên cũ (D54).
4. `renewTrackedSession`.

Phiên host mới lại do `createSession` không cha tạo, nên lại một workspace Paseo mới [SUY LUẬN, theo A1.3].

**Đóng.** `tropero close <ghế>` → `closeSeat` (`O/orchestrator.ts:651`). Managed Lead đi qua `Work.end`; ghế khác đi qua `retireSeat` (`O/orchestrator.ts:667`):

1. Từ chối khi ghế còn agent đang làm.
2. Đóng trong sổ cái, thu hồi token.
3. `terminate` phiên host.
4. Báo cáo kết quả chưa giao, thư chưa đọc, cấp dưới, và cấp trên mới của chúng (`staffNow`).

B22 là thư chưa đọc của ghế bị đóng: người gửi không được báo (ROADMAP.md:1004).

**`supervisorOf`** (`O/supervision.ts:21`), tính từ các ghế đang mở:

| Ghế | Cấp trên |
| --- | --- |
| Lead | Manager đang mở cùng dự án; không có thì Chief; không có nữa thì không ai |
| Manager | Chief, hoặc không ai |
| Chief | không ai |

`staffOf` là chiều ngược lại (dòng 28). `peersOf` là các ghế cùng vai; Chief không có peer (dòng 33).

Lead không Manager **treo ở đâu**: dưới Chief nếu Chief đang mở; không thì không dưới ai. Khi đó nó không có `message_supervisor`. Nếu Chief mở sau, Lead đó vẫn "câm" với Chief cho tới khi được `renew` (D66).

**Chief thấy và làm được gì hôm nay** (chỉ năm tool giám sát):

- `list_staff` (`O/supervision.ts:345`): mỗi cấp dưới một dòng (Manager, và Lead ở dự án không có Manager). Mỗi dòng có trạng thái, các cấp dưới của nó, thư chưa đọc, và số mục đang chờ người.
- `inspect_staff` (dòng 361): lời của người, phân công, các ghế bên dưới (chỉ một dòng mỗi ghế), token, và thứ đang chờ.
- `read_staff_transcript`.
- `read_evidence`: chỉ trong cây của cấp dưới **trực tiếp** (`oversees`, dòng 113).
- `message_staff`.

Chief không có tool dừng, tool giao việc, `message_supervisor` hay peer.

**Điều chặn Chief chạm vào Lead của Manager.**

1. `requireStaff` (`O/supervision.ts:134`) từ chối mọi tên không nằm trong `staffOf(caller)`, kèm lời chỉ đường: "It answers to manager-1".
2. Tool giao việc chỉ có cho vai `manager` (`O/work.ts:202`), và `call` kiểm danh sách trước khi chạy.
3. `requireWork` khớp phân công theo **dự án** chứ không theo người gọi (`O/work.ts:475–477`). Nếu một bảng tool khai nhầm `delegate_work` cho Chief, chỉ lớp danh sách chặn được nó.

### B4. Các đường dừng

| Đường | Dừng cái gì | Thứ tự | Ghi gì | Chết giữa chừng |
| --- | --- | --- | --- | --- |
| `tropero stop <agent>` hoặc `stop_agent` | Agent và cây con | `stopOpenTask` (`O/orchestrator.ts:1482`): ghi ý định `STOP_AGENT` vào `operations` **trước** khi chạm host, rồi `stopTree`: con trước cha sau; mỗi nút: đo usage, đọc lượt cuối, đặt `idle`, `terminate`, rồi một giao dịch `endBySystem` + `closeSession` + `closeOwnership`. Nút không dừng được thì giữ nó cùng mọi tổ tiên (`kept`) | Kết quả `canceled` mang lý do `stopped`; notice `operator` cho chủ (`stopAsUser`, `O/orchestrator.ts:1255`) | `recoverStops` (`O/orchestrator.ts:1587`) làm nốt ở lần khởi động sau, trong cửa sổ 10 phút; kết quả đi bằng tin |
| `tropero stop <ghế>` | Mọi agent trực tiếp còn nhiệm vụ của ghế, mỗi agent kèm cây con | Từng agent một (`stopEach`, `tolerant`). **Bản thân ghế không bị dừng** | Như trên | Như trên |
| `stop_lead` (Manager) | Agent của một Managed Lead, rồi lượt đang chạy của Lead | `stopAgents` rồi xếp một tin `work_stop` với `behavior: "interrupt"` vào hộp thư đi (`O/work.ts:503–526`, D84) | Tin cho Lead; ghế và phân công giữ nguyên | Tin đã nằm trong hộp thư đi thì vẫn tới |
| `end_work` (Manager) và `tropero close` trên Managed Lead | Ghế Lead, rồi worktree | Từ chối nếu còn agent làm (`O/work.ts:529`); `Work.end` → `closeLead` (= `retireSeat`, trong cùng giao dịch chuyển phân công `open` → `ending` và bỏ lần nộp), rồi `settle` worktree (D72) | Phân công `ending` rồi `ended`; có thể sinh một mục `remove_worktree` | `advance` gỡ tiếp ở vòng sau |
| `tropero close` trên ghế khác | Ghế | `retireSeat`: đóng trong sổ cái trước, `terminate` sau | `CloseReport` | Chết giữa hai bước thì phiên host còn sống mà không ai dọn: `cleanup` chỉ xét agent (`L/ledger.ts:1400–1408`), và bộ đối soát chỉ xét thao tác tạo và đổi phiên (`packages/runtime/src/reconciler.ts:80–123`) [SUY LUẬN] |
| D26: agent kết thúc không báo cáo | Agent con còn mở | `settle` → `stopOrphans` (`O/orchestrator.ts:2307`, `1569`) → `stopTree` cho từng con | Kết quả `owner_ended` gắn vào kết quả của cha | Lần `settle` sau thử lại (dòng 2307 trả về sớm nếu còn con chưa dừng được) |
| Trần cây (D35) | Mọi agent trong cây; ghế gốc **không** bị dừng | `TreeBudgets.hold` ở mỗi vòng đầy đủ (`O/budget.ts:120`) | `tree_budget_exceeded` | Vòng sau làm lại |
| Trần nhiệm vụ (D28) | Agent cùng cây con | `stopForBudget` (`O/orchestrator.ts:2503`) | `failed`, `budget_exceeded` | |

`stopOpenTask` chạy trong `exclusive`, tức nối đuôi với vòng xử lý nền. Nhiều lệnh dừng vì thế không chạy song song với nhau.

### B5. Ngân sách

**Trần theo nhiệm vụ (D28).** `taskMaxTurns` 50, `taskMaxTokens` 2M, `taskMaxWallMs` 8 giờ (`O/types.ts:669–671`). `budgetOf` (`O/orchestrator.ts:2472`) tính mức dùng, `warnBudget` cảnh báo ở `budgetWarnRatio`, và `stopForBudget` dừng khi chạm trần.

**Trần theo cây (D35, D47, D82).** `treeMaxTokens` 20M (`O/types.ts:673`), nằm trong `TreeBudgets` (`O/budget.ts`):

- `sync` (dòng 79): mốc `warned` và `stopped`;
- `hold` (dòng 120): dừng mọi agent của cây đã chạm trần;
- `requireOpen` (dòng 138): chặn giao mới;
- `add` (dòng 49): `tropero budget <ghế> --add <token>`.

Ghế nào cũng là gốc cây của nó, nên Manager, Chief và mỗi Managed Lead đều có trần riêng (D82).

**Usage được cộng ở đâu.**

- Provider báo theo lượt (Claude): sự kiện `turn_ended` → `ledger.addUsage(phiên, nhiệm vụ, { turns, tokens, cacheTokens })` rồi `budgets.sync(treeId)` (`O/orchestrator.ts:2205–2210`).
- Provider báo theo phiên (Pi): `meter` (`O/orchestrator.ts:2456`) lấy hiệu số so với mốc trước. Nó chạy khi có sự kiện phiên của ghế, trước khi dừng (`stopTree`), lúc dọn (`cleanup`) và lúc đổi phiên. Số của Pi vì thế tới trễ.
- Sổ cái cộng dồn vào `sessions`, `requests` và `trees` trong cùng một giao dịch (`L/schema.ts:389`).

**Một trần toàn môi trường sẽ đọc gì** [SUY LUẬN]. `SUM(tokens)` của bảng `trees`, đã có sẵn và cộng dồn từ đầu sổ cái. Không có nhật ký theo thời gian, nên trần "theo ngày" hay "theo cửa sổ trượt" cần một bảng mới. Trần cộng dồn thì cần một mốc nền, tương tự `tokens_added` của cây.

**Các điểm nhận việc.**

| Điểm | Phép kiểm hôm nay | Trần cây có chặn? |
| --- | --- | --- |
| `delegate_agent` (kể cả `candidates`) | `requireDelegator` → `budgets.requireOpen`, rồi `requireCapacity` (`O/orchestrator.ts:768–775`, `2998`) | Có |
| `resume_agent` | `requireDelegator` (`O/orchestrator.ts:1681`), rồi `requireCapacity` | Có |
| `interrupt_agent` (việc mới cho một agent đang mở) | `requireOpenTask` | Không |
| `reply_agent`, `steer_agent` | | Không |
| `delegate_work` | `requireRoom` (`maxOpenAssignments` 4), `checkLead`, đòi lời của người (`O/work.ts:241–270`) | Không; Managed Lead mở ra là một cây mới, trần mới |
| Mở Managed Lead ở nền (`Work.prepare`) | | Không |
| `openSeat` (CLI; sau này `start_coordinator`) | `seatSetup`, `requireVacant` | Không |
| `renewSeat` | | Không |
| Thư giữa các ghế | Trần số ký tự, số thư chờ, số thư mỗi giờ (`O/supervision.ts:204`) | Không; mỗi lô thư tới một ghế đang rảnh mở một lượt |

### B6. Đỉnh của thang leo hôm nay

- Câu hỏi và cảnh báo của agent: chủ → tổ tiên theo sở hữu → **người** (B2.1). Ghế không nằm trên thang của nhau.
- Thứ của chính ghế (trần cây, đổi phiên, mục duyệt): thẳng tới người.
- Thứ Chief thấy về chúng: số mục đang chờ người trên mỗi dòng `list_staff` (`O/supervision.ts:333`), và mục "Waiting" của `inspect_staff` (`O/supervision.ts:433`). Chỉ đọc.
- Ghế không có kênh để gọi người. Câu hỏi này còn mở (ROADMAP.md:914) và được hẹn chốt ở G10 cùng luồng duyệt (D68).

Nếu Chief thành bậc cuối trước người thì phải đổi [SUY LUẬN]:

1. Bước leo sau phiên gốc đi theo `supervisorOf`, không theo `ownerOf`.
2. `insertNotice({ ownerId })` với một người nhận không nằm trên chuỗi sở hữu. `Views.notice` dò `via` theo chuỗi sở hữu (`O/views.ts:236–239`), nên với người nhận là ghế trên thì `via` rỗng.
3. Lời dặn cho người nhận. D19 cấm cấp trên trả lời thay; Chief lại không chạm được agent (D58). Việc Chief làm được chỉ là thư cho Manager hay Lead.
4. Thời gian tới người dài thêm 30 phút cho mỗi bậc ghế.
5. Ba nhóm việc vẫn đi thẳng tới người, hoặc phải quyết lại: trần cây, đổi phiên, mục duyệt.

### B7. Cấu hình, sổ cái, CLI, host giả

**Cấu hình** (`C/config.ts:92–125`): `paseoUrl`, `port`, `notifyCommand`, `maxRssMb`, `strict`, `rooms`, `lead.provider`, `lead.mode`, `retention.days`, `peers.enabled`, `delegate.models`, `delegate.candidates`, `limits.healthEverySeconds` và các khoá `limits.*` của `LIMITS`. Daemon đọc file lúc khởi động. Riêng `lead.*` được đọc mỗi lần chạy lệnh. Chưa có khoá nào cho thư mục chứa dự án, cho trần toàn môi trường, hay cho việc bỏ qua bước xác nhận.

**Sổ cái bản 19** (`L/schema.ts`, mỗi phần tử của mảng là một bản):

- `sessions`: `role` ∈ `agent`, `lead`, `manager`, `chief`; `kind` ∈ `ordinary`, `managed`; thêm `project`, `mode`, `definition_hash`, `generation`; **không có cột workspace**.
- `operations`: nhật ký ý định, dùng cho `STOP_AGENT`, `CREATE_SESSION`, `RENEW_SESSION`.
- `trees`, `mail`, `past_holders`, `tokens` (cột `listed`).
- `worktrees`, `assignments`, `submissions`, `gate_runs`, `approvals`, `work_reports` (bản 17).
- `results.work` (bản 18); `contests`, `contest_entries` (bản 19).

`approvals.kind` không có CHECK, nên thêm loại không cần dựng lại bảng. Nhưng bảng không có cột cho dữ liệu máy đọc: chỉ có `subject` và `body` dạng văn bản. Ảnh chụp tập nút của `stop_hierarchy` phải nằm trong `subject` hay `body`, hoặc cần một cột mới (bản 20).

**Mặt CLI và route mà G10 sẽ mở rộng.**

| Lệnh | Route (`C/daemon.ts:265–366`) |
| --- | --- |
| `tropero chief` | `POST seat` |
| `approve`, `deny` | `POST decide` |
| `inbox` | `GET inbox` |
| `status` | `GET status` |
| `budget` | `GET` và `POST budget` |
| `call <ghế> <tool>` | `POST call`, đi qua `callAsUser` |
| `stop` | `POST stop` |
| `close` | `POST close` |
| `renew` | `POST renew` |
| `config` | |

`tropero call chief-1 stop_hierarchy …` sẽ đi qua `callAsUser`. Người gọi thay như vậy có cần qua mục duyệt nữa không là câu hỏi phải chốt (C9).

**Host giả** (`H/fake.ts`): chỉ có `workspaceId` dạng `ws_auto_<n>`. Phiên gốc mỗi phiên một id; phiên con cùng thư mục với cha thì dùng chung id của cha (`H/fake.ts:156–157`). Không có `open`, danh sách workspace, dự án, đổi tên hay archive workspace. Hợp đồng (`H/contract.ts`) chỉ khoá "con cùng thư mục chung workspace với cha" (dòng 135) và các luật dừng (243–300).

---

## Phần C. Lựa chọn cho từng hạng mục G10

Mỗi mục có ít nhất hai phương án. Dòng **Đề xuất** là đề xuất của tài liệu này, chưa phải quyết định.

### C1. Một Chief cho mỗi daemon

- (a) Giữ như hiện có: `one_chief` + lease daemon + `requireVacant`.
- (b) Thêm một lease riêng cho Chief, như hệ thống gốc giữ lease độc quyền cho Manager.

**Đề xuất:** (a). Hai cơ chế đã có đủ để bảo đảm một Chief cho mỗi sổ cái, mà mỗi sổ cái chỉ có một daemon. Việc của G10 là tool cho ghế đó.

### C2. `list_environment`

- (a) Chỉ đọc Paseo qua một phương thức adapter mới (ví dụ `environment()`): `projects.list`, `workspaces.list` (nhiều trang), `agents.list` gom theo workspace. Đơn giản, nhưng thiếu thứ chỉ tropero biết.
- (b) Chỉ đọc sổ cái: ghế, dự án còn việc đứng mà không có Manager (thứ thay cho "bản ghi khôi phục Manager" của hệ thống gốc; D89), mục chờ duyệt, dự án đã được tin. Không cần chạm host, nhưng không thấy thư mục nào chưa có ghế.
- (c) Ghép (a) và (b), kèm cờ `complete` khi một nguồn hỏng (host mất, trang bị cắt), và trần số dòng.

Đánh đổi: (c) tốn một tool lớn trên bề mặt đã sát trần (B1). Danh sách workspace của Paseo có thể rất dài vì mỗi ghế một workspace (0.1).

**Đề xuất:** (c), giữ ở mức quan sát (không trao quyền), với trần số mục. Thư mục chưa đăng ký với Paseo chỉ liệt kê được nếu có một thư mục gốc do người cấu hình (khoá mới), vì Paseo không quét đĩa (A3).

### C3. `prepare_repository`

- (a) tropero tự chạy Git sau khi người duyệt: `git init` cộng commit rỗng, hoặc `git clone`, qua `packages/git` với hạn dài hơn. Đúng D2 (không dùng đường nội bộ của Paseo). Phải tự xử lý danh tính Git và mạng.
- (b) Gọi CLI `paseo clone`. Chỉ cho clone, mang giả định GitHub, phụ thuộc gói `@getpaseo/cli` (đang là optional), và không có init.
- (c) Chỉ người làm: Chief in ra lệnh cho người chạy (`tropero prepare …`). Không cần luồng duyệt, nhưng Chief không dựng được dự án "từ số không" như điều kiện hoàn thành đòi.

Ràng buộc chung:

- Đích phải nằm trong một thư mục gốc người cấu hình (khoá mới) [SUY LUẬN: tránh ghi lung tung trên đĩa].
- Dự án vừa chuẩn bị **không được tin** (D80; hệ thống gốc cũng không cho niềm tin truyền sang repo do Chief dựng).
- Kết quả tới Chief bằng tin, vì lời gọi tool trả về ngay.

**Đề xuất:** (a), với một loại duyệt `prepare_repository`. Init và clone đều cần người (ROADMAP.md:797). Không tự mở workspace: đó là bước riêng, như ở hệ thống gốc.

### C4. `open_workspace` và chỗ đặt phiên host của một ghế

- (a) `open_workspace(path)` = `workspaces.open(path)`, trả `id`, `directory`, `workspaceKind`, `projectKind`, `title`. Thêm `SessionSpec.workspaceId` để `start_coordinator` tạo phiên bằng `workspaces.ref(id).agents.create`. `tropero lead/manager` ở CLI vẫn tạo workspace mới như hôm nay. Rủi ro: `open` trả workspace cũ nhất ở đường dẫn, có thể là của người hay của ghế cũ (A1.3), và không có cờ "dùng lại".
- (b) Bỏ khái niệm workspace khỏi Chief. `start_coordinator(path)` tự lo chỗ đặt (`open`, hoặc tạo mới), và `open_workspace` chỉ để người thấy thư mục trong app. Bề mặt nhỏ hơn, nhưng xa kế hoạch.
- (c) Mỗi ghế giữ đúng một workspace của mình: tạo bằng `workspaces.create({ source: directory, title: <ghế> })`, ghi id vào sổ cái (cột mới), và dùng lại id đó khi `renew`. Không còn workspace dồn lại (0.1), nhưng thêm cột sổ cái và đường adapter mới. Archive workspace của ghế khi ghế đóng thì phải cẩn thận với A2.1: mở lại đúng đường dẫn đó sẽ hồi sinh các agent cũ.

**Đề xuất:** (a) cho G10, đi cùng phép đo D1–D3 trước khi chọn có làm (c) hay không. Ghi `workspaceId` của phiên host vào sổ cái thì rẻ và giúp `list_environment` nối ghế với workspace.

### C5. `rename_workspace`

- (a) Chỉ tiêu đề workspace qua `setTitle` (công khai).
- (b) Thêm đổi tên dự án qua CLI `paseo project rename`. Ra khỏi SDK công khai, trái D2.

**Đề xuất:** (a). Phải đo xem tên tự đặt của Paseo có đè lên không (D7).

### C6. `start_coordinator`

Tham số: `role ∈ manager | lead`, `workspace` (hoặc `path`), `provider?`, `mode?` cho Lead, và `message?`.

- (a) Chief gọi thẳng `openSeat` với `cwd` là thư mục của workspace; chỉ ghế cần `workspaceId` (C4).
- (b) Chief chỉ xin; người duyệt (loại `start_coordinator`) rồi tropero mở. An toàn hơn, nhưng chậm, và điều kiện hoàn thành không đòi bước này.

Lời mở và lời của người (0.11), ba cách:

- (i) Không cho `message` khi vai là Manager, hoặc khi Lead sẽ ở dưới một Manager (giống hệ thống gốc). Manager khi đó chờ người nói với nó.
- (ii) Cho `message`, nhưng gửi nó như tin của tropero (mang `SYSTEM_PREFIX` hoặc dấu `<tropero-message id=…>`), để `Intents.capture` không coi là lời của người.
- (iii) Gieo bản ghi lời của ghế mới từ bản ghi lời của Chief, bằng `Intents.seed` như D70 làm cho Managed Lead. Mỗi tin khi đó mang nhãn `said to chief-1`, nên `delegate_work` của Manager phục vụ đúng lời người đã nói với Chief.

Các kết cục nên trả về:

- `started`;
- `already_running`: `requireVacant` báo tên ghế;
- `takes_over_work`: dự án còn việc đứng (D89);
- `partial_failure`: phiên host đã tạo mà sổ cái chưa ghi; bộ đối soát xử lý theo `recovery`.

**Đề xuất:** (a) với (iii) cho Manager và (ii) cho Lead không có Manager. Kèm hai việc: env ceiling chặn ở đây (C12); và chỉ mở được trong dự án mà Chief sẽ thấy ngay sau đó, tức Manager, hoặc Lead ở dự án chưa có Manager. Cách thứ hai giữ cho điều kiện "Chief chỉ tác động lên cấp dưới trực tiếp" đúng ngay sau khi mở.

### C7. `resume_manager`

- (a) Bỏ tool này. `start_coordinator(manager)` trên dự án còn việc đứng chính là việc nhận lại (D89).
- (b) `resume_manager` = `renewSeat` cho một Manager đang mở mà phiên host đã mất (`renewReason: gone`). Đây là quyền mới cho một model, trái D50 ("tropero never replaces a session on its own"), nên cần một loại duyệt.
- (c) Thêm trạng thái "mở lại ghế đã đóng". Trái D56, nơi đóng là hẳn.

**Đề xuất:** (a). Ghi rõ trong ROADMAP rằng kế hoạch đổi, kèm lý do ở 0.9.

### C8. `stop_hierarchy`

**Một ghế "đã dừng" là gì.**

- (i) Đóng ghế (`closeSeat`). Đơn giản, nhưng với Managed Lead nó kết thúc phân công và bắt đầu gỡ worktree, trái với "giữ phân công" (0.4).
- (ii) Ghế ở lại mở trong sổ cái, phiên host bị `terminate`, và một cờ mới (ví dụ `renewReason: "stopped"`) giữ mọi tin trong hộp thư đi (như `heldWhy`, `O/orchestrator.ts:2090`). Người khôi phục bằng `tropero renew`. Giữ được phân công, nhánh, worktree và thư. Phải chặn mọi đường gửi tới phiên đó, vì một tin là đủ để hồi sinh nó (A5). Phải dạy `mend` và `listSessions` rằng phiên đã archive là điều chờ sẵn, không phải "gone".
- (iii) Dừng agent và huỷ lượt của ghế (`cancelTurn`), ghế vẫn sống. Rẻ, nhưng ghế sẽ chạy lại ngay khi có tin, nên chưa phải "dừng".

**Thực thi.**

- (a) Tool tạo một mục duyệt và trả về ngay số mục. Người `tropero approve <n>`. tropero tính lại tập nút lúc đó (0.7): khác với ảnh chụp trong mục thì từ chối và hỏi lại, đúng luật "stale approval never authorizes" của hệ thống gốc. Rồi chạy con trước cha sau.
- (b) Tool chỉ in lệnh cho người chạy (`tropero stop --hierarchy …`), không có mục duyệt. Đơn giản, nhưng không có bản ghi "Chief đã xin".

**Thứ tự** [SUY LUẬN]:

1. Chặn mọi điểm nhận việc trong phạm vi bằng một cờ "đang dừng": `delegate_agent`, `delegate_work`, `Work.prepare` đang chạy, `starting`, `openSeat`.
2. Với mỗi cấp dưới trong phạm vi: nếu là Manager thì xử lý từng Lead của nó trước (`staffOf`). Với mỗi Lead, `stopTree` từng agent con, rồi dừng Lead theo (i) hoặc (ii). Sau đó tới Manager.
3. Phạm vi `all`: cuối cùng là Chief, sau khi báo cáo đã được ghi.

**Bền khi chết giữa chừng.** Một ý định `STOP_HIERARCHY` trong `operations` mang danh sách nút, và một bước khôi phục như `recoverStops`.

**Báo cáo từng nút.** Mỗi nút một dòng: `stopped`, `kept` (nút không dừng được và các tổ tiên của nó), `failed`, kèm tham chiếu kết quả. Báo cáo in ở đầu ra của `tropero approve` và đi tới Chief bằng tin; với `all` thì Chief cũng bị dừng, nên chỉ còn đầu ra CLI và sổ cái.

**Song song.** `stopOpenTask` chạy trong `exclusive`, tuần tự. Các cây con độc lập có thể dừng song song, nếu đo thấy việc dừng tuần tự quá chậm (D5).

**Đề xuất:** (ii) + (a), với cờ "đang dừng" và nhật ký ý định. Phải viết ra ngoại lệ của D58 (Chief dừng được Lead của Manager trong phạm vi đã duyệt), như bản kiểm kê ghi ở dòng 449.

### C9. Một luồng duyệt chung

- (a) Giữ bảng `approvals` (D73). Thêm một bảng đăng ký loại: mỗi loại có `item()`, `decide()` (kiểm lại rồi áp hiệu lực) và `recover()`. Thêm cột `payload` (JSON, bản 20) cho dữ liệu máy đọc. Thêm lời nhắc lặp theo `humanRepeatMs`. Báo kết cục cho `asked_by` bằng tin.
- (b) Gộp vào bảng `notices` cùng thang. D73 đã loại cách này, vì bảng đó đòi `request_id` và CHECK của `kind`.
- (c) Dùng lời xin quyền của Paseo. Không nên (A6).

Câu hỏi phải chốt cùng luồng:

- Người gọi thay bằng `tropero call chief-1 stop_hierarchy …` có cần qua mục duyệt không, vì lệnh đó đã là của người.
- Kênh từ ghế giám sát tới người (ROADMAP.md:914).
- B22: người gửi không được báo khi thư của nó chưa đọc mà ghế nhận bị đóng.
- Món nợ D90: worktree còn file dở cần người duyệt từng cái (ROADMAP.md:963).

Ngoài ra, lệnh duyệt chỉ là quy ước đối với agent có `shell` (0.10).

**Đề xuất:** (a). Lời nhắc lặp áp cho mọi mục duyệt. `tropero call` trên Chief **vẫn** đi qua mục duyệt nhưng tự duyệt ngay, nên bản ghi giống nhau. Một tool báo người riêng cho Chief (bậc cuối) được cân nhắc cùng trần bề mặt.

### C10. Bảng tool × vai có kiểm thử

- (a) Một module khai bảng (vai × điều kiện → tool). `toolsOf`, `callAsUser` và `surface.test.ts` đều đọc bảng đó, và một ca kiểm mới đi hết các ô bị cấm. Các điều kiện phải có trong bảng: trong hay ngoài Git, `managed`, peer bật hay tắt, có cấp trên lúc mở, còn con, độ sâu và định nghĩa giao được, việc giao bật hay tắt, `isolation`, `candidates`.
- (b) Giữ mã như hiện có, thêm một ca kiểm liệt kê các vai rồi gọi mọi tool không có trong danh sách và chờ `not_authorized`.

Đánh đổi: (a) đụng vào chỗ nhạy nhất (`toolsOf`). (b) không chặn được lỗi khai sai, vì ca kiểm đọc cùng nguồn với mã.

Trần bề mặt (0.8):

- Chief cần một trần mới. Ước lượng [SUY LUẬN]: bảy tool, mỗi tool cỡ 150 tới 630 như các tool hiện có, đưa Chief lên khoảng 2 300 tới 3 000.
- Thêm ca "Manager trong Git khi có Chief".
- Ghế Chief đã mở trước G10 chỉ thấy tool mới sau `tropero renew` (D66).

**Đề xuất:** (a) + (b). Ca kiểm của (b) lấy danh sách vai từ một nguồn độc lập với bảng (liệt kê tay), để bắt được lỗi khai sai.

### C11. Chief là đỉnh thang leo

- (a) Sau phiên gốc, leo theo `supervisorOf` (Lead → Manager → Chief), rồi tới người.
- (b) Chỉ thêm Chief: phiên gốc → Chief → người, bỏ qua Manager.
- (c) Không đổi thang. Chief chỉ có một danh sách đọc "đang chờ người" (đã có một phần, B6).

Đánh đổi: (a) cộng 60 phút trước khi tới người, với bước 30 phút. Có thể rút bước cho các bậc ghế. Chief không trả lời thay được (D19) và không chạm được agent (D58), nên việc của nó chỉ là thúc Manager hay Lead bằng thư.

**Đề xuất:** (a), với bước riêng cho bậc ghế (khoá mới). Thứ của chính ghế (trần, đổi phiên, mục duyệt) vẫn đi thẳng tới người, vì chỉ người quyết được chúng.

### C12. Trần chi phí toàn môi trường

- (a) Trần cộng dồn: `SUM(trees.tokens)` trừ một mốc nền, cộng phần người cho thêm. Lệnh kiểu `tropero budget --environment --add`.
- (b) Trần theo cửa sổ (ngày, giờ): cần một bảng nhật ký usage có thời gian (bản 20).

Điểm chặn khi chạm trần: `delegate_agent`, `resume_agent`, `delegate_work`, `Work.prepare` (Managed Lead chưa mở), `openSeat` / `start_coordinator`, và có lẽ `interrupt_agent` (việc mới). Không chặn: `reply_agent`, `steer_agent`, thư, việc đang chạy.

Lưu ý: số của Pi tới trễ (B5), nên trần có thể bị vượt một ít.

**Đề xuất:** (a) cho G10, mục `budget` loại mới trong `tropero inbox`, và lời từ chối nói rõ chỉ người nâng được.

### C13. Host giả và hợp đồng

- (a) Mô hình hoá workspace trong `FakeHost` đúng như A1.3: `open` khử trùng theo đường dẫn (cũ nhất), phiên gốc mỗi phiên một workspace, đổi tên, liệt kê, archive và hồi sinh. Thêm ca vào `H/contract.ts`, chạy được trên cả Paseo thật.
- (b) Chỉ thêm đủ cho tool mới (`open` + `setTitle`), không mô hình hoá việc hồi sinh.

**Đề xuất:** (a). A2.1 (hồi sinh agent khi mở lại đường dẫn) là kiểu bất ngờ mà chỉ một ca hợp đồng chạy trên Paseo thật mới giữ được.

---

## Phần D. Cần đo trên Paseo thật trước khi viết mã

Mọi phép đo dùng một daemon Paseo thử **riêng** (không phải daemon đang phục vụ bộ kiểm thật). Mỗi phép đo ghi lại số, phiên bản và ngày.

| # | Đo gì | Cách đo |
| --- | --- | --- |
| D1 | Workspace có dồn lại không | Trong một thư mục tạm: `tropero manager`, rồi `tropero renew manager-N` hai lần, rồi `tropero close`. Sau mỗi bước đếm `client.workspaces.list({ page: { limit: 200 } })` ở đúng đường dẫn đó, cùng `status` và `archivingAt` |
| D2 | `open` chọn workspace nào | Tạo ba agent gốc bằng `agents.create({ cwd: dir })`, cách nhau một giây. Gọi `workspaces.open(dir)` hai lần: id trả về có phải của workspace cũ nhất, và hai lần có trùng nhau không. So `createdAt` với giờ gọi để xem có suy ra được cờ "dùng lại" không |
| D3 | Tạo phiên gốc trong một workspace có sẵn | `ws = await workspaces.open(dir)`; `a = await ws.agents.create({ config, prompt: "Reply OK" })`. Kiểm `a.current().cwd`, `workspaceId`, `parentId`. Archive `a`: workspace còn hoạt động không, `status` là gì |
| D4 | Mở lại đường dẫn của một workspace đã archive | Như D3 với hai agent; `workspaces.archive(ws.id)`; rồi `workspaces.open(dir)`. Hai agent có `archived: false` lại không, có tiến trình hay lượt nào được mở không (đọc `status`, timeline), và mất bao lâu |
| D5 | Tốc độ dừng | Mười agent rảnh và hai agent đang chạy lệnh `sleep 60`. Đo thời gian `archive()` tuần tự, rồi song song (`Promise.all`). Đo thêm `stop_hierarchy` giả lập: `tropero stop` một ghế có 4 agent, rồi `tropero close`, ghi thời gian từng bước |
| D6 | Phiên của ghế đã đóng sống lại | `tropero lead` (`flexible`), `tropero close`, rồi `paseo send <id> "touch x"`. Phiên có chạy không, có tool tropero không (lời gọi MCP bị từ chối thế nào), file `x` có được tạo không |
| D7 | Tên workspace | Tạo phiên gốc có prompt; ngay sau đó `setTitle("chief-test")`; chờ hết lượt đầu và 30 giây; đọc lại `title` và `name` |
| D8 | Dự án Paseo của một worktree tropero | Chạy một Managed Lead (bộ kiểm của G9); `projects.list()`: worktree có phải dự án riêng không, `projectKey`, `projectRootPath`, và app có gom chúng lại không |
| D9 | Lời xin quyền sau khi daemon Paseo khởi động lại (chỉ cần nếu cân nhắc A6) | Một agent Claude không ở `bypassPermissions` xin chạy `Bash`; `paseo permit ls`; khởi động lại daemon; `paseo permit ls` lần nữa |
| D10 | Agent có `shell` đọc được admin token không | Một agent `generalist` (có `shell`) dưới room của tropero: `test -r ~/.tropero/daemon.json && echo readable`. Nếu đọc được thì thử `curl` route `GET /control/status` với token đó (chỉ đọc) |
| D11 | Prompt đầu của phiên gốc có `viaAgent` không | `agents.create({ cwd, prompt: "X" })` không cha; đọc `readTranscript` qua adapter: mục `user` đầu có `viaAgent` không (theo mã thì không) |
| D12 | `autoArchiveAfterMerge` (ưu tiên thấp) | Bật khoá trên daemon thử; một ghế tropero trong repo có PR được merge; workspace của ghế có bị archive không |

## Phần E. Chưa xác lập được

- Paseo có tự archive một workspace khi agent cuối của nó bị archive không. Không thấy mã nào làm vậy, nhưng chưa đọc hết các bộ quan sát workspace (D1, D3).
- Tên tự đặt có đè tên do `setTitle` đặt không: mã tự đặt tên nằm ngoài các file đã đọc (D7).
- Hồi sinh agent khi mở lại đường dẫn có khởi động tiến trình hay chỉ đổi cờ (D4).
- Lời xin quyền có sống qua một lần khởi động lại daemon Paseo không (D9).
- Room của tropero có chặn agent đọc `~/.tropero` không (D10).
- Khi tropero chết giữa `closeSession` và `terminate` của một ghế: không tìm thấy đường dọn phiên host còn sống, nhưng chưa kiểm hết `packages/runtime` (B4).
- `autoArchiveAfterMerge` có chạm tới workspace của ghế tropero không (D12).
- Kích thước thật của bảy tool mới cho Chief: mới chỉ ước lượng từ các tool hiện có (C10).
