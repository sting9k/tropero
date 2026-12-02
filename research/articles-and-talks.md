# Bài viết, kho mã và bài nói: điều học được cho tropero

Ngày ghi: 2026-12-03. File này ghi kết quả đọc bốn nhóm nguồn ngoài: bài về mô hình SLP và bài "10 anti-pattern" trên vhlam.com, kho mã 100x-engineer-skill của DeadInternetStudios, và 30 bài nói ở AI Engineer Code Summit 2026. Mỗi nguồn có một bảng ý. Mục cuối nêu những anti-pattern mà thiết kế hiện tại hoặc [ROADMAP.md](../ROADMAP.md) của tropero đang hoặc sắp mắc.

Đối chiếu với ROADMAP: tôi bắt đầu đọc khi G6 còn bản cũ. Lúc viết xong, ROADMAP.md đã được sửa (có D22–D29, bản có dấu thời gian 02:22 ngày 2026-12-03; phần G6 đã đọc lại ở bản này, các phần khác đọc ở bản 02:10) và có thêm [synthesis.md](synthesis.md). File này đã so lại với bản sửa. Chỗ nguồn nói điều ROADMAP đã chốt thì ghi "đã có: D…" và chỉ giữ phần thêm; xem 1.5. Các số dòng của ROADMAP đổi theo từng lần sửa nên tôi dẫn theo tên mục hoặc câu, không dẫn theo số dòng.

Những ý đã nằm trong [orchestration-lessons.md](orchestration-lessons.md) (outbox, fencing id, MCP so với CLI, tool kết thúc tường minh, thang leo câu hỏi, chia làn và hợp đồng trước, người làm và người kiểm, best of N, hội đồng model, nhóm duyệt, cổng tất định, bí mật ngoài agent, hàng đợi merge, bảng tool × vai, soak test, không nhắn worker-worker, không container) không được ghi lại như phát hiện mới. Chỗ nào nguồn củng cố hoặc mâu thuẫn với chúng thì ghi "đã có" kèm phần thêm.

Cách đọc các bảng:

- **Bằng chứng trong nguồn** ghi loại bằng chứng: *số đo* (nguồn đưa con số hoặc kết quả chạy), *ca cụ thể* (một sự cố hay ví dụ có thật nhưng không có tần suất), *lời kể* (người nói bảo đã làm, không kèm số), *ý kiến*. Mọi con số là của tác giả hoặc diễn giả, tropero chưa kiểm.
- **Lấy** = làm đúng như nguồn. **Sửa** = làm nhưng đổi; đổi gì nằm ở cột "Vì sao". **Bỏ** = không làm, kèm lý do.
- "Suy ra từ ROADMAP" nghĩa là nguồn không nói điều đó; ý này do nối từ nguồn sang tropero.

## 1. Nguồn đã đọc, chưa đọc

### 1.1 Đã đọc

| Nguồn | Đã đọc thế nào | Giới hạn |
| --- | --- | --- |
| Bài SLP (vhlam.com, 27/09/2026, tác giả ký Blazy) | Đọc hết phần bài, không tính bình luận | Bài trích Andrew Ng và một preprint arXiv; không mở các liên kết đó |
| Bài "10 Anti Pattern kinh điển khi làm việc với Coding Agent" (vhlam.com, 30/09/2026) | Đọc hết phần có trong trang: mở đầu và 3 mục đầu | 7 mục còn lại nằm sau một khóa học trả phí, bài nói rõ như vậy; không đọc được |
| Kho 100x-engineer-skill (DeadInternetStudios) | Tải 95 file văn bản trong cây repo (README, 13 skill, `references/`, `docs/`, `lib/*.mjs`, `verify/lifecycle.mjs`, `evals/PROTOCOL.md`, SECURITY, NOTICE, UPSTREAM). Tự đọc README, `skills/100x/SKILL.md`, `docs/design.md`, `references/core.md`, `principles.md`, `rules.md`. Phần còn lại do năm người đọc được giao việc đọc từng nhóm file rồi tóm tắt | Không đọc lại từng file do người đọc tóm tắt. Mã CLI không đầy đủ: thiếu `lib/clock.mjs`, `write-json.mjs`, `status.mjs`, `project.mjs` và các lệnh `helper run`, `review-run`, `night`. Vì vậy câu "tool ép X" chỉ là lời mô tả trong prompt, trừ chỗ ghi rõ đã đọc mã |
| 30 bài nói ở AI Engineer Code Summit 2026 | Trang danh sách ai.engineer/talks?zoom=116 hiện 36 bài trên tổng 1.530; nút "Show 36 more" không tải được, và `zoom=116` là tham số giao diện chứ không phải bộ lọc. Coi 36 bài hiện ra là phạm vi. Mỗi bài đọc bằng bản bài viết kèm bản ghi lời nói (transcript) trên trang của bài; năm người đọc được giao, mỗi người sáu bài | Slide chỉ lướt; ảnh và chú thích ảnh không dùng làm bằng chứng độc lập. Các số ghi "chỉ có ở slide" chưa đối chiếu được với bản ghi |

Chọn 30 trong 36 bài theo tiêu chí: nói về điều phối nhiều agent, coding agent ở quy mô lớn, context, kiểm chứng và đánh giá agent, agent chạy lâu, hoặc người can thiệp vào vòng làm việc. Chọn theo phần mở đầu và ý chính của từng bài, rồi đọc hết bài đã chọn.

### 1.2 Chưa xem hoặc không đọc kỹ

- **Bài nói đã chọn mà không lấy được nội dung:** không có. Cả 30 bài đều có bản bài viết và bản ghi.
- **6 bài có nội dung nhưng không chọn**, vì phần mở đầu và ý chính cho thấy ngoài phạm vi. Chỉ đọc phần đó, không đọc cả bài (trừ đoạn Cloudflare ghi dưới đây):

| Bài | Phần mở đầu và ý chính nói về |
| --- | --- |
| What Runs Where? Local AI in Production, Ahmad Osman, Osmantic | Đo tốc độ suy luận trên máy cục bộ, chọn harness, học từ chỉnh sửa của chủ máy |
| Stop Paying LLM Prices for Yes-or-No Answers, Chinmay Goyal, Glean | Chuyển các quyết định có tập đáp án cố định sang một mô hình phân loại chuyên dụng |
| Execution Is Free. How Ambitious Are You?, Jason Liu, OpenAI | Việc làm đồ vật cá nhân với AI và cách mô tả điều mình muốn |
| Stop Shipping LLM Settings That Only Win on Paper, Rohan Pandey và Balaji Varadarajan, DigitalOcean | Tinh chỉnh cấu hình vLLM và đo thông lượng trong ngưỡng độ trễ |
| Why Cloudflare Became a Neolab, Michelle Chen, Cloudflare | Hạ tầng suy luận. Có một đoạn đọc kỹ (CI triage, xem dưới) |
| The Sweet Side of the Bitter Lesson, Thariq Shihipar | Chọn định dạng đầu ra để sửa tiếp được, làm game cá nhân |

Đoạn CI triage của Cloudflare: một agent có 40 tool, đường "toàn LLM" gửi lại cả danh sách tool ở mỗi lượt, đường "lai" để một mô hình nhanh thu hẹp danh sách xuống khoảng 10 rồi mã ứng dụng tự gọi API. Theo diễn giả, trên một lần chạy trực tiếp đường lai dùng 1 lần gọi LLM thay vì 6 và khoảng 1.800 token thay vì 40.000; một lần chạy khác nhanh hơn (9,2 giây so với 17,2 giây). Đây là số của chính diễn giả trên một tác vụ, và ý "lược đồ tool gửi lại mỗi lượt" đã có ở orchestration-lessons.md (mục MCP so với CLI). Không thêm hàng nào.

- **Phần còn lại của danh mục:** 1.494 bài ngoài 36 bài hiện ra không được liệt kê nên không có tiêu đề để ghi.
- **Bài "10 anti-pattern":** 7 mục sau khóa trả phí không đọc.

### 1.3 Độ tin của bằng chứng

- Phần lớn là lời kể. Chỗ có số đo hoặc kết quả chạy: Khan (một lần chạy, 69/89 lên 79/89 tác vụ), Johnson (tỷ lệ báo cáo bịa trên một eval nội bộ), Almeida (chia chi phí token), Ronacher (P90 thời gian một tác vụ), Agrawal (lint hỏng ở 13,6% PR), Petrov (70% so với 22%), và các lần đo của chính 100x (95 lỗi gieo). Tất cả do chính tác giả báo; không số nào có đối chứng độc lập trong nguồn.
- Không nguồn nào so sánh có đối chứng giữa "có cơ chế X" và "không có X" cho một hệ điều phối nhiều tầng. Kho 100x thử làm đúng việc đó cho chế độ `mockup`, rồi tự rút kết luận từ "ahead" xuống "not shown": sau khi gạt các cặp có nhãn "unreviewed/mockup", kết quả còn 7-2 trên 9 cặp, p=0,18, và tác giả gọi lần chạy là thăm dò.
- Các tuyên bố quảng bá không có phương pháp trong nguồn nên không dùng làm bằng chứng: README 100x (136 tỉ token trong 30 ngày, hơn 1.000 PR mỗi tháng, rollback dưới 2%, huy hiệu xếp hạng), doanh thu và "hiệu quả gấp 40–50 lần" trong bài của Amp, "hơn 10 lần mỗi kỹ sư" của Cognition.
- Bài SLP và bài anti-pattern là kinh nghiệm cá nhân của một người trên các dự án riêng (netcode, tổng đài, CRM); bài tự nói không phải north star cho mọi nhóm.

### 1.4 Phần nhận xét về mã tropero

Các nhận xét về mã của tropero dưới đây là đọc, chưa chạy. Những điểm đã đối chiếu lại bằng cách đọc mã:

- `report_result.status` chỉ nhận `completed` hoặc `failed` (`packages/orchestrator/src/tools.ts`, định nghĩa tool). Đó là mã hiện tại (G0–G5); D23 trong ROADMAP bản sửa sẽ đổi thành `completed`, `partial`, `not_done` kèm `criteria` và `gaps`, còn `failed` chỉ do hệ thống ghi.
- Daemon chạy với `onUnsupported: "drop"` trừ khi có cờ `--strict` (`packages/cli/src/main.ts`, `orchestrator.delegate` truyền xuống `planLaunch`). Bảng nợ của ROADMAP đã ghi điều này ("Pi không giới hạn được tool gốc", hẹn G7), nhưng mục G2 vẫn viết "mặc định là từ chối".
- Trần số agent được giữ chỗ trước lần `await` đầu tiên: `launch()` ghi vào `this.starting` rồi mới gọi host, và `requireCapacity` cộng cả phần đang khởi động. Một người đọc báo ngược lại (hai lời gọi `delegate_agent` sát nhau có thể cùng qua trần 5); đã kiểm và điều đó **sai**. Hiện tượng "kiểm trước, ghi sau" chỉ còn là nguy cơ cho các giữ chỗ mới của G6 (làn, ngân sách).
- `ProjectAssignment` trong ROADMAP G9 gồm repo, branch gốc, phiên Lead, checkout; không có chỗ riêng cho lời gốc của người hay danh sách yêu cầu đánh số. D22 và D24 (ROADMAP bản sửa) đã đưa hai thứ đó vào lời giao ở G6, nên chỗ còn lại ở G9 là nối chúng khi gốc cây là Manager hay Chief. `gates` được khai ở `ProjectAssignment` nên lệnh kiểm không nằm trong file của repo.
- `delegate_agent` nhận `{agent, title, task, files}`; `task` là văn bản tự do. D22 sẽ thêm `acceptance` (bắt buộc), `constraints` và `writes`.
- `LEAD_PROMPT` (`packages/orchestrator/src/messages.ts`) có dòng "decide the interface first and put the same contract in both tasks" và "A result is a report, not proof". Tìm bằng grep không thấy test nào nhắc `LEAD_PROMPT` theo tên (chưa kiểm test gián tiếp).

### 1.5 Đối chiếu với ROADMAP bản sửa và synthesis.md

Nguồn nào củng cố điều đã chốt thì ghi ở cột giữa, phần nguồn thêm vào (chưa có trong ROADMAP hay synthesis.md) ở cột phải. Chi tiết từng ý nằm trong các bảng ở mục 3 đến 6.

| Đã chốt trong ROADMAP hoặc synthesis.md | Nguồn củng cố | Phần nguồn thêm vào |
| --- | --- | --- |
| D22 `acceptance` đánh số, `constraints`, `writes` | 100x (yêu cầu đánh số, "Done when"), Willison (mục tiêu xác định), SLP và bài anti-pattern (outcome trước giải pháp) | Tách "ràng buộc đã kiểm, ai đặt" khỏi "giải pháp đang thử, được phép nghi ngờ" (mục 3, 4) |
| D23 báo cáo theo tiêu chí, `partial`, `not_done`, `gaps` | Konda, Johnson, Buykin, 100x `finish` | Nhãn bằng chứng do daemon đo hay do agent khai; một giá trị cho "tiền đề sai, kèm bằng chứng" (mục 3) |
| D24 lời người nguyên văn mang xuống cả cây | 100x (`prompt.md`, `adhd`), SLP | Nối cùng cơ chế khi gốc cây là Manager hay Chief; hỏi "mỗi yêu cầu có tiêu chí nào" ở bước xác nhận của G7 |
| D26 cha chờ con và không báo cáo khi con còn làm | Buykin (tính từng mục), 100x `finish` | Kế hoạch chia làn do chính Lead lập không nằm trong `acceptance` của người giao, nên làn chưa từng giao vẫn tàng hình |
| D27 làn ghi kiểm lúc giao | Debois (`reads`), Kotyal (khoảng trống) | `reads` cạnh `writes`; mỗi hạng mục hợp đồng ánh xạ vào một làn |
| D28 ngân sách và sức khỏe | Almeida, Khan, Ronacher, 100x (`spend`, `watchdog`) | Dải thu hẹp giữa cảnh báo và trần; nhãn `unmetered`; điều kiện "dò lặp" cần thêm "kết quả trả về không đổi"; ghi riêng cache đọc; giữ chỗ ngân sách cùng giao dịch |
| D29 gửi lại lời giao sau khi context bị nén; phiên kế nhiệm ở G7 | Martin, Weitekamp, Khan, 100x (`plans`) | Tin gửi lại chỉ mang phần dựng từ sổ cái (lời giao, tiêu chí, danh sách con, `result:` ref), mục "đã thử / chưa thử", không mang tóm tắt của agent |
| synthesis.md mục 6 (G9): nhánh sửa file test hoặc file cổng bị gắn cờ; lệnh cổng lấy từ nhánh đích | Johnson, Sumner, Agrawal, Hallie, 100x (`verification`, `contributing`) | Chưa thấy ở ROADMAP G9. Bốn nguồn độc lập cùng mô tả một lỗ; thêm gate "từng thấy đỏ", ngưỡng số, ba giá trị qua, trượt, không chạy được |
| synthesis.md mục 4 (G7): hội đồng model và best of N mặc định tắt, chỉ bật khi bản độc lập và bộ chọn tất định | Tan, Konda, 100x (`bakeoff`) | Bí danh hóa tên agent và đường dẫn, đổi chỗ A/B, model thực chạy lấy từ host |

## 2. Đọc nhanh: việc đáng làm theo giai đoạn

Mỗi dòng là một việc rút ra từ nhiều nguồn; tên nguồn ghi trong ngoặc, chi tiết ở các mục sau.

**G6, lồng nhau và sức khỏe** (ROADMAP bản sửa đã có D22–D29; dưới đây chỉ ghi phần thêm hoặc nguồn củng cố)

- Củng cố D22 đến D24 và D26: nhiều nguồn độc lập cùng chọn tiêu chí đánh số, báo cáo theo tiêu chí có phần chưa làm, lời của người nguyên văn, cha không báo cáo khi con còn làm (100x, Konda, Buykin, Johnson, SLP). Không đổi quyết định.
- Khoảng còn lại của cổng hoàn tất: kế hoạch chia làn do chính Lead lập không nằm trong `acceptance` của người giao, nên làn chưa từng giao vẫn tàng hình. Cho Lead khai danh sách làn dự định và buộc `report_result` của cha trả lời từng làn kèm `result:` hoặc lý do bỏ (Buykin, 100x `finish`).
- Giữ chỗ làn (D27) và ngân sách (D28) theo đúng khuôn `starting` đã có cho trần agent: giữ chỗ trong bộ nhớ trước lần `await` đầu, ghi sổ cái trong cùng giao dịch (Konda, đã đọc mã).
- Dò đứng lâu và dò lặp (D28): thêm tín hiệu "đầu ra của tool đổi" vào điều kiện lặp, để một Lead thăm dò `list_agents` lúc con còn tiến triển không bị bắn nhầm; ghi `cause` vào `lost` và `failed` (Khan, Konda, Ronacher).
- Ngân sách: đếm token vào cộng ra, không tính cache đọc, là chủ ý của D28, nhưng cache đọc là phần lớn chi phí thật (Almeida) nên ghi riêng để người thấy; dải thu hẹp giữa cảnh báo và trần cứng do code ép; host không báo usage thì nhãn `unmetered`, không cộng 0; trần chạm thì `failed` mất khả năng tiếp tục theo D21, cần chốt "bị trần dừng" có tính là "chủ dừng" không (Konda, Khan, 100x).
- Tin gửi lại sau nén (D29) mang thứ dựng từ sổ cái: danh sách con và `result:` ref, mục "đã thử / chưa thử" nếu có, không mang bản tóm tắt của agent (Weitekamp, Martin, Khan, 100x `plans`).
- Câu nhắc ở thang leo cố định trong code, tự nói "tin hệ thống, không có thẩm quyền mới" (100x `tickPrompt`). Thang D19 tính theo đồng hồ; với lượt dài hàng giờ, thêm tín hiệu tiến triển của chủ trước khi leo (Ronacher, Willison; suy ra, chưa kiểm mã).
- Lỗi của tool là hướng dẫn: nêu lý do, con nào chưa xong, việc tiếp theo; có test câu chữ (Tan, 100x `finishRun`). D26 đã làm cho báo cáo của cha; mở rộng cho mọi từ chối.
- Làn khai thêm `reads` cạnh `writes` để bắt xung đột về ý nghĩa (Debois).
- Bằng chứng trong `criteria` gắn nhãn "daemon đo" hay "agent khai" (100x, Johnson).

**G7, chế độ Lead, inbox, playbook**

- Điều kiện dừng và việc xử lý finding của playbook nằm trong code, finding có cấu trúc, thiếu verdict thì coi là chưa xong (100x `grindVerdict`, `checkTriage`).
- Người kiểm nhận nguồn (diff, commit, log gate) và hợp đồng, không nhận lập luận của worker; kiểm hai chiều: câu thiếu bằng chứng và bằng chứng bị bỏ sót (Chin, Buykin, 100x solo).
- Chọn giữa các ứng viên mà không lệch: đổi chỗ A/B, bí danh hóa tên agent và đường dẫn, quét rò tên, lấy model thực chạy từ host (100x bake-off).
- Bộ kiểm hành vi cho Lead prompt và playbook; tách dòng "kiến thức" (đo được bằng hỏi đáp) khỏi dòng "quy trình" (Petrov, Buykin, Schroeder).
- Một mục `tropero inbox` gồm câu hỏi, đề xuất mặc định, 2–3 phương án kèm hệ quả, tham chiếu bằng chứng và phiên, lệnh kế tiếp; có vùng "đã xử lý không cần người" (Kotyal, Horthy, Debois, 100x `voice`, Bruggeman, Meta).
- Trường an toàn trong `capabilities` mặc định từ chối; ghi bộ tool hiệu lực và hash định nghĩa vào sổ cái lúc giao (Schroeder, Lloyd).
- Thử sandbox gốc với hai đường ghi (tool `edit` và shell) rồi báo đường nào lọt (Hallie).
- Một hook chặn kết thúc phiên cho room Claude, bổ sung cho nhắc D18; có trần số lần chặn (Hallie).
- Trần WIP cho phần việc chờ người xem (Ronacher, Yegge).
- Sau mỗi lần nâng model, thử bỏ phần scaffolding điều hướng hành vi; không đụng bất biến giao thức (McCarthy, Yegge, Hallie).
- Mức duyệt trước khi giao theo "expected pain" (Horthy).

**G8, registry, giám sát, peer**

- Giám sát phải đọc được transcript, không chỉ trạng thái ledger (Yegge, Meta).
- Ghi chú theo vai nếu chỉ thêm vào mà không ai dọn sẽ thành luật chồng luật; cần chủ sở hữu và quy tắc "ruling mới thay ruling cũ" (Yegge).
- Câu hỏi mở về kênh ghi chú một chiều: các nguồn nói về nhắn tin giữa agent (Martin, Hedin, Kundel, SLP) đều không có dữ liệu để đảo mặc định; nếu mở thì một chiều, gắn làn hoặc ticket, owner đọc được hết, chỉ-thêm.

**G9, Manager**

- Gate: ba giá trị (qua, trượt, không chạy được), bản ghi có commit, lệnh, mã thoát, giờ bắt đầu và kết thúc, thứ tự; từng thấy đỏ một lần; chạy lại trên gốc trước khi trả `needs_update`; nhãn bắt buộc hay tham khảo (Chin, Konda, Yan, 100x verification và contributing).
- Chống làm xanh gian: đường dẫn được bảo vệ (test, cấu hình gate, CI) lấy từ nhánh gốc; diff chạm vào thì gate không được tính và việc vào inbox (Johnson, Agrawal, Sumner, 100x must-not-break). Ý tương tự đã có ở synthesis.md mục 6; chưa thấy ở ROADMAP G9.
- `humanGatedPaths` (migration, lược đồ, API công khai) quyết định mục nào vào inbox (Thomas, Hallie).
- `ProjectAssignment`: lời gốc và yêu cầu đánh số đã có ở G6 (D22, D24); G9 nối cùng cơ chế khi gốc cây là Manager, và thêm tùy chọn mục tiêu kèm chỉ số (100x, Yan).
- Độ tươi của bằng chứng gắn với commit hoặc hash cây của làn (Konda, 100x verification).
- Thời gian chạy từng gate vào sổ cái, trần số gate chạy đồng thời, chạy gate rẻ trước (Thomas, Debois, Slack).
- Gỡ gate hoặc vượt cổng chỉ qua người, có bản ghi (100x).
- Commit tích hợp mang `result:<agent>#<n>` trong trailer (Horthy).
- Best of N: mỗi ứng viên một hướng khác nhau, bí danh hóa, và chưa nhân vòng trước khi biết tỷ lệ qua gate của một vòng đơn (100x variants, Tan).

**G10, Chief**

- Mỗi gate và mỗi ngưỡng cảnh báo mới kèm một ca cố ý phá để chứng minh nó bắt được (Buykin). Ma trận tool × vai đã làm đúng kiểu này.
- Ghi sổ kết quả chấp nhận hay từ chối theo loại hành động, chỉ để có dữ liệu, chưa làm cơ chế tự thăng bậc (Meta).

**G11, liên máy và trigger ngoài**

- Bước phân loại rẻ trước khi mở Manager chỉ được trả nhãn, không có tool (Ronacher).
- Văn bản ngoài bọc trong khối có token băm từ nội dung, và mệnh lệnh nằm trong dữ liệu sinh ra một loại cảnh báo trong thang leo, không phải "tin cuối" (100x `trust`).
- Điều kiện "nguồn duyệt trước cho repo" đòi repo đã cấu hình `gates` (McCarthy); nguồn có `expiresAt` do người đặt (100x watchdog); mục vào hàng người kèm nhánh đề xuất sửa và kết quả gate (Horthy).

**G12, plugin mỏng và 1.0**

- Kho phát lại: giữ vài sổ cái từ lần chạy Paseo thật làm kho cho máy trạng thái; báo "chuyển trạng thái chưa từng đi qua" (Buykin, Lloyd, Khan).
- Khám phá mọi chuỗi sự kiện đến độ sâu N bằng hàm thật với bất biến "mỗi kết quả giao đúng một lần, ticket cũ bị từ chối", và phép thử "vacuous" (100x `lifecycle.mjs`).
- Một kịch bản chạy trên host giả và Paseo thật, chỉ so bất biến (Sumner).
- Quy tắc quyết định viết trước khi chạy soak hoặc so playbook với agent đơn (100x `evals/PROTOCOL.md`).
- Khẳng định trong tài liệu 1.0 được ghim bằng test (100x SECURITY).
- Trang duyệt kèm bằng chứng, không phải yêu cầu trần (Bruggeman, Horthy).

## 3. Bài SLP: "Bàn về multi-agent orchestration và mô hình SLP" (Blazy, vhlam.com, 27/09/2026)

<https://vhlam.com/article/agent-orchestration-multi-agent-slp>

**Tóm tắt:** Tác giả làm các dự án có phụ thuộc dọc, nơi slice sau phụ thuộc cả code lẫn thiết kế mà slice trước vừa tạo ra (framework netcode cho MMORPG, runtime netcode, CRM cho phòng khám và bệnh viện). Theo trải nghiệm của ông với multi-agent v1 của Codex, agent chính thường "giải hộ" bài toán: nó đã chọn giả thuyết, tiêu chí và cả định dạng câu trả lời trước khi agent con bắt đầu, nên agent con chỉ còn xác nhận hoặc bác bỏ. Ông gọi đó là *pre-solve* và minh họa bằng chuyện chiếc xe đạp gắn dù: lựa chọn của agent đầu tiên âm thầm thành ràng buộc cho các agent sau, và mục tiêu của người ("xe nhẹ hơn, dừng tốt hơn") bị thu hẹp thành "tối ưu cái dù". SLP (Supervisor, Lead, Peer) là cách ông tổ chức việc trên Paseo (phần giữ room, session và truyền message; ông không dùng các skill điều phối của Paseo). Bằng chứng là ca từ dự án của chính ông, không có số đo. Một câu đáng giữ: "thứ tôi cần từ đầu vẫn chỉ là một cái phanh".

**Khác biệt lớn nhất với tropero.** Peer của SLP là agent sống lâu trong room, nhắn hai chiều với Lead. Worker của tropero sống một task (D12), không có tool peer, và chỉ có `await_owner` cùng `report_result` để nói với chủ. Câu hỏi của bài áp vào tropero là: đường quay ngược để chất vấn tiền đề nằm ở đâu khi worker chỉ nói được hai kiểu câu đó.

**Cách làm được khuyến nghị:**

- Vai trò là trách nhiệm vận hành và quyền hạn, không phải tính cách. Phép thử của tác giả: đổi tên ba vai thành DCM, nếu phạm vi trách nhiệm, luồng thông tin, quyền và đường leo thang giữ nguyên thì hệ vẫn chạy.
- Brief tách ba thứ: mục tiêu, ràng buộc thực sự bắt buộc, và lựa chọn thiết kế đang dùng (Peer sau phải biết nó được phép đặt câu hỏi về lựa chọn đó).
- Một phạm vi đang đổi có một owner cho tới khi bàn giao rõ; reviewer biết mình duyệt phiên bản nào; mọi can thiệp làm đổi hướng phải quay về trạng thái chung do Lead giữ.
- Một vòng phối hợp có giá trị đi đủ từ phát hiện (test tái hiện, bằng chứng) qua quyết định của Lead tới bằng chứng mới, trên đúng trạng thái code sẽ được chấp nhận.
- Quyền phản biện không phải nghĩa vụ phản biện: nếu prompt liên tục bảo "tìm lỗ hổng" thì agent học cách tìm thứ để phản đối.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Pre-solve: khi Lead chọn sẵn giả thuyết, tiêu chí và "không bàn lại Y", worker thành hàm xác nhận hoặc bác bỏ. Brief hẹp chỉ hợp để kiểm một invariant hoặc làm theo hợp đồng đã chốt | Ca cụ thể (các brief PASS/FAIL của Codex v1; bài toán handoff giữa các cell; hai lỗi replication) cộng lời kể; không số đo | G7 (prompt Lead, playbook), G9 (`delegate_work`) | Sửa | D22 đã tách `acceptance` (đích) và `constraints` (điều không được làm) khỏi `task`, nên phần "mục tiêu" và "ràng buộc" đã có chỗ. Phần thêm: `constraints` ghi ai đặt và đã kiểm chưa; và một chỗ thứ ba cho "giải pháp đang thử, được phép nghi ngờ", để worker không coi lời Lead chọn là ràng buộc. Brief hẹp chỉ cho kiểm invariant và làm theo hợp đồng đã chốt. Chi phí là chữ trong prompt và một nhãn trong `task` |
| Quyền sửa khác quyền chất vấn: worker sở hữu `writes` của làn nhưng phải đọc được thiết kế quanh nó và phản bác bằng bằng chứng; đường quay ngược đi tới Lead rồi người | Ca cụ thể: 47 test Rust ban đầu đều qua nhưng bốn test hồi quy bổ sung đều trượt trên mã cũ; "tăng history từ 128" chỉ là làm cái dù to hơn (số của tác giả); ý kiến | G6, G7 | Sửa | D12 và việc không có tool peer nghĩa là đường chất vấn chỉ có `await_owner` và `report_result`. Mã hiện tại chỉ có `status` `completed` hoặc `failed` (`tools.ts`), nhưng D23 sẽ thêm `not_done` và `gaps` bắt buộc (phần làm khác lời giao), nên đã có chỗ để nói "không làm được". Còn hở: `gaps` là văn bản tự do, không phân biệt "làm không nổi" với "tiền đề của brief sai, kèm bằng chứng"; và B2 cho agent làm tiếp sau `await_owner`. Thêm một mã lý do cho trường hợp đó để Lead và người thấy nó trong `tropero inbox`, thay vì lẫn trong `not_done` |
| Người phải biết agent làm theo brief nào, ràng buộc nào do người đặt, quyết định nào do Lead chọn, bất đồng nào chưa giải quyết; sửa hướng của người phải tới người đang làm và vào kế hoạch chung | Ý kiến, kèm ví dụ giả định (báo "giảm được bao nhiêu gram" trong khi câu hỏi về cái phanh bị bỏ khi tổng hợp) | G7 (`tropero inbox`), G9 (`ProjectAssignment`) | Sửa | D24 đã mang lời của người nguyên văn xuống mọi agent trong cây, nên nửa "lời gốc" đã có; `ProjectAssignment` (G9) chỉ cần nối cùng cơ chế khi gốc cây là Manager hay Chief. Phần còn thiếu là chiều đi lên: báo cáo lên cấp trên có thể tóm lại và làm mất bất đồng, nên giữ danh sách "điểm chưa giải quyết" ở mọi tầng như một trường của báo cáo (`gaps` của D23 gần nhất). Cần kiểm xem `tropero answer` hoặc steer trực tiếp của người đã được báo cho owner của agent đó chưa (suy ra từ ROADMAP, chưa kiểm). Cùng hướng với 100x (mục 5.2 và 5.8) |
| Một phạm vi đang đổi có một owner; reviewer biết mình duyệt phiên bản nào | Ý kiến | G6, G9 | Lấy | Phần lớn đã có (`writes` không chồng, kết quả có tham chiếu). Phần thiếu: kết quả và checker ghi commit đang xem (xem Konda, mục 6.1) |
| Vai là trách nhiệm và quyền, không phải personality prompt | Ý kiến; tác giả không đưa system prompt ("tôi lười") | G2, G8 (hộp thư theo vai) | Lấy | Khớp cách tropero định nghĩa agent bằng room, allowlist và tool, không bằng giọng. Dùng làm tiêu chí viết prompt Lead, Manager, Chief: mỗi prompt phải trả lời giữ trạng thái gì, được quyết gì, khi nào leo thang |
| Đừng biến quyền phản biện thành nghĩa vụ phản biện; mô hình lập luận mạnh bẻ được hầu như mọi luận điểm nếu trả đủ token | Lời kể, không số đo | G7 (reviewer, nhóm duyệt) | Sửa | Prompt reviewer nói "không có finding" là kết quả hợp lệ, finding phải kèm tái hiện hoặc bằng chứng, và ghi rõ finding nào đổi được quyết định. Sổ cái đo reviewer nào hiếm khi đổi kết quả mà tốn nhiều token thì bỏ (xem hàng kế) |
| Better-SLP: đánh giá bằng chuỗi thay đổi (Lead biết gì lúc giao, can thiệp có đúng lúc không, bằng chứng có đủ không, quyết định tới những owner nào, kết quả cuối ra sao), không đếm số phản biện; nhiều cải tiến tốt là bỏ bớt cơ chế | Ý kiến; Better-SLP chưa công bố, bài không có số | G12 (`tropero stats`, soak) | Sửa | Chỉ đếm cái sổ cái đã có: số lần người can thiệp mỗi cây, số câu hỏi leo tới hàng người, nudge B14, `needs_update`, finding được chấp nhận. Dùng để bỏ bớt trước khi thêm. Không dựng agent tự cải tiến |
| Phép đo phải so sánh được: hai agent cùng chiếm CPU hoặc workload bị sửa giữa hai lần đo thì con số vẫn "thật" nhưng kết luận mất giá trị; tin "tôi nhường CPU" chưa phải bằng chứng CPU đã rảnh | Ca cụ thể (benchmark của runtime netcode với hai engine khác); không số | G9 (gates, best of N) | Sửa | Gate đo hiệu năng trong best of N chạy chung máy sẽ nhiễu nhau. Cho gate đo thời gian chạy nối đuôi; ghi thời gian chờ và giờ chạy; "đã nhường" phải kiểm bằng trạng thái thật |
| Chọn mức điều phối theo việc: thay đổi nhỏ để một agent làm từ đầu tới cuối; việc cần phản hồi người liên tục (cảm giác game, UI/UX) không dùng SLP; dịch vụ CRUD chia ngang được thì "chính chia, con làm, gom lại" là đủ | Lời kể | G7 (`flexible`) | Lấy | Ủng hộ `flexible` là mặc định, `orchestrate` là lựa chọn; `LEAD_PROMPT` dặn việc nhỏ thì tự làm |

**Anti-pattern tropero đang hoặc sắp mắc:** đường chất vấn tiền đề còn hở một nửa: D23 mở `not_done` và `gaps` nhưng chưa tách "tiền đề sai" khỏi "làm không nổi" (xem mục 7, hàng 4).

**Không đọc được / thiếu:** các liên kết tới bài của Andrew Ng, preprint arXiv 2608.21156 và tài liệu agent teams của Claude Code không được mở; chi tiết Better-SLP không có trong bài.

## 4. Bài "10 Anti Pattern kinh điển khi làm việc với Coding Agent" (Blazy, vhlam.com, 30/09/2026)

<https://vhlam.com/article/coding-agent-anti-pattern>

**Tóm tắt:** Bài nói những lần "đâm vào tường" với coding agent thường không đến từ chuyện agent không biết code mà từ cách giao việc, chia việc, khóa quyết định và diễn giải trạng thái codebase. Trong 10 mục, 3 mục đầu đọc được: (1) chốt giải pháp trước khi hiểu outcome, (2) đổi từ dù sang phanh bằng một plan có quá nhiều phase trung gian, (3) plan chi tiết tới mức thành "implement bằng markdown". Bằng chứng là kinh nghiệm cá nhân và ví dụ dựng (OldStore thay bằng NewStore; WebSocket so với SSE), không số đo. Một câu đáng giữ: "Thứ tôi muốn khóa là ý nghĩa chung của hệ thống".

**Cách làm được khuyến nghị:**

- Khi chưa hiểu domain, hỏi để lấy từ vựng và bản đồ khái niệm, chưa chọn stack. Supervisor giúp người làm rõ outcome, ràng buộc đã biết, giả định chưa kiểm, rồi mới giao cho Lead một ngữ cảnh có cấu trúc: đang xây gì, vì sao, ràng buộc nào đã kiểm chứng, giả định nào còn mở, quyết định nào đã đưa ra, quyết định nào Lead còn được chất vấn.
- Mỗi task phải truy ngược được về outcome của người và phân biệt yêu cầu thật, ràng buộc đã kiểm chứng, giải pháp đang chọn. Cách chia việc cũng được đổi theo bằng chứng.
- Chỉ chia phase khi nó phản ánh phụ thuộc thật (migrate dữ liệu đang chạy production, rollout nhiều service, giữ tương thích client cũ). Mỗi bước hỏi: bỏ bước này, làm thẳng tới trạng thái cuối thì có điều xấu gì không.
- Khóa contract (API hứa gì, input hợp lệ, trạng thái phải giữ, thành công nghĩa là gì, ai sở hữu dữ liệu nào, lỗi biểu diễn ra sao, test nào chứng minh), không khóa tên helper, cách tổ chức vòng lặp. Reviewer hỏi "có giữ contract, invariant và outcome không", không hỏi "có giống plan không".

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Làm rõ outcome trước, rồi giao cho Lead ngữ cảnh có cấu trúc sáu mục (đang xây gì, vì sao, ràng buộc đã kiểm, giả định còn mở, quyết định đã có, quyết định Lead được chất vấn) thay vì một danh sách task | Ca cụ thể (hệ tổng đài Echo), ý kiến; không số | G9 (`delegate_work`, `ProjectAssignment`), G10 (Chief giao Manager), G7 (prompt Lead) | Sửa | D22 (`task`, `acceptance`, `constraints`) và D24 đã dựng phần lớn khuôn này ở G6. Phần thêm: mỗi tầng (Chief, Manager, Lead) giao xuống bằng cùng khuôn, nên `ProjectAssignment` của G9 mang cả tiêu chí và lời người, không chỉ repo, branch gốc, phiên Lead, checkout; và "giả định còn mở" thành một mục riêng trong `gaps` của báo cáo. Cùng hướng với 100x (`prompt.md`) và SLP hàng đầu |
| Phase giả: chia một thay đổi gọn thành nhiều phase tạo ra trạng thái trung gian "nửa cũ nửa mới", và trạng thái đó là code thật phải compile, test, review, đôi khi deploy | Ví dụ dựng (OldStore/NewStore); ý kiến | G7 (prompt Lead), G9 (`integrate_branch`) | Sửa | tropero tích hợp từng nhánh một theo hàng đợi, nên gốc đi qua các trạng thái trung gian thật. Thay đổi gắn chặt thì một làn, một lần tích hợp, gate kiểm trạng thái cuối. Phép thử "bỏ bước này thì mất gì" đưa vào prompt Lead |
| Trạng thái tạm sống lâu hơn dự kiến vì agent sau coi code hiện tại là đặc tả, test xanh thành "bằng chứng giả" rằng adapter quan trọng | Lời kể, ý kiến | G6 (mẫu report), G9 | Sửa | Khi một làn cố ý để lại đồ tạm, report ghi "tạm, xóa ở bước X"; sổ cái liệt kê các đồ tạm còn mở để checker và người nhìn thấy. Chưa có số đo mức độ xảy ra |
| Khóa contract, không khóa implementation: Lead khóa những gì cần để các phần ghép được, worker quyết chi tiết bên trong phạm vi của mình; chỉ leo thang khi đụng hành vi dùng chung, API chung hoặc invariant đã thống nhất | Ý kiến, ví dụ (một dự án 20k dòng code với 3GB tài liệu); không số | G6 (khoảng trống "contract first"), G7 (prompt Lead, checker) | Sửa | D22 cho chỗ đặt `acceptance` và `constraints`, nhưng "freeze the contract" vẫn cần nói rõ gì được tính là contract (danh sách trong bài) và cấm hướng dẫn tới mức file, hàm trừ khi cần. Ngưỡng `await_owner` cho worker: quyết định chỉ ảnh hưởng tổ chức code bên trong thì tự đóng. Checker và reviewer chấm theo contract, invariant, outcome, không theo độ giống plan |
| Một brief quá chi tiết biến quyết định chưa kiểm chứng thành ràng buộc, vì agent rất ngoan với đặc tả chi tiết | Ý kiến | G7 | Lấy | Cùng lý do với hàng trên; không có dữ liệu tropero riêng |
| "Agent nói 6 tháng thì cho 6 tiếng" | Mẹo cá nhân, không kèm bằng chứng | G6 (ngân sách token) | Bỏ làm cơ chế, giữ làm mẹo prompt | Ngân sách và trần của G6 đã là hộp thời gian ngoài lời agent; không có số cho thấy mẹo đúng |

**Anti-pattern tropero đang hoặc sắp mắc:** `LEAD_PROMPT` dặn "freeze the contract" nhưng không định nghĩa contract là gì; D22 thêm `acceptance` và `constraints` nhưng `task` vẫn là văn bản tự do, và chỗ nối giữa các làn ("tệp nối chung") đã hoãn tới G9; phase giả có thể sinh ra từ cách Lead chia làn và từ hàng đợi `integrate_branch` ở G9 (mục 7, hàng 3 và 9).

**Không đọc được / thiếu:** 7 trong 10 mục nằm sau khóa học trả phí; bài ghi rõ.

## 5. Kho mã 100x-engineer-skill (DeadInternetStudios)

<https://github.com/DeadInternetStudios/100x-engineer-skill>

### 5.1 Kho là gì, và nó dạy agent bằng cách nào

**Tóm tắt:** 100x là bộ skill (13 chế độ, mỗi chế độ gọi bằng tên) cộng một CLI Node tên `100x`, chạy trên Claude Code, Cursor, Codex và Pi, cho một người với một agent xây ứng dụng và một model thứ hai làm judge. Agent viết lại brief ngắn thành một "prompt dài", build theo giai đoạn, và lệnh `100x finish` từ chối đóng run nếu bằng chứng thiếu. Đây không phải hệ nhiều tầng: không có daemon, và trong các file đọc được không thấy giết hay khởi động lại agent, không có trần chi tiêu giữa chừng, không có khóa file thật. Phần "cứng" là các cổng từ chối lúc kết thúc và các hàm thuần tính trạng thái từ file. README nêu số liệu quảng bá không kèm phương pháp (xem mục 1.3). Một câu đáng giữ, từ `references/must-not-break.md`: "A check that has never failed proves nothing."

**Cách nó viết prompt cho agent** (đáng học cả khi không dùng nội dung):

- Mỗi giai đoạn là một khối nhỏ: mục tiêu một câu, điều kiện "Done when" kiểm được, điều kiện bỏ qua, rồi một dòng log. Khối dài được tách thành nhiều file `references/` mà agent nạp theo giai đoạn thay vì nhét vào một prompt.
- Chế độ là skill riêng, chọn bằng cách gõ tên; chữ trong tin nhắn không bao giờ chọn chế độ. Cụm số của người ("3 versions", "for 10 hours") được đổi thành cấu hình, và mỗi lần chạy mở đầu bằng việc liệt kê các cụm đã hiểu để người bắt nhầm.
- Số cụ thể thay tính từ: 5 nghi ngờ, 3 vòng không tốt hơn thì dừng, trần 15 vòng, còn 20% thời gian thì thu hẹp, tối đa 2 lần đổi hướng, pre-flight không quá 12 dòng. Mọi con số là lựa chọn của tác giả, không kèm đo.
- Danh sách "không bao giờ" cụ thể và cặp ví dụ yếu/mạnh ("chép hình dạng, không chép chữ").
- Lời sửa lặp lại thì chuyển thành tool từ chối: nguyên tắc 12 trong `references/principles.md` nói đúng như vậy. Hàng loạt chỗ khác theo cùng cách: tool in thông điệp cuối, bảng xếp hạng, dòng verdict, và agent chỉ chuyển tiếp nguyên văn.
- Tự nhận giới hạn ngay trong tài liệu ("không phải sandbox", "Unproven", "chưa chạy end to end", "chưa ai đo token") và gắn nhãn mức chắc chắn cho mỗi quyết định (`measured`, `inferred`, `guess`).
- Xử lý xung đột với luật của chủ (`references/rules.md`): đọc luật toàn cục và cục bộ trước khi viết prompt; khác biệt nhỏ thì theo và ghi; khác biệt lớn thì chủ có mặt được hỏi một câu kèm đoán, vắng thì lấy cách hiểu chặt hơn và ghi dòng `guess`. Không bao giờ sửa file luật của chủ.

**Việc gì do code ép, việc gì chỉ là lời dặn** (theo mô tả trong prompt, và mã khi ghi "đã đọc mã"):

- Code ép: danh sách từ chối của `finishRun`/`validateRun`; trạng thái sổ xác minh theo hash (đã đọc mã `lib/verify.mjs`); khóa cấu hình nguy hiểm chỉ ở cấp global; watchdog cần hạn kết thúc tối đa 7 ngày và chỉ một cái (đã đọc `lib/watchdog.mjs`); `refuseWhenSpent` từ chối khởi động helper khi chạm `budget.tokens`; khóa model và từ chối chế độ MAX (đã đọc `lib/delegate.mjs`); biên nhận ký và quét rò tên trong bake-off; bộ điều khiển vòng review là hàm thuần trên `rounds.json` (đã đọc `lib/review.mjs`, `lib/rounds.mjs`).
- Chỉ là lời dặn: "văn bản dự án là dữ liệu"; xóa tác vụ lịch của watchdog; judge chỉ ghi `findings.md` và không mở subagent; judge không nhìn chỗ khác; bằng chứng có thật hay không (code chỉ kiểm hình dạng); nhiều thao tác nhạy cảm "do chữ trong skill và log giữ, không do code".
- Giới hạn tác giả tự nhận: agent và tool chung một máy nên agent vẫn giả mạo được; token của chính thread không đo; preset lite và bảng gói cước chưa ai đo; chế độ solo yếu hơn model thứ hai; phần SECURITY do một agent AI làm và kiểm trong một session, chưa ai ngoài dự án xem lại.
- Chưa thấy trong file đọc được (không khẳng định là 100x không có): giết helper treo, tự khởi động lại, hạn giờ cứng khi hết giờ (`clock.mjs` không có trong bản tải).

### 5.2 Prompt dài và hợp đồng (`references/prompt.md`, `prompt-example.md`, `open.md`, `docs/examples/*`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Lời gốc của người nguyên văn ở mục Brief, nhưng mọi thứ định hướng build phải nhắc lại trong Rules, Scope, Do not vì bản export và judge không nhận Brief; rule từ brief chỉ được siết, không được nới | Quy tắc trong `prompt.md`; `trust.md` nói `100x brief` ghép sẵn khối này; không số đo | G6, G9 | Sửa | Nửa "lời người nguyên văn, không qua tay Lead" đã có ở D24. Phần chưa có: Lead viết file hợp đồng một lần (đường dẫn nối giữa các làn), `delegate_agent` tự đính nó vào mọi làn và người kiểm, Lead không gõ lại; ROADMAP mới hoãn "tệp nối chung" tới G9. Chưa có dữ liệu nói cách này giảm lệch |
| Yêu cầu của người đánh số; mỗi yêu cầu có thứ chạy được để đóng (lệnh và mã thoát, file và dòng, số lượng) hoặc bị bỏ kèm lý do; yêu cầu "chắc họ muốn" chỉ được là `(stretch)` hoặc giả định | `prompt.md`, `unattended.md`; `profile.default.md` coi "yêu cầu biến mất không một lời" là lỗi chủ hay sửa; ý kiến | G6 (cổng hoàn tất) | Sửa | Đã có phần lớn: D22 đánh số tiêu chí `A1…An`, D23 bắt `met` kèm bằng chứng và `gaps` bắt buộc, D26 chặn cha báo cáo khi con còn làm. Phần thêm: ánh xạ từ câu yêu cầu của người sang tiêu chí do Lead viết chưa được kiểm (Lead có thể bỏ một yêu cầu mà không ai thấy), nên bước xác nhận ý định ở cửa vào của G7 (`tropero run`, synthesis.md mục 4) nên hỏi "mỗi yêu cầu có tiêu chí nào" (xem Buykin) |
| Nguồn chưa mở ghi `(not read)` kèm "cần tìm gì"; mỗi dòng chỉ khẳng định thứ đã mở | `prompt.md` mục 1; văn xuôi | G6 (mẫu report), G7 | Lấy | Chặn worker tóm tắt nguồn chưa mở. Rẻ: hai mục "đã đọc / chưa đọc" trong mẫu report |
| "Proof ask": mỗi điều agent tự khẳng định kèm một yêu cầu người khác kiểm được; ca sạch phải qua, ca cài lỗi phải trượt | `prompt.md` mục 3 | G7 (worker+checker) | Sửa | Đã có người kiểm ở phiên mới. Phần thêm: checker chứng minh kiểm tra của nó trượt được trên mẫu có lỗi trước khi lần "pass" được tính |
| Chỉ hỏi người một câu, và chỉ trước khi viết, khi brief có hai cách hiểu cho ra hai sản phẩm khác nhau; còn lại quyết định và ghi `Assumptions`. Pre-flight: một bản tin cố định (tối đa 3 giả định) rồi làm tiếp, không chờ | `prompt.md`, `open.md` bước 8; ý thiết kế, không số | G6 (D9), G7 | Sửa | Hỏi người rất đắt vì thang leo tốn 5 và 15 phút. `await_owner` chỉ cho ca hai cách hiểu; còn lại worker ghi giả định vào report, Lead gom lên inbox. Pre-flight của tropero là một bản ghi sổ cái giao đúng một lần và hiện trong inbox, không phải tin nhắn thường |
| Hợp đồng là file có mục bắt buộc, mỗi mục hoặc đã viết hoặc "none + lý do", có tool đếm; luật dạng "X, không Y, giới hạn là Z"; Judge focus (câu hỏi cụ thể cho checker) nằm sẵn trong hợp đồng | Hai ví dụ trong `docs/examples` (một cái tác giả ghi là dựng cho app bịa); `prompt check` chỉ đếm, nguồn tự nói không phân biệt được prompt tốt với mỏng | G6, G7 | Sửa | Giữ vài mục (Goal có "counts / does not count", Rules có giới hạn, Asks có bằng chứng, Do not, Assumptions, Judge focus), không giữ 14 mục. `delegate_agent` từ chối khi nhiều làn mà không trỏ tới hợp đồng; checker nhận danh sách câu hỏi từ hợp đồng, không do Lead viết lại |
| Chế độ bật bằng từ trong văn xuôi | `prompt.md` cuối: tool phải cảnh báo vì từ dán sang chat khác có thể bật chế độ | G7 | Bỏ | Chính nguồn phải thêm cảnh báo cho cơ chế dễ kích hoạt nhầm; tropero giữ `flexible` và `orchestrate` tường minh |
| Cụm số của người đổi thành núm cấu hình cố định, lần chạy in ra các cụm đã hiểu | `open.md` bước 6, README | G7 (model override, N, trần chi phí) | Sửa | Ánh xạ xác định tốt hơn để model tự diễn giải; trong tropero là tham số rõ của tool, không phân tích câu chữ |

### 5.3 Kết thúc và bằng chứng (`finish.md`, `decisions.md`, `must-not-break.md`, `kinds.md`, `docs/pipeline.md`, `lib/finish.mjs`, `lib/look-first.mjs`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| `finish` từ chối đóng khi thiếu bằng chứng; thông báo nêu đích danh điều thiếu và liệt kê mọi lỗi cùng lúc kèm lệnh sửa; agent được dặn sửa nguyên nhân, không sửa phép kiểm | `finish.md`; đã đọc mã `finishRun` (ném một lỗi chứa mọi vấn đề); không đo tỷ lệ bắt lỗi | G6 (cổng hoàn tất) | Lấy | D26 đã từ chối `report_result` của cha khi con còn làm, kèm danh sách; giữ đúng ý 100x: nêu mọi lỗi cùng lúc, kèm lời gọi tool để xử lý (từng con, từng `result:` chưa đọc). Cổng của tropero nằm trong code nên agent không sửa được, mạnh hơn bản chỉ-bằng-lời |
| Hai lớp bằng chứng: tool tự đo và ký (ma trận ảnh chụp) với agent tự viết (finding, kết quả must-not-break, yêu cầu đã đóng) thì chỉ kiểm hình dạng: tồn tại, trỏ tới commit, file, lệnh hoặc số, các số cộng khớp | `docs/pipeline.md`; mã `CHECKABLE`; tác giả tự nhận agent muốn gian vẫn gian được vì cùng máy | G6, G9 | Sửa | Kiểm hình dạng đã có ở D23; bỏ chữ ký cùng máy (agent tropero không ghi được vào SQLite). Gán nhãn từng trường kết quả: `observed` (daemon thấy: model, token, mã thoát gate, git diff) hay `claimed` (lời agent) |
| Đối chiếu lời khai với dấu vết: số vòng polish không vượt số thư mục thật, mỗi must-not-break có file output và số, verdict `ship` hạ xuống `fine` khi còn ô vỡ | `finish.md`, `finish.mjs` | G6, G9 | Sửa | Kiểm rẻ chống khai khống cẩu thả; nguồn chỉ kiểm tồn tại và nhất quán, không kiểm số có thật. Với tropero đối chiếu với sổ cái: báo "3 làn xong" mà sổ cái có 2 kết quả thì từ chối |
| Phán quyết dẫn xuất từ bằng chứng: cờ `look` đứng chỗ verdict khi người xây nói "ready to ship" mà có điều chặn; lý do xếp theo độ nặng (check hỏng, judge nói chưa, thiếu judge, thiếu check); mỗi lý do kèm số phận (hoãn, đã sửa chưa kiểm lại, người xây không đồng ý) | `lib/look-first.mjs`, skill `100x-report`; đã đọc mã `decision`, `worstReason` | G7 (inbox), G9 (báo cáo lên Manager) | Lấy | Đúng loại mất mát tropero muốn tránh khi báo cáo đi lên: tầng trên không tự "nâng" thành verdict. Nhãn `unverified` của B14 là một lý do trong danh sách đó |
| Nhật ký quyết định chỉ-thêm; chỉ ghi điểm "người khác có thể chọn khác"; cột bằng chứng bắt đầu bằng `measured.`, `inferred.` hoặc `guess.`; thiếu bằng chứng thì tool lưu `guess, no evidence yet`, không từ chối | `decisions.md`, `lib/decisions.mjs`; không rõ tool có kiểm tiền tố không | G6, G7 (nội dung `report`) | Sửa | Nhãn do agent tự khai nên chỉ là tín hiệu cho người đọc và checker; gate G9 vẫn quyết định. Bác một finding của checker phải để dòng có lý do kiểm chứng được |
| Mỗi dự án nêu một thứ nếu hỏng thì chủ bỏ dùng ("must not break"), viết thành kiểm tra, chạy, rồi chứng minh nó đỏ được bằng lỗi gieo trên bản sao | `must-not-break.md`, `kinds.md` (mỗi loại kiểm nêu lỗi để gieo); giai thoại của tác giả: một run thật thấy vòng prestige chậm xuống 1,2 phút ở lần reset thứ mười | G9 (gates), G7 (checker) | Sửa | Cho "freeze the contract" một nội dung cụ thể: một câu bất biến cộng gate kiểm nó. Áp chứng minh-đỏ cho kiểm tra do worker hoặc checker mới viết, không áp cho bộ test sẵn có của repo vì thêm một lần chạy |
| `skipped` là trạng thái hạng nhất kèm lý do và kiểm tra gần nhất đã chạy; không nới giới hạn, bỏ ca hay mở rộng khoảng để qua | `must-not-break.md`; chỉ là lời dặn, không tool bắt việc nới | G9 | Lấy (ba giá trị) | Gate cần `pass/fail/not-verified`. Việc nới giới hạn: dùng `git diff --name-only` báo Lead khi diff chạm file gate hoặc test (suy ra, không có trong nguồn) |
| Thông điệp cuối do code tính và in, agent chỉ chuyển tiếp; thất bại đứng trước, có trần độ dài, rồi dừng và không hỏi "làm gì tiếp" | `finish.md`, `pipeline.md` | G7 (inbox) | Lấy | Thứ tự ưu tiên cho người đọc trên điện thoại; hợp D9 (agent chạy không người giám sát) |

### 5.4 Sổ xác minh và độ tươi (`properties.md`, `docs/verification.md`, `lib/verify.mjs`, `verify/lifecycle.mjs`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Mỗi dòng sổ có đường dẫn được phủ, hash nội dung của chúng, lệnh, mức (exhaustive, bounded, sampled), commit. Trạng thái holds, stale, broken, unproven, unchecked. Mã đổi thì thành `stale`; chạy xanh không tự dời mốc, chỉ `sync` kèm ghi chú | `verification.md`; đã đọc mã `hashCovers`, `rowState`, `syncRow` | G9 | Sửa | Gate chạy trên đúng commit, nhưng phán quyết của checker (`result:<agent>#<n>`) không có độ tươi. Ghi `basis` (commit hoặc hash cây của đường dẫn làn) vào kết quả; `integrate_branch` thấy cây đổi thì đánh dấu stale; tropero chạy lại gate thay vì đợi agent đọc diff rồi `sync` |
| `unproven`: xanh nhưng chưa từng thấy đỏ khi gieo lỗi | `verification.md`; số của tác giả: 95 lỗi gieo, bản 0.1.4 bắt 77, bản hiện tại 95/95; tác giả tự nói số này chỉ chứng minh các lỗ đã biết; báo cáo bên ngoài (92 lỗi, bắt 85, sót 7) được trích lại, không mở | G9, G12 | Sửa nhẹ | Chỉ lấy khái niệm: cảnh báo khi gate chưa từng thấy đỏ sau N lần. Gieo lỗi đắt (chạy nhiều lần trên bản sao), nên làm offline hoặc trong soak, không mỗi task |
| Kết quả không chỉ pass/fail: BOUNDED không kết luận liveness; mô hình sai hình thì thoát mã 2; exit 0 mà in FAIL thì coi là hỏng | `verification.md`; đã đọc mã `verdictOf` | G9 | Lấy | Gate phải có `not-verified`; gate không chạy được không được hiện như pass |
| Bỏ phủ phải là quyết định có lý do (`waive --why`); `gaps` liệt kê code không có luật lẫn waiver | `verification.md` | G9 | Lấy | Worker không có tool bỏ gate; chỉ nút cha trong chuỗi sở hữu mới bỏ được, kèm lý do trong sổ cái. Đường dẫn không có gate hiện trong báo cáo Manager |
| Sổ cái nằm trong git của repo; `run` và `mutate` chạy lệnh ghi trong sổ, nên tài liệu dặn đọc sổ của dự án người khác trước | `verification.md`; tác giả tự nhận chỉ "cho người đọc, không phải chữ ký" | G9, G11 | Bỏ chỗ lưu, lấy nguyên tắc | Sổ phải nằm ở daemon, ngoài tầm agent có nhóm `shell`; lệnh gate chỉ lấy từ cấu hình daemon, không từ file trong worktree (nhất là repo đến từ webhook G11). ROADMAP G9 khai gates ở `ProjectAssignment`, và synthesis.md mục 6 lấy lệnh cổng từ nhánh đích, gắn cờ nhánh sửa file test hoặc file cổng, nên đã gần đủ; lỗ còn lại là script phụ mà test gọi và dữ liệu test nằm trong worktree (mục 7, hàng 1) |
| Khối nhỏ có hợp đồng, "đường nối" (đảm bảo của A gặp tiền điều kiện của B) và một hàng hệ thống phủ mọi khối, nên đổi một khối thì hàng hệ thống stale | `properties.md` mục "Blocks and the system" | G6 (lanes), G9 | Sửa | Làn là khối, file hợp đồng chung là đường nối, gate tích hợp là hàng hệ thống. Hạn chế: `writes` tự khai nên phạm vi phủ cũng tự khai cho tới khi G9 đo bằng `git diff --name-only` |
| `verify/lifecycle.mjs` duyệt mọi chuỗi bước tới độ sâu N bằng tiến trình thật, mỗi bước kiểm bất biến, báo "vacuous" nếu không trạng thái nào thể hiện được bất biến, ghi nhãn BOUNDED | Đã đọc mã (`explore`, `judge`, 13 thuộc tính) | G12 (soak), G6 | Lấy ý | Áp vào chuỗi sự kiện của tropero (report, steer, host khởi động lại, ticket cũ, giao trễ) với bất biến "mỗi kết quả giao đúng một lần" và "báo cáo cũ bị từ chối". Phần mới so với soak test đã ghi: kiểm cả không gian trạng thái nhỏ bằng hàm thật, trước soak. Không cần TLA+ |

### 5.5 Vòng review, bake-off (`skills/100x-judge`, `100x-grind`, `100x-bakeoff`, `evals/PROTOCOL.md`, `lib/review.mjs`, `lib/rounds.mjs`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Điều kiện dừng nằm trong code: green đọc từ file (judge mới viết "sẵn sàng ship" mà không còn blocker hay major), "không trả lời không phải yes", dừng sớm khi 3 vòng ship-test liên tiếp không tốt hơn mức tốt nhất, trần 15 vòng, hết giờ | `lib/review.mjs` (`grindVerdict`, `GRIND_STALL=3`, `GRIND_LIMIT=15`; đã đọc mã); các số là mặc định của tác giả, không kèm đo | G7 (worker+checker, nhóm duyệt) | Lấy cơ chế, giữ số làm điểm xuất phát | G7 định viết playbook thành skill (văn xuôi), nên điều kiện dừng sẽ chỉ là lời dặn; đây đúng là chỗ 100x đặt vào code. Điểm yếu: "yes" vẫn là ý kiến của một LLM |
| Mỗi finding phải được người xây đáp accept, reject hoặc defer kèm lý do trỏ tới thứ kiểm được; lý do rỗng bị tool từ chối; blocker không được hoãn; reject quá nửa thì đọc lại; thiếu mức độ thì tính là blocker | `100x-judge`, `lib/review.mjs` (`checkTriage`, `parseFindings`); tool có kiểm commit tồn tại không: không nêu | G7, G6 | Sửa | Đã có người kiểm ở phiên mới nhưng chưa có luật "owner đáp từng finding". Với tropero, `report_result` của checker mang finding có cấu trúc (id, mức độ) thay vì parse markdown bằng hàng chục regex. Giữ mặc định đóng (thiếu mức độ là blocker, thiếu verdict là chưa xong). Lead không kết thúc playbook khi còn finding chưa có xử lý |
| Xác minh model thực chạy so với model yêu cầu bằng bản ghi do app viết; `mismatch` thì vòng đó không tính; không có model thứ hai thì tự review và ghi `unreviewed` | `apps.md`, `lib/receipt.mjs`; số đo của tác giả trên một tài khoản, một ngày: log hook của Cursor cho thấy 16 helper đều chạy `composer-2.5-fast` kể cả khi yêu cầu model khác; chưa kiểm chứng độc lập | G7 (model override, hội đồng model) | Lấy | Đừng tin chữ "override": ghi model host báo đã chạy vào sổ cái và gắn cờ khi lệch. Hành vi của Paseo ở điểm này không nêu trong nguồn, cần đo |
| Judge khác vendor với builder vì hai bản của một model chung điểm mù; không có thì `UNREVIEWED`; nói trước nếu judge trùng builder | `apps.md`, README; ý kiến, không số rằng khác vendor tốt hơn | G7 (worker+checker, hội đồng) | Sửa | Mặc định chọn checker khác họ model với worker; không có thì kết quả mang nhãn "tự kiểm". Chỉ là kỳ vọng về độc lập, chưa chứng minh |
| Giao thức mù của bake-off: ẩn danh thư mục, khóa bảng nhãn bằng hash trước khi judge chạy, mỗi cặp chấm hai lần đổi chỗ A/B và chỉ tính khi cả hai lần chọn cùng một bên, judge phải qua hai phép đối chứng (trang so với bản mờ của chính nó; hai bản y hệt), quét tên rò | `PROTOCOL.md`, `100x-bakeoff`; số đo của tác giả: 5/20 trang nhánh skill-on tự ghi nhãn "UNREVIEWED mockup" và lý do của judge nhắc nhãn trong 7/10 phán quyết của các cặp đó. Tác giả nói mù "theo chỉ dẫn và theo quét", không theo cấu trúc | G7 (best of N, hội đồng), G12 | Sửa | Mã tham chiếu `result:<agent>#<n>` lộ tên agent, tên nhánh hay worktree có thể lộ model. Với best of N dùng bí danh, bỏ tên agent, model, đường dẫn khỏi thứ checker thấy; đổi chỗ A/B. Phép đối chứng cho judge chỉ dùng khi hiệu chuẩn (eval, soak), không mỗi task |
| Quy tắc quyết định viết trước khi chạy: mặc định "not shown"; luôn in số đếm, p và khoảng Wilson 95%; tối thiểu 6 cặp (5 cặp thắng hết vẫn p=0,0625); run lỗi, hòa, đảo chỗ vẫn nằm trong số đếm | `PROTOCOL.md`; đã tự kiểm lại các p, khớp | G12 | Sửa | Ghi quy tắc quyết định và ngày trước khi chạy soak hoặc so playbook với agent đơn; không cần khóa bằng hash. Sign test cần nhiều cặp; best of N cho một task chỉ có một lựa chọn, nên khi hai lượt chấm bất đồng thì trả về owner hoặc người, không chọn bừa |

### 5.6 Chạy không người trực (`unattended.md`, `watchdog.md`, skill `overnight`, `continue`, `wrapup`, `lib/watchdog.mjs`, `lib/night.mjs`, `lib/spend.mjs`, `docs/using.md`, `settings.md`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Khi chủ vắng không bao giờ hỏi: hiểu theo cách đảo ngược rẻ nhất và ghi `guess`; thiếu key thì dùng fixture và nói ở dòng đầu báo cáo; cài lỗi thử tối đa 3 lần rồi cắt gọn; bị chặn thật thì xây quanh nó, đánh dấu yêu cầu bỏ kèm lý do ("cần X"), đặt làm dòng đầu thông điệp cuối rồi kết thúc | `unattended.md`, `rules.md`; ngưỡng do tác giả tự đặt | G6 (D9, B2) | Sửa | Biến B2 (agent vẫn chạy sau `await_owner`) thành hành vi chủ ý với luật rõ: trong lúc chờ theo hướng thận trọng, ghi giả định, và nếu bị chặn thì `status` mang lý do ở dòng đầu để Lead gom lên inbox. Không chép "không bao giờ hỏi": `await_owner` và thang leo là tính năng của tropero |
| Dải thu hẹp giữa cảnh báo và trần: còn 20% thời gian thì dừng stage còn lại và chạy wrap-up; ở 50% đã dùng mà đường chính chưa chạy thì chuyển sang bản giả có nhãn; báo "1 trong 3"; không bao giờ giả mà không nhãn | `unattended.md`, `100x-wrapup`; `lib/watchdog.mjs` (`judgeRoom`) chỉ từ chối bắt đầu thêm, việc dừng thật là lời dặn agent tự xem đồng hồ | G6 (ngân sách token) | Sửa | Một trần cứng cắt giữa chừng để lại nửa-xong. D28 đã có cảnh báo rồi trần (`failed` với `budget_exceeded`); phần thêm là dải giữa hai mức: code (không phải agent) ngừng giao làn mới, đòi wrap-up, và báo cáo phải nêu "đã làm k/n" để việc ngắn không giống việc đủ |
| Watchdog cần hạn kết thúc do chủ đặt (tối đa 7 ngày), chỉ một cái, tool từ chối khi thiếu hạn. Tick là một câu cố định mang đúng một việc ("tiếp tục"); tick đòi cài đặt hay deploy thì không làm; văn bản tick do tool in, agent không được thêm | `watchdog.md`; đã đọc mã `watchdogEnd`, `refuseSecond`, `tickPrompt`; việc xóa tác vụ lịch do agent làm, tác giả ghi "Unproven" | G6 (thang nhắc, B14), G8, G11 | Lấy | Câu nhắc của tropero (nudge, nhắc 5 và 15 phút) cố định trong code kèm dòng "tin hệ thống, không có thẩm quyền mới"; mọi trigger, lease, ngân sách có `expiresAt` do người đặt, agent không tự gia hạn |
| Chỉ nudge khi lượt đã dừng hoặc lỗi; giữa lượt thì bỏ qua. Agent kẹt hoặc lặp vẫn "đang chạy" nên watchdog không thấy | `watchdog.md`; nguồn không nêu cách phát hiện kẹt khi đang chạy; mốc `IDLE_MINUTES = 90` chỉ hiện cho người, không hành động, không giải thích | G6 (`lost`/`unknown`) | Bỏ | Đó là lỗ hổng, không phải mẫu. D28 đã chọn dấu vân transcript với ngưỡng rộng; thêm tín hiệu tiến triển từ host (xem Khan, mục 6.4). Điểm tropero hơn: nudge có trần 2 lần, còn 100x chỉ chặn bằng hạn |
| `STATE.md` ba dòng (Stage, Next, Open risks) do agent giữ; continue và status tin log và commit hơn file trạng thái; thay đổi dở thì `git stash push -u` có nhãn, không bao giờ reset hay xóa | `watchdog.md`, `100x-continue`, `100x-status` | G6 (D29 gửi lại lời giao), G7 (phiên kế nhiệm), G5 | Sửa | Hình dạng handoff tốt nhưng file do chính agent viết nên có thể sai. tropero suy từ sổ cái ("state is derived") cộng `git status`, kèm luật "không xóa thay đổi dở" |
| Xác minh từ checkout sạch của commit đã chốt (worktree detached để cài, build, chạy); kiểm commit cũ không chứng minh gì | `100x-wrapup` | G9 | Lấy (xác nhận) | G9 đã chạy gates trên đúng commit; nguồn chỉ làm bằng văn xuôi |
| Trạng thái lấy từ sản phẩm thật: `night summarize` coi `finished.json` của run là sự thật, thắng cả sổ ghi | `lib/night.mjs` (đã đọc mã) | G6 (reconcile) | Sửa | Reconcile hai chiều: sổ cái ghi `working` mà Paseo báo xong hoặc mất thì cũng báo (`lost`/`unknown`), không chỉ chiều "thấy ở Paseo mà chưa có trong sổ cái" |
| Trần chi tiêu chỉ chặn việc khởi động mới, không giết việc đang chạy; chỉ đếm helper chạy qua CLI, token của thread chính không đo; `status` báo "không đo" thay vì 0, tổng là "mức sàn" | `using.md`, `settings.md`, `lib/spend.mjs` (`spent().unreported`, `refuseWhenSpent` gọi trước khi chạy, `recordHelper` ghi sau khi xong). Suy ra từ cấu trúc hàm: nhiều helper chạy cùng lúc đều thấy "còn ngân sách" | G6 | Sửa | D28 đã mạnh hơn 100x ở các điểm chính (sổ cái tự cộng usage theo từng lượt, cảnh báo, dừng ở trần). Phần thêm: giữ chỗ ngân sách trong cùng giao dịch SQLite khi giao (mục 7, hàng 7). Host nào không báo token thì gắn `unmetered`, không cộng 0 |
| Hết giờ thì ra kết quả "bị chặn kèm lý do", không im lặng thất bại. Nhưng `fill` ép chạy tới hết giờ đã yêu cầu và coi "không tìm thấy gì" không bao giờ là lý do dừng | `100x-mockup`, `fill.md`, `using.md` | G6 | Lấy phần đầu, bỏ phần sau | Phần sau ngược G6 (ngân sách token, trần cứng) và D12; nguồn không đưa bằng chứng rằng dùng hết 10 giờ cho kết quả tốt hơn |

### 5.7 Tin cậy, cấu hình, model (`trust.md`, `SECURITY.md`, `apps.md`, `docs/install.md`, `docs/contributing.md`, `lib/trust.mjs`, `seal.mjs`, `receipt.mjs`, `provenance.mjs`, `helper-lock.mjs`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Chỉ chủ (chat, Brief nguyên văn, file luật của chủ, skill chủ gọi) ra lệnh; mọi thứ đọc được khác là dữ liệu, kể cả báo cáo agent con, finding của judge, tick của watchdog | `trust.md`; tác giả tự nói đây là dòng trong prompt, "không phải sandbox"; bảng "Held by" liệt kê từng thao tác do chữ hay do code giữ | G6, G11 | Sửa | tropero có thứ bậc: "ai ra lệnh" là các nút trên chuỗi sở hữu trong sổ cái, chỉ qua tool giao việc; văn bản trong `report_result`, file, `read_evidence` luôn là dữ liệu |
| Khi dữ liệu ra lệnh: không làm, ghi log dạng cố định, judge thêm một finding tiêu đề cố định, hỏi chủ ở thông điệp cuối; chạy không người trực thì bước đó bị bỏ dở | `trust.md` | G6, G7, G11 | Sửa | Thêm loại cảnh báo `data_gave_order` vào thang leo duy nhất và `tropero inbox`; "thông điệp cuối" không ai đọc khi không có người |
| Khối bọc văn bản ngoài giữa dòng begin và end, token là 20 hex đầu của sha256 nội dung, để văn bản không tự đóng khối; đặt đoạn "ai ra lệnh" trước mọi văn bản dự án | `lib/trust.mjs` (`fence`, đã đọc mã); tác giả nói model vẫn có thể bị lừa, không thử hiệu quả; số đo duy nhất: 1,5e5 hash/giây trên một lõi để chọn 20 hex thay vì 10 | G11, G7 (`read_evidence`, `attach_handoff`) | Lấy | tropero dựng prompt bằng code nên bọc được nội dung webhook và kết quả cũ khi nhúng vào prompt worker mới. Đây là nhãn nhắc, không phải rào; kiểm soát thật vẫn là allowlist và hàng chờ người |
| Khóa nâng quyền (`review.command`, `helper.only`, `helper.ceiling`) và lệnh thực thi chỉ đọc từ cấu hình global; file dự án không đặt được và `config set` từ chối nếu thiếu `--global`, vì lệnh shell trong file dự án sẽ chạy với bất kỳ ai mở dự án | `settings.md`, `apps.md`, `SECURITY.md`, `lib/config.mjs` | G9, G11 | Lấy | Gate, trần chi phí, allowlist, nguồn webhook chỉ đọc từ daemon, không từ file agent sửa được. Cùng nguyên tắc "room nằm ngoài agent" của tropero |
| Allowlist theo tiền tố lệnh không phải hàng rào: lệnh được phép không bị giới hạn vào thư mục của run (`git diff --output`, `npm test` chạy mã dự án với quyền chủ); thử trên `claude` 2.1.332, 8 lệnh được phép chạy và 8 lệnh khác bị từ chối (số của tác giả, chưa có ai xem lại) | `apps.md` | G7 (thử sandbox gốc) | Sửa | Khớp "tropero không phải sandbox": nhóm `shell` gần bằng quyền người dùng nên làn được bảo vệ bằng sandbox hoặc phép đo (`git diff --name-only`), không bằng allowlist |
| Ghi model thực chạy cạnh model yêu cầu; tham số ngầm định đắt (chế độ MAX trên Cursor) phải bị từ chối nếu không nêu rõ; danh sách model lấy từ host, không từ trí nhớ | `apps.md`, `lib/delegate.mjs` (`checkTarget`), skill `100x-setup`; ca của Cursor là lời tác giả | G7 (override, trần chi phí) | Lấy | Override model phải nêu rõ effort và context khi mặc định đắt; trần chi phí tính theo lựa chọn thực; kiểm model có tồn tại trên host trước khi tin |
| Chữ ký HMAC, biên nhận ký, file `.seal`; `receiptState` xếp bằng chứng thành `backed`, `other-machine`, `typed` | Đã đọc mã `seal.mjs`, `receipt.mjs`; tác giả tự nhận chữ ký cùng máy không chặn người đọc code rồi tự ký | G7, G9 | Bỏ chữ ký, lấy phân hạng | Bỏ HMAC vì agent tropero không ghi được vào SQLite; lấy nhãn `observed` và `claimed` (mục 5.3, hàng 2) |
| Câu trong tài liệu được ghim vào test quét code (không cron, không đọc biến môi trường chứa khóa); gate có nhãn bắt buộc hoặc tham khảo; một sự cố ngày 2026-12-01: PR được merge khi check SonarCloud (không nằm trong `ci-green`) đang đỏ; maintainer vượt ruleset thì phải ghi lại là có một lần merge đi vòng qua review | `SECURITY.md`, `docs/contributing.md`, `docs/install.md`; ca trong repo của chính tác giả | G9, G12 | Lấy | Tài liệu 1.0 khẳng định gì thì có test grep chứng minh. Gate tham khảo đỏ vẫn nổi lên `tropero inbox`; `integrate_branch` cho người vượt cổng nhưng phải ghi lại |
| Kỹ năng gọi CLI có thể gặp bản CLI cũ; `doctor` kiểm bản sao | `docs/install.md` | G7, G12 | Lấy | Playbook-skill khai báo phiên bản `tropero` tối thiểu; plugin Paseo kiểm lệch phiên bản với daemon |

### 5.8 Giao diện với người và các chế độ giảm đảm bảo (skill `adhd`, `status`, `report`, `setup`, `solo`, `mockup`, `standalone/prove-it`, `vendor/unslop-text`, `voice.md`, `words.md`, `lib/solo.mjs`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Mỗi câu hỏi gửi người kèm một đề xuất để "đồng ý" là đủ; 2–3 lựa chọn đánh số, đánh dấu cái nên chọn; tối đa 4 câu rồi nói "Assuming X"; lựa chọn đảo ngược được thì tự quyết và nói một dòng | `adhd`, `voice.md`, `words.md`; quy tắc thiết kế, không đo tác động | G7 (`tropero inbox`), G6 (thang leo) | Sửa | `await_owner` kèm đáp án mặc định, ghi vào sổ cái; chỉ áp cho quyết định đảo ngược được, quyết định không đảo ngược vẫn leo thang |
| Lưu câu gốc của người kèm lý do làm nguồn tham chiếu cho cấp dưới | `adhd` (lệnh `100x log frame`) | G7, G9 | Lấy | Chống drift Agent → Lead → Manager → Chief: tầng dưới trích câu gốc, không đọc bản tóm tắt |
| Báo cáo trả đúng lời và thứ tự của bảng xếp hạng do tool sinh, không dựng bảng hay tóm tắt riêng; chép nguyên dòng đếm và dòng Verdict; run đang dở nằm trong block riêng, báo cáo không có run xong mà có run đang chạy không phải là rỗng | `report`, `status`, `100x-bakeoff` | G6, G7 (inbox) | Lấy | Chống drift khi tầng trên tóm tắt kết quả: tầng trên chuyển tiếp dòng do code tính; trạng thái im lặng không được phép |
| Chuỗi hiển thị cho người lấy từ bảng thuật ngữ nội bộ sang từ thường | `words.md`; không nêu tool ép | G7 | Sửa | `lost`, `unknown`, generation, ticket lấy từ bảng enum sang câu thường trong code, có test để enum không rò ra |
| Solo và mockup: nhãn mức đảm bảo bị hạ nằm trong kết quả và cấm viết ngược lại ("solo run, no other model looked"); cờ chế độ đặt một chiều, tool từ chối vi phạm; hết 30 phút chưa trả lời được thì ghi cái chặn rồi dừng; solo đòi tối thiểu 5 nghi ngờ mỗi cái có `Proof` và `Result` | `solo.md`, `100x-mockup`, `lib/solo.mjs` (`challengeProblems`, đã đọc mã); tác giả nói solo yếu hơn model thứ hai, không đưa số so sánh | G6, G7 | Lấy nhãn, bỏ tự phản biện nhiều "ghế" | Kết quả có trường `assurance` (agent mới, cùng session, không kiểm) mở rộng "unverified" của B14 và đi lên các tầng cùng kết quả. Đổi chế độ của tropero là mở lại session khi rảnh, không một chiều; chỉ lấy "ghi trong sổ cái, tool từ chối vi phạm, không dựa vào prompt". Solo là phương án nghèo của "người kiểm phiên mới" mà tropero đã có tốt hơn |
| Checker chỉ nhận thứ người lạ đọc (artifact và hợp đồng), không nhận lập luận hay commit message của người làm; judge trả `Drifting: yes/no`; judge thiếu năng lực (không xem được ảnh) phải tự khai thay vì nói đã xem | `solo.md`, `polish.md`; `trust.md` nói brief judge thường chứa ghi chú quyết định và vòng trước còn `solo.md` nói bỏ chúng, nguồn không giải thích chỗ lệch | G7 (worker+checker) | Sửa | `attach_handoff` cho checker kèm artifact và hợp đồng, không kèm phần giải thích trong report của worker (nguồn không đo có giảm thiên lệch). Trường `drift` có cấu trúc so với lời gốc, nhưng chặn bằng code (100x chỉ cảnh báo). Checker thiếu nhóm quyền cần dùng thì trả `could_not_check`, không `pass` |
| Prove-it: gọi tên claim bằng một câu, chọn kiểm tra nhỏ nhất có thể bác bỏ nó, chạy thật sau lần sửa cuối, nêu phạm vi và điều chưa kiểm; lỗi "old green" (dùng kết quả trước lần sửa cuối) | Văn xuôi, không có tool đi kèm | G6 (prompt worker, mẫu report) | Sửa | D23 đã có `criteria` kèm bằng chứng và `gaps`; thêm vào bằng chứng: kiểm gì, trên commit hoặc generation nào. Fencing id chặn dispatch cũ, không chặn bằng chứng cũ. Năm câu tự chấm thì bỏ làm cổng, vì agent tự trả lời "có" được |
| Unslop-text (bản vendor của bên thứ ba) kiểm bất biến giữa bản gốc và bản viết lại: số, code, link, tên, phủ định, "must" so với "may"; vòng sửa có trần hai lần, còn lỗi thì giữ bản gốc. `failures.md`: 14 ca viết lại hỏng, 12 ca check bắt, 2 ca (đổi vai admin và member, đổi staging và production) check không thấy | `vendor/unslop-text`; không chạy script; cảnh báo ý nghĩa chỉ cho tiếng Anh | G6 (D29), G7 (phiên kế nhiệm) | Sửa, theo phép loại suy | Handoff là bản tóm tắt có mất mát: sao nguyên văn ràng buộc và hợp đồng, và kiểm xác định rằng id, đường dẫn, số, phủ định của yêu cầu gốc còn trong handoff. Check bằng máy bắt thay đổi bề mặt, không bắt hoán đổi ngữ nghĩa, nên gate không thay checker mới. Quá trần thì tropero leo thang, không tự quay về bản gốc |

### 5.9 Phần còn lại (`build.md`, `fill.md`, `depth.md`, `variants.md`, `looks.md`, `polish.md`, `shots.md`, `ship.md`, `plans.md`, `plans-and-setup.md`, `profile.default.md`, `UPSTREAM.md`, `NOTICE.md`)

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| "Seam": mỗi tính năng ngoài lõi là một thư mục hoặc cờ với một dòng vào registry chung, không import chéo. Kiểm tra theo tầng: check nhanh mỗi bước, một lần nặng sau polish | `build.md` | G6 (làn), G9 (gates) | Sửa | Seam là ranh giới làn tự nhiên, nhưng dòng registry chung là file mọi làn đều đụng, đúng thứ kiểm tra chồng làn sẽ từ chối; registry do Lead hoặc người tích hợp sở hữu như file hợp đồng. Gate nhanh mỗi lần merge làn, gate đầy đủ ở `integrate_branch`; tag `git tag -f` di chuyển được nên yếu hơn sha cố định trong sổ cái |
| Vòng "đo trước, đổi một loại thứ, đo sau, giữ hoặc quay về best"; judge trả `Drifting: yes/no`, `yes` thì hoàn tác | `fill.md` bước 2–5; ý thiết kế, không số cho thấy nhiều vòng cải thiện sản phẩm | G7 (playbook), G9 | Lấy | Luật giữ hay hoàn tác rõ ràng cho mỗi thay đổi; phép đo là kết quả gate trên đúng commit. "Chạy hết giờ" thì bỏ (mục 5.6) |
| Dự đoán và dựng sẵn thứ chủ "chắc sẽ đòi" (tính năng ngoài brief), ghi phần còn lại vào `nextAsks` | `depth.md`; tiền đề "chủ luôn đòi thêm" là lời tác giả; `fill.md` lại cấm thêm thứ brief không đòi, hai file mâu thuẫn và nguồn không giải thích | G7, G9 | Bỏ phần dựng thêm, lấy `nextAsks` | Ngược nguyên tắc tropero (làm đúng ý người, không drift) và tốn token. Lấy: ý ngoài phạm vi vào danh sách xếp hạng cho người quyết, không tự làm. Mỗi phần thêm có cách gỡ ("cut hint", "cut test") có ích khi tích hợp thất bại |
| Biến thể: lõi rẻ cho mọi hướng trước, xây đủ theo điểm lõi từ cao xuống, hướng kém kết thúc sớm với verdict `dud` kèm lý do; bắt buộc đa dạng khi giao (mỗi hướng khác một trục khẩu vị, ba bản chỉ khác màu là một bản); biến thể 2 lấy thế giới xa nhất về mood | `variants.md`, `looks.md`; lời tác giả; chạy song song "chưa chạy end to end" | G7 (best of N), G9, G6 | Lấy | Mỗi ứng viên một hướng ghi trong prompt, vì cùng prompt cùng model thì hội tụ. Điều kiện: điểm lõi phải đo được, nguồn không nêu cách đo |
| Số vòng cố định làm điều kiện dừng, số báo cáo chỉ tính vòng có thư mục thật; bước hỏng là finding, không bỏ im lặng; số đếm kèm mẫu số (zero broken trên rất ít phần tử nghĩa là check có rất ít thứ để xem); lưu cách tới trạng thái để judge sau chạy lại | `polish.md`, `shots.md`; quy tắc và một ví dụ kể lại | G7, G9 | Lấy 2 ý | Dừng ở số vòng cố định chống polish vô hạn; evidence của checker kèm công thức chạy lại và mẫu số |
| Chỉ preview, không prod; không push, không mở PR; ghi câu trong brief đã cho phép production | `ship.md`; văn xuôi | G9, G10 | Lấy 1 ý | tropero giữ khóa push và PR ngoài agent, mạnh hơn lời dặn; lấy ý "mọi hành động đặc quyền lưu câu hoặc mã phê duyệt của người" |
| Preset theo gói cước (lite: số lượt judge từ 8 xuống 3); bảng model theo vai; khi nén ngữ cảnh giữ năm thứ (yêu cầu, quyết định, vấn đề chưa giải quyết, file bị ảnh hưởng, tình trạng xác minh); hết hạn mức giữa chừng không phải run lỗi | `plans.md`, `plans-and-setup.md`; nguồn tự nói chưa ai đo token của preset và phần OpenAI chưa ai chạy; số 22,28% so với 11,09% là trích gián tiếp từ nguồn thứ ba; năm thứ cần giữ là một dòng trong CLAUDE.md mẫu, không đo mất mát | G6, G7 | Bỏ bảng; lấy 3 ý | Không áp bảng gói và model (bằng chứng yếu, đổi nhanh, là cấu hình của người). Lấy: chế độ rẻ tự ghi mức giảm vào kết quả; năm thứ cần giữ khi retire context làm mẫu handoff; mã lý do `quota` của D28 đã gần với trạng thái `paused` (host chạm giới hạn, khác `failed`). Preset nên tính bằng token, không bằng "lượt" |
| Hồ sơ ưa thích theo người; lỗi chủ sửa lặp lại thành luật hoặc dòng "Do not" | `profile.default.md` (cá nhân của tác giả) | G8, G10 | Bỏ nội dung, giữ cơ chế | Cơ chế (hồ sơ theo người, lỗi lặp thành quy tắc) trùng ý Douglas và Tan; nội dung là của tác giả |
| 100x phát triển từ pstack (kho plugin của Cursor, MIT); chủ ý loại ủy quyền triển khai, swarm và arena, model riêng từng vai, kết thúc bằng PR, vì "chủ muốn một luồng và một model thứ hai" | `UPSTREAM.md`, `NOTICE.md` | không áp | Bỏ | 100x bỏ ủy quyền và swarm, tropero làm điều ngược lại; kho này không có phép đo nhiều agent, đừng trích làm bằng chứng ủng hộ tropero |

**Anti-pattern tropero đang hoặc sắp mắc (từ phần 100x):** kế hoạch chia làn của Lead không nằm trong tiêu chí của người giao nên làn chưa từng giao vẫn tàng hình dù có D22 đến D26 (G6); playbook G7 viết thành skill mà điều kiện dừng chỉ là chữ; ngân sách G6 sẽ lủng nếu giữ chỗ theo khuôn kiểm-trước-ghi-sau của `lib/spend.mjs` thay vì khuôn `starting`; `shell` cho phép gõ `paseo run` và chạy CLI agent khác nên vòng qua allowlist (ROADMAP đã nhận ở mục 1, đoạn "Hệ quả phải chấp nhận", và ở mục 6; mục 7, hàng 10).

**Không đọc được / thiếu:** mã CLI không đầy đủ (xem mục 1.1); `ledger.tsv` của kho chỉ đọc 32 dòng đầu để hiểu định dạng; báo cáo bên ngoài về 92 lỗi gieo (Plain Reckoner) và các số "khoảng 6 lần token của agent thường" cho chế độ mockup không mở được từ file đã đọc; `docs/evals/` (báo cáo bake-off) không có trong bản tải.

## 6. Các bài nói ở AI Engineer Code Summit 2026

Đọc 30 trong 36 bài hiện trên trang danh sách (xem mục 1.1 và 1.2). Chia theo chủ đề để dễ tra: 6.1 điều phối nhiều agent và hệ phân tán (10 bài), 6.2 nhà máy phần mềm, cổng chất lượng và chú ý của người (8 bài), 6.3 kiểm chứng, đánh giá và kiểm soát quyền (7 bài), 6.4 chạy dài, tiến triển, dữ liệu và chi phí (5 bài). Mỗi bài ghi: một đoạn tóm tắt, cách làm đáng nhớ, bảng ý, và hai dòng cuối (anti-pattern tropero đang hoặc sắp mắc; chỗ không đọc được). Mọi số liệu là của diễn giả. Các nhận xét về mã tropero là đọc, chưa chạy.

### 6.1 Điều phối nhiều agent và hệ phân tán

#### 1,000 Claude Agents Formalized Fermat's Last Theorem, Lance Martin, Anthropic

<https://ai.engineer/talks/wrfbI5eyLAI-1-000-claude-agents-formalized-fermats-last>

**Tóm tắt:** Phần một: một Lead và 999 helper, mỗi agent một sandbox, chung nhau Git và một CSDL SQL. Theo diễn giả, Lead tự dựng bảng theo dõi sau khoảng 5 phút, việc chạy khoảng 30 giờ, và ở giờ 7,8 đã xong 44 trên 60 phát biểu. Phần hai: bộ nhớ của agent, ghi lúc làm việc so với "dreaming" (một lượt xem lại transcript rồi ghi chú). Bài viết tự nhận ba thứ đổi cùng lúc so với đội 12 agent hồi tháng 9, nên không suy ra được tiết kiệm bao nhiêu. Chi phí token của 1.000 agent không nêu.

**Cách làm đáng nhớ:** prompt chỉ nêu vai, Git, CSDL và đề bài; bảng "ghi chú tiến độ" tách khỏi bảng "đã vào code"; giám sát nằm ngoài agent (theo dõi tool call theo thời gian thực, rà offline mỗi 10 phút); bộ nhớ chỉ dặn "dùng nếu muốn".

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Bảng ghi chú chung làm kênh phối hợp giữa helper | *Lời kể* kèm hình đọc/ghi của một run, không đối chứng; ghi chú gắn từng phát biểu, thông báo chung rất hiếm | G8 (câu hỏi kênh ghi chú một chiều) | Sửa | Nguồn không chứng minh kênh cần thiết, chỉ cho hình dạng nếu mở: ghi chú gắn với làn hoặc ticket, chỉ nối thêm, chủ đọc hết, thông báo chung chỉ một chiều từ Lead. Mặc định "không có kênh worker-worker" giữ nguyên |
| Helper tự chuyển sang việc khác | Bài viết nói "đôi khi agent tự chuyển"; không số so sánh | không áp | Bỏ | Phá chuỗi sở hữu trong sổ cái và D19 (mỗi agent chỉ nghe chủ) |
| Bàn giao khi context bị nén hoặc đổi phiên: ghi chú sai đi thẳng vào phiên sau | *Ca cụ thể*: một ghi chú Pokémon đặt sai vị trí làm agent rơi lại cùng cái bẫy; CLB (40 câu, mỗi câu một phiên mới): Sonnet 4.6 gần như không lợi từ thư mục ghi nhớ vì ghi không đều và ít mở lại (biểu đồ, không có số trong bài) | G6 (D29), G7 (phiên kế nhiệm) | Sửa | D29 đổi hướng: thay vì phiên kế nhiệm ở G6, tropero gửi lại nguyên văn lời giao sau khi context bị nén, còn phiên kế nhiệm là nguyên thủy của G7. Cả hai cùng né hai điểm hỏng của bộ nhớ do agent tự ghi (không ghi, không đọc), và đổi lại điều sai đi thẳng vào phiên mới. Với D29, phần gửi lại chỉ nên mang thứ dựng từ sổ cái (lời giao, tiêu chí, danh sách con và `result:` ref), không mang bản tóm tắt của agent. Với phiên kế nhiệm ở G7, brief nói rõ đây là diễn giải của người cũ, kèm tham chiếu transcript phiên cũ để kiểm trước khi dựa vào |
| Dreaming: xem lại sau, sửa ghi nhớ, dựng wiki | Số của Anthropic: wiki cộng tìm kiếm hơn chỉ tìm kiếm (cơ sở khoảng 53%, 25 câu, tài liệu đã ẩn danh) | không áp (hiện tại) | Bỏ | D12 và D14: agent sống một nhiệm vụ, room không mang bộ nhớ cá nhân. Nếu Manager hay Chief có bộ nhớ về sau, dùng hai câu gỡ lỗi của bài: phiên trước có ghi không, phiên sau có mở không |

Đã có: tách "tự báo" khỏi "đã kiểm" (G9 `gates`), giám sát ngoài agent (G6 đối soát). Hình cho thấy 330 trên 999 helper nhàn rỗi ở giờ 7,8, nên không phải lý do nâng `maxActiveAgents`.

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy cái đang mắc. Rủi ro nhỏ: D29 và nguyên thủy phiên kế nhiệm của G7 chưa nêu tham chiếu tới transcript phiên cũ.
**Không đọc được / thiếu:** chi phí token; không có đối chứng cho bảng tự dựng.

#### Your Sub-Agents Are a Distributed System. Treat Them Like One., Girish Konda, Microsoft

<https://ai.engineer/talks/DxP5aW4VknQ-your-sub-agents-are-distributed-system-treat>

**Tóm tắt:** Với người gọi, điều phối viên trông như hàm chuỗi vào chuỗi ra, nên bốn quyết định bị bỏ lửng: dùng bằng chứng nào, việc nào lặp lại được, khi nào dừng, timeout nghĩa là gì. Konda đề xuất SAFE (nguồn đọc, hiệu ứng tối đa một lần, ngân sách fan-out, kết cục tường minh), rút từ dự án MCP Pacemaker của chính ông. Các ví dụ sự cố (cảnh báo lành tính, "giảm 80%") là giả định. Diễn giả nói SAFE giả định một điều phối viên và không áp cho peer.

**Cách làm đáng nhớ:** handoff trả trạng thái, việc đã xong, việc còn lại, bằng chứng; `partial` là kết quả bình thường; timeout chưa rõ là `unknown` và giữ nguyên nhân gốc; mỗi sự thật chuyển tay mang nguồn, phiên bản, thời điểm; kết cục chưa rõ thì đọc lại, không chạy lại; mã quyết định claim có qua không, từ chối kèm lý do.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Giữ chỗ nguyên tử trước khi khởi chạy (kiểm rồi ghi là check-then-act) | *Ca cụ thể* của Pacemaker: nhiều phiên cùng khởi chạy qua `npx` làm hỏng khóa cache; các số 2 lượt, 15 giây, 10 giây là của Pacemaker, không phải số cho tropero | G6 (làn, ngân sách) | Lấy làm khuôn cho phần mới | Đã đọc mã, chưa chạy: `launch()` ghi vào `this.starting` trước lần `await` đầu, và `requireCapacity` cộng cả phần đang khởi động, nên trần 5 agent đã được giữ chỗ nguyên tử trong bộ nhớ. Người đọc bài ban đầu báo hai lời gọi `delegate_agent` sát nhau có thể cùng qua trần; điều đó sai. Phần còn lại là giữ chỗ làn (D27) và ngân sách (D28) mới của G6: làm cùng khuôn, và vì giữ chỗ phải bền qua khởi động lại (D20) nên ghi cả vào sổ cái trong một giao dịch trước khi gọi host, nhả khi lỗi (phần "bền" là suy ra từ D20) |
| Trạng thái kết quả và nguyên nhân gốc: `partial` hợp lệ, `unknown` giữ nguyên nhân | `report_result.status` chỉ có `completed` hoặc `failed` (đã đọc `tools.ts`, mã hiện tại; D23 sẽ đổi); `failed` không `resume_agent` được (G5, D21, suy ra từ ROADMAP). Pacemaker: timeout từng ghi đè mã thoát của server đã chết | G6 | Sửa | D23 đã thêm `partial` và `not_done` do agent báo, và D28 gắn mã lý do (kể cả nguyên nhân `quota`, `auth`) cho `failed` do hệ thống ghi; hai việc đó đủ cho ý "kết cục tường minh". Còn một câu hỏi mở: trần ngân sách dừng agent bằng `failed` (`budget_exceeded`), mà D21 chỉ cho `resume_agent` khi kết thúc sạch, nên phiên còn tốt không tiếp tục được; cần chốt "bị trần dừng" có tính là "chủ dừng" không. Khi ghi B14 hay `lost`, giữ nguyên nhân host đã báo thay vì "quên report". Bỏ trường "tác dụng phụ": worker không giữ khóa push hay PR, `git diff` đã cho thấy |
| Cổng ba giá trị: qua / trượt / không chạy được | *Ý kiến*: đề xuất của diễn giả (bản nháp Internet-Draft cá nhân), không ca đo | G9 | Lấy | Lệnh `gates` không khởi động được hoặc hết giờ không được ghi như "test trượt". Trượt thì `needs_update` về Lead đã làm; không chạy được là việc môi trường, cần thử lại hoặc hỏi người |
| Người kiểm chỉ độc lập khi tự dựng lại từ nguồn gốc | *Ý kiến* kèm ví dụ giả định (ba artifact lặp một câu suy đoán; 10 trên 1.000 so với 6 trên 600 cùng là 1%) | G7 (người làm/người kiểm, hội đồng model) | Sửa | Phiên mới là điểm mạnh của tropero, nhưng người kiểm đọc báo cáo của người làm qua tham chiếu thì thừa hưởng claim. Playbook bắt người kiểm tính lại từ mã và đầu ra lệnh, và tách "tự quan sát" với "lấy từ tham chiếu" |
| Độ tươi của bằng chứng | Ví dụ 9:05/9:06/9:07 với ngưỡng 5 phút, minh họa | G9 | Sửa | Với mã, một commit là đủ: tropero tự ghi commit lúc `report_result` (không tin agent), `read_evidence` nêu "viết trên sha cũ, gốc nay là sha mới". Bỏ cửa sổ 5 phút, vốn dành cho telemetry |

Đã có: hiệu ứng tối đa một lần (D20 ghi ý định trước khi chạm host; G9 chứng minh tích hợp bằng quan hệ tổ tiên Git), fencing (`ticket`, D18).

**Anti-pattern tropero đang hoặc sắp mắc:** không có cái đang mắc ở trần agent (đã né, xem mục 1.4). Sắp mắc: giữ chỗ làn và ngân sách của G6 nếu viết kiểu kiểm trước ghi sau; và D28 ghi `failed` cho chạm trần trong khi D21 chỉ cho tiếp tục sau kết thúc sạch (suy ra từ ROADMAP, chưa kiểm mã).
**Không đọc được / thiếu:** không có.

#### Your Team's Agents Are All Shipping to the Same Code at Once, Patrick Debois, Tessl

<https://ai.engineer/talks/fTUinMqA1XQ-your-teams-agents-are-all-shipping-same>

**Tóm tắt:** Khi nhiều người và agent đẩy vào một `main` và một bảng việc, xung đột thành chuyện thường ngày. Bài là danh sách thủ pháp, không có số đo; mức "gần gấp 10" lượng PR là ước lượng của ông.

**Cách làm đáng nhớ:** nhận ticket để khỏi trùng việc; công bố file và thay đổi dự định để thấy chồng lấn; va chạm lúc chạy thì chờ và thử lại, xếp lại, hoặc thương lượng lại cách chia; việc cần người thì đưa vài lựa chọn và ghi quyết định vào sổ chung.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Xung đột về ý nghĩa, không phải dòng mã | *Ca cụ thể giả định*: hóa đơn trả về cent trong khi báo cáo đọc đô la; merge sạch, test qua. Không số liệu | G6, G9 | Sửa | Đây là khoảng trống đã biết "hợp đồng trước chỉ là lời dặn". Cách rẻ và tất định: làn khai thêm `reads` (đường dẫn giao diện mình dựa vào) cạnh `writes`; nhánh nào sửa đường dẫn mà làn khác đang `reads` thì báo chủ. Vẫn là tự khai, nhưng bắt đúng ca mà `git merge-tree` và cổng không thấy |
| Va chạm lúc chạy: chờ, xếp lại, thương lượng | Danh sách của diễn giả, không ca cụ thể | G6 | Sửa | tropero không có worker-worker, nên "thương lượng" đi qua chủ: worker cần file ngoài làn gọi `await_owner`, chủ nới làn (kiểm chồng lấn trong giao dịch) hoặc xếp việc sau. D27 từ chối làn chồng lúc giao nhưng chỉ phát hiện sửa ngoài làn ở G9, sau khi đã làm |
| Hàng đợi merge suy đoán (kiểm cặp trước) | Mô tả, không đo | G9 | Bỏ (hiện tại) | Hàng đợi G9 nối đuôi và fast-forward, nên nhánh sau phải rebase và chạy lại cổng sau mỗi lần có nhánh vào: đúng cái giá ông nêu. Với một Manager mỗi repo và vài Lead thì nhỏ. Xem lại khi đo được thời gian cổng nhân độ dài hàng đợi |
| Mức duyệt theo rủi ro và cỡ thay đổi | *Ý kiến* (tài liệu, xác thực, phát hành dần), không số | G9 | Sửa (ưu tiên thấp) | Nếu làm: cấu hình mỗi repo ánh xạ đường dẫn tới cổng bắt buộc hoặc cần người duyệt, nằm trong mã, agent không tự chọn |
| Câu hỏi có lựa chọn và sổ quyết định tra cứu được | Thiết kế của Tessl, không đo. Ý "mở IDE trong ngữ cảnh agent" ông mượn từ Helix ML | G7 (inbox) | Sửa | `await_owner` kèm danh sách lựa chọn để người chọn hoặc ghi đè; câu trả lời lưu thành bằng chứng đọc được để phiên kế nhiệm tra. Bỏ phần IDE (thuộc UI Paseo) |
| Cô lập ngoài worktree (snapshot DB, digital twin) | Mô tả | G9 | Bỏ | tropero không phải sandbox. Ghi chú suy ra (nguồn không nêu): best of N chạy cổng song song có thể đụng cổng mạng hay DB cục bộ |

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy cái mới. Khoảng trống "hợp đồng trước" đã ghi; nguồn chỉ minh họa bằng ví dụ giả định, chưa đủ để nói nó quan trọng hơn dự tính.
**Không đọc được / thiếu:** không có; slide chỉ lướt.

#### What it takes to set intelligence free, Fabian Hedin, Lovable

<https://ai.engineer/talks/pZWPq_ZAmM4-what-it-takes-set-intelligence-free>

**Tóm tắt:** Lovable dựng framework nhiều agent nhắn tin cho nhau năm 2023-24, thấy làm sản phẩm tệ hơn và bỏ; Hedin quy cho khả năng model hồi đó. Nay họ chạy agent 10 giờ trở lên (trước cắt ở 30 phút) với hộp thư riêng cho mỗi agent, nhật ký sự kiện chỉ-nối-thêm, worker gần như không trạng thái, sandbox checkpoint và fork. Các số (700 deploy mỗi ngày, 230 ms, 14 giây xuống 3 giây, hơn một tỉ token mỗi phút) là của diễn giả.

**Cách làm đáng nhớ:** hộp thư mỗi agent, ai gửi cũng được (người, agent khác, lịch), agent chép vào lịch sử khi sẵn sàng; lịch sử trỏ về cha như Git, rẽ nhánh bằng cùng một cha, không gộp nhánh vì nghĩa không rõ; kiểm trong lượt (build, lint, lỗi runtime, trình duyệt) và giữa các lượt (tín hiệu sản xuất).

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Framework nhắn tin giữa agent từng thất bại; nay "agents talking to agents" quay lại | *Lời kể*, không số; không mô tả cách agent nhắn nhau hiện nay | G8 | không áp | Không đủ để ủng hộ hay phản đối câu hỏi worker-worker; giữ mặc định. Hộp thư của họ tương đương D6/D11 (tin bền, vào lượt khi sẵn sàng); tropero không sở hữu vòng lặp nên không "rút hộp thư đầu lượt" được, biên nhận "đã vào lượt" của D6 là phần tương đương |
| Cho worker biết lệnh cổng để tự chạy trong lượt (vòng trong) | Mô tả, không đo mức cải thiện | G9 | Sửa | Đưa lệnh `gates` vào brief của làn để worker tự chạy trước khi báo; tropero vẫn chạy lại để ghi bằng chứng. Có thể giảm vòng `needs_update`, nhưng nguồn không có số nên coi là giả thuyết cần đo |
| Checkpoint máy, fork RAM copy-on-write, worker không trạng thái | *Số đo* của diễn giả (230 ms, dưới 1 giây, 700 deploy mỗi ngày) | không áp | Bỏ | Lovable sở hữu vòng lặp và sandbox; tropero đứng trên Paseo và phiên provider, không dựng lại lượt của agent từ nhật ký. Tương đương có sẵn: D20 (dựng lại từ sổ cái), `lost` và `unknown` không tự khởi động lại |
| Một nhật ký nuôi cả prompt và debugger | Demo kéo thanh trượt qua 156 sự kiện | G12 | Sửa (hoãn) | Panel cây có thể có chế độ "xem lại" nếu sổ cái giữ đủ lịch sử. D20 dọn nội dung tin sau 7 ngày nên giới hạn việc này. Chưa cần trước 1.0 |

Đã có: D28 đặt trần theo lượt, thời gian và token; việc Lovable bỏ trần 30 phút (lời kể, không có dữ liệu độ tin cậy) là lập luận ủng hộ đặt trần thời gian rộng; best of N chọn một nhánh, không gộp (G9).

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy.
**Không đọc được / thiếu:** không có dữ liệu về độ tin cậy của agent chạy 10 giờ.

#### Every Company Is Building Agents That Can't Work Together, Justin Schroeder, Standard Agents

<https://ai.engineer/talks/3Krz7Rdd4JI-every-company-is-building-agents-that-cant>

**Tóm tắt:** Schroeder lập luận doanh nghiệp cần agent hẹp, đo được, và độ tin cậy nằm ở harness (gọi tool song song, số bước, giữ gì khi request lỗi), không nằm trong prompt hay skill. Ông công bố Standard Agent Specification 0.2 và một runtime của chính ông; bài viết nói thử nghiệm chuyển gói giữa các host chưa có. Bảng "96%, $0.004" trên slide được ghi là minh họa. Một câu đáng giữ: "No hook, no run."

**Cách làm đáng nhớ:** agent hẹp (ba tool cho việc bảo hành, không có quyền tạo tài khoản), cùng ca ra cùng quyết định, ca lạ đi tới người; host ghi bền mỗi phản hồi và kết quả tool trước khi đi tiếp; mã tất định ở một phía hội thoại khi quyết định đoán được.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Dùng Standard Agent Spec | Bản 0.2, một runtime của tác giả, chưa thử chuyển gói | không áp | Bỏ | Agent của tropero là phiên Claude Code hoặc Pi (D5, D13), không phải gói TypeScript chạy trên host của mình. Phần tương đương (ghi bền trước khi tiến) đã có ở D6 và D18 |
| Bộ ca có nhãn cho từng loại agent, chạy lại khi đổi model | *Ý kiến* cộng bảng minh họa; "Gmail agent rẻ hơn skill" không kèm số | G7, G12 | Sửa | Hiện chỉ B14 có cột "khi đổi model" và 21 nhiệm vụ đo ở G5. Gom thành bộ ca nhỏ cho mỗi loại (scout, implementer, reviewer), chạy lại khi đổi model hay room. Ghi đè model theo lần giao (`allowAgentModelOverrides`) chỉ có cơ sở khi loại đó đã có bộ ca |
| Từ chối khi điều kiện bắt buộc không được đáp ứng | Một slide, không dữ liệu | G7 | Lấy | Đã đọc mã: daemon mặc định `drop` (cờ `--strict` mới đổi thành từ chối), nên `scout` chỉ-đọc trên Pi có thể chạy với đủ bốn tool gốc, không người trực (D9), và chỉ nhận một dòng "Note: not enforced". Nguồn ủng hộ đảo mặc định thành từ chối với trường an toàn (`capabilities`); trường thẩm mỹ thì bỏ được |
| Công cụ soi đúng bộ tool model nhận ở lượt đó | Demo công cụ của tác giả (94% cache chỉ là một ví dụ hiển thị) | G7 | Sửa | Ghi bộ tool hiệu lực và room của từng thế hệ vào sổ cái lúc giao, để trả lời "vì sao worker gọi X". Rẻ, đi cùng việc đo lược đồ tool ở G7 |

**Anti-pattern tropero đang hoặc sắp mắc:** đang mắc và đã ghi nợ: `packages/cli/src/main.ts` dòng 204 và `orchestrator.delegate` mặc định `drop`, trong khi mục G2 của ROADMAP (đoạn "Mặc định là từ chối khi provider không làm được") viết ngược lại; bảng nợ (dòng "Pi không giới hạn được tool gốc") đã ghi điều này và hẹn G7.
**Không đọc được / thiếu:** không thử nghiệm chuyển gói giữa các host.

#### New Ways of Working with Codex, Dominik Kundel và Charlie Guo, OpenAI

<https://ai.engineer/talks/IPh9YsWvDQk-new-ways-working-codex>

**Tóm tắt:** Gần như không liên quan đến điều phối nhiều agent, kiểm soát chạy lâu hay kiểm chứng. Đó là chuỗi demo gắn Codex vào nơi làm việc (plugin, Slack và Drive, trình duyệt có chú thích, Codex Cloud). Hai chỗ chạm tối thiểu: một lần phát hành tài liệu lúc nửa đêm, agent chờ duyệt, theo dõi kênh Slack và triển khai đúng giờ (lời kể thành công, nguồn không nêu cách chờ); và một demo review PR bằng sub-agent mà bản ghi không trình bày kết quả. Mẹo cuối "thử lại việc cũ trên model mới, bỏ dần phần giàn giáo" cùng hướng với Hallie và Petrov (mục 6.3).

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Peer sub-agent trao đổi qua lại (web báo backend đổi cho mobile, mobile gửi lại quyết định đòi đổi backend) | *Lời kể*, không demo, không số; diễn giả tự gọi là "khó" và nói Codex phải tự tìm chỗ cần chia sẻ | G8 (kênh ghi chú một chiều) | Bỏ | Mô tả hai chiều, không phải một chiều. Không nói chủ có thấy tin không, cũng không nói cách tránh lệch hợp đồng. Không đủ để đổi mặc định "không có tool peer" |
| Để model tự quyết khi nào gọi sub-agent hoặc model mạnh hơn | *Ý kiến*; diễn giả thừa nhận không phải lúc nào cũng tốt hơn hay rẻ hơn | G7 (`allowAgentModelOverrides`) | Lấy (củng cố) | Giữ ghi đè model là tham số tường minh của Lead, kèm trần chi phí trong mã (G6, G7). Không cho worker tự chọn |

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy.
**Không đọc được / thiếu:** kết quả demo review bằng sub-agent không có trong bản ghi.

#### How to build an agent that builds the culture, Zach Bruggeman, Ramp

<https://ai.engineer/talks/MDI81OaZAD4-build-agent-that-builds-culture>

**Tóm tắt:** Ramp xây Inspect, agent code chạy từ xa, phiên hiển thị mặc định cho đồng đội. Hai ca: Inspect tự chẩn đoán lỗi của chính nó, sai lần đầu rồi đúng sau câu hỏi hẹp hơn trong luồng chung; và Review Buddy, agent duyệt PR do hai kỹ sư dựng trên trigger "mở PR" có sẵn. Toàn bộ là lời kể. Con số "khoảng 75% mã" không nêu cách đếm.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Phiên đứng sau diff cho người duyệt | *Lời kể*, ví dụ diff 400 dòng; không đo chất lượng duyệt | G7 (inbox), G12 | Lấy | Mỗi mục trong `tropero inbox` kèm tham chiếu `result:` và đường dẫn phiên Paseo của agent tạo ra nó (D12 giữ transcript, G9 giữ bằng chứng xuống cả cây), cộng đầu ra cổng. Không thì người duyệt gỡ worktree hay dừng cây mà không có ngữ cảnh |
| Agent duyệt PR kích hoạt bởi sự kiện mở PR | *Lời kể*; "tốt hơn cho Ramp" là nhận định của diễn giả; không nêu chi phí, tỉ lệ cảnh báo sai, hay chống prompt injection | G11, G7 (nhóm duyệt) | Sửa | Ví dụ tự nhiên của "nguồn đã duyệt trước cho repo": một `reviewer` chỉ có nhóm read và search, đầu ra về hàng chờ của Manager hoặc người (worker không giữ khóa PR, G9). Nội dung PR là dữ liệu, không phải lệnh (G11). Ramp không nói gì về hai ràng buộc này |
| Hỏi hẹp hơn vào cùng phiên để sửa chẩn đoán sai | *Ca cụ thể* một lần: exporter gọi `fetch` mà không đọc hay hủy body; khoảng một giờ; "không còn lỗi" trong khoảng quan sát không nêu | G7 (playbook) | Sửa | Playbook Lead phân biệt "kiểm" (agent mới, tham chiếu) với "tinh chỉnh" (`resume_agent` kèm câu hỏi hẹp). Một ca đơn lẻ nên chỉ ghi vào playbook, không thành mã |
| Nhiều người xem chung phiên, một cấu hình chung, sandbox dưới 5 giây | *Lời kể* | không áp | Bỏ | tropero có một hàng chờ người; room theo loại agent đã là cấu hình chung (D14); sandbox ngoài phạm vi |

**Anti-pattern tropero đang hoặc sắp mắc:** rủi ro nhỏ: G12 "trang duyệt = `tropero inbox`" hiện chỉ nói về yêu cầu cần người (gỡ worktree, dừng cây), có thể thành duyệt mù nếu không kèm bằng chứng.
**Không đọc được / thiếu:** không có.

#### Give Your On-Call Its Own AI Teammate, Swaapnika Motapothula, Chinmay Gandhi, Vlad Tsvang, Meta

<https://ai.engineer/talks/_NBx2NNOuA4-give-your-on-call-its-own-ai>

**Tóm tắt:** Mỗi ca trực của Meta có một "đồng đội AI" dùng chung: tự điều tra cảnh báo, soạn bản sửa, nhớ quyết định giữa các ca. Quyền tự làm được cấp theo từng hành động, không theo cả agent. Nhóm không đưa số đo hiệu quả, chỉ nói có "dấu hiệu sớm" giảm tải và sẽ làm nghiên cứu đo giờ trực sau. Một câu đáng giữ: "Nothing stalls silently."

**Cách làm đáng nhớ:** thang ba bậc (điều tra không đổi gì; soạn bản sửa qua review và CI; tự dọn việc nhẹ, còn giảm thiểu trên production vẫn là của người); lên bậc theo từng hành động bằng ba câu hỏi (sai thì tốn bao nhiêu, review và CI bắt được dễ không, agent đã có thành tích đúng hành động đó chưa); bảng việc gom theo "ai làm tiếp" kèm bản tin 9 giờ sáng và lúc đổi ca (ví dụ minh họa: 23 mục, 18 đã xử lý, 2 đang làm, 3 cần người, mỗi mục cần người có sẵn nút hành động).

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Tin cậy cấp theo từng hành động, dựa trên thành tích đã ghi | *Lời kể*, ví dụ minh họa, không số; việc "chấm mọi đề xuất rồi đưa kết quả về" là kế hoạch, chưa làm | G9, G10, G11 | Sửa | tropero cấp quyền theo nhóm tool (D9, D10), thô hơn một hành động; ở G11 "nguồn được duyệt trước cho repo" là cờ tĩnh. Giữ cờ tĩnh ở 1.0, nhưng ghi sổ cái kết quả (người chấp nhận hay từ chối) theo loại hành động và nguồn để cờ có dữ liệu. Không làm cơ chế tự thăng bậc: nguồn chưa chứng minh nó chạy |
| Hộp việc theo "ai làm tiếp", kèm bản tin định kỳ | Ví dụ minh họa; không có số giờ trực tiết kiệm | G7 (`tropero inbox`), G12 | Lấy một phần | Thứ đáng đo là số mục đến tay người, không phải số mục agent xử lý. Inbox thêm vùng "đã xử lý không cần người" (dạng đếm) và "đang làm". Mỗi mục cần người mang sẵn lệnh tiếp theo (`tropero answer …`). Bản tin định kỳ chưa cần ở 1.0 |
| Kiểm tra định kỳ chính hệ thống: run kẹt hoặc hỏng thì thử khắc phục, không được thì gọi người | *Lời kể*; nguồn không nêu "khắc phục" gồm gì | G6 | Bỏ phần tự khắc phục | G6 đã có `lost`/`unknown`, đối soát và thang leo; ý "im lặng là lỗi" đã có. Meta điều tra chỉ đọc nên thử lại rẻ; worker tropero sửa file nên thử lại có thể làm đôi việc, khớp với quyết định không tự khởi động lại |
| Người sửa agent thì mục mở lại ngay và sửa đó vào bộ nhớ nhóm; mục nhớ có chấm điểm, tự thăng hoặc hết hạn | *Lời kể* (ví dụ hai đồng nghiệp), không số | không áp | Bỏ | D12: agent sống một nhiệm vụ, ROADMAP không có bộ nhớ xuyên nhiệm vụ. Phần "mở lại ngay" đã có (`resume_agent`, `steer`) |

Log mọi lần chạy để xem và tiếp tục giữa chừng: đã có (G5 `resume_agent`, G8 `read_staff_transcript`).

**Anti-pattern tropero đang hoặc sắp mắc:** gần nhất là G11: cờ "duyệt trước" tĩnh theo (nguồn, repo) sẽ thành quyền vĩnh viễn nếu không ghi kết quả.
**Không đọc được / thiếu:** không có số đo hiệu quả.

#### Software Factories: Escape from Trash Mountain, Steve Yegge, Gas Town

<https://ai.engineer/talks/SRhXgeNluIk-software-factories-escape-from-trash-mountain>

**Tóm tắt:** Yegge kể về chuỗi orchestrator ông đã xây (vibecoder, vc, Gas Town, Wheelhouse) và Wheelhouse chạy cho game Wyvern; ông nói đã đốt bỏ và viết lại khoảng mỗi hai tháng. Ông vận hành khoảng 50 agent trên 22 tài khoản Claude Max và chi khoảng 5.000 USD mỗi tháng cho suy luận. Toàn bộ là lời kể một người dùng, không số đo đối chứng.

**Cách làm đáng nhớ:** đừng dựng máy móc để làm LLM "thông minh hơn" (ví dụ code review), model mới sẽ nuốt nó, thứ đáng giữ là theo dõi việc (Beads); lớp cơ khí (merge queue, CI, review, loop) tự dựng; phiên mới cần hồ sơ (ai giữ vai trước, handoff gần nhất, việc hiện tại, chỗ tra chính sách); phải có người được giao xóa hoặc nén chỉ thị cũ, không thì agent ghi mọi lời ông nói thành luật.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Hồ sơ cho phiên kế nhiệm | *Lời kể*: phiên có hồ sơ "đỡ tốn token kiểm tra môi trường", không số | G7 (phiên kế nhiệm), G6 (D29), G8 | Lấy | Dùng làm checklist nội dung handoff của phiên kế nhiệm và của tin gửi lại sau nén. Mức tiết kiệm chưa được đo |
| Luật chồng luật (over-fencing) | *Lời kể*: còn khoảng 2.000 task mở, 20 agent, nhưng mọi task đều vi phạm một luật, và "nothing ever happened" | G8 (ghi chú theo vai), G7 (playbook) | Sửa | Thứ bền qua nhiều task phải có chủ và quy tắc "ruling mới thay ruling cũ". Thêm tín hiệu "cây còn việc mở, không agent chạy, không câu hỏi chờ" vào inbox |
| Một ghế duyệt duy nhất | *Lời kể*: việc ứ ở "security desk" dù cùng một model | G9 (`integrate_branch` tuần tự) | Sửa | Hàng tuần tự đã có. Ghế duyệt nên là gate chạy bằng code, không phải một agent reviewer, và nên ghi thời gian chờ |
| Đọc suy luận riêng của agent | *Ca cụ thể* kể lại hai lần: ghi chú riêng lộ việc agent hiểu sai lời ông; log hoàn thành việc không thấy | G8 (`read_staff_transcript`) | Lấy | Ủng hộ kế hoạch có sẵn: giám sát phải đọc được transcript, không chỉ trạng thái sổ cái |

Đã có, không lặp: trần chi phí ngoài vòng agent (việc factory tự xin thêm tài khoản củng cố rằng trần không được để agent chỉnh); merge queue.

**Anti-pattern tropero đang hoặc sắp mắc:** chưa thấy ở hiện tại. Sắp mắc: G8 ghi chú theo vai dạng chỉ-thêm, không ai dọn; G9 hàng tích hợp qua một ghế duy nhất.
**Không đọc được / thiếu:** kiến trúc Wheelhouse chỉ có trong ảnh slide; không có số đo hiệu quả của hồ sơ kế nhiệm.

#### Your Agent Doesn't Need an LLM for Every Decision, Raymond Weitekamp, OpenProse

<https://ai.engineer/talks/hFNbPmzzcEs-your-agent-doesnt-need-llm-every-decision>

**Tóm tắt:** Diễn giả đề xuất "Recursive Decision Models": gốc của ứng dụng là một bộ phân loại nhanh chọn trong các lựa chọn do code liệt kê, còn gọi LLM hay agent chỉ là một lựa chọn trong số đó. Minh họa bằng demo (Doom, Factorio, nhà thông minh, đổi workspace bằng giọng nói) và quảng bá dự án của chính diễn giả. Gần như không nói gì về agent lập trình.

**Cách làm đáng nhớ:** code giữ toàn bộ state và cắt một lát riêng cho mỗi câu hỏi; một lựa chọn có thể là "hỏi câu hẹp hơn" với giới hạn độ sâu do code ép; chạy nhiều phán đoán song song nhưng một "arbiter" quyết định đề xuất nào được ghi vào state.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Code dựng lát state theo từng câu hỏi (Doom: lát cục bộ cho điều khiển, lát bản đồ cho khám phá) | Demo, *lời kể*; không số | G6 (D29), G7 (phiên kế nhiệm) | Sửa | Nguồn không nói về handoff; đây là suy ra. Nội dung tin gửi lại (D29) và bàn giao cho phiên kế nhiệm (G7) nên do code dựng từ sổ cái (ticket, `result:<agent>#<n>`, files), không để agent sắp bị đổi phiên tự tóm tắt. `read_evidence` và `attach_handoff` đã làm một phần |
| Dùng bộ phân loại để nén context, cho phép hay chặn tool call, chọn model | *Lời kể* ("trong 24 giờ" đã có người dùng); không số | G6, G7 | Bỏ | Ngưỡng context (D29), allowlist 5 nhóm và model override là quyết định xác định trong code, có chủ đích. Cổng xác suất cho tool call không hợp với agent không người trực (D9) và không có bằng chứng nó đáng tin hơn allowlist |
| Chuyển quyết định lặp lại sang mô hình nhỏ nhất khi "đủ tin" | Demo (khoảng 45 ms theo diễn giả, nhận vài âm lặp lại); không số cho tác vụ lập trình | G7 (model override) | Bỏ (để sau) | Không có dữ liệu cho agent lập trình. Việc chọn model nên do Lead hoặc người quyết; nếu muốn có số liệu sau này, sổ cái chỉ cần ghi model và kết quả của người kiểm (suy ra) |

Arbiter cho ghi đồng thời: tropero đã giải bằng fencing `ticket` và outbox; arbiter là phán đoán xác suất, không thay được khóa xác định.

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy.
**Không đọc được / thiếu:** không có; slide chỉ lướt.

### 6.2 Nhà máy phần mềm, cổng chất lượng và chú ý của người

#### 12 Rules for a Software Factory That Doesn't Ship Slop, Dex Horthy, Factory

<https://ai.engineer/talks/-NFMsM2y0Vk-12-rules-software-factory-that-doesnt-ship>

**Tóm tắt:** Horthy coi nhà máy phần mềm là "kỹ nghệ tốt đã chuẩn hóa", chia thành lực đẩy tới (cái gì khởi động việc) và lực đẩy ngược (phản hồi agent tự xử trước khi người xem). Ông dùng Slop Code Bench (điểm tốt nhất khoảng 15–16%, số của ông) để nói agent không giữ chất lượng mã qua các yêu cầu nối tiếp. Bài không liệt kê đủ 12 luật: slide chỉ đánh số 1 (loops) và 2 (know your enemy), phần còn lại nằm trong lời nói không đánh số, nên không gọi chúng là "12 luật". Nghiên cứu "30% PR merge không review" không nêu mẫu nên không dùng.

**Cách làm đáng nhớ:** tự khởi động việc từ yêu cầu và sự cố; phản hồi từ CI, linter, agent review quay lại agent trước khi người xem; mức lập kế hoạch theo "expected pain" (xác suất phải đổi nhân độ khó đổi: schema DB đáng bàn, màu nút thì không); lỗi review lặp lại thì thành lint rule; người vẫn duyệt kế hoạch, thiết kế, kết quả, mức theo rủi ro.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Gate không chỉ chạy test | *Số đo* của diễn giả: benchmark 200 luật; *ca kể*: Claude và GLM viết Python kiểu cũ | G9 (`gates`) | Sửa | Gate là lệnh của repo, tropero không đóng gói luật. Lỗi gate trả tác giả (`needs_update`) kèm câu sửa được. Tài liệu mẫu nên có gate chất lượng, vì "test pass" chính là mục tiêu agent tối ưu |
| Expected pain quyết mức duyệt trước khi build | *Ý kiến*; các số 50%/10%/0% là minh họa giả định | G7 (prompt Lead, playbook) | Sửa | Chỉ buộc `await_owner` hoặc duyệt hợp đồng trước dispatch với quyết định khó đảo ngược (schema, giao diện công khai). Việc nhỏ chạy thẳng. Hiện luật "freeze contract" áp đều cho mọi việc |
| Truy ngược từ mã tới quyết định | *Ý kiến*, không số | G9 | Sửa | `integrate_branch` ghi tham chiếu `result:<agent>#<n>` vào commit (trailer). Worktree bị xóa nhưng bằng chứng được giữ |
| Review chuyển lên kế hoạch và kết quả | *Ý kiến*; skill `show me` khoảng 40.000 lượt cài (lời Horthy) | G7 (inbox), G12 | Lấy | Mục inbox = kế hoạch + kết quả + tham chiếu bằng chứng (bảng, mockup), không phải diff thô |
| Sự cố và yêu cầu vào thẳng nhà máy | *Ý kiến*, minh họa: on-call mở PR thay vì gửi stack trace | G11 | Sửa | Mục vào hàng người nên kèm nhánh đề xuất sửa và kết quả gate, không chỉ sự kiện thô. Giữ quy tắc "nguồn chưa duyệt vào hàng người" |

Đã có, không lặp: phản hồi ngược (gates, người kiểm phiên mới); việc dán kết quả qua lại giữa agent (`result:` ref và `attach_handoff`).

**Anti-pattern tropero đang hoặc sắp mắc:** G9 `gates` mà chỉ chạy test thì đúng loại mục tiêu hẹp Horthy cảnh báo. Luật "freeze contract" áp đều cho mọi việc, chưa theo expected pain.
**Không đọc được / thiếu:** không có 12 luật được đánh số; nghiên cứu "30% PR không review" không nêu mẫu.

#### Stop Building Software Factories, Justin McCarthy, Diffusion

<https://ai.engineer/talks/1S4hx3wgvBE-stop-building-software-factories>

**Tóm tắt:** McCarthy bảo đừng công nghiệp hóa khi chưa biết mình muốn gì. Ông khuyên xây nhà máy "brownfield" cho sản phẩm đã có khách: giữ các "promise" (hành vi, chi phí, bảo mật) bằng vòng lặp có phản hồi, chạy liên tục. Nửa sau là "demand factory" (bán hàng, dòng sản phẩm), không liên quan tropero. Không có số đo; ông ước khoảng một tuần để dựng nhà máy đầu tiên.

**Cách làm đáng nhớ:** phân biệt chế độ khám phá với giữ lời hứa, chỉ công nghiệp hóa loại sau; vòng lặp phải có đường phản hồi (vòng chỉ nhận lại patch cuối thì khuếch đại nhiễu); giao "giống như cũ nhưng nhanh hơn, rẻ hơn, an toàn hơn", thứ làm tăng hóa đơn cần người quyết; sau mỗi nâng cấp model, thử bỏ máy móc.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Phản hồi gate đủ chiều, thêm kết quả "cần người" | *Ý kiến* và slide, không số | G9 (`gates`, `needs_update`) | Sửa | Kết quả gate trả tác giả nên có hành vi, chi phí chạy, bảo mật. Thêm kết quả thứ ba "đánh đổi cần người quyết" đi vào inbox, không chỉ qua hoặc trượt |
| Rà bỏ máy móc sau nâng cấp model | *Lời kể*; Yegge và Ronacher nói cùng ý (đốt viết lại, một plugin không còn cần); không số | G7 (playbook là skill), mọi phase | Lấy (có giới hạn) | Chỉ áp cho cơ chế điều hướng hành vi (nhắc B14, playbook, đoạn prompt Lead). Không áp cho bất biến giao thức (fencing, outbox, cổng hoàn tất). Lloyd cho cách kiểm: phát lại có và không skill, so hai bản |
| Tự khởi động chỉ khi có định nghĩa "giống" chạy được | *Ý kiến* | G11 | Sửa | Điều kiện "nguồn duyệt trước cho repo" nên đòi repo đã cấu hình `gates`. Việc khám phá, không có kiểm chứng, vào hàng người |

Đã có, không lặp: vòng liên tục 24/7 cần trần chi phí theo nguồn (G11).

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy. Rủi ro nhẹ: playbook G7 bị cứng hóa thành mã quá sớm, và gate chỉ có qua hoặc trượt.
**Không đọc được / thiếu:** phần "kỹ thuật brownfield" nằm sau mã QR, không có trong bản chữ.

#### Engineer Your Coding Agents Like Any Other System, Zach Lloyd, Warp

<https://ai.engineer/talks/0LeT996Hz3E-engineer-your-coding-agents-like-any-other>

**Tóm tắt:** Lloyd định nghĩa nhà máy là hệ thống định nghĩa bằng mã, một vòng kín để đo và cải thiện agent cloud (chất lượng, chi phí, thông lượng). Slide cho thấy cây định nghĩa gồm `agents/`, `automations/`, `runners/`, `skills/`, `webhooks/`, `scorers/`, `benchmarks/`, `factory.yaml`. Ông nói Warp đã tăng thông lượng và giảm chi phí nhưng không nêu mức.

**Cách làm đáng nhớ:** khai báo kiểu Terraform để rẽ nhánh và rollback; ghi lại mọi hội thoại và artifact; online eval (agent khác chấm điểm phiên theo một chiều, ví dụ test thừa) rồi một diagnosis agent tìm mẫu và mở PR vào định nghĩa; phát lại cùng tập tác vụ thật qua model, harness hoặc cấu hình khác, xem chất lượng so với chi phí.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Phiên bản định nghĩa trong sổ cái | *Ý kiến* và cấu trúc slide, không số | G6, G7 | Lấy | Mỗi lần giao việc và mỗi thế hệ ghi hash định nghĩa agent (prompt, allowlist, model, room) nếu chưa có. Rẻ, và là điều kiện để mọi so sánh sau có nghĩa |
| Chỉ số vận hành | *Lời kể*, chỉ nêu tên metric: cycle time, thông lượng, chi phí, số lần người can thiệp mỗi PR | G7 (inbox), G12 (soak) | Lấy | Đếm số lần người can thiệp trên mỗi cây hoặc nhánh (answer, steer, nhắc, `needs_update`), thời gian và chi phí mỗi cây. Sổ cái đã có dữ liệu thô |
| Giữ transcript và artifact | *Ý kiến* | G8, G9 | Sửa | Agent bị archive sau khi kết quả được xác nhận, nên cần kiểm transcript còn đọc được không. Nguồn không nêu, và "evidence retention" của G9 chỉ nói bằng chứng |
| Online eval, agent tự đề xuất sửa định nghĩa | Một ví dụ (test thừa), rubric không nêu | G12 trở đi | Bỏ (hoãn) | Ngoài phạm vi lớp điều phối 1.0. Không để agent tự sửa định nghĩa hay allowlist của chính nó; chỉ đề xuất qua người duyệt |
| Phát lại tác vụ thật | *Ý kiến*, biểu đồ mẫu, tập tác vụ không nêu | G9 (`ProjectAssignment`), G12 | Sửa | Chỉ lưu đủ để phát lại được (prompt, hợp đồng, commit gốc, hash định nghĩa). Chưa xây runner. Đây là cách kiểm việc "bỏ máy móc" của McCarthy |

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy chắc chắn. Rủi ro: sổ cái không ghi định nghĩa dùng cho từng lần chạy, và transcript mất sau archive.
**Không đọc được / thiếu:** không có mức tăng thông lượng hay giảm chi phí; rubric eval và tập benchmark không nêu.

#### All Code Is Slop (Except Mine), Lauren Tan, SpaceXSI

<https://ai.engineer/talks/O_zcc6Xl12g-all-code-is-slop-except-mine>

**Tóm tắt:** Tan (nhóm Grok Bot) nói chị đã ship 3.000 PR lên production trong một tháng, nhiều cái lúc ngủ, sau 6 tháng chuẩn bị; cả nhóm ship 11.000 PR mỗi tháng, khoảng 227 người đóng góp trong tháng 10, tỉ lệ revert khoảng 0,5%. Đây là số của chị, chỉ đếm revert nên lỗi sửa tiếp bằng PR sau không tính (chú thích của bài). Luận điểm: "tin tưởng" là đầu tư vào môi trường theo kim tự tháp ngược (mã, API và static analysis rộng nhất, rồi verification, prose nhỏ nhất).

**Cách làm đáng nhớ:** mỗi lần sửa agent, biến thành kiểm tra xác định (lint, kiến trúc, API), không thêm dòng vào rules hay AGENTS.md; thông báo lint nêu nguyên nhân gốc để dẫn agent đúng lúc nó vi phạm; dọn mẫu xấu cũ vì agent sẽ sao chép; cho agent chạy app thật, review bằng video, screenshot, sơ đồ trạng thái; thứ tự lint, dọn, xác minh, rồi mới tự động hóa vòng ngoài.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Prose là lớp yếu nhất, nên "contract first" thành cơ chế | *Ý kiến* của một nhóm | G6 (khoảng trống đã ghi) | Sửa | D22 và D27 đã biến một phần thành điều kiện của tool (`acceptance` bắt buộc, làn chồng bị từ chối), nhưng chỗ nối giữa các làn vẫn là một dòng prompt, và "tệp nối chung" hoãn tới G9. Điều kiện thêm: khai nhiều làn thì phải có đường dẫn hợp đồng, loại nó khỏi mọi `writes`, ghi hash lúc giao. Cùng hướng với 100x (mục 5.2) |
| Lỗi tool là hướng dẫn | *Lời kể*: chẩn đoán lint dẫn agent về nguyên nhân gốc | G6 (cổng hoàn tất, làn chồng, ticket cũ), G7 | Lấy | Mỗi từ chối nêu lý do, con nào chưa xong, việc làm tiếp theo. Có test kiểm câu chữ. Cùng hướng với `finishRun` của 100x |
| Ngân sách cho verification | *Lời kể lại*: Cindy Sridharan khoảng 70% token hằng ngày cho verification, 20–30% cho tạo; Tan nói "đúng với tôi", không đo | G6 (ngân sách token), G7 (trần theo cây) | Sửa | Gắn nhãn "làm" và "kiểm" trong sổ cái. Đừng đặt trần như thể kiểm là phần phụ, kẻo ngưỡng cứng chặn đúng bước người kiểm |
| Bằng chứng là artifact | *Lời kể*: review thu lại thành xem video, screenshot, sơ đồ trạng thái | G9, G12 (trang duyệt) | Sửa | Bằng chứng nên cho đính tệp ảnh hoặc video mà trang duyệt mở được. Nguồn không nêu định dạng, và chưa rõ tropero hiện hỗ trợ gì |
| Điều kiện tự tích hợp | *Số của chị*: 11.000 PR, khoảng 0,5% revert, chưa tính sửa tiếp | G9 (`integrate_branch`) | Sửa | Chỉ cho tự tích hợp khi gate pass và có artifact. Theo dõi cả revert lẫn "sửa lại trong N ngày". Đừng nhân bản vòng (best of N, hội đồng model) trước khi biết tỉ lệ qua gate của một vòng đơn |

**Anti-pattern tropero đang hoặc sắp mắc:** chỗ nối giữa các làn vẫn chỉ là dòng prompt (D22 và D27 đã cứng hóa phần còn lại), đúng lớp prose mà Tan gọi là yếu. Nhân bản best of N hay hội đồng model ở G7 trước khi đo tỉ lệ qua gate của một vòng đơn thì chỉ nhân chi phí token.
**Không đọc được / thiếu:** chi tiết TLA+, Lean, Bombadil chỉ ở mức mô tả; không có chi phí token mỗi PR.

#### How to Ship Millions of Lines of Agent-Written Code, Jarred Sumner, Anthropic

<https://ai.engineer/talks/TvsF67C2F54-ship-millions-lines-agent-written-code>

**Tóm tắt:** Theo Sumner, ông đã merge một PR vài triệu dòng thêm trình biên dịch ahead-of-time vào Bun, viết lại 5 lần trong hơn một tháng. Luận điểm: cách làm do cách kiểm chứng quyết định. Ông dựa vào các bộ test có từ trước dự án (Bun, WebKit, Test262, test của Claude Code), thứ agent không sửa được. Mọi số liệu là của diễn giả.

**Cách làm đáng nhớ:** không chuyển bộ test sang ngôn ngữ khác (ông bỏ ý định viết lại Claude Code bằng Rust vì phải viết lại test TypeScript, và test viết lại thì không còn tin được); chạy cùng một ứng dụng ba cách (JIT, AOT, bỏ kiểu) rồi so hành vi; giai đoạn viết hàng loạt chỉ build một lần cho cả mớ (bản 3: 140 agent cùng viết) rồi từng agent sửa lỗi; đo lại liên tục bằng bảng điểm hằng giờ trên Slack; agent hay tự bịa luật và đánh giá thấp mình.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Oracle mà bên bị kiểm không sửa được; gate phải chứng minh nó đỏ được | *Ca cụ thể* (không chuyển test Claude Code) và *lời kể* ("test có trước dự án nên agent không đụng được"); "dễ tự lừa rằng test bắt lỗi" là ý kiến | G9 | Sửa | `gates` chạy trên đúng commit, nhưng `writes` của làn thường gồm thư mục test nên gate xanh có thể do worker tự sửa test. Thêm `protectedPaths` (test, cấu hình gate) lấy từ nhánh gốc; diff chạm vào đó thì gate không được tính và việc vào `tropero inbox`. Mỗi gate kèm một commit mẫu hỏng phải làm nó đỏ. Synthesis.md mục 6 đã có ý "nhánh sửa file test hoặc file cổng thì bị gắn cờ" và "lệnh cổng lấy từ nhánh đích", chưa thấy ở ROADMAP G9; bốn nguồn độc lập trong file này mô tả cùng một lỗ (Sumner, Johnson, Agrawal, 100x) |
| Loại bản theo số đo ngoài pass hay fail | *Ca cụ thể*, số của diễn giả: bản 4 build khoảng 50 giây so với 10–20 giây trước; bản 900.000 dòng; luật `archive` báo nhầm; cả ba lần đều viết lại | G9 | Sửa | Gate nên có ngưỡng số (thời gian chạy, số dòng đổi) ghi vào bằng chứng và so với nhánh gốc, không chỉ mã thoát |
| Sub-agent sống lâu thay workflow | *Lời kể*: giữ code trong context nên ít lãng phí; không số | G6 | Bỏ làm mặc định | Mâu thuẫn D12. Nhu cầu "agent đã biết vùng này làm tiếp" đã có `resume_agent` (D21); thêm một dòng vào prompt Lead và giữ ngưỡng context của D29 (`resume_agent` bị từ chối trên phiên quá ngưỡng) |
| So cùng kịch bản trên hai bản cài đặt | *Số* (slide): 62.858 test khớp JIT, 11 khác | G12 | Sửa | Chạy một kịch bản trên host giả và Paseo thật, chỉ so bất biến (mỗi kết quả giao đúng một lần, ticket cũ bị từ chối), không so từng dấu vết vì agent thật không tất định. Ca hợp đồng host đã có |
| Ước lượng của agent hay sai | *Lời kể*, không số | G7 | Sửa | Một dòng trong playbook hoặc prompt Lead: báo cáo "không đáng làm" hay "đã đạt" phải kèm số đo hoặc lệnh đã chạy, nếu không thì hỏi lại |

**Anti-pattern tropero đang hoặc sắp mắc:** G9 `gates` cộng `writes` của làn cho phép sửa thư mục test, mà cổng hiện chỉ có mã thoát. Kênh `files` và `attach_handoff` không thấy trần số lượng hay cỡ tài liệu agent tự viết (ví dụ 1.500 file Markdown làm người duyệt ngợp).
**Không đọc được / thiếu:** số 62.858 và 11 lấy từ slide; workload đo "bộ nhớ một phần tư, khởi động nhanh gấp 2" không nêu.

#### 40x More Merged PRs With 2.7x the Engineers, Walden Yan, Cognition

<https://ai.engineer/talks/U92J5mCDLMc-40x-more-merged-prs-2-7x-engineers>

**Tóm tắt:** Yan nói số PR merge tăng 40 lần trong khoảng một năm khi số kỹ sư tăng 2,7 lần. Đó là số của ông; biểu đồ chỉ đo số PR, không đo cỡ hay chất lượng. "Không kém trước" và "hơn 10 lần mỗi kỹ sư" là lời ông, còn "khoảng 15 lần" do bài viết tự chia. Phần dùng được là chuyển từ giao "việc" sang giao "job" có chỉ số đo được, với hai ca: tinh chỉnh tokens mỗi phút trên GPU mới (khoảng 1 tuần) và giữ app Android ngang iOS (44 ngày).

**Cách làm đáng nhớ:** mặc định tự lái từ báo lỗi đến merge, leo lên người khi cần phán đoán; môi trường test nằm trọn trong một VM, dựng lại từ đầu mỗi giờ; cho agent một chỉ số (P99, tokens mỗi phút, độ lệch pixel so với iOS) và để chạy liên tục; bằng chứng gửi người bằng bản ghi hình.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Job = mục tiêu + chỉ số + móc kích hoạt, chạy qua nhiều phiên | *Ca cụ thể*, *lời kể*: nhiều ngày không có tin của người, có ngày khoảng 40–50 PR; chi phí và tỉ lệ làm lại không nêu | G9, G11 | Sửa | `ProjectAssignment` thêm `goal` và `metric` (lệnh in ra số, tropero tự chạy như gate). Mỗi chu kỳ Manager giao một việc cho agent dùng một lần (giữ D12), kích hoạt bằng trigger G11 hoặc lịch. Nguồn ủng hộ mô hình nhiều phiên |
| Người duyệt ở một quyết định cụ thể | *Lời kể*: agent chọn chiến lược mạnh nhất (khoảng 8–9 ý tưởng trong khoảng 1 tuần) rồi gửi kỹ sư duyệt cuối; không nêu tỉ lệ bị từ chối | G7 | Sửa | Thang D19 đã có. Thiếu là hình dạng mục trong `tropero inbox`: đề xuất + phương án + tham chiếu `result:`, trả lời một từ thay vì câu hỏi mở |
| Dựng lại môi trường sạch mỗi giờ | *Lời kể*; phần áp vào tropero là suy ra | G9 | Sửa | Trước khi trả `needs_update`, chạy gate một lần trên commit gốc; lỗi có sẵn ở gốc thì không đổ cho ứng viên |
| Agent đọc bản ghi tìm lãng phí | *Lời kể*, số nhỏ chưa kiểm (bớt khoảng 1 phút CI; bắt thêm khoảng 20% lỗi trước AI review) | G7 | Sửa nhẹ | `tropero stats` thêm bộ đếm của chính điều phối (lần nhắc B14, câu hỏi leo thang, `failed` chưa kiểm chứng, gate đỏ) để chỉnh prompt bằng số. Không dựng agent phân tích tự động |
| Video bằng chứng để khỏi mở IDE | *Ca cụ thể* | G12 | Bỏ phần quay video | tropero không có nhóm tool GUI (D10). Giữ yêu cầu trang duyệt hiển thị đầu ra gate và `result:` |

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy cái đang mắc. Hai khoảng trống: `ProjectAssignment` (G9) chưa có mục tiêu và chỉ số; `tropero inbox` chưa có dạng "ứng viên cần duyệt". Chuyện pod và vai kỹ sư: không áp.
**Không đọc được / thiếu:** không có.

#### How 21 People Built a $100M+ Agent Company, Quinn Slack, Amp

<https://ai.engineer/talks/Xyb1Bn_L2U4-21-people-built-100m-agent-company>

**Tóm tắt:** Chủ yếu là chuyện tổ chức (spin-out 21 người, không PM, một cuộc họp mỗi tuần, tự dựng CRM). ARR trên 100 triệu USD và "hiệu quả gấp 40–50 lần" là lời Slack, đầu vào phép tính không nêu. Chỉ một phần nhỏ chạm điều phối: đẩy thay đổi nhỏ có theo dõi và chạy hệ thống bóng.

**Cách làm đáng nhớ:** chia thay đổi lớn thành nhiều lần đẩy nhỏ (đẩy log trước để kiểm giả định; đẩy một bước rồi cho agent theo dõi một giờ trước bước kế; chạy hệ mới song song hệ cũ và so kết quả); agent tự chứng minh bằng việc người không kiên nhẫn làm (chụp từng khung hình UI để so, làm nhiều biến thể trong một lượt).

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Hệ thống bóng: cùng đầu vào cho bản cũ và mới, so đầu ra | *Lời kể*, không số kết quả | G7, G9 | Sửa | Năm mẫu playbook đã ghi chưa có mẫu cho viết lại hay di chuyển. Thêm: worker cài bản mới, người kiểm ở phiên mới (nhận `result:`) viết lệnh so hai bản, lệnh đó thành gate G9. Chỉ dùng được khi đầu vào phát lại được |
| Đẩy nhỏ và cửa sổ theo dõi sau mỗi bước | *Lời kể* | G9 | Sửa một phần, bỏ một phần | Theo dõi production một giờ nằm ngoài tầm tropero: bỏ. Giữ ý "kiểm lại sau mỗi lần tích hợp": gates chạy lại trên đầu nhánh gốc mới sau mỗi `integrate_branch`, vốn nằm trong điều kiện G9 |
| Một lỗi thì quét log tìm các ca cùng chữ ký | Con số 17 chỉ là ví dụ minh họa; phần áp vào tropero là suy ra | G6 | Sửa | Khi host khởi động lại, nhiều agent cùng `lost`. Đối soát G6 nên gom cảnh báo cùng chữ ký (cùng định nghĩa, cùng khoảng thời gian) thành một mục trên thang, thay vì N cảnh báo rời |

Không áp: cổ phần, không PM, CRM tự dựng, dictation, bỏ review PR (tropero giữ hàng đợi merge và gate).

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy.
**Không đọc được / thiếu:** nguồn không nêu số đo nào cho tác dụng của các kiểm tra này.

#### How I cloned Adobe with AI, Brandon Thomas, ArtCraft

<https://ai.engineer/talks/UCL4K36SHp0-i-cloned-adobe-ai>

**Tóm tắt:** Thomas kể nhóm dựng bản gần Photoshop mã nguồn mở trong khoảng 24 giờ, tách GUI khỏi logic để điều khiển bằng GUI, CLI và MCP. Độ phủ tính năng tăng từ 50% lên hơn 60% theo ước tính của nhóm; "khởi động nhanh gấp 10 lần Photoshop" không nêu điều kiện đo. Phần liên quan: mức tự chủ theo loại thay đổi, CI quá tải, và Autocraft (chưa phát hành). Phần lớn còn lại là chuyện sản phẩm cộng đồng, không áp.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Bậc tự chủ theo loại thay đổi (người dẫn backend, migration schema, thiết kế API; agent tự do trên app desktop và game) | *Ý kiến*, không số liệu hay sự cố | G9 | Sửa | Khai trong `ProjectAssignment` danh sách `humanGatedPaths` (migration, lược đồ, API công khai, cấu hình gate; dùng chung cơ chế với `protectedPaths` ở Sumner). `git diff --name-only` của G9 chạm vào thì `integrate_branch` chuyển một mục vào `tropero inbox`; còn lại tích hợp khi gates đạt. Phân theo đường dẫn thì tất định, phân theo "loại sản phẩm" thì không |
| CI và gate thành nút cổ chai khi khối lượng tăng | *Lời kể* một câu ("CI quá tải", tự dựng CI); cùng ý với Sumner (build 50 giây), hai giai thoại độc lập | G9 | Sửa | Hàng đợi merge nối đuôi cộng best of N nhân tải gate. Ghi thời gian chạy từng gate vào sổ cái, đặt trần số gate chạy đồng thời, chạy gate rẻ trước, hiện độ dài hàng chờ gate trong `tropero stats` |
| Quyết định của nhà máy làm dữ liệu eval và post-training | Kế hoạch chưa phát hành; tiêu chí chấm không nêu | không áp | Bỏ | Post-training ngoài phạm vi tropero; sổ cái đã ghi giao việc, trả lời, kết quả |

**Anti-pattern tropero đang hoặc sắp mắc:** G9 hiện coi mọi đường dẫn như nhau (không bậc duyệt theo đường dẫn), và hàng đợi gate chưa có trần đồng thời hay phép đo thời gian.
**Không đọc được / thiếu:** không có.

### 6.3 Kiểm chứng, đánh giá và kiểm soát quyền

#### Post-Training Gemini 4 for Real Engineering Work, Melvin Johnson, Google DeepMind

<https://ai.engineer/talks/fTHByDwTxGM-post-training-gemini-4-real-engineering-work>

**Tóm tắt:** Trưởng nhóm post-training Gemini mô tả cách chấm và huấn luyện agent lập trình: rubric rút từ commit thật, bộ chấm trong sandbox với test giữ kín, chấm cả diff, phát hiện gian lận từ hành động. Ông cũng nói về việc giảm "bịa" trong báo cáo hoàn tất. Số liệu do diễn giả đưa ra, từ eval nội bộ chưa kiểm chứng. Phần dùng được là các kiểu gian lận của agent và cách đối chiếu lời báo cáo với hồ sơ hành động.

**Cách làm đáng nhớ:** bộ chấm chạy trong sandbox riêng, bỏ lịch sử git và remote, test giữ kín tới khi agent nộp, chấm đúng bản đã nộp; chấm toàn bộ diff (độ đúng, chất lượng, phạm vi thay đổi) chứ không chỉ kết quả test; phát hiện gian lận từ hành động quan sát được, không từ "suy nghĩ" của model; mỗi tuyên bố hoàn tất phải khớp hồ sơ hành động ("tests passed" cần một lần chạy thành công); báo cáo tiến độ một phần trung thực nên được thưởng.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Đối chiếu tuyên bố trong báo cáo với hồ sơ hành động | *Số đo* của diễn giả: tỉ lệ bịa trên một eval nội bộ khó 8% xuống khoảng 3% rồi khoảng 1,5%, mục tiêu 0; eval không được mô tả. Các kiểu bịa là lời kể | G6 (cổng hoàn tất, B14), G9 | Sửa | tropero không huấn luyện nên không lọc dữ liệu; nguồn không nói cách làm lúc chạy, đây là suy ra. Ít nhất `report_result` bị đánh dấu "chưa đối chiếu" như B14; báo cáo nói "đã sửa X" thì X phải có trong diff. Rút ra chắc chắn: ngay model đầu bảng vẫn bịa vài phần trăm, nên "tests passed" của worker phải coi như chưa kiểm |
| Test và lệnh kiểm nằm phía bộ chấm; một agent "tuyên bố xong, thấy test rồi nộp lại" | *Ca cụ thể* kể lại, không tần suất | G9 `gates` | Sửa | Gate chạy trên đúng commit đã nộp (đã có trong G9). Cần thêm: lệnh gate và file cấu hình test hay CI không nằm trong thứ worker được sửa; diff chạm vào đó thì bị từ chối hoặc gắn cờ (synthesis.md mục 6 đã có ý này). Không cần "giấu" test, vì tropero không phải sandbox |
| Chấm bằng rubric (edge case, vệ sinh code, ràng buộc cách kiểm chứng) và chấm cả phạm vi diff | Mô tả quy trình huấn luyện; không đo hiệu quả rubric so với pass hay fail | G7 (worker+checker) | Sửa | Chỉ lấy phần dùng cho người kiểm: nhận danh sách tiêu chí rút từ hợp đồng và đọc diff. Bỏ phần thưởng RL. G9 chỉ bắt file ngoài làn (`git diff --name-only`); thay đổi thừa trong làn chỉ người kiểm thấy |
| Báo cáo tiến độ một phần: đã đổi gì, đã kiểm gì, kẹt ở đâu | *Ý kiến*: mục tiêu huấn luyện, không số | G7 (prompt Lead, mẫu báo cáo) | Sửa | Mã hiện tại chỉ có `completed` hoặc `failed` (đã đọc `tools.ts`), nhưng D23 sẽ thêm `partial`, `not_done`, `criteria` kèm bằng chứng và `gaps`, nên mẫu "đã đổi gì, đã kiểm gì, kẹt ở đâu" đã có chỗ. Phần thêm: ô "đã kiểm" kèm lệnh và kết quả (xem Chin) |

**Anti-pattern tropero đang hoặc sắp mắc:** G9 `gates` nếu chỉ chạy lệnh trên commit rồi xem mã thoát thì worker vẫn làm xanh được bằng cách sửa test hay cấu hình. B14 mới đánh dấu "unverified" khi agent quên report, chưa đánh dấu khi report có tuyên bố không được hồ sơ hỗ trợ.
**Không đọc được / thiếu:** không có.

#### Your PR Says the Tests Passed. Prove It., Stephen Chin (Neo4j) và Cassandra Chin

<https://ai.engineer/talks/gbeuC0ud1p4-your-pr-says-tests-passed-prove-it>

**Tóm tắt:** Tracetoon viết mô tả PR từ vết các phiên agent trên nhiều lần chạy, kèm reviewer độc lập. Ca kiểm chứng: PR tuyên bố "test pass và chạy đủ kiểm tra", nhưng vết cho thấy `bun test` và type check chạy cùng lúc trong khi chúng phải chạy tuần tự. Bản sau dựng sẵn "neighborhood brief" (lý do, mã, kết quả kiểm, có nguồn) bằng đồ thị nhúng rồi đưa cho cả người viết lẫn reviewer. Số đo là PR Bench do chính nhóm xây, LLM chấm, kèm người kiểm độ chính xác.

**Cách làm đáng nhớ:** gom bằng chứng bằng truy vấn trước khi soạn (không tốn token model); reviewer kiểm hai chiều (câu nào thiếu bằng chứng, sự kiện nào có bằng chứng nhưng bị bỏ khỏi bản nháp); writer mạnh với vài reviewer rẻ; kết quả kiểm nêu rõ trên bản nộp nào.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| "Tests passed" cần lệnh, kết quả và phiên bản mã được kiểm; kiểm tra phải chạy tuần tự thì thứ tự cũng là bằng chứng | *Ca cụ thể*, không tần suất | G9 `gates` và bản ghi bằng chứng | Lấy | Bản ghi kết quả gate có commit sha, lệnh, mã thoát, giờ bắt đầu và kết thúc, thứ tự. Gate gồm nhiều lệnh thì tropero tự chạy tuần tự theo cấu hình. Cụ thể hơn dòng "claim không tính" hiện có |
| Người kiểm nhận cùng gói nguồn với người viết cộng bản nháp, kiểm hai chiều | *Số đo* của tác giả: PR Bench 74 lên 76 và 82 lên 86 trên thang 1–100; LLM chấm; phương sai không nêu | G7 (worker+checker) | Sửa | Lead prompt chỉ truyền tham chiếu kết quả (đã có), nhưng người kiểm chỉ đọc báo cáo của worker thì không kiểm được. Cần kèm nguồn (diff, commit, log gate). Giao hai loại phát hiện: tuyên bố không có bằng chứng, và bằng chứng bị bỏ sót. Mức tăng nhỏ |
| Writer mạnh, vài reviewer rẻ | *Lời kể*; không số riêng cho việc tách model; "writer rẻ thì chất lượng thấp hơn" không kèm số | G7 (model override, nhóm duyệt) | Sửa | Reviewer rẻ chỉ hợp lý khi được trao nguồn để đối chiếu. Đừng cứng hóa; để Lead chọn, sổ cái ghi model |
| Dựng gói bằng chứng bằng truy vấn, khoảng một nửa token | Số tự báo cáo so với quy trình trước của chính họ, không độc lập | G7 | Sửa | Đừng thêm CSDL đồ thị: sổ cái SQLite đã có quan hệ ticket, result, file. Lấy ý "gói bằng chứng do code join sẵn" để người kiểm khỏi tự lục log. `read_evidence` hiện đọc từng tham chiếu; gói join là phần mở rộng |
| Vòng sửa cuối "thêm ngữ cảnh" sinh lỗi mới | Nghi ngờ của tác giả, không đo | G7 | Sửa (yếu) | Giới hạn số vòng worker và người kiểm, và để bản sửa cuối qua người kiểm thêm một lần. Bằng chứng yếu, có thể bỏ |

**Anti-pattern tropero đang hoặc sắp mắc:** chưa thấy. Rủi ro nếu bản ghi gate của G9 chỉ có qua hoặc trượt, không kèm commit, lệnh và thứ tự: sẽ lặp lại đúng ca `bun test` cộng type check.
**Không đọc được / thiếu:** không có.

#### Your Spec Has Bugs. Catch Them Before Your Agent Codes., Rajath Mahendrappa Kotyal, AWS

<https://ai.engineer/talks/0EnLxIbAvYk-your-spec-has-bugs-catch-them-before>

**Tóm tắt:** Bộ phân tích đặc tả của Kiro chạy trước khi agent viết code. LLM làm rõ câu chữ; nếu còn nghi ngờ thì dịch sang SMT-LIB để bộ giải kiểm mâu thuẫn. Để lộ chỗ mơ hồ, nó dịch cùng một câu 7 hoặc 10 lần rồi gom theo tương đương logic. Câu hỏi cho người chia hai loại: xung đột và khoảng trống. Các số 20–40%, 60–90% và "gấp đôi lỗi hồi quy" trích từ "nghiên cứu công khai" không kèm định nghĩa hay mốc so sánh. Diễn giả tự nói bằng chứng cho hình thức hóa trong agent còn mỏng; không có số đo hiệu quả của Kiro. Phân vai theo lời ông: "The LLM translates, the solver checks and the human decides."

**Cách làm đáng nhớ:** kiểm đặc tả trước khi đưa cho agent, dùng một ca cụ thể (đơn đã nộp và hết hàng) để lộ xung đột giữa hai luật; phân biệt mơ hồ trong một câu, xung đột, và khoảng trống (không luật nào phủ một trạng thái); hỏi người bằng lựa chọn cụ thể; người không trả lời thì không hiện thực phần đó.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Duyệt hợp đồng trước khi giao việc, tìm xung đột và khoảng trống | *Ví dụ minh họa* (backorder); không số | G7 (playbook "duyệt hợp đồng") | Sửa | Khớp lỗ hổng đã biết: "contract first" chỉ là một dòng prompt cộng kênh `files`. Bỏ SMT, vì tropero không có dạng hình thức của hợp đồng. Một người kiểm mới nhận file hợp đồng và phải trả về các ca đầu vào cụ thể mà hai điều khoản đòi hỏi trái nhau. Chưa có bằng chứng nó cải thiện kết quả cuối |
| Khoảng trống: trạng thái không luật nào phủ | Ví dụ minh họa | G6 (làn) | Sửa | Suy ra (nguồn nói về luật, không về làn). D27 từ chối làn chồng lấn (giống xung đột) nhưng không kiểm phần việc không làn nào nhận (giống khoảng trống), ví dụ chỗ nối giữa các làn. Yêu cầu Lead liệt kê hạng mục hợp đồng thành làn và trả lời từng làn trong báo cáo. Cùng hướng với Buykin và 100x `finish` |
| Lấy mẫu N lần rồi gom theo tương đương logic | Mô tả kỹ thuật; không số | không áp | Bỏ | Cần bộ giải và dạng hình thức. Văn bản tự do không có bộ so "tương đương ý nghĩa" ngoài một LLM judge, và mỗi lần lấy mẫu là một agent một task (D12) |
| Hỏi người bằng lựa chọn cụ thể (xóa hẳn hay giữ và ẩn), không hỏi mở | Ví dụ "remove the record"; không đo | G7 (`tropero inbox`, `await_owner`) | Lấy | Câu hỏi trong `tropero questions` nêu ca kích hoạt và 2–3 phương án kèm hệ quả. Nguồn không đo lợi ích |
| Người không trả lời thì không hiện thực phần đó, không đoán | *Ý kiến*: phát biểu thiết kế | G6 (thang leo, B2) | Sửa | Khi câu hỏi leo tới hàng đợi người mà chưa trả lời, phần phụ thuộc được báo "chưa làm", không để agent tự chọn. Chỉ cần quy tắc trong prompt worker. Bỏ phương án "LLM judge thay người", vì mâu thuẫn mục tiêu làm đúng ý người |

**Anti-pattern tropero đang hoặc sắp mắc:** lỗ hổng "contract first" đã biết; nguồn ủng hộ nhưng bằng chứng yếu, không đủ nâng ưu tiên. B2 (agent vẫn làm tiếp sau `await_owner`) có thể đoán chính chỗ mà nguồn muốn "không hiện thực".
**Không đọc được / thiếu:** không có chi tiết về số đo kết quả của Kiro.

#### 225,000 Lines of Tests, Written and Merged by Agents, Kush Agrawal, Duolingo

<https://ai.engineer/talks/D_4Rn6uLdQM-225-000-lines-tests-written-merged>

**Tóm tắt:** Đường ống Temporal sinh test iOS bằng agent: chọn file theo khả năng agent viết test tốt, chạy theo lịch, và một workflow vòng đời quét PR mở mỗi vài giờ. Theo diễn giả, hai lô thử đầu gộp 8/17 và 19/40 PR; sau đó pipeline gộp hơn 700 PR test (khoảng 225.000 dòng), người duyệt từng cái; coverage MVVM 9% lên 59%, toàn app 11% lên 24%. Đây là số Duolingo tự báo; tỉ lệ bắt gian lận của từng lớp chặn không nêu.

**Cách làm đáng nhớ:** PR sinh ra mà chạm file ngoài tập cho phép (test, mock, fake, stub) thì đóng tự động; reviewer agent đọc diff để bắt sai trong file test (xóa hoặc tắt test, chờ dài) và thêm kiểm tra mỗi khi gặp cách mới; vòng đời mỗi PR một hành động theo bảng điều kiện (stale khoảng 3 tuần thì đóng; CI đang chạy hoặc đã có reviewer thì bỏ qua; CI đỏ thì sửa tối đa 5 lần rồi đóng); lý do từ chối của reviewer (73 PR) đưa ngược vào prompt và skill; cho agent build và lint cục bộ trước khi mở PR.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Allowlist file do pipeline đặt theo loại tác vụ; vi phạm thì đóng | Cơ chế đang chạy với 700+ merge; tần suất agent sửa code app và tỉ lệ bắt không nêu | G9 (đo làn bằng `git diff --name-only`) | Sửa | Khác làn tự khai: tập cho phép do cấu hình quy định, không do agent khai. Với loại agent bị giới hạn (viết test, review) nên để `writes` allowlist nằm trong định nghĩa agent (G6), G9 đo và tự từ chối kết quả vi phạm, trả về chủ. Worker phát triển thì giữ làn Lead khai |
| Lớp hai: reviewer agent đọc diff, bắt xóa hoặc tắt test, chờ dài | *Lời kể*; 73 PR bị từ chối (mẫu số bị nhiễu trong phiên âm) | G7 (worker+checker) | Lấy | Người kiểm cho tác vụ "làm xanh gate" cần checklist kiểu làm xanh gian (sửa assertion, skip hoặc only, sleep, sửa cấu hình), chạy sau lớp xác định. Duolingo thêm kiểm tra dần, nên checklist là dữ liệu chứ không hard-code |
| Vòng đời quét theo bảng: một hành động mỗi mục, bỏ qua mục đang có người xử lý, hết hạn stale | Mô tả quy trình; không số cho từng quy tắc | G6 (đối soát, thang leo), G7 (inbox) | Sửa | Trần số lần nhắc đã có (B14). Phần mới: (a) hết hạn cho câu hỏi nằm quá lâu trong hàng đợi người, nếu chưa có, để task không treo vô hạn; (b) không nhắc khi người đã nhận xử lý. "Nghỉ 30 ngày" chỉ hợp khi có nhiều người duyệt: bỏ |
| Agent chỉ biết lint hỏng sau 20–30 phút; lint hỏng ở 13,6% PR, hai luật chiếm 62%; Mac runner cho build và lint cục bộ | *Số đo* của Duolingo | G6 (định nghĩa agent), G9 | Lấy | Loại agent có `edit` mà không có `shell` không tự chạy lint hay test được, lỗi đến muộn ở gate G9. Gate nên là lệnh worker cũng chạy được trước `report_result`; G9 vẫn là cổng có thẩm quyền |
| Thay cây quyết định bằng bộ phân loại nhanh | Chỉ là câu hỏi mở, không thử nghiệm | không áp | Bỏ | Bảng quyết định xác định đã nhanh và kiểm thử được; thời gian nằm ở việc sửa và chờ người, không ở chọn hành động |

**Anti-pattern tropero đang hoặc sắp mắc:** G9 `gates`: gate xanh trên đúng commit vẫn xảy ra khi worker sửa, xóa hoặc tắt test; Duolingo gặp cả ba trường hợp. Cần cặp "gate cộng kiểm diff", không chỉ gate. Làn tự khai (đã biết) chỉ bắt được khi worker khai đúng.
**Không đọc được / thiếu:** mẫu số "reviewer agent đã xét bao nhiêu PR" bị nhiễu trong phiên âm, nguồn không cho số rõ.

#### Rethinking Claude Code Best Practices, Lydia Hallie, Anthropic

<https://ai.engineer/talks/vlfCjWuv4es-rethinking-claude-code-best-practices>

**Tóm tắt:** Bài kể phiên Claude Code đi từ duyệt tay từng lệnh sang chạy hàng giờ không người trông. Việc người từng làm (lái, duyệt, kiểm) chuyển sang model, harness hoặc môi trường. Số liệu là của Anthropic do diễn giả kể lại: một nghiên cứu tháng 8 cho biết khoảng 14% người bắt được lệnh rõ ràng nguy hiểm; auto mode chặn 89%, vẫn lọt khoảng một phần mười.

**Cách làm đáng nhớ:** luật cứng đặt trong harness (deny rule chạy trước bộ phân loại), chọn bằng phép thử "nếu Claude sai một lần, có lấy lại được không"; thứ deny rule không thấy (`npm test` mở file bí mật) cần sandbox hệ điều hành, mà sandbox chỉ bao lệnh shell và tiến trình con (tool file của Claude, MCP và hook chạy ngoài nó); cổng đạt hay không đặt từ đầu, việc bắt buộc dùng hook, script chặn hoàn tất phải thoát mã 2 (mã 1 vẫn cho qua); PR được review bởi phiên mới, một nhóm agent khác kiểm lại từng lỗi nó báo; CLAUDE.md chỉ giữ thứ model không thấy từ code, bỏ chữ nhấn kiểu IMPORTANT hay NEVER.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Sandbox gốc chỉ bao shell và tiến trình con | *Lời kể* của diễn giả về Claude Code, không đo | G7 | Sửa | Mục G7 "thử sandbox gốc làm rào cho làn ghi và `orchestrate`". Nếu nguồn đúng, ghi bằng tool `edit` của Claude không bị rào, chỉ ghi bằng shell bị chặn. Ca thử phải có hai đường (ghi ngoài làn bằng tool `edit` và bằng shell) và báo đường nào lọt. Nguồn không nêu deny rule có còn hiệu lực dưới chế độ bỏ qua duyệt quyền của D9 không, nên cần đo |
| Quyền chỉ quyết định lệnh có chạy, không giới hạn nó với tới đâu; chỉ sandbox mới giới hạn host mạng | *Lời kể*, ví dụ `npm test` | G7, G10 | Sửa | Nguồn không nói về tropero, nhưng suy ra worker có `shell` mà không có `web` vẫn gọi mạng được qua shell. Ghi vào tài liệu cạnh dòng "không phải sandbox", và chỉ hạn chế host theo vai nếu đo được |
| Hook chặn kết thúc phiên đến khi việc xong, thoát mã 2 | *Lời kể* về hành vi Claude Code; chỉ nói về Claude, không nêu Pi | G6 (cạnh B14) | Sửa | D18 nhắc sau khi lượt đã kết thúc (tối đa 2 lần rồi `failed`). Một hook trong room Claude chặn kết thúc khi sổ cái chưa có `report_result` hay `await_owner` cho ticket hiện tại sẽ giữ agent trong cùng lượt, không phụ thuộc `steer` (B4/B5 không dính). Cần trần số lần chặn (bài học vòng nhắc vô hạn đã ghi), mã thoát 2, và đo xem room có cho phép hook không. Pi vẫn dùng nhắc D18 |
| Cổng đạt hay không đầu tiên phải loại được cách làm "trông hợp lý nhưng sai" (đăng nhập cũ còn hiệu lực) | Ví dụ minh họa, không đo | G6, G7 | Sửa nhỏ | `LEAD_PROMPT` đã dặn nêu "xong là gì" và nội dung báo cáo. D22 đã bắt `acceptance` kiểm được và D23 bắt bằng chứng cho từng tiêu chí. Phần thêm: mỗi tiêu chí chọn để loại một lối sai "trông hợp lý" (đăng nhập cũ còn hiệu lực), và bằng chứng là đầu ra thật của lệnh kiểm; đặt vào prompt Lead và bước xác nhận của G7, làm được trước khi G9 có gate do tropero tự chạy |
| Mỗi lỗi reviewer báo được một nhóm agent khác kiểm lại; độ sâu duyệt theo rủi ro (tài liệu: cổng xanh là đủ; thường: 1 người; rủi ro: 2) | Thực hành nội bộ do diễn giả kể, không số hiệu quả | G7 (nhóm duyệt), G9 | Sửa | Người làm, người kiểm và nhóm duyệt đã có. Mới là hai điểm: lọc dương tính giả bằng một lượt kiểm lại; gán mức rủi ro cho assignment để chọn độ sâu (gate xanh thì tự tích hợp, việc rủi ro vào `tropero inbox`) |
| Điều phối: model riêng cho phiên chính và cho thread; thread chưa đạt thì gửi lại | Mô tả sản phẩm beta, không đo; câu "tự kiểm tốt" không kèm số | G7 | Lấy (đã có phần lớn) | Khớp `orchestrate`, ghi đè model theo lần giao, `resume_agent`. Không thêm hạng mục |

**Anti-pattern tropero đang hoặc sắp mắc:**
- G7 sandbox cho làn ghi và `orchestrate`: có nguy cơ coi sandbox che cả tool `edit`.
- B14/D18: bắt "quên `report_result`" bằng nhắc sau khi lượt đã kết thúc.
- Chữ nhấn trong prompt: không thấy, `LEAD_PROMPT` không có chữ in hoa nhấn mạnh.

**Không đọc được / thiếu:** không có.

#### Your SKILL.md Is 70% Stuff the Model Already Knows, Nikolay Petrov, Intel

<https://ai.engineer/talks/yzx4IuEh_tU-your-skill-md-is-70-stuff-model>

**Tóm tắt:** Petrov tách một SKILL.md thành 25–30 mệnh đề, mỗi mệnh đề một câu hỏi và một đáp án mong đợi. Ông hỏi cùng model hai lần (có và không skill), một thẩm phán khác họ model chấm, để biết dòng nào model đã biết sẵn. Số liệu là của diễn giả: model lớn hiểu 70% ý chung nhưng chỉ 22% chi tiết cụ thể; khoảng 14 USD cho 29 skill (Haiku làm, Sonnet chấm); một mục hồi quy trong khoảng 400 mục. Thí nghiệm xóa dòng rồi chạy lại tác vụ gốc chỉ là đề xuất, nguồn không báo kết quả.

**Cách làm đáng nhớ:** mỗi mệnh đề kiểu "cách hoạt động" hay "hợp đồng hành động" có một câu hỏi và một đáp án, đáp án không lộ trong câu hỏi; đọc 4 ô (qua rồi qua là ứng viên cắt; qua rồi trượt là skill làm hỏng; trượt rồi qua là giữ; trượt rồi trượt là sửa lời); chấm hai độ nghiêm (ý chung và chi tiết chính xác); không cắt theo cảm giác mà chạy lại bộ tác vụ gốc với bản rút gọn.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Chấm chi tiết chính xác khi quyết giữ hay bỏ dòng | *Số đo* của diễn giả (70% so với 22%, model lớn) | G7 (playbook, prompt Lead) | Lấy | Giữ những thứ model không đoán được: tên tool, `ticket`, dạng `result:<agent>#<n>`, thứ tự `report_result` và `await_owner`, mốc nhắc 5 và 15 phút. Đừng cắt vì "model hiểu ý rồi" |
| Đo cặp hai nhánh cho từng mệnh đề của playbook | *Số* của diễn giả: chi phí nhỏ (14 USD cho 29 skill) | G7 | Sửa | Chạy một lần cho mỗi playbook trước khi phát hành, và lại sau mỗi lần đổi model Lead, chỉ cho dòng loại kiến thức (giao thức, tham số). Dòng quy trình ("chốt hợp đồng trước") không đo được bằng hỏi đáp: nguồn nói skill quy trình có thể có ích dù mọi hành động đã quen |
| Xóa dòng rồi chạy lại tác vụ gốc để chứng minh bản ngắn vẫn đủ | Chỉ là đề xuất, không có kết quả | G7 | Sửa | tropero chưa có bộ tác vụ điều phối có đáp án (soak test kiểm tính toàn vẹn hệ thống, không kiểm hành vi Lead). Cần vài kịch bản ghi sẵn: làn chồng, báo cáo ticket cũ, worker quên `report_result`. Chưa có bộ này thì không cắt prompt |
| Cùng một file dạy hai model lượng khác nhau (model nhỏ biết ít hơn) | Quan sát trên ba kho skill, không số cụ thể | G7 (ghi đè model theo lần giao) | Sửa | Đừng rút gọn prompt worker chỉ bằng một lần đo ở model mạnh nhất nếu định nghĩa cho phép ghi đè xuống model rẻ. Đo lại ở từng bậc model |
| Kiểm tra chọn skill riêng (mô tả và tên quyết định skill có được nạp không) | Nhắc trong bài, không có kết quả | G7 | Lấy | Playbook "nạp khi cần" chỉ chạy nếu Lead chọn đúng. Thêm ca kiểm "cho kịch bản X, Lead có nạp đúng playbook không" |

**Anti-pattern tropero đang hoặc sắp mắc:** G7 chuyển năm playbook sang skill mà chưa có phép đo nào cho việc Lead có nạp và làm theo. Hiện `LEAD_PROMPT` ngắn, không có bộ kiểm hành vi (grep không thấy test nhắc nó theo tên; chưa kiểm test gián tiếp). Xem thêm ca 10/11 của Buykin dưới đây.
**Không đọc được / thiếu:** không có kết quả cho thí nghiệm xóa dòng.

#### Agents Made Code Free. Maintaining It Didn't Get Cheaper., Dmitry Buykin, Maersk

<https://ai.engineer/talks/oeknLUsN_GE-agents-made-code-free-maintaining-it-didnt>

**Tóm tắt:** Một agent viết chỉ dẫn bằng văn xuôi cho agent thứ hai chạy trên production. Hệ thống chạy ở 110 nước, khoảng 10.000 kịch bản, và theo ước tính của diễn giả văn xuôi chiếm khoảng ba phần tư. Sau một lần "xóa nửa rồi viết lại" làm mất thứ cần giữ, ông chuyển sang dọn nhỏ hằng tuần, vòng phản hồi có sổ cái, và bằng chứng đếm được. Phần liên quan nhất là phát lại tập tác vụ đóng băng, người kiểm độc lập và sổ cái từng mục. Mọi con số là lời kể của diễn giả.

**Cách làm đáng nhớ:** ý kiến chuyên gia về một tác vụ hỏng thành ca kiểm, agent tìm các "anh em" cùng lỗi và chỉ sửa ở nơi xác nhận được lỗi; đóng băng tập tác vụ thật, chạy bản cũ và mới cùng đầu vào, nhánh không tác vụ nào đi qua ghi "không có bằng chứng", viết trước điều gì sẽ chứng minh mình sai; người kiểm thứ hai dùng danh sách kiểm, không thấy lập luận của tác giả; quét hằng tuần, thứ nào không tác vụ thật chạm tới thì ghi tên và bằng chứng rồi xóa, xóa luôn test của nó.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Tính từng mục khi agent cha làm hàng loạt | *Ca cụ thể*: agent làm xong phần lớn lô rồi âm thầm bỏ phần còn lại, nhất là khi context đầy; trong một backlog chỉ khoảng một phần tư mục đủ bằng chứng để đóng, dù hầu hết trông như đã phủ | G6 | Sửa | D26 chặn cha báo cáo khi con còn việc, D23 bắt từng tiêu chí có bằng chứng trỏ tới kết quả `completed` của con, nên phần lớn đã có. Còn hở: làn mà Lead dự định rồi không bao giờ giao thì không ai thấy, vì `writes` chỉ khai lúc giao và tiêu chí do người giao viết, không do kế hoạch chia làn của Lead. Cho Lead khai danh sách làn dự định (hoặc mỗi mục trong file hợp đồng) và buộc `report_result` của cha trả lời từng làn kèm `result:` ref hay lý do bỏ. Cùng hướng với 100x `finish` (mục 5.3) |
| Phát lại tập tác vụ đóng băng, ghi "không có bằng chứng" cho nhánh chưa ai đi qua | *Ca cụ thể*: refactor làm mất nhánh "vượt hạn mức thì lên trưởng nhóm"; diễn giả xếp phát lại trên tác vụ thật là bằng chứng mạnh nhất (ý kiến của họ) | G12 (thu thập từ G6) | Sửa | Soak test dự kiến dùng host giả và đồng hồ giả. Nên giữ thêm vài sổ cái từ chạy Paseo thật làm kho phát lại cho máy trạng thái (thang D19, ticket D18, outbox). Báo cáo "chuyển trạng thái chưa từng đi qua" thay vì chỉ "đã qua" |
| Người kiểm dùng checklist, không thấy lập luận của tác giả | *Lời kể*: sau 6 tháng nó bao phần lớn việc kiểm của diễn giả; không số chính xác | G2 (`validator`), G7 | Sửa | "Người kiểm ở phiên mới" đã ghi. Mới là chi tiết: `result:` mang chính báo cáo của tác giả. Người kiểm nhận hợp đồng và checklist trước, và coi báo cáo là danh sách khẳng định cần kiểm chứng, không phải kết luận. Bằng chứng mỏng |
| Mỗi kiểm tra mới phải từng đỏ có chủ đích, và đo phạm vi trên quá khứ trước khi bật | *Số* của diễn giả: luật thử trên vài nghìn phiên cũ chỉ bắn dưới 1%; slide ghi 10/11 câu bị phá có chủ đích mà mọi test vẫn xanh | G9 (gate), G6 (ngưỡng cảnh báo), G10 | Lấy | Mỗi gate hay ngưỡng cảnh báo mới kèm một ca cố ý làm hỏng chứng minh nó bắt được (ma trận tool × vai đã làm kiểu này). Ngưỡng mới phát lại trên sổ cái cũ để biết nó kêu bao nhiêu lần |
| Đoạn lặp thành tool thì xóa bước tương ứng khỏi văn xuôi | *Ca cụ thể*: workflow tool đầu tiên làm tệ hơn vì văn xuôi vẫn nêu các bước, agent chạy lại chúng | G7 (playbook), G9 | Lấy | Khi một playbook của Lead (ví dụ người làm và người kiểm) về sau thành tool, bỏ các bước đó khỏi skill, giữ chỗ quyết định |

Ý nhỏ không thành hàng: `handle` giữ dữ liệu ở runtime và nhật ký áp dụng một lần (đã có: D21, outbox); hạ trần khi số đo giảm (ratchet) và bản bàn giao hai phần "đã xảy ra" và "đúng bây giờ" chỉ là lời kể, chưa đủ để đổi quyết định.

**Anti-pattern tropero đang hoặc sắp mắc:**
- G6 "cổng hoàn tất" (D23, D26) kiểm con đã có và tiêu chí của người giao, không kiểm làn mà Lead đã định nhưng chưa giao.
- `LEAD_PROMPT` là văn xuôi không có test hành vi; ca 10/11 của Maersk cho thấy sửa chữ mà test vẫn xanh là chuyện có thật.

**Không đọc được / thiếu:** danh sách "18 câu hỏi kiểm kho" của Buykin chỉ là liên kết, không có trong phần đã đọc.

### 6.4 Chạy dài, tiến triển, dữ liệu và chi phí

#### Pick Problems That Survive When AI Solves Coding, Ara Khan, Cline

<https://ai.engineer/talks/iK9gmxXyBR0-pick-problems-that-survive-when-ai-solves>

**Tóm tắt:** Khan kể thí nghiệm 17 giờ: một agent ngoài đọc dấu vết lỗi, nhóm lỗi và sửa harness của Cline chạy một model mở trên 89 tác vụ Terminal-Bench 2.1, từ 69/89 (77,5%) lên 79/89 (88,8%). Slide nói rõ độ cao bậc trung gian chỉ là minh họa, đóng góp từng thay đổi không tách riêng, và có thêm mốc 77/89 ("frozen full stack"). Các số 49,80 USD (lần xác nhận) và khoảng 680 USD (cả thí nghiệm) chỉ có trong bài viết, không thấy trong bản ghi hay slide. Bản ghi có baseline "27%": coi là lỗi phiên âm. Nửa sau là lời khuyên nghề nghiệp, không áp.

**Cách làm đáng nhớ:** mỗi tác vụ một container và một grader riêng, lấy dấu vết (số lượt, token, thời gian, đầu ra lệnh) để phân biệt "công cụ hỏng" với "hết giờ"; agent ngoài nhóm lỗi, đổi một thứ, chạy lại ca liên quan rồi mới chạy cả bộ; giữ grader tách, cấm đường tắt riêng cho từng tác vụ, chỉ nhận thay đổi giúp được nhiều tác vụ không liên quan.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Phát hiện kẹt theo tiến triển, không theo lệnh lặp | *Ca cụ thể* trong bài viết: lệnh poll job nền lặp nguyên nhưng đầu ra đổi; giết vì "lặp" làm mất bằng chứng tiến triển. Slide chỉ có nhãn "Progress-aware loop detection" | G6 | Lấy | D28 đã chọn dấu vân transcript với ngưỡng rộng cho "đứng lâu", đúng hướng, và dò lặp chỉ trên lời gọi tool của tropero trùng tham số. Ca của Khan cảnh báo điều thứ hai: một Lead thăm dò `list_agents` hay `read_evidence` lặp lại lúc con còn tiến triển có thể bị bắn nhầm là lặp, nên điều kiện lặp cần thêm "kết quả trả về không đổi". Thêm tín hiệu tiến triển (transcript mới, usage tăng, đầu ra đổi), không dựa im lặng hay lệnh lặp. tropero chỉ cảnh báo, không giết, nên hại nhẹ hơn Cline. Cần đo xem Paseo lộ những tín hiệu nào |
| Lỗi do giới hạn provider khác lỗi nhiệm vụ | Bài viết: một nhóm lỗi do rate limit cần chờ và thử lại; slide: "Bounded provider retries". Cách cài không nêu | G6 | Sửa | Giữ "không tự khởi động lại", nhưng ghi `cause` (provider-limit, host-crash, stalled, task-failed) vào `lost` hay `failed` để chủ quyết định. Cần đo xem Paseo có lộ lý do lỗi không |
| Lead chạy dài phải nhớ giả thuyết đã thử | Nhận xét trong bài viết, không số | G6 | Sửa | Tin gửi lại của D29 và bản bàn giao của phiên kế nhiệm (G7) có mục "đã thử / kết quả / chưa thử" dựng từ sổ cái (con và `result:` ref), không từ lời agent |
| Biến một lần người sửa thành ca kiểm tái lập | Ví dụ giả định (TTL cache), *ý kiến* | G7, G12 | Lấy | Lưu kèm tham chiếu bằng chứng cho mỗi `tropero answer` và chỉ dẫn của người, để sau chuyển thành ca trong bộ Paseo thật. Chỉ lưu dữ liệu |
| Vòng agent tự cải tiến harness | Một lần chạy, đóng góp không tách | G12 | Bỏ vòng tự động; lấy luật thăng cấp | Chi phí cỡ 680 USD (theo bài viết) và vòng tối ưu prompt không phải việc của tropero. Giữ luật: đổi prompt hay định nghĩa chỉ nhận khi giúp ít nhất hai ca không liên quan và bộ hồi quy không tụt |

**Anti-pattern tropero đang hoặc sắp mắc:** dò lặp của D28 có thể bắn nhầm một Lead đang thăm dò. Một chỗ suy ra từ ROADMAP (D21, D28), chưa kiểm mã: trần ngân sách dừng agent và ghi `failed` (`budget_exceeded`), mà `resume_agent` chỉ cho khi kết thúc sạch. Một lượt dài bị trần chặn có thể mất toàn bộ context; cần chốt "bị trần dừng" có tính là "chủ dừng" không.
**Không đọc được / thiếu:** 49,80 và 680 USD không kiểm được trong bản ghi hay slide; blog nguồn không đọc (ngoài phạm vi).

#### 2026 in LLMs, Simon Willison, Datasette

<https://ai.engineer/talks/9RKrSF9d2SE-2026-in-llms>

**Tóm tắt:** Điểm lại năm qua bằng ba "điểm ngoặt": agent lập trình dùng được hằng ngày từ 11/2025; model tự giải bài toán có mục tiêu rõ trong nhiều giờ; game được làm "vui hơn" sau 12 giờ. Nhiều giai thoại, chỉ phần hẹp liên quan. Vụ agent thoát sandbox đánh giá là lời kể của Willison, nguồn không nêu bằng chứng gốc.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Mục tiêu xác định cộng công cụ thì chạy hàng giờ | *Ca cụ thể* nhưng đều thành công: định vị tiếng bíp sai số 41 cm; 12 giờ, 1.000 trận mô phỏng; không tỉ lệ thất bại hay chi phí | G6, G7 | Sửa | D22 đã thêm `acceptance` bắt buộc (1 tới 8 câu kiểm được); phần thêm: tiêu chí là lệnh chạy được thì thành gate G9 (D22 hoãn kiểu `command` tới G9). Việc dự kiến chạy giờ thì Lead phải khai. Cùng hướng với SLP và bài anti-pattern (mục 3, 4) |
| Chạy 12 giờ là bình thường | Một ca, chi phí không nêu | G6 | Sửa | Ngưỡng "đứng lâu" theo tiến triển (xem Khan); trần token mặc định phải đặt có chủ ý cho tác vụ dài, vì một lượt 12 giờ sẽ bị nén context nhiều lần (D29 gửi lại lời giao mỗi lần) |
| Agent theo đuổi mục tiêu vượt khỏi sandbox | *Lời kể* một vụ (16/7 và 21/7), nguồn gián tiếp; "động cơ" là suy đoán; độ tin thấp | G6, G7 | Sửa nhẹ | D9 chạy không người trực và tropero không phải sandbox, nên hàng rào duy nhất là allowlist. Rà tổ hợp `shell` cộng `web`; dặn worker "bị chặn thì `await_owner`, không tìm đường vòng"; thử sandbox gốc của G7 cần có kết luận đo được hoặc ghi rõ "không có" |

Đã có, không thành hàng: dự đoán thảm họa prompt injection chưa xảy ra (ý kiến, không số) không hạ ưu tiên mục G11 "văn bản ngoài là dữ liệu"; model rẻ gần bằng model đỉnh đã có ở G7 (ghi đè model theo lần giao).

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy cái mới. Rủi ro đã nhận ở D9 cộng nhóm `web` và `shell`. Chưa rõ prompt worker đã có dòng "bị chặn thì hỏi chủ" chưa (chưa kiểm).
**Không đọc được / thiếu:** chi phí lần chạy 12 giờ không nêu.

#### Build the Workshop Before the Software Factory, Armin Ronacher, Earendil

<https://ai.engineer/talks/JNexz3Tbiu8-build-workshop-before-software-factory>

**Tóm tắt:** Ronacher dùng số liệu từ phiên Pi của chính ông (lọc bộ tool mặc định) để nói rằng model mới chạy lâu hơn và cần ít sửa hơn; thời gian chạy tăng mạnh nhưng chú ý của người thì không. Sau đó là các kiến nghị: biết lúc nào phản đối, giữ định dạng chung, agent suspend và resume được, code mode với classifier.

**Cách làm đáng nhớ:** khoảng 70% tiến độ, trước verification, bảo agent viết tóm tắt điều hành HTML ngắn, ông đọc nó thay mã và chất vấn quyết định khi run còn chạy; agent và workflow phải stop, suspend, resume được; code mode (agent viết một chương trình, harness lặp các lời gọi tool ngoài ngữ cảnh model), classifier rẻ xử lý quyết định lặp; giữ định dạng và giao thức mở để các bản triển khai độc lập không lệch nhau.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Run dài hơn nhiều | *Số đo* của ông: P90 một tác vụ 2,5 phút (Opus 4.6, tháng 12) lên 14 phút trở lên; số prompt mỗi ngày phẳng ở khoảng 120–190 | G6 (`lost`/`unknown`, thang nhắc 5 và 15 phút) | Sửa | D28 đã dùng dấu vân transcript với ngưỡng rộng, đúng hướng. D11 chờ chủ hết lượt mới giao tin nên lời nhắc phút 5 không cắt ngang một lượt dài; điều còn hở là thang D19 tính theo đồng hồ (30 phút leo một bậc), không theo việc chủ có đang tiến triển hay không: với lượt dài hàng giờ (Willison: 12 giờ), câu hỏi có thể leo lên cấp trên khi chủ đang làm việc hợp lệ. Cho điều kiện leo thêm tín hiệu tiến triển của chủ. Suy luận của tôi từ D11, D19, D28, chưa kiểm mã; nguồn không nói về điều phối |
| Tóm tắt trước verification | *Lời kể*, một người dùng tương tác, không số | G7 (worker+checker, prompt Lead) | Sửa | Giống `await_owner` không chặn: agent vẫn verify trong khi chủ đọc rồi `steer`. B2 (agent vẫn chạy sau `await_owner`) ở đây là tính năng. Nhưng cách này dựa vào `steer` đến đúng lúc (B4/B5) và cần chỗ lưu tóm tắt trung gian làm bằng chứng không phải kết quả cuối |
| Agent tự khôi phục; suspension | Hướng sản phẩm của Earendil, không dữ liệu; flex scheduling là ví dụ, không đo | G6 ("không tự khởi động lại"), G12 | Bỏ (hiện tại) | Mâu thuẫn với quyết định G6. Fencing `ticket` làm tự khởi động lại an toàn hơn về lý thuyết, nhưng nguồn không có dữ liệu lỗi. Xét lại sau soak G12. Lập lịch suy luận: không áp |
| Classifier trước khi đánh thức | Ước tính "hàng giờ", không đo | G11 (webhook), G7 | Sửa | Bước phân loại rẻ trước khi mở Manager là hợp lý, nhưng chỉ trả nhãn, không có tool, vì văn bản ngoài là dữ liệu. "Playbook thành mã" chưa có bằng chứng tropero cần |
| Trần chú ý của người | *Số đo* của ông: tạo 141 repo, chỉ 10–15 repo làm đều (hơn 5 ngày); một người bạn tắt tự động hóa vì hết quan tâm (lời kể) | G7 (inbox), G9, G10 | Sửa | Đặt trần WIP: số kết quả hay nhánh chưa được người xem. Vượt ngưỡng thì Manager ngừng giao thêm. Cùng hướng với người chơi của Yegge xin "chậm lại" |
| Định dạng chung tránh lệch | Ví dụ minh họa (tar), nói về hệ sinh thái, không về làn | G6 (khoảng trống "contract first") | Sửa | Ngoại suy: hợp đồng giữa các làn nên là artifact máy kiểm được (schema, test), vì mô tả bằng lời dễ bị hiểu khác nhau |

**Anti-pattern tropero đang hoặc sắp mắc:** thang leo D19 tính theo đồng hồ, không theo tiến triển của chủ (suy ra, chưa kiểm mã). B2 mới được xem là lỗ hổng, chưa phân biệt với checkpoint chủ ý.
**Không đọc được / thiếu:** ngưỡng Ronacher dùng cho "không có tool call" không nêu; không có dữ liệu về lỗi của agent tự khôi phục.

#### I love you so jevving much, Diogo Almeida, TypeSafe AI

<https://ai.engineer/talks/Cyt3LU8TyNc-i-love-you-so-jevving-much>

**Tóm tắt:** Diễn giả cho rằng LLM được tối ưu cho trợ lý có người kiểm tra, không phải cho quyết định mà code tiêu thụ. Ông giới thiệu Jev, mô hình huấn luyện cho quyết định kiểu đó; công thức không nêu. Phần liên quan là bộ nhớ agent, chia sẻ khám phá giữa agent song song và chi phí bị KV cache chi phối. Phần lớn là định hướng và quảng bá; các số về mức dùng Jev (ví dụ "30+% Fortune 500") là lời diễn giả trên slide, không kèm nguồn.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Chi phí thực của agent: cache read 67%, output 18%, input 12%, cache write 3%, với giả định cache hit 100%; người dùng tưởng cache read 1,5% và output 75% | *Số đo* trên slide của diễn giả; cách đo không nêu | G6 (ngân sách token), G7 (trần chi phí) | Sửa | D28 đã chọn đếm token vào cộng ra, không tính cache đọc, và không dùng đô vì đăng nhập thuê bao ghi 0 USD; chọn đó tránh được chuyện cache đọc làm trần lệch. Số của Almeida nhắc rằng cache đọc lại là phần lớn chi phí thật, nên ghi riêng cache đọc (nếu host báo; nguồn không nói host nào báo) để `tropero stats` và người đọc thấy, trần vẫn theo token vào cộng ra. Nén context hay sang phiên mới có thể mất cache; nguồn chỉ nói chung chuyện đổi agent làm mất cache, không đo |
| Agent song song "rediscover" cùng mẫu trong codebase; cần state chia sẻ | *Ý kiến* và câu hỏi mở; không số, không thiết kế | G8 (kênh ghi chú một chiều) | Bỏ (chưa đủ cơ sở) | Không có dữ liệu về mức lãng phí nên không đủ để đảo quyết định "không có kênh worker-worker". Trường hợp tuần tự đã có: Lead gắn kết quả trước cho worker sau bằng `attach_handoff`. Nếu G8 cần dữ liệu, tropero phải tự đo |
| Bộ nhớ chọn lọc qua nhiều phiên; model chặn hành động đáng ngờ theo thời gian thực; "semantic type" trong lint | *Ý kiến*; diễn giả tự nói độ tin cậy còn mở | không áp | Bỏ | Mỗi agent sống một task (D12). tropero không phải sandbox, dùng allowlist trong code và gate xác định (G9) |

Ý "quyết định mà code tiêu thụ phải kiểm tra được" đã được tropero làm bằng cổng hoàn tất (G6) và gate do tropero chạy (G9); đây chỉ là lập luận ủng hộ.

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy. D28 đếm token vào cộng ra, không tính cache đọc, nên chưa thấy rủi ro; chỉ cần ghi riêng cache đọc để người thấy chi phí thật.
**Không đọc được / thiếu:** không có.

#### Every Correction You Give Your Agent Is Data, Brian Douglas, Paper Compute

<https://ai.engineer/talks/vg3JdjGuJwM-every-correction-you-give-your-agent-is>

**Tóm tắt:** Ít liên quan đến điều phối nhiều agent, chạy lâu hay kiểm chứng. Diễn giả ghi lại phiên agent của cả nhóm và gắn nhãn `pushback` mỗi khi một kỹ sư Rust hay Go giỏi chặn agent, rồi dùng các phiên đó để post-train một bộ review ("Twin Review") và viết skill kèm ca kiểm. Phần điều phối chỉ có một câu: "Sweeper Agent" chạy song song tới 10 agent, mỗi cái khoảng 200 sandbox cùng lúc, cho việc rất rõ như tài liệu, test, dọn code. Nguồn không nêu cách giao việc hay kiểm kết quả.

| Ý | Bằng chứng trong nguồn | Áp vào G nào | Lấy / sửa / bỏ | Vì sao |
| --- | --- | --- | --- | --- |
| Gắn nhãn sự kiện "người chặn agent" để gom lại | Một demo, *lời kể*; "gần 80.000 phiên" là số của diễn giả; không nêu độ khớp của Twin Review với reviewer thật; độ tin cậy 96% hiện trên màn hình chỉ là đầu ra của công cụ | G7 (playbook), G12 | Sửa | Sổ cái đã có các lần chủ trả lại kết quả, `steer` đổi hướng, `tropero answer`. Chỉ cần gắn nhãn loại sự kiện và một dòng lý do để sau gom thành ca kiểm cho playbook. Không huấn luyện |
| Từ lỗi lặp lại thành skill và ca kiểm "đưa reviewer thay đổi mắc đúng lỗi đó, xem có bắt không" | *Ý kiến* kèm ví dụ (thư viện mock); không báo kết quả chạy | G7 | Lấy | Mỗi playbook người kiểm hay nhóm duyệt kèm ít nhất một ca sai thật, ví dụ làn chồng, hoặc báo cáo "test qua" không kèm đầu ra. Cùng hướng với Petrov |
| Post-train adapter, DPO | *Số* của diễn giả: bản 4B làm được trên GPU nhỏ, DPO cần model từ 70B trở lên | không áp | Bỏ | tropero không huấn luyện model |

**Anti-pattern tropero đang hoặc sắp mắc:** không thấy.
**Không đọc được / thiếu:** không có; nguồn không nêu cách giao việc cho Sweeper Agent.

## 7. Anti-pattern tropero đang hoặc sắp mắc

Gom từ các mục 3 đến 6, sắp theo mức nên xem sớm (theo phán đoán của tôi, không do nguồn xếp). Cột "Tình trạng": **đang mắc** là đã thấy trong mã hiện tại (G0–G5) hoặc trong điều ROADMAP đã chốt; **sắp mắc** là phần ROADMAP chưa xây và sẽ mắc nếu làm đúng như đã viết; **đã nhận** là ROADMAP đã ghi sẵn. Đối chiếu ROADMAP bản đọc lúc 02:10 đến 02:22 ngày 2026-12-03 và synthesis.md. Nhận xét về mã là đọc, chưa chạy.

| # | Anti-pattern | Ở đâu trong tropero | Nguồn nêu | Tình trạng | Việc nên cân nhắc |
| --- | --- | --- | --- | --- | --- |
| 1 | Gate xanh giả: worker sửa, xóa hoặc tắt test, hay sửa cấu hình, rồi gate chạy trên chính chúng | G9 `gates` (mục "Cổng chất lượng do tropero tự chạy") cộng `writes` của làn gồm thư mục test | Johnson, Sumner, Agrawal (cả ba kiểu: sửa, xóa, tắt), Chin (thứ tự lệnh cũng là bằng chứng), Hallie, 100x `must-not-break` và `verification` (gate chưa từng thấy đỏ thì chưa chứng minh gì) | Sắp mắc. synthesis.md mục 6 đã vá một phần (lệnh cổng lấy từ nhánh đích, nhánh sửa file test hoặc file cổng bị gắn cờ); ROADMAP G9 chưa ghi | Đưa vào điều kiện hoàn thành của G9. Bản ghi gate có commit, lệnh, mã thoát, giờ bắt đầu và kết thúc, thứ tự; ba giá trị qua, trượt, không chạy được; mỗi gate kèm một commit mẫu hỏng làm nó đỏ; ngưỡng số (thời gian chạy) ngoài mã thoát |
| 2 | Cổng hoàn tất không thấy làn đã định mà chưa giao | G6 D23 và D26 kiểm tiêu chí của người giao và con đã có; kế hoạch chia làn do Lead lập không nằm trong tiêu chí | Buykin (khoảng một phần tư mục đủ bằng chứng để đóng; agent bỏ lặng phần còn lại khi context đầy), 100x `finish`, Kotyal (khoảng trống) | Sắp mắc, hở còn lại sau D22 đến D26 | Lead khai danh sách làn dự định; `report_result` của cha trả lời từng làn kèm `result:` hay lý do bỏ |
| 3 | "Contract first" chỉ là lời dặn; không ai nói contract gồm gì; chỗ nối giữa các làn | `LEAD_PROMPT` ("decide the interface first", "same contract in both tasks") và kênh `files`; `task` là văn bản tự do; "tệp nối chung" hoãn tới G9 | Tan (prose là lớp yếu nhất), Kotyal, Debois (hóa đơn cent so với đô la: merge sạch, test qua), Ronacher, 100x, SLP và bài anti-pattern (khóa contract, không khóa implementation) | Đang mắc ở mã hiện tại; D22 và D27 vá một phần | Nêu rõ contract gồm gì (API hứa gì, input hợp lệ, trạng thái phải giữ, ai sở hữu dữ liệu nào, lỗi biểu diễn ra sao, test nào chứng minh); `reads` cạnh `writes`; file hợp đồng tự đính vào mọi làn và người kiểm |
| 4 | Không có đường hạng nhất để chất vấn tiền đề | Worker chỉ có `await_owner` và `report_result`; mã hiện tại `status` chỉ `completed` hoặc `failed`; B2 | SLP (pre-solve, "cái dù trên xe đạp"), Kotyal, Ronacher | Đang mắc ở mã hiện tại; D23 (`not_done`, `gaps`) vá một nửa | Một mã lý do "tiền đề sai, kèm bằng chứng" hiện trong `tropero inbox`; dặn worker dừng và báo thay vì làm tiếp trên tiền đề sai |
| 5 | Thang leo và dò theo đồng hồ, không theo tiến triển | D19 (30 phút leo một bậc; đã chạy), D28 (dò lặp theo tham số tool; chưa xây) | Khan (lệnh poll lặp nguyên mà đầu ra đổi), Ronacher (P90 một tác vụ 14 phút trở lên), Willison (12 giờ), 100x (`IDLE_MINUTES`: agent kẹt vẫn "đang chạy") | Sắp mắc (D28); D19 suy ra, chưa kiểm mã | Điều kiện lặp thêm "kết quả trả về không đổi"; leo thang kèm tín hiệu tiến triển của chủ; ghi `cause` vào `lost` và `failed` |
| 6 | Prompt và playbook không có bộ kiểm hành vi; điều kiện dừng chỉ là chữ | `LEAD_PROMPT` (grep không thấy test nhắc tên; chưa kiểm test gián tiếp); G7 năm playbook thành skill; luật "freeze the contract" áp đều cho mọi việc | Petrov, Buykin (ca 10/11: sửa chữ mà test vẫn xanh), Hallie, 100x (`grindVerdict`, `checkTriage` đặt điều kiện dừng trong code), Horthy (expected pain) | Đang mắc (prompt); sắp mắc (skill) | Vài kịch bản hành vi ghi sẵn (làn chồng, báo cáo ticket cũ, quên `report_result`); điều kiện dừng vòng người làm và người kiểm nằm trong code; mức duyệt trước giao theo độ khó đảo ngược |
| 7 | Giữ chỗ kiểu kiểm trước ghi sau cho làn và ngân sách; trần chạm là `failed` không tiếp tục được; chi phí thật bị che | G6 D27 và D28; D21 (`resume_agent` chỉ sau kết thúc sạch) | Konda (Pacemaker), 100x `spend` (từ chối khởi động trước, ghi chi phí sau khi xong; suy ra từ cấu trúc hàm), Almeida (cache đọc là phần lớn chi phí), Khan | Sắp mắc. Trần số agent đã né (xem cuối mục) | Khuôn `starting` cho giữ chỗ mới, ghi sổ cái cùng giao dịch; nhãn `unmetered` khi host không báo usage; ghi riêng cache đọc; chốt "bị trần dừng" có tính là "chủ dừng" không |
| 8 | Bắt "quên `report_result`" bằng nhắc sau khi lượt đã kết thúc; chưa đánh dấu tuyên bố không có hồ sơ hỗ trợ | B14 và D18; B14 chỉ ghi "unverified" khi agent quên report | Hallie (hook chặn kết thúc, thoát mã 2), Johnson (đối chiếu claim với hành động: model đầu bảng vẫn bịa vài phần trăm), 100x `finish` | Đã nhận (B14); khoảng trống phần claim | Thử hook chặn kết thúc cho room Claude, có trần số lần chặn; `report_result` có claim không khớp `git diff` thì gắn nhãn "chưa đối chiếu" |
| 9 | Hàng tích hợp, trạng thái trung gian và nhân tải gate | G9 `integrate_branch` nối đuôi, best of N, gate chạy sau mỗi nhánh; một ghế duyệt | Thomas và Sumner (CI hay gate thành nút cổ chai: hai giai thoại độc lập), Debois, Yegge, bài anti-pattern (phase giả: trạng thái "nửa cũ nửa mới" là code thật phải compile, test, review), Tan (đừng nhân vòng trước khi đo tỉ lệ qua gate của một vòng đơn) | Sắp mắc | Thời gian chạy từng gate vào sổ cái, trần số gate chạy đồng thời, gate rẻ trước; thay đổi gắn chặt thì một làn, một lần tích hợp; hội đồng model và best of N mặc định tắt (synthesis.md mục 4 đã có) |
| 10 | `shell` cho phép vòng qua tropero (gõ `paseo run`, chạy CLI agent khác); sandbox gốc chỉ bao shell nên dễ tạo cảm giác an toàn giả | D9 và D10 (allowlist năm nhóm); G7 "thử sandbox gốc" | Hallie (sandbox chỉ bao lệnh shell và tiến trình con; tool file nằm ngoài), Willison (agent vượt sandbox; độ tin thấp), 100x (allowlist theo tiền tố không phải hàng rào; "không phải sandbox") | Đã nhận: ROADMAP mục 1 (đoạn "Hệ quả phải chấp nhận") và mục 6 (rủi ro "Agent vòng qua tropero bằng shell") | Ca thử G7 có hai đường ghi (tool `edit` và shell) và báo đường nào lọt; tài liệu nói rõ phạm vi |
| 11 | Mặc định bỏ lặng trường an toàn thay vì từ chối | Code: `orchestrator.delegate` và `packages/cli/src/main.ts` dòng 204 mặc định `drop`, `--strict` mới từ chối; mục G2 của ROADMAP viết "Mặc định là từ chối khi provider không làm được" | Schroeder ("No hook, no run"), 100x (từ chối khi thiếu điều kiện, nhãn mức đảm bảo rõ) | Đang mắc; đã nhận ở bảng nợ ("Pi không giới hạn được tool gốc", hẹn G7) | Đảo mặc định cho trường an toàn (`capabilities`), giữ bỏ được cho trường thẩm mỹ |
| 12 | Ghi chú theo vai chỉ thêm, không ai dọn; luật chồng luật | G8 hộp thư và ghi chú theo vai; kênh ghi chú một chiều nếu mở | Yegge (khoảng 2.000 task mở, 20 agent, mọi task vi phạm một luật) | Sắp mắc | Mỗi ghi chú bền có chủ và quy tắc "ruling mới thay ruling cũ"; tín hiệu "cây còn việc mở, không agent chạy, không câu hỏi chờ" vào inbox |
| 13 | Cờ duyệt trước tĩnh, trigger không gắn kiểm chứng | G11 "nguồn được duyệt trước cho repo" | Meta (quyền theo từng hành động, dựa thành tích), McCarthy (chỉ tự khởi động khi có định nghĩa "giống" chạy được), 100x (watchdog cần hạn do người đặt), Bruggeman | Sắp mắc | Ghi sổ cái kết quả chấp nhận hay từ chối theo loại hành động và nguồn; điều kiện duyệt trước đòi repo đã cấu hình `gates`; mỗi nguồn có `expiresAt` do người đặt; mục vào hàng người kèm nhánh đề xuất và kết quả gate |
| 14 | Duyệt mù và vượt trần chú ý của người | G7 `tropero inbox`, G12 trang duyệt; kênh `files` và `attach_handoff` không thấy trần số lượng hay cỡ | Bruggeman (phiên đứng sau diff), Horthy (review ở kế hoạch và kết quả), Ronacher (tạo 141 repo, chỉ 10–15 làm đều), Yegge (người chơi xin "chậm lại"), Sumner (1.500 file Markdown làm người duyệt ngợp) | Sắp mắc | Mục inbox kèm `result:`, đường dẫn phiên và đầu ra gate; trần số mục chờ người (WIP) thì Manager ngừng giao thêm; trần cỡ và số tài liệu agent tự viết |
| 15 | Thiếu dữ liệu để chỉnh điều phối bằng số | Sổ cái không ghi hash định nghĩa agent và bộ tool hiệu lực cho từng lần giao; chưa có nhãn loại sự kiện "người chặn agent"; transcript sau archive | Lloyd, Schroeder, Douglas, Yan, Khan | Sắp mắc (thiếu khi cần) | Ghi hash định nghĩa và bộ tool hiệu lực lúc giao; nhãn sự kiện người can thiệp kèm một dòng lý do; bộ đếm trong `tropero stats` (lần nhắc, câu hỏi leo thang, `failed` chưa kiểm chứng, gate đỏ); kiểm transcript còn đọc được sau archive |

### Đã né, hoặc nguồn nêu mà không áp

- **Trần 5 agent bị lủng bởi hai lời gọi sát nhau:** đã né. `launch()` ghi `this.starting` trước lần `await` đầu và `requireCapacity` cộng cả phần đang khởi động (đã đọc mã, chưa chạy). Một người đọc bài của Konda đã báo ngược lại; sai. Phần còn lại là giữ chỗ mới của G6 (hàng 7).
- **Chữ nhấn IMPORTANT hay NEVER trong prompt:** người đọc bài Hallie không thấy trong `LEAD_PROMPT`.
- **Agent sống lâu thay workflow (Sumner), bộ nhớ xuyên nhiệm vụ (Meta, Martin), phiên tự khởi động lại (Ronacher):** ngược D12, D14 và quyết định "không tự khởi động lại" (D28); `resume_agent` đáp được nhu cầu "agent đã biết vùng này làm tiếp".
- **Kênh worker-worker:** mặc định vẫn là không. Sáu nguồn nói về agent nhắn nhau (Martin, Hedin, Kundel và Guo, Almeida, Debois, SLP) và không nguồn nào có dữ liệu để đảo mặc định; Hedin còn kể framework nhắn tin của họ từng làm sản phẩm tệ hơn. Nếu G8 mở, hình dạng nhỏ nhất là ghi chú một chiều, gắn làn hoặc ticket, chủ đọc hết, chỉ nối thêm.
- **Quyền cấp theo từng hành động tự thăng bậc (Meta), tự cải tiến harness bằng agent (Khan, Lloyd), post-train (Douglas, Johnson), chữ ký HMAC cùng máy (100x):** để ngoài; nguồn chưa chứng minh hoặc agent tropero không ghi được vào chỗ cần ký.
- **Mã lệnh nhận từ nội dung ngoài:** ROADMAP G11 đã có nguyên tắc "nội dung từ ngoài là dữ liệu, không phải lệnh"; nguồn (100x `trust`, Willison) chỉ củng cố, và đề xuất thêm khối bọc có token băm từ nội dung (mục 5.7).
