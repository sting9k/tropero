# Bài học từ ngoài và chỗ áp vào tropero

Ngày ghi: 2026-12-03. File này tóm ba bài viết về điều phối nhiều agent, cộng hai lượt nghiên cứu riêng (tín hiệu hoàn tất, câu hỏi không ai trả lời), rồi chỉ ra từng ý áp vào giai đoạn nào của [ROADMAP.md](../ROADMAP.md). Các bài chỉ được đọc một lần; con số trích từ bài là của tác giả, tropero chưa tự đo.

Nguồn:

- Erwin Wu, phần 1: <https://x.com/ErwinWu000/status/2127418399672463751>
- Erwin Wu, phần 2: <https://x.com/ErwinWu000/status/2128133510900883789>
- Google Cloud: <https://x.com/googlecloud/status/2123428849262248255>

## 1. Ý chính của từng bài

### Erwin Wu, phần 1: bốn trục thiết kế

| Trục | Nội dung | tropero đang ở đâu |
| --- | --- | --- |
| Cấp năng lực cho agent | MCP: chắc chắn, có kiểu, nhưng lược đồ tool tốn token ở **mọi lượt**. CLI kèm skill: gần như không tốn khi chưa dùng, nhưng agent phải tự nhớ ra mà gọi | Chỉ dùng MCP (D5). Lead có 10 tool, agent con 5 tool. Chưa đo số token của lược đồ |
| Hình dạng liên lạc | Cây gọi kiểu RPC (cha gọi con, chờ kết quả) so với hộp thư bền (ai cũng gửi được cho ai, tin sống qua restart) | Lai: cây sở hữu, nhưng mọi tin đi qua hộp thư đi bền (D6, D11). Chưa có đường worker nhắn worker |
| Giao việc đúng một lần | Transactional outbox, cộng **tách Task khỏi Dispatch**: mỗi lần giao một task là một dispatch có id riêng (fencing id); kết quả mang id của dispatch cũ bị từ chối | Outbox có từ G1. Fencing: thêm `ticket` cho `report_result` ngày 2026-12-03 |
| Chuyển giao context | Tách "luồng của ứng dụng" (AppThread) khỏi "luồng của provider" (ProviderThread); đổi provider hay mở phiên mới thì chỉ đồng bộ phần chênh theo con trỏ. Lưu ý hạn sống của prompt cache | Một phiên tropero = một phiên host. Chưa có khái niệm một agent sống qua nhiều phiên host |

### Erwin Wu, phần 2: chạy song song an toàn

- **Bậc thang tích hợp agent:** CLI headless → SDK → ACP. Paseo đã đi đường này thay tropero; tropero chỉ cần giữ `HostAdapter`.
- **Bậc thang chống giẫm chân:** khoá file → worktree → container. Tách file không hết xung đột: **xung đột logic** (hai agent sửa hai file khác nhau nhưng hiểu khác nhau về một giao diện) vẫn còn. Cách chữa: chốt hợp đồng trước (contract first), giao quyền ghi theo thư mục, và hàng đợi merge trả xung đột về đúng agent đã gây ra.
- **Cổng tất định bên ngoài, vòng tự trị bên trong:** thứ tự phụ thuộc, cổng chất lượng (test, lint) và trần chi phí phải nằm trong mã tất định, không nằm trong lời dặn cho model.
- **Sandbox ở tầng điều phối:** bí mật nằm ngoài agent, quyền theo vai, và **một** luồng duyệt chung cho mọi thứ cần người.

### Google Cloud: năm mẫu làm việc nhóm

| Mẫu | Nội dung | Điều kiện để dùng được |
| --- | --- | --- |
| Người làm và người kiểm | Người kiểm chạy ở phiên mới, không thấy quá trình của người làm | Chuyển kết quả bằng tham chiếu (G5) |
| Chia làn | Mỗi agent một tập file không giao nhau. Bài nêu: làn chồng nhau làm tỉ lệ thành công giảm khoảng 30%; việc tuần tự phụ thuộc nhau mà chia nhóm thì còn tệ hơn làm một mình | Khai báo làn lúc giao việc (G6), worktree riêng (G9) |
| Best of N | N agent làm cùng một việc, kiểm tự động chọn bản đạt | Mỗi ứng viên một worktree (G9) |
| Hội đồng model | Cùng một câu hỏi cho nhiều model khác nhau, một bên tổng hợp | Ghi đè model theo lần giao (G7) |
| Nhóm duyệt | Nhiều người duyệt, mỗi người một góc nhìn (bảo mật, đúng sai, kiểm thử) | Định nghĩa agent theo góc nhìn (đã có khung ở G2) |

## 2. Nghiên cứu riêng

### Tín hiệu hoàn tất (lỗi B3)

Mẫu phổ biến và bền nhất là **tool kết thúc tường minh**: OpenHands `finish`, SWE-agent `submit`, Inspect `submit()`, Gemini CLI `complete_task` (cho đúng một lượt cứu), goose `final_output` (nhắc bắt buộc), trạng thái task của A2A và MCP. Các kiểu hỏng đã được ghi nhận, và cách chữa:

| Kiểu hỏng | Cách chữa |
| --- | --- |
| Agent quên gọi tool | Nhắc có giới hạn, rồi ghi kết quả hạng thấp. Không bao giờ suy ra "xong" từ việc lượt kết thúc |
| Vòng nhắc vô hạn (goose từng dính) | Trần số lần nhắc |
| Viết kết quả bằng lời thay vì gọi tool | Lời nhắc nói rõ văn bản thường không tới chủ |
| Lời nhắc bị hiểu thành chủ đã duyệt (AISI đo: 44% trường hợp) | Lời nhắc phải tự nói nó là thông báo tự động, không phải câu trả lời, không phải lời duyệt |
| Kết thúc sớm, gọi hai lần | Chờ hết lượt; lần gọi cuối thắng |

Bảng phân loại lỗi MAST: "không biết điều kiện dừng" 12,4%, "dừng sớm" 6,2%.

Cách tropero làm: `report_result({ ticket, status, report })` và `await_owner` là hai cách hợp lệ duy nhất để kết thúc một lượt. Chi tiết ở D18 trong ROADMAP.

### Câu hỏi không ai trả lời (lỗi B6)

LangGraph, A2A, MCP và OpenAI Agents SDK chờ vô hạn và không leo thang. Temporal khuyên: chờ có hạn → leo thang → chờ dài hơn; "không có hạn" là bẫy. PagerDuty: hạn cố định mỗi bậc, lặp có giới hạn, và **im lặng ở cuối** là kiểu hỏng cần tránh. WS-HumanTask tách "báo cho biết" khỏi "giao lại cho người khác". incident.io: không quá ba bậc, mỗi bậc khoảng 15 phút.

Cách tropero làm: bộ hẹn giờ thuộc về tropero, không thuộc agent; nhắc phải mở được một lượt mới của chủ; thang là hỏi → nhắc chủ → báo cấp trên của chủ (cấp trên thúc chủ, không trả lời thay) → hàng chờ người ở đỉnh, không bao giờ im; người trả lời thẳng được mọi câu hỏi. Chi tiết ở D19.

## 3. Áp vào từng giai đoạn

Cột "Tình trạng": **có** = tropero đã làm trước khi đọc bài; **làm ngay** = làm trong đợt 2026-12-03; còn lại là giai đoạn sẽ làm.

| Bài học | Chạm tới phần đã xong | Tình trạng | Hạng mục bổ sung |
| --- | --- | --- | --- |
| Transactional outbox | G1 | Có | – |
| Fencing id cho mỗi lần giao | G1, G3, G4 | Làm ngay (`ticket`) | G5: mỗi lần `resume_agent` là một lần giao mới, ticket mới. G8: thế hệ của người giữ vai. G11: thế hệ đi kèm tin liên máy |
| Tool kết thúc tường minh | G3, G4 | Làm ngay (`report_result`) | G6: cha không báo cáo được khi con còn việc |
| Thang leo câu hỏi, một luồng duyệt chung | G4 | Làm ngay (nhắc, leo thang, `tropero answer`) | G7: `tropero inbox`. G9, G10: yêu cầu duyệt đi chung hàng chờ. G12: trang duyệt trong app |
| Lược đồ MCP tốn token mỗi lượt | G2, G3, G4 | Chưa đo | G7: đo và đặt trần; chuyển hướng dẫn dài sang skill trong room |
| Tách luồng ứng dụng khỏi luồng provider | G1 (bảng `sessions`) | Chưa có | G5: thế hệ của một agent. G6: phiên kế nhiệm khi nghỉ hưu context. G7: đổi chế độ Lead |
| Chia làn, hợp đồng trước | G3 (lời dặn Lead) | Làm ngay (hai dòng trong prompt của Lead) | G5: file hợp đồng đi qua `files`. G6: khai báo làn, từ chối làn chồng nhau. G9: đo làn bằng `git diff` trong worktree |
| Người làm và người kiểm | G2 (`validator`, `reviewer`) | Có định nghĩa, chưa có đường chuyển | G5: người kiểm nhận kết quả bằng tham chiếu |
| Cổng tất định, trần chi phí | G3 (giới hạn 5 agent) | Một phần | G6: ngân sách theo nhiệm vụ. G7: trần theo cây. G9: cổng chất lượng do tropero tự chạy |
| Bí mật nằm ngoài agent | G4 (room, B12) | Có | G9: quyền push và mở PR không nằm ở worker. G11: khoá webhook chỉ ở daemon |
| Quyền theo vai | G2, G4 | Có cho agent và Lead | G10: bảng tool × vai có kiểm thử |
| Hàng đợi merge | – | – | G9: `integrate_branch` chạy nối đuôi, xung đột trả về đúng Lead |
| Best of N | – | – | G9 |
| Hội đồng model, nhóm duyệt | G2 | Khung có | G7: ghi đè model theo lần giao; playbook cho Lead |
| Chạy lâu không chết | G1, G3, G4 | Làm ngay (B1) | G6: sức khoẻ. G12: chạy thử dài trước khi phát hành |

## 4. Những ý không áp

- **Worker nhắn thẳng cho worker.** Bài 1 coi đây là điểm mạnh của hộp thư bền. tropero giữ nguyên: agent con không có tool peer; phối hợp đi qua chủ và file hợp đồng. Lý do: hai worker tự thoả thuận thì chủ mất bức tranh, và luật sở hữu không còn kiểm được. Xem lại ở G8 khi có hộp thư theo vai.
- **Container cho từng agent.** Ngoài phạm vi: tropero không phải sandbox (mục 1 của ROADMAP, phần hệ quả). Mức tách cao nhất trong roadmap là worktree, cộng sandbox gốc của Claude Code nếu đo thấy dùng được (G7).
- **Tự viết lớp ACP.** Paseo đã làm phần này; tropero chỉ giữ `HostAdapter` để về sau cắm host khác.
