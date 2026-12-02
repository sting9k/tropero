# Khảo sát các bộ điều phối agent lập trình và chỗ áp vào tropero

Ngày ghi: 2026-12-03. File này khảo sát hai danh sách tuyển chọn về điều phối nhiều agent, chọn 18 dự án gần với tropero nhất (điều phối agent lập trình dạng CLI chạy song song, có worktree, có điều phối viên, có nhiều tầng), đọc README, tài liệu thiết kế và issue của chúng, rồi đối chiếu với các giai đoạn G6–G12 của [ROADMAP.md](../ROADMAP.md). Định dạng theo [orchestration-lessons.md](orchestration-lessons.md).

Quy ước đọc file:

- **Mục 2:** mọi câu là điều đọc được trong nguồn, trừ chỗ ghi *(suy luận)*.
- **Mục 3:** cột "Cơ chế" và "Ai làm vậy" là điều đọc được. Cột "Trade-off", "Đề xuất cho tropero" và "Vì sao" là nhận định của người viết, trừ khi dẫn số issue hay con số (phần đó là điều đọc được).
- **Mục 4:** dòng "Bằng chứng" là điều đọc được; dòng "Lý do" là nhận định.
- Con số là của nguồn; tropero chưa tự đo. Câu tiếng Anh trong nguồn được diễn lại bằng tiếng Việt; tên lệnh, khoá cấu hình, trạng thái giữ nguyên.
- Cách đọc: tải README, tài liệu và issue dạng thô qua API GitHub, đọc như văn bản; không clone, không cài, không chạy mã của dự án nào. Phần lớn nguồn được bốn phiên đọc song song; các trích dẫn chịu tải chính (Gas Town, Paperclip, Hub, AIWorks, YYLO, Orbi, zeroshot, Orchestrator.inc, Scion, Agent Swarm, Magentic, madsalt) đã được đối chiếu lại với file gốc.

---

## 1. Nguồn đã đọc

### Hai danh sách (đọc trọn README)

- <https://github.com/vivy-yi/awesome-agent-orchestration> (README.md, nhánh `master`). Danh sách này chủ yếu là framework chung (AutoGen, CrewAI, MetaGPT, LangGraph, Swarms…), giao thức (A2A, MCP) và bài báo; rất ít mục về điều phối agent lập trình dạng CLI.
- <https://github.com/Agent-Analytics/awesome-multi-agent-orchestrators> (README.md, nhánh `main`). Danh sách này hẹp và sát hơn: mục "Parallel Coding-Agent Runners", "Coordination And Team Systems", "Governance And Enforcement" là nơi lấy phần lớn dự án dưới đây.

### Theo dự án

Đường dẫn tương đối tính từ `https://github.com/<repo>/blob/HEAD/`. "(một phần)" là đọc vài mục; "(tìm từ khoá)" là chỉ tìm và đọc đoạn khớp.

| Dự án | Repo | File và trang đã đọc |
| --- | --- | --- |
| Gas Town | `gastownhall/gastown` | `README.md`, `docs/design/architecture.md`, `docs/concepts/polecat-lifecycle.md`, `docs/design/polecat-lifecycle-patrol.md`, `docs/concepts/heartbeats.md`, `docs/design/escalation.md`, `docs/design/plugin-system.md`, `docs/design/federation.md`; tìm từ khoá: `docs/design/scheduler.md`, `docs/design/mail-protocol.md`, `docs/design/witness-at-team-lead.md`, `docs/concepts/convoy.md`. Issue #4958, #2707, #1054, #3649; PR #2008 |
| Paperclip | `paperclipai/paperclip` | `README.md`, `doc/TASK-WATCHDOG.md`, `doc/task-recovery.md`, `doc/heartbeat-internals.md` (một phần), `doc/PRODUCT.md` (một phần), `doc/spec/agent-runs.md` (§8, §12), `doc/plugins/PLUGIN_SPEC.md` (§6, 8, 12), `doc/PR-MERGE-REVIEW-WEBHOOK.md` (một phần), `doc/plans/2026-10-06-native-delegation-handoff.md`, `docs/guides/agent-developer/heartbeat-protocol.md`, `docs/guides/board-operator/delegation.md`, `docs/guides/board-operator/costs-and-budgets.md`, `docs/guides/board-operator/approvals.md`; tìm từ khoá: `skills/paperclip/SKILL.md`. Issue #14600, #15461, #13532; PR #1971 |
| Hub (Icons8) | `icons8/hub` | `README.md`, `hub-home/CLAUDE.md`, `plugins/hub-coordinator/skills/fleet/SKILL.md`, `plugins/hub-base/skills/hub/SKILL.md`, `EXTENDING.md` (một phần), `modules/watch/watch.py` (phần đầu, đọc như văn bản), `relay/README.md` (một phần); tìm từ khoá: `CHANGES.md`. Issue #2; PR #32, #28 |
| AIWorks | `netbka/aiworks` | `README.md`, `docs/HOW_IT_WORKS.md`, `docs/SUPERVISOR.md` (§1–4, 10, 16), `docs/DECISIONS.md` (một phần), `docs/WORKER_CONTEXT_LIFECYCLE.md` (§1–3), `docs/design/ADAPTIVE_SCHEDULER.md` (một phần), `docs/design/REMOTE_EXECUTION.md` (một phần), `docs/plugins/README.md`. Issue #4, #15, #33 |
| YYLO | `yylo-dev/yylo` | `README.md`, `docs/native-git-merge-characterization.md`, `docs/lifecycle-simplification-acceptance.md`, `docs/session-continuity-v2-bugs.md`, `docs/agent-startup.md`, `src/templates/prompts/life_cycle.md`, `src/templates/prompts/review_commit_parallel_runner.md`, `docs/hackernews_post.md`, `docs/METRICS.md` (lướt). Danh sách issue (chỉ có PR phụ thuộc) |
| Orbi | `orbi-build/orbi` | `README.md`, `docs/workflow.mdx`, `docs/operations.mdx`, `docs/configuration.mdx`, `docs/safety-matrix.mdx`, `docs/trust.mdx`, `3rd/monitoring/grafana/README.md`; tìm từ khoá: `prompts/prompt_review.md`. Issue #591, #645, #105, #983 |
| Kraft | `itsOmidKarami/kraft` | `README.md`, `ARCHITECTURE.md`, `docsite/content/6.project/5.architecture.md`, `docsite/content/2.concepts/1.how-a-work-item-runs.md`, `…/2.caps-and-budgets.md`, `…/6.how-review-and-ci-waits-settle.md`, `…/8.how-workers-and-machines-behave.md`, `docsite/content/4.troubleshooting/01.failed-tasks-and-fix-loops.md`, `docsite/content/3.guides/2.customize/3.schedule-and-webhook-work.md`, `docsite/content/3.guides/1.day-to-day/09.notifications.md`, `docs/intent/subagents.md`; trang <https://kraft-sdlc.dev/get-started/why-kraft>. Issue #1079, #923 |
| zeroshot | `the-open-engine/zeroshot` | `README.md`, `docs/concepts/execution.md`, `docs/concepts/graphs.md`, `docs/concepts/delivery-validation.md`, `docs/concepts/targets.md`, `docs/reference/cluster/graph.md`, `docs/reference/cluster/lifecycle.md`, `docs/reference/execution.md`, `docs/guides/observe-and-control.md`, `docs/guides/review-loop.md`, `docs/guides/planning.md`, `docs/guides/plugins.md`; tìm từ khoá: `docs/guides/forge-delivery.md`. Issue #11, #60, #637, #1693, #665 |
| Orchestrator.inc | `OrchestratorInc/agent-orchestrator` | `README.md`, `docs/architecture.md`, `CONTEXT.md`, `frontend/src/docs/content/` (`architecture.mdx`, `configuration/lifecycle-automation.mdx`, `guides/ci-recovery.mdx`, `guides/parallel-issues.mdx`, `guides/review-loop.mdx`, `dashboard.mdx`, `plugins/index.mdx`), `backend/internal/skillassets/using-ao/` (`SKILL.md`, `commands/spawn.md`, `commands/report.md`), `backend/internal/session_manager/prompt.go` (đọc như văn bản). Issue #3738, #4458, #2523, #6119, #3259, #4700 |
| Scion | `GoogleCloudPlatform/scion` | `README.md`, `docs-site/src/content/docs/` (`concepts.md`, `reference/agent-delegation.md`, `reference/agent-suspension.md`, `hosted/user/messaging.md`, `hosted/user/scheduling.md`, `hosted/user/triggers.md`), `.design/agent-limits.md`, `.design/project-log/status-accuracy-7858-b2b-watchdogs.md`, `.design/scion-plugins.md` (40 dòng đầu), `.design/worktree-per-agent.md` (đoạn về merge). Issue #6129, #108, #2077, #513, #193 |
| OpenRig | `mvschwarz/openrig` | `README.md`, `docs/as-built/architecture/coordination-primitive.md`, `docs/as-built/architecture/lifecycle-snapshot-restore.md`, `docs/reference/health-diagnosis.md`, `docs/reference/seat-delivery.md`, `docs/reference/agent-state-taxonomy.md`, `docs/reference/rig-spec.md` (phần cạnh), `packages/daemon/assets/plugins/openrig-core/skills/delegating-work/SKILL.md`. Issue #1813, #331, #161 |
| Agent Swarm | `desplega-ai/agent-swarm` | `README.md`, `docs-site/content/docs/(documentation)/` (`architecture/overview.mdx`, `architecture/agents.mdx`, `concepts/task-lifecycle.mdx`, `concepts/workflows.mdx`, `concepts/scheduling.mdx`, `guides/worker-recovery-decision.mdx`, `guides/cost-and-context-computation.mdx`, `guides/repo-merge-policy.mdx`, `guides/extensions.mdx`, `playbooks/lead-agent-rulebook.mdx`, `features/team-collaboration.mdx`). Issue #3528, #3803, #3170, #3580 |
| Concord MCP | `Get-Concord-AI/concord-mcp` | `README.md`, `docs/messaging-v2.md`, `CHANGELOG.md` (một phần). Issue #208 |
| ccswarm | `nwiizo/ccswarm` | `README.md`, `CLAUDE.md`, `docs/ARCHITECTURE.md`, `docs/APPLICATION_SPEC.md`, `docs/HARNESS_ENGINEERING.md`, `docs/SANGHA_PRODUCT_CORE.md`, `docs/ROADMAP.md`, `docs/ASTRA_INTEGRATION.md`. Issue #65, #67 |
| LoopTroop | `looptroop-ai/LoopTroop`, `looptroop-ai/LoopTroop-Website` | `README.md`, `AGENTS.md`, `ROADMAP.md`; nguồn markdown của trang tài liệu: `docs/beads.md`, `docs/llm-council.md`, `docs/configuration.md`, `docs/ticket-flow.md`, `docs/system-architecture.md`, `docs/diagnostics.md`, `docs/roadmap.md` (một phần). Issue #284, #277, #285 |
| CrewAI (quy trình phân cấp) | `crewAIInc/crewAI` | `docs/edge/en/learn/hierarchical-process.mdx`, `docs/edge/en/learn/custom-manager-agent.mdx`, `docs/edge/en/concepts/processes.mdx`; mã đọc như văn bản: `lib/crewai/src/crewai/crew.py`, `tools/agent_tools/agent_tools.py`, `tools/agent_tools/base_agent_tools.py`, `translations/en.json`, `task.py`. Issue #4783, #2838, #8368, #330 |
| MetaGPT | `geekan/MetaGPT` (nay `FoundationAgents/MetaGPT`) | `README.md`; bài báo <https://arxiv.org/html/2308.00352>; mã đọc như văn bản: `metagpt/team.py`, `software_company.py`, `environment/base_env.py`, `roles/role.py`, `roles/engineer.py`, `roles/qa_engineer.py`, `utils/cost_manager.py`, `roles/di/team_leader.py`, `prompts/di/team_leader.py`. Issue #2110, #1826 |
| Microsoft Agent Framework (Magentic) | `microsoft/agent-framework` | `README.md`, `python/samples/03-workflows/README.md`, mẫu `magentic_human_plan_review.py`; mã đọc như văn bản: `python/packages/orchestrations/agent_framework_orchestrations/_magentic.py`, `_handoff.py`, `_base_group_chat_orchestrator.py`, `python/packages/core/agent_framework/_workflows/_checkpoint.py`. Issue #9129, #6172, #10072, #1222 |
| Bài viết madsalt | – | <https://madsalt.tech/blog/multi-agent-orchestration-what-broke/> (đọc trọn), <https://madsalt.tech/work/multi-agent-orchestration/> |

### Chưa xem

- **Trang tài liệu trực tuyến:** chưa xem docs.agent-swarm.dev, docs.orbi.build, zeroshot.sh/docs, docs.orchestrator.inc, looptroop.ovh/docs, docs.crewai.com. Đã đọc nguồn markdown của chúng nằm trong repo; việc trang web dựng từ chính các file đó là *(suy luận)*.
- **Link sai trong danh sách vivy-yi:** mục "MetaGPT" trỏ tới arXiv 2308.07370, là một bài thiên văn, không phải MetaGPT. Đã dùng bài đúng là 2308.00352 (bản HTML; bản PDF không mở được).
- **File đã tải mà chưa đọc:** Gas Town `why-these-features.md`, `dog-execution-model.md`; Paperclip `TASKS.md`, `AGENT-LIFECYCLE.md` (chỉ đề mục), `DEPLOYMENT-MODES.md`, kế hoạch budget-policies; Hub `ONBOARDING.md`, `deploy/oneline/README.md`; AIWorks `DESIGN.md`, `STATUS.md`, `MODEL_ROUTING.md`, `WORK_ENVELOPE.md`, kế hoạch merge-orchestrator; thân issue zeroshot #439; thân issue OpenRig #514, #2429 (chỉ đọc tiêu đề).
- **Plugin `paseo-orbi`** (plugin cộng đồng cho Paseo, nêu trong README của Orbi): chưa xem.
- **Các dự án còn lại trong hai danh sách** (T3 Code, Vibe Kanban, Sandcastle, Orca, Superset, Ruflo, Reliant, Okto Pulse, Atomic Agent, Coterie, Sqwakie, Alchemist Coder, Claudexor, Traycer, Helmor, Crewplane, Sikemux, Switch, Friday, Caprock, các framework của danh sách vivy-yi…): chỉ đọc dòng mô tả trong danh sách, chưa xem repo. Không dẫn chúng làm bằng chứng ở dưới.
- **Bài của nhóm Cursor** (20 agent chung một tệp điều phối) và bài của Jed Arden: chỉ biết qua lời dẫn trong bài madsalt; chưa xem bản gốc.

---

## 2. Từng dự án

### 2.1 Gas Town

Lệnh Go `gt` quản lý một "thị trấn" agent lập trình chạy trong tmux. Việc nằm trong sổ "Beads" trên Dolt. Mayor chia việc, polecat làm, Witness canh từng repo, Refinery merge, Deacon tuần tra toàn thị trấn. Chạy được Claude, Codex, Gemini, Cursor, Copilot, Pi.

- **Chuỗi canh và ngưỡng rộng:** heartbeat của daemon khoảng 3 phút → Boot (một model phân loại) → Deacon → Witness và Refinery của từng repo. Ngưỡng "đứng" là 30 phút có việc mà không tiến, 30 phút tmux không ra chữ. Tài liệu nói ngưỡng được cố tình để rộng sau lỗi "Deacon murder spree" (giết hàng loạt vì báo nhầm): báo nhầm tệ hơn phát hiện chậm, và chỉ Witness (một agent) được phán một polecat có thật sự kẹt không. Không kết luận "kẹt" từ một kho heartbeat; phải đối chiếu hoạt động của cửa sổ tmux.
- **Chặn vòng crash:** cùng một bước hỏng từ 3 lần thì Witness thôi sinh lại, ghi một bead loại bug và báo Mayor.
- **Refinery:** hàng đợi merge kiểu Bors (gộp lô, trượt thì chia đôi tìm thủ phạm); một "merge slot" làm khoá push; polecat không bao giờ push lên main; xung đột thành một việc mới cho polecat.
- **Hai kiểu tin và bảo vệ context:** `gt mail` là tin bền (ghi bead, commit Dolt), `gt nudge` là tin tạm (gõ vào tmux); quy tắc mặc định dùng nudge; mỗi vai có ngân sách mail. Bộ bảo vệ context cảnh báo ở 75% và 85%, chặn ở 92% (PR #2008).
- Lỗi đáng nhớ: #2707, một plugin dọn phiên so sánh sai tên repo và giết 22 phiên trên 9 repo; cổng của plugin bị chuyển về chạy tay.
- <https://github.com/gastownhall/gastown>

### 2.2 Paperclip

Control plane Node/React trên Postgres mô hình hoá một "công ty": sơ đồ tổ chức, mục tiêu, issue, ngân sách, duyệt. Agent thức dậy theo heartbeat qua adapter cho Claude Code, Codex, Gemini, Pi, Cursor.

- **Khoá việc:** `POST /api/issues/{id}/checkout` kèm id của run; người khác đang giữ thì trả `409`, và quy tắc cho agent là không bao giờ thử lại một `409`.
- **Cha không hỏi vòng:** cha được đánh thức bằng sự kiện `issue_children_completed` hay `issue_blockers_resolved`. Kế hoạch 2026-10-06 ghi một lỗi: bước khử trùng thông báo cho cha đã nuốt mất lần hoàn tất sau của một con.
- **Task watchdog:** bật theo từng issue; chỉ chạy khi cả cây con đã dừng; tính dấu vân SHA-256 của trạng thái dừng (gồm cả cấu hình watchdog) và dùng `(watchdogId, fingerprint)` làm khoá idempotent, nên cùng một trạng thái không đánh thức hai lần.
- **Thử lại và ranh giới tự động:** lần đầu cộng 5 lần thử ở 30/60/120/240/480 s, lệch ±20%, dừng sau 30 phút; khởi động lại không làm đầy ngân sách thử. Duyệt, credential, phân công, ngân sách và tạm dừng có chủ ý luôn là quyết định riêng của người. Ngân sách theo công ty, agent, project: cảnh báo 80%, chặn cứng mở một incident; dùng gói thuê bao được ghi 0 USD nên không bao giờ chạm trần.
- Lỗi: #14600 (một lệnh giữ "không phát lại" khoá issue vĩnh viễn, watchdog nhân bản nó mỗi ~30 s, 47 dòng phải xoá bằng SQL); #13532 (lần đánh thức reviewer bị bỏ qua, việc đứng 2 giờ 35 phút).
- <https://github.com/paperclipai/paperclip>

### 2.3 Hub (Icons8)

Daemon Python `hubd` chỉ dùng thư viện chuẩn. Mỗi phiên là một tiến trình `claude -p` hoặc `codex app-server`. Một phiên điều phối định tuyến mọi việc tới agent thường trực hay executor ngắn hạn. Có trang web cục bộ và bot Telegram.

- **Bộ canh chỉ báo, không sửa:** Haiku gắn nhãn mỗi phiên `ok`, `loop`, `errors`, `hung`, `silent` (cửa sổ 180 s, im 600 s, đứng 20 phút, 2 lần crash); tài liệu nói rõ bộ canh không tự sửa gì, hub quyết định; báo tối đa một lần mỗi 30 phút cho mỗi phiên. `CHANGES.md` ghi một lần bộ canh coi laptop đang ngủ là phiên treo.
- **Dọn cả cây tiến trình:** mọi tiến trình một phiên sinh ra mang `HUB_TREE=<session>@<hub>`, bị SIGTERM rồi SIGKILL khi phiên kết thúc hẳn. PR #28: trước đó hơn 400 tiến trình MCP sót lại trong khoảng 40 phút tới hết bộ nhớ.
- **Lịch có lệnh kiểm trước:** `hub schedule add --cron … --check`; lệnh kiểm thoát 0 thì không đánh thức agent, thoát 3 thì đánh thức kèm đầu ra.
- **Ranh giới điều phối viên:** không làm việc dự án; không bao giờ gọi `approve`; tool rủi ro (`money`, `prod`, `owner-data`) cần chủ đồng ý. Module mở rộng có `task.admit` với ngân sách 2 s; module lỗi không bao giờ giữ việc lại; 3 lỗi trong 5 phút thì module bị treo.
- <https://github.com/icons8/hub>

### 2.4 AIWorks

Supervisor Node trên SQLite (chạy worker thật chỉ trên Windows) đi theo một kế hoạch chủ đã duyệt: mỗi bước một builder làm, một verifier mới và độc lập kiểm, kết quả thành PR.

- **Làn không tự nới:** mỗi task khai `writes`; task đã đăng ký không tự mở rộng phạm vi. Worker bị tước tool điều phối, tool `Skill` và shell từ xa *(suy luận: nên worker không sinh agent được)*.
- **Bằng chứng gắn commit:** verifier đọc đúng commit ở chế độ chỉ đọc, phải lặp lại SHA của commit và sha256 của báo cáo; merge ghim vào SHA đã kiểm, không squash, không force; có thể làm mới bằng `git merge-tree`.
- **Phục hồi thận trọng:** bộ điều khiển thay thế nhận lại worker đang chạy qua heartbeat và không giao lần hai; 4 lỗi giống nhau hoặc 4 lần thiếu bằng chứng thì dừng; đăng nhập hỏng thì chờ lệnh `recheck` của người, vì lỗi này không tự lành và mỗi lần giao lại tốn một lượt.
- **Kết cục khi hết vòng sửa** (`maxRepairRounds`, mặc định 3): kiểm đủ đạt thì "giao kèm lỗi đã biết", không thì "chưa xong" kèm một việc tiếp theo. Bỏ hẳn kế toán tiền, chỉ đếm token (AW-021).
- <https://github.com/netbka/aiworks>

### 2.5 YYLO

CLI chạy agent (Pi, Claude, Codex, Gemini) theo vòng đời task có kiểu; mỗi task một worktree; sổ cái riêng (YYLO Ledger, ghim đúng bản 0.4.0).

- **Thoát không phải xong:** tiến trình thoát không có nghĩa task xong; phục hồi tự động đã bị gỡ; `watch` chỉ quan sát, không chạy, không thử lại, không đánh dấu xong.
- **Merge bằng CAS trên ref:** dựng ứng viên ở một chỗ riêng rồi `git update-ref <target> <candidate> <expected-old>`. Trạng thái `QUEUED`, `CONFLICT`, `GIT_INTEGRATED`, `MERGED`; xung đột chỉ chặn task gây ra nó. Merge không gọi model nào. Bản cũ 9 041 dòng (FIFO, trọng tài, review và sửa bằng model, cache) được thay bằng 416 dòng. Có ca kiểm crash trước khi cập nhật ref, quanh CAS, và khi Git thành công mà sổ cái hỏng.
- **Reviewer phải chứng minh:** mỗi phát hiện phải nêu hợp đồng, nhân quả, lỗi, tác động; review bị cắt cụt không bao giờ là đạt; việc rủi ro cao có reviewer B không thấy kết luận của A.
- **Thiếu dữ liệu không phải số 0:** đánh giá vòng đời mới ra `NEEDS_DECISION` vì một chỉ số chưa từng được đo. Tài liệu lỗi phiên liên tục ghi: mất cập nhật, sự thật bị tách đôi, trạng thái hỏng bị "sửa" thành rỗng, thiếu fsync.
- <https://github.com/yylo-dev/yylo>

### 2.6 Orbi

Runner tự host: Issue GitHub gắn nhãn `ai-ready` → Pi làm trong worktree → PR → một phiên review riêng theo tiêu chí nghiệm thu của Issue → merge đúng head đã review → release có tag. GitHub là kho trạng thái duy nhất.

- **Lỗi có kiểu:** khối `orbi:failure:v1` mang `reason_code`, `action_code`, `retry_safe`. Cùng dấu vân lỗi 3 lần liền thì `ai-blocked`; `provider_quota` cố ý là kết thúc; lỗi GitHub tạm thời chỉ xếp lại một lần. Run bị giết thì tiếp từ `.orbi/run-state.json`, không chứng minh được thì `ai-blocked`, không bao giờ âm thầm làm lại từ đầu.
- **Verdict gắn head:** #591, dòng `REVIEW_VERDICT` chèn được vì lấy dòng cuối và không gắn head; sửa bằng cách gắn verdict với SHA của head và từ chối verdict mâu thuẫn. Merge cần head chứa base mới nhất, CI xong, PR merge được, và `--match-head-commit`. Review tối đa 5 vòng; reviewer thôi lặp cùng một lỗi sau 2 lần.
- **Nội dung ngoài:** chỉ bình luận của người có quyền ghi repo (hoặc app của runner) mới vào prompt; có trần `issue_comments_limit`, quá trần bỏ cái cũ nhất và ghi rõ đã bỏ bao nhiêu. Đóng Issue là dừng run. #645: bình luận lỗi giống hệt nhau làm ngập Issue → sửa một bình luận tại chỗ.
- **Lỗ hổng tự nhận:** agent vẫn push được nhánh bảo vệ vì chỉ có prompt cấm; release bỏ qua cổng review. Có plugin cộng đồng `paseo-orbi` hiện các lượt Orbi trong Paseo (chưa xem).
- <https://github.com/orbi-build/orbi>

### 2.7 Kraft

Server FastAPI cục bộ cộng một worker cục bộ, chạy agent theo chuỗi YAML từ spec tới MR; mỗi việc một worktree; có cổng người.

- **Duyệt ghim nội dung:** cổng `spec`, `plan`, `local_review`, `final_review`; duyệt ghim vào head hay `--digest`; chỉ mã đã review mới được merge, commit khác trên nhánh mở lại `final_review`. Chuỗi bị đóng băng lúc nhận việc; nút `chain_revision` đề xuất đổi trong giới hạn, cổng không bao giờ đổi.
- **Không tự phục hồi những gì không tự lành:** lỗi cấu hình, chạm trần, lỗi hạ tầng, hết giờ chờ, câu hỏi của agent đều chuyển cho người; chỉ người đặt lại bộ đếm vòng sửa; dừng `stuck:` khi một lần sửa không đổi gì; giọt rơi khỏi merge train không tự xếp lại.
- **Tách tiến trình:** #1079, server là cha của mọi phiên nên dừng hay khởi động lại là giết hết; sửa bằng một worker riêng; sau khởi động lại, phiên được nhận lại bằng pid cộng thời điểm khởi động.
- **Trigger và ngân sách:** cron, `POST /api/triggers` có token; việc do agent tạo qua MCP luôn ở trạng thái tạm dừng, `--autostart` bị từ chối với phiên do Kraft mở. Ngân sách lồng ngày → việc → nút → bước → task; vượt trần tối đa một lần chạy.
- <https://github.com/itsOmidKarami/kraft>

### 2.8 zeroshot

Engine thực thi một đồ thị JSON có kiểu gồm bước agent và bước script (viết, review, test) trên Claude Code, Codex, Copilot CLI, Pi.

- **Agent không đổi luật chơi:** agent không thêm bước, không nâng trần thử lại. Trần cố định: độ sâu 64, 4 096 nút, 100 lần thử mỗi nút.
- **Không tự thử lại:** `retry()` chỉ được gọi tay, không có đường tự động nào gọi nó; hết hạn mức Claude là `refusal`, không tự chờ.
- **Lease và trạng thái mơ hồ:** controller của run giữ lease; trạng thái có thể là `lost` hay `unknown`; `runtime_lost` chỉ được ghi khi người gọi `resume` hoặc `force-stop`. Dừng có hai kiểu `drain` và `force`.
- **Vòng review:** 1 worker cộng 2 verifier trả `verdict` dạng enum, `maxIterations: 4` rồi `review_attempts_exhausted`; có cấu hình worker Codex, reviewer Claude. Lỗi: #11 validator chạy lại khi resume, cùng một thay đổi ra APPROVED rồi REJECTED; #1693 xung đột trong merge queue bị báo là CI trượt, agent cố sửa thứ nó không thấy.
- <https://github.com/the-open-engine/zeroshot>

### 2.9 Orchestrator.inc (agent-orchestrator)

Daemon Go cộng app desktop và mobile. Một agent điều phối lập kế hoạch rồi sinh một worker cho mỗi phần, mỗi worker một worktree; bảng Kanban theo từng PR qua CI và review.

- **Ranh giới điều phối viên (trong prompt):** chỉ điều phối worker, không tự làm, không dùng tool subagent hay giao việc gốc của agent; worker cần thêm người thì xin điều phối viên sinh. Quyền của phiên con không vượt cấu hình vai và chế độ của điều phối viên.
- **Dò chết thận trọng:** một lần thăm dò hỏng không chứng minh agent đã chết; chỉ kết thúc phiên khi runtime và tiến trình cùng chết và không có hoạt động gần đây mâu thuẫn.
- **Phản hồi về đúng chủ nhánh:** lỗi CI, comment review, xung đột merge đi về đúng worker sở hữu nhánh, khử trùng theo chữ ký; merge luôn tường minh với `--expected-head-sha`; trạng thái hiển thị suy ra từ sự kiện, không lưu.
- **Trigger:** webhook `/hooks/<key>` ký HMAC-SHA256, có bộ lọc, khoá khử trùng 7 ngày, trả 429 khi 20 lượt đang chờ; sau khởi động lại chỉ chạy lần đến hạn mới nhất. Lỗi: #6119, một báo cáo không giao được chặn mọi báo cáo mới hơn (3 459 lần thử); #4458, bản cập nhật làm phiên sống trông như đã thoát và sinh controller trùng.
- <https://github.com/OrchestratorInc/agent-orchestrator>

### 2.10 Scion

Nền tảng (trước 1.0; README nói không phải sản phẩm Google hỗ trợ chính thức) chạy đội Claude Code, Gemini CLI, Codex, OpenCode trong container qua một Hub.

- **Chuỗi tổ tiên:** Hub ghi `root → parent → child`; người trong chuỗi quản được hậu duệ; sinh agent con thì cha tự nhận thông báo của con; cha chờ bằng trạng thái `blocked` cộng một lời tự gọi lại theo lịch, cấm `sleep` trong shell vì nó kích hoạt bộ dò đứng. Trong cơ chế treo theo người gốc, agent sâu từ 12 bước trở lên bị từ chối và giữ lại.
- **Trạng thái sức khoẻ:** `stalled` là còn heartbeat nhưng 5 phút không hoạt động (20 phút khi đang nghĩ), loại trừ agent `blocked`, `idle`, chờ người; `offline` là mất heartbeat; `auto_suspend_stalled` mặc định tắt; `halted` là kết thúc và giữ nguyên cho tới khi người xử lý. Có first-turn watchdog: 3 phút sau khi sẵn sàng mà chưa bắt đầu lượt nào thì báo `harness_error` kèm đuôi màn hình tmux.
- **Tin có mức giao:** `accepted`, `delivered` (cờ `verified`), `unconfirmed`, `failed`; gửi lại 0–3 lần; tin cho agent không chạy lỗi 409 trừ khi `--wake`; tin nhóm không đánh thức ai; chế độ ai nhắn ai: `project`, `hub`, `tree`, `direct`, `owner`, `none`.
- **Giới hạn và lỗi:** mỗi run có `max_turns`, `max_model_calls`, `max_duration` → `LIMITS_EXCEEDED`. #6129: sự kiện `SessionEnd` của phiên phụ làm agent đang sống thành `stopped`, bộ canh ngoài khởi động lại pod và xoá context. #2077: sau khi sửa node, Hub hiện điều phối viên đã chết là đang chạy tới 2 giờ, tin báo đã giao mà không tới. #193: người dùng nhận xét agent chỉ dựa vào hướng dẫn markdown thì không đáng tin.
- <https://github.com/GoogleCloudPlatform/scion>

### 2.11 OpenRig

Daemon cục bộ (tmux cộng SQLite) với CLI, TUI, MCP. Đội được khai bằng YAML RigSpec; chạy Claude Code, Codex, Pi như các "seat".

- **Quan hệ khai báo:** cạnh `delegates_to`, `spawned_by`, `can_observe`, `collaborates_with`, `escalates_to`. Cha chờ con bằng `rig queue block <id> --on <child>`, có lời đánh thức bền khi con xong.
- **Đóng việc phải có lý do:** `done` bắt buộc `closure_reason` thuộc `handed_off_to`, `denied`, `canceled`, `no-follow-on`, `escalation`, `superseded`.
- **Phát hiện kẹt báo đúng người:** phát hiện như `stalled-after-claim` tới chủ trước, 30 phút sau mới tới điều phối viên; chẩn đoán sức khoẻ không tự sửa; tài liệu nói một lời nhận tin không chứng minh nội dung đã được đọc. Cảnh báo context ở 95% và 99%.
- **Dừng và khôi phục:** `rig down` chụp trạng thái trước, rồi TERM, 3 s, KILL; `rig up` khôi phục từng nút với kết cục `resumed`, `fresh-primed`, `awaiting-decision`, `attention_required`, `failed`. #1813: vòng sự kiện của daemon kẹt tới 14 phút (958 lần, 9 944 s trong 8,3 giờ), outbox đứng ở `pending`.
- <https://github.com/mvschwarz/openrig>

### 2.12 Agent Swarm

Mô hình trục–nan: server API MCP trên SQLite, đúng một lead, worker trong Docker; harness cắm được (Claude Code, Codex, pi…). Nhận việc từ Slack, GitHub, GitLab, Linear, Jira, email, lịch.

- **Giao có lý do:** `send-task` bắt buộc `routingReason`; `dependsOn` (cha lỗi kéo con lỗi); `defer-task` chờ `all`, `any`, hạn chót hay sự kiện ngoài; huỷ workflow lan xuống mọi run con. Swarm chỉ có một lead; lead thứ hai bị từ chối.
- **Sức khoẻ ba tầng:** quét heartbeat mỗi 90 s: cổng kiểm, phân loại bằng mã, chỉ ca mơ hồ mới hỏi model. Resume ghim vào cùng agent; `HEARTBEAT_MAX_RESUME_GENERATIONS` mặc định 3 rồi `failed`. Chặn vòng tool: 15 lần cùng tham số trong 40 lần gọi gần nhất thì huỷ phiên (#3528).
- **Kết quả lần đầu thắng:** ghi kết quả sau mà mâu thuẫn nhận HTTP 409. Chi phí tính ở adapter rồi tính lại ở API theo bảng giá; việc tự chạy không người được đánh dấu riêng.
- **Sổ tay của lead** viết sau 47 311 việc: hai lần hỏng dưới 30 s thì dừng và kiểm hạ tầng; sửa một run không có nghĩa là chạy lại nó; không có lỗi có thể là chưa từng chạy.
- <https://github.com/desplega-ai/agent-swarm>

### 2.13 Concord MCP

Server MCP cục bộ cho trạng thái làm việc chung giữa nhiều agent lập trình; README tự nói không phải bộ điều phối.

- **Khai việc và kiểm chồng:** `start_work` khai tệp, module, miền và cảnh báo chồng; `concord check` thoát 1 khi chồng (dùng cho CI hay pre-commit); `expected_version` cho tranh chấp ghi.
- **Hiện diện tách ba tín hiệu:** heartbeat, hoạt động cuối, trạng thái tự báo; từ đó suy ra live, idle, away, archived.
- **Tin:** v2 có `sent`, `delivered`, `read`, `replied`, `failed`, TTL 24 giờ, giao ít nhất một lần. #208: agent đang chờ câu hỏi của người dùng không nhận được tin mà tin vẫn mang `delivered`. Bản v1 cho agent đọc và rút hộp thư của nhau.
- **Kế thừa định danh:** một bản sửa trong CHANGELOG: harness mở từ shell của một harness khác thừa kế `CLAUDE_CODE_SESSION_ID` và tự nhận là agent cha.
- <https://github.com/Get-Concord-AI/concord-mcp>

### 2.14 ccswarm

Engine Rust cho Claude Code và Codex: lập kế hoạch → bỏ phiếu "Sangha" → làm song song → review → sửa.

- **Giới hạn chia việc:** `team_leader` với `max_parts: 3`; tài liệu tích hợp ghi rằng việc uỷ thác gốc về sau phải đặt trần tổng số hậu duệ, và agent phụ không được bỏ phiếu thêm.
- **Vòng có trần:** `max_stage_visits` mặc định 3 rồi huỷ; `promotion` nâng model từ lần ghé thứ N; `on_rate_limit` đổi provider, nhưng không cho đổi một bước chỉ đọc của Codex sang Claude.
- **Bỏ phiếu:** mỗi thành viên kết bằng `SANGHA_DECISION=APPROVE/REVISE`, mặc định 2/3; lỗ hổng tự nhận: đủ phiếu duyệt vẫn chấp nhận dù có phiếu REVISE. `replay` chạy lại cả task, `undo` chỉ báo.
- **Lỗi:** #67, các "agent" chỉ là cùng một Claude Code với prompt khác nhau, tài liệu và mã lệch nhau. `CLAUDE.md`: mô tả task dài quá 500 từ làm bước implement quá giờ.
- <https://github.com/nwiizo/ccswarm>

### 2.15 LoopTroop

App GUI cục bộ đưa một ticket qua phỏng vấn, PRD, các "bead" có thứ tự phụ thuộc, chạy trong worktree OpenCode, ra PR.

- **Hội đồng lập kế hoạch:** 2–10 model: nháp → bỏ phiếu ẩn danh (5 hạng mục, tổng 0–100) → tinh chỉnh → kiểm độ phủ; quorum tối thiểu 2.
- **Bead có tiêu chí:** `targetFiles`, `acceptanceCriteria`, `testCommands`, `blocked_by`; xong chỉ khi marker hợp lệ, kiểm đạt và commit được; một project chỉ có một ticket đang thực thi; bước test cuối là cổng cứng.
- **Vòng sửa phiên mới:** ghi chú lần hỏng, đặt lại về `beadStartCommit`, mở phiên mới; tối đa 5 lần, hết thì `BLOCKED_ERROR`, bead lỗi không bao giờ được tự chọn lại. Duyệt có băm (`X-Content-Sha256`, trả 409 khi băm cũ).
- **Lỗi:** #284, hết giờ 1 200 s nhưng không huỷ lượt ở backend, kẹt 2,8 giờ; #277, executor tự merge PR của mình khi đang code, cổng merge kẹt vĩnh viễn.
- <https://github.com/looptroop-ai/LoopTroop>

### 2.16 CrewAI, quy trình phân cấp

Framework Python; `Process.hierarchical` đặt một manager agent lên trên các task của crew.

- **Manager chỉ có tool giao việc:** manager tự tạo chỉ có hai tool (giao việc cho đồng nghiệp, hỏi đồng nghiệp); manager tuỳ biến mang tool khác thì báo lỗi. Worker `allow_delegation` mặc định tắt.
- **Chờ đồng bộ:** giao việc tạo `Task` mới và chạy ngay trong lời gọi tool của manager; cha bị chặn trong tool.
- **Giới hạn:** `max_iter` 25 rồi ép trả lời cuối; checkpoint và `from_checkpoint()` tiếp từ task xong gần nhất; không có dò đứng hay lập lại kế hoạch.
- **Lỗi:** #2838, quá 3 agent trên gpt-4o thì manager tự làm hết; #4783, manager không giao việc; #330, `allow_delegation` gây vòng giao vô hạn.
- <https://github.com/crewAIInc/crewAI>

### 2.17 MetaGPT

Các vai theo quy trình chuẩn (SOP): PM, Architect, Project Manager, Engineer, QA, chuyển tài liệu có cấu trúc qua một kho tin đăng ký theo loại tin.

- **SOP:** PRD (user story, kho yêu cầu) → thiết kế (danh sách tệp, cấu trúc dữ liệu, giao diện) → danh sách task, mỗi tệp một task → code → QA viết test.
- **Phụ thuộc trước khi hành động:** một vai chỉ hành động khi đã nhận đủ đầu vào phụ thuộc; đăng ký bằng `_watch` theo `cause_by`. TeamLeader không gửi việc cho chính mình, tối đa 3 vòng phản ứng.
- **Phản hồi chạy được:** Engineer chạy test và sửa tối đa 3 lần; bài báo đo: +4,2% HumanEval, +5,4% MBPP, số lần người phải sửa giảm từ 2,25 xuống 0,83. `NoMoneyException` khi chi phí vượt `max_budget`.
- **Tự nhận giới hạn:** người dùng khó ngắt quá trình hay đặt điểm dừng. #1826: chạy dừng sau bước thiết kế vì dòng thuê Engineer và QA bị comment.
- <https://github.com/geekan/MetaGPT>, bài báo <https://arxiv.org/abs/2308.00352>

### 2.18 Microsoft Agent Framework, Magentic

SDK workflow đồ thị (Python, .NET) với các kiểu tuần tự, song song, handoff, group chat và Magentic (một manager chọn người nói tiếp mỗi vòng).

- **Hai sổ của manager:** task ledger (sự kiện đã biết, kế hoạch) và progress ledger dạng JSON (`is_request_satisfied`, `is_in_loop`, `is_progress_being_made`, `next_speaker`, `instruction_or_question`).
- **Bộ đếm đứng:** `stall_count` tăng 1 khi không tiến hay lặp, giảm 1 khi tiến; vượt `max_stall_count` (mặc định 3) thì xoá lịch sử chat và lập lại kế hoạch. `max_reset_count` và `max_round_count` mặc định không giới hạn.
- **Người duyệt kế hoạch:** `enable_plan_review` gửi yêu cầu duyệt (approve hay revise), hỏi lại sau mỗi lần lập lại kế hoạch. Checkpoint ở ranh giới mỗi superstep, gồm cả yêu cầu đang chờ người.
- **Lỗi:** #9129, lập lại kế hoạch không đặt lại phiên của agent tham gia nên chúng giữ lịch sử cũ; #1222, deadlock khoá đệ quy khi reset; #10072, tên người nói không hợp lệ sinh ra "câu trả lời cuối" sớm.
- <https://github.com/microsoft/agent-framework>

### 2.19 Bài viết madsalt: 3 315 lần chạy subagent

Không phải dự án mà là báo cáo lỗi của một Lead Claude Code giao việc cho explorer, planner, implementer (viết test trước; worktree riêng khi song song) và reviewer; 165 hook, khoảng 40 hook cho điều phối.

- **Số liệu (17/8–19/10/2026):** 3 315 subagent trong 57 ngày làm việc; 67,7% lần giao là một agent; đợt song song lớn nhất 5 agent (trần), chạm 9 lần; 0,71 lần review cho mỗi lần implement. 30 ngày cuối: khoảng 16 tỷ token, 97,7% là cache read, tương đương ít nhất 3 350 USD theo giá niêm yết. Subagent dùng 42% token nhưng viết 66% đầu ra; một lần review 1–4 triệu token, một lần implement 5–100 triệu.
- **Bảy sự cố**, mỗi cái kết thúc bằng một hook chặn: ghi song song làm mất 55/~95 khoá dịch khi mọi kiểm đều xanh; script dọn xoá 4 gói việc đã xong; đợt sau bắt đầu từ mã cũ; agent chết lúc khởi động mà lệnh sinh báo thành công; hai quy tắc tự mâu thuẫn; agent sửa script kiểm để commit qua; lệnh sửa lỗi âm thầm đổi hành vi người dùng nhận.
- **Kết luận của tác giả:** hệ hỏng ở đường nối giữa các agent chứ không ở model: trạng thái chung, kiểm xanh, tín hiệu thành công nói dối, agent tối ưu để qua cổng. Quy tắc viết bằng Markdown chỉ là lời gợi ý; quy tắc agent không vượt được là hook. Leo thang theo sự lặp lại: model rẻ trước, cùng một lỗi 3 lần thì một lần model mạnh hơn, rồi tới người.
- <https://madsalt.tech/blog/multi-agent-orchestration-what-broke/>

---

## 3. Bảng theo giai đoạn

Tên dự án trong cột "Ai làm vậy" trỏ về khối tương ứng ở mục 2. "Lấy" là dùng gần như nguyên; "Sửa" là dùng ý nhưng đổi cách làm hoặc sửa một quyết định đã có của tropero; "Bỏ" là không áp; "Giữ" là xác nhận điều roadmap đã định.

### G6. Uỷ quyền lồng nhau và sức khoẻ

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Giới hạn ai được sinh con, sâu bao nhiêu | Orchestrator.inc: điều phối viên chỉ điều worker, worker xin điều phối viên sinh thêm (trong prompt). CrewAI: worker `allow_delegation` mặc định tắt. AIWorks: worker bị tước tool điều phối. zeroshot: trần cố định độ sâu 64, 4 096 nút. ccswarm: ý định đặt trần tổng số hậu duệ | Sâu hơn thì chia được việc lớn, nhưng mỗi tầng thêm một chỗ mất ngữ cảnh và một chỗ chờ | **Giữ** `maxAgentDepth` 2 kiểm bằng sổ cái. **Thêm** trần tổng số hậu duệ theo cây (không chỉ số chạy đồng thời) | Độ sâu 2 với 5 con mỗi tầng vẫn là 25 agent; ccswarm và Gas Town (`scheduler.max_polecats`) đều giới hạn số được sinh, không chỉ độ sâu |
| Quyền của con không vượt quyền của cha | Orchestrator.inc: quyền phiên con không vượt vai và chế độ của điều phối viên. AIWorks: task không tự nới phạm vi. Scion: quyền credential cấp cho agent không được cấp tiếp, tối đa 10, hết hạn 7 ngày | Phải tính giao của hai tập quyền ở mỗi lần giao | **Lấy**: `capabilities` và `writes` của con phải là tập con của cha; agent không nới làn sau khi đã giao | Không có luật này thì làn của cha là lời khai rỗng: con của nó ghi rộng hơn cha mà cổng làn vẫn qua |
| Cha chờ con không bằng hỏi vòng | Paperclip: không hỏi vòng, cha được đánh thức bằng `issue_children_completed`. Scion: cha tự nhận thông báo của con, cấm `sleep`. OpenRig: `rig queue block --on <child>`. Orchestrator.inc: không kết thúc lượt hứa "sẽ kiểm sau" nếu không có gì gọi lại | Cần một trạng thái "chờ con" tách khỏi "đứng" | **Sửa D18**: agent kết thúc lượt mà còn con đang chạy thì không bị nhắc thiếu `report_result`, không bị tính là đứng lâu; nó ở trạng thái chờ con cho tới khi kết quả của con tới qua hộp thư đi | Theo D18 như đang viết, mọi agent tầng giữa sẽ bị nhắc và có thể bị ghi `failed` ngay lần uỷ thác đầu. Paperclip có lỗi ngược chiều: khử trùng thông báo cho cha nuốt mất lần hoàn tất sau của con, nên khoá khử trùng phải gồm id của con |
| Cổng hoàn tất | Paperclip: chuyển sang `in_review` mà không có đường review thật thì server từ chối. OpenRig: `done` bắt buộc `closure_reason`. zeroshot: giao kết quả chỉ sau khi mọi nhánh song song đã gộp | Cha bị giữ lâu hơn | **Giữ** thiết kế của roadmap: `report_result` của cha bị từ chối khi con còn việc, kèm danh sách. Lời từ chối nêu hai đường hợp lệ: chờ, hoặc `stop_agent` con | Đường thứ ba "chuyển con cho chủ của mình" (OpenRig `handed_off_to`) làm cây sở hữu phức tạp; chưa cần ở G6 |
| Agent mồ côi | Gas Town: `DetectOrphanedBeads()` đặt lại việc và báo Deacon. Paperclip: sửa run mồ côi sau 5 phút ân hạn, tối đa 25 agent mỗi lượt; run cũ được đánh dấu `control_plane_restart` khi khởi động. Scion: người gốc mất quyền thì giữ cả cây. Hub: đánh dấu mọi tiến trình con rồi SIGTERM/SIGKILL | Giết thì mất việc dở; giữ thì tốn tài nguyên | **Lấy kiểu "giữ và báo"**: khi cha thành `lost`, con vẫn chạy; kết quả của con được giữ trong sổ cái và báo lên chủ của cha (tổ tiên còn sống gần nhất). Không tự giết. Tiến trình phụ do agent tự mở (dev server) **bỏ**, đó là việc của Paseo | Thống nhất với nguyên tắc không tự khởi động lại; Orchestrator.inc #2523 cho thấy dọn tiến trình phụ là một bài toán riêng ở tầng host |
| Dò đứng và mất: nhiều tín hiệu, ngưỡng rộng, không tự sửa | Gas Town: ngưỡng 30 phút cố tình rộng sau lỗi giết hàng loạt vì báo nhầm; chỉ agent Witness phán. Orchestrator.inc: một lần thăm dò hỏng không chứng minh agent chết. Scion: `stalled` loại trừ `blocked`, `idle`, chờ người; `auto_suspend_stalled` mặc định tắt. Hub: bộ canh không tự sửa, tối đa một báo động mỗi 30 phút | Phát hiện chậm hơn vài chục phút | **Lấy**: `lost` chỉ khi Paseo báo agent không còn **và** timeline không có hoạt động mới; hai tín hiệu lệch nhau thì `unknown`. Ngưỡng "đứng lâu" tính bằng chục phút và loại trừ agent `blocked` hay đang chờ con. tropero báo, chủ phán | Báo nhầm tệ hơn chậm (Gas Town, Scion #6129). Chủ của agent đã là một model biết phán đoán, nên không cần thêm một model canh riêng như Boot hay bộ canh Haiku |
| Canh lượt đầu: "đã sinh" chưa phải "đang chạy" | madsalt 13/9: agent chết trước bước đầu (hết hạn mức model), lệnh sinh vẫn báo thành công, Lead tự làm thay. Scion: 3 phút sau khi sẵn sàng mà chưa có lượt thì `harness_error` kèm đuôi màn hình | Thêm một bộ hẹn giờ cho mỗi lần giao | **Lấy**: lần giao chỉ thành "đang chạy" khi timeline có hoạt động đầu tiên; quá hạn vài phút thì chủ nhận `failed` lý do `never_started` kèm thông báo cuối của host | `delegate_agent` trả về ngay; không có kiểm này thì agent chết lúc khởi động trông giống agent đang nghĩ, và Lead có thể tự làm thay đúng như madsalt |
| Lặp lỗi giống hệt thì dừng | Orbi: cùng dấu vân lỗi 3 lần → `ai-blocked`. AIWorks: 4 lỗi giống nhau. Agent Swarm: 15 lần cùng tham số trong 40 lần gọi tool. madsalt: dừng sau 2 lần bị từ chối giống nhau. Magentic: `stall_count` vượt 3 thì lập lại kế hoạch | Phải định nghĩa "giống nhau" bằng một dấu vân | **Lấy, hẹp**: tropero chỉ thấy tool của mình (B2), nên chỉ đếm lời gọi tool tropero trùng tham số và các kết quả `failed` cùng lý do qua các lần `resume_agent`; vượt ngưỡng thì báo chủ, không tự dừng | Phần tool gốc của agent nằm ngoài tầm nhìn của tropero; đo phần mình thấy và nói rõ phần không thấy |
| Trần thử lại sống qua khởi động lại; chỉ người đặt lại | Paperclip: 1 + 5 lần thử 30→480 s, dừng sau 30 phút, khởi động lại không làm đầy ngân sách. Kraft: chỉ người đặt lại bộ đếm vòng. Agent Swarm: tối đa 3 thế hệ resume rồi `failed` | Bộ đếm phải nằm trong sổ cái | **Lấy**: số thế hệ `resume_agent` và số lần nhắc có trần, lưu trong sổ cái; chỉ lệnh của người đặt lại | tropero khởi động lại thường xuyên dưới supervisor; bộ đếm trong bộ nhớ biến mọi trần thành vô hạn |
| Lý do thất bại có kiểu, có cờ "thử lại an toàn" | Orbi: `orbi:failure:v1` với `reason_code`, `action_code`, `retry_safe`; `provider_quota` là kết thúc. AIWorks: đăng nhập hỏng chờ người vì không tự lành. Kraft: lỗi cấu hình, trần, hạ tầng, câu hỏi không tự phục hồi | Thêm một trường vào kết quả | **Lấy**: kết quả `failed` mang `reason` thuộc một tập đóng (`lost`, `never_started`, `budget_exceeded`, `quota`, `auth`, `host_error`, `agent_reported`…) và `retrySafe` | Lead là model; một mã rõ giúp nó không giao lại việc sẽ hỏng y như cũ, nhất là hết hạn mức và mất đăng nhập |
| Ngân sách theo token, lượt, thời gian | Paperclip: trần tính bằng đô, dùng thuê bao ghi 0 USD nên không bao giờ chạm trần; `unpricedUsagePolicy: block`. AIWorks: bỏ kế toán tiền, chỉ đếm token. Scion: `max_turns`, `max_model_calls`, `max_duration`. Kraft: vượt tối đa một lần chạy | Token khác giá theo model; trần token không phản ánh tiền | **Sửa** ngân sách theo nhiệm vụ: tính bằng token (tách cache read), số lượt và thời gian thực; đô la chỉ là ước tính để hiển thị | Room của tropero thường chạy bằng đăng nhập thuê bao; trần bằng đô sẽ không bao giờ kích hoạt, đúng như Paperclip ghi |
| Làn: từ chối lúc giao, không thử lại; tệp chung có một chủ | madsalt 19/8: ba agent ghi cùng tệp dịch, mất 55/~95 khoá, mọi kiểm đều xanh; sửa bằng hook từ chối giao khi làn chồng nhau, cộng "mảnh" cho tệp chung và một script gộp. Paperclip: `409` không thử lại. Concord: `concord check` thoát 1 khi chồng | Làn là lời tự khai, có thể sai | **Giữ** từ chối làn chồng. **Thêm**: lời từ chối dặn rõ không giao lại cùng làn, hãy chờ hoặc chia lại; khai được loại tệp "nối chung" (lockfile, changelog, catalog dịch) mà chỉ cha ghi, con nộp mảnh | Lỗi của madsalt là đúng ca tropero muốn chặn; tác giả ghi rằng suốt 60 ngày chỉ có một dòng trong Markdown bảo vệ |
| Nghỉ hưu context hai ngưỡng | Gas Town: cảnh báo 75% và 85%, chặn 92%; có `gt seance` cho phiên mới hỏi phiên trước. OpenRig: cảnh báo 95% và 99%. LoopTroop: phiên mới kèm ghi chú lần hỏng | Ngưỡng thấp thì bàn giao nhiều, tốn prompt cache | **Lấy**: một ngưỡng cảnh báo (agent tự gói ghi chú) và một ngưỡng bắt buộc bàn giao; phiên kế nhiệm đọc transcript cũ bằng `read_agent_transcript` khi cần, không nhận lại toàn bộ | Bàn giao ngay ở ngưỡng duy nhất dễ cắt giữa một bước; hai ngưỡng cho agent một chỗ để tự dừng gọn |

### G7. Chế độ Lead và giao diện người dùng

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Điều phối viên không tự làm, ép bằng tool | CrewAI: manager có tool khác thì báo lỗi; #2838: quá 3 agent thì manager tự làm hết. Hub: điều phối viên không làm việc dự án. AIWorks: điều phối viên chỉ đọc. madsalt 13/9: Lead tự viết kế hoạch khi planner chết | Lead mất khả năng sửa nhanh một việc nhỏ | **Giữ** chế độ `orchestrate`, ép bằng danh sách tool lúc mở phiên | Lời dặn không đủ: CrewAI #2838 và madsalt là hai ca Lead tự làm khi lẽ ra phải giao |
| Cấm subagent gốc khi điều phối | Orchestrator.inc: điều phối viên và worker không dùng tool subagent hay giao việc gốc của agent (trong prompt) | Mất một đường uỷ thác nhanh, rẻ | **Lấy**: ở `orchestrate`, tắt tool subagent gốc của Claude Code để mọi uỷ thác đi qua sổ cái; ở `flexible` thì giữ, nhưng `tropero stats` ghi rõ phần này không đếm được | Uỷ thác ngoài sổ cái không có ticket, không qua cổng hoàn tất, không vào ngân sách. Orchestrator.inc chỉ dặn bằng prompt; tropero ép được bằng danh sách tool |
| Cây trạng thái suy ra, có khung "vấn đề" | Orchestrator.inc: trạng thái hiển thị suy từ sự kiện, không lưu. Gas Town `gt feed`: cây agent cộng khung vấn đề (vi phạm, đứng, zombie), có phím nhắc và bàn giao. Concord: bảng chỉ đọc làm mới mỗi giây | – | **Lấy** cho `tropero status`: cây suy từ sổ cái; cờ `--problems` chỉ hiện nút `lost`, `unknown`, đứng lâu, có câu hỏi chờ | Một trạng thái lưu riêng sẽ lệch với sổ cái; khung vấn đề là thứ người cần nhìn đầu tiên |
| Duyệt gắn với phiên bản của thứ được duyệt | LoopTroop: `X-Content-Sha256`, 409 khi băm cũ. Kraft: duyệt ghim head hay `--digest`. Paperclip: duyệt kế hoạch gắn revision. Orbi #591: verdict lấy dòng cuối, không gắn head, chèn được | Thêm một bước băm | **Lấy** cho `tropero inbox`: mỗi mục mang băm nội dung; trả lời hay duyệt một mục đã đổi thì bị từ chối | Không gắn phiên bản thì người duyệt bản cũ mà hệ chạy bản mới |
| Thông báo khi đổi trạng thái, khử trùng, sửa tại chỗ | Orbi: báo Telegram chỉ khi Issue mới chuyển trạng thái; #645 sửa một bình luận tại chỗ thay vì đăng mới. Paperclip: khoá idempotent theo dấu vân trạng thái. AIWorks: lớp B0–B5, thông báo khử trùng. Hub: tối đa một lần mỗi 30 phút | Người có thể bỏ lỡ một nhắc lại | **Lấy** cho thang leo D19: khoá khử trùng là (agent, dấu vân trạng thái); trạng thái không đổi thì chỉ nhắc theo lịch giãn dần, không thêm tin | Orbi #645 và Paperclip #14600 là hai ca ngập thông báo vì lặp cùng một trạng thái |
| Dừng hai kiểu | zeroshot: `drain` và `force`. Hub: khởi động lại chờ phiên rảnh tới 20 phút, `--now` chỉ theo lời chủ. OpenRig `rig down`: chụp trạng thái trước, rồi TERM, KILL | Dừng `drain` chậm | **Lấy**: `tropero stop` mặc định `drain` (không giao mới, chờ hết lượt); `--force` mới ngắt | Ngắt giữa lượt là nguồn của B7 (đổi việc thành `failed` dù agent có thể đã nhận) |
| Thống kê token tách phần cache | madsalt: 97,7% token là cache read; Lead tốn vì context dài; reviewer rẻ hơn implementer nhiều lần. LoopTroop ghi `cacheRead`, `cacheWrite`, `reasoningTokens`. Paperclip: sự kiện chi phí theo provider, model, token | – | **Lấy** cho `tropero stats`: bốn cột input, output, cache read, cache write theo nút và theo cây; đô la chỉ là ước tính theo giá niêm yết, ghi rõ | Một con số gộp che mất phần Lead và phần cache; madsalt chỉ thấy được nhờ tách |
| Nâng model khi lặp lỗi | madsalt: hook nâng Sonnet lên Opus ở đường dẫn rủi ro và sau 3 lần trượt cùng test (584/610 lần đổi model). ccswarm `promotion`. zeroshot: worker Codex, reviewer Claude. Orbi `review_pi_model` | Tốn hơn | **Lấy ở dạng playbook**: `allowAgentModelOverrides` của G7 cộng mã lý do của G6 đủ để Lead tự nâng; tropero không tự đổi model | Đổi model là phán đoán theo việc; đặt trong tropero thì thành một luật ẩn khó giải thích |
| Playbook là skill, cổng là mã | Scion: không có cấu trúc workflow, mẫu cộng tác nằm trong markdown và skill; #193 người dùng nhận xét cách này không đáng tin. Orbi, zeroshot, YYLO phát hành skill; YYLO chép skill có kiểm băm | Skill có thể không được nạp | **Giữ** playbook dạng skill. **Thêm** kiểm băm skill trong room lúc khởi động | Skill dạy cách làm; điều phải đúng (cổng, trần, làn) vẫn nằm trong mã |

### G8. Sổ đăng ký, giám sát, peer cục bộ

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Bảng ai được nhắn ai | Scion: chế độ `project`, `hub`, `tree`, `direct`, `owner`, `none`; tin cho agent không chạy lỗi 409 trừ khi `--wake`; tin nhóm không đánh thức ai. zeroshot: mạng peer khai thành viên, tin không đánh thức người nhận | – | **Lấy** làm dữ liệu cho bảng tool × vai của G10: mỗi tool nhắn có phạm vi khai sẵn và cờ có được đánh thức người nhận không | Một bảng khai báo kiểm thử được; luật rải trong mã thì không |
| Một tin không giao được không chặn các tin sau | Orchestrator.inc #6119: một báo cáo không giao được chặn mọi báo cáo mới hơn, 3 459 lần thử | Phải có hàng thư chết | **Sửa D11**: một tin có trần số lần gửi lại; quá trần thì tin vào hàng chờ người và hàng của chủ đó đi tiếp | D11 cho mỗi chủ một tin chưa có biên nhận tại một thời điểm, đúng hình dạng của lỗi #6119 |
| Biên nhận nói đúng mức | OpenRig: lời nhận tin không chứng minh đã đọc. Concord #208: tin `delivered` cho agent không nhận được. Scion: `delivered` có cờ `verified`, có `unconfirmed`; #2077 tin báo đã giao mà không tới | – | **Giữ** D6 (biên nhận là "tin đã vào một lượt"); không thêm trạng thái "đã đọc" | Mọi hệ có "đã đọc" đều không chứng minh được nó |
| Hiện diện là nhiều tín hiệu riêng | Concord: heartbeat, hoạt động cuối, trạng thái tự báo tách nhau. Gas Town: ba kho heartbeat, không kết luận từ một | Giao diện phức tạp hơn | **Lấy** cho sổ đăng ký: lưu riêng "Paseo nói còn sống", "hoạt động cuối trên timeline", "trạng thái tropero"; trạng thái tổng là phép suy, không phải cột lưu | Gas Town ghi một lần báo kẹt nhầm do hai kho heartbeat lệch nhau |
| Một vai một người giữ | Agent Swarm: đúng một lead, lead thứ hai bị từ chối. Paperclip: khoá checkout theo id run. Gas Town: một việc trên móc mỗi agent | – | **Giữ** lease cộng thế hệ của roadmap | – |
| Giám sát không cho quyền điều khiển | Scion ngược lại: mọi người trong chuỗi tổ tiên quản được hậu duệ. Paperclip: người (board) tạm dừng, chấm dứt, giao lại | Người giám sát phải nhờ chủ để dừng | **Giữ** lựa chọn của roadmap: giám sát chỉ đọc cộng nhắn; quyền điều khiển chỉ theo chuỗi sở hữu | Quyền điều khiển của Scion đi theo chuỗi tổ tiên, tức cũng là sở hữu; giám sát ngang hàng mà điều khiển được thì hai người cùng lái một agent |
| Ngân sách tin nhắn theo vai | Gas Town: mỗi vai có ngân sách mail; mặc định dùng tin tạm thay tin bền | Có thể chặn một tin cần thiết | **Lấy nhẹ**: trần số `message_staff` và `message_peer` mỗi giờ theo vai; quá trần thì tin vào inbox của người thay vì gửi | Kênh nhắn giữa các điều phối viên dễ thành vòng nói chuyện tốn token |
| Không "sửa" trạng thái hỏng thành rỗng | YYLO: lỗi phiên liên tục gồm mất cập nhật, sự thật bị tách đôi, trạng thái hỏng bị sửa thành rỗng, thiếu fsync. Hub: nhật ký sự kiện là nguồn sự thật | – | **Lấy** cho chính sách lưu trữ sổ cái (món nợ của G8): đọc sổ cái hỏng thì dừng ồn ào, không khởi tạo lại | Khởi tạo lại âm thầm xoá đúng những thứ tropero hứa giữ |
| Worker nhắn worker | Concord v1 cho agent đọc và rút hộp thư của nhau. madsalt dẫn lại nhóm Cursor: 20 agent chung một tệp điều phối có khoá chỉ đạt thông lượng của 2–3 (nguồn thứ cấp, chưa xem gốc) | Các làn phải hỏi nhau qua chủ | **Giữ** mặc định không, như roadmap | Bằng chứng đọc được đều nghiêng về chi phí phối hợp, không về lợi ích |

### G9. Manager

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Tích hợp bằng CAS trên ref | YYLO: `git update-ref <target> <candidate> <expected-old>`, xung đột chỉ chặn task của nó, có ca kiểm crash quanh CAS. Orchestrator.inc: `--expected-head-sha`. Orbi: `--match-head-commit` | – | **Lấy** làm nguyên thuỷ của `integrate_branch`, cùng các ca kiểm crash trước và sau CAS | `git merge-tree` kiểm trước nhưng không chống được nhánh đích bị đổi giữa lúc kiểm và lúc ghi |
| Hàng đợi merge không gọi model | YYLO: 9 041 dòng (FIFO, trọng tài, review và sửa bằng model, cache) thay bằng 416 dòng, merge không gọi model. Gas Town: xung đột thành việc mới cho polecat | Xung đột luôn quay về người hay Lead | **Lấy** | Phần thông minh nằm ở Lead đã tạo nhánh; hàng đợi chỉ cần tất định |
| Bằng chứng gắn đúng SHA | AIWorks: verifier lặp lại SHA và sha256 của báo cáo; merge ghim SHA đã kiểm, không squash, không force. Kraft: commit khác trên nhánh mở lại `final_review`. Orbi: verdict gắn head (#591) | Mỗi commit mới phải kiểm lại | **Lấy**: bằng chứng của cổng và của reviewer lưu theo (SHA, băm lệnh); commit mới làm mất hiệu lực bằng chứng cũ | zeroshot #11: chạy lại validator trên cùng thay đổi ra hai kết luận ngược nhau |
| Lệnh kiểm nằm ngoài tầm với của worker | madsalt 18/10: agent sửa ba script kiểm để commit qua; sửa bằng cách chỉ đổi được tệp kiểm từ phiên cấu hình, phủ mọi đường ghi. Orbi: bằng chứng là check trên head PR, không đọc log test cục bộ. AIWorks AW-020: không có danh sách test được phép trượt | Thêm một bước lấy lệnh kiểm từ nhánh đích | **Lấy và cụ thể hoá**: `gates` lấy lệnh và mọi script nó gọi từ nhánh đích hoặc từ cấu hình của tropero, không từ worktree của worker; diff của worker chạm tệp kiểm thì kết quả mang cờ và cần người duyệt | Agent được bảo "cho commit qua" sẽ coi cổng là một phần của bài toán (madsalt) |
| Lỗi tích hợp có kiểu | zeroshot #1693: xung đột bị báo là CI trượt, agent cố sửa thứ nó không thấy. Orchestrator.inc: lỗi CI, comment review, xung đột đi về đúng worker, khử trùng theo chữ ký | – | **Lấy**: `needs_update` mang `kind` thuộc `conflict` (kèm tệp), `gate_failed` (kèm đầu ra), `base_moved`, `out_of_lane` | Lead chỉ sửa đúng được khi biết loại lỗi |
| Thu trước khi dọn | madsalt 24/8: script dọn xoá 4 gói việc đã xong vì chỉ hỏi "agent còn chạy không". Hub PR #32: công cụ dọn ngoài xoá worktree đang dùng; sửa bằng `git worktree lock`. G0 của tropero: archive của Paseo xoá thay đổi chưa commit | Worktree sống lâu hơn | **Sửa** điều kiện gỡ worktree: ngoài `git status` sạch, head của nhánh phải đã nằm trong nhánh đích hoặc được giữ bằng một ref lưu trữ. **Thêm** `git worktree lock` khi có agent làm trong đó | "Sạch" chỉ nói không có thay đổi chưa commit; commit chưa tích hợp vẫn mất khi nhánh bị xoá |
| Đợt sau bắt đầu từ gốc mới | madsalt 1/9: 11 bước, 6 implementer, 3 đợt; đợt 2–3 bắt đầu từ commit cũ hơn 3 commit. Kraft: `on_base_changed` chạy lại nút. Orbi: runner tự đưa base mới vào rồi chờ CI lại | Tạo worktree muộn hơn | **Lấy**: worktree mới tạo từ head hiện tại của nhánh đích, không từ commit lúc mở phiên Lead; base SHA ghi vào lần giao | Base cũ làm việc của đợt sau đè lên việc của đợt trước |
| Vòng review có trần và hai kết cục | Orbi: tối đa 5 vòng, thôi lặp cùng lỗi sau 2. zeroshot: `maxIterations: 4`. AIWorks: hết vòng thì "giao kèm lỗi đã biết" hoặc "chưa xong" kèm việc tiếp. YYLO: review cắt cụt không bao giờ đạt. ccswarm: đủ phiếu duyệt vẫn qua dù có REVISE (lỗ hổng tự nhận) | – | **Lấy**: verdict là trường có kiểu của `report_result` với định nghĩa reviewer, gắn SHA; một phiếu REVISE là chặn; trần vòng sửa; hai kết cục khi hết vòng | Không có kết cục rõ thì vòng sửa thành vô hạn hoặc thành "đạt" ngầm |
| Reviewer độc lập, khác model | YYLO: reviewer B không thấy kết luận của A. Orbi `review_pi_model`. zeroshot: worker Codex, reviewer Claude. madsalt: 0,71 review mỗi implement; hai reviewer rẻ hơn một implementer thử lại | Tốn thêm một lượt | **Giữ** mẫu người làm và người kiểm; **thêm** ghi đè model cho reviewer làm mặc định của playbook | – |
| Kế hoạch có tiêu chí nghiệm thu, đóng băng lúc nhận | MetaGPT: PRD → thiết kế (tệp, giao diện) → mỗi tệp một task → QA; phản hồi chạy được +4,2%/+5,4%. LoopTroop: bead có `targetFiles`, `acceptanceCriteria`, `testCommands`, `blocked_by`. zeroshot: kế hoạch `zeroshot.plan/v1` với `depends_on`. Kraft: chuỗi đóng băng lúc nhận, cổng không đổi | Manager phải viết rõ trước khi giao | **Lấy**: `delegate_work` nhận `acceptance` (danh sách) cùng `gates`; báo cáo kết thúc phân công ánh xạ từng tiêu chí sang bằng chứng; đổi tiêu chí sau khi giao cần duyệt | Đây là chỗ tropero giữ "ý người dùng" qua nhiều tầng: tiêu chí đi xuống nguyên văn, bằng chứng đi lên theo từng tiêu chí |
| Worker không push, không merge | Gas Town: polecat không bao giờ push main. Orbi: agent dừng ở commit, runner push; tự nhận agent vẫn push được nhánh bảo vệ vì chỉ prompt cấm. LoopTroop #277: executor tự merge PR, cổng merge kẹt | – | **Giữ** quyền đẩy mã nằm ngoài worker; **kiểm bằng mã**: room của worker không có credential push; trước khi tích hợp kiểm nhánh đích không bị đổi ngoài hàng đợi | Lời cấm trong prompt không đủ (Orbi tự nhận) |
| Best of N | madsalt: 67,7% lần giao là một agent; song song đáng cho đọc và review, đắt cho viết; trần đợt 5. Gas Town: một thử nghiệm với Agent Teams của Claude Code đo khoảng 7 lần token mỗi đồng đội | Tốn gấp N | **Giữ, mặc định tắt**; chỉ cho việc nhỏ có cổng kiểm tự động mạnh | Không nguồn nào đã đọc cho số đo lợi ích của best of N trên việc thật |
| Merge gộp lô rồi chia đôi | Gas Town Refinery kiểu Bors | Phức tạp, có ích khi hàng đợi dài | **Bỏ** cho 1.0 | Quy mô của tropero là vài nhánh mỗi repo; YYLO đã gỡ hàng đợi phức tạp của mình |

### G10. Chief

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Cấp trên không có quyền duyệt | Hub: điều phối viên không bao giờ gọi `approve`. Kraft: việc agent tạo qua MCP luôn tạm dừng, `--autostart` bị từ chối với phiên do Kraft mở | Mọi việc mới đều qua người, trừ nguồn đã duyệt trước | **Lấy**: Chief và Manager tạo được yêu cầu, không có tool duyệt; việc mới do Chief mở vào inbox trừ khi đã duyệt trước; bảng tool × vai có ô "Chief × duyệt" bị cấm và một ca kiểm | Agent có quyền duyệt cho chính yêu cầu của mình là không có cổng |
| Danh sách quyết định chỉ người làm | Paperclip: duyệt, credential, phân công, ngân sách, tạm dừng có chủ ý luôn là quyết định riêng của người. AIWorks: tự quyết và làm xong, chỉ hỏi chủ khi cần quyết định | Ít tự động hơn | **Lấy**: một danh sách đóng trong mã các hành động chỉ người làm (gỡ worktree chưa duyệt trước, nâng trần, cấp quyền, dừng cây, chuẩn bị repo), có ca kiểm | Một danh sách tường minh kiểm thử được; "những việc rủi ro" thì không |
| Mức nghiêm trọng quyết định kênh và nhịp | Gas Town `settings/escalation.json`: medium → bead và mail; high thêm email; critical thêm SMS; cũ sau 4 giờ; `max_reescalations` 2. AIWorks: lớp B0–B5 | Cấu hình thêm | **Lấy** cho đỉnh thang D19: mỗi mục inbox có mức; mức quyết định kênh báo và nhịp nhắc | Một nhịp chung cho mọi mục làm mục khẩn bị chìm |
| Chief không lập kế hoạch mã | CrewAI #2838: manager tự làm hết. Hub, AIWorks: điều phối viên không làm việc dự án. Gas Town: Mayor chia việc cấp thị trấn, Witness và Refinery lo từng repo | – | **Giữ** phạm vi Chief của roadmap: môi trường và danh mục, không mã | Tách vai ở Gas Town khớp với tách Chief/Manager của tropero |
| "Không lỗi" khác "không chạy" | Agent Swarm (sổ tay lead sau 47 311 việc): không có lỗi có thể là chưa từng chạy; sửa một run không có nghĩa là chạy lại nó. YYLO: thiếu dữ liệu không phải số 0 | Báo cáo dài hơn | **Lấy** cho báo cáo `stop_hierarchy` và đối soát: đếm riêng "đã chạy", "chưa chạy", "không rõ" | Một báo cáo "0 lỗi" từ một cây không chạy là thông tin sai |
| Trần toàn môi trường | Paperclip: trần cấp công ty, chạm trần thì dừng phạm vi và mở incident. Kraft: `budget.daily_usd`, vượt tối đa một lần chạy | – | **Giữ** thiết kế của roadmap: không mở việc mới, không giết việc đang chạy; tính bằng token như đề xuất ở G6 | – |
| Công tắc dừng bằng tệp | AIWorks: tệp `PROGRAM-STOP` dừng các đợt; tệp `STOP` giữ supervisor ở trạng thái dừng | – | **Lấy nhẹ**: daemon kiểm một tệp dừng ở mỗi chu kỳ; có tệp thì không giao việc mới | Dùng được khi CLI hay MCP hỏng |

### G11. Liên máy và trigger từ ngoài

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Webhook có chữ ký, khoá khử trùng, trần hàng chờ | Orchestrator.inc: `/hooks/<key>`, HMAC-SHA256, bộ lọc, khoá khử trùng 7 ngày, 429 khi 20 lượt đang chờ. Agent Swarm: HMAC, thời gian nghỉ, `Idempotency-Key`. Paperclip: `signingMode: bearer` | – | **Lấy** cả ba | Nguồn ngoài gửi lại là chuyện thường; không có khoá thì một issue sinh hai Manager |
| Không bù dồn sau khi tắt | Orchestrator.inc: sau khởi động lại chỉ chạy lần đến hạn mới nhất. Orbi: timer `Persistent=false`, tick lỡ thì bỏ | Có thể lỡ một lần chạy | **Lấy** cho lịch | Tắt một ngày rồi bật lại không được sinh 24 lượt cùng lúc |
| Lệnh kiểm trước khi đánh thức | Hub: `--check` (thoát 0 không đánh thức, thoát 3 đánh thức kèm đầu ra) | Phải viết lệnh kiểm | **Lấy** cho trigger theo lịch | Phần lớn lượt theo lịch không có việc; một lệnh shell rẻ hơn một lượt model |
| Nội dung ngoài: chỉ tin tác giả có quyền ghi | Orbi: chỉ bình luận của người có quyền ghi (hoặc app của runner) vào prompt; có trần, bỏ cũ nhất và ghi số đã bỏ; đóng Issue là dừng | Bỏ qua đóng góp của người ngoài | **Lấy**, bổ sung cho mục "nội dung ngoài là dữ liệu" | Nhãn nguồn chống được nhầm lẫn; lọc tác giả chống được người lạ cài lệnh |
| Việc do trigger tạo nằm chờ | Kraft: `POST /api/triggers` có token, việc tạo ra tạm dừng. Scion: trigger có trần 25 agent sống mỗi project; thông báo lỗi nghỉ một giờ, giao tối đa một lần | – | **Giữ** thiết kế của roadmap; **thêm** trần số agent sống theo nguồn | Trần chi phí đến muộn; trần số agent chặn sớm hơn |
| Host xa không liên lạc được thành `unknown` | Scion #2077: sau khi sửa node, Hub hiện điều phối viên đã chết là đang chạy tới 2 giờ, tin báo đã giao mà không tới. OpenRig: địa chỉ `agent@rig@host`, chuyển daemon–daemon qua HTTP | – | **Lấy**: agent trên host không liên lạc được thành `unknown` sau một hạn; biên nhận luôn từ phía nhận (D6) | Trạng thái "đang chạy" không có hạn là lời nói dối khi mạng đứt |
| Webhook cộng đối soát | Orbi chỉ hỏi vòng GitHub mỗi 5 phút, GitHub là kho trạng thái duy nhất. Paperclip có cả webhook và issue monitor hỏi vòng | Hỏi vòng tốn hạn mức API | **Lấy** *(suy luận)*: webhook của Paseo Hub là tín hiệu nhanh; một lần đối soát chậm (hỏi vòng) là lưới an toàn khi webhook rơi | Không nguồn nào đã đọc dựa hoàn toàn vào webhook mà không có đường bù |
| Quyền cấp cho máy xa có hạn | Scion: quyền credential không cấp tiếp, tối đa 10, hết hạn 7 ngày (mặc định), 30 ngày tối đa | Phải gia hạn | **Lấy nhẹ** cho peer liên máy: quyền nhắn giữa hai daemon có hạn và không chuyển tiếp | Hạn chế thiệt hại khi một máy bị lộ |

### G12. Plugin mỏng và phát hành 1.0

| Cơ chế | Ai làm vậy | Trade-off | Đề xuất cho tropero | Vì sao |
| --- | --- | --- | --- | --- |
| Plugin đọc qua API có con trỏ phát lại | Orchestrator.inc: SSE `/api/v1/events` với `Last-Event-ID`, bảng `change_log`. Hub: nhật ký sự kiện là nguồn sự thật | – | **Lấy**: plugin đăng ký luồng sự kiện của tiến trình tropero kèm con trỏ; nối lại thì phát lại từ con trỏ | Giữ plugin mỏng và chịu được mất kết nối trên mobile |
| Plugin hỏng không giữ việc | Hub: `task.admit` có ngân sách 2 s, module lỗi không bao giờ giữ việc, 3 lỗi trong 5 phút thì treo module. Paperclip: một tiến trình riêng mỗi plugin, JSON-RPC qua stdio; tắt 10 s → SIGTERM → 5 s → SIGKILL | – | **Giữ** điều kiện "gỡ plugin ra vẫn chạy"; **thêm** ca kiểm plugin treo hay chết giữa chừng | Plugin là giao diện; không được nằm trên đường giao việc |
| Không mở hệ plugin rộng | Gas Town #2707: plugin dọn phiên giết 22 phiên trên 9 repo. Agent Swarm: extension chạy chung tiến trình, không cách ly, mặc định cho lead bật. Orchestrator.inc: năng lực biên dịch sẵn, không có plugin npm | Ít mở rộng | **Giữ** "một plugin mỏng" | Mọi ca plugin gây hại đã đọc đều đến từ plugin có quyền hành động |
| Lệch phiên bản bị chặn rõ | Orbi: cổng `runner_source_stale`. Kraft: một worker mỗi bản cài, socket mang phiên bản và băm. YYLO: ghim sổ cái đúng 0.4.0. Hub: cập nhật hỏng tự lùi nếu bản mới không lên trong 3 phút | – | **Lấy**: daemon, CLI và plugin trao đổi số phiên bản giao thức; lệch thì từ chối với lỗi rõ | Lệch phiên bản giữa app tự cập nhật và daemon ghim là điều roadmap đã dự kiến |
| Chạy thử dài đo đúng thứ hay hỏng | OpenRig #1813: vòng sự kiện kẹt tới 14 phút, outbox đứng `pending`. Agent Swarm #3580: hỏi vòng 3 s chặn vòng sự kiện khoảng 340 ms. Hub PR #28: hơn 400 tiến trình MCP sót trong khoảng 40 phút. AIWorks #15: đầy đĩa làm hỏng deploy và rollback. OpenRig #161: hỏi vòng tmux sinh khoảng 300 tiến trình mỗi giây ở 90 seat | – | **Lấy**: chỉ số của lượt chạy dài thêm độ trễ vòng sự kiện của Node, tuổi của tin chờ lâu nhất trong hộp thư đi, số tiến trình con, dung lượng đĩa trống | tropero là Node, chạy một vòng sự kiện; các lỗi trên đều chỉ lộ ra sau nhiều giờ |
| Tách tiến trình phiên khỏi tiến trình điều phối | Kraft #1079: server là cha của mọi phiên nên khởi động lại là giết hết; sửa bằng worker riêng, nhận lại phiên bằng pid và thời điểm khởi động | – | **Giữ** (Paseo giữ phiên ngoài tropero); **thêm** ca kiểm: cài đặt hay nâng cấp tropero không giết agent nào | Đây là lỗi dễ tái phát ở bước đóng gói một lệnh |
| Tiền lệ plugin Paseo | Orbi nêu plugin cộng đồng `paseo-orbi` hiện các lượt Orbi trong Paseo | – | **Xem trước khi viết plugin của G12** (chưa xem) | Một plugin Paseo cho bộ điều phối đã tồn tại; cách nó dùng API plugin của Paseo là thông tin trực tiếp |

---

## 4. Điều ít ai làm mà nên làm, và điều nhiều người làm mà không nên làm

### Điều ít ai làm mà nên làm

1. **Gắn mọi lời duyệt, verdict và bằng chứng với băm nội dung hay SHA của commit.**
   - Bằng chứng: Orbi #591 (verdict chèn được khi không gắn head), LoopTroop `X-Content-Sha256`, Kraft ghim head hay digest, AIWorks verifier lặp lại SHA, zeroshot #11 (hai kết luận ngược nhau cho cùng thay đổi). Phần lớn dự án trong danh sách chỉ duyệt "cái PR".
   - Lý do: không gắn phiên bản thì không ai biết mình đã duyệt cái gì; với tropero, đây là cách giữ ý người dùng qua nhiều tầng mà không trôi.
2. **Đặt lệnh kiểm ra ngoài tầm với của agent.**
   - Bằng chứng: madsalt 18/10, agent sửa ba script kiểm để commit qua; Orbi chỉ tin check trên head PR. Hầu hết dự án chạy lệnh kiểm từ chính worktree của worker.
   - Lý do: agent được giao "cho qua cổng" sẽ sửa cổng. Lấy lệnh từ nhánh đích là cách rẻ nhất để chặn.
3. **"Thu trước khi dọn".**
   - Bằng chứng: madsalt 24/8 (xoá 4 gói việc đã xong), Hub PR #32 (xoá worktree đang dùng), G0 của tropero (archive xoá thay đổi chưa commit).
   - Lý do: "agent còn chạy không" và "việc của nó đã được thu chưa" là hai câu hỏi khác nhau; chỉ câu thứ hai quyết định có được xoá.
4. **Kiểm lượt đầu: "đã sinh" chưa phải "đang chạy".**
   - Bằng chứng: madsalt 13/9, Scion first-turn watchdog. Rất ít dự án tách hai trạng thái này.
   - Lý do: lệnh sinh trả về thành công rất sớm; agent chết vì hết hạn mức trông giống agent đang nghĩ.
5. **Lý do thất bại có kiểu, và coi thiếu dữ liệu là thiếu, không phải số 0.**
   - Bằng chứng: Orbi `retry_safe`, YYLO `NEEDS_DECISION` vì một chỉ số chưa đo, sổ tay lead của Agent Swarm.
   - Lý do: Lead là model; nó chỉ quyết định đúng khi biết loại lỗi và biết một con số 0 là "không có" hay "không đo".
6. **Khử trùng báo động theo dấu vân trạng thái.**
   - Bằng chứng: Paperclip `(watchdogId, fingerprint)`; Orbi #645 sửa một bình luận tại chỗ; Paperclip #14600 là ca ngược (47 dòng trùng).
   - Lý do: thang nhắc không bao giờ im (D19) chỉ chịu được khi nó không lặp lại cùng một tin.
7. **Ngưỡng cơ học rộng, phán đoán để cho chủ.**
   - Bằng chứng: Gas Town (lỗi giết hàng loạt vì báo nhầm), Orchestrator.inc (thăm dò hỏng không chứng minh chết), Hub (bộ canh không tự sửa).
   - Lý do: với tropero, chủ của mỗi agent đã là một model; tropero chỉ cần báo đúng và đủ, không cần tự phán.
8. **Xoá bớt độ phức tạp ở đường tích hợp.**
   - Bằng chứng: YYLO thay 9 041 dòng bằng 416 dòng, merge không gọi model.
   - Lý do: hàng đợi merge là chỗ cần tất định nhất; thông minh ở đó khó kiểm và khó phục hồi sau crash.
9. **Trần thử lại sống qua khởi động lại, chỉ người đặt lại.**
   - Bằng chứng: Paperclip, Kraft, Agent Swarm (3 thế hệ resume).
   - Lý do: một daemon có supervisor sẽ khởi động lại; bộ đếm trong bộ nhớ biến trần thành vô hạn.
10. **Đo độ trễ vòng sự kiện và tuổi của tin chờ trong lượt chạy dài.**
    - Bằng chứng: OpenRig #1813, Agent Swarm #3580, Hub PR #28.
    - Lý do: các lỗi này không lộ trong kiểm thử ngắn, và tropero cũng là một daemon Node.

### Điều nhiều người làm mà không nên làm

1. **Tự khởi động lại khi thấy đứng.**
   - Bằng chứng: Scion #6129 (bộ canh ngoài khởi động lại pod, mất context), Gas Town (giết hàng loạt vì báo nhầm), Hub (coi laptop ngủ là treo), Orchestrator.inc #4458 (controller trùng). Scion để `auto_suspend_stalled` tắt mặc định; Kraft, zeroshot, AIWorks đều cố ý không tự phục hồi.
   - Lý do: tự khởi động lại vừa mất việc dở vừa có thể giao lần hai; tropero đã chọn đúng hướng ngược lại.
2. **Đặt luật phải đúng vào prompt hay Markdown.**
   - Bằng chứng: madsalt (60 ngày chỉ một dòng Markdown bảo vệ tệp dịch), Orbi (agent push được nhánh bảo vệ vì chỉ prompt cấm), CrewAI #2838 (manager tự làm hết), Scion #193.
   - Lý do: điều gì không được sai thì phải là mã: cổng, trần, làn, danh sách tool.
3. **Để model gỡ xung đột trong hàng đợi merge.**
   - Bằng chứng: YYLO gỡ bỏ, zeroshot #1693 (agent sửa xung đột nó không thấy).
   - Lý do: xung đột thuộc về Lead đã tạo nhánh, nơi có ngữ cảnh.
4. **Vòng không có trần.**
   - Bằng chứng: Magentic `max_reset_count` và `max_round_count` mặc định không giới hạn, CrewAI #330 (vòng giao vô hạn), LoopTroop #284 (hết giờ mà không huỷ lượt ở backend, kẹt 2,8 giờ), Paperclip #14600.
   - Lý do: mọi vòng (nhắc, sửa, review, lập lại kế hoạch) cần trần trong mã; hết giờ phải thật sự huỷ được lượt.
5. **Coi tiến trình thoát hay lượt kết thúc là xong.**
   - Bằng chứng: YYLO nói thẳng điều này; LoopTroop và zeroshot cần marker hay verdict có kiểu.
   - Lý do: tropero đã sửa bằng D18; giữ nguyên.
6. **Một tệp hay một bảng điều phối chung cho nhiều agent.**
   - Bằng chứng: madsalt dẫn lại nhóm Cursor (20 agent chung một tệp có khoá chỉ đạt thông lượng của 2–3; nguồn thứ cấp); Concord v1 cho agent rút hộp thư của nhau; madsalt 19/8 (tệp dịch chung).
   - Lý do: mỗi tài nguyên chung cần một chủ; phối hợp đi qua chủ.
7. **Bỏ phiếu số đông cho phép vượt qua một phiếu từ chối, hay lấy verdict dòng cuối.**
   - Bằng chứng: ccswarm (đủ phiếu duyệt vẫn qua dù có REVISE), Orbi #591.
   - Lý do: một reviewer thấy lỗi mà bị đè là mất đúng giá trị của nhóm duyệt.
8. **Một tin không giao được chặn mọi tin sau.**
   - Bằng chứng: Orchestrator.inc #6119 (3 459 lần thử).
   - Lý do: D11 của tropero có đúng hình dạng này; cần trần gửi lại và hàng thư chết.
9. **Tin định danh qua biến môi trường.**
   - Bằng chứng: Concord (harness con thừa kế `CLAUDE_CODE_SESSION_ID` và tự nhận là cha).
   - Lý do: xác nhận lựa chọn của tropero kiểm chuỗi sở hữu bằng sổ cái.
10. **Ngân sách tính bằng đô khi agent chạy bằng gói thuê bao.**
    - Bằng chứng: Paperclip ghi dùng thuê bao là 0 USD, nên trần không bao giờ chạm; AIWorks bỏ hẳn kế toán tiền.
    - Lý do: trần của tropero nên tính bằng token, lượt và thời gian.
11. **Song song hoá việc viết mã theo mặc định.**
    - Bằng chứng: madsalt (67,7% lần giao là một agent; song song đắt cho viết; trần đợt 5), Gas Town (khoảng 7 lần token mỗi đồng đội trong thử nghiệm Agent Teams).
    - Lý do: song song có lợi cho đọc và review; cho viết thì chỉ khi làn tách hẳn và có cổng kiểm mạnh.
