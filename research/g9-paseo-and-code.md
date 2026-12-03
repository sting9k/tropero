# G9: Paseo 0.18.2 và mã tropero hiện tại

Tài liệu nghiên cứu cho G9 (Manager: phân công cho Managed Lead trong worktree riêng, báo cáo, cổng chất lượng, hàng đợi tích hợp, best of N, gỡ worktree có người duyệt). Tài liệu chỉ gom dữ kiện và nêu các lựa chọn. Nó không chọn thiết kế nào. Ngày lập: 2026-12-03.

Mọi khẳng định về Paseo đều đọc từ gói đang cài (`node_modules/@getpaseo/*`, mọi gói đều bản 0.18.2), không lấy từ trí nhớ. Khi viết chỉ chạy `paseo --help` (và help lệnh con), `git --version`, và một file kiểm thử tạm ngoài repo, dùng host giả, chạy bằng `node --test` để đo bề mặt tool. Không chạy daemon Paseo, không tạo agent hay worktree, không mở sổ cái thật.

**Mã đang đổi trong lúc viết.** Cây làm việc có thay đổi chưa commit cho các sửa sau review G8 (D66–D68): `orchestrator.ts`, `supervision.ts`, `types.ts`, `ledger.ts`, `schema.ts` (thêm bản 16), `reconciler.ts`, `outbox.ts`, `ROADMAP.md`. Số dòng ở đây tính theo cây làm việc lúc 11:17 ngày 2026-12-03 và có thể lệch sau khi các thay đổi đó được commit; tên hàm là neo chính.

**Quy ước đường dẫn.** Đường dẫn tính từ gốc repo. Các tiền tố viết tắt:

| Viết tắt | Đường dẫn thật |
| --- | --- |
| `PC/` | `node_modules/@getpaseo/client/dist/` |
| `PP/` | `node_modules/@getpaseo/protocol/dist/` |
| `PS/` | `node_modules/@getpaseo/server/dist/server/server/` |
| `PU/` | `node_modules/@getpaseo/server/dist/server/utils/` |
| `O/` | `packages/orchestrator/src/` |

**Nhãn độ tin.**

| Nhãn | Nghĩa |
| --- | --- |
| (không nhãn) | Đã đọc thấy trong mã |
| [SUY LUẬN] | Rút ra từ mã, chưa chạy để kiểm |
| [CHƯA RÕ] | Không kiểm được; lý do ghi ngay tại chỗ |
| [ĐÃ ĐO] | Đo khi viết tài liệu này, trên host giả hoặc trên máy này |

---

## 0. Những chỗ kế hoạch giả định khác với thực tế

| # | Kế hoạch giả định | Thực tế |
| --- | --- | --- |
| 1 | Kiểm `git status` sạch rồi archive là đủ an toàn (ROADMAP.md:663, 783). | Archive của Paseo xoá bằng `git worktree remove --force` rồi `rm -rf`. Nó xoá cả file bị ignore. Nó không kiểm thay đổi nào. Nó còn archive **mọi agent** trong workspace (A1.4). Phép kiểm của adapter bỏ qua file bị ignore, bị bỏ qua hẳn khi `directory` là `null`, và có một khe thời gian giữa lúc kiểm và lúc xoá (B8). |
| 2 | "Kết thúc phân công khi chứng minh được worktree đã bị gỡ" (ROADMAP.md:662). | Kết quả archive không nói thư mục đã bị xoá hay chưa. Paseo **để thư mục lại** khi lệnh teardown hỏng, khi worktree không do Paseo sở hữu, hoặc khi workspace khác còn trỏ vào nó. Trường `canceled` của phản hồi bị adapter bỏ qua (A1.4, B8). Bằng chứng phải do tropero tự đo bằng Git và hệ file. |
| 3 | `delegate_work` = đặt chỗ, tạo worktree, khởi chạy (ROADMAP.md:658). | Adapter tạo worktree **không có khoá idempotency**. Thử lại, hoặc chết giữa chừng, đều sinh worktree thứ hai. Nhánh đã tồn tại thì Paseo **lặng lẽ tạo nhánh khác**, đặt tên theo slug ngẫu nhiên và mọc từ nhánh cũ. Adapter vứt tên nhánh thật mà Paseo trả về (A1.1, A5). |
| 4 | "Không có đường nào để model tự gỡ worktree mà không qua người duyệt" (ROADMAP.md:688). | Ngoài tropero, Paseo có ba đường gỡ: `paseo worktree archive`, giao diện app, và `autoArchiveAfterMerge` (mặc định tắt). Managed Lead có `shell` nên gọi được cả `git worktree remove` lẫn CLI `paseo`. Lời hứa chỉ đúng với tool của tropero (A1.4, A5). |
| 5 | Báo cáo tự động sau mỗi lượt đi bằng thư D59 (ROADMAP.md:659). | Thư hiện có ba trần, tính theo người gửi: số ký tự, số thư đang chờ, và số thư mỗi giờ (`O/supervision.ts:219–243`). Mỗi lô thư tới một ghế đang rảnh mở một lượt của ghế đó. Vậy N Lead × mỗi lượt sẽ thành nhiều lượt của Manager (B2). Sự kiện hết lượt bị mất khi tropero tắt (A4). |
| 6 | Thay người giữ Manager mà phân công vẫn còn (ROADMAP.md:685). | Bản bàn giao chỉ có phần `work` cho Lead. Với Manager, `work` là `null` (`O/orchestrator.ts:493–503`). |
| 7 | "Mỗi Lead điều cây Agent riêng" (ROADMAP.md:684). | `rootOf`, `subtree` và `depthOf` đi theo chuỗi sở hữu (`O/orchestrator.ts:2502–2516, 2819`). Nếu Manager sở hữu Lead bằng một cạnh sở hữu, mọi Managed Lead của nó **thành một cây** cho làn và cho `maxTreeAgents`. Agent của Lead khi đó nằm ở độ sâu 2, bằng `maxAgentDepth`, nên không giao tiếp được nữa (B1). |
| 8 | Đo làn bằng `git diff --name-only` (ROADMAP.md:671). | Làn là đường dẫn tương đối, **không ghi worktree nào** (`O/lanes.ts:4–28`). `git diff --name-only` không thấy file chưa theo dõi (B3). |
| 9 | `isolation: "worktree"` trên `delegate_agent` (ROADMAP.md:670). | Paseo đặt agent có cha vào **workspace và cwd của cha**, trừ khi có `workspaceId` tường minh. Host giả làm khác: nó dùng đúng `cwd` được đưa (A1.2, B8). |
| 10 | D57: thư mục Git chung "là khoá của dự án". | Kho tin cậy và các lớp định nghĩa agent khoá theo `show-toplevel` (`packages/definitions/src/trust.ts:95`). Một worktree dưới `$PASEO_HOME/worktrees/…` vì thế **chưa được tin**. Managed Lead mất lớp agent của dự án và lớp riêng tư (B10). |
| 11 | Thêm tool cho Manager. | Bề mặt tool của Manager đã dùng 1 167 trên trần 1 250 [ĐÃ ĐO], còn dư 83. Tool nhỏ nhất hiện có là 77, phần lớn từ 140 tới 330 (B4). Thêm nữa, client không hỏi lại danh sách tool giữa các lượt (D66, ROADMAP.md:89): ghế Manager đã mở trước G9 chỉ thấy tool mới sau `tropero renew`. |
| 12 | `integrate_branch` và cổng chất lượng do tropero chạy. | SDK không có thao tác Git nào. `git()` của tropero dùng `execFileSync`: nó chặn vòng sự kiện và không có timeout. Trong mã chưa có chỗ nào chạy lệnh của người dùng (A2, B7). |

---

## Phần A. Paseo 0.18.2 cho gì

### A1. Workspace và worktree

**A1.1 Tạo.** Có hai đường công khai.

- `client.workspaces.create(opts)`.
  - Options là `Omit<WorkspaceCreateRequest,…>` cộng thêm `agent?`, và agent đi kèm này không nhận `worktree` hay `git` (`PC/index.d.ts:92–96`).
  - Client ném lỗi khi `result.error` có giá trị hoặc khi không có workspace (`PC/index.js:196–208`).
  - Lược đồ yêu cầu nằm ở `PP/messages.js:2532–2577`. Nó gồm:
    - `workspaceId` do người gọi chọn, theo regex `^wks_[a-f0-9]{16}$`;
    - `idempotencyKey`, `title`, `metadata`, `background`, `callerAgentId`;
    - `source`: hoặc `directory{path, projectId?}`, hoặc `worktree{cwd?, projectId?, action: "branch-off"|"checkout", refName, baseBranch, branchName, checkoutSource, githubPrNumber, worktreeSlug}`.
- `client.agents.create({worktree})`.
  - Đích worktree có ba chế độ: `branch-off{newBranch, base?}`, `checkout-branch{branch}`, `checkout-pr{prNumber}` (`PP/messages.js:1564–1578`).
  - Phía server, `createWorktreeForRequest` (`PS/agent/create-agent-lifecycle-dispatch.js:10–38`) đặt `worktreeSlug = newBranch` và **không** truyền `branchName`.
  - Worktree vì thế được LLM tự đổi tên nhánh, nếu agent có prompt đầu (`maybeMarkFirstAgentBranchAutoNameEligible`, `PS/paseo-worktree-service.js:175–191`: chỉ khi `branchName === undefined` và là branch-off).
  - `workspaces.create` kèm `branchName` tường minh thì không bị đổi tên.

Paseo trả về gì:

- Descriptor của workspace (`PP/messages.js:3977–4051`): `workspaceDirectory`, `setupStatus`, `worktreeSlug`, `workspaceKind` (`directory|local_checkout|checkout|worktree`), `labels`, `metadata`, `archivingAt`, `status`, `diffStat`, `gitRuntime`, `githubRuntime`.
- `gitRuntime` (`PP/messages.js:3916–3933`): `currentBranch`, `remoteUrl`, `isPaseoOwnedWorktree`, `isDirty`, `aheadBehind`, `aheadOfOrigin`, `behindOfOrigin`.
- Descriptor lúc vừa tạo mang **tên nhánh thật**: `gitRuntime.currentBranch = result.worktree.branchName` (`PS/session.js:4881`, trong `describeCreatedWorktreeWorkspace` từ 4844).
- Handle công khai (`PC/index.d.ts:107–150`):
  - trường: `id`, `projectId`, `directory`, `name`, `status`, `metadata`;
  - hàm: `agents.create`, `current`, `refresh`, `setTitle`, `setMetadata` (cần `entityMetadata`), `setPinned`, `setLabel(name,{assigned})`, `setBaseBranch({baseRef})`, `archive`, `subscribe`.

Worktree được tạo ra sao:

- Đường dẫn là `$PASEO_HOME/worktrees/<projectHash>/<slug>`. Trùng đường dẫn thì thêm `-1`, `-2` (`resolveDefaultWorktreePath`, `PU/worktree.js:1311–1318`).
- Không đưa slug thì slug là `createNameId()` ngẫu nhiên (`PS/worktree-core.js:40`).
- Lệnh Git: `git worktree add <path> -b <branch> --no-track <ref>`. Sau đó Paseo ghi metadata của nó và gieo `paseo.json` (`PU/worktree.js:1322–1372`).
- Tạo hỏng thì Paseo chỉ xoá nhánh checkout vừa fetch (1366–1370).
- Rollback mức workflow (`rollbackCreatedPaseoWorktree`) để lại nhánh branch-off vừa tạo [SUY LUẬN].

Nhánh đã tồn tại:

- `prepareWorktreeBranchOffAtRepositoryRoot` (`PU/worktree.js:1733–1741`) lấy chính nhánh đã có làm điểm bắt đầu (`checkoutRef = branchName`).
- `resolveBranchOffWorktreeSourcePlan` (1742–1750) đặt tên nhánh mới là `resolveUniqueLocalBranchName(desiredSlug)` (2135–2153). Đó là **tên của slug**, tức một tên ngẫu nhiên khi không đưa slug, có thêm `-N` nếu trùng.
- Không có lỗi nào được báo.

Phân giải base:

- Thứ tự thử: `refs/heads/X`, rồi `refs/remotes/origin/X`, rồi `X`. Ref đầy đủ được dùng nguyên văn (`PU/worktree.js:2016–2045`).
- Base là ref remote thì Paseo chạy `git fetch` với timeout 15 giây (`refreshRemoteTrackingBaseRef`, 2053–2079). Đây là truy cập mạng.

Chuyện xảy ra sau khi trả về:

- Lệnh `worktree.setup` trong `paseo.json` chạy **nền**, sau khi lời gọi đã trả về (`setTimeout 0`). Việc tự đặt tên cũng được hẹn ở đó (`PS/worktree-session.js:185–244`).
- Agent có thể bắt đầu khi setup chưa xong.
- Hook `worktree.create.before` và `worktree.create.after` đổi được slug, đường dẫn và nhánh (`PS/worktree-core.js`, `PS/paseo-worktree-service.js:11–80`).

Idempotency bền:

- `handleWorkspaceCreation` (`PS/session.js:3541+`) đi qua `creationService.create({kind:"workspace", key: idempotencyKey ?? requestId, workspaceId})`.
- CreationService (`PS/creation/index.js`) ghi xuống `$PASEO_HOME/creations` (`PS/websocket-server.js:430`), khoá theo `sha([kind, key])`. Cùng khoá khác nội dung thì lỗi `_request_key_conflict`; yêu cầu đã xong thì phát lại snapshot; đang chạy lúc daemon chết thì thành `failed` kèm `outcomeUnknown`. `workspaceId` và `agentId` được giữ chỗ bằng file `.claim` (`claim`, 196–207), sinh sẵn trong `initialRecord` (272–283).
- Client mới nối lại thì quan sát lại và gửi lại, khi có tính năng `creationLifecycle` (`PC/creation/index.js:137–151`). Khoá là `input.idempotencyKey ?? requestId()` (dòng 57).
- Đường cũ (legacy) từ chối id do người gọi chọn (14–15, 46–47).
- Các cờ tính năng nằm ở `PS/websocket-server.js:1491–1530`: `entityMetadata`, `agentRequestReceipts`, `workspaceRequestReceipts`, `creationLifecycle`, `backgroundWorkspaces`, `workspaceBaseBranch`, `checkoutWorktreeList`, `worktreeRefActions`, `workspaceLabels`.

**A1.2 Khởi phiên trong một workspace.**

- `workspaces.ref(id).agents.create(opts)` lấy `workspaceDirectory` từ snapshot và gửi `workspaceId` (`PC/index.js:~275–281`).
- Paseo chọn chỗ đặt agent ở `resolvePlacement` (`PS/agent/create-agent/intent.js:29–40`):
  - có `workspaceId` tường minh: agent chạy ở cwd của workspace đó;
  - không có mà có người gọi (`parent`/`callerAgentId`): agent vào **workspace và cwd của người gọi**, và cwd được yêu cầu bị ghi đè (`config = {...config, cwd: intent.cwd}`);
  - còn lại: dùng cwd được yêu cầu (`createSessionAgent`, `PS/session.js:3692+`).
- Client chuyển `parent` thành `callerAgentId` cộng một nhãn parent (`toDaemonAgentCreateOptions`, `PC/index.js:~32–57`).
- tropero đã đi đúng đường này: có `spec.workspaceId` thì gọi `workspaces.ref(id).agents.create`, không thì `agents.create({cwd})` (`packages/host-paseo/src/paseo-host.ts:288–357`).

**A1.3 Liệt kê.**

- `workspaces.list` (có `subscribe`), `ref`, `open(cwd)`, `create`, `archive`, `subscribe` (`PC/index.d.ts:155–172`).
- Bộ lọc chỉ có `{query, projectId, includeBackground}` (`PP/messages.js:1179`). **Không lọc được theo nhãn hay metadata**: muốn tìm workspace của tropero thì phải tải hết rồi tự lọc.
- `HostSession` của tropero có mang `workspaceId` (`packages/host/src/adapter.ts:12`). `HostAdapter` không có hàm liệt kê hay đọc workspace (`adapter.ts:223–225`).

**A1.4 Archive và xoá.**

SDK chỉ có archive. Không có lời gọi "delete" riêng (`PC/index.d.ts:155–172`).

Lời gọi và kết quả:

- `archiveWorkspace` trong client có `timeout: 0`, tức là chờ tới phản hồi cuối (`PC/daemon-client-core.js:1999`).
- Kết quả: `{requestId, workspaceId, archivedAt, error}` (`PC/index.d.ts:97–102`). Phản hồi của protocol còn có `canceled?` (`PP/messages.js:~4534`). Không có trường nào nói thư mục đã bị xoá.

Paseo làm gì khi archive:

- `archiveByScopeWithPriority` (`PS/workspace-archive-service.js:42–100`) archive **mọi agent** của workspace, cả agent đang sống lẫn agent đã lưu (425–460), và giết các terminal.
- `maybeRemoveDirectory` (295–364) chạy lệnh teardown; teardown hỏng thì thư mục **ở lại**. Nó chỉ xoá khi không workspace nào khác còn hoạt động trên cùng checkout (`isDirectoryUnreferenced`) và worktree do Paseo sở hữu; không thì kết quả là `directoryLeftBehind`. Nó **không kiểm thay đổi chưa commit**.
- `deletePaseoWorktreeAtRepositoryRoot` (`PU/worktree.js:1066–1137`): đòi bằng chứng sở hữu (thiếu thì "Refusing to delete non-Paseo worktree"), gọi plugin remove, chạy `git worktree remove <path> --force` và bỏ qua lỗi, `rm -rf` có thử lại (1249–1275), cuối cùng `prune`.
- Bị xoá: file đã theo dõi có sửa, file chưa theo dõi, file bị ignore, và cả thư mục.
- Còn lại: các commit trên nhánh, chính nhánh đó, và stash (stash là của cả repo) [SUY LUẬN].
- Lệnh `branch -D` duy nhất trong server là ở `PU/worktree.js:1369`, chỉ để rollback một nhánh vừa fetch.

Help của CLI `paseo worktree archive` nói lệnh này "removes worktree and associated branch". Thế nhưng nó gọi `archivePaseoWorktree({worktreePath, scope:"worktree"})` (`node_modules/@getpaseo/cli/dist/chunks/worktree-AXE7WGYP.js`), và trong server không có chỗ nào xoá nhánh. Lời mô tả lệch với mã [CHƯA RÕ: chưa chạy lệnh vì quy tắc cấm tạo hay gỡ worktree].

Undo và restore: `PS/workspace-archive-operations.js` có lane cho từng workspace, cổng `withCheckout` cho từng checkout, và điều phối archive/undo/restore. Các thao tác đó **không** có trong `PaseoWorkspaceActions`.

Paseo tự archive sau khi merge:

- Mã ở `PS/auto-archive-on-merge/index.js:9–78` và `archive-if-safe.js:8–60`; bật bằng `daemon.autoArchiveAfterMerge`, mặc định `false` (`PS/bootstrap.js:267`).
- Điều kiện: PR đã merge, `headSha` khớp, `isDirty === false`, không ahead hay behind so với origin, worktree do Paseo sở hữu. Người dùng bật cờ này thì worktree có PR đã merge biến mất **ngoài tropero**.

Archive lan xuống agent con:

- `cascadeArchiveChildren` (`PS/agent/agent-manager.js:1592–1645`) archive agent con có nhãn parent.
- Con nằm ở **workspace khác** thì chỉ bị tách ra, không bị archive (`shouldDetachFromArchivedParent`).
- Ví dụ: Manager ở checkout chính bị archive, Managed Lead nằm trong worktree riêng thì chỉ bị tách, vẫn sống [SUY LUẬN].

### A2. Git trong SDK, và `git()` của tropero

SDK không có thao tác Git nào:

- `PaseoApi` chỉ có `hosts`, `observeEvents`, `terminals`, `workspaces`, `projects`, `agents`, `providers`, `config` (`PC/index.d.ts:496–506`). Không có merge, status, diff, push hay update-ref.
- Thông tin Git đọc được chỉ là `gitRuntime` và `diffStat` trong descriptor, cộng `setBaseBranch`.
- CLI có `worktree ls/create/archive`. Gọi CLI là đi qua một đường khác SDK công khai.

tropero tự gọi `git` (`packages/host/src/git.ts`):

- `git(cwd, args)` (dòng 5–13) dùng `execFileSync` đồng bộ, nên **chặn vòng sự kiện** suốt lệnh. Không đặt `timeout`; `maxBuffer` để mặc định của Node [SUY LUẬN: 1 MiB, nên `diff` hay đầu ra lớn sẽ ném lỗi]; không cô lập `env` (biến `GIT_*` của tiến trình lọt vào). Nó cắt khoảng trắng ở stdout và ném `git <args> failed: <stderr>`.
- `uncommittedChanges(dir)` (16–20) chạy `status --porcelain --untracked-files=all`, **không** có `--ignored`. Thư mục không tồn tại thì trả `[]`, tức là "sạch". `.trim()` cắt khoảng trắng đầu dòng đầu tiên (chỉ ảnh hưởng hiển thị).
- `branchExists(repo, branch)` (22–29).
- Nơi dùng: `locateProject` (`packages/definitions/src/trust.ts:25–26`), `paseo-host.ts:512`, `fake.ts:298, 311, 322`, `contract.ts:299, 310`, harness của CLI (`packages/cli/contract/harness.ts:105, 211`).
- Chưa có lời gọi nào từ mã sản phẩm tới `createWorktree` hay `archiveWorkspace`. Chúng chỉ có trong adapter, host giả và contract.
- Máy này có `git version 2.54.0`, đủ cho `merge-tree --write-tree` (cần từ 2.38) [ĐÃ ĐO]. Máy người dùng có thể cũ hơn [CHƯA RÕ].

### A3. Tạo phiên cho Managed Lead: tuỳ chọn, và thứ không đổi được

Tuỳ chọn khi tạo:

- `PaseoAgentCreateOptions` (`PC/index.d.ts:192–219`): `idempotencyKey`, `agentId`, `onEvent`, `config`, `cwd`, `parent`, `title`, `env`, `prompt`, `clientMessageId`, `outputSchema`, `images`, `attachments`, `git`, `worktree`, `autoArchive`, `background`, `requestId`, `labels`, `metadata`.
- `config` (`PaseoAgentConfig`, 176–191): `provider`, `modeId`, `thinkingOptionId`, `options`, `systemPrompt`, `toolPolicy`, `mcpServers`.
- Bản tạo trong một workspace bỏ `cwd`: `PaseoWorkspaceAgentCreateOptions = Omit<…,"cwd">` (220).
- Phía protocol: `AgentSessionConfigSchema` (`PP/messages.js:371–384`); `CreateAgentRequestMessageSchema` (1579–1610) có `idempotencyKey` (tối đa 512), `env`, `workspaceId`, `callerAgentId`, `worktree`, `autoArchive`, `background`, `labels`, `metadata`.
- Server đi qua CreationService với `idempotencyKey` và `agentId` của agent (`createRequestedAgent`, `PS/session.js:3490–3511`).
- `SessionSpec` của tropero (`packages/host/src/adapter.ts:36–68`) đã có `workspaceId`, `parentId`, `labels`, `systemPrompt`, `mcpServers`, `capabilities`, `env`, `prompt`, `unattended`, `thinking`, `providerSettings`. Nó **không có** khoá idempotency.

Đổi được sau khi tạo (handle, `PC/index.d.ts:326–380`): `setOptions(patch)`, mà provider phải áp được ngay, không thì từ chối (368–373); `setMetadata` (374–375); `detach`, `archive`, `send`, `reload`.

Không đổi được [SUY LUẬN: handle không có hàm nào để đổi]: `cwd` và workspace; `labels` (G8 đã ghi điều này cho agent); `systemPrompt`; `mcpServers`, trong đó có URL MCP của tropero kèm bearer token (`withDefaults`, `O/orchestrator.ts:2481–2489`); `env`; `toolPolicy`; cha (`detach` chỉ cắt khỏi cha).

Hệ quả:

- Vai, prompt và worktree của Managed Lead cố định trong suốt đời phiên host của nó. Muốn đổi thì phải đổi phiên host (`renewTrackedSession`, `packages/runtime/src/sessions.ts:153–193`).
- Phía tropero, `sessions.kind` chỉ được ghi một lần, lúc `insertSession` (`packages/ledger/src/ledger.ts:636–656`). Không có đường cập nhật nào, nên `kind` đã bất biến sẵn. Hiện không đoạn logic nào đọc `kind`.

### A4. Lịch, vòng lặp, trigger

`PaseoApi` không có lịch, vòng lặp hay trigger nào (`PC/index.d.ts:496–506`).

Lịch (schedule):

- Kiểu ở `PP/schedule/types.js`: nhịp `every{everyMs}` hoặc `cron`; đích `agent{agentId}` hoặc `new-agent{config…}`; kèm `prompt`, `maxRuns`, `expiresAt`. Handler ở `PS/session.js:2630` (`schedule/create`).
- Chỉ tới được qua `scheduleCreate…` nội bộ của DaemonClient (`PC/daemon-client-core.js:5186–5280`), qua CLI `paseo schedule` (create/ls/inspect/logs/pause/resume/delete/run-once/update), hoặc qua MCP của Paseo.
- `paseo heartbeat` (create/update/delete) là prompt lặp của chính một agent.
- Prompt của lịch là một tin user thường. Nó **đi vòng qua hộp thư đi, biên nhận và luật giữ tin (D55) của tropero** [SUY LUẬN].

Vòng lặp (loop):

- Có lược đồ ở `PP/loop/rpc-schemas.js` (lệnh worker, verifier, verify-check) và bảng quyền ở `PS/authorization/operation-permissions.js:128–132`. Không tìm thấy handler trong server [CHƯA RÕ: chỉ thấy trong bundle web-ui].

tropero dùng thứ gì thay:

- Sự kiện host đi vào `attachTracker` (`packages/runtime/src/sessions.ts:239–265`) và `Orchestrator.onEvent` (`O/orchestrator.ts:1891–1930`).
- Gặp `turn_ended`, tropero cộng usage, gọi `budgets.sync`, và với ghế thì `roots.noteCut` hoặc hồi phục. Sau đó `touch` dẫn tới `pump`/`runPump` (1720–1775), rồi `dispatch` (2388).
- Sự kiện đến lúc tropero tắt thì **mất**. Bộ đối soát chỉ đánh dấu lượt không quan sát được (`checkSessions`, `packages/runtime/src/reconciler.ts:126–161`).
- "Tự kích hoạt Manager" chỉ có thể là một tin trong hộp thư đi gửi tới ghế Manager:
  - `dispatch` gom ghi chú, kết quả và thư thành một tin `UPDATES` (2388–2432);
  - nó chờ người nhận hết lượt (`isRunning`, 2400) và gom trong `coalesceMs`, mặc định 1 500 ms (`O/orchestrator.ts:286`);
  - tin `queue` tới một phiên đang rảnh thì mở một lượt [SUY LUẬN: G3 đến G8 đã dựa vào điều này].

### A5. Giới hạn và rủi ro

- **Tạo worktree song song.**
  - `createWorktreeCore` không có mutex. `runWithRepositoryRoot` chỉ là một helper `AsyncLocalStorage` cho repo bare (`PU/git-repository-discovery.js:16–24`), không phải khoá.
  - Bộ lập lịch tiến trình Git giới hạn 64 tiến trình mỗi giây và 8 tiến trình cùng lúc (`PU/git-process-scheduler.js:3–6`). Lệnh tạo chạy ở mức ưu tiên "high".
  - Hai lần tạo cùng lúc trên một repo có thể đụng khoá của Git (`index.lock`, `.git/worktrees`) [SUY LUẬN, chưa đo].
- **Trùng tên.**
  - Đường dẫn trùng thì có hậu tố `-N`. Nhánh trùng thì có nhánh mới mang tên slug, mọc từ nhánh cũ (A1.1).
  - Adapter tạo worktree không có `idempotencyKey`, và chỉ trả `{id, directory}` (`paseo-host.ts:487–504`). Hết thời gian chờ (`createTimeoutMs`, mặc định 180 000 ms, `paseo-host.ts:199`) rồi thử lại sẽ tạo worktree thứ hai, và tên nhánh thật bị mất.
  - Vòng chờ `directory` gồm 60 lần × 250 ms có thể kết thúc với `directory: null` (`paseo-host.ts:499–503`; kiểu cho phép `null`, `adapter.ts:173–176`).
- **Phiên mất cwd.**
  - `assertUsableWorkingDirectory` (`PS/agent/agent-manager.js:69–87`) được gọi trong `normalizeConfig` (4727) với mọi mục đích trừ `history`. Khi cwd đã mất, nó ném "Working directory does not exist".
  - `resolveResumePurpose` (89–104): agent đã archive thì đi đường `history`.
  - Hệ quả: một khi worktree đã bị gỡ, mọi lần gửi tin, `resume_agent` và gửi lại từ hộp thư đi tới phiên đó đều hỏng. Đọc transcript vẫn được [SUY LUẬN].
  - G8 ghi rằng gửi tin tự unarchive một agent (g8-paseo-and-code.md, mục A4). Vậy tin gửi tới Managed Lead đã bị gỡ sẽ unarchive nó rồi hỏng ở bước cwd [SUY LUẬN].
- **Setup chạy nền.** Lead có thể bắt đầu lượt khi `npm install` chưa xong (A1.1).
- **Base là ref remote** thì Paseo chạy `git fetch`, tức đi ra mạng (A1.1).
- **Gỡ ngoài tropero.** CLI, app, `autoArchiveAfterMerge`, và chính Lead qua `shell` đều gỡ được worktree (A1.4).

---

## Phần B. G9 cắm vào mã hiện có ở đâu

### B1. Ghế, vòng đời, cột `kind`, và cây

Đã có:

- Mở ghế: `openSeat` (`O/orchestrator.ts:380–398`).
  - `requireVacant` (412–423) dựa trên index duy nhất.
  - `seatSetup` (426–449): Manager và Chief buộc ở chế độ `orchestrate` (`DEFAULT_MODE`, 158); `capabilities` gồm `read/search/skills`; dùng `supervisorPrompt`.
  - Gọi `launch` với `recovery: "adopt"`.
- Các hàm khác: `supervisionOf` (404–409), `requireSeat` (452–459), `backfillProjects` (462–464), `renewSeat` (472–536; `work` chỉ có cho Lead, 493–503), `closeSeat` (542–586; từ chối khi còn agent mở, chỉ xét `views.openAgents`), `askHandoffNote` (589–617).
- Schema: `sessions.kind` có CHECK `('ordinary','managed')`, mặc định `ordinary` (`packages/ledger/src/schema.ts:10`); `one_manager_per_project` (461) và `one_chief` (462); `openSeats` là mọi phiên `role != 'agent'` chưa đóng (`ledger.ts:679`).
- Cây:
  - `insertSession` đặt `tree_id = id` (`ledger.ts:636–656`);
  - `addOwnership` chỉ dời `tree_id` theo chủ **khi con là `agent`** (`ledger.ts:805–810`);
  - `Ledger.check()` đòi phiên con không phải agent giữ `tree_id` của chính nó (`ledger.ts:1844`).
  - Nghĩa là sổ cái đã chừa chỗ cho "một Lead có chủ mà vẫn là gốc cây của mình".

Còn thiếu: chưa có `ProjectAssignment`, chưa có ghế nào có chủ, chưa có Lead nào mở trong worktree, và chưa chỗ nào ghi `kind = 'managed'`.

Rủi ro:

- **Phép tính cây đi theo sở hữu, không theo `tree_id`.**
  - `ancestors`, `rootOf`, `depthOf` (`O/orchestrator.ts:2502–2516`) và `subtree` (2819–2821) đi theo `everOwnerOf`.
  - Nếu ghi một cạnh sở hữu từ Manager tới Lead, `rootOf(agent của Lead)` sẽ là Manager. Khi đó:
    - `claimLane` so làn trên cả cây của Manager (2759–2767);
    - `requireCapacity` đếm `maxTreeAgents` (mặc định 10) trên mọi Lead của Manager (2701–2708);
    - `depthOf(agent)` bằng 2, chạm `maxAgentDepth: 2` (`O/types.ts:492`), nên `delegableFor` trả rỗng (2827–2834).
  - `stopTree` của Manager sẽ dừng cả các Lead (1249+).
  - Trong khi đó `views.trees` (`O/views.ts:122–137`) và ngân sách (`tree_id`) vẫn coi Lead là gốc. Hai cách tính cây sẽ lệch nhau.
- **`openSeats` coi Managed Lead là ghế.** Nó hiện như một Lead trong `staffOf` của Manager (`O/supervision.ts:28–30`), có lẽ là điều được mong. Nó cũng thành peer của các Lead thường (`peersOf`, 33–35), và được `tropero renew` hay `close` như một ghế người mở.
- **`closeSeat` của Manager** không biết phân công. Đóng Manager khi các Lead còn chạy làm phân công mồ côi, vì `views.openAgents` chỉ đếm con có `openRequestOf` (`O/views.ts:77–90`).

### B2. Giám sát, thư (D59), báo cáo tự động

Đã có:

- Quan hệ giám sát được suy ra, không lưu (D58): `supervisorOf` của Lead là Manager cùng `project` (`O/supervision.ts:21–25`); `staffOf`/`peersOf` (28–35).
- Managed Lead trong worktree có `project = projectKey(cwd)`. Đó là thư mục Git chung, nên khớp với Manager (`trust.ts:37–40`) [SUY LUẬN: đúng với worktree Git thật].
- Manager có tool đọc (`tools`, 102–107): `list_staff`, `inspect_staff`, `read_staff_transcript`, `read_evidence`, `message_staff`, cộng `message_supervisor` nếu có Chief [ĐÃ ĐO].
- `send` (202–255) ghi `insertMail` với `relation` là người gửi đối với người nhận (245). Ba trần: `mailMaxChars` 4 000, `mailMaxWaiting` 5, `mailPerHour` 20 (`O/types.ts:511–513`), cộng việc chặn thư trùng (220–243).
- Thư vào lô `UPDATES` (`formatUpdates`, `O/messages.ts:599`; khối `<seat-message>` ở 665; lời dặn theo `relation` ở 718–729) qua `dispatch` (`O/orchestrator.ts:2388–2432`).
- `handoffMail` (224–235) đưa 10 thư gần nhất vào bản bàn giao.

Còn thiếu: thư do tropero tự viết thay một ghế, con trỏ "đã báo tới đâu" cho từng phân công, và loại mục "báo cáo phân công" trong `formatUpdates`.

Rủi ro:

- **Ai là người gửi.** Báo cáo tự động mang `senderId` của Lead sẽ ăn vào `mailPerHour` và `mailMaxWaiting` của chính Lead. Sáu lượt mà Manager chưa đọc thì bị chặn.
- **Chi phí token.** Mỗi lô tới Manager đang rảnh mở một lượt của Manager. Với N Lead, số lượt Manager tăng gần như theo số lượt Lead, chỉ trừ phần được gom trong `coalesceMs` 1,5 giây.
- **Chồng chéo khái niệm.** D58 nói "giám sát không phải sở hữu", còn G9 cho Manager giao, dừng và tiếp tục Lead. Nếu dùng sở hữu thì thang câu hỏi theo `ownerOf` sẽ leo từ Lead lên Manager (`O/views.ts:233–238`), xem B1.
- **Mất sự kiện.** `turn_ended` mất lúc tropero tắt (A4). Vì thế "sau mỗi lượt" cần một con trỏ bền, ví dụ vị trí transcript hoặc `progressMark` (`adapter.ts:217–221`), thay vì đếm sự kiện.

### B3. Làn (D27) và phép đo làn bằng Git

Đã có:

- `normalizeLane`, `lanesOverlap`, `laneOutside`, `describeLane` (`O/lanes.ts:11–53`). Hằng `WHOLE_DIRECTORY = "."` (5).
- `claimLane` (`O/orchestrator.ts:2721–2781`) tra định nghĩa qua `rosterFor(caller.cwd)`, kiểm làn nằm trong làn của người giao, và kiểm không chồng lên làn của phiên khác trong `subtree(rootOf(caller))`, kể cả các phiên đang khởi tạo (`starting`).
- Nợ "Làn ghi là lời khai" (ROADMAP.md:857) hẹn G9 trả bằng worktree cho từng agent và `git diff`.

Còn thiếu: làn không ghi nó thuộc worktree nào; chưa chỗ nào chạy `git diff`; kết quả chưa có trường "file đã đổi" hay "sửa ngoài làn".

Rủi ro:

- `git diff --name-only <base>...HEAD` chỉ thấy thứ đã commit. Cần thêm `status --porcelain` (gồm file chưa theo dõi) để thấy phần chưa commit [SUY LUẬN].
- Agent cùng cây mà khác worktree thì không còn chồng file. Luật chồng làn hiện tại sẽ từ chối nhầm nếu không xét worktree.
- `git()` đồng bộ (A2): đo làn trên repo lớn sẽ chặn `pump`.

### B4. `toolsFor` và trần bề mặt

Đã có:

- `toolsFor` (`O/orchestrator.ts:1550–1553`) và `toolsOf` (2873–2890): Manager và Chief chỉ nhận `supervision.tools`.
- `call` (1555–1577) kiểm tool có trong danh sách.
- Trần ở `packages/orchestrator/test/surface.test.ts`: `CAPS = {lead: 2800, delegating: 3600, leaf: 1200}` (13); `SEAT_CAPS = {supervisedLead: 3050, manager: 1250, chief: 1000, peers: 350}` (18); đơn vị là ký tự JSON chia 4 (20). Nâng một trần là một quyết định có ghi lý do trong ROADMAP (11).

Đo hiện tại [ĐÃ ĐO]:

| Vai | Đang dùng | Trần | Còn dư |
| --- | --- | --- | --- |
| Lead | 2 698 | 2 800 | 102 |
| Agent giao tiếp | 3 413 | 3 600 | 187 |
| Agent lá | 1 124 | 1 200 | 76 |
| Lead có cấp trên | 2 958 | 3 050 | 92 |
| Manager | 1 167 | 1 250 | 83 |
| Chief | 906 | 1 000 | 94 |

Đo trên host giả, với roster đi kèm và hai model cho chọn, cách dựng giống `surface.test.ts:27–44`, trên cây làm việc có thay đổi D66–D68 (trước các thay đổi đó, Manager là 1 104). Từng tool [ĐÃ ĐO]: `list_agents` 77, `list_staff` 78, `inspect_agent` 101, `steer_agent` 141, `stop_agent` 146, `read_evidence` 195, `inspect_staff` 216, `message_staff` 231, `message_supervisor` 261, `interrupt_agent` 279, `resume_agent` 329, `delegate_agent` 1 078.

Còn thiếu: mọi tool của G9 (`delegate_work`, `stop_lead`, `resume_work`, `integrate_branch`, `remove_worktree`, xem phân công). Thêm `isolation` hay `candidates` vào `delegate_agent` cũng đổ vào phần dư 102 của Lead.

Rủi ro:

- Phần dư 83 của Manager không đủ cho một tool cỡ `stop_agent`. G9 hoặc phải nâng trần, có ghi lý do, hoặc phải gộp tool.
- Mỗi lượt của mọi Managed Lead và mọi agent đều trả tiền cho phần lược đồ thêm vào.
- Danh sách tool chốt lúc phiên nối vào (D66; cột `tokens.listed` của bản 16 đang làm). Tool chỉ hiện theo trạng thái, ví dụ `integrate_branch` chỉ khi có nhánh chờ, sẽ không tới phiên đang chạy. Gọi tool mà danh sách cũ không có thì bị từ chối ở `call` (1555–1577).

### B5. `callAsUser`, `tropero inbox`, `answer`, notice, và luồng duyệt `remove_worktree`

Đã có:

- `callAsUser` (`O/orchestrator.ts:987–1026`) chỉ cho gọi tool có trong `toolsOf`, trừ `WORKER_TOOLS` và `MAIL_TOOLS` (126–128, 992–993). Nó gọi `run(…, "human")`, và với tool trong `TYPED_AS` (133+) thì ghi một notice loại `operator` (1019).
- Hàng chờ của người: `views.inbox` (`O/views.ts:178–189`) gom cây gần chạm hoặc đã chạm trần, gốc nên đổi phiên, và thang câu hỏi/cảnh báo. `InboxItem.kind` là `"question" | "alert" | "budget" | "renew"` (`O/types.ts:133–138`). Daemon chạy `notifyCommand` với biến `TROPERO_EVENT` (`packages/cli/src/daemon.ts:194–222`).
- Notice: bảng `notices` có CHECK `kind IN ('question','note','escalation','answered','alert','operator')` và `request_id NOT NULL` (schema v9, `schema.ts:411–431`). CLI `answer` ở `packages/cli/src/main.ts:519`; route `POST answer` ở `daemon.ts:315`.

Còn thiếu: một mục "chờ duyệt" không gắn với `request` nào; lệnh `tropero manager remove` có xác nhận gõ tay (hiện `manager` chỉ mở ghế: `seat(...)`, `main.ts:227, 651–653`); một loại `InboxItem` mới.

Rủi ro:

- Dùng lại `notices` buộc phải dựng lại bảng, vì đổi CHECK trong SQLite là rebuild. Cột `request_id NOT NULL` cũng không hợp với một lời xin gỡ.
- `callAsUser` cho người gọi **mọi** tool trong danh sách của phiên. Nếu `remove_worktree` nằm trong danh sách của Manager, người gọi thay được nó, và đó không phải luồng gõ xác nhận.
- `notifyCommand` nhận `TROPERO_TEXT` do model viết. Lời xin duyệt chỉ là dữ liệu.

### B6. Trần token của cây (D35/D47) và trần theo phân công

Đã có:

- `TreeBudgets` (`O/budget.ts:26–192`): `sync` (79–113) tính lại hai mốc; `hold` (120–135) dừng mọi agent còn mở trong cây đã chạm trần; `requireOpen` (138–152) chặn giao thêm.
- Trần mặc định `treeMaxTokens` 20 000 000 và `budgetWarnRatio` 0,8 (`O/types.ts:96–101, 502–503`).
- Trần theo nhiệm vụ (D28) gồm `taskMaxTurns`, `taskMaxTokens` và `taskMaxWallMs` (`budgetOf`, `O/orchestrator.ts:2180–2187`). Nó chỉ áp cho `request`.
- Usage của phiên gốc được đo trong `onEvent` (1903, 1913–1918).

Còn thiếu: trần theo phân công, và trần cho N ứng viên của best of N.

Rủi ro:

- Nếu Lead là gốc cây (`tree_id` của chính nó), "trần theo phân công" trùng với "trần theo cây" của Lead. Lượt của Manager tính vào cây của Manager, và không trần nào chặn tổng các phân công của một Manager.
- `hold` chỉ dừng con có `openRequestOf` (`O/budget.ts:126`). Một Managed Lead không có `request` thì không bị dừng khi cây của Manager chạm trần.

### B7. Sổ cái: schema v15, `check()`, các operation và cửa sổ sập

Đã có:

- `MIGRATIONS` có 15 bản đã commit; cây làm việc thêm bản 16 (`tokens.listed`, `outbox.attempts_base`, D66/D67, `schema.ts:506–512`), nên bảng của G9 sẽ là bản 17 nếu bản 16 vào trước. Bảng `operations` ở `schema.ts:76–85`, `mail` ở 467–481, `past_holders` (v15) ở 498–504, `trees` ở 389–405.
- `Ledger.transaction` chỉ nhận hàm đồng bộ (`ledger.ts:606–632`).
- `beginOperation`/`settleOperation`/`openOperations` (1670–1695). `prune` xoá các operation đã chốt (1745). `expire` theo D64 (1763+).
- `check()` (1828–1855) kiểm: integrity, khoá ngoại, `confirmed`↔biên nhận, thành viên cây, và tổng của cây.
- Mẫu tạo phiên trong `createTrackedSession` (`packages/runtime/src/sessions.ts:56–124`): ghi ý định; `host.createSession` gắn nhãn `tropero.op`; rồi trong một giao dịch `insertFromIntent`, `recordObservation`, `onCommit`, `settle committed`. Ghi sổ hỏng thì `terminate` phiên host rồi rollback.
- Bộ đối soát `recoverOperations` (`packages/runtime/src/reconciler.ts:76–124`) tìm phiên host theo nhãn. Mọi `kind` khác `CREATE_SESSION` hay `RENEW_SESSION` đều bị đánh `unresolved` (89–92).
- `delegate` (`O/orchestrator.ts:625–708`) giữ chỗ đồng bộ bằng `starting.set` trước lần `await` đầu tiên, gọi `claimLane`, rồi `launch` với `recovery: "discard"` và `onCommit` ghi `request` trong cùng giao dịch. Nó dùng `cwd: caller.cwd`, `parentId: caller.hostSessionId`.

Còn thiếu: một operation nhiều bước cho `delegate_work` (giữ chỗ, rồi worktree, rồi phiên). Chưa có bảng nào cho phân công.

Cửa sổ sập của `delegate_work` nếu ghép thẳng các mảnh hiện có [SUY LUẬN]:

| Chết sau bước | Còn lại trên host | Hiện có ai dọn? |
| --- | --- | --- |
| Ghi ý định | Không có gì | Ý định ở trạng thái `unresolved` mãi |
| `workspaces.create` đã gửi, chưa có phản hồi | Có thể có một worktree, tên nhánh chưa biết | Không. Adapter không có khoá idempotency, và không liệt kê được workspace |
| Worktree xong, chưa tạo phiên | Worktree và nhánh mồ côi | Không |
| Phiên đã tạo, chưa ghi sổ | Phiên có nhãn `tropero.op` ở trong worktree | Bộ đối soát chỉ biết `CREATE_SESSION` |
| Đã ghi sổ | Đầy đủ | Có |

CreationService của Paseo (A1.1) cho phép dùng lại cùng `idempotencyKey` và `workspaceId` (`wks_…` chọn trước, ghi trong ý định) để hỏi lại "đã tạo chưa" sau khi khởi động lại. Adapter hiện không dùng tới.

Rủi ro: `git()` không chạy được trong `ledger.transaction`, vì giao dịch chỉ đồng bộ còn Git là lệnh ngoài. Các bước Git của `integrate_branch` cũng phải theo mẫu ý định rồi xác nhận.

### B8. Host giả, hợp đồng adapter, `world.ts`, `harness.ts`

Đã có:

- `HostAdapter.createWorktree(spec)` và `archiveWorkspace(id, {requireClean})` (`adapter.ts:223–225`). `WorktreeSpec{repoPath, baseRef, branchName}` (167–171). `HostWorkspace{id, directory}` (173–176).
- Paseo (`paseo-host.ts`):
  - `createWorktree` (487–504) gọi `workspaces.create({source:{kind:"worktree", cwd, action:"branch-off", refName: baseRef, branchName}})`;
  - `archiveWorkspace` (506–527) gọi `refresh`, và **chỉ** kiểm `requireClean` khi `workspace.directory` có giá trị (511). Nó không đọc `canceled`, và không kiểm thư mục đã mất.
- Host giả (`packages/host/src/fake.ts`):
  - `createWorktree` (294–302) chạy `git worktree add -q -b`. **Nhánh trùng thì lỗi**, Paseo thì đổi tên. Workspace nằm trong một `Map`;
  - `archiveWorkspace` (304–324) chạy `worktree remove --force`, **không archive agent** của workspace;
  - `createSession` (134–179): `workspaceId = spec.workspaceId ?? workspace của cha ?? ws_auto_N`, cwd lấy nguyên. Paseo ghi đè cwd theo cha (A1.2);
  - `archive` lan xuống con (262–270).
- Hợp đồng: một ca duy nhất (`packages/host/src/contract.ts:294–311`). Archive khi có thay đổi bị từ chối. Archive khi sạch thì gỡ thư mục và giữ nhánh.
- `world.ts` (`packages/orchestrator/test/world.ts:73–187`): Lead mở ở `/tmp` (110); `project()` (24–28) tạo thư mục trống **không phải repo**; chưa có helper nào dựng repo Git; `quiesce` kiểm `ledger.check()` (225–231).
- `harness.ts` (`packages/cli/contract/harness.ts`): `git init -b main` rồi ghi `README.md` **mà không commit** (105–106); `newProject` cũng vậy (209–214). Branch-off từ `main` cần ít nhất một commit [SUY LUẬN].

Còn thiếu ở adapter: liệt kê và đọc workspace, idempotency khi tạo, tên nhánh thật khi tạo, bằng chứng thư mục đã gỡ, và các hành vi của Paseo cho ca hợp đồng (nhánh trùng, archive cả agent, ghi đè cwd).

Rủi ro: test xanh trên host giả không bảo đảm gì cho các nhánh mà Paseo xử lý khác.

### B9. CLI và route của daemon

Đã có:

- Lệnh: `run` (`packages/cli/src/main.ts:632–690`), gồm `serve`, `inbox`, `budget`, `renew`, `answer`, `lead|manager|chief`, `close`, `status`, `stats`, `call`, `stop`, `intent`, `audit`, `config`, `definitions`, `room`, `trust`, `untrust`.
- Route (`packages/cli/src/daemon.ts:248–342`): GET `status`, `trees`, `intent`, `audit`, `inbox`, `budget`; POST `renew`, `budget`, `seat`, `close`, `answer`, `call`, `stop`.
- Thiết lập: `peers.enabled` và các khoá `limits.*` (`packages/cli/src/config.ts:88–118`).

Còn thiếu: lệnh con cho `manager` (hiện vị trí thứ hai là tên ghế hay prompt: `seat`, `main.ts:227–259`); route cho phân công, duyệt gỡ và tích hợp; khoá cấu hình "repo đã duyệt trước" (ROADMAP.md:688), "tự kích hoạt Manager" (666) và khai báo cổng (673).

Rủi ro: `tropero call <manager> remove_worktree` đi qua `callAsUser` sẽ là một đường duyệt thứ hai (B5).

### B10. Tin cậy và roster trong worktree

Đã có:

- `locateProject` (`trust.ts:22–31`) và `projectKey` (37–40) theo D57.
- `resolveRosterDirs` (91–106) kiểm tin cậy bằng `project.root`, tức `show-toplevel` (95).
- Daemon nạp roster theo cwd của từng phiên (`daemon.ts:185`).
- `delegableFor` và `claimLane` gọi `rosterFor(caller.cwd)` (`O/orchestrator.ts:2722, 2829`).

Rủi ro:

- Worktree do Paseo tạo có `show-toplevel` là `$PASEO_HOME/worktrees/<hash>/<slug>`, nên không nằm trong `trust.json`.
- Managed Lead vì thế chỉ thấy lớp bundled và global. Nó **mất** lớp `.tropero/agents` của dự án, và lớp riêng tư ở `<git common dir>/tropero/agents`.
- Lớp riêng tư dùng `gitCommonDir` nên đáng lẽ khớp, nhưng cũng bị cổng `trusted` chặn (103).
- `.tropero/agents` trong worktree là bản ở commit base, không phải bản trong checkout chính [SUY LUẬN].

---

## Phần C. Các quyết định G9 cần chốt

Mỗi quyết định có hai hoặc ba phương án, kèm hệ quả cho G10 (Chief), G11 (liên máy, trigger) và G12 (plugin, phát hành 1.0). Tài liệu không chọn.

**C1. Managed Lead là gì trong sổ cái.**

- (a) Ghế `role='lead'`, `kind='managed'`, cộng một cạnh sở hữu từ Manager.
  - Phải tách `rootOf/subtree/depthOf` khỏi chuỗi sở hữu khi gặp một ghế (B1).
  - Thang câu hỏi sẽ leo từ Lead lên Manager.
- (b) Ghế `kind='managed'`, không có cạnh sở hữu, nối với Manager bằng bảng phân công.
  - Cây, làn và độ sâu giữ nguyên.
  - Quyền dừng và tiếp tục phải kiểm qua bảng phân công.
- (c) Phân công là một `request` loại mới giao cho phiên Lead.
  - Dùng lại được trần nhiệm vụ, `hold` và evidence.
  - Mọi chỗ ngầm hiểu "có `openRequestOf` thì là agent" sẽ đổi nghĩa (`O/orchestrator.ts:2642, 2702, 2762`).
- G10:
  - (a) cho `stop_hierarchy` dùng lại `stopTree`;
  - (b) buộc luật "Chief không điều khiển Lead của Manager" (ROADMAP.md:712) phải kiểm ở hai đường.
- G11: Lead liên máy không có cạnh sở hữu cục bộ, nên (b) khớp hơn [SUY LUẬN].
- G12: panel vẽ cây bốn tầng từ đúng một quan hệ, hoặc từ hai.

**C2. `ProjectAssignment` lưu ở đâu.**

- (a) Bảng mới (migration kế tiếp): `repo`, `base`, `lead_id`, `workspace_id`, `branch` thật, `cursor`, `gates`, kèm bất biến mới trong `check()`.
- (b) Lưu trên Paseo bằng `metadata` hoặc `setLabel` của workspace; sổ cái chỉ giữ id.
  - Tìm lại phải liệt kê toàn bộ (A1.3).
  - Cần cờ `entityMetadata`.
- (c) Ghép vào `requests` (xem C1c).
- G10: Chief đọc phân công của mọi dự án.
- G11: trigger khởi động Manager theo repo, nên khoá theo repo phải là khoá của D57.
- G12: plugin đọc phân công qua giao diện tiến trình, không đọc sổ cái (ROADMAP.md:742). (b) thì app Paseo thấy được nhưng hai nguồn có thể lệch.

**C3. Đường tạo worktree.**

- (a) `workspaces.create` có `branchName` tường minh, `idempotencyKey` và `wks_…` chọn trước, rồi `workspaces.ref(id).agents.create`.
  - Không bị LLM đổi tên nhánh.
  - Nhánh trùng vẫn bị đổi tên lặng lẽ, nên phải đọc `gitRuntime.currentBranch`.
- (b) Một lời gọi `agents.create({worktree})`.
  - Gọn hơn.
  - Nhánh có thể bị LLM đổi tên (A1.1), nên phải đọc lại.
- (c) tropero tự chạy `git worktree add`, rồi đăng ký với Paseo bằng `source: directory`.
  - Paseo không tự xoá thư mục đó (`directoryLeftBehind`, A1.4).
  - Gỡ là `git worktree remove` của tropero, không `--force`, và lệnh tự từ chối khi còn thay đổi.
  - Mất `setup` của `paseo.json` và vị trí mặc định.
- G10: `prepare_repository` và `open_workspace` dùng chung đường này.
- G11: worktree trên máy khác chỉ tạo được qua Paseo ở máy đó, nên (c) cần một tác nhân tropero ở đó.
- G12: "nâng Paseo mà không sửa mã ngoài `host-paseo`" (ROADMAP.md:759). (c) bớt phụ thuộc vào hành vi archive.

**C4. Phục hồi khi sập giữa `delegate_work`.**

- (a) Một operation kind mới có các mốc trong payload: khoá idempotency, `wks_…` chọn trước, nhãn `tropero.op`. Bộ đối soát hỏi lại Paseo theo từng mốc.
- (b) Ba operation nối tiếp (giữ chỗ, worktree, phiên), mỗi cái tự chốt. Phiên dùng lại `createTrackedSession`.
- (c) Bù trừ: lúc khởi động, worktree hay phiên mang nhãn tropero mà không có phân công thì vào hàng chờ duyệt gỡ, không tự xoá.
- G10: `start_coordinator` và `resume_manager` dùng đúng mẫu này cho ghế.
- G11: "tin liên máy mang id và thế hệ" (ROADMAP.md:725) dùng chung khái niệm khoá idempotency.
- G12: chạy thử dài (ROADMAP.md:751) cần mọi operation tự chốt được.

**C5. Báo cáo tự động sau mỗi lượt.**

- (a) tropero tự viết một mục khi Lead hết lượt.
  - Nội dung là phần chênh từ con trỏ: kết quả mới, agent mới, commit mới, file đổi.
  - Mục đi trong `UPDATES` như thư, và không tính vào trần thư của Lead.
- (b) Lead phải gọi một tool báo cáo.
  - Tốn token ở mỗi lượt của Lead.
  - Phụ thuộc vào việc model có nhớ gọi.
- (c) Không đẩy: Manager tự kéo bằng `inspect_staff` khi được đánh thức.
- Mọi phương án: số lượt của Manager tăng theo số Lead (B2), nên cần một trần hoặc gom lâu hơn `coalesceMs`.
- G10: Chief nhận báo cáo của Manager theo cùng cơ chế, hoặc không.
- G11: báo cáo liên máy là tin hai pha.
- G12: panel hiển thị con trỏ báo cáo.

**C6. Tự kích hoạt Manager.**

- (a) Mọi báo cáo đều mở lượt Manager. Đây là hành vi hiện nay của thư.
- (b) Báo cáo nằm chờ. Manager chỉ được đánh thức bởi sự kiện đã phân loại (Lead xong, Lead hỏi, cổng trượt, cần tích hợp), và chỉ khi cờ được bật.
- (c) Đánh thức theo nhịp bằng lịch của tropero. Lịch của Paseo đi vòng qua hộp thư đi (A4).
- G10: Chief là đỉnh thang leo (D19), nên câu hỏi Manager bỏ qua phải leo tiếp.
- G11: trigger từ ngoài là thêm một nguồn đánh thức, có trần riêng (ROADMAP.md:726).
- G12: cờ bật hay tắt nằm trong cấu hình, và tài liệu phát hành phải nói rõ chi phí.

**C7. Kiểm "sạch" và gỡ worktree.**

- (a) Dừng mọi phiên trong workspace, kiểm `status --porcelain --ignored --untracked-files=all` và kiểm nhánh đã vào base hoặc đã được giữ, rồi `workspaces.archive`.
  - Vẫn còn khe giữa lúc kiểm và lúc xoá.
  - File bị ignore (ví dụ `.env`) chặn việc gỡ, hoặc phải được liệt kê cho người.
- (b) `git worktree remove` không `--force` trước, vì Git từ chối nguyên tử khi còn thay đổi, rồi mới archive workspace. Paseo xử lý thư mục đã mất ra sao thì [CHƯA RÕ: chưa chạy].
- (c) Không bao giờ gỡ thư mục. Kết thúc phân công chỉ archive agent; thư mục và nhánh để người dọn.
- Bằng chứng "đã gỡ": `git worktree list --porcelain` không còn đường dẫn, và thư mục không tồn tại.
- G10: `stop_hierarchy` có kèm gỡ worktree hay không.
- G11: không gỡ được worktree ở máy khác từ đây.
- G12: trang duyệt hiển thị đúng danh sách file sẽ mất.

**C8. Ai được gỡ, và "repo đã duyệt trước".**

- (a) `remove_worktree` của Manager chỉ tạo yêu cầu. Duyệt bằng `tropero manager remove` có gõ xác nhận, và tool này nằm ngoài `callAsUser`.
- (b) Thêm cờ cho từng repo (`config.json`) cho phép tự gỡ khi kiểm sạch đạt.
- (c) Chỉ người gỡ. Manager không có tool, chỉ đưa lời xin vào `inbox`.
- Mọi phương án cần bảng mới hoặc kind mới cho mục chờ duyệt (B5).
- G10: luồng duyệt chung cho `stop_hierarchy` và `prepare_repository` (ROADMAP.md:702), nên schema chọn ở đây thành schema chung.
- G11: trigger chưa duyệt cũng vào hàng chờ này (ROADMAP.md:732).
- G12: trang duyệt của plugin là giao diện của `inbox` (ROADMAP.md:749).

**C9. `integrate_branch` chạm vào đâu.**

- (a) Chỉ fast-forward: `git merge-base --is-ancestor`, rồi `git update-ref refs/heads/<base> <new> <old>`.
  - `update-ref` là compare-and-swap, đúng món nợ D63 về ref.
  - Nếu `<base>` đang được checkout ở thư mục của người, thư mục đó sẽ thấy thay đổi ngược. Phải kiểm `worktree list` trước [SUY LUẬN].
- (b) Một worktree tích hợp riêng cho mỗi repo. Kiểm xung đột bằng `merge-tree --write-tree`, và hàng đợi chạy tuần tự theo repo.
- (c) Chỉ đẩy lên remote và mở PR, quyền này thuộc Manager hoặc người (ROADMAP.md:676).
  - Cần mạng và khoá.
  - Va chạm với `autoArchiveAfterMerge` (A1.4).
- Mọi phương án: `needs_update` quay về đúng Lead (ROADMAP.md:672), nên phân công phải còn mở sau khi Lead đã báo xong.
- G10: Chief có được tích hợp hay không.
- G11: tích hợp liên máy phải đi qua remote.
- G12: là Git thuần nên không phụ thuộc bản Paseo.

**C10. Cổng chất lượng chạy ở đâu, và bằng chứng sống bao lâu.**

- (a) Tiến trình con bất đồng bộ (`spawn`) trong worktree, đúng commit, có timeout và trần đầu ra. Mã thoát và đuôi đầu ra ghi vào sổ cái.
- (b) Chạy trong một terminal Paseo (`PaseoApi.terminals`) để người xem được [CHƯA RÕ: chưa đọc API terminals].
- (c) Agent kiểm chạy, còn tropero đọc lại mã thoát. Cách này trái với ROADMAP.md:673.
- `git()` đồng bộ không dùng được cho lệnh dài (A2).
- D64 xoá phần thân sau 90 ngày. Bằng chứng tích hợp có cần sống lâu hơn không là chỗ nối với `retain` (ROADMAP.md:661).
- G10: trần chi phí toàn môi trường có tính thời gian chạy cổng không.
- G11: cổng chạy trên máy nào.
- G12: lệnh cổng do người khai, và sandbox của nó gắn với nợ D53 (ROADMAP.md:76).

**C11. Đo làn và `isolation: "worktree"`.**

- (a) Làn mang thêm id worktree, và luật chồng làn chỉ áp trong cùng worktree. Đo bằng `diff --name-only base...HEAD` cộng `status --porcelain`, lúc báo cáo và lúc tích hợp.
- (b) Có worktree thì bỏ luật chồng làn, chỉ đo lúc tích hợp.
- (c) `isolation` dùng cùng đường tạo với `delegate_work`. Chủ worktree là chủ agent, và gỡ vẫn qua C8.
- Phần dư bề mặt của Lead chỉ còn 102 (B4).
- G10: không ảnh hưởng trực tiếp.
- G11: làn của peer liên máy không chồng được với làn cục bộ.
- G12: bảng đối chiếu "chia làn" và "best of N" (ROADMAP.md:750) dựa vào đây.

**C12. Best of N.**

- (a) N phân công chung một nhóm, mỗi phân công một worktree và một Lead.
  - Mỗi phân công có trần riêng; tổng chạm trần thì dừng cả nhóm.
  - Bản thua vào hàng chờ gỡ (ROADMAP.md:683).
- (b) N agent `isolation` dưới một Lead, dùng lại cây và trần của Lead đó. `maxTreeAgents` 10 và `maxActiveAgents` 5 (`O/types.ts:476, 493`) chặn N lớn.
- (c) Hoãn tới khi đo được ngưỡng đáng dùng (ROADMAP.md:809).
- G10: trần toàn môi trường.
- G11: ứng viên có thể chạy ở máy khác.
- G12: mẫu best of N trong bảng đối chiếu.

**C13. Tin cậy và roster trong worktree.**

- (a) Khoá tin cậy theo `gitCommonDir` cho khớp D57. Mọi worktree của một repo đã tin đều được tin, và `trust.json` cần migration.
- (b) Giữ khoá `root`, nhưng tra roster của Managed Lead theo checkout chính của dự án.
- (c) Giữ nguyên. Managed Lead chỉ thấy lớp bundled và global.
- G10: `prepare_repository` tạo repo mới, vậy nó có tự tin cậy repo đó không.
- G11: worktree trên máy khác.
- G12: tài liệu cài đặt phải nói rõ "tin cậy" phủ những gì.

**C14. Trần bề mặt tool của Manager.**

- (a) Nâng `SEAT_CAPS.manager`, có ghi lý do và con số mới.
- (b) Gộp thành ít tool có tham số `action`, ví dụ một tool phân công.
- (c) Đưa phần đọc ra CLI và skill trong room (rủi ro "lược đồ tool", ROADMAP.md:792).
- Mọi lượt của mọi Manager đều trả cho phần lược đồ.
- G10: "bảng tool × vai có kiểm thử" (ROADMAP.md:703) nên chốt cách đo ngay từ đây.
- G11: tool liên máy cộng thêm vào cùng trần.
- G12: bảng đối chiếu 33 tool (ROADMAP.md:745).

**C15. Thay người giữ Manager và đóng Manager.**

- (a) `renewSeat` thêm phần `work` cho Manager: phân công, báo cáo chưa đọc, yêu cầu chờ duyệt.
- (b) Không thêm gì; phiên mới đọc lại bằng tool.
- Lựa chọn riêng: `closeSeat` của Manager từ chối khi còn phân công mở, hoặc chuyển phân công cho người.
- Điều kiện hoàn thành ở ROADMAP.md:685.
- G10: `resume_manager` của Chief.
- G11: Manager trên máy khác.
- G12: panel cho thấy phân công nào đang không có Manager.

## Phần D. Đo trên Paseo thật trước khi viết mã (2026-12-03)

Daemon thử 0.18.2, provider `claude/claude-haiku-5-5`, script đo nằm ngoài Git. Mỗi dòng là thứ đã thấy, không suy ra.

| # | Câu hỏi | Thấy gì | Hệ quả cho G9 |
| --- | --- | --- | --- |
| S1 | Phiên có `cwd` là worktree do `git worktree add` tạo | Phiên chạy đúng thư mục (`pwd` trả đúng đường dẫn), Paseo cấp cho nó một `workspaceId` riêng. `terminate` không đụng tới thư mục và không đổi `git worktree list` | D71 đứng được: tropero tự tạo và tự gỡ worktree, Paseo chỉ thấy một thư mục |
| S2 | Agent có `parentId`, `cwd` khác thư mục của cha, tạo bằng `client.agents.create` | Paseo đặt nó vào **thư mục và workspace của cha**; `cwd` xin bị bỏ qua, không báo lỗi | Agent `isolation: "worktree"` không tạo được theo đường thường |
| S2b | `client.workspaces.open(<thư mục>)` rồi tạo agent có `parentId` qua `workspaces.ref(id).agents.create` | `open` trên thư mục của cha trả đúng workspace của cha (gọi lại không tạo mới). `open` trên worktree khác trả workspace mới; agent tạo trong đó chạy đúng thư mục và vẫn giữ `parentId` | D78: adapter mở workspace cho thư mục của agent cách ly rồi tạo agent trong đó. Một phép gọi thêm, không cần bỏ quan hệ cha con |
| S2c | Dừng cha khi con nằm ở workspace khác | Con vẫn `idle`, không bị lưu trữ | Không dựa vào Paseo để dừng con. `stopTree` của tropero vốn dừng từng phiên một nên không phải đổi |
| S3 | Thư mục bị gỡ sau khi phiên đã dừng | `getSession` trả `closed`, `archived: true`. Transcript vẫn đọc được. `deliver` trả `accepted: true`, rồi phiên thành `idle`, `archived: true`, `lastError: null`: Paseo không từ chối và không báo gì | tropero phải tự chặn: không giao tin tới phiên của một phân công đã đóng, vì Paseo sẽ mở lại nó trong một thư mục không còn |
