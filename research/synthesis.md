# Tổng hợp nghiên cứu cho G6–G12

Ngày 2026-12-03. File này là chỗ **quyết định**: mỗi dòng nói lấy gì, bỏ gì, vào giai đoạn nào, và vì sao. Bằng chứng nằm trong các file nguồn; ở đây chỉ dẫn về chúng.

| Ký hiệu | File | Nội dung |
| --- | --- | --- |
| IF | [intent-fidelity.md](intent-fidelity.md) | Ý định của người đi qua nhiều tầng agent: lỗi đã được đo, mô hình lỗi, đề xuất theo giai đoạn |
| PA | [prompting-agents.md](prompting-agents.md) | Hai mươi nguyên tắc viết prompt, mô tả tool, tin hệ thống; rà soát từng chuỗi của tropero |
| OS | [orchestrator-survey.md](orchestrator-survey.md) | Mười chín hệ điều phối: ai làm gì, vỡ ở đâu |
| LS | [laws-of-software.md](laws-of-software.md) | Luật phần mềm áp cho agent và cho mã của tropero |
| OL | [origin-lessons.md](origin-lessons.md) | Những ý còn giá trị của giáo án gốc |
| CC | [agent-cli-controls.md](agent-cli-controls.md) | Claude Code và Pi cho phép kiểm soát gì ở từng phiên |
| PG | [paseo-g6-g12.md](paseo-g6-g12.md) | Paseo 0.18.2 có gì và thiếu gì cho từng giai đoạn |
| AT | `articles-and-talks.md` | Hai bài viết, một bộ skill và các bài nói: **chưa có lúc viết file này**; khi có sẽ bổ sung mục 9 |

Agent phụ viết các file trên. Tôi đã đọc lại phần đề xuất và kiểm các nhận định mà quyết định dựa vào bằng cách đối chiếu với mã của tropero (mục 8 ghi rõ cái nào đã kiểm).

## 1. Ba điều chi phối mọi giai đoạn

1. **Ý định đi xuống là văn bản không đổi, do hệ thống mang.** 71,9% lần mất ràng buộc xảy ra ngay ở bước chuyển đầu tiên, và lead mạnh với executor yếu là cấu hình tệ nhất (12,5% hành động trái phép so với 0,6%) [PA N8, IF 2.2]. tropero đang chạy đúng cấu hình đó. Vậy lời của người không được đi qua lời kể lại của từng tầng.
2. **Sự thật đi lên là lời khai có cấu trúc, kèm tham chiếu; thứ gì máy kiểm được thì máy kiểm.** Phần lớn báo cáo thiếu không khai phần thiếu; ép hợp đồng "đo rồi mới được tuyên bố" đưa tỉ lệ sai thầm lặng từ 14,1% về 3,2% [PA N13, N18]. Prompt chỉ định hướng; cổng trong mã mới cưỡng chế [LS, IF 3.3].
3. **Mỗi tầng thêm là một chỗ mất thông tin ở cả hai chiều**, nên tầng mới phải có điều kiện mở cửa đo được, và độ sâu tính từ người chứ không tính từ Lead [IF 6.5, LS].

## 2. G6: lấy

| Cơ chế | Nguồn | Quyết định |
| --- | --- | --- |
| Lời giao có `acceptance` bắt buộc, tropero đánh số; `constraints`, `writes` tuỳ chọn | IF 6.1, PA 3.2, OL | D22. Không làm kiểu kiểm `command/artifact/judgement`: chưa có gì chạy chúng trước G9 |
| Báo cáo theo từng tiêu chí kèm bằng chứng; trạng thái `partial` và `not_done` là kết thúc hợp lệ; trường `gaps` bắt buộc | IF 6.3, PA N18–N19 | D23. Tên `not_done` thay cho `cannot_meet`: chữ thường ngày, model yếu ít nhầm |
| Bằng chứng trỏ tới kết quả của agent con phải là kết quả `completed` | IF 6.4 | D23 |
| Lời của người đi nguyên văn tới mọi agent trong cây, tropero tự lấy từ transcript của phiên gốc | PA N8, IF 6.2 | D24. Không cho tầng giữa một trường để viết lại |
| Đóng khung kết quả là lời của agent, vô hiệu thẻ và tiền tố hệ thống trong thân | PA N20, 4.1 | Làm ngay trong đợt sửa chữ trước G6 |
| Agent kết thúc lượt khi con còn chạy thì là "đang chờ con", không bị nhắc | OS G6 | D26, sửa D18 |
| Cha báo cáo khi con còn việc thì bị từ chối, kèm hai lối hợp lệ | OS, ROADMAP | D26 |
| Độ sâu tính bằng chuỗi sở hữu từ gốc; danh sách `agents` theo định nghĩa; trần số agent cả cây; trần số lần giao của một nhiệm vụ; trần số lần tiếp tục | IF 6.5, OS, LS | D25 |
| Làn ghi: con nằm trong làn của cha; người ghi không khai làn thì giữ cả thư mục | OS (madsalt), OL | D27 |
| Ngân sách bằng lượt, thời gian, token; không bằng đô | OS (Paperclip), CC | D28 |
| Lý do thất bại thuộc tập đóng, kèm nguyên nhân `quota`/`auth` khi nhận ra | OS (Orbi, madsalt) | D28 |
| Dò đứng lâu bằng dấu vân transcript, ngưỡng rộng, không tự sửa | OS (Gas Town, Scion) | D28 |
| Dò lặp chỉ trên lời gọi tool của tropero trùng tham số | OS, IF 6.6 | D28. Tool gốc của agent nằm ngoài tầm nhìn |
| Sau khi context bị nén: gửi lại nguyên văn lời giao | PA N8 (neo lại), OL (`PreCompact`) | D29 |
| Usage tự cộng trong sổ cái; Claude theo lượt, Pi theo tổng phiên | PG | D28 |
| `listSessions` phải thấy agent nền; cha nằm ở label | PG | Đối soát của G6 |

## 3. G6: bỏ hoặc hoãn

| Ý | Nguồn | Vì sao |
| --- | --- | --- |
| Agent giám sát đọc trace của agent khác | IF 6.6 | Judge kém ở chính việc này; tốn 10–15% mỗi bước |
| Tự khởi động lại agent "kẹt" | OS | Báo nhầm gây hại hơn chậm |
| `brief:` là một họ tham chiếu riêng | IF 6.1 | Cha viết lời giao cho con khi đang giữ lời giao của mình; lời của người đã đi nguyên văn. Chưa ai cần đọc lời giao của tầng trên |
| Câu hỏi `kind: "intent"` chuyển tiếp nguyên văn | IF 6.7 | Hoãn tới G9. Với độ sâu 2, người hỏi lồng nhau là agent chỉ đọc; nơi cần là chuỗi agent → Lead → Manager → người |
| Khoá tài nguyên (cổng, DB, bộ test) chung cơ chế với làn | OL | Hoãn tới G9: khi mỗi agent có worktree thì đây mới là phần dùng chung còn lại |
| Tệp "nối chung" chỉ cha ghi, con nộp mảnh | OS (madsalt) | Hoãn tới G9, cùng lúc đo làn bằng Git |
| Phiên kế nhiệm khi context lớn | ROADMAP G6 cũ | Chuyển sang G7 (D29): agent một nhiệm vụ không có ranh giới lượt để bàn giao; G7 cần đúng nguyên thuỷ này để đổi chế độ Lead |
| Trần ngân sách bằng đô | OS | Đăng nhập thuê bao ghi 0 USD |

## 4. G7

- **Ghi và cho người xác nhận ý định ở cửa vào** (`tropero run`): ý định gốc có trần độ dài, người thấy đúng đoạn sẽ đi xuống mọi agent [IF 7.1]. G6 đã lấy nguyên văn từ transcript; G7 thêm chỗ để người sửa trước khi chạy.
- **Chế độ `orchestrate`: tắt tool subagent gốc của Claude Code**, và bỏ tên tool `Edit`, `Write`, `NotebookEdit` bằng danh sách cấm thay vì chỉ dặn [CC, OS]. Bash vẫn ghi được: nói rõ, không giả là đã chặn.
- **Sandbox**: chỉ bọc Bash; làn khả thi là worktree làm cwd cộng `blockWritesOutsideWorkingDirectories` [CC]. Thử đúng tổ hợp đó, không thử `--settings` chung chung.
- **Skill**: đặt ở `<CLAUDE_CONFIG_DIR>/skills` của room, phải thêm `Skill` vào `--tools`. Luật điều phối ở system prompt; skill chỉ chứa playbook, vì skill có thể rơi khỏi context sau khi nén [CC, OL].
- **Hội đồng model và best of N mặc định tắt**; chỉ bật khi các bản độc lập và có bộ chọn tất định [IF 5, OS].
- **`tropero inbox` là một hàng chờ duy nhất** cho câu hỏi, cảnh báo và yêu cầu duyệt [LS].
- **Đổi model, thinking giữa phiên không có ở SDK công khai**; đổi tool phải mở lại phiên. `reload()` rồi `setOptions` cần thử trước [PG].
- **Nguyên thuỷ "phiên kế nhiệm"** (đổi phiên host dưới cùng một phiên tropero, kèm bản bàn giao): làm ở đây, dùng cho đổi chế độ và cho nghỉ hưu context.
- **Pi 1.7.0 có `--tools`**: thử provider tuỳ biến để trả món nợ "Pi không giới hạn được tool gốc" [CC].
- Đo: số lần Lead gọi `list_agents` ngay sau khi giao; token của bề mặt tool theo vai [PA 5].

## 5. G8

- **Sửa D11 trước khi thêm hộp thư theo vai**: một tin không giao được không được chặn các tin sau; cần trần số lần gửi lại và hàng tin chết [OS].
- Tin hộp thư mang băm nội dung; cảnh báo khử trùng theo dấu vân trạng thái [OS].
- **Giám sát chỉ đọc là mặc định**; `message_staff` tới agent của người khác đụng luật Demeter và D19. Giữ nguyên tắc "mỗi agent chỉ nghe chủ của nó": người giám sát nhắn cho chủ, không nhắn cho agent của chủ [LS].
- Kiểm toán quy trình chỉ đọc (ai giao gì, ai duyệt gì) dựng từ sổ cái [OL].
- Cửa giữa G8 và G9: một đợt dùng thật có số đo trước khi mở tầng Manager [OL, LS].

## 6. G9

- `integrate_branch` chạy bằng `git update-ref` với giá trị cũ mong đợi, **không gọi model**; bằng chứng gắn với SHA; lệnh cổng lấy từ nhánh đích, không lấy từ nhánh của agent [OS].
- Nhánh nào sửa file kiểm thử hoặc file cổng thì bị gắn cờ cho người xem [OL, LS: agent không sửa cổng của chính nó].
- Gỡ worktree chỉ khi công việc đã nằm trong nhánh đích; Paseo archive xoá worktree bằng `--force` mà không kiểm, nên tropero tự kiểm `git status` trước [PG].
- `autoArchive` của Paseo không được bật [PG].
- Managed Lead **không** tự báo cáo sau mỗi lượt: báo theo mốc và theo phần chênh [IF 4.7].
- Dưới Manager, agent của Lead không giao tiếp được nữa: độ sâu tính từ gốc (D25) tự cho kết quả này.
- Câu hỏi về ý định đi lên nguyên văn (`forward`) [IF 6.7]; khoá tài nguyên; tệp nối chung.
- Manager xếp việc theo phụ thuộc và đòn bẩy [OL].

## 7. G10–G12

- **G10**: Chief và Manager tạo được yêu cầu duyệt nhưng không có tool duyệt; phê duyệt cũ không bao giờ tính cho thao tác mới; phê duyệt mang tham chiếu bằng chứng [OS, OL, LS]. `prepare_repository` tự chạy `git clone`/`git init` rồi mới gọi `workspaces.open` [PG].
- **G11**: connected hosts của Paseo không chở tin giữa hai tropero, nên peer liên máy đi qua HTTP giữa hai daemon tropero; Hub khởi động một agent thường, bí mật webhook nằm ở Hub [PG]. Trigger theo lịch chạy lệnh kiểm trước, không chạy bù; webhook có khoá khử trùng và trần hàng đợi; chỉ nhận nội dung từ tác giả có quyền ghi [OS].
- **G12**: plugin đọc luồng sự kiện có con trỏ; hook `agent.open.before` chạy cho mọi lần mở nên plugin phải lọc theo label [PG, OS]. Đo độ trễ vòng sự kiện của Node và tuổi tin chờ lâu nhất [OS]. Xem plugin cộng đồng `paseo-orbi` trước khi viết.

## 8. Điều tôi đã tự kiểm lại

| Nhận định của agent phụ | Kiểm bằng | Kết quả |
| --- | --- | --- |
| Thân báo cáo chèn vào `<agent-result>` không được thoát | Đọc `formatUpdates` trong `messages.ts` | Đúng: chỉ thuộc tính đi qua `attribute()` |
| D18 sẽ nhắc mọi agent tầng giữa ngay lần uỷ thác đầu | Đọc `settle` và `nudge` trong `orchestrator.ts` | Đúng: lượt kết thúc không có báo cáo luôn dẫn tới `nudge` |
| `resume_agent.session` nhận tham chiếu kết quả; `delegate_agent.agent` là tên định nghĩa | Đọc `tools.ts` | Đúng |
| `turn_ended.usage` của Pi rỗng; `listSessions` thiếu agent nền | Đọc `paseo-host.ts` (`toUsage`, `listSessions`) | Khớp với mã adapter; phần hành vi của daemon sẽ kiểm trên Paseo thật ở G6 |
| Định nghĩa đã có trường `agents` | Đọc `definitions/src/schema.ts` và `agents/*.md` | Đúng: `implementer` cho `scout`; `generalist` cho `scout`, `researcher` |

Chưa kiểm lại và vì vậy chỉ dùng làm định hướng: các con số của bài báo (tôi đọc qua bản tóm của agent phụ, không đọc lại thân bài); hành vi của Hub và connected hosts (kiểm ở G11).

## 9. Bài viết và bài nói

Chi tiết ở [articles-and-talks.md](articles-and-talks.md). Mục này chỉ ghi phạm vi đã đọc và những ý làm đổi, hoặc thêm vào, các quyết định ở trên.

**Đã đọc:** bài SLP (hết phần bài); bài "10 anti-pattern" (mở đầu và 3 mục đầu); kho 100x-engineer-skill (95 file văn bản); 30 bài nói ở AI Engineer Code Summit 2026, mỗi bài bằng bản viết kèm transcript.

**Chưa xem:** 7 mục sau của bài "10 anti-pattern" (nằm sau khoá học trả phí); 6 bài nói có nội dung nhưng ngoài phạm vi (chỉ đọc phần mở đầu); phần còn lại của danh mục bài nói (trang chỉ hiện 36 trên 1.530 bài, nút tải thêm không chạy nên không có cả tiêu đề). Hai liên kết mà bài SLP trích (Andrew Ng, một preprint) không mở.

**Độ tin:** gần như toàn bộ là lời kể của chính tác giả, không nguồn nào so sánh có đối chứng cho một hệ điều phối nhiều tầng. Vì vậy các nguồn này được dùng để củng cố hoặc bổ sung thiết kế, không dùng để đảo một quyết định đã có số đo riêng của tropero.

### Không đổi quyết định nào, củng cố D22–D29

Tiêu chí đánh số, báo cáo theo tiêu chí có phần chưa làm, lời của người nguyên văn, cha không báo cáo khi con còn làm: nhiều nguồn độc lập cùng chọn. Kênh worker nhắn worker: sáu nguồn bàn tới, không nguồn nào có dữ liệu để đảo mặc định "không".

### Đã đưa vào G6

| Ý | Nguồn | Ở đâu trong mã |
| --- | --- | --- |
| Giữ chỗ làn ghi và sức chứa trong bộ nhớ trước lần `await` đầu, cùng khuôn với trần số agent | Konda | `starting` mang cả làn; `claimLane` và `requireCapacity` chạy liền nhau, không `await` ở giữa |
| "Lặp" chỉ tính khi cùng lời gọi mà kết quả trả về cũng không đổi | Khan, Ronacher | `noteRepeat` so cả văn bản kết quả |
| Kết quả do hệ thống ghi mang mã lý do | Konda | `cause="…"` trên khối kết quả, kèm một câu khuyên theo từng mã |
| Cache đọc ghi riêng, không tính vào trần; host không báo usage thì nói rõ là không đo | Almeida | `cache_tokens`; dòng "Tokens are not metered for this provider." |
| Tin gửi lại sau khi nén dựng từ sổ cái, không từ tóm tắt của agent | Weitekamp, Martin, 100x | `reanchorMessage`: lời giao, tiêu chí, giới hạn, danh sách agent con kèm `result:` |
| Lỗi của tool là hướng dẫn: lý do, cái gì còn dở, bước kế tiếp, có ca kiểm câu chữ | Tan, 100x | mọi `TroperoError` có `nextAction`; `tree.test.ts` kiểm nguyên văn |
| Tin hệ thống tự nói nó không mang thẩm quyền mới | 100x | dòng đầu của tin nhắc lại lời giao và của tin nhắc báo cáo |

### Hoãn, có nơi nhận

| Ý | Vì sao chưa làm ở G6 | Nơi nhận |
| --- | --- | --- |
| Lead khai các làn dự định, báo cáo của cha trả lời từng làn | Cần chế độ `orchestrate` và playbook để có "kế hoạch" làm đối tượng kiểm | G7 |
| `reads` cạnh `writes` | Chưa có số đo va chạm về nghĩa; làn ghi mới chạy | G9, cùng lúc đo làn bằng `git diff` |
| Bằng chứng gắn nhãn "daemon đo" hay "agent khai" | Hôm nay mọi bằng chứng đều là agent khai, và tin giao kết quả nói rõ như vậy; nhãn chỉ có nghĩa khi tropero tự chạy cổng | G9 (`gates`) |
| Chống làm xanh gian: đường dẫn được bảo vệ lấy từ nhánh gốc, cổng "từng thấy đỏ" | Thuộc về cổng chất lượng | G9 |
| Thang leo xét thêm tín hiệu tiến triển của chủ | Thang hiện tính theo đồng hồ và đã đo trên Paseo thật; đổi nó cần số đo lượt dài | G8 |
| Bộ kiểm hành vi cho prompt và playbook | Cần agent thật và một quy tắc quyết định viết trước | G7 |
| Hook chặn kết thúc phiên cho room Claude | Số lần nhắc đo được đang thấp; thêm hook là thêm một đường riêng cho một provider | G7, sau khi có số đo của G6 |
| Ghi hash định nghĩa và bộ tool hiệu lực lúc giao | Chưa có nơi đọc | G7 (`stats`) |

### Bỏ

Dải cảnh báo thu hẹp dần giữa mốc cảnh báo và trần (một cảnh báo ở 80% là đủ để chủ kịp can thiệp, thêm nữa là thêm tin tốn lượt của chủ); agent sống lâu thay cho workflow và bộ nhớ xuyên nhiệm vụ (ngược D12, D14); quyền tự thăng bậc, tự cải tiến harness, chữ ký HMAC cùng máy (nguồn chưa chứng minh).
