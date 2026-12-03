# Roadmap: điều phối đa tầng trên Paseo

Tên dự án: **tropero** (tiếng Tây Ban Nha: người lùa đàn gia súc đi đường dài). Ngày lập: 2026-12-02.

Mục tiêu: dựng một mô hình điều phối đa tầng trên [Paseo](https://paseo.sh), chạy được với Claude Code và Pi, đủ bốn tầng Agent → Lead → Manager → Chief và đủ các chế độ Lead (flexible, orchestrate, managed).

Tài liệu nền, nên đọc khi cần chi tiết:

- [research/reference-inventory.md](research/reference-inventory.md): bản kiểm kê tính năng dùng làm mốc đối chiếu (ghi chú nội bộ, không đưa vào Git).
- [research/paseo-capabilities.md](research/paseo-capabilities.md): năng lực và lỗ hổng của Paseo, có trích nguồn.
- [research/orchestration-lessons.md](research/orchestration-lessons.md): bài học từ ba bài viết về điều phối nhiều agent và hai lượt nghiên cứu riêng, kèm bảng áp vào từng giai đoạn.

- [spikes/g0/RESULTS.md](spikes/g0/RESULTS.md): kết quả bảy thử nghiệm khả thi chạy trên Paseo 0.18.2 thật.

Mức tin cậy: roadmap dựa trên đọc tài liệu và mã nguồn, cộng với giai đoạn 0 đã chạy ngày 2026-12-02 trên Claude Code và Pi. **Codex nằm ngoài phạm vi phát triển** từ ngày 2026-12-02 (D13). Mỗi thử nghiệm mới chạy một lần, nên các kết luận từ G0 cần được lặp lại trong bộ kiểm thử của G1.

---

## 1. Quyết định đã chốt

| # | Quyết định | Lý do |
| --- | --- | --- |
| D1 | Chạy thành **tiến trình riêng** cạnh daemon Paseo, không phải plugin trong daemon | API plugin đổi gần như mỗi bản minor (0.8 bắt migrate; hook và tool riêng chỉ có từ 0.14). Giao thức WebSocket thì có cam kết tương thích hai chiều bằng văn bản (`docs/protocol-compatibility.md` trong repo Paseo) |
| D2 | Nói chuyện với daemon qua SDK công khai `@getpaseo/client`, không import `@getpaseo/protocol` | Gói protocol tự ghi là chưa ổn định |
| D3 | **Sàn hỗ trợ: Paseo 0.18.2** (nâng từ 0.17.6 ngày 2026-12-02). Kiểm thử trên 0.18.2, và thêm bản mới nhất mỗi khi có bản mới hơn | Từ 0.18.2 daemon mới có hàng đợi tin bền cho nguồn ngoài (`queue`, `agent.queue`) và công tắc tắt nhóm tool điều phối toàn host. Đổi lại: 0.18.2 mới ra ngày 2026-11-30 và là bản lớn, chưa được dùng lâu như 0.17.6 |
| D4 | Trạng thái lưu trong **SQLite riêng** (sổ cái), không dựa vào metadata của Paseo làm nguồn sự thật | Claude không có chỗ nào trong phiên để ghi biên nhận bền. Paseo cũng không có kho dữ liệu cho bên ngoài |
| D5 | Agent nhận tool điều phối qua **MCP server riêng** của tropero, gắn bằng `config.mcpServers` lúc tạo agent | Cả Claude và Pi (≥ 0.99) đều nhận MCP. Không phụ thuộc `defineAgentTool` của plugin |
| D6 | **Hộp thư đi của tropero là sổ gốc, hàng đợi của Paseo là kênh giao.** Mỗi tin được ghi vào sổ cái trước, mang một dấu duy nhất trong nội dung, rồi gửi bằng `send` với `activeTurnBehavior: "queue"`. Biên nhận là một mục user chứa dấu đó **và đã vào một lượt**: có `turnId`, hoặc ngay sau nó là đầu ra của agent. Mỗi lần gửi lại dùng `messageId` mới, chỉ gửi lại khi người nhận không còn chạy lượt nào, và khoảng chờ giữa các lần gửi lại gấp đôi dần (tối đa 10 phút) | Đo trên 0.18.2: hàng đợi của Paseo xếp hàng và khử trùng đúng khi daemon chạy liên tục, nhưng **không bền qua restart**. Tin đang chờ của Claude mất hẳn; của Pi được ghi vào timeline với `turnId` rỗng mà không bao giờ được xử lý; và gửi lại cùng `messageId` sau restart bị bỏ qua lặng lẽ. Đo thêm ở G3: `turnId` chỉ nằm trong bộ nhớ của daemon, nên sau restart hoặc archive **mọi** mục cũ đều mất `turnId`; vì thế biên nhận không thể chỉ dựa vào `turnId` |
| D7 | Không bật "Paseo tools" cho agent do tropero quản lý; trên host chỉ dùng cho tropero thì tắt thêm nhóm `daemon.tools.groups.orchestration` (có từ 0.18.2, chưa thử) | Paseo không gỡ được tool dựng sẵn theo từng agent, nên cách duy nhất để mọi uỷ quyền đi qua luật của tropero là không cấp `create_agent` gốc |
| D8 | Có **đúng một lớp plugin Paseo mỏng**, làm ở G12 và là hạng mục bắt buộc của bản 1.0 (chốt ngày 2026-12-02). "Mỏng" nghĩa là: không chứa luật điều phối, không giữ trạng thái, chỉ hiển thị và chuyển lệnh sang tiến trình tropero | Giữ phần dính phiên bản ở mức nhỏ nhất; plugin hỏng hay bị gỡ thì điều phối vẫn chạy qua CLI |

| D9 | **Mọi agent do tropero khởi chạy đều chạy không người trực** (chốt ngày 2026-12-02): không hỏi quyền cho bất kỳ thao tác nào, trong phạm vi nhóm tool mà định nghĩa của nó cho phép. Claude dùng chế độ `bypassPermissions`, Pi vốn không có hệ thống hỏi quyền | Không có người ngồi trước từng agent con để bấm duyệt; một lời hỏi quyền không ai trả lời sẽ treo cả cây. Giới hạn nằm ở danh sách tool, không nằm ở việc hỏi |
| D10 | **Tool gốc của agent là allowlist, và agent chỉ nạp MCP server của tropero.** Trên Claude: `--tools` liệt kê đúng các tool của năm nhóm `read/search/edit/shell/web` cộng `ToolSearch`, và `--strict-mcp-config` bỏ mọi MCP server cấu hình sẵn trên máy. Cả hai đi qua `options.extraArgs` của Paseo, đã đo trên 0.18.2 | Đo ngày 2026-12-02: một phiên Claude mặc định trên máy này mang khoảng 95 tool MCP kế thừa từ cấu hình người dùng, cộng các tool cần người (`AskUserQuestion`, plan mode) mà Paseo không tự trả lời nên sẽ treo. Allowlist không phải đuổi theo tool mới của từng bản Claude Code |
| D11 | **Kết quả của agent con do tropero giữ, không nằm trong hàng đợi của Paseo.** Chủ đang chạy thì tropero chờ hết lượt rồi mới gửi; mỗi chủ chỉ có một tin kết quả chưa có biên nhận tại một thời điểm; các kết quả tới gần nhau đi chung một tin | Hàng đợi của Paseo không bền qua restart (D6) và mỗi tin xếp hàng mở một lượt riêng. Giữ ở tropero thì giới hạn 100 tin của Paseo không bao giờ chạm tới, và chủ đọc các kết quả cùng lúc thay vì phản ứng từng cái |
| D12 | **Agent con sống đúng một nhiệm vụ.** Sau khi kết quả của nó có biên nhận ở chủ, phiên bị dừng (`archive`) và đóng trong sổ cái. Transcript vẫn xem được trong Paseo | Phiên rảnh giữ tiến trình và bộ nhớ; để lại thì một Lead giao hai chục việc sẽ treo hai chục tiến trình. Tiếp tục công việc cũ là việc của `resume_agent` ở G5 |
| D13 | **Codex nằm ngoài phạm vi phát triển** (chốt ngày 2026-12-02). Tropero hỗ trợ đúng hai agent: Claude Code và Pi. Lớp tiếp hợp không còn khai báo `codex`; yêu cầu chạy không người trực trên một provider khác bị từ chối với lỗi rõ | Chưa có tài khoản Codex dùng được để đo, và mỗi agent thêm vào nhân đôi công kiểm thử của mọi giai đoạn. Đường quay lại ghi ở mục 8 |
| D14 | **Mỗi loại agent có một room**: thư mục cấu hình riêng ở `<TROPERO_HOME>/rooms/<claude\|pi>` (mặc định `~/.tropero/rooms/…`), dùng cho mọi phiên tropero khởi chạy, kể cả Lead (chốt ngày 2026-12-02). Claude nhận `CLAUDE_CONFIG_DIR`, Pi nhận `PI_CODING_AGENT_DIR`. Thứ duy nhất room được mượn của máy là đăng nhập. **Tropero không đọc, không chép, không lưu thông tin đăng nhập**: nó chỉ chạy đúng chương trình `claude` và `pi` gốc, và người dùng đăng nhập qua luồng của chính chương trình đó (`tropero room login`) | Cấu hình cá nhân của người dùng (`CLAUDE.md`, luật, hook, skill, plugin, extension, bộ nhớ) làm agent con hành xử khó lường và khác nhau giữa các máy. Về điều khoản: trang Legal and compliance của Claude Code cho phép người dùng đăng nhập bản Claude Code nguyên gốc bằng tài khoản của mình, và cấm bên thứ ba thu, giữ hay chuyển token đăng nhập sang client khác; cách làm này nằm trọn trong phần được phép. Chi tiết đo đạc ở [spikes/g0/RESULTS.md](spikes/g0/RESULTS.md) |
| D15 | **Kết quả của một nhiệm vụ là tin cuối của lượt gần nhất có một tin của tropero cho nhiệm vụ đó** (lời giao việc, câu trả lời, chỉ dẫn, lời đổi việc), khi lượt đó đã kết thúc, không còn tin nào của tropero đang trên đường tới agent, và agent không còn câu hỏi mở. Thay cho luật "tin cuối của lượt đầu tiên" ở G3 | Hỏi–đáp và đổi việc làm một nhiệm vụ trải qua nhiều lượt. Luật này cho đúng một kết quả trong mọi trường hợp đã kiểm: hỏi rồi chờ, chỉ dẫn tới sát lúc agent dừng, đổi việc giữa lượt |
| D16 | **`await_owner` là phiếu, không phải lời gọi chặn, và không có hạn chờ.** Tool trả về ngay, agent kết thúc lượt và chuyển sang `blocked`; câu trả lời tới bằng một tin mới. Chủ được nhắc về câu hỏi chưa trả lời trong mọi tin `[tropero]` kế tiếp và trong `list_agents`. Mỗi nhiệm vụ tối đa 3 câu hỏi và 5 ghi chú | Hạn chờ MCP của từng agent không kiểm soát được, và một lời gọi treo thì chết theo tiến trình. Không nguồn nào được khảo sát (A2A, MCP tasks, LangGraph, AutoGen) khuyên đặt hạn chờ mặc định cho câu hỏi gửi lên người quyết định |
| D17 | **Câu hỏi, ghi chú và kết quả của các agent đi chung một tin tới chủ**, theo luật của D11: chờ chủ rảnh, mỗi chủ một tin chưa có biên nhận. `stop_agent` thì trả kết quả ngay trong lời gọi và không gửi tin nào về agent đã dừng | Chủ đọc mọi thứ cùng lúc thay vì bị đánh thức từng cái; người vừa ra lệnh dừng không cần một tin báo lại việc mình vừa làm |
| D18 | **Một nhiệm vụ chỉ kết thúc bằng tool, không bằng việc lượt kết thúc** (chốt ngày 2026-12-03, thay D15 cho mọi agent có tool của tropero). Agent kết thúc bằng `report_result({ ticket, status, report })`; báo cáo đó là kết quả, tin văn bản thường không tới chủ. Lượt kết thúc bình thường mà không có báo cáo cũng không có câu hỏi thì agent bị nhắc, tối đa 2 lần, rồi nhiệm vụ bị ghi `failed` kèm tin cuối của agent và ghi rõ là chưa kiểm chứng. Lời nhắc tự nói nó là thông báo tự động, không phải câu trả lời hay lời duyệt của chủ. Mỗi lần giao (giao mới, đổi việc, tiếp tục) có một `ticket` riêng; báo cáo mang ticket cũ bị từ chối kèm tên nhiệm vụ và ticket hiện tại. Gọi nhiều lần thì lần cuối thắng; báo cáo bị bỏ khi sau nó có chỉ dẫn, câu trả lời, hoặc chính agent hỏi tiếp. Agent trên provider không gắn được MCP vẫn theo D15 | D15 suy ra "xong" từ việc lượt kết thúc, nên một câu hỏi viết bằng lời, một lượt dừng giữa chừng, hay một câu "đang chờ lệnh chạy xong" đều thành kết quả (B3 cũ). Mọi hệ được khảo sát (OpenHands, SWE-agent, Inspect, Gemini CLI, goose, A2A) đều dùng tool kết thúc tường minh, và các kiểu hỏng đã biết của nó đều có cách chữa: nhắc có trần, lời nhắc không được giống lời duyệt, lần gọi cuối thắng. Ticket là fencing id: tách "nhiệm vụ" khỏi "lần giao", để báo cáo tới muộn của lần giao cũ không lọt vào lần giao mới. Chi tiết ở [research/orchestration-lessons.md](research/orchestration-lessons.md) |
| D19 | **Câu hỏi chưa ai trả lời đi theo một thang, không bao giờ tự huỷ và không bao giờ im** (chốt ngày 2026-12-03, bổ sung D16). Bộ hẹn giờ thuộc tropero, không thuộc agent. (1) Nhắc chủ ở phút 5 và phút 15: câu hỏi được giao lại, tức là mở một lượt mới của chủ. (2) Cứ 30 phút câu hỏi leo một bậc: cấp trên kế tiếp của chủ được báo và được dặn thúc agent của chính nó; cấp trên **không** trả lời thay được. (3) Hết cấp trên thì câu hỏi vào hàng chờ người: `tropero questions`, dòng `needs you:` trong log, lệnh thông báo của người dùng, lặp lại mỗi 30 phút. Người trả lời thẳng được **mọi** câu hỏi đang mở, ở mọi lúc, bằng `tropero answer <agent> <text>`; chủ được báo để không trả lời lần nữa | D16 để câu hỏi treo vô hạn khi chủ bỏ quên hoặc Lead không còn ai trò chuyện (B6 cũ). Tự huỷ theo hạn thì vứt việc dở của agent; im lặng ở cuối thang là kiểu hỏng mà mọi hệ trực sự cố đều cảnh báo. Cấp trên không trả lời thay vì luật sở hữu: mỗi agent chỉ nghe chủ của nó. Người thì đứng trên mọi chủ |
| D20 | **Daemon được giám sát và dựng lại từ sổ cái** (chốt ngày 2026-12-03). `tropero serve` chạy daemon thành tiến trình con và khởi động lại khi nó chết bất ngờ, chờ gấp đôi dần tới 30 giây; lần khởi động đầu thất bại thì không thử lại. Daemon tự dừng có trật tự khi mất lease của sổ cái, khi bộ nhớ vượt `TROPERO_MAX_RSS_MB` (mặc định 1536), hoặc sau một ngoại lệ không ai bắt. Mọi lời gọi tới host có hạn chờ. Lệnh dừng agent ghi ý định vào sổ cái trước khi chạm host, và tiến trình sau làm nốt. Bảng trong bộ nhớ chỉ giữ việc đang chạy; nội dung tin đã giao và thao tác đã xong bị dọn sau 7 ngày | Chạy nhiều ngày thì tiến trình sẽ chết theo một cách nào đó; thứ kiểm soát được là chết xong thì làm tiếp đúng chỗ. Vì mọi bước đã đọc lại từ sổ cái và host (G1, G3), khởi động lại là an toàn, nên "dừng rồi dựng lại sạch" rẻ và chắc hơn cố sống tiếp với trạng thái đáng ngờ |
| D21 | **Kết quả là bằng chứng có tham chiếu, và tiếp tục một agent là một lần giao mới trong phiên cũ** (chốt ngày 2026-12-03). Mỗi kết quả có tham chiếu `result:<agent>#<số>`, số cấp toàn cục, không tái dùng, đọc được sau khi agent bị dọn. Quyền đọc: người viết, chủ đã giao việc đó, agent được đính kèm nó, và chủ nhận nó qua `attach_handoff`. Không tồn tại và không được đọc trả cùng một lỗi. `resume_agent` chỉ dành cho chủ đã giao việc, chỉ khi agent kết thúc sạch (hoàn tất, hoặc bị chính chủ dừng), và tạo yêu cầu mới, ticket mới, thế hệ của phiên tăng một | Chuyển việc bằng tham chiếu thay cho việc chủ tóm tắt lại: người nhận đọc đúng báo cáo gốc, và người kiểm ở phiên mới không thấy quá trình của người làm. Đo ngày 2026-12-03: gửi tin cho agent đã archive trên Paseo 0.18.2 thì nó tự mở lại và còn nguyên context, trên cả Claude và Pi ([spikes/g5/RESULTS.md](spikes/g5/RESULTS.md)) |
| D22 | **Lời giao việc có tiêu chí nhận, do tropero đánh số và giữ nguyên** (chốt ngày 2026-12-03). `delegate_agent` nhận `task` (văn tự do), `acceptance` (bắt buộc: 1 tới 8 câu kiểm được), `constraints` (tuỳ chọn: điều không được làm), `writes` (tuỳ chọn: làn ghi, D27). tropero gán `A1…An`, lưu cùng yêu cầu, và chỉ chủ đã giao mới thay được chúng, bằng `interrupt_agent`. Agent không có trường nào để sửa tiêu chí của mình | Đã cân nhắc: (a) giữ văn tự do và dặn trong prompt của Lead: không cưỡng chế được, mà 71,9% lần mất ràng buộc rơi đúng ở bước chuyển đầu tiên; (b) bộ đặc tả nhiều file: nặng, bằng chứng mỏng; (c) tiêu chí có kiểu `command/artifact/judgement`: chưa có gì chạy chúng trước G9. Chọn trường nhỏ nhất làm được chỗ bám cho D23. Giá: khoảng 200 token lược đồ ở mọi lượt của người giao, tính vào trần bề mặt tool của G7 |
| D23 | **Báo cáo trả lời từng tiêu chí, và "chưa xong" là một kết thúc hợp lệ** (chốt ngày 2026-12-03). `report_result` nhận `status` (`completed`, `partial`, `not_done`), `criteria` (mỗi tiêu chí: `met`, `not_met` hoặc `not_checked`, kèm bằng chứng), `gaps` (bắt buộc: phần chưa làm, chưa kiểm, hoặc làm khác lời giao; được ghi "none") và `report`. tropero kiểm **hình dạng**, không kiểm sự thật: thiếu tiêu chí, `met` không có bằng chứng, `completed` mà còn tiêu chí chưa `met`, hay bằng chứng trỏ tới một kết quả của agent con không phải `completed` thì bị từ chối kèm danh sách. `failed` và `canceled` chỉ do hệ thống ghi, kèm mã lý do (D28) | Đã cân nhắc: (a) báo cáo văn tự do: tỉ lệ nói quá cao, phần thiếu bị im lặng; (b) chỉ thêm `partial`: vẫn không biết thiếu cái gì; (c) tropero tự chạy mọi bài kiểm: chỉ làm được khi có worktree, để G9. Lối thoát hợp lệ là một trong hai thứ đã đo được là giảm khai gian, nên `not_done` không bị coi là hỏng. Hệ quả: agent yếu có thể tốn thêm một lượt gọi vì sai hình dạng; đo ở khối trạng thái G6 |
| D24 | **Lời của người đi nguyên văn tới mọi agent trong cây, do tropero mang** (chốt ngày 2026-12-03). Khi phiên gốc của một cây (phiên không có chủ) giao việc, tropero đọc transcript của chính phiên đó, lấy các tin do người viết, lưu thành một bản ghi ý định bất biến (`intent:<số>`), và chèn vào đầu lời giao trong một khối có nhãn. Mọi lần giao phía dưới thừa kế bản ghi đó theo tham chiếu. Không tool nào cho agent viết hay sửa khối này. Phần vượt trần ký tự đọc bằng `read_evidence` | Đã cân nhắc: (a) Lead tự kể lại: đúng chỗ đã đo là lệch nhiều nhất; (b) Lead truyền một tham số `intent`: vẫn là lời kể; (c) chỉ đưa tham chiếu: agent hay không đọc. Hệ quả phải chấp nhận: lời của người tới cả provider của agent con (ví dụ Lead trên Claude, agent trên Pi); tin cũ của một cuộc trò chuyện dài có thể không liên quan tới việc đang giao, nên khối ghi rõ phần nào là việc của agent. Tắt được bằng `intentMaxChars = 0` |
| D25 | **Độ sâu tính bằng chuỗi sở hữu từ gốc cây, và quyền giao tiếp nằm ở định nghĩa** (chốt ngày 2026-12-03). Một agent được giao việc khi định nghĩa của nó có `agents`, và nó nằm ở độ sâu nhỏ hơn `maxAgentDepth` (mặc định 2: gốc → agent → agent con). Kiểm bằng sổ cái, không tin biến môi trường. Thêm ba trần lưu trong sổ cái: số agent cùng mở trong một cây (10), số lần giao trong một nhiệm vụ của agent (20), số lần `resume_agent` trên một phiên (5) | Đã cân nhắc: (a) độ sâu tính từ Lead: khi có Manager và Chief, đường từ người tới tay viết mã dài thêm mà không ai chặn; (b) chỉ trần token: chặn được tiền, không chặn được lệch. Tính từ gốc thì tầng thêm ở trên tự rút tầng ở dưới: dưới Manager, agent của Lead không giao tiếp được nữa. Agent con của agent mặc định là loại chỉ đọc vì danh sách `agents` của các định nghĩa có sẵn chỉ chứa loại chỉ đọc |
| D26 | **Agent còn con đang làm thì là "đang chờ", và không báo cáo được** (chốt ngày 2026-12-03, sửa D18). Lượt kết thúc mà agent còn con chưa xong, hoặc còn tin của con trên đường tới nó, thì không bị nhắc và không bị tính là đứng lâu. `report_result` trong lúc đó bị từ chối kèm danh sách, với hai lối hợp lệ: kết thúc lượt để chờ, hoặc `stop_agent`. Khi nhiệm vụ của cha kết thúc không do chính nó báo cáo (mất, hỏng, vượt trần), tropero dừng các agent con còn mở và gắn kết quả của chúng vào kết quả của cha | Theo D18 như đã viết, mọi agent tầng giữa sẽ bị nhắc rồi bị ghi `failed` ngay lần uỷ thác đầu. Về agent mồ côi đã cân nhắc: (a) để chạy tiếp rồi báo lên ông: không ai biết kế hoạch của cha để dùng kết quả, và làn ghi vẫn bị giữ trong lúc chủ giao lại; (b) chuyển quyền sở hữu lên ông: đổi nghĩa của "chủ đã giao việc" (D21). Chọn dừng và giữ lại mọi thứ đã có dưới dạng tham chiếu |
| D27 | **Làn ghi là lời khai được kiểm lúc giao** (chốt ngày 2026-12-03). `writes` là danh sách đường dẫn (file hoặc thư mục, tương đối với thư mục làm việc). Agent ghi được mà không khai làn thì giữ cả thư mục làm việc. Giao một agent có làn chồng lên làn của agent đang mở trong cùng cây thì bị từ chối, nêu tên agent giữ làn và dặn không giao lại y nguyên. Làn của agent con phải nằm trong làn của cha. Lời giao in làn ra cho agent | Làn ở G6 chưa đo được; đo bằng `git diff` ở G9 khi mỗi agent có worktree. Vẫn làm ngay vì lỗi ba agent ghi đè một file mà mọi bài kiểm đều xanh là lỗi tốn nhất đã được ghi lại, và từ chối lúc giao không tốn lượt nào của agent. Không hỗ trợ glob: tiền tố đường dẫn là thứ `git diff` kiểm được |
| D28 | **Ngân sách và sức khoẻ là việc của tropero, báo cho chủ qua một loại tin, và không tự sửa** (chốt ngày 2026-12-03). Mỗi nhiệm vụ có trần lượt, thời gian và token (vào cộng ra, không tính cache đọc), cộng trong sổ cái. Chạm mức cảnh báo: chủ nhận một cảnh báo. Chạm trần: tropero dừng agent, ghi `failed` với mã `budget_exceeded` và tên trần. Cảnh báo (`alert`) do tropero viết: agent đứng lâu, agent gọi lặp một tool, chỉ dẫn không tới, agent lạ trong Paseo. Cảnh báo còn mở đi chung thang với câu hỏi (D19). Kết quả `failed` mang mã lý do thuộc tập đóng, và nguyên nhân `quota` hay `auth` khi nhận ra được | Đã cân nhắc: (a) trần bằng đô: đăng nhập thuê bao ghi 0 USD, trần không bao giờ chạm; (b) một agent giám sát đọc trace: tốn mỗi bước, và judge kém ở chính việc này; (c) tự khởi động lại agent kẹt: báo nhầm gây hại hơn chậm. Chủ của agent đã là một model biết phán đoán. Hệ quả: tropero chỉ thấy tool của chính nó, nên dò lặp chỉ bắt được kiểu hỏi dồn; token cộng thiếu trong lúc tropero tắt |
| D29 | **Context bị nén thì tropero gửi lại lời giao; phiên kế nhiệm để sang G7** (chốt ngày 2026-12-03, đổi hạng mục "nghỉ hưu context" của G6). Khi context của một agent đang làm việc tụt mạnh giữa hai lần đo, tropero gửi một tin tự động nhắc lại nguyên văn: tên việc, ticket, tiêu chí, ràng buộc, làn, và tham chiếu ý định gốc. `resume_agent` trên phiên đã quá ngưỡng context thì bị từ chối, kèm lối đi là agent mới với tham chiếu | Kế hoạch cũ là bàn giao sang phiên kế nhiệm ở cuối lượt. Agent một nhiệm vụ (D12) thường làm trọn trong một lượt, nên không có ranh giới để bàn giao; thứ thật sự xảy ra là agent tự nén context, và thứ mất khi đó là lời giao. Gửi lại lời giao sửa đúng chỗ mất, bằng một tin. Nguyên thuỷ "đổi phiên host dưới cùng một phiên tropero" được làm ở G7, nơi đổi chế độ Lead là người dùng đầu tiên của nó |
| D30 | **Cấu hình là một file JSON, đọc lúc daemon khởi động** (chốt ngày 2026-12-03). `<TROPERO_HOME>/config.json`; biến môi trường và cờ dòng lệnh đang có ghi đè lên nó. Khoá lạ hoặc giá trị sai kiểu làm daemon từ chối khởi động, nêu tên khoá và các khoá hợp lệ. `tropero config` in giá trị hiệu lực kèm nguồn của từng giá trị; `tropero config set` sửa file và nhắc khởi động lại daemon | Ba phương án: JSON không cần thư viện; TOML hay YAML cần thêm phụ thuộc hoặc tự viết bộ đọc; nạp nóng khi file đổi. Chọn JSON đọc lúc khởi động vì khởi động lại daemon đã là thao tác an toàn (D20: agent vẫn chạy, trạng thái dựng lại từ sổ cái), còn nạp nóng thêm một lớp trạng thái "giá trị nào đang có hiệu lực" mà không ai kiểm được. Khoá lạ là lỗi vì một trần gõ sai tên mà lặng lẽ thành mặc định là đúng kiểu lỗi không ai thấy |
| D31 | **Chế độ của Lead là cấu hình lúc mở phiên, làm bằng danh sách tool, không bằng lời dặn** (chốt ngày 2026-12-03). `flexible` (mặc định): năm nhóm tool gốc, nhóm `skills`, và tool điều phối. `orchestrate`: chỉ nhóm `read`, `search`, `skills` và tool điều phối; không `Edit`, `Write`, `NotebookEdit`, không shell. Ở cả hai chế độ Lead không có tool sub-agent gốc của Claude Code: mọi việc giao đi qua tropero. Provider không giới hạn được tool gốc (Pi qua Paseo) thì `orchestrate` bị từ chối kèm lý do | Ba phương án: dặn trong prompt (agent vẫn sửa file khi "tiện tay", và không kiểm được); chế độ hỏi quyền của Claude (là mức hỏi, không phải tập tool, mà agent lại chạy không người trực); danh sách tool lúc tạo. Chỉ phương án ba kiểm chứng được từ ngoài. Bỏ shell ở `orchestrate` vì shell ghi được file; đổi lại Lead không tự chạy được test và phải giao việc đó. Tool sub-agent gốc bị bỏ vì việc nó làm không vào sổ cái: không tiêu chí, không làn, không ngân sách, và usage của nó nằm ngoài số Paseo báo |
| D32 | **Phiên gốc có phiên kế nhiệm: cùng một phiên tropero, một phiên host mới** (chốt ngày 2026-12-03, trả phần hoãn của D29). Dùng cho ba việc: đổi chế độ, context của Lead quá lớn, và phiên host của Lead hỏng. Phiên tropero giữ nguyên `id`, `handle`, các agent đang mở và mọi `result:`; chỉ `host_session_id` đổi và thế hệ tăng một. Phiên mới nhận một bản bàn giao **dựng từ sổ cái**: lời của người (nguyên văn, D24), các agent đang mở kèm tên việc và trạng thái, các kết quả gần nhất kèm tham chiếu, câu hỏi và cảnh báo còn mở. Nếu phiên cũ còn chạy được thì nó được hỏi một lượt để viết ghi chú bàn giao; ghi chú đó đi kèm với nhãn "lời kể của phiên trước, chưa kiểm". Chỉ người ra lệnh (`tropero renew`, D50); tropero chỉ cảnh báo khi context của Lead vượt ngưỡng | Hai phương án khác: `reload()` rồi `setOptions` trên cùng phiên host (Paseo có thể từ chối, chưa có số đo, và không giải được context đầy); để Lead tự tóm tắt rồi tự mở phiên mới (bản tóm tắt là thứ dễ lệch nhất, đúng điều D24 và D29 tránh). Tự động đổi phiên bị loại vì người đang nói chuyện dở với Lead, và prompt cache của phiên cũ mất |
| D33 | **Người điều khiển cây từ CLI với quyền của chủ, và Lead được báo** (chốt ngày 2026-12-03). `tropero call <lead> <tool> [json]` gọi một tool điều phối thay Lead; `tropero stop <handle>` dừng một agent cùng cây con của nó, hoặc mọi agent của một Lead. Việc người làm được ghi vào sổ cái và tới Lead trong tin `[tropero]` kế tiếp, mang nhãn là hành động của người | Phương án khác: chỉ cho người nhắn Lead rồi chờ Lead tự gọi tool. Khi Lead kẹt, hết context hay đang chạy lượt dài thì người không dừng được gì. Lệnh `call` cũng là thứ cho phép bộ kiểm trên Paseo thật thôi phụ thuộc vào việc model làm Lead gọi đúng tool (nợ từ G4) |
| D34 | **Usage cộng theo phiên, thống kê theo cây sở hữu** (chốt ngày 2026-12-03). Mỗi phiên (kể cả Lead) có bộ đếm lượt, token vào cộng ra, và token cache đọc; mỗi nhiệm vụ vẫn có bộ đếm riêng của D28. Mỗi lần giao ghi thêm model thực chạy, và dấu băm của định nghĩa cùng bộ tool hiệu lực. `tropero stats` in theo cây: từng nút, tổng, và các bộ đếm hành vi (lần nhắc, báo cáo bị từ chối, cảnh báo, lần dừng vì trần) | Phương án khác: tính lại từ transcript của host mỗi lần hỏi (chậm, và transcript của agent đã archive có thể không còn). Dấu băm của định nghĩa là thứ cho phép về sau so "định nghĩa cũ và mới" bằng số thay vì cảm giác |
| D35 | **Mỗi cây có trần token; chạm trần thì cây dừng và việc vào hàng chờ người** (chốt ngày 2026-12-03). Trần tính trên tổng token vào cộng ra của mọi phiên trong cây. Ở 80% Lead và người được báo. Chạm trần: mọi agent trong cây bị dừng với mã `tree_budget_exceeded`, Lead không giao thêm được, và một mục mở trong `tropero inbox`. Người nới bằng `tropero budget <lead> --add <token>`, ghi trong sổ cái | Ngân sách theo nhiệm vụ (D28) không chặn được một Lead giao mãi không dừng. Tính bằng token, không bằng tiền, vì Pi và Claude báo chi phí theo cách khác nhau và đều là ước tính; `stats` vẫn in chi phí ước tính khi host có số. Lead không bị dừng: đó là phiên người đang nói chuyện |
| D36 | **Bề mặt tool có trần theo vai, và trần được một ca kiểm thử giữ** (chốt ngày 2026-12-03). Đơn vị: số ký tự JSON của tên, mô tả và lược đồ, chia 4. Số đo ngày 2026-12-03: Lead 2 598, agent được giao tiếp 3 498, agent lá 1 102. Trần: Lead 2 800, agent được giao tiếp 3 600, agent lá 1 200. Thêm tool hay thêm chữ vượt trần thì phải bớt chỗ khác, hoặc nâng trần bằng một quyết định có ghi lý do | Lược đồ tool được gửi ở mọi lượt của mọi agent. Không có trần thì nó chỉ tăng. Đếm bằng tokenizer thật cần gọi mạng trong kiểm thử; ký tự chia 4 đủ để giữ xu hướng |
| D37 | **Playbook là skill trong room, luật điều phối ở system prompt** (chốt ngày 2026-12-03). Năm playbook (người làm và người kiểm; chia làn; nhóm duyệt; best of N; hội đồng model) là thư mục `SKILL.md` đi kèm tropero, được chép vào room của Claude và của Pi lúc daemon khởi động. Nhóm tool `skills` mở tool `Skill` cho Lead. Hai playbook cuối chỉ được cài khi `allowModelOverrides` bật | Phương án khác: nhét cả năm vào system prompt của Lead (tốn token ở mọi lượt cho thứ hiếm khi dùng). Luật điều phối không nằm trong skill vì skill có thể rơi khỏi context sau khi nén, còn system prompt thì không |
| D38 | **Ghi đè model theo lần giao, mặc định tắt** (chốt ngày 2026-12-03). Khi `allowModelOverrides` bật, `delegate_agent` có thêm `model` (dạng `provider/model`) và `thinking`; giá trị được đối chiếu với danh sách host báo trước khi tạo agent. Khối kết quả mang thêm `model="…"`. Khi tắt, hai tham số đó không có trong lược đồ | Tắt mặc định vì model là quyết định về chi phí của người, và vì hai tham số thêm chữ vào lược đồ của mọi lượt. Đối chiếu trước vì Pi nhận giá trị `thinking` sai thì lặng lẽ đổi thành `medium` |
| D39 | **Một hàng chờ cho mọi thứ cần người: `tropero inbox`** (chốt ngày 2026-12-03, thay `tropero questions`). Mỗi mục có: loại, agent và cây, điều cần quyết, việc tropero đã làm, và lệnh kế tiếp gõ được ngay. Hôm nay gồm câu hỏi và cảnh báo đã leo tới người, cây chạm trần, và Lead cần phiên kế nhiệm; G9 và G10 thêm yêu cầu duyệt | Hai lệnh cho hai loại mục thì người phải nhớ xem ở đâu; G9 sẽ thêm loại thứ ba |
| D40 | **Lượt đọc tin của phiên gốc bị host cắt thì tin được giao lại một lần** (chốt ngày 2026-12-03, trả nợ "Lượt đọc kết quả của Lead bị host giết"). Biên nhận vẫn là "tin đã vào một lượt" (D6). Với phiên gốc, nếu lượt đó kết thúc bằng lỗi hoặc bị huỷ mà không do người, tin được gửi lại một lần, mở đầu bằng một dòng nói rõ đây là bản gửi lại | Agent tầng giữa không cần: nhiệm vụ của nó thành `failed` và đi lên. Phiên gốc không có nhiệm vụ nào để thất bại, nên không có gì đẩy nó chạy tiếp. Gửi lại hơn một lần thì một phiên hỏng hẳn sẽ nhận tin mãi; lúc đó là việc của `tropero renew` (D32, D50) |
| D41 | **Sandbox gốc của Claude Code là một phép đo, không phải một hạng mục** (chốt ngày 2026-12-03). Đo trên Claude thật qua Paseo đúng một tổ hợp: `permissions.blockWritesOutsideWorkingDirectories` cho tool file, và `sandbox.enabled` cộng `allowUnsandboxedCommands: false` cho shell. Đường nào chặn được thật thì bật mặc định trong room; đường nào không thì ghi rõ là không có | Tài liệu nói có; chưa ai đo qua Paseo với agent chạy `bypassPermissions`. Bật một hàng rào chưa đo là tạo cảm giác an toàn giả |
| D42 | **Giới hạn của người giao tự đi xuống agent con** (chốt ngày 2026-12-03, từ lượt review câu chữ của G6). Khi một agent đang làm nhiệm vụ giao việc tiếp, tropero chép nguyên văn mọi `constraints` của nhiệm vụ đó vào lời giao của agent con, đứng trước các giới hạn người giao tự viết. Tiêu chí nhận thì không đi xuống: agent con chỉ làm một phần việc | Hai phương án khác: dặn agent tầng giữa tự chép (lệch theo lời kể, không kiểm được, đúng thứ D24 tránh); không làm gì (giao việc thành đường vòng qua một lệnh cấm: cha bị cấm gửi mã ra ngoài, con thì không). Cái giá: một giới hạn không liên quan tới phần việc của con vẫn đi theo, tốn vài dòng. Một lệnh cấm ràng buộc cả cây con là phía an toàn |
| D43 | **Câu trả lời không nới được làn; nới làn là tham số `writes` của `reply_agent`** (chốt ngày 2026-12-03, từ lượt review câu chữ của G6). Agent cần sửa ngoài làn thì hỏi chủ; chủ đồng ý bằng `reply_agent` kèm `writes` là làn mới. Làn mới được kiểm chồng lấn như lúc giao và ghi vào sổ cái trong cùng giao dịch với câu trả lời; agent nhận câu trả lời kèm dòng nêu làn mới. Trả lời "được" mà không kèm `writes` thì làn không đổi, và agent được nói rõ như vậy | Hai phương án khác: chỉ sửa chữ, bảo chủ dùng `interrupt_agent` (agent phải bỏ việc đang làm để nhận lời giao mới); để nguyên (sổ cái ghi một làn, agent sửa ở làn khác, và agent kế tiếp được giao đúng chỗ đó mà không ai báo chồng lấn). Chỉ `reply_agent` có tham số này: một đường duy nhất để đổi làn giữa chừng |
| D44 | **Cây là cây của một Lead; tổng của cây nằm trong sổ cái** (chốt ngày 2026-12-03, chi tiết của D34 và D35). Mỗi phiên ghi `tree_id`: agent thừa kế cây của chủ, mọi vai khác (Lead, và về sau Manager, Chief) là gốc của cây riêng. Bảng `trees` giữ tổng lượt, token và các bộ đếm hành vi của cây, cộng trong cùng giao dịch với bộ đếm của phiên; `Ledger.check()` kiểm tổng của cây bằng tổng các phiên. Dấu băm cấu hình (system prompt, nhóm tool gốc, lược đồ tool của tropero; không gồm model) ghi trên **phiên**, không trên nhiệm vụ | Ba phương án cho tổng của cây: cộng lại từ các phiên mỗi lần hỏi (trần của cây được xét ở mọi lượt, cây sống lâu có hàng trăm phiên đã đóng); giữ trong bộ nhớ (mất khi tropero khởi động lại, đúng lúc cần chặn nhất); bảng riêng cộng cùng giao dịch (chọn: O(1), bền, và có bất biến kiểm được). Lead do Manager quản vẫn là gốc cây riêng để trần và thống kê tính theo từng Lead; trần theo phân công của G9 là một tầng cộng thêm bên trên. Dấu băm nằm trên phiên vì system prompt và nhóm tool của một phiên host không đổi sau khi mở |
| D45 | **Người gọi thay được tool của chủ, không gọi thay được tool của agent; tin báo cho chủ là bản ghi nguyên trạng** (chốt ngày 2026-12-03, chi tiết của D33). `tropero call` đi qua đúng các bước kiểm của tool đó và chỉ nhận tool mà phiên được gọi có trong vai chủ; `report_result`, `await_owner`, `notify_owner`, `attach_handoff` bị từ chối. Tin báo cho phiên đó gồm tên tool, từng tham số, và nguyên văn câu tropero trả lời; tool chỉ đọc thì không báo. Người dừng agent bằng `tropero stop` thì tin báo nói dừng những ai, phần đã làm nằm ở tham chiếu nào, và "chỉ tiếp tục hay thay agent đó khi người bảo" | Báo cáo, câu hỏi và ghi chú là lời khai của chính agent: người nói thay thì bằng chứng mất nghĩa. Tin báo viết theo từng tool thì đẹp hơn nhưng lệch dần khỏi tool thật; bản ghi nguyên trạng không có gì để lệch. Câu dặn riêng cho lần dừng vì mô tả thường của `stop_agent` gợi ý "truyền ref cho `resume_agent` để tiếp tục", tức là mời Lead đảo lại đúng việc người vừa làm |
| D46 | **Lời người gõ ở dòng lệnh vào chung bản ghi lời của cây, mang nhãn, và nhãn không chứa chữ nào của agent** (chốt ngày 2026-12-03, đóng B16). Lời giao, chỉ dẫn và câu trả lời người gõ qua `tropero call` và `tropero answer` được nối vào bản ghi lời (D24) theo đúng thứ tự thời gian với tin nhắn cho phiên gốc. Trong lời giao của agent về sau, mục đó mang nhãn dạng `typed at the command line as an answer to a question from scout-1`. Agent được giao bằng chính lời đó không thấy nó lặp lại trong khối lời của người | Phương án khác: kèm cả câu hỏi của agent vào nhãn cho đủ ngữ cảnh. Bỏ, vì khối lời của người là thứ agent tin tuyệt đối: một chữ của agent lọt vào đó là một đường tiêm lệnh. Câu hỏi nguyên văn vẫn tới Lead trong khối `user-answered` đã đóng khung |
| D47 | **Chạm trần của cây là một lần dừng sạch, và các mốc của trần là trạng thái suy ra** (chốt ngày 2026-12-03, chi tiết của D35). Agent bị dừng vì cây chạm trần kết thúc là `canceled` với mã `tree_budget_exceeded` ở mọi tầng, và tiếp tục được bằng `resume_agent` sau khi người nới trần. Hai mốc "đã báo gần chạm" và "đã dừng" được tính lại từ mức dùng và trần sau mỗi lần cộng usage, sau mỗi lần nới, và ở mỗi vòng quét; cây đang dừng thì mỗi vòng quét dừng mọi agent còn mở trong nó. Phiên gốc được báo bằng một tin riêng ở hai lúc: gần chạm (một lần cho mỗi mức trần) và khi trần được nới. Lúc chạm trần thì không có tin riêng: lý do nằm trên kết quả của các agent bị dừng và trong lời từ chối khi giao thêm. Mặc định 20 triệu token | Ba câu hỏi. (1) Kết thúc `failed` như trần của nhiệm vụ (D28) hay dừng sạch: agent chạm trần của chính nó thường là agent đang lạc, còn agent bị dừng vì cả cây hết ngân sách thì không làm gì sai; bắt chủ giao lại từ đầu là đốt thêm token đúng lúc đang thiếu. (2) Ghi mốc một lần lúc chạm rồi xử lý ngay tại đó, hay suy ra và giữ ở mỗi vòng: cách đầu để sót agent được tạo xong đúng lúc cây dừng, agent host không chịu dừng, và tiến trình chết giữa chừng; cách hai còn cho phép trần trong cấu hình đổi qua một lần khởi động lại mà không cần lệnh riêng. (3) Báo phiên gốc lúc chạm trần bằng một tin nữa: thừa, vì kết quả của agent bị dừng đã mở một lượt của nó, và thêm một tin là thêm một lượt đúng lúc cây hết token |
| D48 | **Hàng chờ của người là một danh sách, mỗi mục tự nói nó đã tới lượt người chưa** (chốt ngày 2026-12-03, chi tiết của D39). `tropero inbox` in các mục cần người; `--all` thêm câu hỏi và cảnh báo còn nằm ở chủ của agent. `tropero questions` bị bỏ. Mỗi lần một mục vào hàng chờ (hoặc vẫn nằm đó sau một quãng nữa), daemon ghi một dòng `needs you:` và chạy lệnh thông báo với cùng các trường của mục đó; biến môi trường của lệnh thông báo đổi tên theo (`TROPERO_SESSION`, `TROPERO_TEXT`, `TROPERO_NEXT`…) | Giữ `questions` song song với `inbox` là hai nơi xem cho cùng một thứ, đúng điều D39 bỏ. Một kiểu dữ liệu cho cả log, lệnh thông báo, `status` và `inbox` thì G9 và G10 thêm loại mục mới (yêu cầu duyệt) mà không phải sửa bốn chỗ. Đổi tên biến môi trường bây giờ vì chưa có người dùng nào; sau 1.0 thì không đổi được nữa |
| D49 | **Nhóm tool `skills` là nhóm thứ sáu, và playbook nằm trong room nên mọi agent có nhóm này đều thấy chúng** (chốt ngày 2026-12-03, chi tiết của D31 và D37). Định nghĩa không ghi `capabilities` thì có cả sáu nhóm; định nghĩa có danh sách thì chỉ có `skills` khi ghi ra. Lead `orchestrate` có `read`, `search`, `skills`, không có `web`. Daemon ghi lại playbook vào `skills/` của mỗi room ở mỗi lần khởi động; không dùng room thì không có playbook. Chế độ không hợp lệ và `orchestrate` trên provider không giới hạn được tool đều bị từ chối trước khi cấp tên cho Lead | Hai câu hỏi. (1) Agent không giao việc có nên thấy playbook: cấm thì "bỏ trống là mọi nhóm" hết đúng, và skill của chính người dùng đặt trong room cũng bị chặn theo; để vậy thì tốn ba dòng mô tả trong system prompt (nằm trong phần được cache) của mỗi agent Claude không giới hạn tool. Chọn để vậy, và đo trên Paseo thật xem agent không giao việc có tự nạp playbook không (hạng mục 14). (2) `orchestrate` có `web` không: không, vì tra cứu là việc giao được, và mỗi nhóm thêm vào là thêm một cách để Lead tự làm thay vì giao |
| D50 | **Đổi phiên của Lead là một thao tác có ý định ghi trước, và lệnh là `tropero renew`** (chốt ngày 2026-12-03, chi tiết của D32). (1) Lệnh: `tropero renew <lead> [--mode …] [--no-note]`, không phải `tropero lead renew`. (2) Thứ tự: chép lời của người từ transcript cũ vào sổ cái → hỏi phiên cũ một ghi chú bàn giao (một tin `interrupt`, chờ tối đa `limits.renewNoteWaitSeconds`, bỏ qua được bằng `--no-note`) → ghi ý định → tạo phiên host mới với bản bàn giao làm lời mở đầu → **một giao dịch** đổi `host_session_id`, tăng thế hệ, đặt chế độ, đặt lại mốc usage và thu hồi token cũ → dừng phiên host cũ → đóng ý định. Tiến trình chết giữa chừng thì bộ đối soát làm nốt: đã đổi thì dừng phiên cũ, chưa đổi thì dừng phiên mới và huỷ. (3) Bản ghi lời có một mốc "đã niêm": tin của các phiên host trước không bao giờ được so lại với transcript của phiên mới. (4) Cảnh báo là trạng thái suy ra: context của Lead từ `limits.retireContextTokens` trở lên thì có một mục `renew` trong `tropero inbox`; context tụt xuống dưới (bị nén) hoặc đã đổi phiên thì mục đó mất. (5) Không đổi provider khi đổi phiên, không tự đổi phiên | (1) `tropero lead` nhận lời mở đầu là các từ không cờ, nên `tropero lead renew …` nhập nhằng với một lời mở đầu bắt đầu bằng "renew". (2) Hai phương án khác: sửa thẳng dòng phiên rồi mới tạo phiên host (chết giữa chừng thì Lead trỏ vào phiên không tồn tại); tạo một phiên tropero mới rồi chuyển quyền sở hữu (mọi `result:`, token, bộ đếm và quan hệ sở hữu phải chuyển theo, đúng điều D32 tránh). Hỏi ghi chú bằng `interrupt` vì lượt đang chạy của phiên cũ đằng nào cũng mất, và `queue` thì phải chờ hết lượt đó. (3) Không có mốc thì một tin ở phiên mới trùng chữ với tin cuối của phiên cũ (ví dụ "continue") bị coi là đã ghi và mất. (4) Dùng lại trần của agent thay vì thêm một khoá: cùng một nghĩa "phiên lớn cỡ này không nên đi tiếp". (5) Đổi provider làm đổi cách đo usage giữa chừng một phiên; khi cần thì mở Lead mới |
| D51 | **Sức khoẻ của phiên gốc: giao lại một lần, rồi kết thúc ở người** (chốt ngày 2026-12-03, chi tiết của D40 và D32). Lượt của phiên gốc kết thúc bằng lỗi, hoặc mất vì host khởi động lại: mỗi tin của tropero đã vào lượt đó được xếp gửi lại **một lần trong đời tin**, mở đầu bằng một dòng nói rõ đây là bản gửi lại và dặn không làm hai lần việc đã làm. Lượt bị người huỷ thì không gửi lại. Lượt bị cắt là lượt đọc một bản gửi lại, hoặc phiên host của phiên gốc không còn trên host: người nhận một mục `renew` trong `tropero inbox` với lý do `failing` hoặc `gone` (bên cạnh `large` của D50). `failing` và `gone` mất khi phiên gốc chạy xong một lượt hoặc được đổi phiên; `gone` còn mất khi host thấy lại phiên. Cờ chú ý của phiên gốc chỉ là thứ kích hoạt và luôn được gỡ sau khi xét; **lý do** của lời khuyên là thứ ở lại, nằm trong cột `renew_reason` cạnh `renew_advised_at`. Bản gửi lại là một tin loại riêng trỏ về tin gốc, nên "một lần" được giữ qua mọi lần khởi động lại. Chỉ tin mà hộp thư đi đã coi là giao xong mới được gửi lại ở đây; tin chưa vào lượt nào thì hộp thư đi tự gửi lại như cũ, nên không tin nào tới hai lần vì hai cơ chế | Bốn câu hỏi. (1) Biết lượt nào bị cắt bằng gì: sự kiện của host mang id lượt nhưng mất khi tropero khởi động lại; cờ `turn_failed`, `turn_lost` trong sổ cái thì còn. Dùng cờ làm thứ kích hoạt, id lượt trong bộ nhớ làm thứ chỉ đúng lượt khi có; không có thì đọc lượt cuối khi phiên không chạy lượt nào mới hơn. (2) Gửi lại cả tin hay chỉ nhắc: cả tin, vì sau khi host khởi động lại không có gì bảo đảm tin cũ còn trong context; giá là một lần lặp. (3) Sau lần gửi lại thì sao: không gì đẩy được một phiên hỏng hẳn, nên thứ đúng là báo cho người và chỉ lệnh sửa được nó (`tropero renew`), thay vì im lặng như trước. (4) Trạng thái "đã báo người" nằm ở đâu: đã cân nhắc thêm một giá trị cho cờ chú ý (phải dựng lại bảng `sessions` vì ràng buộc CHECK, và trộn "việc cần xét" với "điều đã kết luận") và một cột lý do cho lời khuyên; chọn cột lý do, vì lời khuyên vốn đã là thứ người đọc |
| D52 | **Model theo lần giao là một danh sách do người đặt, không phải một công tắc** (chốt ngày 2026-12-03, thay phần "bật/tắt" của D38). Khoá cấu hình `delegate.models` là danh sách `provider/model` mà Lead và agent được chọn; rỗng (mặc định) thì không có lựa chọn nào. Khi danh sách có phần tử, `delegate_agent` có thêm `model` (lược đồ liệt kê đúng các giá trị đó) và `thinking`; khối kết quả mang `model="…"`; hai playbook cần chọn model được cài vào room. Trước khi tạo agent, tropero hỏi host danh sách model của provider: model không có trên host thì từ chối; `thinking` (kể cả giá trị trong file định nghĩa) không thuộc các mức của model thì từ chối kèm các mức hợp lệ. Lúc khởi động, daemon cảnh báo từng model trong danh sách mà host không có | Ba phương án. (1) Công tắc, Lead chọn bất kỳ model nào host có: Lead không biết host có gì nên phải đoán hoặc phải nhồi cả danh sách của host vào lược đồ (Pi liệt kê hàng chục model), và Lead có thể chọn model đắt nhất mà người không hề cho phép. (2) Công tắc cộng một tool `list_models`: thêm một tool vào mọi lượt cho một việc hiếm. (3) Danh sách do người đặt: người quyết chi phí bằng cách nêu tên model; lược đồ chỉ thêm đúng các tên đó nên Lead không chọn sai được; không thêm tool. Chọn (3). `thinking` để dạng chuỗi tự do vì các mức khác nhau theo model, và được đối chiếu với host vì Pi nhận mức sai thì lặng lẽ chạy `medium` |
| D53 | **Không bật hàng rào nào của Claude Code theo mặc định; room là nơi người dùng tự bật** (chốt ngày 2026-12-03, kết quả của phép đo D41, thay câu "đường nào chặn được thì bật mặc định"). Đo trên Claude Code 2.1.317 (macOS) qua Paseo, agent chạy `bypassPermissions`, model Haiku 5.5, mỗi cấu hình một phiên làm bảy việc, kết quả đọc từ đĩa: (1) không hàng rào: tool file và shell đều ghi được ra ngoài thư mục làm việc; (2) `permissions.blockWritesOutsideWorkingDirectories`: tool file bị chặn ghi ra ngoài, shell vẫn ghi được, không tác dụng phụ nào khác; (3) `sandbox.enabled` cộng `allowUnsandboxedCommands: false`: shell bị chặn ghi ra ngoài, vẫn `git commit` được trong worktree, **mất mạng** (`curl` trả 000), tool file vẫn ghi được ra ngoài; (4) cả hai khoá đặt trong `settings.json` của room, phiên mở đúng cách tropero mở: cả hai đường ghi bị chặn, và mạng vẫn mất dù tên miền có trong `sandbox.network.allowedDomains`. Bộ `packages/cli/contract/sandbox.contract.ts` giữ bốn kết quả này | Ba phương án. (a) Bật khoá tool file mặc định: nửa hàng rào (shell vẫn mở) cho cảm giác an toàn giả, và chặn cả việc chính đáng như Lead sửa một file ở repo bên cạnh theo lời người. (b) Bật cả hai mặc định: hàng rào thật, nhưng mọi agent mất mạng (`npm install`, `git fetch` hỏng), trái với luật "agent chạy đủ quyền" của chủ. (c) Không bật gì, ghi vào README đúng hai khoá và đúng những gì đã đo, để người cần hàng rào tự đặt vào `settings.json` của room: không thêm mã, không thêm khoá cấu hình, không đổi hành vi của ai. Chọn (c). Hàng rào theo làn (hẹp hơn thư mục làm việc) không làm được bằng hai khoá này; G9 xét lại khi mỗi agent có worktree riêng |
| D54 | **Đổi phiên của Lead cắt các agent khỏi phiên host cũ trước khi dừng nó** (chốt ngày 2026-12-03, sửa một lỗi mà bộ kiểm G7 trên Paseo thật bắt được). Đo trên Paseo 0.18.2: archive một agent thì Paseo archive luôn mọi agent mang label cha trỏ tới nó (`cascadeArchiveChildren`; agent khác workspace hoặc đang mở tab thì chỉ bị gỡ label). `tropero renew` dừng phiên host cũ của Lead, nên mọi agent đang chạy của Lead chết theo ("Pi RPC process exited"), trái với lời hứa của D32. Cách làm: (1) lớp tiếp hợp có thêm `detach(id)` (Paseo: `agents.ref(id).detach()`, gỡ label cha, agent chạy tiếp), và hợp đồng của `terminate` ghi rõ là dừng luôn các phiên còn gắn dưới nó; host giả làm đúng như thế; (2) `settleRenewal` liệt kê phiên trên host, cắt mọi phiên có cha là phiên host cũ, rồi mới dừng phiên cũ; cắt chưa được thì ý định còn mở và phiên cũ chưa bị dừng, bộ đối soát làm lại sau; (3) trong lúc một Lead đang đổi phiên, `delegate_agent` của chính Lead đó bị từ chối (`agent_busy`), và lệnh đổi phiên chờ các agent đang được tạo dưới phiên cũ có mặt trên host rồi mới đi tiếp | Ba phương án. (a) Không dừng phiên host cũ, chỉ thu hồi token của nó: không đụng tới agent nào, nhưng mỗi lần đổi phiên để lại một phiên Lead chết treo trong app Paseo và trong `listSessions`, và phiên đó vẫn nhận được tin nếu ai đó nhắn nhầm. (b) Không đặt label cha lúc tạo agent: không bao giờ có dừng dây chuyền, nhưng mất cây Subagents của app Paseo (thứ duy nhất vẽ cây trước G12), mất việc Paseo tự dọn agent lạ khi agent cha xong, và mất dấu để nhận ra agent lạ (D27). (c) Cắt rồi mới dừng: giữ mọi thứ label cha đang cho, chỉ tốn một lần liệt kê phiên cho mỗi lần đổi phiên. Chọn (c). Giá phải trả: sau khi đổi phiên, các agent cũ hiện ở tầng trên cùng trong app Paseo thay vì dưới Lead (Paseo 0.18.2 không có lời gọi công khai nào để gắn lại label); `tropero status` vẫn in đúng cây. Hệ quả sang chỗ khác: agent lạ (D27) bị Paseo dừng cùng agent mở ra nó, nên cảnh báo `untracked_agent` nói đúng điều đó thay cho câu "stop_agent sẽ không dừng nó", và không còn báo về agent lạ của một agent đã xong |
| D55 | **Tin gửi cho một Lead đang không đọc được thì chờ: không mất, và không tới sai chỗ** (chốt ngày 2026-12-03, từ lượt review logic của G7). Ba tình huống, một cơ chế: hộp thư đi nhận một luật giữ tin từ lớp điều phối (`holdWhile`); tin của người nhận đang bị giữ thì nằm yên, không gửi, không xác nhận, không đánh hỏng. (1) **Lead đang đổi phiên host**: tin gửi lúc này tới phiên sắp bị dừng. Giữ tới khi đổi xong, và phiên mới nhận. Bản bàn giao chỉ liệt kê kết quả mà phiên cũ đã thật sự nhận (tin có biên nhận); kết quả chưa tới thì tới phiên mới bằng tin, như mọi kết quả, nên không kết quả nào vừa bị ghi "đã giao" vừa chưa ai đọc. (2) **Lead có lượt vừa bị host cắt** (cờ `turn_lost`, `turn_failed`) mà chưa được xét: tin gửi lúc này mở ra một lượt mới, lượt bị cắt không còn là lượt cuối, và không còn chỉ ra được tin nào Lead đang đọc dở để giao lại (D51). Giữ tới khi bước xét đã đọc xong lượt bị cắt. (3) **Phiên host của Lead mất khỏi host**: tin đã xếp hàng không bị đánh hỏng như tin gửi agent, mà chờ phiên thay nó; ghi chú và kết quả tới sau đó nằm lại trong sổ cái chứ không gom thành tin, và người được báo `gone` ngay lúc đó, không đợi lần đối soát kế tiếp | Ba phương án cho (2). (a) Giữ thứ tự trong một vòng xử lý (xét lượt bị cắt trước, gửi hộp thư sau): không đủ, vì lần gửi lại đầu tiên sau khi host nối lại là của lớp runtime, chạy trước vòng xử lý của lớp điều phối; ca kiểm mới bắt được đúng chỗ này. (b) Tìm lượt bị cắt bằng hình dạng transcript, bất kể đã có lượt nào chạy sau nó: sau khi host khởi động lại mọi mục mất `turnId`, và một lượt bị cắt chưa có đầu ra trông y hệt một tin chưa được xử lý; đoán sai thì hoặc bỏ sót, hoặc giao lại một tin đã xử lý xong. (c) Giữ tin tới khi lượt bị cắt được đọc: đúng, vì cờ được đặt ngay trong lúc nhận sự kiện của host, trước mọi lần gửi. Chọn (c). Luật giữ do lớp điều phối đưa vào chứ không viết cứng trong hộp thư đi: chỉ lớp điều phối mới gỡ được cờ, nên hộp thư đi dùng một mình (các ca kiểm của lớp runtime) vẫn tự gửi lại như cũ, không tin nào bị giữ mà không ai nhả. Cùng luật đó thay cho hai lời gọi `hold`/`release` riêng của việc đổi phiên. Giới hạn còn lại ghi ở B20 |
| D56 | **Ghế điều phối là một dòng `sessions`; người giữ ghế là phiên host; đổi người giữ là `tropero renew`** (chốt ngày 2026-12-03, mở đầu G8). (1) Mỗi vai điều phối (Lead, Manager, Chief) là một dòng phiên bền, gọi là **ghế**: tên (`lead-2`, `manager-1`, `chief-1`), cây, thư, token và bộ đếm đều gắn với dòng đó; phiên host chỉ là người đang giữ ghế. (2) Mọi luật của phiên gốc nay áp cho mọi ghế chứ không riêng Lead: đổi phiên có bàn giao (D50, D54), giao lại một lần khi lượt bị cắt (D51), giữ tin khi ghế không đọc được (D55). Ghế không có người giữ (phiên host mất hoặc đã bị dừng) vẫn nhận thư: thư nằm trong sổ cái tới khi `tropero renew <ghế>` đặt người mới. (3) Lệnh mới: `tropero manager` và `tropero chief` mở ghế; `tropero close <ghế>` cho một ghế nghỉ hẳn (từ chối khi ghế còn agent đang mở; in ra thư chưa kịp giao để người đọc thay). (4) Mỗi dự án (D57) có nhiều nhất một ghế Manager đang mở, mỗi sổ cái nhiều nhất một ghế Chief đang mở, giữ bằng chỉ mục duy nhất trong sổ cái. Đó cũng là "lease" mà G9 và G10 cần. (5) Ở G8, ghế Manager và Chief chỉ có tool giám sát và thư; tool làm việc của chúng tới ở G9 và G10. Chúng mở với bộ tool gốc chỉ đọc như Lead `orchestrate` (D31), nên provider không giới hạn được tool gốc bị từ chối | Ba phương án. (a) Bảng `seats` riêng, mỗi người giữ là một dòng phiên, thư gửi tới ghế (mô hình "hàng đợi theo tên" mà phần nghiên cứu nghiêng về): tropero sẽ có hai khái niệm định danh, mọi bảng đang trỏ vào phiên (`outbox`, `notices`, `intents`, `trees`, token) phải chọn lại trỏ vào cái nào, và mỗi lần đổi người phải chuyển quyền sở hữu agent sang dòng mới. (b) Đổi vai trong cùng một phiên, như hệ thống gốc: Paseo đặt system prompt và danh sách tool lúc tạo phiên, và phiên đổi vai mang theo cả context của vai cũ. (c) Dùng chính dòng phiên làm ghế: Lead hôm nay đã là một ghế theo đúng nghĩa đó (D32 giữ dòng phiên, chỉ đổi phiên host); thư gửi tới một địa chỉ không bao giờ đổi nên không có bước "chuyển thư" để mà quên; đổi người đã có sẵn giao thức thu hồi rồi mới giao (D50). Chọn (c). Giá: một ghế chưa từng được mở thì chưa có địa chỉ, nên không ai gửi thư cho "Manager của dự án này" trước khi có `tropero manager`; chấp nhận, vì Managed Lead của G9 chỉ sinh ra từ một Manager đã có |
| D57 | **Dự án là thư mục Git chung** (chốt ngày 2026-12-03). Cột `sessions.project` của một ghế là đường dẫn thật của `git rev-parse --git-common-dir`; thư mục không thuộc repo Git nào thì là đường dẫn thật của chính nó. Daemon tính nó lúc mở ghế bằng `locateProject` đã có từ G2; ghế mở từ trước được điền lúc daemon khởi động. Mọi worktree của một repo là một dự án; hai bản clone là hai dự án | Bốn phương án. (a) `cwd`: hai worktree của một repo thành hai dự án, trong khi G9 cần chúng là một (Managed Lead làm trong worktree của dự án mà Manager giữ). (b) `workspaceId` của Paseo: đổi khi người mở lại workspace, và lớp tiếp hợp không mang nó. (c) `projectKey` của Paseo: gộp mọi bản clone cùng remote; hai bản clone có hai nhánh `main` riêng, một Manager không tích hợp nhánh cho cả hai được. (d) Thư mục Git chung: đúng đơn vị mà worktree và `integrate_branch` của G9 thao tác, và đã là khoá của kho tin cậy dự án. Chọn (d) |
| D58 | **Quan hệ giám sát được suy ra lúc gọi, không lưu; giám sát không phải sở hữu** (chốt ngày 2026-12-03). Cấp trên của một Lead là ghế Manager đang mở của dự án nó; không có thì là ghế Chief đang mở; không có nữa thì nó không có cấp trên. Cấp trên của Manager là Chief. Cấp dưới trực tiếp là chiều ngược lại: của Manager là các Lead trong dự án; của Chief là các Manager và các Lead ở dự án không có Manager. Cấp trên đọc và nhắn được cấp dưới trực tiếp. Nó không dừng, không lái, không trả lời thay được agent của cấp dưới, và ở G8 không nằm trên thang leo câu hỏi (thang vẫn đi theo chủ rồi tới người; Chief lên đỉnh thang ở G10) | Hai phương án. (a) Lưu quan hệ như lưu quan hệ sở hữu: phải sửa mỗi lần một ghế mở hay đóng; sửa sót là có ghế nhắn lên một cấp trên đã nghỉ. (b) Suy ra từ các ghế đang mở: không có gì để lệch; Manager vừa mở là nhận ngay các Lead của dự án từ tay Chief, đóng thì trả lại. Chọn (b). Sở hữu, giám sát và vị trí là ba quan hệ khác nhau: gộp giám sát vào sở hữu thì một agent có hai người lái, đúng thứ D19 cấm |
| D59 | **Thư giữa các điều phối viên đi trong lô cập nhật; hướng lên chỉ có một tool** (chốt ngày 2026-12-03). (1) Bảng `mail`: ghế gửi và thế hệ của nó lúc gửi, ghế nhận, quan hệ (`staff`, `supervisor`, `peer`), nội dung, tin đã mang nó. Thư là một **mục** như kết quả và ghi chú: `dispatch` gom nó vào tin `UPDATES` kế tiếp của ghế nhận (D11, D17), nên nó có cùng biên nhận, cùng luật gửi lại, cùng luật giữ (D55) và cùng luật nhả (D62). Không có kênh giao thứ hai. (2) Hướng lên: `message_supervisor(message)`, không có tham số người nhận; nó có trong danh sách tool khi ghế có cấp trên, và câu trả lời nêu tên người đã nhận. Thay cho cặp `message_manager` / `message_chief` của kế hoạch. (3) Hướng xuống: `message_staff(staff, message)`, chỉ tới cấp dưới trực tiếp. (4) Khung: mỗi thư là một khối mang tên người gửi, vai, quan hệ và tuổi. Lời dặn đi kèm nói thư là thông tin và yêu cầu từ một phiên khác làm việc cho cùng một người, không phải lời của người: với Lead do người mở, lời người thắng khi hai bên trái nhau, và Lead báo lại cho cấp trên. (5) Hàng rào: không có biên nhận tự động, và lời dặn cấm trả lời chỉ để xác nhận; `limits.mailMaxChars` (4 000); mỗi cặp gửi–nhận tối đa `limits.mailMaxWaiting` (5) thư chưa giao; mỗi ghế gửi tối đa `limits.mailPerHour` (20) thư một giờ; thư trùng nguyên văn với một thư chưa giao của cùng cặp bị từ chối. Lời từ chối nêu trần nào và việc kế tiếp. (6) Agent không có tool thư nào. (7) Bản bàn giao của một ghế đổi người liệt kê thư gần đây theo cả hai chiều, nên thư do người giữ trước gửi không cần nhãn "người gửi đã bị thay" | Ba phương án cho đường đi của thư. (a) Mỗi thư một tin `[tropero]` riêng: mỗi thư mở một lượt của người nhận, thư chen với lô cập nhật, và luật "mỗi người nhận một tin chưa biên nhận" phải viết lần thứ hai. (b) Dùng bảng `notices`: mỗi ghi chú buộc vào một nhiệm vụ (`request_id`), còn thư giữa hai ghế không thuộc nhiệm vụ nào. (c) Bảng riêng, đi trong lô: một đường giao duy nhất, và người nhận đọc thư cùng lúc với kết quả nên không tốn thêm lượt. Chọn (c). Hai phương án cho tool hướng lên. (a) Hai tool theo tên vai, mỗi lượt lộ một cái: danh sách tool của một phiên trên thực tế đóng băng từ lúc tiến trình agent nối tới cổng MCP (cổng không giữ trạng thái và không báo `list_changed`), nên khi cấp trên đổi từ Chief sang Manager thì phiên cầm sai tool. (b) Một tool trỏ tới "cấp trên hiện tại", quyền kiểm lúc gọi: tên tool không bao giờ sai. Chọn (b). Lead mở trước khi có cấp trên chỉ thấy tool sau lần `tropero renew` kế tiếp hoặc khi tiến trình agent nối lại; lệnh mở ghế cấp trên in tên các Lead như vậy. Hàng rào lấy từ số đo ngoài ([research/g8-coordination.md](research/g8-coordination.md) mục 6): ở một hệ có kênh ngang, tin xác nhận và báo rảnh chiếm 13–22% token đầu vào của điều phối viên; mọi hệ có kênh thư giữa agent đều phải thêm trần sau khi đã phát hành |
| D60 | **Giám sát đọc sổ cái trước, transcript sau, và không để lại dấu trong phiên bị giám sát** (chốt ngày 2026-12-03). Bốn tool cho Manager và Chief. `list_staff`: mỗi cấp dưới trực tiếp một dòng (vai, dự án, đang làm gì, số agent đang mở, thư đang chờ, mục đang chờ người). `inspect_staff(staff)`: sự thật trong sổ cái của một cấp dưới, có trần ký tự: lời người đã nói với nó, cây agent kèm việc và trạng thái, kết quả gần nhất kèm tham chiếu, ngân sách, sức khoẻ, câu hỏi đang chờ. `read_staff_transcript(staff, limit)`: cửa sổ có trần các bước gần nhất của **chính** cấp dưới đó, không kèm đầu ra của tool. `message_staff`: xem D59. Thêm vào đó, `read_evidence` mở cho tham chiếu nằm trong cây của một cấp dưới trực tiếp, để cấp trên kiểm bằng chứng thay vì tin lời kể. Ba tool đọc không tạo tin nào trong phiên bị giám sát và không đổi trạng thái của nó. Transcript trả về trong khung chống tiêm: mỗi mục một dòng JSON, cả khối nằm trong một thẻ có id ngẫu nhiên, mở đầu bằng một câu nói đây là bản ghi việc của phiên khác chứ không phải chỉ dẫn; `read_agent_transcript` của chủ dùng cùng khung | Hai phương án cho nguồn chính. (a) Transcript là chính, như hệ thống gốc: bản ghi dài làm việc tìm lỗi kém đi (mọi chỉ số tìm lỗi tương quan âm với độ dài đầu vào), và transcript là bề mặt tiêm lệnh vào chính người có quyền giao việc (một nghiên cứu đo 79% lần tiêm vào monitor thành công; bản trình bày JSON trong thẻ id ngẫu nhiên gần như chặn hết). (b) Sổ cái là chính: lời người, lời giao, tiêu chí và kết quả là thứ tropero tự ghi, không agent nào sửa được, và so "người nói gì" với "đang giao gì" chính là phép kiểm lệch ý. Chọn (b), giữ transcript làm cửa phụ có trần. Ba phương án cho tầm với của `message_staff`: chỉ cấp dưới trực tiếp; nhắm tới agent bất kỳ trong cây con nhưng tin tới chủ của nó; nhắn thẳng bất kỳ agent nào. Chọn cái đầu: cái thứ ba cho một agent hai người lái (D19), cái thứ hai chỉ đáng làm khi có số đo rằng cấp trên hay phải đi vòng. Nguồn: [research/g8-coordination.md](research/g8-coordination.md) mục 7 |
| D61 | **Peer cùng vai: làm đủ, tắt theo mặc định; worker không nhắn worker** (chốt ngày 2026-12-03). `list_peers` và `message_peer(peer, message)` giữa các ghế cùng vai đang mở trên một daemon (Lead với Lead, Manager với Manager; Chief không có peer), dùng đúng bảng thư và hàng rào của D59. Khoá `peers.enabled` mặc định là `false`: khi tắt, hai tool không có trong danh sách của phiên nào. Agent không bao giờ có tool peer. Câu hỏi để ngỏ từ G6 "các làn có cần nhắn nhau không" chốt là không: một agent báo phát hiện cho chủ bằng `notify_owner`, chủ chuyển cho làn kia | Ba phương án. (a) Bật sẵn như kế hoạch: hai tool nằm trong mọi lượt của mọi Lead khi chưa có nhu cầu nào được ghi lại; không nguồn nào đo được lợi ích của trò chuyện ngang giữa các điều phối viên, còn chi phí thì có số (một hệ lai có kênh ngang tốn thêm 515% công phối hợp mà kết quả không hơn). (b) Hoãn hẳn tới khi có số đo dùng thật: G11 (peer liên máy) mất nền, và người muốn thử phải chờ một bản mới. (c) Làm đủ nhưng tắt: chi phí khi tắt bằng 0, kênh dùng chung mã với thư dọc nên gần như không thêm gì phải bảo trì, và người bật bằng một khoá. Chọn (c). Với worker nhắn worker, bằng chứng chống (vòng xác nhận, agent ngả theo số đông 69–85%, lệnh tiêm lan ngang) rõ hơn hẳn bằng chứng ủng hộ. Nguồn: [research/g8-coordination.md](research/g8-coordination.md) mục 6 |
| D62 | **Trần gửi lại theo loại lỗi; tin hỏng nhả lại thứ nó mang** (chốt ngày 2026-12-03, sửa D11 trước khi thêm thư). (1) Lần gửi đã rời tiến trình mà không có biên nhận, khi người nhận rảnh và đã hết ân hạn, được lặp lại tối đa tới `limits.deliveryMaxAttempts` lần gửi (mặc định 5; ân hạn vẫn gấp đôi mỗi lần, tức khoảng tám phút từ lần gửi đầu). Mất kết nối, chờ sau một lượt đang chạy, đang bị giữ: không tính. Lượt đọc bị cắt: một lần giao lại như D51, nay cho mọi ghế. (2) Chạm trần: tin thành `failed` với lý do `delivery_cap`. Kết quả, ghi chú và thư gắn vào một tin hỏng được **nhả** (trở lại "chưa giao") khi người nhận còn mở, thay vì mất theo tin. (3) Người nhận bị ghi là không giao được. Agent: nhiệm vụ của nó kết thúc `failed` với lý do `undeliverable`, và chủ nhận kết quả đó như mọi kết quả. Ghế: thêm lý do `undeliverable` vào lời khuyên đổi phiên (cạnh `large`, `failing`, `gone`); thư của nó nằm yên trong sổ cái; lý do đó mất khi ghế chạy xong một lượt hoặc được đổi phiên. (4) Tin chưa có biên nhận lúc ghế đổi người tới người giữ mới như một tin thường, không kèm nhãn "phiên trước có thể đã đọc" | Ba phương án. (a) Gửi mãi và chỉ cảnh báo, như hôm nay: một người nhận hỏng chặn mọi kết quả đến sau, vì mỗi người nhận chỉ có một lô chưa biên nhận (D11), và người không được báo. (b) Một trần chung cho mọi lỗi: gộp host chập chờn (nên kiên nhẫn) với lượt đọc bị cắt lặp lại (nên dừng sớm). (c) Trần theo loại lỗi. Chọn (c). Không thêm trạng thái `dead` vào `outbox`: `failed` kèm lý do đã đủ phân biệt, còn bảng STRICT có CHECK thì phải dựng lại mới thêm được giá trị. Con số 5: mỗi lần gửi lại cho một agent LLM có thể tốn một lượt, nên lấy mức thấp của khoảng 5–24 mà các hàng đợi thông dụng dùng. Không có lệnh `retry` riêng cho tin chết: thứ tin mang đã được nhả, và `tropero renew` là đường giao lại. Về (4): cửa sổ để phiên cũ kịp làm theo một tin mà tropero chưa thấy biên nhận chỉ là lượt cuối của nó; việc làm trùng trong cửa sổ đó đã bị chặn ở hai chỗ (bản bàn giao liệt kê agent đang mở, và làn ghi của D27 từ chối lần giao chồng làn), và chưa có số đo nào về cách một agent phản ứng với nhãn như vậy. Đợt đo của G8 đếm số việc bị giao hai lần sau một lần đổi người; khác 0 thì thêm nhãn |
| D63 | **Người giữ cũ không bao giờ lấy lại được quyền** (chốt ngày 2026-12-03). Lúc đổi người giữ, token của người giữ trước bị **xoá** khỏi sổ cái, không chỉ đánh dấu thu hồi. Lời gọi tool của người giữ cũ tới sau khi đổi bị cổng MCP từ chối; biên nhận chỉ được đọc trên phiên host của người giữ hiện tại. Bảng `mail` ghi thế hệ của ghế gửi để kiểm toán | Hai phương án. (a) Kiểm thế hệ trong từng tool của vai, như cách các hệ phân tán kiểm fencing token ở phía tài nguyên: tropero là một tiến trình xử lý từng lời gọi một, token được tra ở mọi lời gọi, và việc đổi người đổi token trong cùng giao dịch với việc đổi phiên host; "token còn hiệu lực" vì thế đã đồng nghĩa với "đang giữ ghế", và thêm một phép kiểm ở từng tool chỉ thêm chỗ để quên. (b) Làm cho đẳng thức đó không thể sai: hôm nay `reopenSession` bật lại **mọi** token của một phiên, kể cả token của người giữ đã bị thay. Chưa đường nào đi tới đó (ghế đã đóng không mở lại), nhưng một thay đổi về sau là đủ. Chọn (b). Phần không cơ chế nào trong daemon che được là việc người giữ cũ đã làm bên ngoài (file, git): đổi người dừng phiên host cũ trước khi nhả thư (D50), và G9 thêm so-sánh-rồi-ghi trên ref của Git |
| D64 | **Lưu trữ: phần thân hết hạn lưu, dòng thì ở lại** (chốt ngày 2026-12-03; sửa cùng ngày, trước khi viết mã: đổi tên và làm chặt các điều kiện). Sau `retention.days` ngày (mặc định 90; 0 là không bao giờ) kể từ khi một nhiệm vụ kết thúc, tropero bỏ phần thân lớn của nó: lời giao, thân báo cáo, thân và câu trả lời của các câu hỏi và ghi chú. Thư bỏ thân sau cùng quãng đó kể từ lúc gửi; bản ghi lời sau cùng quãng đó kể từ lúc ghi. Ở lại: dòng, khoá, trạng thái, tiêu đề, tiêu chí và ràng buộc của lời giao, lời khai theo tiêu chí, bộ đếm và các mốc thời gian, kèm mốc `expired_at` trên `requests` (một nhiệm vụ hết hạn như một khối, cùng kết quả và ghi chú của nó), `mail` và `intents`. Không hết hạn: (1) nhiệm vụ còn mở; (2) nhiệm vụ mà kết quả, câu hỏi hay ghi chú của nó chưa có biên nhận trong khi chủ còn mở, nên ghế đang chờ `tropero renew` vẫn nhận đủ; (3) nhiệm vụ có kết quả đang được một nhiệm vụ chưa hết hạn đính kèm hoặc gửi kèm báo cáo: bằng chứng sống lâu bằng thứ dẫn chiếu tới nó; (4) thư chưa có biên nhận khi ghế nhận còn mở; (5) bản ghi lời mà một nhiệm vụ chưa hết hạn còn trỏ tới, và bản mới nhất của một ghế còn mở. Bản ghi lời cũ của ghế còn mở, đã có bản mới hơn thay, thì hết hạn như thường: mỗi lần người nói thêm là một dòng mang cả chuỗi lời, nên đây là chỗ sổ cái lớn nhanh nhất. `read_evidence` trên thứ đã hết hạn nói rõ là hết hạn và từ ngày nào, và vẫn in lời khai theo tiêu chí; `resume_agent`, đính kèm trong `files` và `attach_handoff` với một kết quả đã hết hạn bị từ chối kèm lý do. Trong mã và trong lời gửi agent, từ dùng là *expired*: "sealed" đã là tên của một việc khác trong bản ghi lời (D50), và "niêm" gợi ý phần thân vẫn nằm đâu đó. Dòng của `sessions`, `requests`, `results` không bao giờ bị xoá, nên phép so tổng của cây trong `Ledger.check()` giữ nguyên | Ba phương án. (a) Giữ hết, như hôm nay: không có trần. (b) Bỏ phần thân, giữ dòng: mọi tham chiếu vẫn trỏ đúng, chuỗi kiểm toán còn nguyên phần "ai giao gì cho ai, lúc nào, kết quả ra sao", và phần ở lại của một nhiệm vụ chỉ còn vài trăm byte. (c) Xoá hẳn dòng sau N ngày: file nhỏ nhất, nhưng phải kiểm xuyên bảng "không xoá thứ còn được trỏ tới", thêm số dư đã chốt cho tổng của cây, và mất chuỗi kiểm toán. Chọn (b); (c) chỉ làm khi số đo cho thấy số dòng là vấn đề (mục 8). Không `VACUUM`: SQLite dùng lại trang trống, nên file ngừng lớn chứ không nhỏ đi, và `auto_vacuum` phải bật trước khi có bảng. Không lưu băm của thân đã bỏ: chưa có bản xuất nào để đem băm ra đối chiếu |
| D65 | **`tropero audit`: chuỗi truy vết chỉ đọc, dựng từ sổ cái** (chốt ngày 2026-12-03). `tropero audit <tên phiên hoặc tham chiếu kết quả> [--json]` in đường đi của một việc: lời của người và lúc nói → ghế nhận lời, kèm các lần đổi người giữ → lời giao (ai giao, định nghĩa, model, tiêu chí, ràng buộc, làn) → các tin đã giao kèm biên nhận và số lần gửi → câu hỏi, câu trả lời và ai trả lời → việc người làm thay từ dòng lệnh → kết quả (trạng thái, lời khai theo tiêu chí, bằng chứng) → kết quả tới chủ lúc nào và được chuyển cho ai. Lệnh không ghi gì và không hỏi host. `inspect_staff` dùng chung các hàm đọc này. Sửa cùng ngày, trước khi viết mã: (1) thêm bảng `past_holders` (sổ cái bản 15): mỗi lần `tropero renew` ghi phiên host vừa thôi giữ ghế và lúc nó thôi. Trước đó sổ cái chỉ có bộ đếm `generation`, nên không trả lời được "lời giao này do người giữ thứ mấy viết, trước hay sau lần bàn giao"; ghế đã đổi người trước bản 15 thì người giữ cũ được ghi là không có trong sổ. (2) Chủ thể là tham chiếu kết quả: chuỗi từ ghế xuống đúng nhiệm vụ đó. Là tên agent: chuỗi của lần giao gần nhất, các lần trước liệt kê theo tham chiếu. Là tên ghế: ghế, lời của người, các việc nó đã giao (mỗi việc một dòng kèm tham chiếu để xem tiếp) và thư gần đây. (3) Lệnh đi qua daemon như mọi lệnh khác. Thứ đã hết hạn lưu (D64) được in là hết hạn từ ngày nào; nội dung của tin đã giao chỉ còn bảy ngày, nên chuỗi in loại tin, số lần gửi và biên nhận chứ không in lại nội dung | Hai phương án. (a) Xuất theo một chuẩn truy vết (PROV, OpenTelemetry) cho công cụ ngoài: chưa có ai đọc. (b) Một lệnh in văn bản cho người: trả lời thẳng câu hỏi của nguyên tắc số một, "ý của tôi đã đi qua những tay nào và đổi ở đâu", bằng dữ liệu đã có sẵn. Chọn (b) |
| D66 | **Sổ cái ghi danh sách tool mà người giữ hiện tại của mỗi ghế đã lấy** (chốt ngày 2026-12-03, sau review câu chữ của G8). Đo trên Paseo 0.18.2: client không hỏi lại danh sách tool giữa các lượt, nên một Lead mở trước khi có cấp trên không có `message_supervisor` cho tới khi được đổi phiên. Trước D66 tropero chỉ đoán chuyện đó ở một chỗ (dòng in lúc mở ghế giám sát), và đoán sót ca Lead → Chief → Manager. Phương án: (a) giữ cách đoán và vá từng ca; (b) ghi mốc thời gian phiên mở rồi so với lúc cấp trên mở: vẫn là đoán, sai khi client có hỏi lại; (c) ghi đúng thứ cổng MCP đã trả cho lần `tools/list` gần nhất của mỗi token. Chọn (c): đó là sự thật quan sát được, không phụ thuộc client nào, và tự đúng nếu một client về sau có hỏi lại. Sổ cái bản 16: cột `tokens.listed` (mảng tên tool dạng JSON), chỉ ghi khi danh sách đổi và chỉ cho ghế. Chưa có số liệu (phiên chưa hỏi lần nào, hoặc mở trước bản 16) thì coi như có tool. Dùng ở bốn chỗ: dòng CLI lúc mở Manager hoặc Chief nêu đúng tên các ghế không viết lên được và nói đổi phiên tốn gì; dòng của `list_staff` gắn cờ ghế đó; kết quả của `message_staff` và `message_peer` nói ngay rằng người nhận không có tool để trả lời; lời dặn cuối tin mang thư rẽ nhánh theo việc người đọc viết lên được hay không, thay cho câu rào "(or to the user, if you do not have that tool)". Ý định của người: cấp trên phân biệt được "không cần trả lời" với "không trả lời được", nên không suy sai từ sự im lặng. |
| D67 | **Tin gửi một ghế chạm trần thì nằm yên chứ không hỏng; trần đếm lại khi ghế sống lại hoặc đổi người** (sửa D62; chốt ngày 2026-12-03, sau review logic của G8). Hai lỗi của D62: (1) ghế được đổi phiên đúng lúc một tin đã ở trần thì người giữ mới chưa nhận lần nào đã bị coi là không nhận được tin; (2) host nhận đủ các bản nhưng phiên đọc muộn, sau khi tropero đã bỏ cuộc và nhả các mục ra: cùng một kết quả đi lần hai trong một tin mới, mang id khác, nên không ai nhận ra là trùng. Phương án cho (2): (a) lúc ghế sống lại, dò transcript tìm dấu của tin đã hỏng rồi gắn lại các mục: cần thêm cột nhớ mục nào từng thuộc tin nào, và hai đường xác nhận khác nhau; (b) với ghế, tin chạm trần không hỏng: nó giữ nguyên id và các mục, tropero ngừng gửi và khuyên đổi phiên như cũ; ghế chạy xong một lượt thì chính bước tìm biên nhận thường lệ thấy dấu của tin và xác nhận, không thấy thì gửi tiếp với trần đếm lại. Chọn (b): một cơ chế biên nhận duy nhất, và nó khớp với cách tin của một ghế đã mất khỏi host vốn nằm chờ. Sổ cái bản 16: cột `outbox.attempts_base`; trần và ân hạn tính trên `attempts - attempts_base`, còn id phía host vẫn theo `attempts` nên không lặp. `renewSession` đặt mốc và trả tin về `pending` cho người giữ mới; lượt hoàn tất của một ghế đang mang lời khuyên `undeliverable` đặt mốc. Agent không đổi: tin chạm trần thì hỏng và nhiệm vụ kết thúc với lý do `undeliverable`. Host từ chối hẳn một tin gửi ghế (`invalid_request`) vẫn làm tin hỏng và ghế bị giữ, nhưng mục trong inbox nói đúng điều đã xảy ra. |
| D68 | **Các sửa nhỏ sau hai bản review của G8** (chốt ngày 2026-12-03). (1) D59: quan hệ in trên một thư được tính lúc giao, không lúc gửi; đã đổi thì thư ghi cả hai, ví dụ `your supervisor when it wrote; you now answer to chief-1`. Bản ghi vẫn giữ quan hệ lúc gửi. (2) D59: lời dặn về thư của cấp trên hẹp lại: thư đổi được cách làm và thứ tự của việc người đã nhờ, không thêm việc và không gỡ giới hạn của người; đổi kế hoạch vì thư thì báo người và nêu tên người gửi. (3) D60: `inspect_staff` vẫn chép lời mới của người vào sổ cái của ghế bị nhìn, đúng như việc tropero làm ở mỗi lần giao việc của ghế đó. Lý do giữ: tham chiếu `intent:N` in ra phải đọc lại được bằng `read_evidence`, và bản ghi lời là thứ lẽ ra đã có. Câu "không để lại dấu" của D60 vì thế nghĩa là: không có tin nào tới phiên bị nhìn và trạng thái của nó không đổi; nó không còn nghĩa là sổ cái không thêm dòng nào. Phương án bỏ ghi (đọc từ transcript rồi ghép, không lưu) bị loại vì tham chiếu in ra sẽ không mở được. (4) D60: trong `read_staff_transcript`, một mục chỉ mang nhãn `tropero` khi không đi qua một agent khác trên host. (5) D56: `tropero close` đóng ghế trong sổ cái và dựng báo cáo trong một khối đồng bộ rồi mới dừng phiên host, nên không thư nào lọt vào phiên sắp dừng và không lệnh đổi phiên nào chen vào giữa. (6) D65: chuỗi truy vết của một việc in thêm các thư mà ghế giao việc đã đọc từ lần giao gần nhất mang lời cũ hơn của người, kèm câu "tropero does not know whether any of them led to it"; dòng về lời của người nói rõ lời đó đi kèm mọi việc và không cho biết ai đã nhờ việc này. (7) Không làm ở G8: kênh mang lời của ghế giám sát tới người (mục trong inbox hoặc tool báo người). Prompt của ghế giám sát nói thật rằng người chỉ đọc phiên này khi ghé; câu hỏi được chuyển sang G10, nơi có luồng phê duyệt. |


Hệ quả phải chấp nhận:

- **Không chặn tuyệt đối được.** Agent có shell vẫn gõ được `paseo run`. Danh tính người gọi trong Paseo là tự khai. Tropero là chính sách hợp tác cộng đối soát, không phải hàng rào bảo mật.
- **Room tách cấu hình, không tách máy.** Agent trong room vẫn đọc được mọi file mà người dùng đọc được, kể cả `~/.claude`; room chỉ bảo đảm chương trình agent không *nạp* cấu hình cá nhân. `CLAUDE.md` và `.claude/` nằm trong chính dự án vẫn được nạp, vì đó là cấu hình của dự án. Tài khoản Claude vẫn đồng bộ plugin và skill của tài khoản vào room.
- **Giao diện trong app mobile** chỉ có khi làm plugin mỏng ở giai đoạn 12. Trước đó dùng CLI và cây Subagents sẵn có của Paseo (hiện con trực tiếp khi tạo agent có `parent`).

---

## 2. Kiến trúc

```text
                 người dùng
        ┌────────────┼──────────────┐
   app Paseo      tropero CLI      plugin mỏng (G12)
        │            │              │
        ▼            ▼              ▼
  daemon Paseo ◄── WebSocket ──► tropero daemon
  (ghim 0.18.2)   (@getpaseo/     ├─ lõi điều phối   (không import Paseo)
        │          client)        ├─ sổ cái SQLite
        │                         ├─ hộp thư đi + bộ giao tin
        ▼                         ├─ lớp tiếp hợp host (Paseo)
  Claude · Pi ────────── MCP ───► └─ MCP server (tool theo vai trò)
```

Các gói mã:

| Gói | Trách nhiệm | Được phép import |
| --- | --- | --- |
| `core` | Id, lỗi có cấu trúc, dấu nhận diện tin và yêu cầu, kiểu của bề mặt tool | Không gì của Paseo |
| `ledger` | Lược đồ SQLite, giao dịch, khoá và lease | `core` |
| `host` | Giao diện `HostAdapter` và một host giả để kiểm thử | `core` |
| `runtime` | Hộp thư đi, theo dõi phiên, đối soát giữa sổ cái và host | `core`, `host`, `ledger` |
| `definitions` | Định dạng file định nghĩa agent, các lớp ưu tiên, tin cậy dự án, dịch sang tuỳ chọn khởi chạy | `core`, `host` |
| `host-paseo` | Hiện thực `HostAdapter` bằng `@getpaseo/client`; đọc phiên bản daemon và chặn bản thấp hơn sàn | `host`, SDK Paseo |
| `orchestrator` | Luật uỷ quyền, hỏi–đáp, điều khiển agent, bắt kết quả, giao đúng một lần; hiện thực bề mặt tool theo từng phiên | `core`, `host`, `ledger`, `runtime`, `definitions` |
| `mcp` | Cổng MCP; nhận diện agent gọi bằng token riêng từng agent rồi chuyển lời gọi cho bề mặt tool | `core`, SDK MCP |
| `rooms` | Thư mục cấu hình riêng của từng loại agent, dò trạng thái đăng nhập, lệnh đăng nhập trong room | `core` |
| `cli` | Lệnh `tropero` cho người dùng và tiến trình daemon (`tropero serve`) | tất cả |
| `paseo-plugin` | Panel trong app và tự gắn MCP cho phiên mở tay (G12) | SDK plugin Paseo |

`HostAdapter` là ranh giới duy nhất với host. Mười nguyên thuỷ nó phải cung cấp, xếp theo mức quan trọng (lấy từ mục 12.3 của bản kiểm kê):

1. Định danh phiên chính xác, sống qua restart và resume.
2. Bơm tin vào một phiên cụ thể: đánh thức phiên rảnh, steer phiên đang chạy, xếp hàng chờ.
3. Sự kiện kết thúc lượt: hoàn tất kèm văn bản cuối, bị huỷ, lỗi.
4. Bề mặt tool thay đổi theo phiên.
5. Tạo phiên theo chính sách (cwd, model, tool, prompt, env) có tín hiệu sẵn sàng; dừng và chứng minh đã dừng.
6. Kiểm kê phiên đang sống, phân biệt "không có" với "không rõ".
7. Sổ ghi bền theo phiên.
8. Đọc transcript và mức dùng token.
9. Vòng đời worktree và workspace.
10. Ngắt thao tác đang chạy; móc trước khi nén context.

---

## 3. Ánh xạ nguyên thuỷ sang Paseo

| # | Nguyên thuỷ | Cách làm trên Paseo qua SDK | Tình trạng |
| --- | --- | --- | --- |
| 1 | Định danh phiên | `agent.id` của daemon, bền qua restart | Có |
| 2 | Bơm tin | `agents.ref(id).send(text, { activeTurnBehavior, sourceAgentId, messageId })`; phiên rảnh tự mở lượt mới; phiên `closed` được resume | Đã chạy được trên Claude và Pi: `queue`, `steer`, `interrupt` đúng nghĩa, cùng `messageId` không giao trùng. Mặc định cho nguồn ngoài là `interrupt`, nên tropero luôn truyền rõ hành vi. Lệnh gửi lại cùng `messageId` treo tới khi tin gốc được giao, còn sau restart thì bị bỏ qua lặng lẽ; vì vậy mọi lệnh gửi có hạn chờ và mỗi lần gửi lại dùng `messageId` mới |
| 3 | Sự kiện lượt | Subscription `turn_completed / failed / canceled`; văn bản cuối qua `lastMessage` hoặc `timeline.refetch` | Có, nhưng không đủ một mình: đăng ký ngay sau khi tạo vẫn lỡ `turn_started` của lượt đầu. Prompt đầu của phiên tạo kèm `parent` nằm trong timeline dưới dạng tool_call `agent_message`, không phải `user_message`; lớp tiếp hợp đổi nó về mục user. Lượt bị restart giết thì Claude không phát sự kiện nào (phiên chuyển thẳng sang `closed`), còn Pi phát `turn_failed`. Luôn bù bằng `refetch` và đối soát trạng thái |
| 4 | Tool theo phiên | MCP server của tropero lọc danh sách tool theo token | Có cho tool của tropero. Tool gốc của agent (sửa file, shell) chỉ đặt được lúc mở phiên |
| 5 | Tạo và dừng | `agents.create({ config, cwd, parent, prompt, env, labels })`; dừng bằng `archive()` | Đã chạy được. Dừng hẳn: `archive()` của SDK là đủ (huỷ lượt trong 3–4 giây, tiến trình biến mất). Huỷ lượt mà giữ agent: SDK công khai không có, dùng tool `cancel_agent` ở cổng `/mcp/agents` của daemon hoặc CLI `paseo stop` |
| 6 | Kiểm kê | `agents.list({ subscribe: {} })`; trạng thái `initializing, idle, running, error, closed` | Có. "Không rõ" phải tự suy khi mất kết nối |
| 7 | Sổ bền | SQLite của tropero | Tự làm (D4) |
| 8 | Transcript, usage | `timeline.refetch` có phân trang; `lastUsage` chỉ là của lượt gần nhất | Transcript: có. Usage: tự cộng dồn mỗi lượt |
| 9 | Worktree | `workspaces.create({ source: { kind: "worktree", action: "branch-off" \| "checkout", … } })`, `archive` | Đã chạy được. Archive xoá thư mục worktree nhưng giữ branch và commit. **Thay đổi chưa commit bị xoá không cảnh báo**, nên tropero phải kiểm `git status` sạch trước khi archive. Không có merge, diff, status; dùng `git` trực tiếp |
| 10 | Ngắt; móc nén | Ngắt: `send` với `interrupt`. Móc trước khi nén: **không có** | Ngắt: có. Nghỉ hưu context: làm theo ngưỡng `contextWindowUsedTokens` cuối mỗi lượt thay cho móc |

Khác biệt giữa các agent cần xử lý riêng:

| Khía cạnh | Claude Code | Pi |
| --- | --- | --- |
| Nhận MCP | Có | Có từ Pi 0.99 (máy đang cài 1.7.0) |
| System prompt lúc tạo | Có | Có |
| Steer, ngắt, resume sau restart | Có | Có |
| Chế độ quyền | 5 chế độ; tropero dùng `bypassPermissions` | Không có |
| Xin quyền dùng tool | Có; tắt bằng chế độ trên | Không |
| Tool gốc mặc định | Hơn 30 tool, cộng mọi MCP server người dùng đã cấu hình | Đúng 4 tool: `read`, `bash`, `edit`, `write` |
| Duyệt trước tool MCP (`toolPolicy.preapproved`) | Có, đã chạy | Không hỗ trợ; có trường này thì tạo agent bị từ chối, phải bỏ |
| Giới hạn tool gốc | Allowlist `--tools` qua `options.extraArgs`, đã chạy | Paseo không có tuỳ chọn theo từng agent; xem mục 8 |
| Thư mục cấu hình riêng (room, D14) | `CLAUDE_CONFIG_DIR`, đã chạy qua Paseo | `PI_CODING_AGENT_DIR`, đã chạy qua Paseo |

Nguyên tắc: trường định nghĩa nào một agent không hỗ trợ thì **báo lỗi rõ**, không âm thầm bỏ qua.

---

## 4. Các giai đoạn

Cỡ việc là tương đối (S nhỏ, M vừa, L lớn, XL rất lớn), không phải ước lượng thời gian. Mỗi giai đoạn chỉ bắt đầu khi giai đoạn nó phụ thuộc đã đạt điều kiện hoàn thành. Cột "Nhóm tính năng" trỏ tới các nhóm F0–F20 trong mục 13 của bản kiểm kê.

| Giai đoạn | Nội dung | Nhóm tính năng | Cỡ | Phụ thuộc |
| --- | --- | --- | --- | --- |
| G0 | Thử nghiệm khả thi | – | S | – |
| G1 | Nền tảng | F0 | L | G0 |
| G2 | Định nghĩa agent | F1 | M | G1 |
| G3 | Uỷ quyền lõi và giao kết quả | F2, F3 | XL | G2 |
| G4 | Điều khiển và hỏi–đáp với chủ | F4, F5 | L | G3 |
| G5 | Bằng chứng và tiếp tục | F6, F7 | L | G4 |
| G6 | Uỷ quyền lồng nhau và sức khoẻ | F8, F9 | L | G5 |
| G7 | Chế độ Lead và giao diện người dùng | F10 | M | G6 |
| G8 | Sổ đăng ký, giám sát, peer cục bộ | F11–F13 | L | G6 |
| G9 | Manager | F14–F18 | XL | G8 |
| G10 | Chief | F19 | L | G9 |
| G11 | Liên máy và trigger từ ngoài | F20 | M | G8 |
| G12 | Plugin mỏng và phát hành 1.0 | – | M | G10 |

G7 và G8 làm song song được. G11 làm song song với G9 được.

**Bổ sung ngày 2026-12-03.** Ba bài viết về điều phối nhiều agent được rà theo từng giai đoạn; tóm tắt và nguồn ở [research/orchestration-lessons.md](research/orchestration-lessons.md). Mỗi giai đoạn chưa làm (G5–G12) có thêm một khối "Bổ sung từ bài học ngoài". Với G1–G4 đã xong, bảng dưới ghi bài học nào chạm tới, và phần thiếu được đẩy sang giai đoạn nào:

| Giai đoạn đã xong | Bài học chạm tới | Đã có | Phần thiếu, làm ở |
| --- | --- | --- | --- |
| G1 Nền tảng | Transactional outbox; fencing id cho mỗi lần giao; tách luồng ứng dụng khỏi luồng provider; chạy lâu không chết | Outbox, biên nhận, đối soát. Gia cố chạy lâu làm ngày 2026-12-03 (mục 9, B1) | Fencing: `ticket` làm ngay (D18), mở rộng ở G5, G8, G11. Một agent sống qua nhiều phiên host: G5 (thế hệ), G6 (kế nhiệm), G7 (đổi chế độ) |
| G2 Định nghĩa agent | Quyền theo vai; nhóm duyệt nhiều góc nhìn; hội đồng model; chi phí token của lược đồ tool; skill thay cho mô tả dài | Năm nhóm tool, bảy định nghĩa kèm sẵn (có `reviewer`, `validator`) | Khai báo làn ghi trong định nghĩa và lúc giao việc: G6. Ghi đè model theo lần giao, đo token của lược đồ, bật nhóm `skills`: G7 |
| G3 Uỷ quyền và giao kết quả | Chia làn không chồng file; hợp đồng trước; không chia việc tuần tự; người làm và người kiểm; cổng tất định | Trần 5 agent, kết quả đúng một lần. Hai dòng về làn và hợp đồng thêm vào prompt của Lead ngày 2026-12-03 | Chuyển kết quả cho người kiểm bằng tham chiếu, file hợp đồng: G5. Từ chối làn chồng nhau, ngân sách theo nhiệm vụ: G6. Cổng chất lượng do tropero chạy: G9 |
| G4 Điều khiển và hỏi–đáp | Tool kết thúc tường minh; thang leo khi không ai trả lời; một luồng duyệt chung; bí mật nằm ngoài agent | Room không chứa bí mật. `report_result`, nhắc, leo thang và `tropero answer` làm ngày 2026-12-03 (D18, D19) | Cha không báo cáo khi con còn việc: G6. `tropero inbox` gom câu hỏi và yêu cầu duyệt: G7, rồi dùng lại ở G9, G10, G12 |

### G0. Thử nghiệm khả thi

**Trạng thái: đã chạy ngày 2026-12-02 trên Claude Code và Pi.** Kết quả đầy đủ ở [spikes/g0/RESULTS.md](spikes/g0/RESULTS.md). Sáu trong bảy câu hỏi có câu trả lời "có" trên cả hai agent. Câu 7 trả lời "có một phần": phiên resume được và còn nhớ ngữ cảnh, nhưng lượt đang chạy và tin đang xếp hàng không sống qua restart. Không có phát hiện nào buộc phải đổi kiến trúc.

Mục tiêu: diệt rủi ro trước khi viết mã thật. Chạy daemon 0.18.2 ở thư mục home cô lập (`npx @getpaseo/cli@0.18.2`, cờ `--home`), viết script dùng một lần.

Bảy thử nghiệm, mỗi cái trả lời một câu hỏi có/không:

1. SDK 0.18.2 có kết nối và tạo được agent trên daemon 0.18.2 không, với cả Claude và Pi?
2. `config.mcpServers` kèm token riêng có tới được cả hai agent không, và MCP server có nhận diện đúng agent gọi không?
3. `send` với `activeTurnBehavior: "queue"` từ tiến trình ngoài có xếp hàng đúng không, và gửi lại cùng `messageId` có bị giao hai lần không? `steer` và `interrupt` có đúng nghĩa trên cả hai agent không?
4. Sự kiện kết thúc lượt và văn bản cuối có đáng tin không, kể cả khi lượt rất ngắn? Gửi tin vào phiên rảnh và phiên `closed` có mở lượt mới không?
5. Dừng hẳn một agent bằng kênh nào thì chắc: `archive()`, tool `kill_agent` qua cổng `/mcp` của daemon, hay CLI?
6. Tạo worktree qua SDK rồi `archive`: thư mục và branch còn hay mất?
7. Restart daemon giữa lượt: agent ở trạng thái gì, tropero có dựng lại được bức tranh không?

Điều kiện hoàn thành:

- Có bảng kết quả bảy thử nghiệm trên 0.18.2.
- Mỗi ô "không" có cách vòng đã chạy thử, hoặc một quyết định ghi rõ.
- Mục 3 của roadmap này được sửa theo kết quả thật.

### G1. Nền tảng

**Trạng thái: mã đã xong ngày 2026-12-02 trên nhánh `g1-foundation`, chưa commit.** Năm gói `core`, `host`, `ledger`, `runtime`, `host-paseo`; 49 ca kiểm thử trên host giả đều đạt.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Bộ hợp đồng xanh trên host giả | Đạt (10/10 ca) |
| Bộ hợp đồng xanh trên daemon 0.18.2 | Claude: đạt trọn bộ trong bốn lượt chạy liên tiếp (lượt gần nhất 15/15, gồm cả ca của G2). Pi: mỗi ca đều từng đạt, nhưng chưa có lượt nào đạt trọn; các ca trượt đều do endpoint của model Pi trả 429 (xem mục 8) |
| Chạy trong CI | Workflow đã viết và công thức của nó chạy được trên một bản sao sạch ở máy này (Node 26, macOS). Chưa chạy trên GitHub, chưa thử Node 24. Bộ hợp đồng trên daemon thật không chạy được ở CI vì cần tài khoản agent |
| Tắt daemon giữa chừng rồi bật lại: tự nối lại, sổ cái khớp kiểm kê | Đạt trên daemon thật với Claude và Pi |
| Tắt tropero giữa một giao dịch: không còn bản ghi dở dang | Đạt (ca giết tiến trình bằng SIGKILL, và hai ca khôi phục ý định tạo phiên) |

Các món còn nợ đã được xếp vào giai đoạn sau; xem mục 8.

Hạng mục:

- Khung repo, các gói ở mục 2, kiểm tra kiểu nghiêm ngặt, CI.
- Sổ cái SQLite: bảng phiên, cạnh sở hữu, yêu cầu, kết quả, biên nhận, hộp thư đi, lease, cấu hình. Mọi thay đổi trạng thái đi qua giao dịch.
- `HostAdapter` cùng host giả chạy trong bộ nhớ, đủ để kiểm thử lõi mà không cần Paseo.
- `host-paseo`: kết nối, tự nối lại, dò cờ tính năng, đối soát kiểm kê lúc khởi động và sau mỗi lần mất kết nối.
- Đối soát sau restart daemon: agent đang `running` mà chuyển sang `closed` không kèm sự kiện kết thúc lượt thì được đánh dấu mất lượt; tin chưa có biên nhận được gửi lại sau khi đối chiếu timeline người nhận.
- Đưa bảy thử nghiệm của G0 vào bộ kiểm thử hợp đồng để chạy lặp lại, thay cho kết quả chạy một lần.
- Lỗi có cấu trúc (loại, thao tác, đã rollback chưa, bước tiếp theo).
- Bộ kiểm thử hợp đồng cho `HostAdapter`, chạy được trên host giả và trên daemon thật.

Điều kiện hoàn thành:

- Bộ kiểm thử hợp đồng xanh trên host giả và daemon 0.18.2 trong CI; thêm bản mới nhất vào ma trận khi có bản mới hơn.
- Tắt daemon Paseo giữa chừng rồi bật lại: tropero tự nối lại và sổ cái khớp với kiểm kê thật.
- Tắt tropero giữa một giao dịch: khởi động lại không còn bản ghi dở dang.

### G2. Định nghĩa agent

**Trạng thái: mã đã xong ngày 2026-12-02 trên nhánh `g1-foundation`, chưa commit.** Thêm hai gói `definitions` và `cli`; tổng cộng 72 ca kiểm thử trên host giả đều đạt.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Một file hỏng làm cả lần nạp thất bại, báo đúng file và dòng | Đạt, kể cả qua lệnh `tropero definitions` |
| Cùng định nghĩa `scout` khởi chạy được trên mọi agent được hỗ trợ, hoặc báo rõ trường không áp dụng | Claude: chạy, giới hạn tool được ép thật (`scout` không tạo được file, `implementer` tạo được và không hỏi quyền). Pi: chạy sau khi báo rõ `capabilities` không áp dụng |
| Lớp dự án và lớp riêng tư chỉ nạp khi dự án đã được tin cậy | Đạt |

Khác với kế hoạch ban đầu:

- **Giới hạn tool viết theo nhóm trung lập**, không theo tên tool của Pi. Thay cho danh sách tên tool, định nghĩa dùng `capabilities` với năm nhóm `read`, `search`, `edit`, `shell`, `web`, vì tên tool gốc khác nhau giữa các agent. File dùng trường `tools` hay `excludeTools` bị từ chối kèm gợi ý trường thay thế.
- **Mặc định là từ chối khi provider không làm được.** Định nghĩa có `capabilities` mà chạy trên Pi thì bị từ chối với lỗi nêu tên trường; người gọi phải chủ động chấp nhận bỏ trường đó.
- **Subagent gốc của Claude (`Task`) luôn bị cấm** ở phiên có giới hạn tool, để mọi uỷ quyền đi qua tropero.
- **Chưa làm:** trường `thinking` mới được chuyển nguyên cho host, chưa kiểm trên agent thật; `systemPromptMode: replace` bị báo không hỗ trợ trên mọi provider vì Paseo chỉ nối thêm system prompt.

Hạng mục:

- Định dạng file Markdown có frontmatter (`name`, `enabled`, `description`, `model`, `thinking`, `capabilities`, `agents`, `systemPromptMode`…).
- Trường mới `provider` để chọn Claude hay Pi cho từng vai.
- Bốn lớp ưu tiên: đóng gói sẵn < toàn cục < dự án tin cậy < riêng tư trong repo. Luật gộp mảng (`+tên`, `-tên`).
- Bảy định nghĩa đóng gói sẵn: `scout`, `researcher`, `implementer`, `reviewer`, `validator`, `ship`, `generalist`. Phần prompt do dự án tự viết.
- Bộ dịch trường định nghĩa sang tuỳ chọn khởi chạy của từng agent, kèm báo cáo trường không hỗ trợ.
- Lệnh `tropero definitions` để xem danh sách hiệu lực và lỗi.

Điều kiện hoàn thành:

- Một file hỏng làm cả lần nạp thất bại với thông báo chỉ đúng file và dòng.
- Cùng một định nghĩa `scout` khởi chạy được trên mọi agent được hỗ trợ (Claude, Pi), hoặc báo rõ trường nào không áp dụng.
- Lớp dự án và lớp riêng tư chỉ được nạp khi người dùng đã tin cậy dự án.

### G3. Uỷ quyền lõi và giao kết quả

Đây là phần nặng nhất và mọi tầng trên đều dùng lại nó.

**Trạng thái: mã đã xong ngày 2026-12-02 trên nhánh `g1-foundation`, chưa commit.** Thêm hai gói `orchestrator` và `mcp`, thêm daemon vào `cli`. 113 ca trên host giả và 28 ca trên daemon Paseo 0.18.2 thật (Claude Haiku làm Lead, worker trên Claude và Pi) đều đạt.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Lead giao việc cho ba Agent trên các provider được hỗ trợ, vẫn trò chuyện được trong lúc chờ, nhận đủ ba kết quả | Đạt với ba Agent trên hai provider (Claude, Pi): Lead trả lời được câu hỏi chen giữa, ba kết quả về trong tin `[tropero]`, mỗi kết quả đúng một lần |
| Giết tropero sau khi Agent xong nhưng trước khi giao: khởi động lại thì giao đúng một lần | Đạt trên Paseo thật (`SIGKILL`) |
| Giết daemon Paseo giữa chừng: không kết quả nào mất hay giao đôi | Đạt: việc đang chạy được báo cho Lead là `failed` kèm lý do, đúng một lần. Tropero không tự chạy lại việc |
| Agent không có quyền uỷ thác thì không thấy `delegate_agent` | Đạt: Agent không được gắn MCP server của tropero; endpoint cũng trả danh sách tool rỗng cho token của Agent |

Khác với kế hoạch ban đầu:

- **Tropero tự giữ kết quả, không dựa vào hàng đợi của Paseo** (D11). Hàng đợi của Paseo mất khi daemon restart và không cho biết tin đã vào lượt hay chưa, nên tropero chỉ gửi khi chủ rảnh và chỉ để một tin chưa có biên nhận cho mỗi chủ.
- **Agent con sống đúng một việc** (D12): kết quả có biên nhận thì phiên bị archive. `steer` và hỏi lại thuộc G4.
- **Mọi agent chạy không cần người duyệt** (D9), và tool gốc của Claude là danh sách cho phép (D10). Phiên Claude mặc định trên máy này mang khoảng 95 tool MCP thừa kế; worker của tropero mang đúng các tool trong `capabilities` của định nghĩa.
- **Biên nhận không dựa được vào `turnId`.** `turnId` mất sau khi daemon restart hay archive; biên nhận nay là "tin có `turnId`, hoặc ngay sau tin có đầu ra của agent".
- **Lời giao việc đầu tiên của agent con không phải `user_message`** mà là một `tool_call` tên `agent_message`; lớp tiếp hợp đổi nó về vai `user`.
- **Trạng thái `blocked` chưa có** trong `list_agents` ở G3; G4 đã thêm. Các trạng thái: `working`, `blocked`, `settling`, `lost`, `unknown`.
- **Chưa làm ghi đè model hay mức suy luận** trong `delegate_agent`; xem mục 8.

Hạng mục:

- MCP server với token riêng từng agent; danh sách tool trả về tuỳ vai trò và quyền của agent gọi.
- `delegate_agent`: kiểm quyền, ghi ý định vào sổ cái trước, tạo agent với `parent`, chờ sẵn sàng, rollback nếu hỏng. Trả về khi được chấp nhận, không chờ xong.
- `list_agents` với trạng thái `working`, `blocked`, `settling`, `unknown`, `lost`.
- Giao kết quả **đúng một lần** cho đúng chủ: bắt sự kiện kết thúc lượt, ghi kết quả, đưa vào hộp thư đi, gửi qua hàng đợi của Paseo với `messageId` cố định, ghi biên nhận khi tin đã vào lượt của chủ.
- Gộp nhiều kết quả tới cùng lúc vào một lần giao (fan-in); tropero giữ tin lại khi hàng đợi của một người nhận gần chạm giới hạn 100 tin của Paseo.
- Đánh thức chủ đang rảnh; chủ đang chạy thì chờ tới hết lượt.
- Lệnh `tropero lead` để mở một phiên Lead có sẵn tool của tropero.

Điều kiện hoàn thành:

- Lead giao việc cho ba Agent trên các provider được hỗ trợ (Claude, Pi), vẫn trò chuyện được trong lúc chờ, và nhận đủ ba kết quả.
- Giết tropero ngay sau khi Agent xong nhưng trước khi giao: khởi động lại thì kết quả được giao đúng một lần.
- Giết daemon Paseo giữa chừng: không kết quả nào bị mất hay giao đôi.
- Agent không có quyền uỷ thác thì không thấy tool `delegate_agent`.

### G4. Điều khiển và hỏi–đáp với chủ

**Trạng thái: mã đã xong ngày 2026-12-02 trên nhánh `g1-foundation`, chưa commit.** Thêm gói `rooms`; `orchestrator` có thêm tám tool. 149 ca trên host giả và 33 ca trên daemon Paseo 0.18.2 thật (Claude Haiku làm Lead, worker trên Claude và Pi, mọi phiên chạy trong room) đều đạt.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Agent hỏi, chủ trả lời sau 30 phút, Agent tiếp tục đúng việc cũ | Host giả: đạt với đồng hồ giả 30 phút, kể cả khi tropero và host cùng khởi động lại trong lúc chờ. Paseo thật: worker Claude và Pi gọi `await_owner`, đứng ở `blocked` qua một lần `SIGKILL` tropero, nhận câu trả lời và trả đúng kết quả, mỗi agent đúng một kết quả. Quãng chờ thật trên Paseo là 45 giây (đổi được bằng `TROPERO_ASK_WAIT_MS`); 30 phút chỉ được giả lập, theo quyết định ngày 2026-12-02 |
| `interrupt_agent` thay nhiệm vụ đang chạy mà không tạo ra hai kết quả | Đạt trên Claude và Pi thật: đổi việc giữa `sleep 150`, kết quả của việc mới về trước khi lệnh cũ kịp xong, 165 giây sau vẫn chỉ một kết quả. Host giả kiểm thêm trường hợp host không gửi `turnId` trong sự kiện |
| `stop_agent` trên cây ba tầng: không còn agent mồ côi; một con không dừng được thì cha được giữ lại và báo rõ | Host giả: đạt cả hai vế (dừng theo thứ tự lá, giữa, gốc; con kẹt thì cha ở lại, anh em của nó vẫn bị dừng, gọi lại là dừng hết). Paseo thật: mới kiểm dừng một tầng, vì agent chưa được uỷ thác tiếp (B13 ở mục 9) |

Khác với kế hoạch ban đầu:

- **Luật "`await_owner` là lời gọi cuối của lượt" chỉ kiểm được một phần.** Server thấy lời gọi tool của tropero, không thấy tool gốc của agent. Đã làm: khi còn câu hỏi mở, mọi lời gọi `await_owner` hay `notify_owner` tiếp theo bị từ chối kèm lời dặn kết thúc lượt. Phần còn lại là B2 ở mục 9.
- **Agent con nay được gắn MCP server của tropero** với đúng hai tool `await_owner` và `notify_owner`. Ở G3 agent con không có MCP server nào; `delegate_agent` vẫn chỉ Lead mới thấy.
- **Luật xác định kết quả đổi** từ "tin cuối của lượt đầu" sang D15, vì một nhiệm vụ nay trải qua nhiều lượt.
- **Câu hỏi và ghi chú đi chung tin với kết quả** (D17); loại tin trong hộp thư đi đổi tên từ `results` thành `updates`.
- **`stop_agent` không tạo tin kết quả.** Báo cáo dừng nằm ngay trong câu trả lời của tool, kèm tin cuối của agent; trong sổ cái nhiệm vụ mang kết quả `canceled` đánh dấu `inline`.
- **`steer` và `interrupt` không bao giờ được gửi lại.** Một lệnh đổi việc gửi hai lần sẽ huỷ luôn lượt mới. Tin đã gửi được chờ 120 giây để hiện trong transcript; quá hạn thì `interrupt` và câu trả lời làm nhiệm vụ thành `failed`, còn `steer` bị bỏ qua (B5).
- **Sự kiện kết thúc lượt mang `turnId`**, và sự kiện của một lượt khác với lượt đang giữ nhiệm vụ bị bỏ qua. Nhờ đó sự kiện `canceled` của lượt vừa bị đổi việc không bị hiểu thành kết quả.
- **Thêm room và gỡ Codex** (D13, D14): hai việc không nằm trong kế hoạch G4, làm theo yêu cầu ngày 2026-12-02.
- **Thêm lệnh** `tropero room`, `tropero room login <claude|pi>` và cờ `tropero serve --no-rooms`. `tropero status` có thêm trạng thái `blocked`.

Hạng mục:

- `stop_agent` (đóng cả cây con, con trước cha sau), `steer_agent`, `interrupt_agent`, `inspect_agent`, `read_agent_transcript`.
- `await_owner` theo kiểu phiếu: tool trả về ngay, lượt kết thúc, câu trả lời tới bằng tin mới. Không dùng lời gọi tool chặn, vì timeout MCP của từng agent không kiểm soát được.
- `reply_agent`, `notify_owner`.
- Luật: `await_owner` phải là lời gọi cuối cùng của lượt. Kiểm ở server; vi phạm thì trả lỗi.

Điều kiện hoàn thành:

- Agent hỏi, chủ trả lời sau 30 phút, Agent tiếp tục đúng việc cũ.
- `interrupt_agent` thay nhiệm vụ đang chạy mà không tạo ra hai kết quả.
- `stop_agent` trên cây ba tầng: không còn agent mồ côi; nếu một con không dừng được thì cha được giữ lại và báo rõ.

### G5. Bằng chứng và tiếp tục

**Trạng thái: xong ngày 2026-12-03, đã commit và push lên `main`.** `orchestrator` có thêm bốn tool (`report_result`, `read_evidence`, `attach_handoff`, `resume_agent`), sổ cái lên bản 6, `tropero serve` có bộ giám sát. 184 ca trên host giả và 40 ca trên daemon Paseo 0.18.2 thật (Claude Haiku làm Lead, worker trên Claude và Pi GLM-5.3-flash; 27 ca hợp đồng host, 3 ca uỷ quyền, 7 ca điều khiển và thang câu hỏi, 3 ca chuyển kết quả và tiếp tục) đều đạt; lượt chạy thứ ba, sau khi sửa lỗi review, cả bốn bộ thoát mã 0. Cùng đợt này sửa B1, B3, B6, B11 của mục 9 (D18, D19, D20), vốn không nằm trong kế hoạch G5. CI trên GitHub đạt với Node 24.

Review độc lập (một agent phụ đọc toàn bộ mã của G5, không thấy quá trình làm): 10 lỗi đã sửa kèm ca kiểm thử. Dọn phiên bị một phiên hỏng chặn cả lượt dọn; đổi việc bị mất khi host chập chờn; lệnh dừng cũ huỷ nhầm thế hệ mới của agent; daemon chết vì yêu cầu `GET //`; vượt trần agent khi giao song song; sổ cái hỏng sau một `COMMIT` lỗi; và bốn lỗi nhỏ. Phần review nêu mà chưa làm nằm ở mục 8.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Kết quả của `scout` chuyển được cho `implementer` bằng tham chiếu, không dán lại nội dung | Host giả: đạt, kể cả khi agent viết đã bị dọn; một mục hỏng trong `files` thì cả thao tác bị từ chối. Paseo thật: đạt theo cả hai chiều, Claude viết cho Pi đọc (43 giây) và Pi viết cho Claude đọc (40 giây). Lead chỉ đưa `result:<agent>#<số>`; agent đọc gọi `read_evidence` và báo đúng dữ kiện mà Lead chưa hề nhắc tới |
| `resume_agent` bằng tham chiếu của người khác bị từ chối | Host giả: đạt, cùng ba ca từ chối khác (kết quả `failed`, kết quả còn đang giao, hết chỗ). Paseo thật: Lead thứ hai gọi `resume_agent` với tham chiếu của Lead thứ nhất và nhận "You have no result" |
| Kho kết quả đọc được sau khi agent tạo ra nó đã bị dọn | Host giả: sau 8 ngày giả lập và một lần dọn sổ, `read_evidence` vẫn đọc được báo cáo. Paseo thật: agent viết đã bị archive trước khi agent đọc được giao việc |
| Báo cáo gửi bằng ticket của thế hệ trước bị từ chối sau khi agent được tiếp tục | Host giả: đạt, thế hệ tăng một và ticket cũ bị từ chối kèm tên việc hiện tại. Paseo thật: agent được tiếp tục trả kết quả thứ hai đúng việc mới; không có ca ép agent thật dùng lại ticket cũ |

Số đo trên Paseo thật (2026-12-03):

- **Agent quên `report_result` bao nhiêu lần**: lượt chạy đầu có 21 nhiệm vụ trên Claude Haiku và Pi GLM-5.3-flash, cần đúng 1 lời nhắc. Lời nhắc đó không phải do agent quên: tropero bị `SIGKILL` đúng lúc agent gọi `report_result`, hai lần gọi nhận `ECONNREFUSED`, agent kết thúc lượt, tropero sống lại và nhắc, agent báo cáo lần ba. Tức là đường nhắc cũng cứu được báo cáo gửi hụt lúc tropero chết.
- **Lượt chạy thứ ba** (sau khi sửa lỗi review): 17 kết quả qua ba bộ điều phối, 0 lời nhắc `report_result`.
- **Agent báo cáo dài hơn yêu cầu.** Được dặn "report exactly X", cả hai model thường kèm bằng chứng (lệnh đã chạy, câu đã hỏi). Bài kiểm vì vậy chỉ đòi báo cáo có chứa X.
- **Kích thước context lúc xong**: Claude báo (khoảng 8 000 token cho một việc nhỏ), Pi không báo. Lời nhắc "context đã lớn" vì thế chỉ có trên Claude.
- **Thang câu hỏi** chạy với mốc rút ngắn (nhắc sau 20 giây, lên người dùng sau 50 giây): Lead nhận lời nhắc, `tropero questions` liệt kê câu hỏi, câu trả lời của người dùng tới agent và agent hoàn tất; Lead được báo là người dùng đã trả lời.

Kiểm tay bộ giám sát (2026-12-03): `SIGKILL` tiến trình làm việc thì bộ giám sát báo "restarting in 2s" và tiến trình mới lên sau 3 giây. Đặt `TROPERO_MAX_RSS_MB=1` thì sau 60 giây tiến trình tự thoát với mã 70 và được khởi động lại. `SIGTERM` bộ giám sát thì cả hai cùng thoát với mã 0, `daemon.json` được xoá. Đường mất lease chưa kiểm (mục 8).

Khác với kế hoạch ban đầu:

- **Cổng hoàn thành và ticket (D18) làm ở đây, không chờ G6.** `resume_agent` cần ticket theo thế hệ, và B3 được yêu cầu sửa ngay. G6 còn phần "cha không được báo cáo khi con còn việc".
- **`resume_agent` không gọi API riêng nào của host**: gửi tin cho phiên đã archive là Paseo mở lại nó (đo ở [spikes/g5/RESULTS.md](spikes/g5/RESULTS.md)). Tool vì vậy đi chung đường hộp thư đi với mọi tin khác.
- **"Biên nhận dừng sạch" thu hẹp thành**: kết quả `completed`, hoặc `canceled` do chính chủ đó gọi `stop_agent`. Kết quả `failed` không tiếp tục được: phiên có thể đã hỏng.
- **Lỗi "không có quyền" và "không tồn tại" trả cùng một câu**, để một Lead không dò được tham chiếu của Lead khác.
- **Kích thước context không in trên mọi kết quả.** Chỉ khi agent xong với từ 80 000 token trở lên, tin kết quả mới thêm một câu khuyên mở agent mới kèm tham chiếu thay vì `resume_agent`. In con số ở mọi kết quả chỉ thêm nhiễu cho Lead.
- **Sổ cái có dọn định kỳ** (mỗi giờ, giữ 7 ngày): nội dung tin đã có biên nhận và thao tác đã xong bị xoá; kết quả, phiên và token của phiên thì giữ, vì `resume_agent` cần.
- **Biến môi trường mới**: `TROPERO_QUESTION_REMIND_SECONDS`, `TROPERO_QUESTION_ESCALATE_SECONDS`, `TROPERO_NOTIFY_COMMAND`, `TROPERO_MAX_RSS_MB`. Lệnh mới: `tropero questions`, `tropero answer`, cờ `serve --notify` và `serve --no-supervise`.
- **Chưa làm**: "hợp đồng trước" mới là lời dặn trong prompt của Lead cộng kênh `files`; chưa có gì ép các làn nhận cùng một file hợp đồng. Xem lại ở G7 cùng các chế độ Lead.

Hạng mục:

- Kênh `files` duy nhất cho mọi tool nhận đính kèm; giới hạn kích thước; thiếu một file thì từ chối cả thao tác.
- Tham chiếu kết quả `result:<agent>#<số>`, số cấp toàn cục và không tái dùng.
- `read_evidence`, `attach_handoff`.
- `resume_agent`: tiếp tục đúng phiên đã lưu, chỉ khi người gọi sở hữu một kết quả hoàn tất hoặc một biên nhận dừng sạch.

Bổ sung từ bài học ngoài (2026-12-03):

- **Mỗi lần `resume_agent` là một lần giao mới**: yêu cầu mới, `ticket` mới, thế hệ của agent tăng một. Báo cáo mang ticket của thế hệ trước bị từ chối (fencing).
- **Người làm và người kiểm**: tham chiếu kết quả là đường để một `validator` hay `reviewer` ở phiên mới nhận việc của `implementer` mà không thấy quá trình làm. Prompt của Lead dặn: việc đáng kiểm thì kiểm bằng agent mới, đưa tham chiếu chứ không tóm tắt lại.
- **Hợp đồng trước**: file hợp đồng (giao diện, tên, định dạng mà các làn cùng dựa vào) đi qua kênh `files` tới mọi agent của một đợt chia làn.
- **Tiếp tục hay mở mới là một lựa chọn có giá**: tin kết quả ghi kích thước context của agent lúc xong (`contextWindowUsedTokens` của lượt cuối). Phiên đã lớn, hoặc đã nguội quá hạn prompt cache, thì mở agent mới kèm tham chiếu thường rẻ hơn tiếp tục.
- **Bằng chứng bền cho lượt**: báo cáo của `report_result` nằm trong sổ cái từ lúc agent gọi tool, nên trường hợp cả tropero lẫn host cùng chết khi agent vừa xong không còn phải báo `failed` (trả một phần món nợ "lỗi kép khi mất `turnId`").

Điều kiện hoàn thành:

- Kết quả của `scout` chuyển được cho `implementer` bằng tham chiếu, không dán lại nội dung.
- `resume_agent` bằng tham chiếu của người khác bị từ chối.
- Kho kết quả đọc được sau khi agent tạo ra nó đã bị dọn.
- Bổ sung: báo cáo gửi bằng ticket của thế hệ trước bị từ chối sau khi agent được tiếp tục.

### G6. Uỷ quyền lồng nhau và sức khoẻ

**Trạng thái: xong ngày 2026-12-03, đã commit và push lên `main`.** Agent giao việc tiếp được (ba tầng mặc định), mỗi lời giao mang tiêu chí đánh số, lời của người đi nguyên văn tới lá, báo cáo trả lời từng tiêu chí, làn ghi không chồng nhau, mỗi nhiệm vụ có trần và chủ được cảnh báo khi agent đứng, lặp hay tự mở agent ngoài tropero. Sổ cái lên bản 8. 235 ca trên host giả và 49 ca trên daemon Paseo 0.18.2 thật (Claude Haiku làm Lead, worker trên Claude và Pi GLM-5.3-flash; 29 ca hợp đồng host, 3 ca uỷ quyền, 7 ca điều khiển và thang câu hỏi, 3 ca chuyển kết quả và tiếp tục, 7 ca cây ba tầng) đều đạt; cả năm bộ được chạy lại sau khi sửa lỗi review và đều thoát mã 0.

**Bộ kiểm trên Paseo thật bắt được một lỗi câu chữ mà host giả không thể thấy.** Ca "dừng cây ba tầng" đỏ hai lần liền: agent tầng giữa đọc lời của người (vốn nói với Lead: "gọi `delegate_agent` với loại agent này…") như thể nói với chính nó, thấy lời đó "mâu thuẫn" với lời giao của mình, và làm đúng câu tropero dặn: dừng lại hỏi chủ. Khối "From the user" nay nói rõ người đang nói với ai, và rằng phần dặn về cách tổ chức công việc là dành cho phiên gốc và đã được thực hiện: lời giao bên dưới chính là kết quả của nó. Sau khi sửa: không còn câu hỏi nào ngoài kịch bản, và mỗi nhiệm vụ tốn ít hơn (bảng số đo bên dưới). Bộ kiểm cây nay đỏ nếu có bất kỳ agent nào hỏi một câu mà kịch bản không dựng.

Hai lượt review độc lập (hai agent phụ, không thấy quá trình làm): một lượt đọc mã tìm lỗi logic, một lượt đọc mọi câu chữ tropero gửi cho agent. Mỗi phát hiện được xét riêng; phần nhận đều có ca kiểm thử đỏ trên mã cũ và xanh trên mã mới.

- **Logic, 17 phát hiện, sửa 14 (một cái sửa một phần), thêm ca kiểm cho một cái, không sửa hai.** Nặng nhất: agent được tạo ra đúng lúc chủ của nó bị dừng hoặc bị đổi việc thì thành agent mồ côi (nay việc ghi nhận agent mới kiểm lại chủ còn đúng nhiệm vụ đó không; không thì agent bị dừng trên host và không được ghi). Còn lại: `interrupt_agent` dừng agent con trước khi kiểm tham số; `resume_agent` nhận một tham chiếu cũ để vòng qua lần dừng vì trần hay vì context lớn; ngưỡng context không có số khi agent bị dừng giữa lượt; đổi việc không đặt lại trần; trần thời gian tính cả lúc máy ngủ và lúc tropero tắt (nay cộng dồn theo từng bước ngắn, mỗi bước tối đa 5 phút); bản ghi lời của người bị nhân bản khi vượt trần lưu; dò lặp không thấy vòng `list_agents` vì tuổi đổi theo từng lần gọi, và cảnh báo lặp không tự đóng khi lượt kết thúc hay sau khi tropero khởi động lại; agent lạ không được báo khi agent cha đã xong; agent tầng giữa mất bộ tool của chủ khi hết quyền giao tiếp dù còn agent con; làn so có phân biệt hoa thường và từ chối đường dẫn có ngoặc; cổng báo cáo của cha không tính agent con đang được tạo. Hai phát hiện không sửa và phần còn lại của phát hiện sửa một phần được ghi ở mục 8 và mục 9.
- **Câu chữ, 25 phát hiện, nhận cả 25, trong đó bốn cái chỉ nhận một phần.** Thành hai quyết định mới: D42 (giới hạn của người giao tự đi xuống agent con) và D43 (câu trả lời không nới được làn; nới làn là tham số `writes` của `reply_agent`). Phần còn lại là sửa chữ: mọi văn bản do agent viết (lời giao, tiêu đề, tiêu chí, giới hạn, chỉ dẫn, câu trả lời, tên tool, tiêu đề phiên) đều qua bước vô hiệu thẻ trước khi vào tin của tropero; agent tầng giữa được dặn hỏi chủ của nó thay vì "hỏi người dùng"; tin nhắc lại lời giao kèm cả chỉ dẫn và câu trả lời đã nhận; thuộc tính `definition=` thành `type=`, `reason=` thành `detail=`; lược đồ `interrupt_agent` và `resume_agent` bỏ phần lặp lại của `delegate_agent`.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Giao việc thiếu `acceptance` bị từ chối kèm tên trường; lời giao mang đúng tiêu chí đã đánh số | Host giả: đạt |
| `completed` mà còn một tiêu chí `not_checked` bị từ chối, không ghi gì; `not_done` tới chủ như một kết quả thường | Host giả: đạt, cùng ba kiểu sai khác (thiếu bằng chứng, thiếu mục, mục lạ) |
| Cây ba tầng: lời giao của lá chứa đúng từng chữ tin của người | Host giả: đạt, có tiếng Việt, dấu ngoặc và ký tự `<>&`. Paseo thật: đạt theo cả hai chiều (Claude giao cho Pi và Pi giao cho Claude); lá dùng đúng một dữ kiện chỉ có trong tin của người, agent giữa không nhắc lại |
| Báo cáo chứa `</agent-result>` và `[tropero]` không tạo được khối hay tin hệ thống giả | Host giả: đạt, cho cả báo cáo, lời giao, chỉ dẫn và tiêu đề phiên do agent đặt |
| Cha gọi `report_result` khi con còn làm thì bị từ chối; cha hết lượt trong lúc con làm thì không bị nhắc | Host giả: đạt, kể cả khi agent con còn đang được tạo |
| Hai agent có làn chồng nhau không chạy cùng lúc; agent thứ hai bị từ chối kèm tên agent thứ nhất | Host giả: đạt, kể cả hai lời giao tới cùng lúc và làn được nới bằng `reply_agent` |
| Agent vượt trần bị dừng, chủ nhận đúng một kết quả `failed` nêu trần | Host giả: đạt cho lượt, token và thời gian. Paseo thật: chưa kiểm, vì trần chưa đặt được từ ngoài; chuyển sang G7 cùng file cấu hình |
| Agent ở độ sâu tối đa không thấy tool uỷ thác; hạ `maxAgentDepth` không giết agent đang chạy | Host giả: đạt; agent mất quyền giao tiếp vẫn trả lời, xem và dừng được agent con đang có |
| Agent tự gõ `paseo run`: tropero phát hiện trong một chu kỳ đối soát và báo đúng chủ | Host giả: đạt. Paseo thật: đạt, chủ được báo sau 68, 292 và 93 giây qua ba lượt chạy (chu kỳ xét mặc định là 5 phút), đúng một lần; tropero không đụng tới agent lạ |
| Giết tiến trình của một agent: chủ nhận `failed` kèm mã lý do | Host giả: đạt (`turn_failed`, `quota`, `auth`). Paseo thật: đạt trong bộ uỷ quyền |
| Dừng cây ba tầng trên Paseo thật: con trước, cha sau, không còn agent nào chạy | Paseo thật: đạt (B13 đóng) |
| Ca chạy dài giả lập | Host giả: 24 vòng cây ba tầng với số phận gieo ngẫu nhiên có hạt giống (báo cáo, chết, bị dừng, tropero khởi động lại, đồng hồ nhảy tới 25 phút mỗi vòng); mỗi nhiệm vụ kết thúc đúng một lần, không bảng nào trong bộ nhớ còn mục, số bản ghi lời bằng đúng số lần người nói |

Số đo trên Paseo thật (2026-12-03, lượt chạy sau khi sửa lỗi review):

| Số đo | Giá trị |
| --- | --- |
| Lần phải nhắc agent báo cáo | 0 trên cả bốn bộ (3 nhiệm vụ uỷ quyền, 8 kết quả điều khiển, 6 kết quả chuyển giao, 11 nhiệm vụ cây) |
| Báo cáo bị từ chối, lần dừng vì trần, lần gửi lại lời giao | 0, 0, 0 |
| Cảnh báo | 1 (đúng cái kịch bản dựng: agent tự mở agent ngoài tropero) |
| Câu hỏi của agent ngoài kịch bản | 0 sau khi sửa khối "From the user"; trước đó ca dừng cây đỏ vì đúng một câu như vậy |
| Agent tầng giữa có chép lại dữ kiện của người vào lời giao nó viết không | Không, ở cả hai chiều (Claude giao cho Pi, Pi giao cho Claude); lá vẫn dùng đúng dữ kiện đó |
| Một nhiệm vụ trên Claude Haiku (6 nhiệm vụ) | nhiều nhất 2 lượt, 1 228 token vào cộng ra (trung bình 732); cache đọc nhiều nhất 53 992 |
| Một nhiệm vụ trên Pi GLM-5.3-flash (5 nhiệm vụ) | nhiều nhất 2 lượt, 35 728 token (trung bình 13 887); cache đọc nhiều nhất 19 968 |
| Cùng bộ đó trước khi sửa khối "From the user" | Claude Haiku: nhiều nhất 3 lượt, 3 751 token; Pi: nhiều nhất 71 045 token (trung bình 22 819) |
| So với trần mặc định của một nhiệm vụ (50 lượt, 2 000 000 token) | Nhiệm vụ lớn nhất đo được dùng 2 lượt và 71 045 token: còn cách trần hơn 25 lần. Các nhiệm vụ của bộ kiểm đều ngắn, nên con số này chỉ nói trần không chặn việc nhỏ; trần có vừa với việc thật dài hay không thì phải đo khi dùng thật |

Khác với kế hoạch ban đầu:

- **D42 và D43 sinh ra từ review câu chữ**, không có trong thiết kế đầu. Cả hai đóng một đường vòng: giao việc để lách một lệnh cấm, và một câu "được" nói miệng làm sổ cái ghi sai làn.
- **Trần thời gian là thời gian làm việc, không phải thời gian trên đồng hồ.** Bản đầu trừ quãng chờ chủ trả lời khỏi tuổi của nhiệm vụ; bản này cộng dồn từng bước giữa hai lần xét, mỗi bước tối đa 5 phút, nên máy ngủ tám tiếng chỉ tính là 5 phút.
- **Đổi việc đặt lại trần** của nhiệm vụ (lượt, token, thời gian, số lần giao): nhiệm vụ mới là một việc khác. Ghi ở "Chờ chủ xem".
- **Làn so không phân biệt hoa thường**, vì hệ file mặc định của macOS và Windows là vậy; trên Linux hai đường dẫn chỉ khác hoa thường bị coi là chồng nhau, tức là phía an toàn.
- **Gửi lại lời giao sau khi nén và dừng vì trần chưa kiểm trên Paseo thật**: cả hai cần hạ ngưỡng từ ngoài, mà file cấu hình là hạng mục 1 của G7.
- **Lead chưa khai các làn dự định**: hoãn sang G7 cùng playbook chia làn.

Viết lại ngày 2026-12-03 sau đợt nghiên cứu ([research/synthesis.md](research/synthesis.md)). Câu hỏi của giai đoạn này: khi cây có hơn một tầng, lời của người có tới được lá mà không lệch, và sự thật ở lá có lên được gốc mà không bị tô lại không.

Hạng mục, theo thứ tự làm:

1. **Sửa chữ trước khi thêm tầng** (mạch prompt): đóng khung kết quả là lời của agent và vô hiệu thẻ, tiền tố hệ thống trong thân báo cáo; đổi tên `delegate_agent.agent` → `agent_type`, `resume_agent.session` → `ref`; bổ sung bước kế tiếp cho các lỗi còn thiếu; sửa hai chỗ tự mâu thuẫn trong `scout.md` và `ship.md`.
2. **Lời giao có tiêu chí** (D22) và **báo cáo theo tiêu chí** (D23).
3. **Lời của người đi nguyên văn** (D24).
4. **Uỷ quyền lồng nhau** (D25): agent có `agents` trong định nghĩa và còn độ sâu thì nhận `delegate_agent` cùng bộ tool của chủ; ba trần lưu trong sổ cái.
5. **Trạng thái chờ con và cổng hoàn tất của cha** (D26); dừng cây con khi cha kết thúc bất thường.
6. **Làn ghi** (D27).
7. **Ngân sách, mã lý do, cảnh báo, dò đứng lâu và dò lặp** (D28). Usage: Claude báo theo lượt, Pi báo tổng phiên và báo trễ, nên lớp tiếp hợp đưa cả hai dạng lên và sổ cái tự cộng.
8. **Gửi lại lời giao sau khi context bị nén; từ chối `resume_agent` trên phiên quá ngưỡng** (D29).
9. **Đối soát**: agent có trong Paseo, mang label cha là một agent của tropero, mà không có trong sổ cái thì chủ của agent cha nhận một cảnh báo. Không tự xoá. `listSessions` phải thấy cả agent nền.
10. **Trả nợ**: B5 (chỉ dẫn không tới thì chủ được báo), B13 (dừng cây ba tầng trên Paseo thật), kiểm đường mất lease và quá bộ nhớ bằng đồng hồ giả, kiểm `supervise()`, `resume_agent` trên agent bị dừng giữa lượt trên Paseo thật, Pi chết lúc rảnh (`reload` rồi gửi lại).

Không làm ở G6, và vì sao: phiên kế nhiệm (G7, D29); câu hỏi về ý định chuyển tiếp nguyên văn, khoá tài nguyên, tệp nối chung (G9); agent giám sát đọc trace và tự khởi động lại (không làm, D28); đường worker nhắn worker (không làm; lý do ở mục 4 của file bài học).

Điều kiện hoàn thành:

- Giao việc thiếu `acceptance` bị từ chối kèm tên trường; lời giao tới agent mang đúng các tiêu chí đã đánh số.
- `report_result` với `completed` mà còn một tiêu chí `not_checked` bị từ chối và không có kết quả nào được ghi; `not_done` tới chủ như một kết quả thường, không kèm chữ "failed".
- Cây ba tầng: lời giao của lá chứa đúng từng chữ tin của người gửi cho Lead, dù agent giữa không nhắc lại. Trên Paseo thật: một dữ kiện chỉ có trong tin của người được lá dùng đúng.
- Một báo cáo chứa thẻ đóng `</agent-result>` và một dòng `[tropero]` không tạo ra được khối hay tin hệ thống giả trong tin gửi chủ.
- Agent cha gọi `report_result` khi còn một agent con đang làm thì bị từ chối và không có kết quả nào được ghi; agent cha kết thúc lượt trong lúc con còn làm thì không bị nhắc.
- Hai agent có làn chồng nhau không chạy được cùng lúc trong một cây; agent thứ hai bị từ chối kèm tên agent thứ nhất.
- Agent vượt trần ngân sách bị dừng, chủ nhận đúng một kết quả `failed` nêu rõ trần nào bị vượt.
- Agent ở độ sâu tối đa không thấy tool uỷ thác; hạ `maxAgentDepth` không giết agent đang chạy.
- Một agent tự gõ `paseo run`: tropero phát hiện trong một chu kỳ đối soát và báo đúng chủ.
- Giết tiến trình của một agent: chủ nhận kết quả `failed` kèm mã lý do, không bị bịa ra kết quả.
- Dừng một cây ba tầng trên Paseo thật: con trước, cha sau, không còn agent nào chạy.
- Ca chạy dài giả lập: cây ba tầng chạy nhiều giờ đồng hồ giả, có tiến trình bị giết ngẫu nhiên, các bảng trong bộ nhớ không phình.

### G7. Chế độ Lead và giao diện người dùng

**Trạng thái: xong ngày 2026-12-03, đã commit và push lên `main`.** Người đứng ngoài cây nay thấy được cây (`tropero status`, `stats`, `intent`, `inbox`) và chen vào được mà không qua Lead (`call`, `stop`, `answer`, `budget`, `renew`); Lead mở ở chế độ vừa làm vừa điều phối hoặc chỉ điều phối, và chế độ sau được ép bằng danh sách tool chứ không bằng lời dặn; mọi trần nằm trong `config.json`; cây có trần token; năm playbook được cài vào room (hai cái cần chọn model chỉ được cài khi `delegate.models` có phần tử); Lead chọn được model cho từng lần giao trong danh sách người cho phép. Sổ cái lên bản 10. 300 ca trên host giả và 68 ca trên daemon Paseo 0.18.2 thật (lớp tiếp hợp 33, người dùng và chế độ Lead 12, cây 7, điều khiển 6, sandbox 4, uỷ quyền 3, bàn giao 3), chạy lại toàn bộ sau lần sửa cuối.

**Các bộ kiểm thật không còn phụ thuộc vào việc một model làm Lead có gọi đúng tool hay không.** Lead trong các bộ này là một phiên thật nhưng thụ động (chỉ trả `NOTED` khi nhận tin `[tropero]`), và mọi lời gọi tool đi qua `tropero call`, đúng đường mà người dùng dùng để chen vào. Ba ca còn cần một Lead tự quyết thì giữ nguyên là Lead thật: giao cùng một câu hỏi cho hai model, nạp playbook bằng tool `Skill`, và trả lời đúng một dữ kiện sau khi đổi phiên.

**Bộ kiểm trên Paseo thật bắt được ba thứ mà host giả không thể thấy.**

- **`tropero renew` giết mọi agent đang chạy của Lead** (D54). Paseo dừng một phiên thì dừng luôn các phiên mang label cha trỏ tới nó; host giả không làm thế. Nay lần đổi phiên cắt các agent khỏi phiên host cũ trước khi dừng nó, host giả dừng dây chuyền y như Paseo, và hợp đồng host có ca cho cả hai.
- **Agent Pi tạo ra ngay trước khi tropero chết thì mất tool của tropero suốt đời phiên** (B19): Pi chỉ nối tới máy chủ MCP lúc khởi động. Không sửa được từ phía tropero; ca bộ giám sát chờ agent nối xong rồi mới giết daemon, và lỗi được ghi nhận.
- **Một agent trên model nhỏ làm theo câu người dặn riêng cho Lead** (B21). Lời dặn làm Lead của bộ kiểm thụ động ("khi có tin `[tropero]` thì chỉ trả lời NOTED") được chép nguyên văn cho mọi agent theo D24; ở một lượt chạy, agent Claude Haiku trả lời `NOTED` ba lượt liền rồi kết thúc `failed` / `no_report`. tropero xử đúng (nhắc hai lần, ghi thất bại có báo); câu chữ của khối lời người giữ nguyên, lỗi được ghi nhận, và lời dặn trong bộ kiểm nay nói rõ nó chỉ dành cho Lead.

Hai lượt review độc lập (hai agent phụ, không thấy quá trình làm). Mỗi phát hiện được xét riêng; phần nhận về logic đều có ca kiểm đỏ khi gỡ bản sửa và xanh khi có nó.

- **Logic: 9 phát hiện đã được người review dựng lại bằng thử nghiệm; sửa 8, giữ 1 làm đánh đổi có ghi chép** (mục 36 của "Chờ chủ xem": Lead chọn model của provider không giới hạn được tool cho một loại agent chỉ đọc). Nặng nhất: tin tới lúc Lead đang đổi phiên rơi vào phiên sắp bị dừng, và kết quả chưa ai đọc vẫn được bản bàn giao ghi là "đã giao"; tin gửi cho Lead có phiên host đã mất bị đánh hỏng vĩnh viễn; lời người gõ ở dòng lệnh bị một lần đọc transcript chạy song song ghi đè. Thành D55. Còn lại: `resume_agent` chạy được trong lúc Lead đang đổi phiên; `tropero stop <lead>` hỏng giữa chừng khi một agent tự xong; nới trần của cây trong lúc cây đang bị dừng vẫn dừng nốt các agent còn lại; các khoá `limits.*` nhận 0 dù 0 làm tropero đứng; bước nâng cấp sổ cái lên bản 9 chạy bậc hai theo số phiên (32 800 phiên: 205 giây; nay 0,3 giây, và 1,2 giây cho 131 200 phiên, sau khi dựng một chỉ mục đủ cho bước đi xuống cây).
- **Viết ca kiểm cho các bản sửa đó lộ thêm hai lỗi thật.** (1) Bản sửa đầu cho `tropero stop <lead>` kiểm "agent đã xong chưa" ở sai chỗ: kết quả được ghi trong lúc chờ tới lượt dừng, sau bước kiểm. (2) Lượt của Lead bị cắt khi đã có một tin khác xếp hàng sau nó thì tin đang đọc dở không bao giờ được giao lại: lần gửi lại hộp thư đầu tiên sau khi host nối lại là của lớp runtime, chạy trước bước xét lượt bị cắt. Cách sửa là luật giữ tin của D55.
- **Câu chữ: 23 phát hiện, nhận 20, bỏ 3** (một cái nhận một phần). Lớn nhất là #17: lời người gõ qua `tropero call` tới agent dưới tên Lead và bị đóng khung như văn bản của một agent; nay nó tới với tên người nói ("the user, in place of lead-1") và không bị trích dẫn. Phần còn lại là sửa chữ: Lead ở chế độ chỉ điều phối được dặn gộp các bước nhỏ liên quan vào một nhiệm vụ thay vì mỗi bước một agent; ghi chú bàn giao nói đúng những gì phiên mới sẽ có và không có; lời từ chối ở trần của cây nói đúng việc kế tiếp theo vai của người bị từ chối; `tropero stop` thất bại in ai chưa dừng và vì sao.

| Điều kiện hoàn thành | Kết quả |
| --- | --- |
| Khoá lạ trong `config.json` làm daemon từ chối khởi động và nêu tên khoá; `tropero config` in đúng nguồn của từng giá trị | Host giả: đạt, kể cả kiểu sai, giá trị ngoài khoảng, và 0 ở khoá mà 0 không có nghĩa "tắt" |
| `tropero stats` của một cây khớp tổng các bộ đếm theo phiên, kể cả lượt của chính Lead | Host giả: đạt. Paseo thật: đạt (Lead 4 lượt và 30 token; agent Claude 1 lượt, 744 token; agent Pi 1 lượt, 16 211 token (token vào cộng ra, không tính cache đọc)) |
| `tropero stop` dừng trọn cây ba tầng, in từng nút đã dừng, Lead được báo người đã dừng những agent nào | Host giả: đạt. Paseo thật: đạt |
| `tropero call` giao được việc thay Lead, kết quả tới Lead như mọi kết quả khác | Host giả: đạt. Paseo thật: đạt; mọi bộ kiểm thật nay dùng đường này |
| Cây chạm trần token: mọi agent dừng với `tree_budget_exceeded`, Lead giao thêm bị từ chối kèm lý do, có mục trong `inbox`; sau `budget --add` thì giao được tiếp | Host giả: đạt, trên provider báo usage theo lượt và theo phiên. Paseo thật: đạt |
| Bề mặt tool của ba vai nằm dưới trần của D36 | Host giả: đạt; trần là 2 800 (Lead), 3 600 (agent giao được việc) và 1 200 token (agent lá) |
| Lead `orchestrate` trên Claude thật không có tool sửa file và không có shell; trên Pi lệnh mở Lead bị từ chối | Paseo thật: đạt. Tool của Lead đó: `Glob`, `Grep`, `Read`, `Skill`, `ToolSearch` |
| `tropero renew`: phiên mới mang lời của người, agent đang mở và tham chiếu kết quả; agent đang chạy không bị ảnh hưởng, kết quả của chúng tới phiên mới | Host giả: đạt. Paseo thật: đạt sau D54; Lead mới trả lời đúng một dữ kiện chỉ có trong lời người gửi cho phiên cũ |
| Lượt của Lead bị cắt khi đang đọc một kết quả: kết quả được gửi lại đúng một lần | Host giả: đạt, kể cả khi đã có tin khác xếp hàng sau lượt đó. Paseo thật: đạt (khởi động lại daemon Paseo giữa lượt; host báo "session closed without a turn-ended event") |
| `delegate.models`: hai model cho cùng một câu hỏi trong một lượt, hai kết quả mang đúng tên model; model ngoài danh sách, model host không có và `thinking` sai bị từ chối trước khi tạo agent; danh sách rỗng thì lược đồ không có hai tham số | Host giả: đạt. Paseo thật: đạt, kèm một agent chạy ở mức suy luận mà model có |
| Playbook có trong room và Lead thật nạp được bằng tool `Skill` | Paseo thật: đạt; agent có nhóm `skills` cũng thấy đúng các playbook của vai nó |
| Phép đo sandbox có kết quả ghi lại | Paseo thật: bốn cấu hình, kết quả ở D53; bộ `sandbox.contract.ts` giữ chúng |
| Trên Paseo thật: agent bị nén context nhận lại lời giao; agent vượt trần lượt bị dừng với đúng một kết quả `failed` | Paseo thật: đạt. Trong một nhiệm vụ trên Claude Haiku, tropero thấy 2 lần nén và agent nhận lại lời giao 2 lần; trần lượt cho đúng một kết quả `failed` nêu trần |
| Ca chạy dài giả lập | Host giả: nhiều cây, người chen vào bằng `stop` và `call`, Lead đổi phiên giữa chừng, tiến trình bị giết ngẫu nhiên theo hạt giống; mỗi nhiệm vụ kết thúc đúng một lần, không bảng nào trong bộ nhớ còn mục |

Số đo trên Paseo thật (2026-12-03, lượt chạy sau lần sửa cuối):

| Số đo | Giá trị |
| --- | --- |
| Lần phải nhắc agent báo cáo | 0 ở mọi bộ: 37 kết quả qua mười bộ con (người dùng 7, model 4, trần cây 5, trần lượt 2, nén 1, bộ giám sát 2, lượt bị cắt 1, điều khiển 6, bàn giao 6, cây 3) |
| Vậy có cần hook chặn kết thúc phiên không | Không: số lần nhắc vẫn bằng 0 ở mọi bộ có agent làm việc bình thường. Hai lần nhắc duy nhất từng thấy là của agent Pi mất tool ở B19, và hook không cứu được trường hợp đó |
| Usage đọc từ host thật | Lead 4 lượt và 30 token; agent Claude 1 lượt, 744 token; agent Pi 1 lượt, 16 211 token (token vào cộng ra, không tính cache đọc) |
| Nén context | Trong một nhiệm vụ trên Claude Haiku, tropero thấy 2 lần nén và agent nhận lại lời giao 2 lần |
| Bộ giám sát | Daemon bị `SIGKILL` giữa lúc hai agent làm việc được dựng lại, và mỗi nhiệm vụ kết thúc với đúng một kết quả |
| Agent lạ | Một agent mà agent của tropero tự mở bằng tool của Paseo được báo cho chủ 81 giây sau khi nó có mặt trên host |
| `orchestrator.ts` | 3 869 dòng trước khi tách, 2 653 dòng sau; phần chuyển ra nằm ở chín module, mỗi module một việc |

Khác với kế hoạch ban đầu:

- **D44–D55 sinh ra trong lúc làm**, không có trong thiết kế đầu (D30–D41). Ba cái đổi hẳn một quyết định trước: D52 thay công tắc model bằng một danh sách do người đặt, D53 không bật hàng rào nào theo mặc định sau khi đo, D54 sửa lời hứa "agent đang chạy không bị ảnh hưởng" của việc đổi phiên.
- **Không làm hook `Stop`**: số lần nhắc đo được bằng 0.
- **Agent của Lead sau `tropero renew` rời khỏi cây Subagents của app Paseo** (hệ quả của D54; nợ ghi ở mục 8, trả ở G12).
- **`orchestrator.ts` được tách** thành lớp chính cộng chín module (`types`, `intent`, `evidence`, `budget`, `root-health`, `views`, `models`, `describe`, `format`); mỗi lớp tách ra nhận đúng những gì nó dùng.
- **Lượt chạy lại đầu tiên sau các bản sửa có bốn ca đỏ, không ca nào do tropero**: Lead `orchestrate` giao việc tạo file cho một agent (đúng vai của nó, bài kiểm giả định nó sẽ không làm thế); Lead đọc nhầm số bước của playbook; hàm đọc câu trả lời của bộ kiểm trả về khi câu trả lời mới viết được một nửa; và B21. Bốn chỗ đó được sửa trong bộ kiểm, rồi toàn bộ chạy lại.
- **Lượt chạy lại thứ hai có ba ca đỏ ở bộ điều khiển, cũng không do tropero**: ba ca đó đếm "từ khoá xuất hiện trong mọi tin gửi Lead", mà tin báo "người dùng đã giao việc thay bạn" chép cả lời giao nên từ khoá bị đếm thừa. Nay chúng đếm đúng khối câu hỏi và khối kết quả. Bộ đó được chạy lại riêng: năm ca xanh, còn ca thay nhiệm vụ đỏ thêm một lần vì phép kiểm mới đòi kết quả không được chứa từ khoá của nhiệm vụ cũ, trong khi agent Pi nhắc tới nhiệm vụ bị thay ở phần thiếu sót, đúng như tin thay nhiệm vụ dặn. Phép kiểm nay đòi đúng một kết quả và kết quả đó thuộc nhiệm vụ mới; ca đó được chạy lại một mình và xanh. Sáu bộ còn lại không đổi.
- **Chưa kiểm trên Paseo thật**: giới hạn B20 (Lead trên Pi, tin xếp hàng sau lượt bị cắt); việc tiến trình con nhận `SIGINT` hai lần khi Ctrl-C vẫn mới kiểm tay.

Viết lại ngày 2026-12-03 sau khi G6 chạy được cây nhiều tầng. Câu hỏi của giai đoạn này: người đứng ngoài cây có **thấy** được cây đang làm gì với ý của mình, có **chen vào** được mà không phải qua Lead, và Lead có được đặt đúng chỗ (điều phối, hay vừa làm vừa điều phối) bằng thứ kiểm được không. Thiết kế: D30–D41.

Hạng mục, theo thứ tự làm:

1. **File cấu hình** (D30): `config.json`, `tropero config`, `tropero config set`. Mọi trần của G6 thành khoá, kể cả bước cộng dồn thời gian làm việc (`activeStepMaxSeconds`, phải lớn hơn chu kỳ quét); các biến môi trường đang có vẫn dùng được và thắng file.
2. **Usage theo phiên, `tropero stats`** (D34): sổ cái bản 9 (bản 8 đã dùng ở G6 cho mốc nhiệm vụ và thời gian làm việc); model thực chạy và dấu băm định nghĩa ghi lúc giao.
3. **`tropero status` là một cây**: mỗi nút có trạng thái, tên việc, tuổi, mức dùng, làn, câu hỏi và cảnh báo còn mở; phiên gốc có thêm trạng thái trên host. `tropero intent <lead>` in đúng đoạn lời của người mà agent trong cây nhận.
4. **Người điều khiển từ CLI** (D33): `tropero call`, `tropero stop`; Lead được báo việc người đã làm. Lời người nói qua CLI (`tropero answer`, và lời giao qua `tropero call`) vào chung bản ghi lời của cây, để agent được giao sau đó cũng thấy (B16).
5. **`tropero inbox`** (D39), thay `tropero questions`.
6. **Trần token theo cây** (D35) và `tropero budget`.
7. **Trần bề mặt tool** (D36): rút gọn mô tả của `interrupt_agent` và `resume_agent` (hai tool này đang lặp lại phần mô tả tiêu chí của `delegate_agent`), ca kiểm giữ trần, số đo hiện trong `stats`.
8. **Chế độ Lead** (D31): `tropero lead --mode`, nhóm tool `skills`, từ chối `orchestrate` trên provider không giới hạn được tool.
9. **Phiên kế nhiệm** (D32, D50): `tropero renew <lead> [--mode …]`, bản bàn giao dựng từ sổ cái, cảnh báo khi context của Lead vượt ngưỡng.
10. **Sức khoẻ của phiên gốc** (D40, D51): giao lại một lần tin mà lượt đọc nó bị host cắt; phiên gốc hỏng hẳn hoặc mất khỏi host thì người được khuyên đổi phiên.
11. **Playbook** (D37): năm skill, cài vào room lúc daemon khởi động.
12. **Model theo lần giao** (D38, D52): danh sách `delegate.models` do người đặt, `listModels` trong lớp tiếp hợp, đối chiếu model và `thinking` với host, `model="…"` trên khối kết quả.
13. **Phép đo sandbox** (D41, D53): đo bốn cấu hình trên Claude thật; không bật mặc định, README chỉ cách tự bật trong room.
14. **Trả nợ và việc hoãn từ G6**: kiểm gửi lại lời giao sau khi nén và dừng vì trần trên Paseo thật (nay đặt được trần qua file cấu hình); bộ giám sát khởi động lại daemon bị giết, trên Paseo thật; các bộ kiểm thật chuyển sang `tropero call` cho những bước không cần model làm Lead; Lead khai các làn dự định (trong playbook chia làn, và báo cáo của cha trả lời từng làn); đo số lần nhắc báo cáo để quyết có cần hook chặn kết thúc phiên không.

Không làm ở G7, và vì sao: hook `Stop` cho room Claude khi số lần nhắc đo được vẫn bằng 0 (thêm một đường riêng cho một provider mà không có lỗi nào để sửa); provider Pi tuỳ biến có cờ `--tools` (phải sửa cấu hình daemon Paseo của người dùng, ngoài phạm vi SDK công khai); bộ kiểm hành vi cho prompt bằng agent thật chạy định kỳ (cần một quy tắc quyết định viết trước và ngân sách token riêng; ghi ở mục 8).

Điều kiện hoàn thành:

- Một khoá lạ trong `config.json` làm daemon từ chối khởi động và nêu tên khoá; `tropero config` in đúng nguồn của từng giá trị.
- `tropero stats` của một cây khớp với tổng các bộ đếm theo phiên trong sổ cái, kể cả lượt của chính Lead.
- `tropero stop` dừng trọn một cây ba tầng, in từng nút đã dừng, và Lead nhận một tin nói rõ người đã dừng những agent nào.
- `tropero call` giao được việc thay Lead, và kết quả tới Lead như mọi kết quả khác.
- Cây chạm trần token: mọi agent trong cây dừng với mã `tree_budget_exceeded`, Lead giao thêm thì bị từ chối kèm lý do, mục tương ứng có trong `tropero inbox`; sau `tropero budget --add` thì Lead giao được tiếp.
- Bề mặt tool của ba vai nằm dưới trần của D36, có ca kiểm thử giữ.
- Lead ở `orchestrate` trên Claude thật không có tool sửa file và không có shell; trên Pi thì lệnh mở Lead bị từ chối kèm lý do.
- `tropero renew`: phiên host mới mang đúng lời của người, danh sách agent đang mở và tham chiếu kết quả; agent đang chạy không bị ảnh hưởng và kết quả của chúng tới phiên mới. Trên Paseo thật: Lead mới trả lời đúng một dữ kiện chỉ có trong lời của người gửi cho phiên cũ.
- Lượt của Lead bị cắt khi đang đọc một kết quả: kết quả được gửi lại đúng một lần.
- Khi `delegate.models` có phần tử: Lead giao cùng một câu hỏi cho hai model trong một lượt và nhận hai kết quả mang đúng tên model; model ngoài danh sách, model host không có và giá trị `thinking` sai bị từ chối trước khi tạo agent. Khi danh sách rỗng: lược đồ `delegate_agent` không có hai tham số đó.
- Playbook có trong room của Lead và Lead thật nạp được một playbook bằng tool `Skill`.
- Phép đo sandbox có kết quả ghi trong khối trạng thái: đường nào chặn được, đường nào không.
- Trên Paseo thật: agent bị nén context nhận lại lời giao; agent vượt trần lượt bị dừng với đúng một kết quả `failed`.
- Ca chạy dài giả lập: nhiều cây, người chen vào bằng `stop` và `call`, Lead đổi phiên giữa chừng, tiến trình bị giết ngẫu nhiên; mỗi nhiệm vụ kết thúc đúng một lần và các bảng trong bộ nhớ không phình.

### G8. Sổ đăng ký, giám sát, peer cục bộ

Viết lại ngày 2026-12-03 sau khi nghiên cứu ([research/g8-coordination.md](research/g8-coordination.md), [research/g8-paseo-and-code.md](research/g8-paseo-and-code.md)). Các quyết định là D56–D65. G8 làm nền cho hai tầng trên: ghế điều phối có định danh bền, một đường thư giữa các tầng, và cách để tầng trên nhìn xuống mà không cầm lái. Câu hỏi mà mỗi hạng mục phải trả lời: ý của người đi qua thêm một tầng thì còn nguyên không, và người kiểm lại được bằng gì.

Hạng mục, theo thứ tự làm:

1. **Hộp thư đi có trần** (D62): trần gửi lại theo loại lỗi, tin hỏng nhả lại kết quả, ghi chú và thư nó mang, người nhận không giao được thì có người được báo. Làm trước mọi thứ khác: thêm loại tin mới lên một hộp thư không có trần là nhân chỗ hở lên.
2. **Ghế** (D56, D57, D63): cột `project`; `tropero manager`, `tropero chief`, `tropero close`; `tropero renew` cho mọi ghế; sức khoẻ và luật giữ thư cho mọi ghế; token của người giữ cũ bị xoá. Trả hai món nợ của mục 8 ("sức khoẻ phiên gốc chỉ xét vai `lead`").
3. **Sổ đăng ký** (D58): chính là các ghế trong sổ cái. `tropero status` xếp ghế theo dự án và ghi ai giám sát ai. Không có bảng mới, không có nhịp tim: trạng thái của ghế lấy từ thứ tropero đã theo dõi (lượt, cờ chú ý, lời khuyên đổi phiên).
4. **Thư** (D59): bảng `mail`, đi trong lô cập nhật; `message_supervisor`, `message_staff`; hàng rào; thư trong bản bàn giao.
5. **Tool giám sát** (D60): `list_staff`, `inspect_staff`, `read_staff_transcript`; `read_evidence` cho cây của cấp dưới; khung chống tiêm cho mọi transcript trả về agent.
6. **Peer** (D61): `list_peers`, `message_peer`, tắt theo mặc định.
7. **Hết hạn lưu** (D64): `retention.days`, chạy cùng nhịp dọn hằng giờ.
8. **`tropero audit`** (D65).
9. **Prompt**: prompt của Manager và Chief ở dạng chỉ giám sát; đoạn về thư trong prompt của Lead; mô tả của các tool mới. Theo [research/prompting-agents.md](research/prompting-agents.md), và qua một lượt review câu chữ độc lập.
10. **Đo**: bề mặt tool của bốn vai so với trần; trên Paseo thật, Claude và Pi có nạp lại danh sách tool giữa các lượt không; một đợt đo theo kịch bản thay cho "đợt dùng thật" (người không có mặt): phần token đầu vào của Lead do tin phối hợp chiếm, số lần gửi lại theo loại lỗi, số tin hỏng, số thư, và số byte sổ cái cho mỗi nhiệm vụ trước và sau khi hết hạn lưu.

Không làm ở G8, và vì sao:

- **Hai tool hướng lên theo tên vai, mỗi lượt lộ một cái**: thay bằng một tool (D59).
- **Hiện diện bằng nhịp tim, sổ đăng ký trên label hoặc metadata của Paseo**: Paseo 0.18.2 không có nhịp tim; label không sửa được qua SDK công khai; metadata bị phát kèm mọi snapshot.
- **Cấp trên nằm trên thang leo câu hỏi**: G10, cùng lúc Chief thành đỉnh thang.
- **Thang leo xét tiến triển của chủ**: cần số đo về lượt dài từ việc dùng thật; thang hiện tính theo đồng hồ và đã đo trên Paseo thật.
- **Xoá dòng khỏi sổ cái**: D64 chọn bỏ phần thân và giữ dòng; xem mục 8.
- **Băm nội dung và dấu vân cảnh báo**: thư trùng được chặn bằng so nguyên văn trong từng cặp gửi–nhận; chưa có nơi nào khác dùng băm.
- **`message_staff` nhắm tới agent của cấp dưới; đầu ra của tool trong transcript**: chờ số đo cho thấy cấp trên hay phải đi vòng.
- **Kiểm bản tóm tắt sau khi nén có kể sai ý người không**: D29 đã gửi lại nguyên văn lời giao sau khi nén; kiểm bằng model thì tốn và báo nhầm.

Điều kiện hoàn thành:

- Một tin không có biên nhận sau `limits.deliveryMaxAttempts` lần gửi thành `failed`; kết quả nó mang tới được ghế đó trong một lô sau khi ghế được đổi phiên; người có một mục `undeliverable` trong `tropero inbox`. Với agent: nhiệm vụ kết thúc `failed` / `undeliverable` và chủ nhận kết quả đó.
- Mở Manager thứ hai trên cùng dự án bị từ chối, kể cả từ một worktree khác của repo; Chief thứ hai bị từ chối; sau `tropero close` thì mở lại được.
- Lead ở dự án có Manager nhắn lên thì thư tới Manager trong lô cập nhật; đóng Manager thì cấp trên của Lead đó là Chief; không còn ai thì tool không có trong danh sách và lời gọi thẳng bị từ chối.
- Thư gửi cho ghế Manager đang không có người giữ được giữ lại, và tới người giữ mới đúng một lần sau `tropero renew`; bản bàn giao của người mới liệt kê thư gần đây.
- Người giữ cũ gọi tool sau khi ghế đã đổi người thì bị từ chối, và không thư nào được giao hai lần.
- Giám sát không cho quyền sở hữu: Manager không dừng, không lái, không trả lời thay được agent của Lead; `message_staff` tới agent của Lead, hoặc tới Lead của dự án khác, bị từ chối.
- Ba tool đọc không tạo tin nào trong phiên bị giám sát.
- `inspect_staff` cho thấy lời người đã nói với Lead và việc Lead đang giao; Manager đọc được bằng chứng của một kết quả trong cây của Lead.
- Transcript có chứa lệnh tiêm và thẻ đóng giả được trả về trong khung: mỗi mục một dòng JSON, trong thẻ có id ngẫu nhiên.
- Hàng rào thư: thư quá dài, quá `mailMaxWaiting`, quá `mailPerHour`, hoặc trùng nguyên văn bị từ chối kèm lý do.
- `peers.enabled` tắt thì không phiên nào thấy tool peer; bật thì hai Lead ở hai dự án nhắn nhau được; agent không bao giờ có tool peer.
- Sau `retention.days` (đồng hồ giả), phần thân của nhiệm vụ đã xong bị bỏ, `read_evidence` nói rõ là đã hết hạn và từ ngày nào, `Ledger.check()` vẫn sạch; thứ thuộc nhiệm vụ còn mở và lời người của ghế còn mở còn nguyên.
- `tropero audit` của một kết quả ở tầng ba in đủ chuỗi, từ lời người tới lúc kết quả tới Lead.
- Bề mặt tool của Manager và Chief nằm dưới trần đặt trong bộ kiểm; bề mặt của Lead không đổi khi nó không có cấp trên và peer đang tắt.
- Ca chạy dài giả lập: nhiều dự án, ghế đổi người giữa chừng, thư hai chiều, tin hỏng theo hạt giống, việc bỏ phần thân hết hạn chạy xen kẽ; không thư nào mất hay tới hai lần, không bảng nào trong bộ nhớ còn mục.
- Paseo thật: một Manager thật và một Lead thật nhắn nhau theo hai chiều; ghế Manager đổi người giữ khi đang có thư chờ; kết quả của phép đo "client có nạp lại danh sách tool không" được ghi lại.

### G9. Manager

Hạng mục:

- Mỗi dự án một ghế Manager, khoá theo thư mục Git chung: đã có từ G8 (D56, D57). G9 thêm tool làm việc cho ghế đó.
- `ProjectAssignment`: repo, branch gốc, phiên Lead chính xác, checkout. Không lưu trạng thái; trạng thái được suy ra.
- `delegate_work`: đặt chỗ phiên, tạo worktree, khởi chạy Managed Lead. Loại phiên `managed` là bất biến.
- Báo cáo tự động từ Managed Lead lên ghế Manager sau mỗi lượt hoàn tất, đi bằng thư của D59.
- `stop_lead` (tạm dừng, giữ phân công) và `resume_work`.
- Bằng chứng bắt buộc (`retain`) truyền xuống cả cây của Lead.
- Kết thúc phân công chỉ khi chứng minh được worktree đã bị gỡ.
- Trước khi archive một workspace worktree phải kiểm `git status` sạch, vì Paseo xoá thay đổi chưa commit mà không cảnh báo (kết quả G0).
- `remove_worktree`: lời gọi trả về ngay với yêu cầu chờ duyệt; người dùng duyệt bằng `tropero manager remove`, phải gõ xác nhận.
- `integrate_branch`: kiểm xung đột trước bằng `git merge-tree`, mặc định chỉ fast-forward, chứng minh bằng quan hệ tổ tiên trong Git.
- Khôi phục Manager về đúng phiên cũ; tự kích hoạt Manager nếu được bật.

Bổ sung từ bài học ngoài (2026-12-03):

- **Worktree cho từng agent khi cần**: `delegate_agent` nhận `isolation: "worktree"`; agent làm trên nhánh riêng, kết quả mang tên nhánh và danh sách file đã đổi. Đây là điều kiện của best of N và của các làn cùng sửa mã.
- **Đo làn bằng Git**: trong worktree, `git diff --name-only` so với làn đã khai ở G6. Sửa ngoài làn thì kết quả mang cảnh báo và không qua được cổng tích hợp.
- **`integrate_branch` là hàng đợi merge**: mỗi repo tích hợp từng nhánh một, nối đuôi. Xung đột hoặc cổng trượt thì nhánh được trả về đúng Lead đã tạo ra nó (`needs_update`), kèm đầu ra của lệnh kiểm.
- **Cổng chất lượng do tropero tự chạy**: `ProjectAssignment` khai các lệnh kiểm (`gates`: tên, lệnh, bắt buộc hay không). tropero chạy lệnh và ghi mã thoát cùng đầu ra làm bằng chứng; lời agent nói "test đã qua" không thay được. Nhánh chỉ được tích hợp khi mọi cổng bắt buộc đạt trên đúng commit đó.
- **Best of N**: `delegate_work` hoặc `delegate_agent` nhận `candidates: N`; mỗi ứng viên một worktree, cổng chất lượng lọc bản đạt, chủ chọn một. Worktree của các bản thua đi qua luồng duyệt gỡ worktree.
- **Báo cáo theo phần chênh**: báo cáo tự động của Managed Lead chỉ mang phần mới kể từ con trỏ của lần báo trước; con trỏ lưu theo phân công.
- **Quyền đẩy mã nằm ngoài worker**: agent con không nhận khoá để push hay mở PR; việc đó thuộc Manager hoặc người.
- **Trần chi phí theo phân công**, cộng từ trần theo cây của G7.

Điều kiện hoàn thành:

- Bổ sung: hai nhánh xin tích hợp cùng lúc được xử lý lần lượt; nhánh thứ hai được kiểm lại trên gốc đã có nhánh thứ nhất.
- Bổ sung: nhánh có cổng bắt buộc trượt không được tích hợp, kể cả khi Lead báo là đã qua.
- Bổ sung: best of 3 trên một việc nhỏ cho ra đúng một nhánh được chọn; hai worktree còn lại nằm trong hàng chờ duyệt gỡ.
- Manager giao hai mục tiêu cho hai Lead ở hai worktree; mỗi Lead điều cây Agent riêng; Manager nhận báo cáo và tích hợp một nhánh.
- Thay người giữ vai Manager giữa chừng: phân công, báo cáo đang chờ và thông báo kết thúc đều còn.
- Mở Manager thứ hai trên cùng repo bị từ chối.
- `integrate_branch` gặp xung đột thì trả `needs_update` và không thay đổi gì.
- Không có đường nào để model tự gỡ worktree mà không qua người duyệt, trừ khi repo đã được duyệt trước.

### G10. Chief

Hạng mục:

- Mỗi tropero daemon một ghế Chief: đã có từ G8 (D56). G10 thêm tool làm việc cho ghế đó.
- `list_environment`, `prepare_repository` (init hoặc clone, cần xác nhận), `open_workspace`, `rename_workspace`.
- `start_coordinator`, `resume_manager`.
- `stop_hierarchy` với ba phạm vi (`target`, `staff`, `all`), luôn cần người xác nhận.
- Chief chỉ tác động lên cấp dưới trực tiếp: các Manager và các Lead không có Manager.

Bổ sung từ bài học ngoài (2026-12-03):

- **Một luồng duyệt chung**: `stop_hierarchy`, `prepare_repository` và mọi thao tác cần người đi vào cùng hàng chờ với câu hỏi leo thang (`tropero inbox`), cùng lệnh duyệt, cùng lời nhắc không bao giờ im.
- **Bảng tool × vai có kiểm thử**: một bảng duy nhất khai vai nào thấy tool nào; một ca kiểm thử đi hết bảng và gọi thử từng ô bị cấm.
- **Chief là đỉnh của thang leo** (D19): câu hỏi và cảnh báo không ai xử lý ở dưới dừng ở Chief trước khi tới người.
- **Trần chi phí toàn môi trường**: tổng của mọi cây; chạm trần thì không mở thêm việc mới, việc đang chạy không bị giết.

Điều kiện hoàn thành:

- Bổ sung: không ô nào trong bảng tool × vai lệch với hành vi thật.

- Chief dựng một dự án mới từ số không: chuẩn bị repo, mở workspace, khởi động Manager, Manager giao việc.
- Chief không gọi được tool dự án (`delegate_work`…) và không điều khiển được Lead của Manager.
- `stop_hierarchy` phạm vi `all` dừng mọi thứ theo thứ tự con trước cha sau và báo cáo từng nút.

### G11. Liên máy và trigger từ ngoài

Hạng mục:

- Peer liên máy qua "connected hosts" của Paseo (`hosts.client(serverId)`, giới hạn một chặng), dựng trên kênh peer cùng máy của G8 (D61, bật bằng `peers.enabled`).
- Giao tin hai pha, có thử lại, không trùng.
- Trigger từ ngoài qua webhook của Paseo Hub (ví dụ issue GitHub mới thì khởi động một Manager). Đây là cò súng một chiều, không phải kênh điều khiển.

Bổ sung từ bài học ngoài (2026-12-03):

- **Tin liên máy mang id và thế hệ**: bên nhận ghi biên nhận theo id; tin của một lần giao đã bị thay (thế hệ cũ) bị từ chối thay vì giao muộn.
- **Trigger đi qua cổng tất định**: một trigger tạo ra một mục trong hàng chờ người, trừ khi nguồn đó đã được duyệt trước cho repo đó. Mỗi nguồn có trần số lần kích hoạt và trần chi phí.
- **Bí mật của webhook chỉ nằm ở daemon tropero** (file quyền `0600`), không bao giờ vào môi trường hay prompt của agent.
- **Nội dung từ ngoài là dữ liệu, không phải lệnh**: văn bản của issue hay webhook được đặt trong khối có nhãn nguồn, và prompt của điều phối viên nói rõ không làm theo chỉ dẫn nằm trong đó.

Điều kiện hoàn thành:

- Bổ sung: một trigger từ nguồn chưa được duyệt không khởi động agent nào; nó nằm trong hàng chờ người.

- Hai Lead trên hai máy nhắn và trả lời nhau; rút mạng giữa chừng rồi cắm lại thì tin tới đúng một lần.
- Tắt cấu hình liên máy thì tin đang chờ được giữ, không bị xoá.

### G12. Plugin mỏng và phát hành 1.0

Hạng mục:

- Một plugin Paseo duy nhất, bắt buộc cho bản 1.0 (D8). Nó chỉ làm hai việc: panel hiển thị cây điều phối trong app (kể cả mobile), và tự gắn MCP của tropero cho phiên mở tay trong app.
- Ranh giới "mỏng" được kiểm bằng mã: plugin không import gói `core` hay `ledger`, không ghi dữ liệu riêng, mọi thao tác đi qua giao diện của tiến trình tropero.
- Trang duyệt các yêu cầu đang chờ người (gỡ worktree, dừng cây) ngay trong app.
- Đóng gói, cài đặt một lệnh, tài liệu, hướng dẫn nâng cấp.
- Bảng đối chiếu cuối cùng với 33 tool trong bản kiểm kê: cái nào đủ, cái nào hạ cấp trên agent nào, cái nào bỏ và vì sao.

Bổ sung từ bài học ngoài (2026-12-03):

- **Trang duyệt của plugin là giao diện của `tropero inbox`**: cùng một hàng chờ, không có hàng chờ thứ hai trong plugin.
- **Bảng đối chiếu có thêm năm mẫu làm việc** (người làm và người kiểm, chia làn, best of N, hội đồng model, nhóm duyệt): mẫu nào chạy được, trên agent nào, bằng tool nào.
- **Chạy thử dài là điều kiện phát hành**: một lượt giả lập nhiều ngày trên host giả với đồng hồ giả (bộ nhớ và kích thước sổ cái không tăng mãi), và một lượt vài giờ trên Paseo thật. Quãng thời gian dài luôn được giả lập trước; lượt thật chỉ để xác nhận.
- **Giữ đường cắm host khác**: `HostAdapter` không lộ kiểu nào của Paseo; tài liệu ghi các nguyên thuỷ một host kiểu ACP cần có.

Điều kiện hoàn thành:

- Bổ sung: lượt giả lập dài kết thúc với bộ nhớ và số dòng sổ cái nằm trong trần đã chốt.

- Gỡ plugin ra: toàn bộ điều phối vẫn chạy qua CLI.
- Nâng daemon Paseo lên bản mới nhất mà không sửa mã ngoài gói `host-paseo`.
- Bảng đối chiếu không còn ô trống.

---

## 5. Kiểm thử và tương thích phiên bản

- **Ba tầng kiểm thử.** Lõi chạy trên host giả, nhanh và tất định. Hợp đồng `HostAdapter` chạy trên daemon thật ở home cô lập. Kịch bản đầu–cuối theo điều kiện hoàn thành của từng giai đoạn, chạy với agent thật.
- **Ma trận CI:** daemon 0.18.2, cộng bản mới nhất khi có bản mới hơn, mỗi bản với Claude và Pi.
- **Kiểm thử phá hoại** là bắt buộc từ G3: giết tropero, giết daemon, giết agent ở từng bước của một lần giao việc.
- **Thời gian dài luôn được giả lập** (chốt ngày 2026-12-02): mọi quãng chờ từ vài phút trở lên chạy bằng đồng hồ giả trên host giả. Trên Paseo thật chỉ chờ đủ lâu để chứng minh cơ chế.
- **Kiểm thử chạy lâu** từ ngày 2026-12-03: một ca giao hàng trăm việc liên tiếp trên host giả và khẳng định các bảng trong bộ nhớ, số đăng ký sự kiện và số dòng sổ cái còn sống không tăng theo số việc.
- **Ghim phiên bản:** daemon chạy headless từ npm ở đúng bản đã kiểm; app desktop và mobile được phép tự cập nhật, vì cam kết giao thức của Paseo bao trường hợp app mới với daemon cũ.
- **Quy trình nâng sàn:** chạy lại ma trận trên bản ứng viên; chỉ sửa trong `host-paseo`; ghi lại cờ tính năng mới được dùng.

---

## 6. Rủi ro

| Rủi ro | Mức | Xử lý |
| --- | --- | --- |
| 0.18.2 mới ra hai ngày và là bản lớn, có thể còn lỗi chưa lộ | Trung bình | G0 chạy trên chính bản này không gặp lỗi chặn đường. Nếu gặp về sau thì chờ bản vá kế tiếp rồi ghim lại; không lùi về 0.17.6 vì bản đó thiếu `queue` cho nguồn ngoài |
| Tin đang xếp hàng mất khi daemon restart (đã quan sát ở G0) | Cao | Sổ cái của tropero giữ mọi tin; biên nhận dựa trên timeline người nhận; gửi lại sau mỗi lần nối lại. Kiểm thử phá hoại ở G3 phải có ca này |
| Lượt đang chạy chết lặng lẽ khi daemon restart (đã quan sát ở G0) | Cao | Đối soát ở G1 và trạng thái `lost` ở G6; không tự chạy lại, báo cho chủ |
| Archive worktree xoá thay đổi chưa commit (đã quan sát ở G0) | Trung bình | Kiểm `git status` sạch trước mọi lần archive; ghi ở G9 |
| Chưa thử giới hạn 100 tin mỗi hàng đợi | Thấp | Từ G3 tropero tự giữ kết quả và mỗi chủ chỉ có một tin chưa có biên nhận tại một thời điểm (D11), nên hàng đợi của Paseo không bao giờ dài quá một tin từ tropero |
| Cam kết tương thích viết cho app và daemon, chưa chắc đúng cho SDK ngoài | Trung bình | G0 mới thử SDK và daemon cùng bản 0.18.2. Ma trận CI sẽ thử SDK ghim với daemon mới hơn khi có |
| Claude Code bỏ biến mượn đăng nhập (không có trong tài liệu) | Trung bình | Room báo `missing` ngay lúc khởi động và trong `tropero room`; người dùng chạy `tropero room login claude` để room có đăng nhập riêng, đường này có trong tài liệu của Claude Code |
| Agent vòng qua tropero bằng shell | Trung bình | Đối soát ở G6. Ghi rõ trong tài liệu rằng đây không phải sandbox |
| Mỗi agent hiểu steer, ngắt, giới hạn tool một kiểu | Trung bình | Bảng năng lực theo agent; trường không hỗ trợ thì báo lỗi |
| Không có móc trước khi nén context | Thấp | Nghỉ hưu theo ngưỡng ở G6; chấp nhận kém chính xác hơn một móc thật |
| Paseo đổi nhanh (11 bản minor trong ba tháng) | Trung bình | Mọi lệ thuộc nằm trong một gói; ghim phiên bản; ma trận CI |
| Hai agent chạy song song sửa file khác nhau nhưng hiểu khác nhau về một giao diện (xung đột logic) | Trung bình | Prompt của Lead dặn chốt hợp đồng trước và chia làn; làn khai báo ở G6, đo bằng Git ở G9; cổng chất lượng do tropero chạy ở G9 |
| Lược đồ tool MCP tốn token ở mọi lượt và phình dần theo giai đoạn | Thấp | Đo và đặt trần ở G7; hướng dẫn dài chuyển sang skill trong room |
| Phạm vi rất lớn (33 tool, bốn tầng, nhiều chế độ) | Cao | Thứ tự giai đoạn bám đúng thứ tự phụ thuộc; mỗi giai đoạn dùng được độc lập |

---

## 7. Chưa biết và cần quyết

Còn chưa biết sau G0:

- Lời gọi tool chặn lâu hơn 90 giây có sống không. Không còn cần biết: `await_owner` kiểu phiếu đã chạy trên Claude và Pi (D16).
- Biến mượn đăng nhập của Claude Code (`CLAUDE_SECURESTORAGE_CONFIG_DIR`) có chạy trên Linux không; mới đo trên macOS.
- Điều khoản thương mại và chính sách sử dụng của Anthropic có điều nào hẹp hơn trang Legal and compliance đã đọc không; chưa đọc hai văn bản đó.
- Pi có giới hạn được tool gốc khi chạy dưới Paseo không. (Đã rõ ở G3: không có tuỳ chọn theo từng agent; xem mục 8.)
- Công tắc `daemon.tools.groups.orchestration` có chặn đúng nhóm tool điều phối không.
- Phiên `closed` do dọn runtime sau một giờ rảnh có resume giống phiên `closed` do restart không.
- Sandbox gốc của Claude Code có đặt được qua `--settings` của room và có giới hạn được đường dẫn ghi theo từng phiên không (thử ở G7).
- Các làn có hay phải hỏi nhau tới mức cần một kênh worker nhắn worker không. Chốt ở G8 (D61): không.
- Best of N tốn gấp N lần: ngưỡng nào thì đáng dùng (đo ở G9 trên việc thật).
- Độ ổn định dài hạn của 0.18.2: G0 chỉ chạy khoảng 20 phút; nhận xét "0.17.6 ổn nhất" của cộng đồng chưa tìm được nguồn công khai xác nhận.

Cần quyết, kèm mặc định sẽ dùng nếu không có ý kiến khác:

| Câu hỏi | Mặc định |
| --- | --- |
| Tên dự án | `tropero` (đã chốt) |
| Ngôn ngữ | TypeScript, vì SDK Paseo là TypeScript |
| Giao diện trước khi có plugin | CLI |
| Có giữ khả năng cắm host khác về sau không | Có: `HostAdapter` đã tách sẵn, nhưng không viết lớp tiếp hợp thứ hai trong roadmap này |
| Giấy phép | Apache-2.0, cùng với Paseo |

---

## 8. Nợ kỹ thuật và nơi trả

Rà lại ngày 2026-12-03 sau G7 và sau hai lượt review độc lập của G7. Không món nào chặn giai đoạn kế tiếp.

| Món nợ | Tình trạng sau khi rà | Trả ở |
| --- | --- | --- |
| Codex ngoài phạm vi | Gỡ khỏi quá trình phát triển ngày 2026-12-02 (D13): lớp tiếp hợp chỉ khai báo `claude` và `pi`. Khi quay lại: thêm provider vào bảng năng lực của `host-paseo`, chạy `npm run test:paseo` với `codex/<model>`, nối `sandbox_mode` vào `capabilities`, và thêm room (`CODEX_HOME`) | Sau 1.0, hoặc khi người dùng yêu cầu |
| Ca hợp đồng của Pi chập chờn | **Đã trả ở G3.** Nguyên nhân cũ là endpoint `nvidia/minimaxai/minimax-m3.1-flash` trả `429`. Pi nay dùng `pi/zai/glm-5.3-flash`; đường `pi/nvidia/z-ai/glm-5.3-flash` treo hơn 90 giây nên không dùng | Xong |
| Pi không giới hạn được tool gốc | Pi chỉ khai báo bốn tool (`read`, `bash`, `edit`, `write`) nên không thừa tool, nhưng không tắt riêng được cái nào theo từng agent. Hiện tại: định nghĩa có `capabilities` chạy trên Pi thì tropero bỏ trường đó và báo cho Lead; `tropero serve --strict` đổi thành từ chối; Lead `orchestrate` trên Pi bị từ chối (D31). G7 không làm đường provider tuỳ biến với cờ `--tools`: nó đòi sửa cấu hình daemon Paseo của người dùng, ngoài phạm vi SDK công khai. Hệ quả còn lại ghi ở mục 36 của "Chờ chủ xem" | Khi Paseo cho đặt tool của Pi theo từng phiên qua SDK; xét lại ở G12 cùng bảng đối chiếu cuối |
| Dò cờ tính năng của daemon | SDK công khai không lộ `server_info.features`. Hai thứ dùng được: phiên bản từ `/api/status` (đã làm), và lỗi "Update the host to use …" mà SDK ném khi daemon thiếu tính năng. Vì sàn là 0.18.2 và mã chỉ dùng tính năng có ở sàn, hiện chưa cần gì thêm | Lần đầu dùng một tính năng mới hơn sàn: bắt lỗi đó và đổi thành `host_unsupported` |
| CI chưa chạy trên GitHub, chưa thử Node 24 | **Đã trả ngày 2026-12-03.** `npm run check` đạt trên GitHub với Node 24. Push không tự kích hoạt workflow trên repo private mới tạo; đã thêm `workflow_dispatch` và chạy tay | Xong; việc push không kích hoạt nằm ở mục "Chờ chủ xem" của `PROGRESS.md` |
| `orchestrator.ts` dài hơn 3.600 dòng | **Đã trả lúc đóng G7.** 3 869 dòng thành 2 653; phần chuyển ra nằm ở chín module, mỗi module một việc: `types`, `format`, `describe`, `intent` (lời của người), `evidence` (tham chiếu và bằng chứng), `budget` (trần của cây), `root-health` (sức khoẻ phiên gốc), `views` (`status`, `inbox`), `models` (model theo lần giao). Lớp chính còn giữ luật uỷ quyền, vòng xử lý, thang câu hỏi và việc đổi phiên, là những phần dùng chung khoá `exclusive` và bảng trong bộ nhớ | Xong. Nếu G8–G9 đưa lớp chính quá 3 000 dòng: tách thang câu hỏi và đổi phiên |
| Agent của Lead sau `tropero renew` hiện ở tầng trên cùng trong app Paseo | Lần đổi phiên cắt các agent đang chạy khỏi phiên host cũ để chúng không bị dừng theo (D54); Paseo 0.18.2 không có lời gọi công khai nào để gắn chúng dưới phiên host mới. Các agent đã xong từ trước vẫn treo dưới phiên host cũ (đã dừng). tropero không dùng label đó để làm gì; `tropero status` in đúng cây | G12, khi lớp plugin mỏng vẽ cây từ sổ cái của tropero |
| Trường `thinking` chưa kiểm trên agent thật | **Đã trả ở G7 (D52).** `delegate_agent` nhận `thinking` khi `delegate.models` có phần tử; giá trị được đối chiếu với danh sách mức mà host báo cho đúng model đó. Paseo thật: một agent chạy ở mức model có, mức sai bị từ chối trước khi tạo agent | Xong |
| `systemPromptMode: replace` | Paseo chỉ nối thêm system prompt; chưa thấy đường nào để thay hẳn | Chưa xếp; chỉ làm khi có nhu cầu thật |
| Agent kết thúc lượt khi việc chưa xong | **Đã trả ngày 2026-12-03 bằng D18.** Lượt kết thúc không còn là kết quả: agent phải gọi `report_result`, không gọi thì bị nhắc rồi bị ghi `failed`. Phần còn lại cho G6: cha không được báo cáo khi con còn việc | Xong; phần cây con ở G6 |
| Cấu hình Claude của người dùng lọt vào worker | **Đã trả ở G4 bằng room (D14).** `CLAUDE_CONFIG_DIR` riêng, cộng `claudeMdExcludes` để chặn `~/.claude/CLAUDE.md` và `~/.claude/rules/` lọt vào theo đường thư mục cha của dự án | Xong |
| Tool `Skill` của Claude bị tắt ở worker | **Đã trả ở G7 (D31, D37, D49).** Nhóm tool `skills` bật `Skill`; Lead thật nạp được playbook bằng tool đó, agent có nhóm `skills` thấy đúng playbook của vai nó | Xong |
| Cửa sổ tìm biên nhận | **Đã trả ở G5.** Trước khi gửi lại một tin đã gửi, hộp thư đi đọc sâu thêm một lần, tới 2 000 mục. Quá 2 000 mục thì tin vẫn bị gửi lại: chấp nhận, vì đó là một lượt dài hơn hai nghìn bước trong lúc tropero tắt | Xong |
| Lỗi kép khi mất `turnId` | **Đã trả ngày 2026-12-03 cho agent có tool.** Báo cáo của `report_result` nằm trong sổ cái từ lúc agent gọi tool, nên cả tropero lẫn Paseo cùng chết sau đó thì kết quả vẫn là báo cáo ấy. Agent chưa kịp báo cáo thì vẫn `failed` kèm tin cuối, như cũ | Xong |
| Agent đã archive có resume được không | **Đã đo ở G5 và G6: được.** Gửi tin cho agent đã archive thì Paseo tự mở lại nó, context còn nguyên, trên cả Claude và Pi. G6 đo thêm agent bị dừng giữa lượt: tiếp tục được trong đúng phiên cũ và còn nhớ việc đang làm dở. Chưa đo: agent archive đã lâu | Phần chưa đo: G8, cùng chính sách lưu trữ |
| Dừng cây ba tầng trên Paseo thật | **Đã trả ở G6.** Lead dừng một agent tầng giữa đang có agent con: con dừng trước, cha dừng sau, không kết quả nào tới, không agent nào còn chạy trên Paseo | Xong |
| Mượn đăng nhập Claude chưa thử trên Linux | Biến `CLAUDE_SECURESTORAGE_CONFIG_DIR` mới đo trên macOS, nơi đăng nhập nằm trong Keychain. Trên Linux đăng nhập nằm trong file ở thư mục cấu hình, có thể cần cách khác | Trước 1.0; không chặn giai đoạn nào vì `tropero room login claude` luôn là đường thay thế |
| Chưa đọc hết điều khoản của Anthropic | Đã đọc tài liệu Claude Code (authentication, legal and compliance). Chưa đọc chính sách sử dụng và điều khoản thương mại bản đầy đủ | Trước 1.0, cùng lúc viết tài liệu cài đặt |
| Mất lease và quá bộ nhớ chưa có kiểm thử tự động | **Đã trả ở G6.** `daemon.test.ts` có một ca cho mỗi đường, chạy bằng bộ hẹn giờ giả: tiến trình khác giữ lease thì daemon tự thoát đúng một lần, bộ nhớ vượt trần thì daemon tự thoát để bộ giám sát dựng lại | Xong |
| Sổ cái chỉ dọn nội dung tin và thao tác | Dòng của `sessions`, `requests`, `results`, `notices`, `intents` được giữ mãi: kết quả là bằng chứng, `resume_agent` cần phiên cũ, và `requests.intent_id` trỏ tới bản ghi lời. Mỗi việc thêm vài dòng nhỏ, mỗi lần người nói thêm một bản ghi lời (ca chạy dài của G6 giữ đúng tỉ lệ đó); chưa có trần | **Đã trả ở G8 (D64).** Sau `retention.days` ngày, phần thân của nhiệm vụ đã xong, thư đã đọc và bản ghi lời cũ bị bỏ; dòng ở lại. Số dòng vẫn không có trần: xoá dòng chỉ làm khi số đo cho thấy cần |
| Lượt đọc kết quả của Lead bị host giết | **Đã trả ở G7 (D40, D51, D55).** Tin mà lượt đọc bị host cắt được gửi lại cả tin, một lần; tin khác gửi cho Lead đó nằm yên cho tới khi lượt bị cắt đã được xét; phiên gốc mất khỏi host thì thư chờ phiên thay thế. Paseo thật: khởi động lại daemon Paseo giữa lượt đọc. Chỉ mới cho vai `lead`; giới hạn trên host kiểu Pi là B20 | Xong; các vai khác ở G8 |
| `resume_agent` trên agent bị dừng giữa lượt | **Đã trả ở G6.** Paseo thật, trên cả Claude và Pi: agent bị `stop_agent` khi đang chạy một lệnh, được tiếp tục bằng tham chiếu của lần dừng, và trả lời đúng một dữ kiện chỉ có trong lượt bị cắt | Xong |
| Bộ kiểm thử Paseo thật dựa vào Lead là model | **Đã trả ở G7.** Lead trong các bộ kiểm thật là một phiên thật nhưng thụ động; mọi lời gọi tool đi qua `tropero call`. Ba ca còn cần Lead tự quyết thì giữ Lead thật (hai model cho một câu hỏi, nạp playbook, trả lời sau khi đổi phiên) | Xong |
| `supervise()` và nghi vấn `SIGINT` kép | Bộ giám sát dựng lại daemon bị `SIGKILL` giữa lúc hai agent làm việc: **đã trả ở G7 trên Paseo thật**, mỗi nhiệm vụ kết thúc với đúng một kết quả. Còn lại: việc tiến trình con nhận `SIGINT` hai lần khi Ctrl-C mới kiểm tay (cần một terminal thật để gửi tín hiệu cho cả nhóm tiến trình) | G12, trong lượt chạy thử dài trên máy thật |
| Nhánh `not_authorized` của `resume_agent` chưa tới được | **Đã trả ở G6.** Lead đọc được kết quả mà agent tầng giữa chuyển lên, nhưng gọi `resume_agent` với tham chiếu đó thì bị từ chối: chỉ chủ đã giao việc mới tiếp tục được agent | Xong |
| Hai chỗ mã gộp nghĩa | **Đã trả ở G6.** `openRequestOf` là một hàm của sổ cái; mỗi kết quả do hệ thống ghi mang mã lý do (`stopped`, `owner_ended`, `budget_exceeded`, `quota`, `auth`, …) thay cho việc suy từ `canceled && inline` | Xong |
| Gửi lại lời giao sau khi nén, và dừng vì trần, chưa kiểm trên Paseo thật | **Đã trả ở G7.** Trần đặt qua `config.json`; Paseo thật: agent bị nén context nhận lại lời giao, agent vượt trần lượt bị dừng với đúng một kết quả `failed` nêu trần | Xong |
| Làn ghi là lời khai, chưa phải phép đo | `writes` được kiểm chồng lấn lúc giao và được dặn trong lời giao; không gì chặn agent sửa ngoài làn, và không gì đo nó đã sửa ở đâu. Agent chỉ có `shell` thì không giữ làn nào dù vẫn ghi được file (mục "Chờ chủ xem" 14) | G9: worktree theo agent, đo làn bằng `git diff` |
| Lead chưa khai các làn dự định | **Đã trả ở G7 bằng playbook chia làn** (bước 1: viết ra các làn trước khi giao; bước 6: báo cáo trả lời từng làn). Đây là lời dặn trong playbook, không phải thứ tropero ép; phép đo làn thật vẫn là món nợ "Làn ghi là lời khai" | Xong; phần đo ở G9 |
| `activeStepMaxMs` chưa là khoá cấu hình | **Đã trả ở G7 (D30).** Khoá `limits.activeStepMaxSeconds`, sàn 60 giây; chu kỳ quét là 15 giây và không phải khoá cấu hình, nên bước cộng dồn luôn lớn hơn nó | Xong; nếu chu kỳ quét thành khoá cấu hình thì phải kiểm quan hệ giữa hai khoá lúc đọc |
| Bộ kiểm hành vi cho prompt | Câu chữ gửi agent được review bằng mắt và giữ bằng ca kiểm nguyên văn; chưa có bộ kiểm chạy agent thật định kỳ để đo một câu chữ có làm agent làm đúng hơn không | Sau G7; cần một quy tắc quyết định viết trước và ngân sách token riêng |
| Sức khoẻ phiên gốc và luật giữ thư chỉ xét vai `lead` | `RootHealth` và luật `holdWhile` của D55 chỉ nhìn phiên có vai `lead`. Thư gửi cho một vai khác có phiên host đã mất thì hộp thư đi hoãn mãi (`gone()`), không ai được báo. Chưa có vai nào khác nhận thư nên chưa gây lỗi | G8, cùng hộp thư theo vai: mọi vai nhận tin đều được xét, và thư không giao được có trần số lần gửi cùng hàng thư chết |
| Tổng của cây dựa vào việc không dòng phiên nào bị xoá | Bảng `trees` được cộng dồn trong cùng giao dịch với bộ đếm của phiên, và `Ledger.check()` so tổng đó với tổng các phiên. Khi chính sách lưu trữ xoá dòng phiên cũ thì phép so này sai | **Không còn là nợ sau D64**: chính sách lưu trữ của G8 không xoá dòng nào. Nếu sau này xoá dòng thì phép so phải tính phiên còn dòng cộng một số dư đã chốt của cây |

---

## 9. Lỗi đã biết và chấp nhận

Chốt ngày 2026-12-02, rà lại ngày 2026-12-03 sau G6. Mỗi mục là một hành vi sai hoặc thiếu mà dự án **chủ động không sửa lúc này**, vì cách sửa tốn hơn thiệt hại. Mục nào có giai đoạn ở cột cuối thì sẽ được xem lại ở đó; còn lại giữ nguyên tới khi có sự cố thật.

Đã sửa ngày 2026-12-03 và không còn nằm trong bảng:

| # | Hành vi cũ | Cách sửa |
| --- | --- | --- |
| B1 | Chủ vừa `stop_agent` xong lại nhận một tin "failed: lost" về chính agent đó, khi tropero chết giữa lúc dừng | Lệnh dừng ghi ý định vào sổ cái trước khi chạm host; tiến trình sau làm nốt trước mọi bước khác và báo `canceled`, không báo mất agent (D20) |
| B3 | Câu hỏi viết trong tin cuối bị coi là kết quả | Tin cuối không còn là kết quả: chỉ `report_result` mới kết thúc nhiệm vụ (D18) |
| B6 | Câu hỏi không ai trả lời treo agent vô hạn | Thang nhắc, leo thang và hàng chờ người; người trả lời thẳng bằng `tropero answer` (D19) |
| B11 | Tạo phiên bị khựng 0,2–0,4 giây mỗi phút lúc dò đăng nhập của room Claude | Việc dò chạy không đồng bộ; các lời gọi trùng nhau dùng chung một lần dò |
| B5 | Chỉ dẫn không tới agent mà chủ không được báo | G6: chỉ dẫn không giao được thì chủ nhận một cảnh báo `guidance_lost` kèm lý do, nhiệm vụ vẫn chạy tiếp |
| B13 | Dừng cây ba tầng mới kiểm trên host giả | G6: kiểm trên Paseo thật, con trước cha sau |

| # | Hành vi | Khi nào gặp | Thiệt hại | Vì sao chấp nhận | Xem lại |
| --- | --- | --- | --- | --- | --- |
| B2 | Agent gọi `await_owner` rồi vẫn làm tiếp trong lượt đó | Agent không nghe lời dặn "kết thúc lượt ngay" | Việc làm thêm trước khi có câu trả lời có thể phải làm lại. Agent vẫn ở `blocked` và tự lành khi chủ trả lời | Server chỉ thấy lời gọi tool của tropero, không thấy tool gốc của agent. Phần kiểm được đã kiểm: gọi tiếp tool của tropero khi còn câu hỏi mở thì bị từ chối | Không |
| B4 | Chỉ dẫn (`steer_agent`) tới lúc agent vừa xong làm agent chạy thêm một lượt | Chỉ dẫn và lúc kết thúc lượt cách nhau dưới khoảng một giây | Kết quả tới chậm hơn một lượt; vẫn đúng một kết quả, là tin cuối của lượt có chỉ dẫn | Từ chối chỉ dẫn trong cửa sổ đó thì chủ mất chỉ dẫn mà không biết | Không |
| B14 | Agent quên gọi `report_result` làm nhiệm vụ chậm thêm một hoặc hai lượt, và có thể thành `failed` dù việc đã xong | Agent không nghe lời dặn trong lời giao việc lẫn hai lời nhắc | Chủ nhận `failed` kèm tin cuối của agent, ghi rõ là chưa kiểm chứng, và phải tự đánh giá hoặc giao lại | Chấp nhận "xong" từ một lượt kết thúc trơn là đúng lỗi B3 cũ. Số đo trên Paseo thật nằm ở trạng thái G5 | Khi đổi model của worker |
| B7 | Đổi việc (`interrupt_agent`) thành `failed` dù agent có thể đã nhận | Host khởi động lại ngay sau lệnh đổi việc | Chủ phải giao lại | Lượt mới cũng đã chết theo host; không còn bằng chứng nào để đoán | Không |
| B8 | Room Claude mượn đăng nhập của máy bằng một biến không có trong tài liệu | Mọi lúc, khi room chưa `tropero room login claude` | Một bản Claude Code mới có thể bỏ biến đó; khi ấy agent Claude báo chưa đăng nhập | Đường thay thế là bắt người dùng đăng nhập lần hai ngay từ đầu. Hỏng thì báo rõ lúc khởi động và có lệnh sửa | Khi nâng Claude Code |
| B9 | Các phiên Claude chạy song song ghi chung `.claude.json` của room | Nhiều agent Claude cùng lúc | Lỗi đã biết của Claude Code: file có thể bị ghi đè, mất vài thiết lập giao diện. Chỉ nằm trong room, không đụng `~/.claude.json` của người dùng | Mỗi agent một room riêng thì mỗi room phải đăng nhập hoặc mượn đăng nhập riêng, và mất chỗ đặt cấu hình chung | Không |
| B10 | Tài khoản Claude đồng bộ plugin và skill của tài khoản vào room | Tài khoản có bật đồng bộ | Vài skill của tài khoản xuất hiện trong room dù không nằm trong `~/.claude` | Đó là dữ liệu của tài khoản, không phải của máy; chặn nó cần can thiệp vào đăng nhập | Không |
| B12 | Biến môi trường của agent nằm dạng văn bản thuần trong kho của Paseo | Mọi lúc | Không đưa được token hay khoá cho agent qua biến môi trường | Vì thế room chỉ đặt đường dẫn và cờ, và tropero không hỗ trợ kiểu "dán token vào cấu hình" | Không |
| B15 | Đổi việc cho một agent đang có agent con: các agent con đã bị dừng mà việc mới chưa được ghi | tropero chết đúng giữa hai bước của `interrupt_agent` | Sau khi sống lại, agent cha vẫn mang việc cũ nhưng mất các agent con; chủ thấy lời gọi không trả về và phải đổi việc lại | Ghi ý định trước như lệnh dừng (D20) thì thêm một loại thao tác phải khôi phục, cho một cửa sổ vài mili giây; phía hỏng là "dừng thừa", không phải "chạy thừa" | Khi có sự cố thật |
| B16 | Lời người trả lời bằng `tropero answer` không vào bản ghi lời của cây | Người trả lời một câu hỏi leo thang từ CLI thay vì nhắn Lead | Agent hỏi nhận đúng câu trả lời và Lead được báo nguyên văn, nhưng agent được giao sau đó không thấy câu trả lời ấy trong khối lời của người | Bản ghi lời chép từ transcript của phiên gốc (D24); câu trả lời từ CLI đi thẳng tới agent hỏi, không qua transcript đó | **Đã sửa ở G7 (D46)**: lời người gõ qua `tropero answer` và `tropero call` vào chung bản ghi lời của cây |
| B17 | Agent lạ được phát hiện chậm tới một chu kỳ xét sức khoẻ | Agent tự mở agent bằng lệnh của Paseo | Trong tối đa 5 phút, một agent chạy ngoài sổ cái: không tính vào trần, không giữ làn | Đối soát là một lần liệt kê toàn bộ phiên trên host; làm dày hơn thì tốn một lời gọi mỗi vòng cho một việc hiếm. Đo trên Paseo thật: chủ được báo sau khoảng một phút với chu kỳ rút ngắn | Không |
| B18 | Nhiệm vụ đang chạy lúc nâng cấp sổ cái lên bản 8 được tính lại thời gian làm việc từ 0 | Nâng cấp tropero khi có agent đang chạy | Trần thời gian của đúng các nhiệm vụ đó rộng hơn một lần | Không có dữ liệu nào để dựng lại thời gian làm việc thật của chúng; chưa có bản phát hành nào dùng sổ cái bản 7 ngoài máy phát triển | Không |
| B19 | Agent Pi mất tool của tropero suốt đời phiên nếu tropero không trả lời đúng lúc tiến trình Pi khởi động | Pi 1.7.0 nối tới máy chủ MCP một lần lúc khởi động, thử lại sau 0,25 giây và 1 giây rồi thôi. tropero chết trong khoảng một giây rưỡi sau khi tạo một agent Pi (bộ giám sát cần hơn 2 giây để dựng lại) thì agent đó không bao giờ thấy `report_result` | Agent vẫn làm việc bằng tool gốc, được nhắc hai lần, rồi thành `failed` với `no_report`; tin cuối của nó nói rõ là không có tool. Chủ giao lại là xong. Agent Pi đã nối xong trước lúc tropero chết thì không sao: mỗi lời gọi là một request riêng, đo trên Paseo thật | Cửa sổ hẹp và kết quả là một thất bại có báo, không phải im lặng. Sửa tận gốc cần bộ giám sát giữ cổng lắng nghe qua lần khởi động lại, hoặc ghi vào sổ cái "phiên này đã từng gọi MCP" để báo lỗi sớm; cả hai đều nhiều hơn thiệt hại | Khi nâng Pi, hoặc khi có sự cố thật |
| B20 | Tin mà Lead đang đọc dở không được giao lại, trên provider giữ lại tin đang xếp hàng qua một lần host khởi động lại | Lead chạy trên Pi; host khởi động lại giữa một lượt đã có đầu ra; và đúng lúc đó có một tin của tropero đang xếp hàng sau lượt ấy (tin báo trần của cây là loại duy nhất được gửi khi Lead đang bận). Pi ghi tin xếp hàng vào transcript mà không xử lý, nên "lượt cuối" đọc được là tin đó chứ không phải lượt bị cắt. Cũng gặp khi người dùng tự nhắn Lead trong vài giây giữa lúc lượt bị cắt và lúc tropero xét | Lead có kết quả trong transcript nhưng không phản ứng cho tới khi có ai nhắn nó; `tropero status` vẫn cho thấy cây đứng. Tin xếp hàng thì hộp thư đi tự gửi lại như thường | Sửa cho đúng cần dựng lại ranh giới lượt từ transcript đã mất `turnId` (xem phương án (b) của D55), tức là đoán. Trên Claude tin xếp hàng biến mất khi host khởi động lại nên không gặp | G8, cùng việc mở sức khoẻ phiên gốc cho mọi vai nhận tin |
| B21 | Agent làm theo một câu người dặn riêng cho Lead | Lời của người được chép nguyên văn vào lời giao của mọi agent trong cây (D24). Khi lời đó có một chỉ dẫn về cách Lead cư xử chứ không phải về việc cần làm (ví dụ "khi có tin bắt đầu bằng [tropero] thì không gọi tool, chỉ trả lời NOTED"), một agent trên model nhỏ có thể coi nó là giới hạn dành cho chính mình. Thấy một lần trong bộ kiểm trên Paseo thật, với Claude Haiku: agent trả lời `NOTED` ba lượt liền, không làm việc | Nhiệm vụ đó kết thúc `failed` với `no_report` sau hai lần nhắc; chủ thấy tin cuối của agent trong kết quả và giao lại | Khối lời của người đã nói rõ người đang nói với Lead chứ không phải với agent, và phần tổ chức công việc là của Lead. Bỏ câu "giới hạn trong lời của người cũng ràng buộc bạn" thì mất đúng thứ D24 sinh ra để giữ. Thất bại có báo, không im lặng; chưa thấy trên model lớn hơn | Khi có bộ kiểm hành vi cho prompt (mục 8): đo ca này trên nhiều model rồi mới sửa câu chữ |

