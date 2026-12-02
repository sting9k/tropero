# Sổ việc tropero: G5 → G12

Sổ này là trạng thái thật của đợt làm tự chủ. Sau mỗi lần nén ngữ cảnh: đọc file này và [ROADMAP.md](ROADMAP.md) trước khi làm tiếp. Cập nhật sau mỗi việc.

Trạng thái của một việc: `Chờ` → `Đang làm` → `Chờ kiểm` (mã xong, còn thiếu kiểm trên Paseo thật hoặc review) → `Xong`.

Một G chỉ là `Xong` khi: đủ hạng mục và điều kiện hoàn thành trong ROADMAP, `npm run check` xanh, bộ kiểm Paseo thật xanh, có ca chạy dài giả lập, có review độc lập và đã xét từng phát hiện, ROADMAP có khối trạng thái kèm số đo, đã commit và push.

## Đang đứng ở đâu

- **Đang làm:** G6. Thiết kế đã chốt thành D22–D29 trong ROADMAP; đang viết mã theo thứ tự hạng mục 1 → 10 của mục G6.
- **Bước kế tiếp:** hạng mục 1 (sửa chữ: đóng khung kết quả, đổi tên tham số, lỗi thiếu bước kế tiếp) → D22/D23 → D24 → D25/D26 → D27 → D28 → D29 → đối soát → trả nợ → ca chạy dài → Paseo thật → review độc lập → khối trạng thái.
- **Agent phụ còn chạy nền:** đọc hai bài viết, bộ skill và các bài nói (`research/articles-and-talks.md`). Khi có: đọc, bổ sung mục 9 của `research/synthesis.md`.
- **Daemon Paseo thử** (`.g0/home`, cổng 6790) đang bật cho các bộ kiểm thật; tắt khi không dùng.

## Bảng tổng

| G | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| G5 | Bằng chứng và tiếp tục | Xong | 184 ca host giả, 40 ca Paseo thật (chạy lại sau khi sửa lỗi review). Review độc lập: 10 lỗi đã sửa, phần còn lại ghi ở mục 8 của ROADMAP |
| G6 | Uỷ quyền lồng nhau và sức khoẻ | Đang làm | Thiết kế: D22–D29 |
| G7 | Chế độ Lead và giao diện người dùng | Chờ | |
| G8 | Sổ đăng ký, giám sát, peer cục bộ | Chờ | |
| G9 | Manager | Chờ | |
| G10 | Chief | Chờ | |
| G11 | Liên máy và trigger từ ngoài | Chờ | |
| G12 | Plugin mỏng và chuẩn bị 1.0 | Chờ | Không phát hành: chỉ chuẩn bị, chủ bấm |

## Việc chung của đợt

| Việc | Trạng thái |
| --- | --- |
| Lập sổ việc này | Xong |
| Rà `.gitignore`, rà lộ bí mật, tạo repo private `sting9k/tropero`, push lần đầu | Xong |
| Nghiên cứu nền: tám mạch, ghi vào `research/` | Xong bảy; còn bài viết và bài nói |
| Tổng hợp nghiên cứu thành `research/synthesis.md`: lấy gì, bỏ gì, vào G nào | Xong (còn mục 9) |
| Mạch prompt: áp kết quả vào prompt Lead, lời giao việc, mô tả tool | Đang làm, là hạng mục 1–3 của G6 |

## G5. Bằng chứng và tiếp tục

| Việc | Trạng thái |
| --- | --- |
| Tham chiếu kết quả, `files`, `read_evidence`, `attach_handoff`, `resume_agent` | Xong |
| Cổng `report_result` + ticket (D18), thang câu hỏi (D19), daemon có giám sát (D20) | Xong |
| Kiểm trên Paseo thật (40 ca) và khối trạng thái | Xong |
| Review độc lập, xét từng phát hiện, sửa | Xong |
| Commit, push | Xong |

## G6. Uỷ quyền lồng nhau và sức khoẻ

Số hạng mục khớp với mục G6 của ROADMAP.

| # | Việc | Trạng thái |
| --- | --- | --- |
| – | Nghiên cứu và quyết định D22–D29, sửa ROADMAP trước khi viết mã | Xong |
| 1 | Sửa chữ: đóng khung và vô hiệu thẻ trong kết quả, đổi tên tham số, lỗi thiếu bước kế tiếp, `scout.md`, `ship.md` | Chờ |
| 2 | Lời giao có tiêu chí (D22), báo cáo theo tiêu chí (D23); sổ cái bản 7 | Chờ |
| 3 | Lời của người đi nguyên văn (D24) | Chờ |
| 4 | Uỷ quyền lồng nhau, ba trần (D25) | Chờ |
| 5 | Chờ con, cổng hoàn tất của cha, dừng cây con mồ côi (D26) | Chờ |
| 6 | Làn ghi (D27) | Chờ |
| 7 | Ngân sách, mã lý do, cảnh báo, đứng lâu, lặp (D28); usage trong lớp tiếp hợp | Chờ |
| 8 | Gửi lại lời giao sau khi nén; từ chối tiếp tục phiên quá ngưỡng (D29) | Chờ |
| 9 | Đối soát agent lạ trong Paseo | Chờ |
| 10 | Trả nợ: B5, B13, mất lease, quá bộ nhớ, `supervise()`, tiếp tục agent dừng giữa lượt, Pi chết lúc rảnh | Chờ |
| – | Ca chạy dài giả lập cho cây ba tầng, có giết tiến trình ngẫu nhiên | Chờ |
| – | Kiểm Paseo thật, review độc lập, khối trạng thái, commit, push | Chờ |

Còn lại từ review G5, làm trong hạng mục 10: kiểm `supervise()`, mất lease, canh bộ nhớ, hết hạn `STOP_RECOVERY_WINDOW_MS`; nghi vấn hai lần SIGINT tới tiến trình con khi Ctrl-C; nhánh `not_authorized` của `resume_agent` (chỉ tới được khi có uỷ quyền lồng nhau). Dọn mã: `openRequests(id)[0]` thành một hàm; `canceled && inline` đang gộp "chủ dừng" với "dừng cả cây".

## G7. Chế độ Lead và giao diện người dùng

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: chế độ điều phối, playbook nạp khi cần, giao diện người giám sát cây agent | Chờ |
| Hai chế độ `flexible` và `orchestrate`; đổi chế độ là một lần chuyển giao context | Chờ |
| File cấu hình và các khoá | Chờ |
| Lệnh: cây trạng thái, `stop` cả cây, `stats` token và chi phí, `inbox` | Chờ |
| Đo và đặt trần lược đồ tool theo vai, có ca kiểm thử giữ | Chờ |
| Playbook cho Lead dạng skill; bật nhóm `skills` | Chờ |
| Ghi đè model theo lần giao; kiểm `thinking` trên agent thật | Chờ |
| Trần chi phí theo cây | Chờ |
| Lệnh gọi tool thay Lead từ CLI cho kiểm thử | Chờ |
| Thử sandbox gốc của Claude Code | Chờ |
| Chạy dài giả lập, Paseo thật, review, khối trạng thái, commit, push | Chờ |

## G8. Sổ đăng ký, giám sát, peer cục bộ

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: hộp thư theo vai, fencing theo thế hệ, giám sát chỉ đọc | Chờ |
| Sổ đăng ký điều phối viên; thế hệ của người giữ vai | Chờ |
| Hộp thư theo vai, dựng trên hộp thư đi sẵn có | Chờ |
| Tool giám sát `list_staff`, `inspect_staff`, `read_staff_transcript`, `message_staff` | Chờ |
| Tool hướng lên `message_manager`, `message_chief` | Chờ |
| Peer cùng vai: `list_peers`, `message_peer` | Chờ |
| Chính sách lưu trữ sổ cái (trả nợ "giữ dòng mãi") | Chờ |
| Chốt câu hỏi worker nhắn worker | Chờ |
| Chạy dài giả lập, Paseo thật, review, khối trạng thái, commit, push | Chờ |

## G9. Manager

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: hàng đợi merge, cổng chất lượng, best of N, đo làn bằng Git | Chờ |
| Lease một Manager mỗi repo; `ProjectAssignment` | Chờ |
| `delegate_work`, Managed Lead, báo cáo tự động theo phần chênh | Chờ |
| `stop_lead`, `resume_work`; khôi phục Manager | Chờ |
| Worktree theo agent (`isolation`), đo làn bằng `git diff` | Chờ |
| Cổng chất lượng do tropero tự chạy (`gates`) | Chờ |
| `integrate_branch` là hàng đợi merge | Chờ |
| Best of N | Chờ |
| `remove_worktree` qua người duyệt | Chờ |
| Bằng chứng bắt buộc truyền xuống cả cây; trần chi phí theo phân công | Chờ |
| Chạy dài giả lập, Paseo thật, review, khối trạng thái, commit, push | Chờ |

## G10. Chief

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: tầng trên cùng nói chuyện với người, một luồng duyệt chung | Chờ |
| Lease một Chief; `list_environment`, `prepare_repository`, `open_workspace`, `rename_workspace` | Chờ |
| `start_coordinator`, `resume_manager`, `stop_hierarchy` | Chờ |
| Bảng tool × vai có kiểm thử | Chờ |
| Chief là đỉnh thang leo; trần chi phí toàn môi trường | Chờ |
| Chạy dài giả lập, Paseo thật, review, khối trạng thái, commit, push | Chờ |

## G11. Liên máy và trigger từ ngoài

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: connected hosts của Paseo 0.18.2, webhook của Hub, giao tin hai pha | Chờ |
| Peer liên máy, tin mang id và thế hệ | Chờ |
| Trigger từ ngoài qua cổng tất định; bí mật webhook chỉ ở daemon | Chờ |
| Nội dung từ ngoài là dữ liệu có nhãn nguồn | Chờ |
| Chạy dài giả lập, kiểm với hai daemon Paseo trên một máy, review, khối trạng thái, commit, push | Chờ |

## G12. Plugin mỏng và chuẩn bị 1.0

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: API plugin của Paseo ở sàn 0.18.2 | Chờ |
| Một plugin: panel cây điều phối, tự gắn MCP, trang duyệt là giao diện của `tropero inbox` | Chờ |
| Ranh giới "mỏng" kiểm bằng mã | Chờ |
| Đóng gói, cài một lệnh, tài liệu, hướng dẫn nâng cấp | Chờ |
| Bảng đối chiếu cuối cùng (33 tool và năm mẫu làm việc) | Chờ |
| Chạy thử dài: nhiều ngày giả lập, và vài giờ thật trên Paseo | Chờ |
| Review toàn dự án, báo cáo cuối | Chờ |

## Vật cản

Chưa có.

## Chờ chủ xem

Các quyết định tôi đã tự chọn mà chủ có thể muốn đảo. Việc vẫn chạy theo lựa chọn đã ghi.

| # | Quyết định | Lý do | Đảo lại thế nào |
| --- | --- | --- | --- |
| 1 | Commit mang tên `sting9k` và email dạng `…+sting9k@users.noreply.github.com`, đặt riêng cho repo này (`git config` cục bộ) | Luật không đưa tên, email riêng ra dịch vụ ngoài; máy chưa đặt danh tính Git nào cho repo | `git config user.name` / `user.email` trong repo; lịch sử cũ sửa bằng `git rebase --root --exec` nếu cần |
| 2 | Lịch sử Git bắt đầu bằng bốn commit theo lớp (khung dự án, nền tảng, định nghĩa và room, điều phối), không tách theo G0–G5 | Trước đợt này chưa có commit nào, nên không dựng lại được ranh giới từng G một cách trung thực | Không cần đảo; từ đây mỗi phần việc một commit |
| 3 | Bỏ cụm ví dụ tên một host khác trong ROADMAP mục 7 | Cho chắc với luật không nhắc tên hệ thống gốc | Thêm lại tay nếu muốn |
| 4 | Agent phụ nghiên cứu tự ghi file trong `research/`; tôi đọc lại, kiểm các điểm quan trọng rồi mới dùng | Chép lại qua tay tôi tốn ngữ cảnh mà không thêm độ tin cậy. Agent phụ không viết mã và không quyết định | Không cần đảo |
| 5 | `gh` trên máy đang để tài khoản hoạt động là `sting9k` (trước là tài khoản khác) | Yêu cầu của đợt này | `gh auth switch` |
| 6 | CI không tự chạy khi push; đã thêm `workflow_dispatch` và chạy tay một lần, đạt trên Node 24 | Chưa rõ vì sao push không kích hoạt (repo private mới tạo) | Xem tab Actions của repo; chạy tay bằng `gh workflow run ci` |
| 7 | **Điều khoản của Claude Code**: trang pháp lý nói bên thứ ba không được định tuyến yêu cầu qua đăng nhập thuê bao thay người dùng, và hướng nhà phát triển Agent SDK sang khoá API. Room Claude của tropero mượn đăng nhập của chính người dùng trên chính máy họ qua một biến không có trong tài liệu (B8) | tropero chạy trên máy của người dùng, cho chính người dùng, không làm trung gian token. Tôi không phải luật sư; đây là chỗ chủ phải tự đọc và quyết trước khi phát hành 1.0 | Đổi room Claude sang chỉ nhận khoá API, hoặc bắt `tropero room login claude`. Chi tiết: `research/agent-cli-controls.md` |
| 8 | **D24**: lời của người gửi cho Lead được tropero chép nguyên văn vào lời giao của mọi agent trong cây, kể cả agent chạy trên provider khác (Pi) | Đây là cơ chế giữ đúng ý có bằng chứng mạnh nhất; nội dung vốn đã đi theo đường Lead kể lại | `intentMaxChars = 0` tắt hẳn |
| 9 | **D23**: agent không còn báo `failed`; chúng báo `partial` hoặc `not_done`. `failed` chỉ do hệ thống ghi | Tách "agent nói thật là chưa xong" khỏi "hệ thống hỏng" | Đổi enum của `report_result` |
| 10 | **D29**: bỏ "phiên kế nhiệm khi context lớn" khỏi G6, thay bằng gửi lại lời giao sau khi nén; phiên kế nhiệm làm ở G7 | Agent một nhiệm vụ không có ranh giới lượt để bàn giao | Làm lại theo kế hoạch cũ ở G7 |
| 11 | **D26**: cha chết thì các agent con còn mở bị dừng, kết quả của chúng gắn vào kết quả của cha | Không ai còn giữ kế hoạch để dùng kết quả của chúng; làn ghi không bị giữ vô chủ | Đổi sang "để chạy tiếp và báo lên ông" |

## Nhật ký mốc

| Ngày | Mốc |
| --- | --- |
| 2026-12-03 | G5 xong mã; 175 ca host giả, 40 ca Paseo thật. Bắt đầu đợt tự chủ |
| 2026-12-03 | Push lần đầu lên repo private. Bản sao sạch chạy `npm run check` đạt; sửa một phụ thuộc khai thiếu ở gói `cli` |
| 2026-12-03 | Review độc lập G5: sửa 10 lỗi (dọn phiên bị một phiên hỏng chặn, đổi việc mất khi host chập chờn, lệnh dừng cũ huỷ thế hệ mới, daemon chết vì `GET //`, vượt trần khi giao song song, sổ cái hỏng sau COMMIT lỗi, và bốn lỗi nhỏ). 184 ca host giả |
| 2026-12-03 | Bảy bản nghiên cứu và bản tổng hợp; D22–D29; G6 được viết lại trong ROADMAP |
