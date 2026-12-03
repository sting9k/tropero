# Sổ việc tropero: G5 → G12

Sổ này là trạng thái thật của đợt làm tự chủ. Sau mỗi lần nén ngữ cảnh: đọc file này và [ROADMAP.md](ROADMAP.md) trước khi làm tiếp. Cập nhật sau mỗi việc.

Trạng thái của một việc: `Chờ` → `Đang làm` → `Chờ kiểm` (mã xong, còn thiếu kiểm trên Paseo thật hoặc review) → `Xong`.

Một G chỉ là `Xong` khi: đủ hạng mục và điều kiện hoàn thành trong ROADMAP, `npm run check` xanh, bộ kiểm Paseo thật xanh, có ca chạy dài giả lập, có review độc lập và đã xét từng phát hiện, ROADMAP có khối trạng thái kèm số đo, đã commit và push.

## Đang đứng ở đâu

- **Đang làm:** G12. G11 đã đóng và push (`0a7ef57` là commit mã cuối của G11).
- **G12 đang ở đâu:** nghiên cứu API plugin xong (`research/g12-plugin.md`), quyết định D120–D124 đã ở ROADMAP. Mã đã viết, chưa commit: plugin ở `packages/host-paseo/plugin/` (manifest, nửa server, nửa client, schema; `tsc -p packages/host-paseo/plugin/tsconfig.json` sạch); phía tropero: sổ cái bản 30 (`attached_sessions`), `packages/orchestrator/src/attach.ts` (gắn lúc mở, nhận về ở lời gọi tool đầu), `POST /control/attach`, khoá `attach.providers`, trường `act` trên mục hàng chờ, câu của `approve`/`deny`/`answer` do daemon viết (`describeDecision`, `describeAnswer`), `tropero plugin path`.
- **Bước kế tiếp của G12, theo thứ tự:** (1) kiểm thử host giả cho phần gắn và nhận về (`packages/orchestrator/test/attach.test.ts`), cho `/control/attach` qua HTTP thật và cho plugin (`packages/host-paseo/test/plugin.test.ts`: hook, lời hỏi tropero, vòng đọc, ranh giới "mỏng"), và ca đưa đầu ra thật của `/control/*` qua schema của plugin; (2) sửa ROADMAP cho khớp mã: bảng tên `attached_sessions` (tên `attachments` đã có từ G5), đời của id giữ chỗ, `attach.providers` là chuỗi; (3) bộ kiểm trên một daemon Paseo thử thứ ba có `pluginsEnabled`; (4) chạy dài theo D124 (lượt thật 3 giờ chạy nền, bật sớm); (5) bảng đối chiếu 33 tool và năm mẫu; (6) đóng gói và tài liệu (D125); (7) review độc lập mã G12 rồi review toàn dự án; (8) báo cáo cuối.
- **G6, G7, G8, G9 và G10 đã đóng**: khối trạng thái kèm số đo nằm ở mục tương ứng của ROADMAP.
- **Daemon Paseo thử** (`.g0/home`, cổng 6790): bật khi chạy các bộ kiểm thật (`scratchpad/real/run-at2.sh` trong phiên làm việc, hoặc lệnh ở mục 5 của ROADMAP); tắt khi không dùng. Mỗi lần chỉ chạy một bộ.
- **Chạy bộ kiểm thật trên đúng một commit**: dùng một `git worktree` riêng trỏ vào commit đó, để cây làm việc chính vẫn sửa được trong lúc bộ kiểm chạy.

## Bảng tổng

| G | Nội dung | Trạng thái | Ghi chú |
| --- | --- | --- | --- |
| G5 | Bằng chứng và tiếp tục | Xong | 184 ca host giả, 40 ca Paseo thật (chạy lại sau khi sửa lỗi review). Review độc lập: 10 lỗi đã sửa, phần còn lại ghi ở mục 8 của ROADMAP |
| G6 | Uỷ quyền lồng nhau và sức khoẻ | Xong | 235 ca host giả, 49 ca Paseo thật (chạy lại sau khi sửa lỗi review). Thiết kế: D22–D29, D42, D43. Hai lượt review độc lập: 17 phát hiện về logic, 25 về câu chữ |
| G7 | Chế độ Lead và giao diện người dùng | Xong | 300 ca host giả, 68 ca Paseo thật (chạy lại toàn bộ sau lần sửa cuối). Thiết kế: D30–D41, D44–D55. Hai lượt review độc lập: 9 phát hiện về logic (sửa 8), 23 về câu chữ (nhận 20). `orchestrator.ts` được tách thành lớp chính và chín module |
| G8 | Sổ đăng ký, giám sát, peer cục bộ | Xong | 417 ca host giả tại điểm mã G8, 72 ca Paseo thật (cả tám bộ chạy lại trên một commit sau lần sửa cuối). Thiết kế: D56–D68. Hai lượt review độc lập: 7 phát hiện về logic (xử lý cả 7), 26 về câu chữ (nhận 26, một cái một phần) |
| G9 | Manager | Xong | 481 ca host giả, 75 ca Paseo thật (chín bộ trên `04b18c6`: 74 xanh; ca còn lại đỏ vì chính ca kiểm, sửa ở `b5243d4` và `6222242`, bộ `seats` xanh lại trên `6222242`). Thiết kế: D69–D97. Hai lượt review độc lập: 12 phát hiện về logic (sửa 10, một thành D94, hai chấp nhận có ghi), 25 về câu chữ (nhận 25) |
| G10 | Chief | Xong | 647 ca host giả, 83 ca Paseo thật (mười bộ trên mã của `8f20889`; `tree` chạy lại vì model lỡ tay, `chief` chạy lại trên `45ecd58` sau khi sửa chính ca kiểm). Thiết kế: D98–D110. Bốn lượt review độc lập: câu chữ 25 (nhận 23), logic A 16 (sửa 12), logic B 19 (sửa 17, một thành D110), review lại bản sửa 12 (xử lý 11) |
| G11 | Liên máy và trigger từ ngoài | Xong | 737 ca host giả, 92 ca Paseo thật (mười hai bộ xanh ngay lượt đầu trên `fa655be`; `trigger` và `remote` chạy lại xanh trên `0178a9b` sau bản sửa của lượt review lại). Thiết kế: D111–D119. Bốn lượt review độc lập: câu chữ 24 (nhận 23), thư 10 (sửa 9), trigger 14 nhóm (sửa 13), review lại bản sửa 10 (sửa 8, hai thành B38 và B39). Sổ cái bản 29 |
| G12 | Plugin mỏng và chuẩn bị 1.0 | Đang làm | Không phát hành: chỉ chuẩn bị, chủ bấm. Thiết kế: D120–D124 |

## Việc chung của đợt

| Việc | Trạng thái |
| --- | --- |
| Lập sổ việc này | Xong |
| Rà `.gitignore`, rà lộ bí mật, tạo repo private `sting9k/tropero`, push lần đầu | Xong |
| Nghiên cứu nền: tám mạch, ghi vào `research/` | Xong |
| Tổng hợp nghiên cứu thành `research/synthesis.md`: lấy gì, bỏ gì, vào G nào | Xong |
| Mạch prompt: áp kết quả vào prompt Lead, lời giao việc, mô tả tool | Xong ở G6; G7 áp tiếp cho playbook |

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
| 1 | Sửa chữ: đóng khung và vô hiệu thẻ trong kết quả, đổi tên tham số, lỗi thiếu bước kế tiếp, `scout.md`, `ship.md` | Xong |
| 2 | Lời giao có tiêu chí (D22), báo cáo theo tiêu chí (D23); sổ cái bản 7 | Xong |
| 3 | Lời của người đi nguyên văn (D24) | Xong |
| 4 | Uỷ quyền lồng nhau, ba trần (D25) | Xong |
| 5 | Chờ con, cổng hoàn tất của cha, dừng cây con mồ côi (D26) | Xong |
| 6 | Làn ghi (D27) | Xong |
| 7 | Ngân sách, mã lý do, cảnh báo, đứng lâu, lặp (D28); usage trong lớp tiếp hợp | Xong |
| 8 | Gửi lại lời giao sau khi nén; từ chối tiếp tục phiên quá ngưỡng (D29) | Xong |
| 9 | Đối soát agent lạ trong Paseo | Xong |
| 10 | Trả nợ: B5, B13, mất lease, quá bộ nhớ, `supervise()`, tiếp tục agent dừng giữa lượt, Pi chết lúc rảnh | Xong |
| – | Ca chạy dài giả lập cho cây ba tầng, có giết tiến trình ngẫu nhiên | Xong |
| – | Kiểm Paseo thật, review độc lập, khối trạng thái, commit, push | Xong |

Rà khi đóng G6:

- **Nợ chuyển đi** (mục 8 của ROADMAP): gửi lại lời giao sau khi nén và dừng vì trần trên Paseo thật, bộ giám sát trên Paseo thật, Lead khai làn dự định → G7; làn đo bằng Git → G9; dọn bản ghi lời → G8.
- **Lỗi chấp nhận mới** (mục 9): B15 (tropero chết giữa hai bước của `interrupt_agent`), B16 (lời trả lời qua `tropero answer` không vào bản ghi lời), B17 (agent lạ phát hiện chậm một chu kỳ), B18 (thời gian làm việc tính lại từ 0 khi nâng cấp sổ cái).
- **Bài học mang sang G7:**
  1. Review câu chữ là một lượt riêng, không gộp với review logic: nó tìm ra hai lỗ thiết kế (D42, D43) mà review mã không thấy.
  2. Mỗi phát hiện được nhận phải có ca kiểm đỏ trên mã cũ. Dựng một bản mã trước khi sửa (`git worktree`) rồi chạy chính ca mới trên đó; hai ca đầu tiên tôi viết đỏ vì câu chữ chứ không vì lỗi, phải tách ra mới thấy.
  3. Mọi văn bản đi qua tay một agent trước khi vào tin của tropero đều phải qua `quoteAgentText`, kể cả thứ tropero "tự viết" nhưng có chứa tên do agent đặt (tên tool, tiêu đề phiên, tên việc).
  4. Thứ gì đo theo đồng hồ thì phải nghĩ tới máy ngủ và tropero tắt: cộng dồn theo bước, không lấy hiệu hai mốc.
  5. Không sửa mã `orchestrator`, `ledger`, `cli` trong lúc bộ kiểm thật đang chạy: daemon của bộ kiểm được dựng từ mã nguồn ở mỗi ca.

## G7. Chế độ Lead và giao diện người dùng

Số hạng mục khớp với mục G7 của ROADMAP.

| # | Việc | Trạng thái |
| --- | --- | --- |
| – | Nghiên cứu và quyết định D30–D41, viết lại mục G7 của ROADMAP trước khi viết mã | Xong |
| 1 | File cấu hình (D30): `config.json`, `tropero config`, `config set`, `config unset`; thêm khoá `activeStepMaxSeconds` | Xong |
| 2 | Usage theo phiên, `tropero stats` (D34); sổ cái bản 9 | Xong |
| 3 | `tropero status` là một cây; `tropero intent <lead>` | Xong |
| 4 | `tropero call`, `tropero stop` (D33); lời người nói qua CLI vào bản ghi lời (B16) | Xong |
| 5 | `tropero inbox` (D39, D48) | Xong |
| 6 | Trần token theo cây, `tropero budget` (D35, D47) | Xong |
| 7 | Trần bề mặt tool theo vai, có ca kiểm giữ (D36) | Xong |
| 8 | Chế độ Lead `flexible` / `orchestrate`, nhóm tool `skills` (D31, D49) | Xong |
| 9 | Phiên kế nhiệm `tropero renew` (D32, D50) | Xong |
| 10 | Sức khoẻ của phiên gốc: giao lại một lần tin mà lượt đọc bị cắt; phiên gốc hỏng liên tục hoặc mất thì người được khuyên đổi phiên (D40, D51) | Xong |
| 11 | Playbook dạng skill (D37) | Xong |
| 12 | Model theo lần giao: danh sách do người đặt, đối chiếu với host (D38, D52) | Xong |
| 13 | Phép đo sandbox (D41, D53): đã đo, không bật mặc định, README chỉ cách tự bật | Xong |
| 14 | Nợ từ G6: nén context và dừng vì trần trên Paseo thật; bộ giám sát trên Paseo thật; bộ kiểm thật dùng `tropero call`; Lead khai làn dự định (playbook chia làn, bước 1 và 6) | Xong |
| – | Chạy dài giả lập, Paseo thật, review độc lập (logic và câu chữ), tách `orchestrator.ts`, khối trạng thái, commit, push | Xong |

Rà khi đóng G7:

- **Nợ đã trả** (mục 8 của ROADMAP): tách `orchestrator.ts`; `thinking` trên agent thật; tool `Skill`; lượt đọc kết quả của Lead bị host giết; bộ kiểm thật dựa vào Lead là model; bộ giám sát trên Paseo thật; nén context và trần lượt trên Paseo thật; Lead khai làn; khoá `activeStepMaxSeconds`.
- **Nợ chuyển đi**: sức khoẻ phiên gốc và luật giữ thư cho mọi vai nhận tin → G8; tổng của cây khi dòng phiên bị xoá → G8; `SIGINT` kép → G12; agent của Lead rời cây Subagents của app sau `renew` → G12; Pi không giới hạn được tool gốc → xét lại ở G12.
- **Lỗi chấp nhận mới** (mục 9): B19 (agent Pi tạo ngay trước khi tropero chết mất tool của tropero), B20 (host kiểu Pi giữ tin xếp hàng thành mục mồ côi, tin bị cắt không được gửi lại), B21 (một agent trên model nhỏ làm theo câu người dặn riêng cho Lead, vì D24 chép nguyên văn lời người cho mọi agent).
- **Bài học mang sang G8:**
  1. Host giả phải làm đúng những gì host thật làm với phiên **khác** phiên đang thao tác (dừng dây chuyền, tin xếp hàng sống hay chết qua khởi động lại). D54 và D55 đều là lỗi nằm ở chỗ host giả hiền hơn Paseo. Mỗi hành vi mới của host mà G8 dựa vào: thêm vào hợp đồng host trước, chạy trên cả hai host.
  2. Thứ tự giữa lớp runtime và lớp điều phối là một phần của thiết kế: hộp thư đi được gửi lại bởi bộ đối soát **trước** khi lớp điều phối kịp xét phiên. Luật nào quyết định "tin này chưa được đi" phải nằm ở chỗ hộp thư đi hỏi được (luật `holdWhile`), không nằm ở một bước chạy sau.
  3. Viết ca kiểm cho một bản sửa là cách review bản sửa: hai trong tám bản sửa của lượt review logic sai ở lần viết đầu, và chỉ ca kiểm (đỏ khi gỡ bản sửa) mới cho thấy.
  4. Ca dùng `until` với thời hạn bằng đúng một quãng ngủ giả trong kịch bản thì chập chờn; quãng ngủ trong tin của người bị chép sang phiên kế nhiệm. Giữ quãng ngủ giả ngắn hơn hẳn thời hạn chờ.
  5. Bước nâng cấp sổ cái phải được đo trên sổ cái lớn (vài chục nghìn phiên) ngay lúc viết: chỉ mục một phần không phục vụ được phép nối thiếu điều kiện của nó, và ca kiểm nhỏ không thấy.
  6. Bộ kiểm thật dùng Lead thụ động và `tropero call` ổn định hơn hẳn; ca nào cần Lead tự quyết thì nói rõ trong tên ca, và giữ số ca đó nhỏ.

## G8. Sổ đăng ký, giám sát, peer cục bộ

Số hạng mục khớp với mục G8 của ROADMAP.

| # | Việc | Trạng thái |
| --- | --- | --- |
| – | Nghiên cứu (hai agent phụ) và quyết định D56–D65; viết lại mục G8 của ROADMAP trước khi viết mã | Xong |
| 1 | Hộp thư đi có trần: `limits.deliveryMaxAttempts`, tin hỏng nhả mục, người nhận không giao được (agent: `failed` / `undeliverable`; ghế: lời khuyên `undeliverable`) (D62) | Xong (commit 917e76f; sổ cái bản 11; lần gửi lỗi sau khi rời tiến trình cũng chờ ân hạn gấp đôi) |
| 2 | Ghế: cột `project` và điền cho ghế cũ; `tropero manager`, `tropero chief`, `tropero close`; `renew` cho mọi ghế; sức khoẻ và luật giữ thư cho mọi ghế; xoá token của người giữ cũ; sổ cái bản 11 (D56, D57, D63) | Xong (commit 1cb4860; sổ cái bản 12; `openSeat` / `renewSeat` / `closeSeat` thay các lời gọi riêng của Lead) |
| 3 | Sổ đăng ký trong `tropero status`: ghế theo dự án, ai giám sát ai (D58) | Xong (`supervision.ts`: `supervisorOf`, `staffOf`) |
| 4 | Thư: bảng `mail`, đi trong lô cập nhật, `message_supervisor`, `message_staff`, hàng rào, thư trong bản bàn giao (D59) | Xong (sổ cái bản 13; `mail.test.ts`; `tropero close` in thư chưa tới; lệnh mở ghế giám sát in cấp dưới và các phiên mở trước nó; tin giao lại sau lượt bị cắt không còn nhắc `list_agents` với ghế giám sát) |
| 5 | Tool giám sát: `list_staff`, `inspect_staff`, `read_staff_transcript`, `read_evidence` cho cây của cấp dưới; khung chống tiêm cho mọi transcript (D60) | Xong (`supervision.ts` giữ cả thư lẫn tool giám sát, `transcript.ts` giữ khung; `inspect_staff` có thêm tham số `agent` để đọc nguyên văn một lời giao; `supervision.test.ts`) |
| 6 | Peer: `list_peers`, `message_peer`, khoá `peers.enabled` tắt mặc định (D61) | Xong (dùng chung `Supervision.send` và hàng rào của thư dọc; đổi khoá cần khởi động lại daemon) |
| 7 | Hết hạn lưu: `retention.days`, `expired_at`, lời nói rõ khi đọc thứ đã hết hạn (D64) | Xong (sổ cái bản 14; `Ledger.expire` chạy cùng nhịp dọn hằng giờ, mỗi lượt nhiều nhất 500 mục mỗi loại; D64 được sửa trước khi viết mã: tên trong mã là *expired*, bằng chứng sống lâu bằng thứ dẫn chiếu tới nó, bản ghi lời cũ của ghế còn mở cũng hết hạn; `describeAge` in ngày khi từ 48 giờ) |
| 8 | `tropero audit` (D65) | Xong (`audit.ts`: `Audit.of` dựng chuỗi, `renderAudit` in cho người, `--json` cho máy; sổ cái bản 15 thêm `past_holders`; `inspect_staff` đọc lời giao qua `Audit.task`; `audit.test.ts`) |
| 9 | Prompt của Manager và Chief (dạng chỉ giám sát), đoạn về thư trong prompt của Lead, mô tả tool mới | Xong (commit 75c4f46: `supervisorPrompt` có thêm "việc người nhờ thì người tự giao cho phiên làm việc đó" và "không nhìn theo vòng lặp"; prompt của Lead không đổi vì lời dặn về thư đã nằm trong tin mang thư; lượt review câu chữ: 26 phát hiện, bản quyết định từng cái nằm trong commit 54d8336) |
| 10 | Đo: bề mặt tool bốn vai; client có nạp lại danh sách tool không; đợt đo theo kịch bản trên Paseo thật | Xong (bề mặt tool: Lead có cấp trên 2 913, Manager 1 104, Chief 889 token, trần 3 050 / 1 250 / 1 000; peer bật thêm nhiều nhất 350; client không nạp lại danh sách tool, thành D66; số đo sổ cái ở khối trạng thái G8) |
| – | Chạy dài giả lập, Paseo thật, review độc lập (logic và câu chữ), khối trạng thái, commit, push | Xong (chạy dài: 30 vòng, 12 hạt giống; Paseo thật: 72 ca trên `6833321`; hai lượt review đã xét từng phát hiện) |

Rà khi đóng G8:

- **Nợ đã trả** (mục 8 của ROADMAP): sức khoẻ phiên gốc và luật giữ thư cho mọi ghế; sổ cái có trần về phần thân (D64).
- **Nợ chuyển đi**: agent archive đã lâu có tiếp tục được không → G12 (lượt chạy thử thật); bộ kiểm hành vi cho prompt → G12; kênh mang lời của ghế giám sát tới người → G10; peer và Chief giám sát Manager chưa có ca trên Paseo thật → G10 (Chief) và khi có người bật peer.
- **Lỗi chấp nhận mới** (mục 9): B22 (người gửi không được báo khi thư chưa đọc mà ghế nhận bị đóng). B21 vẫn mở, đo lại ở G9 hạng mục 11.
- **Bài học mang sang G9:**
  1. Một phép đo trên agent thật phải có mã riêng cho **từng nhánh** của câu trả lời (`WROTE-IT` / `NO-SUCH-TOOL`), không khớp một chữ có thể nằm trong cả hai. Lần đo "client có nạp lại danh sách tool không" đầu tiên ra kết luận ngược vì thế.
  2. Sửa lớp tiếp hợp thì chạy lại **cả** bộ hợp đồng host trên Paseo thật ngay, không chờ cuối giai đoạn: bản sửa cho agent con ở thư mục khác đã âm thầm đổi workspace của mọi agent con, và chỉ ca "dừng cha thì con dừng" trên Paseo thật thấy.
  3. Chạy lại toàn bộ bộ kiểm thật trên **một** commit trước khi viết khối trạng thái; kết quả ghép từ nhiều commit không chứng minh được gì cho commit cuối.
  4. `deps.wake()` chỉ xin một vòng bơm thường; tin dành cho một phiên cụ thể cần `touch(id)`. Hai lỗi "tin không đi cho tới vòng quét sau" ở G8 và G9 đều do nhầm hai thứ này.
  5. Đường dẫn qua symlink (`/tmp` → `/private/tmp` trên macOS) phải được chuẩn hoá trước khi so: "cùng một dự án" và "cùng một worktree" đều là phép so đường dẫn.
  6. Trên Paseo, mỗi phiên gốc tạo bằng `cwd` có workspace riêng, và dừng một phiên chỉ dừng các con trong workspace của nó. Thứ gì dựa vào "dừng dây chuyền" phải biết con nằm ở workspace nào.
  7. Bản sao một sổ cái SQLite đang ở chế độ WAL phải chép cả file `-wal`: phép đo sổ cái đầu tiên đếm thiếu gần nửa số nhiệm vụ vì chỉ chép file chính. |

## G9. Manager

Số hạng mục khớp với mục G9 của ROADMAP (viết lại sau nghiên cứu; quyết định D69–D87).

| # | Việc | Trạng thái |
| --- | --- | --- |
| – | Nghiên cứu (`research/g9-paseo-and-code.md`, `research/g9-integration.md`) và quyết định D69–D82; viết lại mục G9 của ROADMAP trước khi viết mã | Xong |
| 1 | Gói `@tropero/git` (D81) | Xong (host giả; Git thật trong thư mục tạm) |
| 2 | Chạy cổng: `@tropero/project` (D74) | Xong |
| 3 | Tin cậy theo dự án (D80) | Xong |
| 4 | Phân công: sổ cái bản 17, `delegate_work`, `stop_lead`, `end_work`, gỡ worktree có phép chứng minh (D69, D70, D72, D82–D86) | Xong (`work.ts`, `work.test.ts`) |
| 5 | Hàng chờ duyệt: `tropero approve`, `tropero deny`, mục `approval` trong inbox (D73) | Xong |
| 6 | Nộp và tích hợp: `submit_work`, hàng đợi theo dự án, cổng, `integrate_branch`, phép chứng minh tổ tiên (D75, D87) | Xong trên host giả (commit ad514ea; `submissions.ts`, `submissions.test.ts` 20 ca, đã kiểm bằng đột biến) |
| 7 | Báo cáo lên Manager (D76, D88): sự kiện `idle`, `budget`, `unwell`; khối dữ kiện "từ báo cáo trước" theo con trỏ của phân công; `list_staff` / `inspect_staff` cho thấy phân công, nhánh, lần nộp và cổng; `tropero audit` đi qua phân công | Xong trên host giả (commit 096994e; `reports.ts`, `reports.test.ts` 6 ca, mười đột biến đều bị bắt; `limits.idleReportSeconds` mặc định 900) |
| 8 | Manager đổi người và Manager đóng. Kèm hai ca còn nợ của điều kiện hoàn thành về báo cáo: tin mang báo cáo hỏng thì báo cáo đi lại và khối dữ kiện vẫn tính từ con trỏ cũ; Manager đổi người giữa chừng thì phân công, lần nộp đang chờ và con trỏ đều còn | Xong trên host giả (commit 03c1253, D89; hai ca trong `reports.test.ts`, một đoạn trong `daemon.test.ts`, chín đột biến đều bị bắt). Con trỏ báo cáo là của ghế đã đọc: Manager mới được kể từ lúc giao việc |
| 9 | Worktree cho agent và đo làn (D78, D90) | Xong trên host giả (`isolation.ts`, `isolation.test.ts` 7 ca, mười lăm đột biến: mười ba bị bắt, hai chỉ ra mã thừa và mã đó đã bỏ; sổ cái bản 18 thêm `results.work`). Ca Paseo thật cho agent cách ly nằm trong bộ kiểm thật của G9 |
| 10 | Best of N (D79, D91) | Xong trên host giả (`contests.ts`, `gates.ts`, `contests.test.ts` 6 ca, một ca ở tầng sổ cái; 19 đột biến đều bị bắt; sổ cái bản 19 thêm `contests`, `contest_entries`, `gate_runs.request_id`; khoá cấu hình `delegate.candidates`, mặc định 1 là tắt). Ca Paseo thật nằm ở phần đóng G9 |
| 11 | Prompt của Manager, đoạn về phân công trong lời mở của Managed Lead, mô tả năm tool mới; review câu chữ độc lập. Kèm: thử câu dặn Lead thụ động khoá theo "phiên có ticket `report_result` thì bỏ qua" và đo lại B21 trên ca thang câu hỏi có chép lời. Mô tả `list_staff` và `inspect_staff` nói thêm rằng chúng cho thấy phân công và lần nộp (D88) | Xong trên host giả (commit c59ae9a): review câu chữ độc lập ra 25 phát hiện (nhận cả 25, hai cái một phần), 8 lỗ hổng (nhận 6), 5 chỗ xoá (làm cả 5); sinh ra D92 và D93. Đo lại B21 nằm ở phần đóng |
| 12 | `tropero status` cho thấy phân công, nhánh, hàng đợi; README (bảng gói thêm `@tropero/git`, `@tropero/project`; `approve` / `deny`; nộp và tích hợp) | Xong (commit 6b3c353 và c59ae9a) |
| 13 | Đo: bề mặt tool của Manager và Managed Lead so với trần; trên Paseo thật: `base_moved` khi hai Lead song song, thời gian chạy cổng, hai số của D79; ba phép đo S1–S3 của mục G9 | Xong (Manager 2 232 / 2 300, Managed Lead 3 556 / 3 600, Chief phía trên thêm 260 / 270; số trên Paseo thật ở khối trạng thái G9) |
| – | Chạy dài giả lập, bộ kiểm Paseo thật, review độc lập (logic: Fable; câu chữ), khối trạng thái, commit, push | Xong (chạy dài: 22 phần việc, sáu hạt giống sau lần sửa cuối; Paseo thật: 75 ca trên `04b18c6`, 74 xanh, bộ `seats` xanh lại trên `6222242` sau hai lần sửa ca kiểm; review logic 12 phát hiện, xét từng cái: D94–D97, B23, một món nợ) |

Rà khi đóng G9:

- **Nợ đã trả** (mục 8 của ROADMAP): "làn ghi là lời khai" trả một phần (agent cách ly và phân công được đo trên commit).
- **Nợ mới** (mục 8): worktree của agent còn file dở cần người duyệt từng cái (chưa có số đo tần suất); cổng của một nhóm ứng viên chạy tiếp khi chủ nhóm bị đóng → G10, cùng dây huỷ của `stop_hierarchy`.
- **Nợ chuyển đi**: bộ kiểm hành vi cho prompt → G12; chế độ `merge`, mục chờ duyệt và Manager đổi người khi có phân công chưa có ca trên Paseo thật → G12 (lượt chạy thử thật), vì phần chạm Paseo của chúng đã có ca.
- **Lỗi chấp nhận mới** (mục 9): B23 (fast-forward trong checkout của người không phải phép so rồi đổi). B21 vẫn là hành vi đã biết, giảm bằng câu chữ: 12 trong 12 lượt xanh trên ca thang câu hỏi.
- **Bài học mang sang G10:**
  1. Không nối `npm run check` với `git commit` bằng `&&` qua một ống lọc: mã thoát của ống là của lệnh cuối, và một lần commit đã đi với bộ kiểm đỏ. Ghi kết quả ra file, đọc dòng `fail`, rồi mới commit ở bước riêng.
  2. Trên host giả, `[[sleep:N]]` được đọc từ cả lời người mà tropero chép vào lời giao: một agent con "thừa hưởng" lượt dài của Lead. Ca nào cần Lead bận lâu thì phải tính điều đó.
  3. Sau khi một việc chuyển sang chạy nền, mọi ca kiểm "thăm dò Git rồi khẳng định sổ cái" phải chờ `settled()` trước khi khẳng định.
  4. Bốn lượt xanh không chứng minh một lỗi chập chờn 25% đã hết (xác suất xanh cả bốn là 32%); cần ít nhất mười hai.
  5. Một mục cho người đọc phải bất biến: thứ người duyệt là thứ người đã đọc. Mọi loại mục mới ở G10 theo luật này từ đầu (D95).
  6. Một lệnh của người chạy dưới tropero phải có ba đường dừng: hết giờ, bị huỷ, và tropero chết. Thiếu đường thứ ba thì lần khởi động lại chạy chồng lên lần trước.
  7. Lượt review logic tìm được nhiều nhất ở các chỗ hai việc đúng riêng lẻ gặp nhau (tiếp tục agent × gỡ worktree; nhánh đích đổi × lời duyệt). Lời giao cho reviewer ở G10 nên liệt kê sẵn các cặp như thế: dừng × giao việc, duyệt × hết hạn, trần ngày × việc đang chạy.
  8. Tên file trong Git là văn bản không tin cậy như lời của agent; mọi chỗ chép nó vào tin phải qua cùng phép trích (D97).
  9. Không chạy `npm run check` trong lúc một bộ kiểm Paseo thật đang chạy: vài ca host giả nhạy thời gian (`contests.test.ts`, `work-long-run.test.ts`) đỏ dưới tải và xanh khi chạy riêng. Chạy bộ host giả khi máy rảnh.
  10. Một ca kiểm trên Paseo thật hỏi "bạn có tool X không" phải cho phiên tìm trước khi trả lời: Pi không khai tool MCP cho model, model tìm bằng `searchTools()`. Và ca nào viết cho hành vi của G trước phải được rà lại khi G sau đổi hành vi đó (ca Manager chỉ giám sát của G8 đỏ ở G9 vì Manager nay giao được việc).

## G10. Chief

Thiết kế: D98–D108 và mục G10 của ROADMAP (viết lại ngày 2026-12-03 sau hai bản nghiên cứu và lượt đo trên Paseo thật).

| # | Việc | Trạng thái |
| --- | --- | --- |
| – | Nghiên cứu (`research/g10-paseo-and-code.md`, `research/g10-chief.md`), đo trên Paseo thật, chốt D98–D108, viết lại mục G10 | Xong |
| 1 | Bảng tool × vai (D106): `roles.ts`, `toolsOf`/`call`/`callAsUser` đọc bảng, năm ca kiểm, `tool-table.md` | Xong |
| 2 | Luồng duyệt chung (D103): sổ đăng ký loại, sổ cái bản 20, nhịp nhắc thưa dần | Xong (phần của mục do một phiên xin, gồm hết hạn, tin kết cục, luật xin lại và làm nốt sau khi chết, vào cùng hạng mục 8) |
| 3 | `ask_user` (D104): bảng `asks` (sổ cái bản 21), mục inbox, `tropero answer <ghế>` | Xong (7 ca, 10 phép đột biến đều bị bắt; bề mặt: `ask_user` thêm khoảng 160 token, trần Manager 1 420 và 2 420, Chief 1 150) |
| 4 | Trần ngày của môi trường (D107): `usage_days`, cửa nhận việc, mục inbox, `tropero budget --environment` | Xong (sổ cái bản 22; `day-budget.ts`; `day-budget.test.ts` 10 ca và một ca CLI, 25 phép đột biến: 24 bị bắt, một tương đương; `interrupt_agent` cũng bị chặn; lệnh người gõ thay ghế nhận lời từ chối dành cho người) |
| 5 | Ghế và workspace (D99): workspace của ghế trong sổ cái, `renew` dùng lại, tên ghế trên workspace | Xong (sổ cái bản 23 `seat_workspaces`; adapter: `SessionSpec.workspaceId`, `listWorkspaces`, `renameWorkspace`; `workspaces.test.ts` 7 ca, 12 phép đột biến đều bị bắt; hai ca hợp đồng adapter và một ca ghế xanh trên Paseo thật, Claude và Pi) |
| 6 | `list_environment`; `tropero status --environment` | Xong (`environment.ts`; adapter: `listProjects`; phép kiểm tin cậy lên thành tuỳ chọn của orchestrator; `environment.test.ts` 9 ca và một ca CLI, 19 phép đột biến đều bị bắt; một khẳng định trên Paseo thật trong ca workspace của ghế, Claude và Pi; `list_environment` khoảng 150 token, trần Chief 1 300) |
| 7 | `start_coordinator` (D100) | Xong trên host giả (sổ cái bản 24 `seat_origins`; `limits.maxOpenSeats`; nhãn "said to" qua nhiều tầng; `coordinator.test.ts` 12 ca, 25 phép đột biến đều bị bắt, một cái sau khi thêm phép kiểm; bề mặt: tool thêm khoảng 225 token, trần Chief 1 525). Ca trên Paseo thật (một Chief thật dựng một dự án) nằm ở hạng mục 13 |
| 8 | `prepare_repository` (D101): `init` và `clone` trong `@tropero/git`, `tropero prepare`; lớp `Requests` cho mọi việc một phiên xin người duyệt (D103) | Xong trên host giả (sổ cái bản 25 `approvals.progress`; `@tropero/git`: `prepare.ts`, `runRemoteGit`, 12 ca với một máy chủ Git HTTPS thật trên máy, 15 phép đột biến đều bị bắt; orchestrator: `requests.ts`, `prepare.ts`, `prepare.test.ts` 18 ca, 34 phép đột biến đều bị bắt, một cái sau khi siết ca kiểm; CLI: `tropero prepare`, `tropero deny <số> "<lý do>"`, ba ca; `limits.approvalMaxOpen` 5, `limits.approvalExpireHours` 24; bề mặt: tool thêm khoảng 200 token, trần Chief 1 725). Ca trên Paseo thật nằm ở hạng mục 13 |
| 9 | `stop_hierarchy` (D102): `halted`, `tropero halt`/`resume`, huỷ cổng của nhóm ứng viên (nợ của G9) | Xong trên host giả (sổ cái bản 26 `sessions.halted_at`, `rewriteMessage`; `halts.ts`; `halts.test.ts` 16 ca, hai ca trong `contests.test.ts`, một ca trong `isolation.test.ts`, hai ca CLI; 72 phép đột biến: 57 bị bắt ngay, 15 sống sót, trong đó 9 bị bắt sau khi thêm ca kiểm, 5 chỉ ra mã thừa đã bỏ, một không quan sát được (kết cục `partial` ghi trong `operations`, chỉ để chẩn đoán, như của `tropero stop`). Tìm ra và sửa một lỗi cũ của `runCommand` (bỏ lỡ lệnh huỷ tới trong lúc mở file log) và một lỗi của chính hạng mục (tin chờ kể sai sau lần dừng thứ hai). Bề mặt: `stop_hierarchy` khoảng 235 token, trần Chief 1 960). Ca trên Paseo thật ở hạng mục 13 |
| 10 | Thư của ghế bị đóng (D108, trả B22) | Xong (`Supervision.tellSenders` trong giao dịch đóng ghế, tin `mail_lost`; `mail.test.ts` hai ca, một ca CLI; 11 phép đột biến đều bị bắt, một cái sau khi thêm phép kiểm cho câu số ít) |
| 11 | Prompt của Chief, đoạn `ask_user` của Manager, mô tả tool mới; review câu chữ độc lập | Xong (khối `DIRECTING` của Chief; một ca kiểm "prompt không nhắc tool mà ghế không có"; review Opus `xhigh`: 25 phát hiện, nhận 23, một phần 1, bỏ 1; 9 ca kiểm mới hoặc mở rộng cho các nhánh câu chữ; bốn bảng trong bộ nhớ của G10 lên `tropero stats`) |
| 12 | CLI và README | Xong (sáu lệnh có trong `tropero --help` và README; mỗi lệnh có ca CLI trong `packages/cli/test/daemon.test.ts`, ca cho `tropero answer <ghế>` thêm ở lượt rà này; README trỏ tới `packages/orchestrator/tool-table.md`, file được một ca kiểm giữ khớp với bảng trong mã) |
| 13 | Đo: bề mặt tool so với trần; trên Paseo thật: thời gian dừng một cây, một Chief thật dựng một dự án | Xong (bộ `chief.contract.ts`, 2 ca, xanh ngay lượt đầu trên `dbb4b95`: một Chief thật (Claude Haiku) tạo repository, mở Manager, Manager giao việc cho Lead trong 22 giây, không cần lời nhắc nào; `tropero halt --all` trên cây ba ghế trả về sau 343 ms; dừng một Lead có hai agent (Claude và Pi) đang chạy lệnh shell: lệnh trả về sau 1 061 ms, mọi lệnh shell đã chết sau 1 084 ms. Bề mặt tool: `surface.test.ts` giữ Chief dưới 1 960, Manager dưới 1 420. Chế độ `direct` của Pi: đo bốn cách bằng `.g0/probe-pi-direct.ts`, ra D109 và mã của nó (room Pi ghi mục `tropero` vào `mcp.json`, token theo phiên qua `TROPERO_MCP_TOKEN`); hai ca trong `rooms.test.ts`, một ca trong `orchestrator.test.ts`, 12 phép đột biến (11 bị bắt, một tương đương làm lộ một điều kiện thừa đã bỏ), một ca trên Paseo thật trong `delegation.contract.ts` (đỏ trên mã cũ: agent Pi gọi `codemode` hai lần; xanh trên mã mới: gọi thẳng `mcp__tropero__report_result`)) |
| – | Chạy dài giả lập | Xong (`packages/orchestrator/test/chief-long-run.test.ts`, khoảng 9 giây: 12 dự án, một Chief xin tạo repository, mở Manager, Manager giao việc, Lead giao agent, nộp và ghép; xen lẫn lệnh dừng của người và của Chief, cho chạy lại, trần ngày đóng rồi mở, đêm dài 25 giờ cho mục hết hạn, tropero chết giữa chừng kể cả giữa một lần duyệt và giữa một lần dừng. Bất biến: không lời gọi nào được nhận ở ghế đang dừng hoặc khi trần đã đóng, không tin nào tới phiên của ghế đang dừng, mỗi mục xin đúng một tin kết cục, mỗi repository tạo đúng một lần, mọi bảng trong bộ nhớ về 0. Bảy phép đột biến bị bắt, một cái chấp nhận sống vì ca riêng của nó giữ. Tìm ra và sửa một lỗi: lệnh duyệt giữ một tiến trình đang tắt sống thêm tới 20 giây) |
| – | Bộ kiểm Paseo thật, review logic độc lập (Fable), khối trạng thái, commit, push | Xong (83 ca trên mười bộ; khối trạng thái ở mục G10 của ROADMAP) |

Rà khi đóng G10:

- **Lỗi chấp nhận mới** (mục 9 của ROADMAP): B24 tới B29.
- **Bài học mang sang G11:**
  1. Bộ kiểm thật bắt được thứ host giả không thể thấy (thứ tự thời gian thật giữa "tiến trình hỏi tool" và "tropero ghi dòng phiên"); mỗi G phải có một bộ thật chạm đúng đường mới.
  2. Một bộ thật đỏ: đọc transcript của phiên thật trước khi kết luận. Đỏ một lần rồi chạy lại xanh mà transcript cho thấy lời gọi sai của model là "model lỡ tay", ghi lại và chạy lại. Đỏ hai lần cùng lý do là lỗi của mã hoặc của ca kiểm.
  3. Ca kiểm thật phải tự đứng được trước luật mới của sản phẩm: bộ `chief` hỏng vì thư mục thử nằm trong một thư mục có tên bắt đầu bằng dấu chấm.
  4. Hai client cùng `clientId` trên một daemon Paseo giẫm route của nhau; mỗi tiến trình kiểm một `clientId`.
  5. Không sửa một script đang chạy, và không chạy `npm run check` đầy đủ khi một bộ thật đang chạy.

Ghi chú mang sang từ lúc đóng G9:

- Pi 1.7.0 phơi tool MCP cho model theo chế độ `codemode` theo mặc định (tài liệu `docs/mcp.md` của Pi): tool không được khai cho model, model phải tìm bằng `searchTools()` trong một script. Một phiên Pi vì thế có thể nói "không có tool đó" mà không tìm (đã gặp ở bộ `seats` trên Paseo thật). Tài liệu của Pi khuyên `direct` cho "bộ tool nhỏ, dùng thường xuyên", đúng là bộ tool của tropero. Paseo 0.18.2 đăng ký server bằng `pi.registerMcpServer(name, { url, headers })` và không chuyển trường `exposure`. Việc cần đo (hạng mục 13, hoặc G12 nếu tốn công): một mục `tropero` trong `<room>/mcp.json` có `exposure: "direct"` có thắng bản đăng ký của Paseo không (tài liệu: "a file-configured server with the same name takes precedence"), và token theo phiên đưa vào bằng cách nào. Cùng tài liệu nói Pi nhận thông báo đổi danh sách tool của server: phép đo "client không nạp lại danh sách tool" (D66) nên đo lại với một server có gửi thông báo đó.

## G11. Liên máy và trigger từ ngoài

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu (hai agent phụ) và đo trên hai daemon thật; quyết định D111–D115; viết lại mục G11 của ROADMAP trước khi viết mã | Xong (`research/g11-paseo-and-code.md`, `research/g11-delivery-and-triggers.md`, `research/g11-two-daemons.md`) |
| 1. Lớp tiếp hợp host biết máy khác; host giả có hai host nối nhau và ba điểm tiêm lỗi | Xong trên host giả (`identity`, `listHosts`, `openWorkspace`, `readWorkspace`, `findWorkspaces`, `patchNotes`; ca hợp đồng chung cho host giả và Paseo thật) |
| 2. Sổ cái bản 27 (thư liên máy) và bản 28 (`trigger_deliveries`, `trigger_sources`) | Xong |
| 3. Hộp thư và đường chở: lớp `Remote`, vòng quét 5 giây (D111, D112) | Xong trên host giả (`packages/orchestrator/src/remote.ts`, `remote.test.ts`) |
| 4. `list_peers`, `message_peer` thấy ghế ở máy khác; `peers.remote`, `peers.name` (D113) | Xong trên host giả |
| 5. Thư bị từ chối, thư chờ quá 24 giờ, thư chưa đọc của ghế đã đóng (D112) | Xong trên host giả |
| 6. Hộp thư không lẫn vào `list_environment`; dòng đường nối trong `tropero status` | Xong |
| 7. Trigger: cửa nhận `POST /hooks/<tên>` (D114) | Xong trên host giả (`trigger-events.ts`, `triggers.ts`, đường `/hooks/` trong daemon) |
| 8. Trigger: cổng, mục inbox, mở hoặc nhắn Manager, trần (D115); sự kiện của Manager bị đóng trở về người (D116) | Xong trên host giả (`triggers.test.ts`: 22 ca và ca chạy dài ba hạt giống; ba phép đột biến của ca chạy dài đều bị bắt) |
| 9. Prompt và mô tả tool; review câu chữ | Xong (`triggerBrief`, `triggerEventMessage`, câu về ghế xa trong `list_peers`/`message_peer`; review câu chữ Opus `xhigh`: 24 phát hiện, nhận 23, một cái nhận một phần: id lần giao nằm trong mục inbox chứ không trong log của daemon) |
| 10. CLI `tropero trigger add \| list \| remove`; README | Xong (hai ca trong `packages/cli/test/daemon.test.ts`, một ca qua HTTP thật; README có mục trigger và mục ghế ở máy khác) |
| 11. Bộ kiểm trên hai daemon thật; `POST` có chữ ký mở Manager thật | Xong (`packages/cli/contract/remote.contract.ts`, `trigger.contract.ts`; số đo ở khối trạng thái G11 của ROADMAP) |
| Chạy dài giả lập | Xong: thư (`remote-long-run.test.ts`, ba hạt giống) và trigger (trong `triggers.test.ts`, ba hạt giống) |
| `npm run check` trên cây G11, commit, push | Xong (737 ca trên `0a7ef57`) |
| Review logic độc lập, khối trạng thái | Xong (ba lượt, rồi một lượt review lại chính các bản sửa) |

Ghi chú G11:

- Ca chạy dài của trigger tìm ra một lỗ thiết kế, không phải một lỗi mã: sự kiện đã chuyển cho một Manager mà Manager bị đóng trước khi đọc thì mất lặng lẽ. Thành D116.
- Bộ `chief` trên Paseo thật đỏ hai lần liền với cùng một lý do thì không phải model lỡ tay: Chief từ chối đúng, vì bộ kiểm đặt repo trong `.tropero-test` (thư mục tên bắt đầu bằng dấu chấm, bị luật của D101 từ chối). Sửa ở ca kiểm (`45ecd58`). Bài học: đỏ lặp lại thì đọc transcript của phiên thật trước khi gọi nó là "model lỡ tay".
- Ca kiểm chờ "đã làm xong" bằng `settled()` không đủ khi điều được xét nằm trong transcript của một phiên: tin đã `sent` chưa chắc đã vào lượt. `done()` của `triggers.test.ts` chờ thêm biên nhận.

Rà khi đóng G11:

- **Lỗi chấp nhận mới** (mục 9 của ROADMAP): B32 tới B39.
- **Nợ mới** (mục 8 của ROADMAP): không có ca kiểm cho "thân của lần giao không tên không được gom vào bộ nhớ"; không có ca nâng sổ cái 28 lên 29 (chưa sổ cái nào ở bản 28 ngoài máy này); đường qua relay của Paseo chưa đo (mọi phép đo G11 là TCP trực tiếp trên một máy).
- **Bài học mang sang G12:**
  1. Chữ ký trên một thân không nói gì về thứ nằm ngoài thân (id của lần giao, tiêu đề HTTP): thứ gì cần được tin thì phải nằm trong phần được ký, hoặc được khử trùng theo chính các byte đã ký.
  2. Hai thế giới thử trên host giả có hai đồng hồ riêng: tua một bên không tua bên kia. Ca nào xét "bên kia im lặng bao lâu" phải tua cả hai.
  3. Ca kiểm thật không gọi được tool `asUser: false` qua `tropero call`: bảng tool cấm đúng điều đó. Muốn một ghế thật làm việc đó thì nói với nó.
  4. Hai sự kiện khác nhau phải có thân khác nhau: từ D118, cùng thân dưới id khác là một bản chép lại.
  5. Host giả chỉ ghi lời của agent vào transcript khi lượt kết thúc, và lượt mặc định dài 20 ms. Khẳng định nào dựa vào "một việc ngẫu nhiên rơi vào giữa một lượt" là khẳng định theo thời gian thật: phải tự dựng tình huống (thân có `[[sleep:N]]`) thay vì chờ nó xảy ra.
  6. Chạy đủ `npm run check` trên đúng commit sắp push, kể cả khi từng file kiểm đã xanh riêng: ca chạy dài của trigger chỉ đỏ dưới tải của cả bộ.
  7. Trước khi đặt tên một bảng mới, tìm tên đó trong `schema.ts`: `attachments` đã là bảng đính kèm của G5.

## G12. Plugin mỏng và chuẩn bị 1.0

| Việc | Trạng thái |
| --- | --- |
| Nghiên cứu: API plugin của Paseo ở sàn 0.18.2; quyết định D120–D124; viết lại mục G12 của ROADMAP trước khi viết mã | Xong (`research/g12-plugin.md`) |
| Phía tropero: gắn (`/control/attach`, sổ cái bản 30) và nhận về ở lời gọi tool đầu (D121, D122); `act` trên mục hàng chờ (D123); `tropero plugin path` | Đang làm (mã xong, chưa có kiểm thử) |
| Một plugin: panel cây điều phối, tự gắn MCP, trang duyệt là giao diện của `tropero inbox` | Đang làm (mã xong ở `packages/host-paseo/plugin/`, chưa chạy trên Paseo thật) |
| Ranh giới "mỏng" kiểm bằng mã | Chờ |
| Đóng gói, cài một lệnh, tài liệu, hướng dẫn nâng cấp | Chờ |
| Bảng đối chiếu cuối cùng (33 tool và năm mẫu làm việc) | Chờ |
| Bộ kiểm trên Paseo thật: daemon thử thứ ba có `pluginsEnabled` | Chờ |
| Chạy thử dài (D124): 14 ngày giả lập, và 3 giờ thật trên Paseo | Chờ |
| Review độc lập mã G12; review toàn dự án; báo cáo cuối | Chờ |

## Vật cản

Chưa có vật cản nào chặn việc.

Ca chập chờn đã thấy, chưa tìm ra nguyên nhân:

- `isolation.test.ts`, ca "of a Lead that carries work is judged by what the user declared…": đỏ **một lần** trong một lượt `npm run check` ngày 2026-12-03 (không đổi mã giữa lượt xanh trước và lượt đỏ), rồi xanh ở 5 lượt chạy cả bộ và 18 lượt chạy riêng sau đó. Lúc đỏ: sau `end_work` và một vòng quét, thư mục worktree của agent đã mất nhưng nhánh `tropero/implementer-1` còn, không có ref lưu nào cho nó. Đã loại: Git hỏng khi hai worktree của một repo bị gỡ cùng lúc (280 vòng thử trực tiếp trên `@tropero/git`, kể cả lúc máy đang chạy cả bộ kiểm: 0 lỗi); HEAD lạc khỏi nhánh (59 lần gỡ mỗi lượt, không lần nào); một vòng quét đặt lịch thử lại trước khi ca kiểm ghép nhánh (không vòng đầy đủ nào rơi vào quãng đó). Trong sản phẩm, một lần gỡ dở được thử lại sau một phút, nên hậu quả là một nhánh nằm lại thêm một phút. Nếu gặp lại: chạy với dấu vết ở `Work.remove` và `later` (cách làm ghi trong nhật ký phiên) để bắt lý do; xét lại ở lượt review logic của G10.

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
| 12 | **D28, trần mặc định của một nhiệm vụ**: 50 lượt, 2 000 000 token (vào cộng ra, không tính cache đọc), 8 giờ không kể lúc chờ chủ trả lời; cảnh báo ở 80% | Đủ rộng để không chặn việc thật (số đo trên Paseo thật ghi ở khối trạng thái G6), đủ chặt để một agent chạy vòng không đốt cả đêm | `limits.taskMaxTurns`, `taskMaxTokens`, `taskMaxWallMs`, `budgetWarnRatio`; đặt 0 là tắt trần đó. Thành khoá cấu hình ở G7 |
| 13 | **D28**: agent bị dừng vì chạm trần thì kết quả là `failed` và phiên đó không tiếp tục được bằng `resume_agent`; chủ giao agent mới kèm `result:` của agent cũ | Một phiên đã đốt hết trần thường là phiên đang lạc; tiếp tục nó là tiêu tiếp vào chỗ lạc | Cho `budget_exceeded` vào nhóm "kết thúc sạch" trong `endedCleanly` |
| 14 | **D27**: loại agent là "có sửa file" khi định nghĩa không khai `capabilities` hoặc có `edit`; loại như vậy mà không được cho `writes` thì giữ cả thư mục làm việc. Agent chỉ có `shell` không bị tính là sửa file | Phía an toàn cho loại sửa file; còn `shell` thì gần như loại nào cũng có, tính cả nó là chặn hết việc chạy song song | Thêm `shell` vào điều kiện `writer` trong `claimLane` |
| 15 | **D28**: "đứng lâu" là 20 phút không có bước mới, xét mỗi 5 phút; tropero chỉ báo chủ, không tự dừng và không tự khởi động lại | Một lệnh build hay test dài là bình thường; dừng nhầm đắt hơn báo nhầm | `limits.stalledAfterMs` (0 là tắt), `healthEveryMs` |
| 16 | Các ý nghiên cứu hoãn sang G7–G9 (Lead khai làn dự định, `reads`, nhãn bằng chứng, hook chặn kết thúc phiên…) | Mỗi ý cần một thứ chưa có ở G6; bảng ở mục 9 của `research/synthesis.md` ghi nơi nhận | Kéo về sớm hơn nếu chủ cần |
| 17 | **D42**: giới hạn (`constraints`) của nhiệm vụ một agent đang làm được tropero chép nguyên văn vào lời giao của mọi agent nó tạo ra; tiêu chí nhận thì không đi xuống | Không có nó thì giao việc là đường vòng qua một lệnh cấm. Cái giá: một giới hạn không liên quan vẫn đi theo, tốn vài dòng | Bỏ phần `own?.brief?.constraints` trong `limitsFor` |
| 18 | **D43**: câu trả lời của chủ không nới được làn của agent; muốn nới thì `reply_agent` phải kèm `writes` là làn mới, và làn mới được kiểm chồng lấn | Một câu "được" nói miệng làm sổ cái ghi một làn còn agent sửa ở làn khác | Bỏ tham số `writes` của `reply_agent` và câu dặn trong lời giao |
| 19 | **Đổi việc (`interrupt_agent`) đặt lại trần của nhiệm vụ**: lượt, token, thời gian và số lần giao tính lại từ 0 | Nhiệm vụ mới là một việc khác; không đặt lại thì một agent sống lâu bị dừng vì việc cũ. Mặt trái: chủ đổi việc liên tục thì một agent không bao giờ chạm trần của nhiệm vụ (trần theo cây ở G7 chặn phía này) | Bỏ phần đặt lại trong `retaskRequest` |
| 20 | **Trần thời gian là thời gian làm việc**: cộng dồn từng bước giữa hai lần xét, mỗi bước tối đa 5 phút; lúc chờ chủ trả lời không tính | Máy ngủ một đêm hay tropero tắt không được tính là agent đã làm tám tiếng | `activeStepMaxMs` (sẽ thành khoá cấu hình ở G7) |
| 21 | **Làn so không phân biệt hoa thường**; dấu ngoặc `[]`, `{}` là tên thật, chỉ `*` và `?` bị coi là mẫu | Hệ file mặc định của macOS và Windows không phân biệt hoa thường; `app/[id]` là tên thư mục thật ở nhiều dự án | `covers` và `normalizeLane` trong `lanes.ts` |
| 22 | **D47, trần mặc định của một cây là 20 triệu token** (vào cộng ra, không tính cache đọc; mười lần trần của một nhiệm vụ); báo ở 80% | Chặn một Lead giao mãi không dừng, mà không chặn một ngày làm việc thật. Chưa có số đo của một phiên dài thật để chỉnh | `tropero config set limits.treeMaxTokens <số>`; 0 là tắt. Nới cho một cây: `tropero budget <lead> --add 5M` |
| 23 | **D47**: agent bị dừng vì cây chạm trần kết thúc là `canceled` và **tiếp tục được** bằng `resume_agent` sau khi nới trần, khác với agent chạm trần của chính nhiệm vụ (mục 13) | Agent đó không làm gì sai; bắt giao lại từ đầu là đốt thêm token | Bỏ `tree_budget_exceeded` khỏi `endedCleanly` |
| 24 | **D47**: lúc cây chạm trần, Lead không nhận tin riêng; nó biết qua kết quả của các agent bị dừng và qua lời từ chối khi giao thêm. Lúc gần chạm và lúc được nới thì có tin riêng | Mỗi tin thêm là một lượt của Lead, đúng lúc cây hết token | Gọi `tellRoot` ở nhánh chạm trần của `syncTree` |
| 25 | **D48**: bỏ lệnh `tropero questions`, thay bằng `tropero inbox` (`--all` cho thứ chưa tới lượt người); biến môi trường của lệnh thông báo đổi tên: `TROPERO_AGENT` → `TROPERO_SESSION`, `TROPERO_QUESTION` → `TROPERO_TEXT`, thêm `TROPERO_TREE`, `TROPERO_WHAT`, `TROPERO_NEXT` | Một nơi xem cho mọi thứ cần người; chưa có người dùng nào nên đổi tên bây giờ là rẻ nhất | Thêm lại lệnh `questions` như một tên khác của `inbox --all` |
| 26 | **D44–D46** (từ đợt trước): cây là cây của một Lead; `tropero call` chỉ gọi thay tool của chủ; lời gõ ở dòng lệnh vào bản ghi lời của cây kèm nhãn | Xem bảng quyết định trong ROADMAP | Từng quyết định ghi cách đảo ở cột lý do |
| 27 | **D49**: playbook nằm trong room, nên agent Claude nào không bị giới hạn tool cũng thấy ba dòng mô tả playbook, kể cả agent không giao việc được; Lead `orchestrate` không có nhóm `web` | Giữ "bỏ trống `capabilities` là mọi nhóm" và không chặn skill của chính chủ đặt trong room; tra cứu web là việc Lead giao được | Bỏ `skills` khỏi bộ tool của agent không giao việc trong `planLaunch`; thêm `web` vào `ORCHESTRATE_CAPABILITIES` |
| 28 | **D50**: lệnh đổi phiên là `tropero renew <lead>`, không phải `tropero lead renew` như bản thiết kế đầu | `tropero lead` nhận lời mở đầu là các từ không cờ, nên `lead renew …` nhập nhằng | Thêm nhánh `renew` vào lệnh `lead` trong `main.ts` |
| 29 | **D50**: lúc đổi phiên, phiên cũ bị **ngắt lượt đang chạy** để viết ghi chú bàn giao (chờ tối đa 2 phút); phiên mới được dặn **làm tiếp** việc của người từ chỗ sổ cái cho thấy, không dừng lại chờ lệnh | Lượt đang chạy của phiên cũ đằng nào cũng mất; người đổi phiên để làm tiếp, không phải để giải thích lại | `--no-note` bỏ ghi chú; đổi đoạn "What to do now" trong `handoffPrompt` nếu muốn phiên mới chờ lệnh |
| 30 | **D50**: lời khuyên đổi phiên dùng chung ngưỡng `limits.retireContextTokens` (150k) với việc từ chối tiếp tục agent; Lead không được báo, chỉ người được báo qua `tropero inbox` và lệnh thông báo | Một nghĩa cho một con số; báo cho Lead là thêm một lượt mà nó không làm gì được | Thêm một khoá riêng cho Lead trong `OrchestratorLimits` |
| 31 | **D51**: tin mà lượt đọc của Lead bị host cắt được gửi lại **cả tin**, một lần; lượt đọc bản gửi lại cũng bị cắt thì tropero thôi gửi và báo người (`renew: failing`). Lượt bị người huỷ không được gửi lại | Sau khi host khởi động lại không gì bảo đảm tin cũ còn trong context; gửi mãi vào một phiên hỏng chỉ tốn token | Gửi lại nhiều lần hơn, hoặc chỉ gửi một dòng nhắc thay cho cả tin |
| 32 | **D52**: model theo lần giao là danh sách `delegate.models` do người đặt (rỗng = tắt), thay cho công tắc `allowModelOverrides` của D38; `thinking` là chuỗi tự do được đối chiếu với host | Người quyết chi phí bằng cách nêu tên model; Lead không chọn sai được vì lược đồ chỉ liệt kê đúng các tên đó | Trở lại công tắc và cho Lead chọn mọi model host có |
| 33 | **D53**: không bật hàng rào nào của Claude Code theo mặc định (đã đo: khoá tool file chặn được; sandbox shell chặn được nhưng cắt mạng); README chỉ cách tự bật trong room | Nửa hàng rào cho cảm giác an toàn giả; hàng rào đủ thì làm agent mất mạng, trái luật "agent chạy đủ quyền" | Bật khoá tool file mặc định trong room Claude (một dòng trong `rooms.ts`) |
| 34 | **D54**: `tropero renew` cắt các agent đang chạy khỏi phiên host cũ trước khi dừng nó (Paseo dừng một phiên thì dừng luôn các phiên con). Sau khi đổi phiên, các agent đó hiện ở tầng trên cùng trong app Paseo, không còn nằm dưới Lead | Hai cách kia tệ hơn: để lại một phiên Lead chết treo sau mỗi lần đổi, hoặc bỏ hẳn label cha và mất cây Subagents của app | Bỏ bước `detach` trong `settleRenewal` và không dừng phiên host cũ (phương án a của D54) |
| 35 | **B19** (chấp nhận): agent Pi được tạo trong khoảng một giây rưỡi trước khi tropero chết thì không bao giờ thấy tool của tropero, và kết thúc `failed` / `no_report` | Pi 1.7.0 chỉ nối tới máy chủ MCP lúc khởi động, thử lại hai lần rồi thôi; cửa sổ hẹp, thất bại có báo, chủ giao lại là xong | Cho bộ giám sát giữ cổng lắng nghe qua lần khởi động lại, hoặc ghi vào sổ cái phiên nào đã từng gọi MCP để báo lỗi sớm |
| 36 | **D52, hệ quả**: Lead chọn một model của provider không giới hạn được tool (Pi) cho một loại agent chỉ đọc thì giới hạn tool của loại đó không còn được ép; câu trả lời của `delegate_agent` nói rõ điều này và lời giao có dòng cấm sửa file. Lượt review đề nghị từ chối; tôi giữ nguyên | Từ chối thì mọi loại chỉ đọc (`scout`, `reviewer`, `validator`) không chạy được trên Pi qua `model`, mất đúng ca dùng chính của D52 (hỏi cùng một câu ở hai model). Người dùng là người đưa model đó vào `delegate.models`; `--strict` vẫn từ chối | Trong `planFor`, từ chối khi `model` được chọn làm mất giới hạn `capabilities` mà cấu hình gốc của loại ép được |
| 37 | Cảnh báo agent lạ (`untracked_agent`) nay nói "host dừng nó khi agent mở ra nó xong hoặc bị dừng", và không còn báo về agent lạ của một agent đã xong | Đo trên Paseo thật: archive agent cha thì agent lạ bị archive theo, nên câu cũ ("stop_agent sẽ không dừng nó", "có thể vẫn đang chạy") sai | Sửa lại câu trong `findStrangers` |
| 38 | Lời người gõ qua `tropero call` (`reply_agent`, `steer_agent`, `interrupt_agent`, `stop_agent`) tới agent với tên người nói là "the user, in place of lead-1", không còn mang tên Lead; lời gõ không bị trích dẫn như văn bản của agent | Nguyên tắc 1: lời của người phải tới agent với đúng nguồn. Trước đó chỉ `tropero answer` ghi đúng | Bỏ tham số `by` trong `run()` |
| 39 | Các khoá `limits.*` mà 0 không có nghĩa "tắt" nay từ chối 0 (ví dụ `batchMaxResults`, `maxActiveAgents`, `retireContextTokens`; `budgetWarnRatio` từ 0,01) | Lượt review chạy thử: `batchMaxResults: 0` làm mọi kết quả kẹt lại mà không báo lỗi nào | Bỏ cột `min` ở bảng `LIMITS` trong `packages/cli/src/config.ts` |
| 40 | **D55**: thư gửi cho một Lead không đọc được (đang đổi phiên, lượt vừa bị host cắt chưa được xét, phiên host đã mất) nằm yên trong sổ cái thay vì được gửi rồi đánh hỏng; Lead mất phiên host thì người được khuyên `tropero renew` ngay ở tin đầu tiên không giao được | Gửi vào phiên sắp bị dừng là mất tin; đánh hỏng tin vì phiên mất là mất kết quả của agent. Cái giá: thư chờ vô hạn nếu người không đổi phiên (có mục trong `tropero inbox`) | Bỏ luật `holdWhile` trong hàm dựng của `Orchestrator` |
| 41 | **B20** (chấp nhận): trên host giữ tin xếp hàng qua khởi động lại dưới dạng mục không thuộc lượt nào (kiểu Pi), tin mà lượt đọc bị cắt không được gửi lại nếu đã có tin khác xếp hàng sau nó | Lead trên Pi chưa phải cấu hình được khuyên (không ép được `orchestrate`); sửa đúng cần host báo tin nào đã vào lượt | Xét lại ở G8 cùng sức khoẻ cho mọi vai |
| 42 | `tropero stop <lead>` bỏ qua agent tự xong trong lúc lệnh đang dừng các agent khác (kết quả của nó tới Lead như thường), thay vì báo lỗi giữa chừng | Người gõ lệnh muốn cây dừng; một agent xong sớm hơn nửa giây không phải lỗi | Ném lại lỗi trong `stopAsUser` |
| 43 | **D56**: Manager và Chief là "ghế" (một dòng phiên bền, đổi người giữ bằng `tropero renew`), mở bằng `tropero manager` / `tropero chief`, không đổi vai trong cùng một phiên như hệ thống gốc | Paseo đặt system prompt và tool lúc tạo phiên; Lead đã chạy đúng mô hình này từ G7 | Muốn một phiên đổi vai tại chỗ thì phải dựng lại trên một host cho phép đổi tool giữa phiên |
| 44 | **D59**: một tool hướng lên `message_supervisor` thay cho `message_manager` và `message_chief` | Danh sách tool của một phiên đóng băng lúc nối MCP; tên tool theo vai sẽ sai khi cấp trên đổi | Thêm hai tên cũ làm bí danh trong `tools.ts` |
| 45 | **D59**: trần thư mặc định: 4 000 ký tự một thư, 5 thư chưa giao cho mỗi cặp gửi–nhận, 20 thư một giờ cho mỗi ghế | Số đo ngoài: trò chuyện xác nhận chiếm 13–22% token đầu vào của điều phối viên | Đổi `limits.mailMaxChars`, `limits.mailMaxWaiting`, `limits.mailPerHour` trong `config.json` |
| 46 | **D61**: peer cùng vai được làm đủ nhưng **tắt theo mặc định**; worker không nhắn worker | Không nguồn nào đo được lợi ích của kênh ngang; chi phí thì có số | Bật: `peers.enabled: true` |
| 47 | **D62**: tin không có biên nhận sau 5 lần gửi (khoảng tám phút) thì bị coi là không giao được: agent kết thúc `failed` / `undeliverable`, ghế thì chờ `tropero renew` | Gửi mãi làm một người nhận hỏng chặn mọi kết quả sau nó | Đổi `limits.deliveryMaxAttempts` |
| 48 | **D64**: sau 90 ngày, phần thân của việc đã xong (lời giao, báo cáo, ghi chú, thư) bị bỏ khỏi sổ cái; dòng và trạng thái ở lại. Không xoá dòng, không `VACUUM` | Sổ cái có trần về phần lớn nhất mà chuỗi kiểm toán vẫn nguyên | `retention.days: 0` để giữ hết; đổi số ngày tuỳ ý |
| 49 | **D60**: cấp trên chỉ đọc và nhắn được **cấp dưới trực tiếp**; transcript trả về không kèm đầu ra của tool | "Mỗi agent chỉ nghe chủ của nó" (D19); đầu ra tool là bề mặt tiêm lệnh lớn nhất | Mở rộng sau khi có số đo cho thấy cấp trên hay phải đi vòng |
| 50 | "Đợt dùng thật" giữa G8 và G9 mà phần nghiên cứu khuyên được thay bằng một đợt đo theo kịch bản trên Paseo thật, vì chủ vắng mặt | Không dừng được để chờ người dùng thử | Chủ nên tự dùng Lead vài ngày và đọc `tropero stats`, `tropero audit` trước khi tin vào tầng Manager |
| 51 | Bộ kiểm `control` trên Paseo thật: ba ca từng đếm "từ khoá xuất hiện trong mọi tin gửi Lead"; nay đếm đúng khối câu hỏi và khối kết quả | Tin "người dùng đã giao việc thay bạn" chép cả lời giao nên từ khoá bị đếm thừa; không phải lỗi của tropero | – |
| 52 | **D64**: hết hạn lưu gọi là *expired* trong mã và trong lời gửi agent; bằng chứng sống lâu bằng thứ còn dẫn chiếu tới nó; bản ghi lời cũ của một ghế còn mở cũng hết hạn (bản mới nhất thì không) | Một tên cho một việc; bằng chứng mà kết quả mới hơn còn trỏ tới thì chưa "cũ"; bản ghi lời bị thay thế không còn ai đọc | Đổi tên là sửa chuỗi; giữ mọi bản ghi lời của ghế mở: bỏ nhánh đó trong `Ledger.expire` |
| 53 | **D65**: `tropero audit` hỏi daemon đang chạy, không tự đọc file sổ cái; sổ cái bản 15 thêm `past_holders` để chuỗi kiểm toán còn tên các phiên host cũ của một ghế | Một nơi đọc sổ cái, một bộ mã dựng chuỗi; ghế đổi người thì dấu vết của người cũ không được mất | Cho CLI mở sổ cái ở chế độ chỉ đọc khi daemon tắt |
| 54 | Prompt của ghế giám sát dặn: việc người nhờ thì người tự nói với phiên sẽ làm việc đó; ghế giám sát chỉ ra Lead phù hợp chứ không kể lại yêu cầu bằng lời của mình. Prompt của Lead **không đổi** ở G8 | Nguyên tắc 1: mỗi lần kể lại là một lần lệch; tropero chép nguyên văn lời người, còn lời kể của một tầng giữa thì không ai kiểm được. Đo trên Paseo thật: Manager làm đúng như thế | Từ G9 Manager có `delegate_work`, lời người vẫn đi nguyên văn; muốn Manager chuyển lời ở G8 thì sửa `supervisorPrompt` |
| 55 | Trần bề mặt tool của ghế: Lead có cấp trên 3 050, Manager 1 250, Chief 1 000 token (ước lượng); peer bật thêm nhiều nhất 350 | Mỗi token mô tả tool tốn ở mọi lượt của mọi phiên | Đổi số trong `surface.test.ts` |
| 56 | `inspect_staff` có tham số `agent` để đọc nguyên văn một lời giao của cấp dưới cho agent của nó | Cấp trên kiểm được "Lead giao đúng ý người chưa" mà không phải đọc cả transcript | Bỏ tham số; cấp trên dùng `read_staff_transcript` |
| 57 | **D66**: sổ cái ghi danh sách tool mà cổng MCP đã trả cho từng token; mọi câu "phiên này viết lên được chưa" đọc từ đó | Đo trên Paseo thật: không client nào hỏi lại danh sách tool giữa các lượt; đoán thì sai ở ca Chief mở trước Manager | Không nên đảo; muốn Lead cũ có tool mới thì `tropero renew` nó |
| 58 | **D67** (sửa D62): tin gửi một **ghế** chạm trần gửi lại thì nằm yên chứ không hỏng; trần đếm lại khi ghế sống lại hoặc đổi người. `failed` chỉ còn cho tin gửi agent | Đánh hỏng rồi nhả các mục ra làm cùng một kết quả đi hai lần khi phiên đọc muộn | Trở lại D62: bỏ nhánh `parked` trong hộp thư đi |
| 59 | Ghế giám sát **không có kênh nào tới người** ngoài chính phiên của nó: không mục `tropero inbox`, không lệnh báo. Prompt nói thật rằng người chỉ đọc khi ghé | Kênh đó thuộc luồng duyệt chung của G10 (Chief là đỉnh thang); làm sớm là làm hai lần | Làm sớm ở G9 nếu chủ dùng Manager mà không có Chief |
| 60 | **B22** (chấp nhận): người gửi không được báo khi thư chưa đọc mà ghế nhận bị `tropero close`; lệnh `close` in nguyên văn các thư đó cho người | Người vừa tự đóng ghế và đã thấy thư | Thêm một loại tin "thư của bạn không tới ai" |
| 61 | **B21**: lời giao nay có câu nói rõ thứ người bảo Lead tự làm không phải là lệnh cho agent; ca thang câu hỏi và ca nén context của bộ kiểm thật chạy với `intentMaxChars: 0` | Ba trong sáu lượt của ca thang câu hỏi đỏ vì agent Haiku làm theo lời dặn dành cho Lead thụ động; phép đo của hai ca đó không phải về D24 | Bật lại `intentMaxChars` cho hai ca đó sau khi G9 đo lại B21 |
| 62 | Ghế giám sát (Manager, Chief) bị từ chối trên Pi | Pi qua Paseo không giới hạn được tool gốc, nên ghế "chỉ nhìn và nhắn" sẽ có đủ `edit` và `bash` | Cho mở kèm cảnh báo: bỏ phép kiểm provider trong `seatSetup` |
| 63 | **D87** (G9): không có tool nới làn của một phân công; `setup` chạy trước mỗi lượt cổng; cổng dừng ở cổng bắt buộc đầu tiên trượt; worktree còn thay đổi chưa commit thì `submit_work` bị từ chối; commit merge mang danh tính riêng của tropero; mục chờ duyệt được kiểm lại lúc người quyết, không trước; `tropero call … integrate_branch` do người gõ được tính là người đã duyệt | Từng điểm ghi ở D87 trong ROADMAP | Từng điểm một, theo D87 |
| 64 | **D88** (G9): báo cáo `idle` sau `limits.idleReportSeconds` (900) không có bước mới, đồng hồ nằm trong bộ nhớ; kết quả `large` không tự mở báo cáo; mỗi lô chỉ có một khối dữ kiện cho mỗi phân công; việc đã tích hợp hết thì không báo `idle` | Manager chỉ bị đánh thức khi có thứ cần nó quyết | `limits.idleReportSeconds`; 0 là tắt |
| 65 | **D89** (G9): Manager mới nhận **một** tin liệt kê việc còn dở của dự án; báo cáo người trước đã đọc không gửi lại; con trỏ báo cáo là của từng ghế đã đọc, nên Manager mới được kể mọi thứ từ lúc giao việc | Người mới không có context của người cũ; gửi lại nguyên các báo cáo cũ thì tốn mà khối dữ kiện đã phủ | Gửi lại các báo cáo cũ: bỏ điều kiện người nhận trong `reportCursor` |
| 66 | **D90** (G9): agent có worktree riêng tự chạy lệnh `setup` của dự án khi cần (tropero chỉ nói lệnh đó trong lời giao); `report_result` với `completed` hoặc `partial` bị từ chối khi worktree còn thứ chưa commit; nhánh được đo lúc giao kết quả; worktree của agent còn nhánh chưa ghép thì ở lại chừng nào chủ còn mở; worktree còn file dở sau khi agent chết thành một mục `tropero inbox` | Chủ chỉ nhận được thứ nằm trên nhánh, nên thứ ngoài nhánh phải được agent xử trước khi báo xong; gỡ là việc không đảo được nên đi đúng đường D72 | Bỏ cổng: xoá lời gọi `requireOnBranch` trong `report_result`; cho tropero chạy `setup`: gọi `runGate` trong `Isolation.create` |
| 67 | Lớp tiếp hợp Paseo gọi thêm một lần `getSession(parent)` mỗi khi tạo agent con, để biết con có ở cùng thư mục với cha không | Con cùng thư mục phải vào workspace của cha (dừng cha thì con dừng); con ở thư mục khác cần workspace của thư mục đó | Truyền `cwd` của cha từ lớp điều phối xuống để bỏ lời gọi |
| 68 | **D91** (G9): chủ chọn ứng viên bằng cách **ghép nhánh**; tropero đọc điều đó từ Git (đầu nhánh ứng viên là tổ tiên của nhánh chủ) rồi gỡ các worktree còn lại. Không có tool `pick`. Ghép kiểu squash hay cherry-pick thì tropero không nhận ra: các worktree còn lại đứng đó tới khi chủ đóng | Không thêm tool vào mọi lượt; lựa chọn là một sự thật trong Git, không phải một lời khai | Thêm tool `pick_candidate`, hoặc nhận ra cả squash bằng so tree |
| 69 | **D91**: cổng của nhóm ứng viên được đọc ở đầu nhánh đích của phân công (Lead có việc từ Manager) hoặc ở commit gốc của nhóm (Lead thường), không bao giờ ở nhánh của ứng viên | Ứng viên, và cả Lead đang làm phân công, không sửa được cổng sẽ chấm chính nó | Đọc cổng ở nhánh của chủ |
| 70 | **D91**: mọi ứng viên của một nhóm chạy cùng một model và cùng một lời giao; nhóm cần ít nhất một cổng bắt buộc, không có thì lời gọi bị từ chối; nhiều nhất 3 ứng viên, và `delegate.candidates` mặc định là 1 (tắt) | Khác model là một phép thử khác (so model, không so lời giải); không có cổng thì chỉ còn lời kể của agent để so | Cho mỗi ứng viên một model; cho chạy không cần cổng; nâng trần |
| 71 | **D91**: Git hay đĩa hỏng làm tropero không xét được nhóm thì thử lại hai lần cách nhau một phút, rồi thôi: chủ nhận một cảnh báo nói lý do và từng kết quả như kết quả thường | Chủ không được chờ vô hạn một bảng không tới | Thử lại mãi; hoặc báo người |
| 72 | **D91**: ứng viên đang trong một nhóm chưa có bảng thì không nhận được `interrupt_agent` (đổi việc); `steer_agent` và `stop_agent` vẫn dùng được, và ứng viên bị dừng nằm ở phần "Not listed" | Đổi việc của một ứng viên thì nhóm không còn so được gì | Cho đổi việc và loại nó khỏi nhóm |
| 73 | **D92** (G9): agent của một Managed Lead mà không được cho `writes` thì giữ cả làn của Lead (trước đây: cả thư mục); giới hạn của phân công được tropero chép vào lời giao của mọi agent bên dưới | Lời mở của Managed Lead đã hứa thế mà mã không làm; giới hạn của người phải tới agent cuối mà không nhờ ai nhớ | Trở lại "cả thư mục": bỏ nhánh thừa hưởng trong `lanes.ts` |
| 74 | **D93** (G9): chỉ Lead mở được nhóm ứng viên; agent tầng giữa không thấy tham số `candidates` | Thêm tham số làm bề mặt của agent tầng giữa vượt trần 3 600; mỗi ứng viên là một agent đầy đủ | Nâng trần `CAPS.delegating` lên 3 700 và bỏ điều kiện vai |
| 75 | **D94** (G9): người duyệt một lần tích hợp là duyệt commit của Lead; nhánh đích đổi thì tropero chạy lại cổng trên cùng commit đó và tích hợp mà không hỏi lại. Mục duyệt nói rõ điều này | Hỏi lại mỗi lần nhánh đích đổi là gần như mọi lần duyệt thứ hai trong dự án có hai Lead; lần hỏi lặp được đọc kém hơn | Gắn lời duyệt với commit ứng viên: trong `Submissions.decide`, nhánh đích đổi thì mở mục mới |
| 76 | **D95** (G9): mục chờ duyệt không đổi sau khi viết; thứ sẽ mất đổi thì mục cũ bị rút và có mục mới với số mới, người được báo lại; lúc duyệt tropero xét lại và không xoá gì nếu danh sách đã khác hoặc có agent được tiếp tục trong worktree đó | Người đọc mục liệt kê một file rồi mất mười một | Không nên đảo |
| 77 | **D96** (G9): tiến trình của một cổng bị dừng lúc lệnh thoát, lúc hết giờ và lúc tropero chết; log của cổng bị xoá sau `retention.days`; ba lần liền không xét được một lần nộp vì Git hay đĩa thì Manager được báo | Cổng để lại tiến trình nền làm hàng đợi đứng; log không có trần | Giữ log mãi: `retention.days` bằng 0 |
| 78 | **D97** (G9): một làn có ngắt dòng, ký tự điều khiển, backtick, `<`, `>` hay chuỗi `[tropero]` bị từ chối | Làn được chép vào lời giao và vào mục người duyệt; tên như thế giả được một dòng của tropero | Chỉ trích khi in: bỏ phép kiểm trong `normalizeLane` |
| 79 | Việc gỡ worktree chạy ở nền, không nằm trong vòng xử lý chính | Một lần gỡ chậm (đĩa, Git) không được làm đứng việc giao tin | Chạy lại trong vòng chính: bỏ `inBackground` trong `Work.advance` |
| 80 | **B23** (chấp nhận): `merge --ff-only` trong checkout của người không phải phép so rồi đổi; người lùi nhánh trong vài mili giây đó thì lần lùi bị phủ | Git không có lệnh so rồi đổi cho một nhánh đang mở | Khi Git có lệnh đó |
| 81 | Ca thang câu hỏi của bộ kiểm thật chạy lại với lời người được chép cho agent (B21: 12 trong 12 lượt xanh); ca nén context vẫn tắt | Câu dặn của bộ kiểm nay nói rõ nó chỉ dành cho Lead | Tắt lại bằng `intentMaxChars: 0` trong `control.contract.ts` nếu ca đó đỏ vì B21 |
| 82 | Prompt của Manager có hai dạng: chỉ giám sát (ngoài repo Git) và giao việc (trong repo Git); `tropero status` in bảng việc theo dự án | Manager ngoài Git không có tool giao việc, dặn nó cách giao là chữ thừa ở mọi lượt | Một dạng duy nhất trong `supervisorPrompt` |
| 83 | **D98** (G10): Chief là bàn điều khiển, không phải trạm chuyển lời; mọi việc Chief làm được thì người cũng làm được bằng một lệnh; không có `open_workspace`, `rename_workspace`, `resume_manager` | Tầng chuyển lời làm lệch ý người; Chief chỉ nên mở đúng ghế và chỉ người tới đó | Thêm lại tool: một dòng trong bảng tool × vai và thân tool |
| 84 | **D100** (G10): `start_coordinator` chỉ chạy khi người đã nói với Chief, dự án đã được tin, và dưới `limits.maxOpenSeats` (12); Chief không chọn provider hay chế độ | Ghế mới mang lời người nguyên văn; Chief không tự mở rộng quyền | Đổi trần: `tropero config set limits.maxOpenSeats` |
| 85 | **D101** (G10): `prepare_repository` luôn cần người duyệt; clone chỉ `https`/`ssh`, không submodule, không chạy hook, repo clone về không được tin | Clone là chạy mã lạ trên máy người | Cho submodule: bỏ cờ trong `@tropero/git` |
| 86 | **D102** (G10): dừng cả cây không xoá gì; ghế `halted` chỉ chạy lại bằng `tropero resume`; Chief dừng qua một mục duyệt, người dừng ngay bằng `tropero halt` | Nút dừng phải chắc hơn mọi thứ khác và không phá gì | Không nên đảo |
| 87 | **D103** (G10): mục duyệt do model xin hết hạn sau 24 giờ (`limits.approvalExpireHours`); xin lại y hệt sau khi bị từ chối chỉ được khi người nói thêm; mọi thứ chờ người được nhắc thưa dần (ngay, rồi 30 phút, 1, 2, 4, 8, 16 giờ, rồi mỗi 24 giờ; quãng đầu là `limits.humanRepeatSeconds`); trước đây câu hỏi được nhắc đều mỗi 30 phút còn trần token, lời khuyên đổi phiên và mục duyệt chỉ được báo một lần | Lời nhắc lặp y hệt bị bỏ qua; một lời "được" cũ không nên còn hiệu lực mãi | Đổi hạn: `tropero config set limits.approvalExpireHours`. Nhịp đều như cũ: bỏ phép nhân đôi trong `calls.ts` |
| 88 | **D104** (G10): `ask_user` cho Manager và Chief, tối đa 3 câu mở mỗi ghế; Lead không có | Lead đã có thang câu hỏi; câu hỏi của ghế giám sát cần một chỗ người thấy được | Đổi trần: `limits.askMaxOpen` |
| 89 | **D105** (G10): Chief không là một bậc của thang câu hỏi và không trả lời thay người | Chief trả lời thay là thêm một chỗ ý người bị đoán | Thêm bậc: một nhánh trong thang của D19 |
| 90 | **D106** (G10): bảng tool × vai là dữ liệu; `read_evidence` của agent chuyển xuống cuối danh sách (mã băm định nghĩa của agent đổi một lần); Chief gọi `message_supervisor` nay nhận lời từ chối chung | Một nguồn cho mã, ca kiểm và tài liệu | Không nên đảo |
| 91 | **D107** (G10): trần token mỗi ngày của cả môi trường, mặc định 100 triệu, 0 là tắt; chạm trần thì không nhận việc mới, việc đang chạy chạy tiếp | Nhiều dự án chạy song song không có trần chung | `tropero config set limits.environmentTokensPerDay 0` |
| 92 | **D108** (G10): người gửi được báo một lần khi ghế nhận thư chưa đọc của nó bị đóng | Thư gửi vào chỗ không còn ai đọc | Bỏ tin báo: một nhánh trong `closeSeat` |
| 93 | **D99** (G10): mỗi ghế có một workspace Paseo riêng mang tên ghế (`manager-1 · shop`), `tropero renew` dùng lại workspace đó, ghế đóng thì workspace đổi tên thành `manager-1 (closed)` và không bị archive | Người phải tìm được ghế trong app để nói với nó; archive rồi mở lại thư mục làm các phiên cũ sống lại (đã đo) | Bỏ tên: một lời gọi trong `openSeat`. Archive khi đóng: một lời gọi trong `closeSeat` |
| 94 | **D100** (G10): Chief mở Manager hoặc Lead bằng `start_coordinator`; nơi đã có ghế giữ thì nó không mở thêm và không gửi gì cho ghế đó (kể cả một Lead không có Manager: không mở Lead thứ hai cạnh nó); Manager chỉ mở trong repo Git; `limits.maxOpenSeats` mặc định 12 chỉ chặn Chief, không chặn lệnh của chủ | Chief là bàn điều khiển (D98): nó mở chỗ cho lời của người, không thuật lại lời đó và không chen vào ghế đang chạy. Hai Lead cùng ghi một checkout là thứ Manager sinh ra để tránh | Cho mở Lead thứ hai: bỏ nhánh `lead` trong `held()` của `startCoordinator`. Đổi trần: `tropero config set limits.maxOpenSeats <n>` |
| 95 | **D101** khi viết mã (G10): repo mới được tin ngay khi người duyệt (và ngay khi người tự gõ `tropero prepare`); đích nằm trong một repo khác thì mục duyệt nói rõ chứ không từ chối; thứ được lấy về là thứ máy chủ có lúc duyệt, không phải commit in trong mục; thư mục chứa đích phải có sẵn | Repo mới rỗng nên tin nó không chạy gì của ai; người đọc đường dẫn tuyệt đối trong mục là ranh giới (D101); ghim commit lúc xin làm lời duyệt hỏng mỗi khi máy chủ có commit mới | Không tin sẵn: bỏ lời gọi `trust` trong `Preparations.perform` và trong lệnh `prepare`. Ghim commit: so `remote.head` lúc duyệt với lúc xin trong `prepareRepository` |
| 96 | **D103** khi viết mã (G10): lý do gõ ở `tropero deny <số> "<lý do>"` vào bản ghi lời của ghế xin như lời của chủ, và đi cùng mọi việc ghế đó giao về sau; mỗi ghế nhiều nhất 5 lời xin đang mở (`limits.approvalMaxOpen`); `tropero approve` chờ kết cục 20 giây rồi trả về "đang làm" | Lời từ chối là lời mới nhất của người về việc đó, bỏ nó ngoài bản ghi là mất ý người ở đúng chỗ họ vừa nói rõ nhất; một model không được lấp đầy hàng chờ của người | Lý do chỉ tới ghế mà không vào bản ghi: bỏ `intents.append` trong `Requests.decide`. Đổi trần: `tropero config set limits.approvalMaxOpen <n>` |
| 97 | **D102** khi viết mã (G10): (a) `tropero halt` thoát với mã 1 khi host không dừng được một agent hay không huỷ được một lượt, dù các ghế vẫn bị dừng; (b) cấp trên còn chạy được báo khi cấp dưới bị dừng và khi chúng chạy lại; (c) trong lúc dừng, Manager không tích hợp và không kết thúc được việc của một Lead bị dừng; ghế bị dừng không `renew` và không `tropero call` được, nhưng `close` được; (d) một Lead chủ tự mở dưới một Manager đang bị dừng thì chạy bình thường; (e) lệnh `setup` của worktree đang dựng không bị huỷ; (f) ghế mà lần dừng còn dở thì chưa `resume` được | (a) một script gọi `halt` không được coi lần dừng dở là xong; (b) cấp trên không biết thì hoặc chờ mù, hoặc giao lại việc đó cho ghế khác; (c) "không gì chạy" phải đúng cả với nhánh của ghế đó; (d) chủ vừa tự tay mở nó; (e) huỷ giữa chừng để lại worktree nửa vời, và lệnh đó không tiêu token; (f) tin "bạn đã bị dừng" chưa được viết, cho chạy lại lúc đó là ghế chạy tiếp mà không biết | (a) luôn thoát 0: bỏ `left` trong `halt()` của `packages/cli/src/main.ts`. (b) bỏ hai loại tin `staff_halt` và `staff_resume` trong `Halts.tell` và `Halts.resume`. (c) bỏ `requireRunning` trong `Work.integrate` và `Work.endWork`. (d) dừng luôn ghế mới: thêm phép kiểm cấp trên trong `openSeat` |
| 98 | **D110** (G10, sau review): repo mới nằm trong checkout của một dự án chưa được tin thì không được tin từ đầu; mục duyệt và `tropero prepare` nói rõ và in lệnh `tropero trust` | Phiên mở trong repo mới đọc cả `CLAUDE.md` của thư mục cha: repo rỗng trong một repo vừa lấy về là cửa đưa chỉ dẫn chưa ai xem vào một phiên đã được tin | Bỏ `untrustedAround` ở `prepare.ts` (mục duyệt, `Preparations.perform`, lệnh `prepare`) |
| 99 | **D101** sau review (G10): (a) `prepare_repository` từ chối đích trong nhà của tropero, trong `.git` hay `.tropero`, và, khi một phiên xin, trong mọi thư mục có tên bắt đầu bằng dấu chấm hay đường dẫn có ký tự vô hình; (b) địa chỉ chỉ ASCII, `https` không mang tên đăng nhập hay token; (c) để in đúng địa chỉ Git sẽ gọi, tropero tạo rồi xoá một thư mục rỗng cạnh đích **trước khi chủ duyệt**; (d) tropero vẫn hỏi máy chủ (`ls-remote`) trước khi chủ duyệt, không giới hạn số lần: Chief khiến tropero nối tới máy chủ nó chọn bằng khoá SSH và credential helper của chủ | (a) repo lấy về không được thành cấu hình của thứ khác; (b) token không nằm trong mục duyệt và sổ cái; (c) luật `includeIf "gitdir:"` của chủ chỉ có hiệu lực theo nơi repo nằm (đã đo); (d) mục duyệt in được commit và nhánh, và agent dưới Chief vốn đã tự ra mạng được | (a), (b): các phép kiểm ở đầu `planPreparation` và `remoteProblem`; (c): cho `effectiveUrl` chạy ở thư mục gốc, chấp nhận in sai địa chỉ khi chủ có luật theo thư mục; (d): chuyển `inspectRemote` sang sau khi duyệt, mục duyệt khi đó không nêu commit |
| 100 | Lời mở tropero viết cho một ghế được gửi lại một lần khi lượt đọc nó bị host cắt (G10, sau review) | Ghế do Chief mở mà lượt đầu hỏng thì đứng im mãi, Chief và chủ tưởng nó đang làm | Bỏ nhánh `opening` trong `RootHealth.mend` |
| 101 | Mọi thứ tropero in ra terminal có ký tự điều khiển và ký tự đổi chiều chữ viết thành `\uXXXX`, ở mọi lệnh, kể cả `--json` (G10, sau review) | Chữ của agent, tên file và lời máy chủ Git không được điều khiển terminal của chủ | Bỏ lớp bọc `io` ở đầu `run()` trong `packages/cli/src/main.ts` |
| 102 | **D102–D104** sau review (G10): (a) một lần tích hợp đang chạy lúc Lead bị dừng thì không chuyển nhánh đích, và làm tiếp sau `resume`; (b) lời từ chối của chủ chỉ buộc phiên đã bị từ chối, Chief mở sau được xin lại; (c) lời chủ gõ cho lệnh khác (`tropero call`, lý do `deny`) không đóng câu hỏi `ask_user` đang mở; (d) `ask_user` bị từ chối khi tropero không đọc được cuộc trò chuyện | (a) "không gì chạy sau khi dừng" gồm cả nhánh đích; (b) Chief mới không biết lời từ chối cũ và chủ có thể đã đổi ý; (c), (d) một câu hỏi chỉ được coi là đã trả lời khi chủ nói với ghế đó | Từng điểm một nhánh: `Submissions.land`, `Requests.admit`, `Asks.sweep`, `Asks.ask` |
| 103 | **D101, D103** sau lượt review lại (G10): (a) lời xin `prepare_repository` của một phiên bị từ chối khi đường dẫn không in ra được y nguyên trong mục duyệt: ký tự không nhìn thấy, dấu cách ở đầu hay cuối, dấu cách không phải một dấu cách thường đứng lẻ (ví dụ thư mục tên có hai dấu cách liền nhau); (b) đích nằm trong kho của một repo Git (repo trần) bị từ chối, cho cả lệnh chủ tự gõ; (c) lúc chủ duyệt, đường dẫn thật được tính lại, khác với mục thì không làm gì | Mục duyệt là thứ duy nhất chủ đọc trước khi cho làm: hai đường dẫn khác nhau không được in ra như nhau, và thứ được làm phải là thứ đã in | (a): bỏ hai dòng `readsAsWritten` trong `planPreparation` (`packages/orchestrator/src/prepare.ts`); chủ vẫn tự gõ `tropero prepare` với đường dẫn như thế được. (b): bỏ `gitStoreAround` |
| 104 | **D111** (G11): mỗi tropero bật `peers.remote` mở một workspace không agent tên `tropero · mail` ở `<nhà>/mailbox` trên Paseo của nó, và Paseo có thêm một project cho thư mục đó. Chủ thấy nó trong app của Paseo | Thư liên máy cần một chỗ sống độc lập với vòng đời của từng ghế, mà cả hai tropero đọc ghi được qua đường Paseo đã có | Tắt `peers.remote` (mặc định đã tắt): không workspace nào được mở. Đổi chỗ đặt: hằng `MAILBOX_DIR` trong lớp `Remote` |
| 105 | **D112** (G11): thư liên máy không có hạn. Mất đường nối ba ngày thì thư vẫn được giao khi nối lại, kèm giờ gửi; ghế gửi được báo một lần sau 24 giờ (`limits.remoteMailNoticeHours`) | Bỏ lặng lẽ là mất lời của một điều phối viên; thư muộn có giờ gửi thì ghế nhận tự cân được | Thêm hạn là thêm một trường `expires` do bên gửi tự xét (bên gửi xoá bản ghi chưa có biên nhận); không so đồng hồ hai máy |
| 106 | **D113** (G11): thư giữa hai tropero không có chữ ký. Mọi Paseo đã đăng ký một host, và mọi agent có shell trên một trong hai máy, viết được thư mang tên một ghế | Không có ranh giới giữa các tiến trình cùng người dùng hệ điều hành; một khoá chung nằm trong file mà chính agent đó đọc được. Thư peer không mang quyền gì | Muốn có: một khoá HMAC chung do chủ đặt ở cả hai máy, trường `mac` trong bản ghi; chỉ có nghĩa khi agent chạy dưới một user khác với tropero |
| 107 | **D114** (G11): trigger không qua webhook của Paseo Hub như kế hoạch cũ; tropero tự nhận ở `POST /hooks/<tên>` trên loopback, và chủ tự đặt thứ chuyển tiếp từ GitHub vào (`gh webhook forward`, smee, tunnel) | Agent do Hub mở nằm ngoài sổ cái: không ghế, không lời người, không trần; và mở một cổng ra Internet là quyết định của chủ | Không đảo được bằng một khoá: đi qua Hub là một thiết kế khác |
| 108 | **D115** (G11): (a) mặc định mỗi sự kiện chờ chủ duyệt trong `tropero inbox`; `--auto` là duyệt trước cho nguồn đó; (b) mỗi nguồn nhiều nhất một Manager đang mở, sự kiện sau tới Manager đó như một tin; (c) không `--from` thì chỉ tác giả là OWNER, MEMBER, COLLABORATOR của repo mới kích hoạt được; (d) trigger không bao giờ mở Lead hay agent trực tiếp | Văn bản từ người lạ không được tới thẳng một phiên có shell, và một đợt sự kiện không được mở một đợt ghế | (a): khai nguồn với `--auto`. (b): đổi `Triggers.activate` cho mở ghế theo sự kiện. (c): `--from '*'` không được hỗ trợ có chủ ý; thêm thì sửa `allowed()` |
| 109 | **D117** (G11, sau review): ở bên nhận, trần thư chưa đọc tính riêng cho ghế gửi có trong danh bạ của máy nó; mọi người gửi ngoài danh bạ chia chung một phần. Mỗi vòng đọc nhiều nhất 32 thẻ danh bạ được đẩy sang | Ai ghi được vào hộp thư thì bịa được vô số tên; chia chung thì số tên không nới được trần. 32 lớn hơn số host một máy đăng ký trong thực tế | Hằng `MAX_PUSHED` và nhánh `listed` của `Remote.take` trong `packages/orchestrator/src/remote.ts` |
| 110 | **D117** (G11, sau review): hai tropero mang cùng danh tính sổ cái (`ledger.db` bị chép sang máy khác) không chở thư cho nhau; log của mỗi bên nói một lần. tropero không tự đổi danh tính | Bên nào tự đổi thì mọi thư đang đi của bên đó thành thư của một sổ cái đã mất; chủ là người biết bản nào là bản chép | `Remote.twin`; muốn tự đổi thì sinh lại `ledger.identity` ở bên thấy trùng sau |
| 111 | **D118** (G11, sau review): với nguồn `--auto`, trần `--per-day` còn đếm theo ngày tropero chuyển sự kiện, và sự kiện chờ host quá `limits.approvalExpireHours` (24 giờ) bị giữ với lý do `late` chứ không tự chạy muộn. Sự kiện chủ đã duyệt không qua hai phép này | Host đứt ba ngày thì không được có ba ngày sự kiện cùng chạy lúc nối lại. Dùng lại hạn duyệt vì cùng một câu hỏi: một việc không ai nhìn còn hiệu lực bao lâu | Khối `if (unasked)` trong `Triggers.act`; muốn hạn riêng thì thêm một khoá cấu hình và đổi `this.hours` ở phép so `late` |
| 112 | **D118** (G11, sau review): lần giao còn được khử trùng theo mã băm của thân đã ký, và thân phải có dạng của loại sự kiện header nói | Header id và header loại không nằm trong chữ ký của GitHub | `store.twin` trong `Triggers.receive`; bảng `SHAPES` trong `trigger-events.ts` |
| 113 | **D118** (G11, sau review): với `--from`, người làm hành động (`sender`) cũng phải có tên. Hệ quả: chủ không có tên trong `--from` mà sửa issue của một người có tên thì lần giao đó bị bỏ qua | Người khác sửa issue của người có tên thì văn bản không còn chắc là của người có tên | Một dòng trong `Triggers.receive` (phép `allowed` trên `read.actor`) |
| 114 | **D118** (G11, sau review): Manager do một sự kiện mở mà bị đóng khi chưa xong lượt nào thì sự kiện đó trở về hàng chờ của chủ (mở rộng D116); mục "bị giữ" ở lại inbox 24 giờ sau sự kiện cuối, không rời đi khi nguồn nhận sự kiện kế | Sổ cái không được ghi "đã chuyển" cho thứ chưa ai đọc; sự kiện bị giữ không được biến khỏi mắt chủ khi chưa ai làm gì với nó | Tham số `unread` của `Triggers.seatClosed`; cửa sổ thời gian trong `Triggers.items` |
| 115 | **D119** (G11, sau review): `tropero halt --all` giữ mọi sự kiện của nguồn `--auto` cho tới `tropero resume --all`, kể cả khi từng ghế đã được cho chạy lại. Sự kiện chủ duyệt bằng tay vẫn đi. Dừng một ghế hay `--staff` không có tác dụng này | Chủ vừa dừng mọi thứ thì một issue mới không được mở một Manager mới | Mốc `halt.all` trong `halts.ts` và phép `haltedAll` trong `Triggers.act` |
| 116 | Mặc định của trigger (G11): `--per-day` 20; `--tokens-per-day` 20M, tính trên mọi phiên của dự án kể cả phiên chủ tự mở; chỉ đọc bốn loại sự kiện GitHub (`issues`, `issue_comment`, `pull_request`, `pull_request_review`); sự kiện bị giữ không tự chạy lại khi nguyên nhân hết; sự kiện tới thẳng Manager chủ đang dùng nếu dự án đã có một Manager mở | Trần rộng vừa đủ cho một repo nhỏ và chặn được một vòng lặp (B31); mỗi loại sự kiện đọc được mang văn bản của đúng một tác giả, là thứ cổng xét; một đợt sự kiện cũ cùng chạy lúc nửa đêm là điều chủ không nhìn thấy trước; mỗi dự án một Manager (D57) | `DEFAULT_PER_DAY`, `DEFAULT_TOKENS_PER_DAY` trong `packages/cli/src/triggers.ts`; `GITHUB_EVENTS` và `SHAPES`; tự chạy lại: gọi `run` cho dòng `held` ở `sweep` |
| 117 | Không có `--from` thì collaborator chỉ có quyền đọc cũng kích hoạt được nguồn (B36) | Thân của lần giao không mang mức quyền; hỏi GitHub cần token của chủ nằm trong tropero | Dùng `--from`; hoặc thêm bước hỏi quyền qua `gh api` khi chủ chấp nhận tropero gọi `gh` |
| 118 | Tên máy trong thư liên máy: không đặt `peers.name` thì là mấy ký tự đầu của id Paseo; nhãn chủ đặt lúc đăng ký host được ưu tiên hơn tên máy kia tự xưng, và app Paseo tự điền nhãn đó bằng tên máy của hệ điều hành (B33) | Nhãn lúc đăng ký là lời của chủ về máy đó; bỏ qua nó thì hai host tự xưng trùng tên không phân biệt được | `labelsOf` trong `remote.ts`: đổi thứ tự ưu tiên |
| 119 | **D122** (G12): mọi phiên Claude chủ tự mở trong app Paseo, khi plugin đã cài, mang thêm lời dặn của Lead trong system prompt (khoảng 4 200 ký tự, chừng 1 000 token mỗi lượt, phần lớn nằm trong cache) dù có thể không dùng tool nào của tropero | Phiên chỉ thành Lead ở lời gọi tool đầu; lúc đó nó phải đã biết luật của một Lead, và system prompt không đổi được giữa phiên | `attach.providers` rỗng là tắt hẳn; hoặc rút `attachedPrompt()` trong `messages.ts` còn một đoạn và đưa luật vào kết quả của lời gọi đầu |
| 120 | **D121** (G12): chỉ phiên Claude được gắn tool theo mặc định (`attach.providers` là `claude`) | Paseo dò từng phiên Pi lúc mở, và một provider không nhận MCP làm hỏng cả lần mở phiên | `tropero config set attach.providers claude,pi` |
| 121 | **D120** (G12): plugin là một thư mục trong gói `host-paseo`, không phải một gói npm riêng; tropero không tự gọi `paseo plugin install` | Plugin và đường `/control/*` nó gọi luôn cùng một bản; cài vào daemon nào và bật `pluginsEnabled` là việc của chủ với Paseo của họ | Tách thư mục thành gói riêng: nó không import gì của tropero |
| 122 | **D123** (G12): trang của plugin chỉ duyệt, từ chối và trả lời; không có nút mở Lead, nới trần, đổi phiên hay dừng | Thiếu hai việc đó thì có agent đứng chờ; các việc còn lại làm ở máy tiện hơn, và mỗi màn hình là thứ phải giữ theo từng bản Paseo | Thêm RPC và nút trong `packages/host-paseo/plugin/`; đường `/control/*` đã có đủ |
| 123 | **D122** (G12): ghế nhận về từ một phiên mở tay không đổi tên workspace của chủ; `tropero renew` cho nó một workspace riêng; phiên của một ghế đã `tropero close` không được gắn tool lại | Workspace đó là của chủ và có thể chứa phiên khác; chủ đã cho ghế đó nghỉ | `handOpened` trong `attach.ts` và nhánh `known.closedAt` của `attach()` |

## Nhật ký mốc

| Ngày | Mốc |
| --- | --- |
| 2026-12-03 | G5 xong mã; 175 ca host giả, 40 ca Paseo thật. Bắt đầu đợt tự chủ |
| 2026-12-03 | Push lần đầu lên repo private. Bản sao sạch chạy `npm run check` đạt; sửa một phụ thuộc khai thiếu ở gói `cli` |
| 2026-12-03 | Review độc lập G5: sửa 10 lỗi (dọn phiên bị một phiên hỏng chặn, đổi việc mất khi host chập chờn, lệnh dừng cũ huỷ thế hệ mới, daemon chết vì `GET //`, vượt trần khi giao song song, sổ cái hỏng sau COMMIT lỗi, và bốn lỗi nhỏ). 184 ca host giả |
| 2026-12-03 | Bảy bản nghiên cứu và bản tổng hợp; D22–D29; G6 được viết lại trong ROADMAP |
| 2026-12-03 | G6 xong mã: lời giao có tiêu chí, báo cáo theo tiêu chí, lời của người nguyên văn, uỷ quyền lồng nhau, làn ghi, ngân sách và cảnh báo sức khoẻ, gửi lại lời giao sau khi nén. 220 ca host giả; sổ cái bản 7 |
| 2026-12-03 | G6 đóng: hai lượt review độc lập (logic 17 phát hiện, câu chữ 25), D42 và D43, sổ cái bản 8; 235 ca host giả, 49 ca Paseo thật chạy lại sau khi sửa. G7 đã có thiết kế D30–D41 và hạng mục 1 |
| 2026-12-03 | G7 đóng: hai lượt review độc lập (logic 9 phát hiện, câu chữ 23), D54 và D55, `orchestrator.ts` tách thành mười file; 300 ca host giả, 68 ca Paseo thật chạy lại sau khi sửa |
| 2026-12-03 | G8 có thiết kế: hai bản nghiên cứu (`research/g8-coordination.md`, `research/g8-paseo-and-code.md`), D56–D65, mục G8 của ROADMAP viết lại |
| 2026-12-03 | G8 đóng: ghế Manager và Chief, thư giữa các tầng, tool giám sát, peer (tắt), hết hạn lưu, `tropero audit`; hai lượt review độc lập (logic 7, câu chữ 26), D66–D68; sổ cái bản 16; 417 ca host giả, 72 ca Paseo thật trên một commit |
| 2026-12-03 | G9, chín hạng mục đầu: gói `git` và `project`, tin cậy theo dự án, phân công trong worktree, hàng chờ duyệt, nộp và tích hợp qua cổng, báo cáo lên Manager, Manager đổi người, worktree cho agent; D69–D90; sổ cái bản 18; 457 ca host giả |
| 2026-12-03 | G9 hạng mục 10: Best of N theo D91 (nhóm ứng viên trong sổ cái bản 19, một hàng chạy cổng chung với lần nộp, bảng `<candidates>` đi trong lô cập nhật, chọn bằng ghép nhánh); 464 ca host giả |
| 2026-12-03 | G9 đóng: Manager giao việc trong worktree, nộp và tích hợp qua cổng của người, hàng chờ duyệt, agent cách ly, Best of N; hai lượt review độc lập (câu chữ 25, logic 12), D92–D97, B23; 481 ca host giả, 75 ca Paseo thật trên `04b18c6` (74 xanh; bộ `seats` xanh lại trên `6222242` sau hai lần sửa ca kiểm) |
| 2026-12-03 | G10 có thiết kế: đo trên Paseo thật (workspace, tên, huỷ lượt, tốc độ dừng), D98–D108, mục G10 của ROADMAP viết lại; hạng mục 1 (bảng tool × vai) và 2 (sổ đăng ký duyệt, nhịp gọi người, sổ cái bản 20) xong trên host giả |
| 2026-12-04 | G10 đóng: Chief, luồng duyệt chung, `ask_user`, dừng và chạy lại cả cây, trần token theo ngày; bốn lượt review độc lập; D98–D110; sổ cái bản 26; 647 ca host giả, 83 ca Paseo thật |
| 2026-12-04 | G11 đóng: thư giữa hai tropero qua hộp thư trong Paseo, trigger có chữ ký từ ngoài; bốn lượt review độc lập (câu chữ 24, thư 10, trigger 14 nhóm, review lại 10); D111–D119, B32–B39; sổ cái bản 29; 737 ca host giả, 92 ca Paseo thật trên `fa655be` |
| 2026-12-04 | G12 có thiết kế: nghiên cứu API plugin của Paseo 0.18.2 (`research/g12-plugin.md`), D120–D124, mục G12 của ROADMAP viết lại |
