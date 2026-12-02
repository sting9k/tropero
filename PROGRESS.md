# Sổ việc tropero: G5 → G12

Sổ này là trạng thái thật của đợt làm tự chủ. Sau mỗi lần nén ngữ cảnh: đọc file này và [ROADMAP.md](ROADMAP.md) trước khi làm tiếp. Cập nhật sau mỗi việc.

Trạng thái của một việc: `Chờ` → `Đang làm` → `Chờ kiểm` (mã xong, còn thiếu kiểm trên Paseo thật hoặc review) → `Xong`.

Một G chỉ là `Xong` khi: đủ hạng mục và điều kiện hoàn thành trong ROADMAP, `npm run check` xanh, bộ kiểm Paseo thật xanh, có ca chạy dài giả lập, có review độc lập và đã xét từng phát hiện, ROADMAP có khối trạng thái kèm số đo, đã commit và push.

## Đang đứng ở đâu

- **Đang làm:** khởi động đợt tự chủ: sổ việc, Git, nghiên cứu nền, review G5.
- **Bước kế tiếp:** xét kết quả review G5 và sửa → commit, push G0–G5 → tổng hợp nghiên cứu thành quyết định cho G6 → sửa ROADMAP G6 → viết mã G6.
- **Agent phụ đang chạy nền (2026-12-03):** sách luật phần mềm, giáo án gốc, khảo sát orchestrator, bài viết và talk, cách viết prompt, giữ đúng ý qua các tầng, review G5. Mỗi cái ghi một file trong `research/` (trừ review).

## Bảng tổng

| G | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| G5 | Bằng chứng và tiếp tục | Chờ kiểm | Mã, kiểm host giả (175), kiểm Paseo thật (40), khối trạng thái: xong. Còn: review độc lập, commit, push |
| G6 | Uỷ quyền lồng nhau và sức khoẻ | Chờ | |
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
| Nghiên cứu nền: bảy mạch, ghi vào `research/` | Đang làm |
| Tổng hợp nghiên cứu thành `research/synthesis.md`: lấy gì, bỏ gì, vào G nào | Chờ |
| Mạch prompt: áp kết quả vào prompt Lead, lời giao việc, mô tả tool (trước G6) | Chờ |

## G5. Bằng chứng và tiếp tục

| Việc | Trạng thái |
| --- | --- |
| Tham chiếu kết quả, `files`, `read_evidence`, `attach_handoff`, `resume_agent` | Xong |
| Cổng `report_result` + ticket (D18), thang câu hỏi (D19), daemon có giám sát (D20) | Xong |
| Kiểm trên Paseo thật (40 ca) và khối trạng thái | Xong |
| Review độc lập, xét từng phát hiện, sửa | Đang làm |
| Commit, push | Chờ |

## G6. Uỷ quyền lồng nhau và sức khoẻ

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: độ sâu và độ rộng cây, phát hiện kẹt và lặp, ngân sách, nghỉ hưu context | Chờ |
| Quyết định D22+ và sửa ROADMAP trước khi viết mã | Chờ |
| Danh sách cho phép `agents` theo định nghĩa; `maxAgentDepth` kiểm bằng chuỗi sở hữu | Chờ |
| Cổng hoàn tất của cha dựng trên `report_result` | Chờ |
| Mang ý định xuống tầng dưới không qua diễn giải lại (mục tiêu gốc, tiêu chí nghiệm thu) | Chờ |
| Khai báo làn `writes`, từ chối làn chồng | Chờ |
| Ngân sách theo nhiệm vụ: cảnh báo và trần | Chờ |
| Sức khoẻ: đứng lâu, mất, kẹt ở bước giao; trạng thái `lost`, `unknown`; chung thang leo với D19 | Chờ |
| Nghỉ hưu context: chuyển giao sang phiên kế nhiệm | Chờ |
| Đối soát: agent có trong Paseo mà không có trong sổ cái | Chờ |
| Trả nợ: B5 (chỉ dẫn không tới thì báo chủ), B13 (dừng cây ba tầng trên Paseo thật), kiểm đường mất lease, `resume_agent` trên agent dừng giữa lượt, lượt đọc kết quả của Lead bị host giết | Chờ |
| Ca chạy dài giả lập cho cây nhiều tầng | Chờ |
| Kiểm Paseo thật, review độc lập, khối trạng thái, commit, push | Chờ |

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

## Nhật ký mốc

| Ngày | Mốc |
| --- | --- |
| 2026-12-03 | G5 xong mã; 175 ca host giả, 40 ca Paseo thật. Bắt đầu đợt tự chủ |
| 2026-12-03 | Push lần đầu lên repo private. Bản sao sạch chạy `npm run check` đạt; sửa một phụ thuộc khai thiếu ở gói `cli` |
