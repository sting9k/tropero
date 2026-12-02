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

Hạng mục:

- Sổ đăng ký điều phối viên nằm trong tropero daemon: ai đang sống, vai gì, ở workspace nào.
- Hộp thư đến theo vai trò, không theo phiên, để tin không mất khi người giữ vai thay đổi.
- Tool giám sát: `list_staff`, `inspect_staff`, `read_staff_transcript`, `message_staff`.
- Tool hướng lên: `message_manager`, `message_chief`; mỗi lượt chỉ lộ đúng một cái theo quan hệ đã xác minh.
- Peer cùng vai trên một máy: `list_peers`, `message_peer`.

Bổ sung từ bài học ngoài (2026-12-03):

- **Thế hệ của người giữ vai** (fencing): mỗi lần một vai đổi người giữ thì thế hệ tăng một. Lời gọi tool và biên nhận của người giữ cũ, tới sau khi đã đổi, bị từ chối. Nhờ đó tin trong hộp thư theo vai không bị hai người cùng nhận.
- **Hộp thư theo vai dùng lại hộp thư đi sẵn có** (D6, D11): cùng luật biên nhận, cùng luật gửi lại; không viết kênh thứ hai.
- **Giám sát là chỉ đọc theo đúng nghĩa**: tool giám sát không tạo ra tin `[tropero]` nào trong phiên bị giám sát, trừ `message_staff`.
- **Chốt lại câu hỏi worker nhắn worker**: mặc định là không (agent con không có tool peer). Nếu G6 và G7 cho thấy các làn hay phải hỏi nhau qua chủ thì mở một kênh hẹp: ghi chú một chiều giữa hai agent cùng chủ, chủ thấy mọi tin.

Điều kiện hoàn thành:

- Bổ sung: người giữ vai cũ gọi tool sau khi vai đã chuyển thì bị từ chối, và không tin nào được giao hai lần.

- Giám sát không cho quyền sở hữu: người giám sát đọc và nhắn được, nhưng không dừng hay điều khiển được Agent của người bị giám sát.
- Tin gửi cho vai Manager khi chưa có ai giữ vai được giữ lại và giao khi có người nhận vai.
- Hai Lead ở hai dự án nhắn nhau được; Agent thì không có tool peer.

### G9. Manager

Hạng mục:

- Lease độc quyền một Manager cho mỗi repo (khoá theo thư mục Git chung).
- `ProjectAssignment`: repo, branch gốc, phiên Lead chính xác, checkout. Không lưu trạng thái; trạng thái được suy ra.
- `delegate_work`: đặt chỗ phiên, tạo worktree, khởi chạy Managed Lead. Loại phiên `managed` là bất biến.
- Báo cáo tự động từ Managed Lead lên vai Manager sau mỗi lượt hoàn tất.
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

- Lease một Chief cho mỗi tropero daemon.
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

- Peer liên máy qua "connected hosts" của Paseo (`hosts.client(serverId)`, giới hạn một chặng).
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
- Các làn có hay phải hỏi nhau tới mức cần một kênh worker nhắn worker không (chốt ở G8; mặc định là không).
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

Rà lại ngày 2026-12-03 sau G6 và sau hai lượt review độc lập của G6. Không món nào chặn giai đoạn kế tiếp.

| Món nợ | Tình trạng sau khi rà | Trả ở |
| --- | --- | --- |
| Codex ngoài phạm vi | Gỡ khỏi quá trình phát triển ngày 2026-12-02 (D13): lớp tiếp hợp chỉ khai báo `claude` và `pi`. Khi quay lại: thêm provider vào bảng năng lực của `host-paseo`, chạy `npm run test:paseo` với `codex/<model>`, nối `sandbox_mode` vào `capabilities`, và thêm room (`CODEX_HOME`) | Sau 1.0, hoặc khi người dùng yêu cầu |
| Ca hợp đồng của Pi chập chờn | **Đã trả ở G3.** Nguyên nhân cũ là endpoint `nvidia/minimaxai/minimax-m3.1-flash` trả `429`. Pi nay dùng `pi/zai/glm-5.3-flash`; đường `pi/nvidia/z-ai/glm-5.3-flash` treo hơn 90 giây nên không dùng | Xong |
| Pi không giới hạn được tool gốc | Pi chỉ khai báo bốn tool (`read`, `bash`, `edit`, `write`) nên không thừa tool, nhưng không tắt riêng được cái nào theo từng agent. Hiện tại: định nghĩa có `capabilities` chạy trên Pi thì tropero bỏ trường đó và báo cho Lead; `tropero serve --strict` đổi thành từ chối. Đường khả thi vẫn là provider tuỳ biến trong cấu hình daemon với `command` có cờ `--tools`. Chưa thử | G7, cùng lúc với chế độ orchestrate |
| Dò cờ tính năng của daemon | SDK công khai không lộ `server_info.features`. Hai thứ dùng được: phiên bản từ `/api/status` (đã làm), và lỗi "Update the host to use …" mà SDK ném khi daemon thiếu tính năng. Vì sàn là 0.18.2 và mã chỉ dùng tính năng có ở sàn, hiện chưa cần gì thêm | Lần đầu dùng một tính năng mới hơn sàn: bắt lỗi đó và đổi thành `host_unsupported` |
| CI chưa chạy trên GitHub, chưa thử Node 24 | **Đã trả ngày 2026-12-03.** `npm run check` đạt trên GitHub với Node 24. Push không tự kích hoạt workflow trên repo private mới tạo; đã thêm `workflow_dispatch` và chạy tay | Xong; việc push không kích hoạt nằm ở mục "Chờ chủ xem" của `PROGRESS.md` |
| `orchestrator.ts` dài hơn 3.600 dòng | Một lớp giữ luật uỷ quyền, vòng xử lý, thang câu hỏi, trần của cây, hàng chờ của người, lời của người và việc đổi phiên. Chưa gây lỗi, nhưng mỗi hạng mục mới của G7 đều phải đọc lại cả file. Tách theo mảng đã có ranh giới rõ: lời của người (`intent`), trần của cây và hàng chờ, đổi phiên, phần chỉ đọc (`trees`, `stats`, `inbox`) | Lúc đóng G7, sau hai lượt review và trước khối trạng thái, để G8 bắt đầu trên các file nhỏ |
| Agent con của phiên host cũ sau `tropero renew` | Quan hệ cha con của Paseo là một label đặt lúc tạo agent: các agent được giao trước khi đổi phiên vẫn treo dưới phiên host cũ (đã dừng) trong cây Subagents của app Paseo. tropero không dùng label đó để làm gì; `tropero status` in đúng cây | G12, khi lớp plugin mỏng vẽ cây từ sổ cái của tropero |
| Trường `thinking` chưa kiểm trên agent thật | G3 không thêm ghi đè model hay mức suy luận vào `delegate_agent`: Lead chỉ chọn định nghĩa, và model đi theo định nghĩa. Giá trị hợp lệ vẫn khác nhau theo provider và model | G7, khi chế độ Lead cần đổi model theo việc |
| `systemPromptMode: replace` | Paseo chỉ nối thêm system prompt; chưa thấy đường nào để thay hẳn | Chưa xếp; chỉ làm khi có nhu cầu thật |
| Agent kết thúc lượt khi việc chưa xong | **Đã trả ngày 2026-12-03 bằng D18.** Lượt kết thúc không còn là kết quả: agent phải gọi `report_result`, không gọi thì bị nhắc rồi bị ghi `failed`. Phần còn lại cho G6: cha không được báo cáo khi con còn việc | Xong; phần cây con ở G6 |
| Cấu hình Claude của người dùng lọt vào worker | **Đã trả ở G4 bằng room (D14).** `CLAUDE_CONFIG_DIR` riêng, cộng `claudeMdExcludes` để chặn `~/.claude/CLAUDE.md` và `~/.claude/rules/` lọt vào theo đường thư mục cha của dự án | Xong |
| Tool `Skill` của Claude bị tắt ở worker | Danh sách tool cho phép chỉ gồm các nhóm trong `capabilities` và `ToolSearch` | G7, hạng mục 8: nhóm `skills` (D31, D37) |
| Cửa sổ tìm biên nhận | **Đã trả ở G5.** Trước khi gửi lại một tin đã gửi, hộp thư đi đọc sâu thêm một lần, tới 2 000 mục. Quá 2 000 mục thì tin vẫn bị gửi lại: chấp nhận, vì đó là một lượt dài hơn hai nghìn bước trong lúc tropero tắt | Xong |
| Lỗi kép khi mất `turnId` | **Đã trả ngày 2026-12-03 cho agent có tool.** Báo cáo của `report_result` nằm trong sổ cái từ lúc agent gọi tool, nên cả tropero lẫn Paseo cùng chết sau đó thì kết quả vẫn là báo cáo ấy. Agent chưa kịp báo cáo thì vẫn `failed` kèm tin cuối, như cũ | Xong |
| Agent đã archive có resume được không | **Đã đo ở G5 và G6: được.** Gửi tin cho agent đã archive thì Paseo tự mở lại nó, context còn nguyên, trên cả Claude và Pi. G6 đo thêm agent bị dừng giữa lượt: tiếp tục được trong đúng phiên cũ và còn nhớ việc đang làm dở. Chưa đo: agent archive đã lâu | Phần chưa đo: G8, cùng chính sách lưu trữ |
| Dừng cây ba tầng trên Paseo thật | **Đã trả ở G6.** Lead dừng một agent tầng giữa đang có agent con: con dừng trước, cha dừng sau, không kết quả nào tới, không agent nào còn chạy trên Paseo | Xong |
| Mượn đăng nhập Claude chưa thử trên Linux | Biến `CLAUDE_SECURESTORAGE_CONFIG_DIR` mới đo trên macOS, nơi đăng nhập nằm trong Keychain. Trên Linux đăng nhập nằm trong file ở thư mục cấu hình, có thể cần cách khác | Trước 1.0; không chặn giai đoạn nào vì `tropero room login claude` luôn là đường thay thế |
| Chưa đọc hết điều khoản của Anthropic | Đã đọc tài liệu Claude Code (authentication, legal and compliance). Chưa đọc chính sách sử dụng và điều khoản thương mại bản đầy đủ | Trước 1.0, cùng lúc viết tài liệu cài đặt |
| Mất lease và quá bộ nhớ chưa có kiểm thử tự động | **Đã trả ở G6.** `daemon.test.ts` có một ca cho mỗi đường, chạy bằng bộ hẹn giờ giả: tiến trình khác giữ lease thì daemon tự thoát đúng một lần, bộ nhớ vượt trần thì daemon tự thoát để bộ giám sát dựng lại | Xong |
| Sổ cái chỉ dọn nội dung tin và thao tác | Dòng của `sessions`, `requests`, `results`, `notices`, `intents` được giữ mãi: kết quả là bằng chứng, `resume_agent` cần phiên cũ, và `requests.intent_id` trỏ tới bản ghi lời. Mỗi việc thêm vài dòng nhỏ, mỗi lần người nói thêm một bản ghi lời (ca chạy dài của G6 giữ đúng tỉ lệ đó); chưa có trần | G8, khi có sổ đăng ký và chính sách lưu trữ |
| Lượt đọc kết quả của Lead bị host giết | Biên nhận là "tin đã vào một lượt" (D6). Nếu Paseo khởi động lại ngay sau đó, Lead có kết quả trong transcript nhưng không phản ứng cho tới khi có người nhắn. Với agent tầng giữa thì không sao: nhiệm vụ của chính nó thành `failed` và đi lên trên. G6 không làm: cần quyết định gửi lại bao nhiêu lần, nay là D40 | G7, hạng mục 10 |
| `resume_agent` trên agent bị dừng giữa lượt | **Đã trả ở G6.** Paseo thật, trên cả Claude và Pi: agent bị `stop_agent` khi đang chạy một lệnh, được tiếp tục bằng tham chiếu của lần dừng, và trả lời đúng một dữ kiện chỉ có trong lượt bị cắt | Xong |
| Bộ kiểm thử Paseo thật dựa vào Lead là model | Các ca điều khiển nhắn Lead (Claude Haiku) gọi đúng tool; Lead làm sai thì ca trượt dù tropero đúng. Qua G6 có năm bộ, 49 ca; hai lượt chạy liên tiếp đều đạt | G7, hạng mục 4: `tropero call` gọi tool thay Lead |
| `supervise()` và nghi vấn `SIGINT` kép | Cửa sổ khôi phục lệnh dừng **đã trả ở G6**: lệnh dừng dở được thử lại khi host từ chối, và bỏ sau 10 phút đồng hồ giả, agent vẫn còn trong sổ cái. Còn lại: bộ giám sát dựng lại daemon bị giết, và việc tiến trình con nhận `SIGINT` hai lần khi Ctrl-C, mới kiểm tay | G7, hạng mục 14, trên Paseo thật |
| Nhánh `not_authorized` của `resume_agent` chưa tới được | **Đã trả ở G6.** Lead đọc được kết quả mà agent tầng giữa chuyển lên, nhưng gọi `resume_agent` với tham chiếu đó thì bị từ chối: chỉ chủ đã giao việc mới tiếp tục được agent | Xong |
| Hai chỗ mã gộp nghĩa | **Đã trả ở G6.** `openRequestOf` là một hàm của sổ cái; mỗi kết quả do hệ thống ghi mang mã lý do (`stopped`, `owner_ended`, `budget_exceeded`, `quota`, `auth`, …) thay cho việc suy từ `canceled && inline` | Xong |
| Gửi lại lời giao sau khi nén, và dừng vì trần, chưa kiểm trên Paseo thật | Host giả đã kiểm cả hai. Trên Paseo thật cần hạ ngưỡng từ ngoài (trần lượt còn 2, ngưỡng nén thấp), mà ở G6 trần chỉ đặt được trong mã | G7, hạng mục 14, sau khi có file cấu hình (D30) |
| Làn ghi là lời khai, chưa phải phép đo | `writes` được kiểm chồng lấn lúc giao và được dặn trong lời giao; không gì chặn agent sửa ngoài làn, và không gì đo nó đã sửa ở đâu. Agent chỉ có `shell` thì không giữ làn nào dù vẫn ghi được file (mục "Chờ chủ xem" 14) | G9: worktree theo agent, đo làn bằng `git diff` |
| Lead chưa khai các làn dự định | Cha chia việc thành làn nào là chuyện trong đầu nó; báo cáo của cha chưa phải trả lời từng làn | G7, hạng mục 14, cùng playbook chia làn |
| `activeStepMaxMs` chưa là khoá cấu hình | Bước cộng dồn thời gian làm việc tối đa 5 phút, đặt trong mã; nó phải lớn hơn chu kỳ quét (mặc định 15 giây) thì trần thời gian mới đếm đủ | G7, hạng mục 1: thêm khoá và kiểm quan hệ với chu kỳ quét lúc đọc cấu hình |
| Bộ kiểm hành vi cho prompt | Câu chữ gửi agent được review bằng mắt và giữ bằng ca kiểm nguyên văn; chưa có bộ kiểm chạy agent thật định kỳ để đo một câu chữ có làm agent làm đúng hơn không | Sau G7; cần một quy tắc quyết định viết trước và ngân sách token riêng |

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

