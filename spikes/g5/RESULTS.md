# G5: đo trước khi làm `resume_agent`

Ngày đo: 2026-12-03. Paseo 0.18.2, daemon thử ở `.g0/home`, cổng 6790. Agent: `claude/claude-haiku-5-5` và `pi/zai/glm-5.3-flash`.

## Câu hỏi

Tropero archive agent ngay sau khi kết quả của nó có biên nhận (D12). `resume_agent` cần tiếp tục đúng phiên đó. Chưa ai thử gửi tin cho một agent đã archive.

## Cách đo

Script: [resume-archived.mjs](resume-archived.mjs). Với từng provider:

1. Tạo agent, bảo nó nhớ một từ (`PINEAPPLE-7341`), chờ hết lượt.
2. `archive` agent.
3. Gọi `send()` tới agent đã archive, hỏi lại từ đó.
4. Chờ hết lượt, đọc trạng thái và phần cuối timeline.

Kết quả thô: [out-resume-claude.json](out-resume-claude.json), [out-resume-pi.json](out-resume-pi.json).

## Kết quả

| Bước | Claude Haiku | Pi GLM-5.3-flash |
| --- | --- | --- |
| Trạng thái sau `archive` | `closed`, có `archivedAt` | `closed`, có `archivedAt` |
| `send()` tới agent đã archive | Không lỗi | Không lỗi |
| Sau lượt mới | `idle`, `archivedAt` rỗng (tự bỏ archive) | `idle`, `archivedAt` rỗng |
| Agent còn nhớ từ đã dặn | Có: trả `PINEAPPLE-7341` | Có: trả `PINEAPPLE-7341` |
| `turnId` của các mục cũ | `null` | `null` |
| `turnId` của lượt mới | Có | Có |

## Kết luận dùng trong mã

- **Tiếp tục một agent đã archive chỉ cần gửi tin cho nó.** Không cần lời gọi bỏ archive riêng, và không cần tạo agent mới kèm lịch sử. `resume_agent` vì thế dùng lại đúng đường gửi tin của hộp thư đi.
- **Context của phiên được giữ** trên cả hai provider. Một agent được tiếp tục biết những gì nó đã làm.
- **Mục cũ mất `turnId` sau khi archive**, giống sau khi daemon khởi động lại (đã đo ở G3). Luật biên nhận của D6 đã tính tới điều này.
- Host giả được sửa theo: gửi tin cho phiên đã dừng thì phiên mở lại, mục cũ mất `turnId`. Hợp đồng `HostAdapter` có thêm một ca cho hành vi này, chạy trên cả host giả lẫn Paseo thật.

## Chưa đo

- Agent đã archive lâu (nhiều giờ, nhiều ngày) có còn tiếp tục được không. Paseo dọn runtime của phiên rảnh sau một giờ; lần đo này chỉ cách nhau vài giây.
- Agent bị archive **giữa lượt** (trường hợp `stop_agent`) rồi được tiếp tục: host giả đã kiểm, Paseo thật thì chưa.
- Chi phí của lượt đầu sau khi tiếp tục (prompt cache đã nguội hay chưa).
