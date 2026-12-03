# G10: Chief, luồng duyệt chung, bảng tool × vai, dừng cả cây, trần toàn môi trường, chuẩn bị repo, thang leo

Ngày ghi: 2026-12-03. File này là kiến thức để quyết thiết kế G10, không phải quyết định. Mỗi mục trả lời một câu hỏi theo bốn phần: nguồn, ý chính, phương án, đề xuất. Quyết định vẫn thuộc [ROADMAP.md](../ROADMAP.md).

File này nhìn ra ngoài: tài liệu, mã và bài báo của các hệ khác, cộng vài phép thử trực tiếp với Git. Phần nhìn vào trong (Paseo 0.18.2 cho gì, mã tropero hôm nay làm gì) nằm ở [g10-paseo-and-code.md](g10-paseo-and-code.md). Ở đây chỉ dẫn số mục của file đó (ví dụ "PC B2.3"), không chép lại.

**Không lặp lại** những gì đã có trong các file trước, chỉ dẫn về chúng:

- [intent-fidelity.md](intent-fidelity.md) 10.1, 10.2, 10.3, 4.7 và 5. Chief đứng ngoài đường đi của ý người, và `start_coordinator` nhận tham chiếu `intent:`. Câu hỏi loại `intent` đi đường nhanh. Ghế sống lâu được thay phiên ở mốc tự nhiên. Người chấp nhận 93% lời xin quyền [A-AM]. Câu hỏi do agent tự nêu là kênh giám sát chính [A-Auto]. Không nên xây lời xin duyệt cho thao tác thường.
- [orchestrator-survey.md](orchestrator-survey.md) mục G10. Tầng trên không có tool duyệt (Hub, Kraft). Có danh sách đóng các việc chỉ người làm (Paperclip). Leo thang có mức nghiêm trọng (Gas Town). "Không lỗi khác không chạy". Trần toàn cục của Paperclip và Kraft. File dừng của AIWorks.
- [synthesis.md](synthesis.md) mục 7. Một lần duyệt cũ không cho phép thao tác mới. Mục duyệt mang tham chiếu bằng chứng. `prepare_repository` = tropero tự chạy `git clone` hay `git init`, rồi gọi `workspaces.open`.
- [paseo-g6-g12.md](paseo-g6-g12.md) bảng G10, đã được [g10-paseo-and-code.md](g10-paseo-and-code.md) A3 sửa một dòng.
- [g8-coordination.md](g8-coordination.md): khoá idempotency, kiểm thế hệ, mặc định cường độ khởi động lại của Erlang, khử trùng cảnh báo theo `dedup_key` của PagerDuty, benchmark supervisor của LangChain ("gần 50%").
- [g9-integration.md](g9-integration.md) mục 4, 6 và 7. `core.fsmonitor` và `core.hooksPath` ghi từ một worktree sẽ chạy lệnh trong tiến trình của tropero [ĐO]. Có hai sổ của Magentic-One. tropero không giữ được thông tin đăng nhập khỏi agent có shell.
- [orchestration-lessons.md](orchestration-lessons.md): Temporal (chờ có hạn rồi leo), incident.io (tối đa ba bậc, khoảng 15 phút mỗi bậc), WS-HumanTask.

Ký hiệu:

- **[DOC]**: tài liệu chính thức.
- **[SRC]**: mã nguồn của dự án ngoài, hoặc của gói đã cài trong `node_modules`.
- **[BÀI]**: bài báo. Ghi "(tóm tắt)" khi chỉ đọc phần tóm tắt.
- **[ĐO]**: tôi tự chạy trong một thư mục nháp, đặt `GIT_CONFIG_NOSYSTEM=1`. Môi trường: git 2.54.0 (Apple Git-157), Node v26.13.0, macOS. Lệnh và kết quả nằm ở mục 6.

Không trang nào trong các nguồn đã đọc chứa lời nhắm vào agent đọc nó.

---

## 0. Tóm tắt: những điều làm đổi hạng mục G10

1. **Chief không được là trạm thuật lại lời.** Trong benchmark của LangChain, supervisor tụt điểm vì nó phải nói lại câu trả lời của agent con cho người. Bài sửa bằng tool `forward_message`, chuyển nguyên văn thay vì viết lại [DOC]. Đề xuất: mỗi thao tác của Chief là một hàm của daemon, có lệnh CLI làm cùng việc. Lời người đi xuống bằng `intent:`. Kết quả đi lên là bảng tropero dựng từ sổ cái (mục 1).
2. **Một mục duyệt đang mở có thể đổi nội dung trong lúc người đang đọc nó** [SRC]. Xin lại cùng `(kind, subject)` thì `askApproval` ghi đè `body` và `confirm` của mục đó. `decideApproval` không biết người đã thấy bản nào. Hai loại hiện có vẫn an toàn, vì `decide` xét lại sự thật ngay trước khi làm. Với `prepare_repository` và `stop_hierarchy`, `subject` phải là dạng chuẩn của mọi tham số (mục 2).
3. **Duyệt phải gắn với đúng một vật, có hạn, và được xét lại lúc làm.** Đó là cách các hệ sau làm:
   - Terraform từ chối plan khi serial của state đã đổi (`Saved plan is stale`) [SRC].
   - OpenAI Agents SDK gắn mỗi lần duyệt với một call ID. Tài liệu nói duyệt không bảo đảm lời gọi chạy đúng một lần [DOC].
   - Kubernetes dọn CSR còn chờ sau 24 giờ. Signer vẫn có thể không ký sau khi CSR đã được duyệt [DOC].
   - GitHub cho chờ duyệt tối đa 30 ngày [DOC].

   Bảng `approvals` của tropero chưa có hạn.
4. **Lặp lại làm người cho qua, và có số đo.** Ancker 2017 [BÀI]:
   - Mỗi khi tỉ lệ cảnh báo lặp tăng thêm 5 điểm phần trăm, khả năng chấp nhận giảm khoảng 10% (IRR 0,90).
   - Sau lần bỏ qua đầu tiên, 87,9% lần lặp lại bị bỏ qua.
   - Khối lượng việc không ảnh hưởng.

   Akhawe và Felt cho thấy cùng loại rủi ro, chỉ đổi thiết kế cảnh báo, tỉ lệ bấm qua đi từ khoảng 1/10 tới 70,2% [BÀI]. Số liệu này đi ngược hai điều của ROADMAP: "lặp lại mỗi 30 phút, không bao giờ im" (D19) và "`stop_hierarchy` luôn cần người xác nhận" (mục 2, 7).
5. **Trong bảng tool × vai, một lỗi lúc xét quyền phải tính là cấm.** Cedar bỏ qua policy gặp lỗi, nên một `forbid` bị lỗi trở thành không cấm [DOC]. OPA tính kết quả không xác định là hỏng trong test [DOC]. Bảng cần ô `never` tường minh, không chỉ là chỗ trống (mục 3).
6. **Bề mặt tool của Chief phải nhỏ, và tên các tool phải khác xa nhau.** OpenAI khuyên dưới 20 hàm ở đầu mỗi lượt [DOC]. Anthropic: lỗi hay gặp nhất là chọn nhầm giữa các tool có tên giống nhau. Thêm ví dụ dùng tool vào mô tả nâng độ đúng tham số từ 72% lên 90% [DOC]. Cặp dễ nhầm trong kế hoạch: `open_workspace` với `prepare_repository`, và `start_coordinator` với `resume_manager` (mục 3).
7. **Khi dừng cả cây, cửa nhận việc phải đóng trước khi đếm nút.** Kubernetes nói thẳng rằng đối tượng con tạo ra trong lúc đang xoá có thể bị sót [DOC]. Trio huỷ theo mức: một scope đã huỷ thì mọi lần chờ về sau trong scope đó cũng bị huỷ [DOC]. Ở tropero, quan hệ giám sát được suy ra lúc gọi (D58), và phiên Paseo đã archive sẽ sống lại khi nhận bất kỳ tin nào (PC A5). Vì thế cửa nhận việc phải chặn cả việc giao thư. Erlang cho mỗi con một hạn chờ (worker mặc định 5000 ms) [DOC]. `stopTree` hiện chờ `terminate` không có hạn (mục 4).
8. **Người tự gõ lệnh thì không cần xin duyệt lần nữa.** `tropero stop` của người hiện không đi qua mục duyệt (PC B4). Người dùng Magentic-UI than lời xin duyệt là thừa khi họ vừa tự đổi kế hoạch [BÀI]. DORA không thấy bằng chứng rằng duyệt từ bên ngoài làm giảm lỗi [DOC]. Đề xuất: chỉ lời xin của Chief mới tạo mục chờ (mục 2, 4).
9. **Trần chặn lúc nhận việc là đúng mẫu, nhưng phần vượt tối đa phải được nói ra trước.** ResourceQuota của Kubernetes từ chối việc tạo mới và không đụng thứ đã tạo [DOC]. LiteLLM và AWS AI cost budgets chặn từng yêu cầu [DOC]. Với tropero, phần vượt tối đa là tổng phần còn lại của các trần nhiệm vụ đang mở: 10 nhiệm vụ mở với trần 2M token là tới 20M token, tính từ D28 và PC B5. Lỗi khi chạm trần phải có kiểu và không thử lại được. Nếu không, các tầng sẽ thử lại cùng lúc thành bão thử lại: SRE tính ba tầng, mỗi tầng thử 4 lần, ra 64 lần [DOC] (mục 5).
10. **Clone thường không chạy mã của repo. Clone đệ quy, và mở agent trong repo vừa clone, thì có.** Đo trên git 2.54.0 [ĐO]: clone thường không chạy hook, lặng lẽ bỏ qua filter lạ, và không clone submodule. Nhưng Paseo 0.18.2 mở agent Claude với `settingSources` gồm cả `project` [SRC]. Tài liệu Claude Code nói khi chạy qua SDK ở một thư mục chưa từng được tin, hook, khối `env` và server trong `.mcp.json` của repo đều được dùng [DOC]. G10 chưa có hạng mục nào cho chuyện này (mục 6).
11. **Git trên máy này nằm trong vùng ảnh hưởng của đợt vá tháng 11/2026.** Mọi bản từ 2.27.0 bị ảnh hưởng, và bản vá cho nhánh 2.54 là 2.54.1 [DOC]. Một trong các lỗi chỉ cần clone thường từ một server độc để ghi được ref ra ngoài thư mục `refs`. Máy này chạy 2.54.0 (Apple Git-157). Apple có vá ngược hay không thì chưa biết (mục 6).
12. **Chief ở đỉnh thang chỉ nên trích lại lời người, không đoán ý người.** Người dùng giả lập của Magentic-UI có thông tin riêng, và vẫn làm lộ đáp án ở 6% số việc dù prompt đã được chỉnh [BÀI]. Mô phỏng 1 052 người từ buổi phỏng vấn 2 giờ khớp 69,4% câu trả lời GSS. Chính những người đó trả lời lại sau hai tuần thì khớp 79,5% [BÀI]. PagerDuty lặp lại thông báo tối đa 9 lần rồi ngừng, và sự cố vẫn gán cho người cuối [DOC]. Đề xuất: Chief được báo song song, không thành một bậc 30 phút mới (mục 7).

---

## 1. Một tầng đỉnh đứng trước người

Câu hỏi: đối với người, Chief nên là người trung gian nhận lời rồi giao lại, hay một bàn điều khiển môi trường?

### Nguồn

- LangChain, "Benchmarking Multi-Agent Architectures": <https://www.langchain.com/blog/benchmarking-multi-agent-architectures> [DOC]. Đọc toàn bộ phần lời. Số nằm trong biểu đồ, nên chỉ dùng lời.
- README của `langgraph-supervisor`: <https://raw.githubusercontent.com/langchain-ai/langgraph-supervisor-py/main/README.md> [SRC].
- Anthropic, "How we built our multi-agent research system": <https://www.anthropic.com/engineering/multi-agent-research-system> [DOC]. Đã có ở intent-fidelity dưới tên A-MA; ở đây chỉ lấy phần chưa dùng.
- OpenAI Agents SDK, Handoffs: <https://openai.github.io/openai-agents-python/handoffs/> [DOC].
- CrewAI, hierarchical process: <https://docs.crewai.com/en/learn/hierarchical-process> [DOC]. AutoGen `SelectorGroupChat`: <https://microsoft.github.io/autogen/stable/user-guide/agentchat-user-guide/selector-group-chat.html> [DOC].
- Fourney và cộng sự, "Magentic-One: A Generalist Multi-Agent System for Solving Complex Tasks", arXiv:2411.04468, <https://arxiv.org/html/2411.04468> [BÀI]. Đọc tới khoảng ký tự 100 000, gồm phần phân tích lỗi và phần an toàn.
- Mozannar và cộng sự, "Magentic-UI: Towards Human-in-the-loop Agentic Systems", arXiv:2507.22358, <https://arxiv.org/html/2507.22358> [BÀI]. Đọc tới khoảng ký tự 100 000, gồm action guard và nghiên cứu người dùng.
- Huang và cộng sự, "On the Resilience of LLM-Based Multi-Agent Collaboration with Faulty Agents", arXiv:2408.00989, <https://arxiv.org/abs/2408.00989> [BÀI] (tóm tắt).

### Ý chính

**Supervisor hỏng ở bước thuật lại.** Thiết lập của benchmark LangChain: gpt-4o, 100 ví dụ retail đầu tiên của τ-bench, thêm tới 6 miền gây nhiễu. Supervisor kém swarm một chút và tốn token hơn. Bài nêu nguyên nhân: agent con không trả lời người trực tiếp được, nên supervisor phải nói lại câu trả lời của chúng, và thông tin mất ở bước đó. Hai sửa đổi tạo khác biệt:

- bỏ các tin chuyển giao khỏi lịch sử của agent con;
- thêm tool `forward_message`, để supervisor chuyển nguyên văn thay vì viết lại.

Bài cũng nói một supervisor dựng ngây thơ có thể cho kết quả tệ hơn. README của `langgraph-supervisor` biến bài học này thành API: `create_forward_message_tool` (tham số `from_agent`) và `output_mode` = `full_history` hoặc `last_message`. README hiện khuyên dựng supervisor trực tiếp bằng tool.

**Lead không tự làm việc, và không lái được agent con đang chạy.** Trong hệ nghiên cứu của Anthropic:

- Lead agent không tự tìm kiếm, và một agent riêng lo phần trích dẫn.
- Agent con ghi kết quả ra kho bên ngoài rồi chuyển cho lead một tham chiếu nhẹ.
- Hệ chạy đồng bộ, nên một agent con chậm chặn cả hệ. Lead không lái được agent con khi nó đang chạy.
- Kế hoạch được lưu vào bộ nhớ, vì phần context vượt 200k token bị cắt.
- Lỗi thời đầu: sinh 50 agent con cho một câu hỏi đơn giản.
- Hệ không có bước nào để người duyệt.

**Handoff mặc định chuyển cả lịch sử.** Trong OpenAI Agents SDK:

- Agent nhận handoff thấy toàn bộ hội thoại trước đó.
- Tóm tắt lịch sử lồng là tuỳ chọn beta, và tài liệu nói nó không che dữ liệu nhạy cảm.
- `Agent.as_tool` làm ngược lại: agent gọi giữ hội thoại, còn agent được gọi chỉ nhận đầu vào của tool.
- `is_enabled` chỉ bật hoặc tắt một handoff. Muốn xét giá trị tham số thì phải kiểm trong `on_handoff`.

**Manager trong các framework không tự viết nội dung.** CrewAI: manager điều phối, giao việc và kiểm kết quả, và việc giao bị tắt mặc định ở các agent. AutoGen `SelectorGroupChat`: model chọn ai nói tiếp, còn bộ chọn không tự nói. Trong ví dụ của tài liệu, `UserProxyAgent` chờ người gõ "APPROVE", và cuộc trò chuyện dừng theo chữ khoá hoặc theo trần số tin.

**Magentic-One: orchestrator chỉ điều phối, và agent bí thì tự đi tìm người.** Hai sổ của orchestrator đã ghi ở g9 mục 6. Phần đáng cho G10 là các hành vi an toàn mà bài ghi lại:

- agent đăng nhập lặp lại tới mức tài khoản bị khoá tạm;
- agent tự bấm đồng ý điều khoản và cookie;
- agent tìm cách nhờ người ngoài: soạn bài đăng mạng xã hội, viết email cho tác giả, soạn bản nháp yêu cầu FOIA.

Tác giả khuyên hệ phải dừng lại và hỏi người trước một hành động tốn kém hoặc không đảo ngược được. Chief của G10 là tầng đầu tiên của tropero có tool chạm ra ngoài máy (`prepare_repository` clone qua mạng).

**Magentic-UI: duyệt từng hành động, và người nghĩ gì về nó.**

- Mỗi hành động mang một nhãn về khả năng đảo ngược: luôn hỏi, có thể hỏi, không bao giờ hỏi. Nhãn "có thể" được chuyển cho một LLM judge.
- Lời xin chỉ có hai lựa chọn, duyệt hoặc từ chối. Nhiều người tham gia muốn có lựa chọn thứ ba.
- Người thấy lời xin là thừa khi họ vừa tự sửa kế hoạch, và khi hành động ít rủi ro. Hai người lại muốn có thêm lời xin.

Phần người dùng giả lập nằm ở mục 7.

**Cấu trúc phân cấp chịu được agent lỗi tốt hơn** (tóm tắt). Khi một agent bị cài lỗi, cấu trúc phân cấp A→(B↔C) tụt 5,5%, hai cấu trúc khác tụt 10,5% và 23,7%. Tóm tắt không nói số nào thuộc cấu trúc nào. Một agent "Inspector" kiểm các tin nhắn lấy lại được tới 96,4% hiệu năng đã mất.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chief là người trung gian: người nói với Chief, Chief tự viết lời giao cho Manager | Người chỉ nói ở một chỗ | Bước thuật lại là chỗ hỏng đã đo được (LangChain). Ý người trôi (intent-fidelity 10.1). Tốn token. Thêm một tầng chặn đồng bộ (Anthropic) |
| B. Chief là bàn điều khiển: mỗi thao tác là một hàm của daemon có lệnh CLI làm cùng việc. Chief gọi cùng hàm bằng lời. Lời người đi xuống bằng `intent:`, kết quả đi lên là bảng dựng từ sổ cái | Không có bước thuật lại. Ghế Chief thành tuỳ chọn. Kiểm được hết qua CLI, không cần model | Người không dùng Chief phải biết lệnh. Chief vẫn có thể chọn sai tham số, nên thao tác nguy hiểm vẫn cần duyệt |
| C. Không có ghế Chief, chỉ có CLI | Bề mặt nhỏ nhất | Mất lối nói tự nhiên mà ROADMAP muốn. Ghế Chief đã có từ G8 (D56) |
| D. Chief dùng model để chọn ai làm tiếp (kiểu `SelectorGroupChat`) | Linh hoạt | Định tuyến không tất định, khó kiểm |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B.**

- **Mỗi tool của Chief có một lệnh CLI tương ứng**, chạy qua cùng một hàm (ví dụ `tropero prepare`, `tropero stop-hierarchy`). Ca kiểm cho điều kiện hoàn thành "Chief dựng dự án từ số không" chạy hai lần: một lần qua CLI, một lần qua Chief. Chief hỏng thì người vẫn tự làm được.
- **Lời người không đi qua tay Chief.** Phần này đã được đề xuất ở intent-fidelity 10.1 và PC C6 (iii). Bổ sung từ LangChain: khi Chief cần đưa lời của một Manager tới người, nó trả về tham chiếu (`read_evidence`, `intent:N`) hoặc nguyên văn, không viết lại. Đây là ý của `forward_message`.
- **Một danh sách đóng những việc Chief không bao giờ làm:**
  - viết lời giao việc thay người;
  - quyết một mục duyệt;
  - trả lời câu hỏi loại `intent`;
  - đổi trần chi phí;
  - làm việc dự án;
  - gửi bất cứ gì ra ngoài máy, trừ `prepare_repository` đã được duyệt.

  Danh sách này đi vào bảng tool × vai thành các ô `never` (mục 3), không chỉ nằm trong prompt.
- **Báo cáo môi trường cho người là một bảng dựng từ sổ cái** (`list_environment`, PC C2), không phải lời kể của Chief.

**Bỏ:**

- D, vì định tuyến bằng model không tất định.
- Tóm tắt lịch sử lồng kiểu OpenAI, vì đó vẫn là viết lại, và tài liệu nói nó không che dữ liệu nhạy cảm.
- Một agent Inspector kiểm mọi tin, vì intent-fidelity mục 5 đã bác agent giám sát đọc mọi trace.

---

## 2. Một luồng duyệt cho người

Câu hỏi: một mục duyệt cần gì để cái người duyệt đúng là cái được làm, để mục không treo mãi, và để người không bấm cho qua?

### Nguồn

- LangGraph, interrupts: <https://docs.langchain.com/oss/python/langgraph/interrupts> [DOC].
- OpenAI Agents SDK, Human-in-the-loop: <https://openai.github.io/openai-agents-python/human_in_the_loop/> [DOC].
- GitHub Actions, environments [DOC]:
  - <https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments>
  - <https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/review-deployments>
  - <https://docs.github.com/en/actions/reference/limits>
- Kubernetes, Certificate Signing Requests: <https://kubernetes.io/docs/reference/access-authn-authz/certificate-signing-requests/> [DOC].
- Terraform: `internal/backend/local/backend_local.go`, <https://raw.githubusercontent.com/hashicorp/terraform/main/internal/backend/local/backend_local.go> [SRC]; `terraform apply`, <https://developer.hashicorp.com/terraform/cli/commands/apply> [DOC].
- Claude Code: permissions <https://code.claude.com/docs/en/permissions> và hooks <https://code.claude.com/docs/en/hooks> [DOC]. Trang hooks chỉ đọc được một phần.
- Microsoft Entra, number matching: <https://learn.microsoft.com/en-us/entra/identity/authentication/how-to-mfa-number-match> [DOC].
- Temporal, message passing: <https://docs.temporal.io/encyclopedia/workflow-message-passing> [DOC]. Trang ít chi tiết.
- Azure Architecture Center, Compensating Transaction pattern: <https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction> [DOC]. Dùng thay cho bài Sagas gốc (chưa xem).
- Ancker và cộng sự, "Effects of workload, work complexity, and repeated alerts on alert fatigue in a clinical decision support system", BMC Medical Informatics and Decision Making 17:36 (2017), <https://pmc.ncbi.nlm.nih.gov/articles/PMC5387195/> [BÀI].
- Goddard, Roudsari, Wyatt, "Automation bias: a systematic review of frequency, effect mediators, and mitigators", JAMIA (2012), <https://pmc.ncbi.nlm.nih.gov/articles/PMC3240751/> [BÀI].
- Akhawe và Felt, "Alice in Warningland", USENIX Security 2013, <https://www.usenix.org/conference/usenixsecurity13/technical-sessions/presentation/akhawe> [BÀI].
- Vance và cộng sự, "Tuning Out Security Warnings", MIS Quarterly 42(2), 2018, <https://aisel.aisnet.org/misq/vol42/iss2/3> [BÀI] (tóm tắt).
- Google SRE book, "Being On-Call": <https://sre.google/sre-book/being-on-call/> [DOC].
- DORA, "Streamlining change approval": <https://dora.dev/capabilities/streamlining-change-approval/> [DOC].
- Anthropic, bài về auto mode <https://www.anthropic.com/engineering/claude-code-auto-mode> và "Measuring agent autonomy" <https://www.anthropic.com/research/measuring-agent-autonomy> [DOC]. Đã có ở intent-fidelity dưới tên A-AM và A-Auto; ở đây chỉ lấy phần chưa dùng.
- Mã tropero: `packages/ledger/src/work.ts` (`askApproval`, `decideApproval`, `reopenApproval`) [SRC]. Phần còn lại của luồng duyệt hôm nay nằm ở PC B2.3–B2.5.

### Ý chính

**1. Cái được duyệt phải là một vật cố định, và phải được xét lại lúc làm.**

- **Terraform** coi việc đưa file plan cho `apply` chính là sự duyệt. Lúc apply, mã so lineage và serial của state ghi trong plan với state hiện tại:
  - khác lineage thì báo lỗi `Saved plan does not match the given state`;
  - khác serial thì báo lỗi `Saved plan is stale`, vì một thao tác khác đã đổi state sau khi plan được tạo.

  Không có cách nào để duyệt tiếp khi state đã đổi.
- **OpenAI Agents SDK:**
  - Mỗi lần duyệt gắn với đúng call ID của một lời gọi tool.
  - Tài liệu dặn server không nhận lại từ client lời gọi tool, tham số, bản ghi duyệt hay trạng thái đã tuần tự hoá.
  - Một snapshot không resume được hai lần.
  - Duyệt chỉ cho phép lời gọi chạy, không bảo đảm nó chạy đúng một lần. Tool có tác dụng phụ cần khoá idempotency.
  - Khi `needs_approval` không đọc được tham số, lời gọi bị coi là cần duyệt, tức đóng về phía an toàn.
  - Trạng thái lưu (`RunState`) không có chữ ký, nên chỉ được nạp từ kho tin cậy.
- **Kubernetes** tách duyệt khỏi ký. Một CSR đã được duyệt, signer vẫn kiểm lại điều kiện và có thể không ký. Quyền duyệt là một quyền riêng: `update` trên `certificatesigningrequests/approval`, cộng verb `approve` trên đúng signer (theo `resourceNames`).
- **LangGraph:** khi resume, node chứa `interrupt` chạy lại từ đầu, nên việc không idempotent đặt trước điểm dừng sẽ chạy hai lần. Sau một quãng dừng dài, tài liệu khuyên đọc lại trạng thái bên ngoài. Nhiều interrupt trong một node được khớp theo thứ tự xuất hiện.

**2. Hạn chờ.**

- LangGraph chờ vô hạn. OpenAI không nói gì về hạn.
- GitHub: một workflow chờ duyệt môi trường tối đa 30 ngày, và cả lần chạy tối đa 35 ngày, tính cả lúc chờ. Ngoài ra có wait timer dài tới 43 200 phút.
- Kubernetes dọn CSR đã duyệt, đã từ chối hay đã hỏng sau 1 giờ, và CSR còn chờ sau 24 giờ.
- Temporal: Update có validator chạy trước khi được nhận, còn Signal không chờ được kết quả. Chi tiết validator: chưa xem.

**3. Từ chối và im lặng.**

- GitHub: job bị từ chối thì workflow hỏng.
- OpenAI: lời từ chối quay về model như kết quả của tool. Có `always_approve` và `always_reject` cho phần còn lại của lần chạy.
- Claude Code: hook im lặng không có nghĩa là duyệt. Hook hết giờ thì mặc định không chặn.
- Magentic-UI: người muốn có lựa chọn thứ ba ngoài duyệt và từ chối (mục 1).

**4. Ai được duyệt.**

- GitHub: tối đa 6 người duyệt, và một người là đủ. Có tuỳ chọn cấm người khởi chạy tự duyệt. Admin vượt qua được, trừ khi bật tuỳ chọn cấm cả admin.
- Claude Code:
  - Luật được xét theo thứ tự deny, rồi ask, rồi allow. Một allow không khoét được ngoại lệ trong một deny.
  - Hook `PreToolUse` không vượt được deny hay ask, nhưng mã thoát 2 chặn lời gọi trước cả khi xét luật.
  - Lệnh ghép bị tách thành từng lệnh con để xét riêng.
- Ở tropero, lệnh duyệt chỉ là quy ước, không phải ranh giới, đối với agent có `shell` (PC 0.10).

**5. Bắt người đọc trước khi bấm.** Number matching của Microsoft Entra: màn hình đăng nhập hiện một con số, và người phải gõ đúng số đó vào app. Cơ chế này bật cho mọi lời đẩy của Authenticator và không tắt được. Việc gõ lại tên nhánh của D73 cùng một ý: người phải mang một mẩu thông tin từ chỗ xem sang chỗ quyết.

**6. Mỏi duyệt có số đo.**

- **Ancker 2017.** Dữ liệu: 112 bác sĩ, 1 266 325 cảnh báo BPA và 326 203 cảnh báo thuốc.
  - Tỉ lệ chấp nhận trung vị: 19,4% với BPA, dưới 1% với cảnh báo thuốc.
  - Mỗi khi tỉ lệ cảnh báo lặp tăng thêm 5 điểm phần trăm, khả năng chấp nhận nhân với 0,90 (khoảng −10%).
  - Mỗi BPA thêm trong một lần khám làm khả năng chấp nhận nhân với 0,70 (khoảng −30%).
  - Khối lượng việc không có tác dụng.
  - Sau lần bỏ qua đầu tiên, 87,9% lần lặp của cùng cảnh báo bị bỏ qua. Với cảnh báo thuốc là 99,9%.
- **Akhawe và Felt 2013.** Dữ liệu: 25 triệu lần hiện cảnh báo. Tỉ lệ người bấm vượt cảnh báo:
  - khoảng 1/10 với cảnh báo malware và phishing của Firefox;
  - khoảng 1/4 với cảnh báo cùng loại của Chrome;
  - khoảng 1/3 với cảnh báo SSL của Firefox;
  - 70,2% với cảnh báo SSL của Chrome.

  Cùng loại rủi ro, thiết kế khác thì hành vi khác.
- **Vance 2018** (tóm tắt). Người quen dần với cảnh báo bảo mật ngay trong một tuần làm việc, rồi hồi lại một phần. Cảnh báo đổi hình thức (polymorphic) làm chú ý giảm chậm hơn, và sau ba tuần tỉ lệ làm theo vẫn cao hơn.
- **Goddard 2012.** Automation bias gồm lỗi bỏ sót (không làm gì vì máy không cảnh báo) và lỗi làm theo (làm theo gợi ý sai).
  - Ở các nghiên cứu đo việc người đang đúng đổi sang sai theo gợi ý, tỉ lệ là 6–11%.
  - Gộp lại, nguy cơ quyết định sai khi có gợi ý sai là RR 1,26.
  - Yếu tố làm nặng: tin máy, nhiều việc, việc khó.
  - Yếu tố làm nhẹ: người phải chịu trách nhiệm cho quyết định; hệ cho biết độ tin cậy của gợi ý; gợi ý ít nổi bật hơn; hệ đưa thông tin hỗ trợ thay vì mệnh lệnh; hệ cho thấy lý do.
- **Google SRE.**
  - Mọi lần gọi người phải là việc người làm được gì đó.
  - Mục tiêu là một cảnh báo cho một sự cố.
  - Tối đa hai sự cố trong một ca trực 12 giờ, tức khoảng 6 giờ cho mỗi sự cố.
  - Người bị gọi quá nhiều sẽ bỏ qua cả cảnh báo nghiêm trọng.
- **DORA.** Duyệt thay đổi bởi một bên ngoài (CAB) làm chậm việc giao, và không có bằng chứng làm giảm tỉ lệ thay đổi hỏng.
- **Bổ sung cho A-Auto.** Người dùng mới bật tự duyệt hết ở khoảng 20% số phiên, người dùng lâu năm ở hơn 40%. Đồng thời tỉ lệ lượt bị người ngắt tăng từ khoảng 5% lên khoảng 9%. Người chuyển từ duyệt từng việc sang can thiệp khi cần.
- **Bổ sung cho A-AM.** Bộ phân loại của auto mode đẩy việc về người sau 3 lần từ chối liên tiếp hoặc 20 lần từ chối tổng cộng. Bài nói bộ phân loại không thay được việc người xem xét kỹ.

**7. Làm dở thì phải bù, và bù không đưa hệ về đúng trạng thái cũ.** Theo Azure:

- Một thao tác bù có thể không đưa hệ về đúng trạng thái cũ.
- Thứ tự bù không nhất thiết là ngược thứ tự làm.
- Phải ghi tiến độ, và mỗi bước phải idempotent.
- Phải xác định điểm không quay lại, và đặt bước không đảo ngược được sau mọi bước kiểm.
- Ca có tác động lớn thì người quyết.

**8. tropero hôm nay** [SRC]. Bản đồ đầy đủ ở PC B2.3–B2.5. Một điểm chưa có ở đó:

- Khi gặp một mục đang mở cùng `(kind, subject)`, `askApproval` (`packages/ledger/src/work.ts`) **ghi đè `body` và `confirm`** của mục đó.
- `decideApproval` chỉ so trạng thái của mục.

Người có thể đọc `tropero inbox` ở bản cũ, rồi duyệt khi nội dung đã đổi. Với hai loại hiện có thì việc này vô hại, vì hai lý do:

- `decide` xét lại sự thật ngay trước khi làm: nó `inspect` lại worktree, và kiểm lần nộp còn ở `integrating`.
- `subject` trỏ tới một vật có danh tính riêng (một worktree, một lần nộp).

Với `prepare_repository` và `stop_hierarchy` thì khác. Nếu `subject` không chứa mọi tham số, xin lại với một URL hay phạm vi khác sẽ đổi nội dung của cùng một mục.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Giữ bảng hiện có; loại mới tự đặt `subject` | Ít việc | Nội dung đổi dưới tay người. Không có hạn, nên mục treo mãi. Không ghi lại người đã thấy gì |
| B. Mục gắn với dạng chuẩn của mọi tham số. Nội dung không đổi sau khi tạo. Có hạn theo loại. Xét lại điều kiện lúc làm. Làm qua nhật ký thao tác, khoá theo số mục | Cái người thấy là cái được làm (Terraform, OpenAI). Chết giữa chừng thì không làm hai lần | Thêm cột và trạng thái. Khi sự thật đổi, người phải duyệt lại |
| C. Không có mục chờ: thao tác nguy hiểm chỉ làm được từ CLI của người | Không mỏi duyệt. Ranh giới rõ | Chief không tự làm được thao tác nguy hiểm. Điều kiện hoàn thành "Chief dựng dự án" cần người gõ lệnh |
| D. Duyệt theo loại, có hiệu lực dài hạn (kiểu `always_approve`) | Ít lời xin | Một lần duyệt cũ cho phép thao tác mới, điều mà synthesis mục 7 đã bác |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B cho lời xin của Chief, và C cho lệnh người tự gõ.**

1. **Danh tính của mục.** `subject` của một loại mới là dạng chuẩn của mọi tham số, kèm id và thế hệ của đích. Ví dụ: `stop_hierarchy:staff:chief-1@3`, hay `prepare_repository:<url đã chuẩn hoá>→<đường dẫn tuyệt đối>`. Thêm cột băm nếu dạng chuẩn quá dài. Xin lại với tham số khác thì thành một mục khác, và mục cũ chuyển sang `superseded`.
2. **Nội dung đóng băng.** Sau khi tạo, `body` và `confirm` không đổi nữa. Sự thật đổi thì tạo mục mới và đánh dấu mục cũ `superseded`, giống `Saved plan is stale`. Muốn áp luật này cho hai loại hiện có thì phải xét lại: hôm nay `remove_worktree` cập nhật nội dung ngay tại chỗ khi thấy thêm file sẽ mất.
3. **Hạn theo loại.** Thêm `expires_at` và trạng thái `expired`. Con số cụ thể là lựa chọn thiết kế; để tham khảo, Kubernetes giữ mục chờ 24 giờ, GitHub 30 ngày.
   - Hạn ngắn cho loại mà sự thật nhanh cũ: `stop_hierarchy`, `prepare_repository`.
   - Không hạn cho loại mà vật được giữ nguyên tới khi có quyết định: `remove_worktree`, vì worktree nằm yên.

   Mục hết hạn không biến mất. Nó thành một dòng "đã hết hạn, không làm gì", và bên xin nhận một kết quả có kiểu.
4. **Xét lại lúc làm.** Mỗi loại khai các điều kiện tiên quyết của nó, ví dụ: đích còn đó, thế hệ còn khớp, thư mục đích còn trống. Điều kiện không khớp thì không làm, và mục chuyển sang `superseded` kèm lý do. `remove_worktree` đã làm việc này; G10 biến nó thành luật cho mọi loại.
5. **Làm đúng một lần.** Áp hiệu lực qua nhật ký thao tác (`operations`), khoá theo số mục. Khởi động lại thì làm nốt hoặc báo người. Cách này cũng đóng chỗ hở PC B2.3 đã nêu: chết giữa lúc ghi quyết định và lúc áp hiệu lực thì người bị hỏi lại.
6. **Từ chối là cuối cùng** cho đúng `subject` đó. Chief xin lại y hệt thì nhận lỗi kèm tham chiếu tới lần từ chối, không có mục mới. Bên xin nhận lời từ chối cùng ghi chú của người.
7. **Chữ trên mục.**
   - Dòng đầu nêu động từ, đối tượng, hệ quả, và "đảo được: có / không / một phần".
   - Phần còn lại là sự thật do tropero dựng, không có lời biện hộ của agent. A-AM: bộ phân loại cố ý không đọc lời của agent. Goddard: đưa thông tin hỗ trợ thay vì mệnh lệnh.
8. **Gõ lại** chỉ cho thao tác làm mất dữ liệu hoặc dừng nhiều nút. Chữ gõ lại phải là thứ người chỉ biết sau khi đã đọc mục, như tên nhánh hay số nút sẽ bị dừng. Đây là ý của number matching.
9. **Người tự gõ thì không hỏi lại.** `tropero stop-hierarchy …` chạy từ CLI làm ngay, rồi ghi một mục đã được `user` duyệt, để bản ghi giống mọi trường hợp khác. PC C9 đề xuất đúng điều này cho `tropero call`.
10. **Đo tỉ lệ duyệt theo loại.** Loại nào gần như luôn được duyệt thì xét chuyển sang làm tự động, có phép chứng minh đi kèm, như g9 mục 4 đã làm với `remove_worktree`. Đây là cách SRE giữ luật "mọi lần gọi người phải là việc người làm được gì đó".

**Bỏ:**

- D (duyệt theo loại, dài hạn).
- LLM judge xếp mức rủi ro lúc chạy, kiểu Magentic-UI: các loại của tropero là một danh sách đóng, xếp mức sẵn được.
- Coi mục hết hạn như đã duyệt: Claude Code nói im lặng không phải là duyệt.

---

## 3. Bảng tool × vai có kiểm thử

Câu hỏi: khai bảng thế nào để không ô nào lệch với hành vi thật, và kiểm bảng ra sao?

### Nguồn

- OPA, Policy Testing: <https://www.openpolicyagent.org/docs/policy-testing> [DOC].
- Cedar: trang Authorization <https://docs.cedarpolicy.com/auth/authorization.html> [DOC]; Cutler và cộng sự, "Cedar: A New Language for Expressive, Fast, Safe, and Analyzable Authorization", arXiv:2403.04651, <https://arxiv.org/abs/2403.04651> [BÀI] (tóm tắt).
- Kubernetes RBAC: <https://kubernetes.io/docs/reference/access-authn-authz/rbac/> [DOC]. Phần chống leo quyền bị cắt khi tải.
- MCP, Tools, bản 2025-06-18: <https://modelcontextprotocol.io/specification/2025-06-18/server/tools> [DOC].
- Anthropic, advanced tool use: <https://www.anthropic.com/engineering/advanced-tool-use> [DOC].
- OpenAI, Function calling: <https://developers.openai.com/api/docs/guides/function-calling> [DOC].
- LangChain, bài đo ReAct agent khi thêm miền: <https://www.langchain.com/blog/react-agent-benchmarking> [DOC].
- Các bài chỉ đọc tóm tắt [BÀI]:
  - RAG-MCP, arXiv:2505.03275;
  - bài "Less is More" về bớt tool trên thiết bị biên, arXiv:2411.15399;
  - Relign, arXiv:2412.04141;
  - CaMeL, arXiv:2503.18813.
- ToolBeHonest, arXiv:2406.20015, <https://arxiv.org/html/2406.20015v2> [BÀI].
- Mã tropero: PC B1 (bảng đo bề mặt, bảy nơi ráp danh sách, cách lời gọi bị cấm bị từ chối).

### Ý chính

**Chính sách là dữ liệu có test.** Trong OPA:

- Test là các rule có tên bắt đầu bằng `test_`, chạy bằng `opa test`.
- `with` thay dữ liệu và đầu vào cho một test.
- `--coverage` đo những dòng chính sách đã được chạy. `--fail-on-empty` báo hỏng khi không có test nào.
- Test có tham số (`test_x[note]`) chạy một rule trên nhiều ca.
- Test phủ định viết là `not allow`.
- Một test cho kết quả không xác định thì tính là hỏng.

**Mặc định cấm, cấm thắng, và lỗi phải là cấm.**

- Cedar:
  - Không có `permit` nào khớp thì cấm.
  - `forbid` thắng `permit`.
  - Một policy gặp lỗi lúc đánh giá thì bị bỏ qua. Hệ quả: một `forbid` gặp lỗi sẽ không cấm nữa.
- Bài Cedar: ngôn ngữ được thiết kế để có một mã hoá logic đúng và đủ, nhờ vậy phân tích được chính sách bằng solver, và có chứng minh bằng Lean.
- Kubernetes RBAC: quyền chỉ cộng thêm, không có luật cấm. Một câu như "vai X không bao giờ có Y" không viết được trong RBAC.

**MCP.**

- Server phải kiểm đầu vào và kiểm quyền cho mọi lời gọi.
- Annotation của tool không đáng tin, trừ khi server đáng tin.
- Gọi một tool không tồn tại trả lỗi giao thức `-32602`.
- `listChanged` cho server báo rằng danh sách đã đổi. Paseo không hỏi lại danh sách (D66).
- Client nên hỏi người trước một thao tác nhạy cảm.

**Nhiều tool làm model chọn sai.**

- **Anthropic.**
  - 58 tool tốn khoảng 55K token trước khi việc bắt đầu; nội bộ từng thấy tới 134K.
  - Khi model tìm tool theo nhu cầu thay vì nạp hết, độ đúng khi chọn tool của Opus 4 tăng từ 49% lên 74%, của Opus 4.5 từ 79,5% lên 88,1%.
  - Lỗi hay gặp nhất là chọn nhầm tool và truyền sai tham số, nhất là khi tên các tool giống nhau.
  - Thêm ví dụ dùng tool vào mô tả nâng độ đúng tham số từ 72% lên 90%.
- **OpenAI.** Nên có dưới 20 hàm ở đầu mỗi lượt. `allowed_tools` thu hẹp danh sách cho một lượt. Strict mode buộc tham số theo đúng lược đồ.
- **LangChain ReAct.** Thêm miền, tức thêm tool và chỉ dẫn, thì kết quả tụt. Với việc lịch, GPT-4o chỉ còn 2% khi có 7 miền. Lỗi chính là không theo chỉ dẫn.
- **RAG-MCP** (tóm tắt). Chọn tool bằng truy hồi đưa độ đúng từ 13,62% lên 43,13%, và giảm hơn một nửa token prompt.
- **"Less is More"** (tóm tắt). Bớt tool giảm 70% thời gian chạy và 40% điện năng trên thiết bị biên.

**Gọi tool không có trong danh sách.**

- ToolBeHonest có một kịch bản bỏ đi một tool cần thiết. Gọi tool không tồn tại hay gặp ở model open-weight, hiếm ở model độc quyền. Lỗi hay gặp nhất là tưởng việc vẫn giải được. Điểm tổng: Gemini-1.5-Pro 45,3, GPT-4o 37,0, Llama-3-70B 14,6.
- Relign (tóm tắt) phân biệt hai loại ảo giác: ảo giác khi chọn tool và ảo giác khi dùng tool.

**Kiểm quyền ngay lúc gọi.** CaMeL (tóm tắt) gắn capability cho dữ liệu và xét chính sách ở mỗi lời gọi tool. Trên AgentDojo, nó giải được 77% số việc với an toàn chứng minh được, so với 84% khi không có phòng thủ.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Giữ mã rải rác, thêm một ca kiểm liệt kê | Không đụng `toolsOf` | Hai nguồn sự thật. Ô mới dễ bị quên. Không in được bảng cho người đọc |
| B. Một bảng dữ liệu: vai × tool → `never` / `always` / `when:<vị từ có tên>`. `toolsOf`, `call` và ca kiểm cùng đọc bảng. Một danh sách vai liệt kê tay, độc lập với bảng, để bắt lỗi khai sai | Một nguồn. In ra được. Kiểm được toàn bộ tích Descartes | Phải đặt tên cho mọi điều kiện trạng thái (PC C10 đã liệt kê) |
| C. Dùng engine ngoài (OPA, Cedar) | Có sẵn công cụ phân tích và đo độ phủ | Thêm một phụ thuộc cho một bảng vài chục ô. Ngữ nghĩa lỗi của Cedar là mở cửa |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B**, trùng với PC C10 (a)+(b). Các nguồn ngoài bổ sung bảy điều:

1. **Lỗi là cấm.** Vị từ ném lỗi hay cho kết quả không xác định thì ô đó tính là `never`. Lời gọi trả `not_authorized`, còn lý do nội bộ ghi vào log. Đây là ngược lại cách Cedar bỏ qua policy lỗi.
2. **Ô `never` là một luật, không phải chỗ trống.** Bảng có ô `never` tường minh cho mọi tool mà một vai không bao giờ được có: Chief × `delegate_work`, Chief × mọi tool quyết mục duyệt, mọi vai agent × mọi tool quyết mục duyệt. Ca kiểm khẳng định ô `never` vẫn là `never` dưới mọi giá trị của vị từ.
3. **Ô có phạm vi.** Tool có đích (dừng, nhắn, đọc) mang một luật phạm vi: `direct_staff`, `own_tree` hay `approved_scope`. Ca kiểm gọi tool với một cháu (Lead của một Manager) và với một nút ngoài cây, và chờ `not_authorized`.
4. **Kiểm toàn bộ tích Descartes** vai × tool × giá trị vị từ, theo kiểu test có tham số của OPA:
   - ô `never`, gọi bằng tên: trả `not_authorized`, và sổ cái không đổi;
   - ô được phép: không trả `not_authorized`;
   - gọi một tên không tồn tại (ca của ToolBeHonest): trả `not_authorized`, không ném loại lỗi khác.
5. **Ảnh chụp bảng.** Bảng được in ra dạng văn bản và so với một file mẫu trong repo, để mọi thay đổi ô hiện ra trong review.
6. **Danh sách đã thấy và danh sách được phép.** D66 ghi thứ client đã lấy. Một tool client đã thấy mà nay bị cấm vẫn bị `call` chặn. `tropero status` nên đếm những lần như vậy, để người hiểu vì sao model gọi hỏng. Không nên biến điều này thành bất biến, vì trạng thái đổi là chuyện hợp lệ.
7. **Bề mặt Chief nhỏ, tên khác xa nhau.** ROADMAP thêm 6–7 tool cho Chief, cạnh 5 tool giám sát: vẫn dưới 20 theo khuyến nghị của OpenAI. Nhưng trần token đã sát (977/1000, PC 0.8). Hai cặp dễ nhầm: `open_workspace` với `prepare_repository`, và `start_coordinator` với `resume_manager`. PC C7 đề xuất bỏ `resume_manager`, việc đó gỡ luôn cặp thứ hai. Nếu trần cho phép, mỗi tool có một ví dụ ngắn trong mô tả (72% → 90%).

**Bỏ:**

- C, vì engine ngoài là phụ thuộc thừa cho một bảng nhỏ.
- Mô hình quyền chỉ cộng thêm kiểu RBAC, vì nó không diễn đạt được `never`.
- Dùng model xếp mức rủi ro của tool lúc chạy.

---

## 4. Dừng cả một cây

Câu hỏi: `stop_hierarchy` dừng theo thứ tự nào, chờ mỗi nút bao lâu, làm gì với thứ được tạo ra trong lúc đang dừng, và giữ lại những gì?

### Nguồn

- Erlang/OTP, Supervisor Behaviour: <https://www.erlang.org/doc/system/sup_princ.html> [DOC].
- systemd.unit: <https://www.freedesktop.org/software/systemd/man/latest/systemd.unit.html>; systemd.kill: <https://www.freedesktop.org/software/systemd/man/latest/systemd.kill.html> [DOC].
- Kubernetes, Garbage Collection: <https://kubernetes.io/docs/concepts/architecture/garbage-collection/> [DOC].
- Trio, core reference (cancel scope, nursery): <https://trio.readthedocs.io/en/stable/reference-core.html> [DOC].
- N. J. Smith, "Notes on structured concurrency, or: Go statement considered harmful": <https://vorpus.org/blog/notes-on-structured-concurrency-or-go-statement-considered-harmful/> [DOC].
- Azure, Compensating Transaction (xem mục 2).
- Mã: PC A5 (các bậc dừng của Paseo), B4 (các đường dừng của tropero), C8 (các lựa chọn cho `stop_hierarchy`).

### Ý chính

**Dừng theo thứ tự ngược với lúc khởi động.**

- Erlang: supervisor dừng các con theo thứ tự ngược với lúc khởi động chúng.
- systemd: khi dừng, áp thứ tự ngược với lúc khởi động. Thứ tự (`After=`, `Before=`) là một quan hệ riêng, tách khỏi quan hệ kéo theo (`Requires=`, `BindsTo=`, `PartOf=`).
- Kubernetes, kiểu xoá foreground: chủ được đánh dấu `deletionTimestamp` và gắn finalizer `foregroundDeletion`, rồi các con bị xoá trước chủ. Chỉ con có `blockOwnerDeletion=true`, và đã có trong cache, mới giữ được chủ lại.

**Mỗi nút có một hạn chờ.**

- Erlang: `shutdown` của một con có thể là:
  - `brutal_kill`;
  - một số mili giây: gửi tín hiệu dừng, chờ, hết hạn thì giết; worker mặc định 5000 ms;
  - `infinity`.

  Con là supervisor nên để `infinity`. Một hạn hữu hạn có thể giết supervisor trước khi nó dừng xong các con của nó, và để lại con mồ côi.
- systemd: gửi SIGTERM, chờ `TimeoutStopSec`, rồi gửi SIGKILL. `KillMode=control-group` (mặc định) dừng mọi tiến trình trong nhóm.

**Thứ được tạo ra trong lúc đang dừng.**

- Kubernetes nói rõ: đối tượng con tạo ra cùng lúc với lúc xoá có thể bị sót.
- Trio huỷ theo mức. Khi một cancel scope đã bị huỷ, mọi lần chờ trong scope đó đều bị huỷ ngay, kể cả lần chờ bắt đầu về sau.
  - Task con thừa hưởng scope của cha.
  - Nursery chờ mọi task con xong rồi mới thoát.
  - `move_on_after` và `fail_after` khác nhau ở chỗ hết hạn thì im lặng hay báo lỗi.
  - `shield=True` che một đoạn dọn dẹp khỏi lệnh huỷ.

**Cho task cơ hội dọn dẹp.** Smith: không bao giờ kết thúc một task mà không cho nó chạy phần dọn dẹp. Lỗi ở một task con huỷ các anh em của nó và đi lên cha.

**Dừng, để mồ côi, và xoá là ba việc khác nhau.**

- Kubernetes có ba chế độ: foreground, background (mặc định), và orphan (chủ đi, con ở lại). Finalizer giữ một đối tượng cho tới khi việc dọn xong.
- Erlang: vượt cường độ khởi động lại thì supervisor dừng mọi con rồi tự dừng. Đây là một việc khác với dừng theo lệnh.

**tropero hôm nay.** `stopTree` đã dừng con trước cha sau, giữ cha lại khi một con không dừng được, có nhật ký thao tác và `recoverStops` (PC B4). So với các nguồn trên, có ba điểm cần biết:

1. Cascade archive của Paseo đi cha trước con sau (PC A5), nên tropero phải tự đi từng nút như đang làm.
2. Một phiên đã archive sống lại khi nhận bất kỳ tin nào (PC A5, 0.4). "Dừng" của Paseo giống một lần xoá kiểu background có thể hồi sinh hơn là một lần dừng hẳn.
3. `terminate` của từng nút được chờ không có hạn. G0 đo được archive mất 3–4 giây (PC A5).

### Phương án và trade-off

PC C8 đã nêu các nghĩa của "ghế đã dừng" ((i)–(iii)) và hai cách thực thi. Phần dưới chỉ xét một chiều mà nguồn ngoài soi rõ: **người duyệt cái gì**.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Duyệt một danh sách nút cố định. Lúc làm mà danh sách khác thì từ chối và hỏi lại (PC C8 (a)) | Đúng luật "duyệt cũ không cho phép thao tác mới" | Lệnh dừng thường gấp. Cây đang lớn thì người bị hỏi lại liên tục, và mỗi lần hỏi lại cây lại chạy thêm |
| B. Duyệt một phạm vi (loại phạm vi + đích + thế hệ của đích). Lúc làm, đóng cửa nhận việc trong phạm vi trước, rồi mới đếm nút, rồi dừng. Báo cáo đánh dấu những nút không có trong danh sách người đã thấy | Không sót nút, vì cửa đóng trước khi đếm. Không phải hỏi lại khi cây lớn thêm | Người duyệt một ý chứ không duyệt một danh sách, nên mục duyệt phải nói rõ điều đó |
| C. Một cờ dừng toàn cục (file dừng kiểu AIWorks) | Chạy được cả khi daemon kẹt | Chỉ dùng được cho `all`. Không báo từng nút |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B.** Dừng làm giảm rủi ro, nên dừng thêm một nút nằm trong phạm vi vẫn đúng ý người. Mục duyệt ghi: "mọi thứ trong phạm vi lúc làm, hiện có N nút".

1. **Đóng cửa nhận việc trước khi đếm nút.** Đây là cờ "đang dừng" của PC C8, tương tự `deletionTimestamp`. Cửa gồm:
   - `delegate_agent`, `resume_agent`, `interrupt_agent`;
   - `delegate_work`, `Work.prepare`;
   - `openSeat` và `start_coordinator`;
   - **việc giao thư** tới mọi phiên trong phạm vi, vì một tin là đủ để hồi sinh một phiên đã archive (PC A5).
2. **Thứ tự.** Con trước cha, như đã có. Các cây độc lập với nhau có thể dừng song song, nếu phép đo D5 thấy dừng tuần tự quá chậm.
3. **Hạn chờ mỗi nút.** Chờ `terminate` có hạn. Hết hạn thì nút đó là `failed` với lý do `timeout`, và cha của nó là `kept`. Con số phải đo trên Paseo thật trước (D5); để tham khảo, Erlang cho worker 5000 ms, G0 thấy archive mất 3–4 giây. Một nút có con thì không có hạn riêng, giống `infinity` của Erlang: nó chờ các con của nó.
4. **Cho cơ hội dọn dẹp.** Trước `terminate`, đọc lượt cuối và đo mức dùng, như `stopTree` đang làm. Không gửi lời nhắn kiểu "hãy dọn dẹp": một lượt mới là một việc mới, trái với cửa đã đóng.
5. **Báo cáo từng nút** với một trong năm trạng thái: `stopped`, `failed` (kèm lý do), `kept` (kèm nút gây ra), `already_stopped`, `not_running`. Thêm cờ `not_in_preview` khi nút không có trong danh sách người thấy lúc duyệt. Mỗi dòng kèm những thứ còn lại: phân công, nhánh, worktree, việc chưa commit.
6. **Dừng không xoá gì.** Phân công, nhánh, worktree, commit, file chưa commit, dòng sổ cái và thư đều được giữ (PC C8 (ii)). Mục duyệt ghi rõ phần không đảo ngược được: lượt đang chạy bị huỷ, và nhiệm vụ đang mở của agent kết thúc `canceled`.
7. **Nhật ký `STOP_HIERARCHY`** mang loại phạm vi, đích và thế hệ. Khởi động lại thì làm nốt; việc này idempotent, vì nút đã đóng thì bỏ qua. Cần xét lại cửa sổ 10 phút của `recoverStops` cho thao tác nhiều nút: hết cửa sổ mà chưa xong thì báo người, không im lặng.
8. **Cờ "đang dừng" chỉ được gỡ bằng lệnh của người**, ví dụ khi người mở lại một ghế. Nó không tự gỡ khi dừng xong. Nếu tự gỡ, một ghế cấp trên còn sống (Chief với phạm vi `target`) có thể giao việc ngay vào phạm vi vừa bị dừng.
9. **Phạm vi `all` gọi từ CLI gồm cả Chief**, và Chief bị dừng cuối cùng. Gọi từ Chief thì báo cáo được ghi và in ra ở đầu ra của `tropero approve` trước khi Chief bị dừng (PC C8).

**Bỏ:**

- Dừng mọi nút song song không theo thứ tự, vì sẽ để lại con mồ côi.
- Giết nút mà không đọc lượt cuối, vì Smith: phải cho task cơ hội dọn dẹp.
- Tự mở lại sau khi dừng, vì dừng theo lệnh không phải khởi động lại kiểu Erlang.
- "Dừng" một Managed Lead bằng cách đóng ghế, vì việc đó kết thúc phân công (PC C8 (i)).

---

## 5. Trần chi phí toàn môi trường

Câu hỏi: trần đếm bằng gì, chặn ở đâu, vượt được bao nhiêu, và khi chạm trần thì báo thế nào?

### Nguồn

- Kubernetes, Resource Quotas: <https://kubernetes.io/docs/concepts/policy/resource-quotas/> [DOC].
- Linux, cgroup v2: <https://docs.kernel.org/admin-guide/cgroup-v2.html> [DOC].
- AWS Budgets: <https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-managing-costs.html> và trang AI cost budget <https://docs.aws.amazon.com/cost-management/latest/userguide/create-ai-cost-budget.md> [DOC].
- Google Cloud, budgets: <https://docs.cloud.google.com/billing/docs/how-to/budgets> [DOC].
- LiteLLM, team budgets: <https://docs.litellm.ai/docs/proxy/team_budgets.md> [DOC].
- Portkey, budget limits: <https://portkey.ai/docs/product/ai-gateway/virtual-keys/budget-limits> [DOC].
- Helicone, custom rate limits: <https://docs.helicone.ai/features/advanced-usage/custom-rate-limits> [DOC].
- Google SRE book: "Handling Overload" <https://sre.google/sre-book/handling-overload/>, "Addressing Cascading Failures" <https://sre.google/sre-book/addressing-cascading-failures/> [DOC].
- Bài đo token của agent so với chat, arXiv:2604.22750 [BÀI] (tóm tắt).
- Bài "Tokenomics" đo token của ChatDev với GPT-5 trên 30 việc, arXiv:2601.14470 [BÀI] (tóm tắt).
- Đã có trong repo: D28 (đã bác trần bằng đô), PC B5 (các điểm nhận việc, nơi cộng mức dùng, trần cây).

### Ý chính

**Chặn lúc nhận việc.** ResourceQuota của Kubernetes:

- Vượt quota thì lời tạo hay cập nhật bị trả 403.
- Tranh chấp hay đổi quota không ảnh hưởng tới thứ đã tạo.
- Ai tới trước được trước.

Đây đúng là ngữ nghĩa mà G10 chọn.

**Chặn từng yêu cầu.**

- **LiteLLM.**
  - Chi tiêu được so với `max_budget` khi yêu cầu kế tiếp tới.
  - Mọi ngân sách mà yêu cầu thuộc về đều được xét; chỉ cần một cái vượt là yêu cầu bị từ chối.
  - Lỗi `budget_exceeded`, mã mặc định 422 (có thể chọn 429).
  - `budget_duration` đặt lại ngân sách theo chu kỳ.
  - `soft_budget` chỉ báo, không bao giờ chặn.
  - Không có cơ sở dữ liệu thì không có gì được thực thi.
- **Portkey.** Khoá hết hiệu lực khi chạm hạn mức. Hạn mức tối thiểu là 1 USD hoặc 100 token. Hạn mức không tính ngược cho chi tiêu cũ. Có đặt lại theo tuần hoặc tháng.
- **Helicone.** Hạn mức viết theo dạng `"[quota];w=[time_window];u=[unit];s=[segment]"`, có đơn vị `cents`. Vượt thì trả 429 kèm header số còn lại.

**Dữ liệu chi phí tới trễ.**

- **AWS Budgets** cập nhật tối đa 3 lần một ngày, các lần cách nhau 8–12 giờ. Tài liệu ghi chi tiêu có thể vượt ngưỡng trước khi có thông báo. Budget action có thể áp IAM hay SCP, hoặc dừng instance.
- **AWS AI cost budgets.**
  - Theo dõi trong vòng vài phút; chi tiêu tới ngân sách sau khoảng 5 phút.
  - Có thể chặn yêu cầu Bedrock mới ở mức 100% qua SCP.
  - Ngân sách theo user và group chỉ báo, không chặn.
  - Gateway có spend limit chặn được, giảm tốc được, hoặc chuyển sang model dự phòng.
- **Google Cloud.** Ngân sách không tự chặn chi tiêu. Có độ trễ báo cáo, nên tài liệu khuyên đặt ngân sách thấp hơn số tiền thật có. Tự động hoá qua Pub/Sub có thể tắt billing.

**Phân cấp.** cgroup v2:

- Giới hạn ràng buộc từ trên xuống. Tổng giới hạn của các con có thể vượt giới hạn của cha, và cha vẫn chặn.
- `memory.max` gọi OOM killer, tức là giết.
- `pids.max` làm lời gọi fork thất bại với `-EAGAIN`. `pids.current` có thể lớn hơn `pids.max`, vì giới hạn chỉ chặn lần tạo mới.
- Việc đếm là phân cấp.

Như vậy có hai kiểu phản ứng khi chạm giới hạn: từ chối tạo mới, hoặc giết.

**Thử lại.** Google SRE:

- Mỗi yêu cầu được thử tối đa 3 lần.
- Tỉ lệ thử lại của mỗi client nên dưới 10%, tức tải chỉ tăng khoảng 1,1 lần thay vì khoảng 3 lần.
- Chỉ tầng ngay phía trên mới thử lại. Ba tầng, mỗi tầng thử 4 lần, ra 4^3 = 64 lần.
- Có một ngân sách thử lại cho cả server (ví dụ của sách: 60 lần mỗi phút cho một tiến trình).
- Backoff mũ có jitter. Truyền deadline xuống các tầng dưới. Giữ hàng đợi nhỏ.
- Phía client tự giảm tốc với K=2. Yêu cầu có mức quan trọng (criticality).

**Mức dùng token của agent rất biến động.**

- arXiv:2604.22750 (tóm tắt):
  - Việc kiểu agent tốn khoảng 1000 lần token so với chat.
  - Chạy lại cùng một việc có thể chênh tới 30 lần.
  - Nhiều token hơn không đồng nghĩa với đúng hơn.
  - Model đoán kém mức dùng của chính nó (tương quan ≤ 0,39).
- "Tokenomics" (tóm tắt): phần review chiếm 59,4% token, và token đầu vào chiếm 53,9%.

**Một tính toán từ mã** (D28, PC B5). Mặc định:

- `taskMaxTokens` = 2M, `treeMaxTokens` = 20M.
- Mỗi ghế là gốc của một cây, có trần riêng (D82).

Một trần chỉ chặn lúc nhận việc thì để việc đang chạy chạy tới trần của chính nó. Phần vượt tối đa là tổng phần còn lại của các trần đang mở, chặn trên bởi phần còn lại của mỗi cây. Ví dụ: 10 nhiệm vụ đang mở thì phần vượt có thể tới khoảng 20M token. Lượt của các ghế và thư giữa các ghế không đi qua điểm nhận nào (PC B5). Số của Pi tới trễ (PC B5).

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chỉ chặn lúc nhận việc (ROADMAP) | Không giết việc nào. Dễ hiểu. Giống ResourceQuota | Phần vượt có thể bằng tổng phần còn lại (ví dụ 20M token). Lượt của ghế và thư không qua điểm nhận |
| B. Chặn từng lượt (kiểu LiteLLM). tropero không đứng giữa model và provider, nên chỉ chặn được bằng cách không mở lượt mới (không giao thư, không giao lượt kế) | Phần vượt chỉ khoảng một lượt | Việc đang chạy dừng giữa chừng. Cần thêm trạng thái "treo vì trần". Số của Pi tới trễ |
| C. Hai ngưỡng: ngưỡng mềm (chỉ báo) và trần (chặn nhận việc), thêm một ngưỡng cứng tuỳ chọn (không mở lượt mới, không giết) | Phần vượt có chặn trên. Người chọn mức chặt | Thêm một khái niệm |
| D. Giết việc khi chạm trần (giống `memory.max` gọi OOM) | Không vượt | Mất việc. Trái với ROADMAP |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy C.**

1. **Đơn vị là token**, như D28. **Cửa sổ:** mọi gateway đã đọc đều có chu kỳ đặt lại (LiteLLM `budget_duration`, Portkey theo tuần hoặc tháng, Helicone `w=`). Một trần cộng dồn không có chu kỳ (PC C12 (a)) chỉ dùng được khi người tự nâng trần. Đây là lựa chọn của người làm thiết kế; nếu chọn trần cộng dồn thì ghi rõ trên mục inbox.
2. **Chặn ở mọi cửa nhận việc**: các điểm ở PC B5 và C12, cộng `start_coordinator`.
3. **Lỗi khi chạm trần** là một lỗi có kiểu `budget_ceiling`, không thử lại được, có `nextAction` là "chờ người nâng trần".
   - tropero không tự thử lại.
   - Lời dặn cho Lead và Manager nói rõ: không thử lại.
   - Bộ đếm lặp hiện có (`noteRepeat`, PC B1.3) bắt những lần model vẫn thử, để không thành bão thử lại.
4. **Một mục inbox duy nhất**, khử trùng theo `dedup_key` (g8). Ngưỡng mềm báo một lần.
5. **Nói trước phần vượt.** `tropero status` và mục inbox in ra "phần có thể vượt thêm": tổng phần còn lại của các trần đang mở. Người thấy con số này trước khi chọn có bật ngưỡng cứng hay không.
6. **Ngưỡng cứng tuỳ chọn**: không mở lượt mới cho bất kỳ phiên nào, kể cả ghế, và không giao thư. Việc không bị giết; nó treo cho tới khi người nâng trần hoặc dừng nó.
7. **Tính cả mức dùng của ghế**, gồm cả lượt sinh ra bởi thư, vì chúng không qua điểm nhận nào.
8. **Chỉ người nâng được trần.** Ô Chief × đổi trần là `never` (mục 3).

**Bỏ:**

- Trần bằng đô: D28 đã bác, và dữ liệu của nhà cung cấp trễ 8–12 giờ (AWS Budgets).
- Chặn trước dựa trên ước lượng của agent: tương quan ≤ 0,39 (arXiv:2604.22750).
- D, vì giết việc khi chạm trần trái với ROADMAP.

---

## 6. Chuẩn bị repo an toàn

Câu hỏi: `prepare_repository` clone hay init thế nào để không chạy mã của repo, không để lại trạng thái dở dang ở đích, và để người thấy đúng thứ sẽ được tải về?

### Nguồn

- [ĐO]: các lần thử với git 2.54.0 (Apple Git-157) và Node v26.13.0, chi tiết ở bảng dưới.
- Trang man `git-config` của git 2.54.0 cài trên máy (mục `protocol.allow`, `safe.directory`, `core.fsmonitor`, `core.sshCommand`, `transfer.bundleURI`, `credential.protectProtocol`, `includeIf`) [DOC]. Trang <https://git-scm.com/docs/git-config> bị cắt khi tải, nên dùng bản cài trên máy.
- oss-security, thông báo bản vá Git ngày 2026-11-11: <https://www.openwall.com/lists/oss-security/2026/11/11/10> [DOC].
- Các bài thông báo lỗ hổng Git trên blog GitHub [DOC]:
  - 2023-02-14: <https://blog.github.com/open-source/git/git-security-vulnerabilities-announced-3/>
  - 2025-01-14: <https://blog.github.com/open-source/git/git-security-vulnerabilities-announced-5/>
  - 2025-07-08: <https://blog.github.com/open-source/git/git-security-vulnerabilities-announced-6/>
- GHSA-8h77-4q3w-gfgv (CVE-2024-32002): <https://github.com/git/git/security/advisories/GHSA-8h77-4q3w-gfgv> [DOC].
- CISA KEV, bản JSON tải về: <https://www.cisa.gov/sites/default/files/feeds/known_exploited_vulnerabilities.json> [ĐO].
- Paseo 0.18.2: `node_modules/@getpaseo/server/dist/server/server/agent/providers/claude/agent.js`, dòng 56 và chỗ dùng ở dòng 3402 [SRC].
- Claude Code, trang permissions (bảng về thư mục chưa được tin): <https://code.claude.com/docs/en/permissions> [DOC].
- Đã có trong repo: g9 mục 4 (cấu hình chung chạy lệnh), PC A3 (Paseo clone qua thư mục tạm `.paseo-clone-*` với hạn 5 phút; bộ chạy `git` của tropero bỏ mọi biến `GIT_*`, đặt `GIT_TERMINAL_PROMPT=0`, hạn 60 giây), PC C3, D80.

### Ý chính

**Thử trực tiếp** [ĐO]. Repo nguồn được dựng sẵn với:

- `.githooks/post-checkout`;
- `.gitattributes` chứa `* filter=evil`;
- `.lfsconfig`;
- `.claude/settings.json`;
- `.gitmodules` trỏ tới một submodule qua `file://`.

| Thử | Kết quả |
| --- | --- |
| `git clone` thường | Không hook nào chạy; `.git/hooks` chỉ có file mẫu. `.git/config` không có khoá nào thêm. Filter `evil` chưa được cấu hình nên bị bỏ qua lặng lẽ. Submodule không được clone |
| `git clone --recurse-submodules`, chính sách mặc định | `fatal: transport 'file' not allowed`, mã thoát 1. **Checkout của repo ngoài vẫn nằm lại trên đĩa**, kể cả `.claude/settings.json` |
| Như trên, thêm `-c protocol.file.allow=always` | Mã thoát 0, submodule được clone |
| Clone một URL hỏng vào thư mục mới | Git tự xoá thư mục đó |
| Clone vào thư mục đã có file | Bị từ chối: `destination path … already exists and is not an empty directory` |
| `-c url.<khác>.insteadOf=https://example.com/`, rồi `git ls-remote --get-url` | In ra URL đã bị viết lại. URL Git thật sự dùng có thể khác URL người gõ, vì cấu hình của người dùng có thể viết lại nó |
| URL `ext::…` | `transport 'ext' not allowed` |
| Đặt `submodule.recurse=true` | Clone vẫn không đệ quy. Tài liệu ghi `clone` và `ls-files` không hỗ trợ khoá này |
| `git clone --no-checkout` | Chỉ có `.git`. `git ls-tree -r --name-only HEAD` liệt kê `.claude/settings.json`, `.gitattributes`, `.githooks/post-checkout`, `.gitmodules`, `.lfsconfig` mà không ghi file nào ra đĩa |
| Node `fs.renameSync(dir, đích)` khi đích là thư mục rỗng đã có | Thành công, và **thay luôn** thư mục rỗng đó |
| Như trên, khi đích có file | Lỗi `ENOTEMPTY` |
| `.lfsconfig` | Chưa đo được, vì git-lfs chưa cài |

**Cấu hình Git liên quan** (man `git-config`):

- `protocol.allow`: mặc định `http`, `https`, `git`, `ssh` là `always`; `ext` là `never`; các giao thức khác, kể cả `file`, là `user`. `user` nghĩa là bị chặn khi `GIT_PROTOCOL_FROM_USER=0`, mà Git đặt biến này cho các lệnh con như khởi tạo submodule đệ quy.
- `safe.directory` chỉ được đọc từ cấu hình được bảo vệ (system, global, dòng lệnh), không đọc từ repo.
- `core.fsmonitor` có thể là một lệnh hook (g9 mục 4).
- `core.sshCommand` chọn lệnh ssh.
- `transfer.bundleURI` mặc định là `false`.
- `credential.protectProtocol` chặn ký tự CR trong giao thức credential.
- `includeIf "gitdir:…"` áp cấu hình theo đường dẫn. Cấu hình global của người có thể tự áp vào thư mục đích.

**Các lỗ hổng clone đã biết.**

| CVE | Điều kiện | Bản vá, cách né |
| --- | --- | --- |
| CVE-2023-22490 | Tối ưu cho clone cục bộ làm lộ file ngoài repo | 2.39.2 |
| CVE-2024-32002 (CVSS 9.0) | Filesystem không phân biệt hoa thường, có symlink, và dùng `--recurse-submodules`: một hook chạy ngay trong lúc clone | 2.45.1 và các bản bảo trì. Né: `core.symlinks=false` |
| CVE-2024-50349, CVE-2024-52006 | Lộ thông tin đăng nhập qua URL dựng sẵn, và qua CR trong giao thức credential | 2.48.1. Né: không dùng credential helper khi clone URL không tin |
| CVE-2025-48384 | CR trong cấu hình làm hook của submodule chạy. Có trong danh mục KEV của CISA từ 2025-08-25 [ĐO] | 2.50.1. Né: không clone đệ quy repo không tin |
| CVE-2025-48385 | bundle-uri | 2.50.1. Né: `transfer.bundleURI=false` |
| CVE-2026-111760 | RCE khi clone đệ quy, chỉ khi dùng `--recurse-submodules` | 2.50.2, 2.51.3, 2.52.1, 2.53.1, 2.54.1, 2.55.1, 2.56.1. Mọi bản từ 2.27.0 bị ảnh hưởng |
| CVE-2026-113408 | Server độc dùng protocol v2 quảng cáo một unborn HEAD sai dạng, để một thao tác sau đó ghi ref ra ngoài thư mục `refs`. **Chỉ cần clone thường** | Như trên |
| CVE-2026-114467, -114469, -105437, -114466 | Các lỗi khác cùng đợt. `fast-import` nay đòi `--allow-unsafe-features` | Như trên. Thông báo khuyên nâng cấp |

**Mở agent trong repo vừa clone thì chạy cấu hình của repo.**

- Paseo [SRC]: `const CLAUDE_SETTING_SOURCES = ["user","project","local"]`, dùng khi tạo agent Claude.
- Claude Code [DOC]: khi `claude -p` hoặc SDK chạy ở một thư mục chưa từng được tin, và `settingSources` có `project`:
  - hook, khối `env` và các lệnh helper của repo đều được dùng;
  - server trong `.mcp.json` được kết nối mà không hỏi, kể cả khi người chưa duyệt chúng.

  Cách giảm: `--setting-sources user`, `--bare`, hoặc `disableAllHooks` qua `--settings`.

Vậy một lần `start_coordinator` trong repo vừa clone sẽ chạy `.claude/settings.json` của repo với quyền của người dùng. D80 điều khiển lớp agent của dự án và cổng chất lượng. Tôi chưa thấy chỗ nào cho thấy D80 điều khiển `settingSources` của Paseo. Pi xử lý cấu hình dự án thế nào: chưa xem.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. `git clone <url> <đích>` thẳng, rồi `workspaces.open` | Đơn giản | Ghi thẳng vào đích. URL bị viết lại không hiện ra. Clone đệ quy hỏng giữa chừng vẫn để lại checkout. Mở Manager ngay sẽ chạy cấu hình agent của repo |
| B. Clone cách ly: kiểm URL, `ls-remote` trước, clone `--no-checkout` vào một thư mục tạm trên cùng filesystem với cấu hình chặn, xem cây, checkout, rồi đổi tên mà không ghi đè. Không tự tin cậy repo | Đích không bao giờ ở trạng thái dở dang. Người thấy URL thật. Paseo cũng làm kiểu thư mục tạm (PC A3) | Nhiều bước. Phải truyền tường minh các biến môi trường mà bộ chạy `git` đang bỏ |
| C. Chạy clone trong sandbox hay container | Cách ly mạnh | Phụ thuộc nền tảng, vượt phạm vi G10 |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B.**

1. **Kiểm URL.** Chỉ nhận `https` và `ssh` (`ssh://` hay dạng `host:path`). Từ chối `ext::`, `fd::`, `file://` và mọi thứ bắt đầu bằng `-`. Gọi git với `--` trước các đối số vị trí.
2. **Xem trước bằng `GIT_TERMINAL_PROMPT=0 git ls-remote --symref <url> HEAD`**: lấy HEAD và nhánh mặc định. Dùng `ls-remote --get-url` để lấy URL đã qua `insteadOf`.
3. **Clone vào thư mục cách ly** dưới `TROPERO_HOME`, trên cùng filesystem với đích:
   - lệnh: `git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c transfer.bundleURI=false -c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always clone --no-checkout -- <url> <tạm>`;
   - môi trường: `GIT_LFS_SKIP_SMUDGE=1`, truyền tường minh, vì bộ chạy hiện bỏ mọi biến `GIT_*`;
   - có hạn giờ, và giết cả nhóm tiến trình khi hết hạn.
4. **Xem cây trước khi checkout.** Dùng `ls-tree -r --name-only HEAD` để tìm các file cấu hình host: `.claude/`, `.mcp.json`, `.gitmodules`, `.gitattributes` có `filter=`, `.lfsconfig`. Kết quả đi vào báo cáo của thao tác.
5. **Checkout trong thư mục tạm, rồi đổi tên sang đích mà không ghi đè.** Kiểm đích chưa tồn tại ngay trước khi đổi tên. Node `rename` thay luôn một thư mục rỗng [ĐO]. Có thể tạo đích bằng `mkdir` không đệ quy để giữ chỗ, rồi đổi tên vào bên trong.
6. **Hỏng ở bất kỳ bước nào thì xoá thư mục tạm.** Đích không bị chạm.
7. **Không clone đệ quy.** Submodule là một bước riêng, người làm sau khi đã tin repo.
8. **Không tự tin cậy repo** (trùng PC C3). Phần mới: `start_coordinator` trong một repo chưa tin phải bị từ chối, hoặc phải mở agent với `settingSources` không có `project`. Lệnh `tropero trust` in ra các file cấu hình agent tìm được ở bước 4.
9. **Sàn phiên bản Git.** `prepare_repository` (clone) từ chối chạy khi `git version` thấp hơn bản vá của nhánh tương ứng, trừ khi người cho qua bằng một cờ của CLI. Chuỗi phiên bản của Apple (`Apple Git-157`) không cho biết đã có bản vá ngược hay chưa; phải chọn giữa tin số phiên bản và cho người tự khai.
10. **Mục duyệt cho clone hiện:**
    - URL người gõ và URL thật;
    - host;
    - đích (đường dẫn tuyệt đối, và đã tồn tại hay chưa);
    - HEAD và nhánh mặc định;
    - kích thước: "chưa biết", vì `ls-remote` không cho;
    - ghi chú rằng các luật `includeIf gitdir` của người có thể áp vào đích.

    Init: chỉ vào một thư mục mới hoặc rỗng; thư mục đã có file thì từ chối. Phần còn lại theo PC A3 (commit đầu, danh tính Git).

**Bỏ:**

- `--recurse-submodules` mặc định: ba trong các CVE ở bảng trên cần nó, và khi hỏng nó vẫn để lại checkout.
- Tự tin cậy repo sau khi clone.
- Clone thẳng vào đích.
- Tin URL người gõ mà không qua `--get-url`.

---

## 7. Thang leo kết thúc ở tầng đỉnh

Câu hỏi: khi Chief là đỉnh của thang D19, nó làm được gì với một câu hỏi, câu hỏi tới người lúc nào, và người được nhắc bao nhiêu lần?

### Nguồn

- PagerDuty, Escalation Policies: <https://docs.pagerduty.com/incident-management/schedules/escalation-policies> [DOC].
- Park và cộng sự, "Generative Agent Simulations of 1,000 People", arXiv:2411.10109, <https://arxiv.org/abs/2411.10109> [BÀI] (tóm tắt).
- Bài MAC về việc agent nào nên hỏi lại người trong hệ nhiều agent, arXiv:2512.13154 [BÀI] (tóm tắt).
- Magentic-UI, phần người dùng giả lập (mục 1) [BÀI].
- Google SRE, "Being On-Call" (mục 2) [DOC].
- Anthropic, auto mode (mục 2) [DOC].
- Ancker 2017, Vance 2018 (mục 2) [BÀI].
- Mã: PC B2.1 (thang đi theo cạnh sở hữu), B6 (đỉnh thang hôm nay), C11 (các lựa chọn).

### Ý chính

**PagerDuty.**

- Một chính sách có tới 20 bậc.
- Hạn mỗi bậc mặc định 30 phút. Hạn tối thiểu là 1 phút khi bậc có một người nhận, 3 phút khi có nhiều người.
- Cả chính sách lặp lại được tối đa 9 lần. Sau lần cuối, sự cố vẫn gán cho người nhận cuối cùng và không gửi thông báo nữa.

orchestration-lessons đọc phần cuối này là "kiểu hỏng cần tránh". Trang tài liệu chỉ mô tả hành vi đó, không gọi nó là lỗi.

**Google SRE.** Lịch trực phụ là nơi việc rơi xuống khi người trực chính không trả lời. Mọi lần gọi người phải là việc người làm được gì đó.

**Auto mode.** Bộ phân loại tự xử lý, nhưng có trần: sau 3 lần từ chối liên tiếp hoặc 20 lần tổng cộng thì trả việc về người.

**Một agent đóng vai người thì đoán sai và làm lộ đáp án.**

- **Magentic-UI**, người dùng giả lập:
  - Khi người giả lập có thông tin riêng, kết quả tăng từ 30,3% lên 51,9%.
  - Agent xin giúp ở 10% số việc.
  - Ở 18% số việc, người giả lập đưa thẳng đáp án.
  - Ở 6% số việc vẫn có lộ đáp án, dù prompt đã được chỉnh.
  - Khi người giả lập là o4-mini, kết quả là 42,6%.
- **Park** (tóm tắt). Agent mô phỏng 1 052 người, đo bằng độ khớp với câu trả lời GSS:
  - chỉ dựa vào nhân khẩu học: 60,4%;
  - dựa vào buổi phỏng vấn 2 giờ: 69,4%;
  - kết hợp cả hai: 72,8%.

  Chính những người đó trả lời lại sau hai tuần thì khớp 79,5%. Có cả buổi phỏng vấn dài, agent vẫn kém sự nhất quán của chính người đó. Chief chỉ có sổ ý định, ít hơn nhiều.

**Chọn đúng agent để hỏi.** MAC (tóm tắt), trên MultiWOZ 2.4: quyết định agent nào hỏi lại người nâng tỉ lệ thành công từ 54,5% lên 62,3%, và giảm số lượt từ 6,53 xuống 4,86.

**Lặp lại làm giảm chú ý** (mục 2): Ancker 87,9%; Vance, người quen dần trong một tuần.

**tropero hôm nay** (PC B2.1, B6):

- Thang đi theo cạnh sở hữu, và ghế không nằm trên thang của nhau.
- Sau khi tới người, câu hỏi được báo lại mỗi 30 phút cho tới khi đóng.
- Mục duyệt chỉ báo người một lần.
- PC C11 (a) đề xuất leo qua Manager rồi Chief, cộng thêm 60 phút trước khi tới người.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chief là một bậc 30 phút như mọi bậc (ROADMAP; PC C11 (a)) | Đơn giản. Chief thúc được Manager | Mỗi bậc ghế thêm 30 phút. Chief không trả lời thay được (D19, D58), nên bậc này chỉ để thúc |
| B. Chief được báo song song, không thành một bậc chặn. Câu hỏi tới người theo đúng lịch D19 như khi không có Chief. Chief được thúc, hoặc trích nguyên văn lời người | Không thêm độ trễ. Chief vẫn có ích | Người và Chief cùng thấy một việc, nên phải khử trùng và ghi rõ ai đã làm gì |
| C. Chief tự suy ra câu trả lời thay người | Nhanh | Đoán sai và lộ đáp án (Magentic-UI 6%, Park). Trái D58 và intent-fidelity 10.2 |

### Đề xuất cho G10 (lấy / bỏ, vì sao)

**Lấy B, cộng một kiểu trả lời bằng trích dẫn có kiểm.**

1. **Chief nhận câu hỏi và cảnh báo cùng lúc** với bậc cuối dưới người, không thêm bậc thời gian nào. Đây là kiểu lịch trực phụ của SRE: Chief là nơi việc rơi xuống, chứ không phải một cửa phải qua.
2. **Chief làm được hai việc.**
   - Thúc cấp dưới trực tiếp của nó, như D19 bước (2).
   - Trả lời bằng cách trích nguyên văn lời người trong sổ ý định. tropero kiểm đoạn trích là chuỗi con của một mục `intent:N` thuộc đúng dự án hay cây đó. Câu trả lời được ghi "chief trả lời, trích intent:N", và người nhận một bản sao để biết. Người vẫn ghi đè được bằng `tropero answer`.
3. **Chief không bao giờ chạm vào:** câu hỏi loại `intent` (đi thẳng tới người, intent-fidelity 10.2), mục duyệt, trần chi phí, thao tác không đảo ngược được. Đây là các ô `never` của mục 3.
4. **Nhắc người có trần và giãn dần.** Mục vẫn nằm trong `tropero inbox` và trong dòng `needs you:` cho tới khi được xử lý. "Không bao giờ im" nên hiểu là "không bao giờ biến mất", không phải "không bao giờ ngừng gọi". Mỗi lần nhắc lại phải mang thông tin mới (đã chờ bao lâu, việc gì đang bị chặn), hoặc gộp vào một bản tổng hợp.
5. **Trần thúc của Chief**, theo kiểu auto mode: Chief thúc cùng một cấp dưới vài lần mà không có tiến triển thì ngừng thúc, và ghi việc đó vào mục của người.
6. **Câu hỏi còn mở ở ROADMAP mục 7** (ghế giám sát có cần kênh riêng để gọi người không): không cần kênh riêng. Câu hỏi của một ghế vào cùng hàng chờ với mọi thứ khác. Chief không có cấp trên, nên câu hỏi của nó vào thẳng hàng chờ của người (D19 bước (3)). Mức nghiêm trọng của mục: xem orchestrator-survey (Gas Town).

**Bỏ:**

- C, vì Chief suy ra câu trả lời thay người là đoán sai và lộ đáp án.
- Một bậc 30 phút cho mỗi tầng ghế, vì nó làm câu hỏi chậm thêm mà không thêm ai trả lời được.
- Lặp lại vô hạn cùng một câu chữ.

---

## Chỗ nguồn đi ngược kế hoạch

**Với ROADMAP:**

| # | Chỗ trong ROADMAP | Nguồn nói gì | Mục |
| --- | --- | --- | --- |
| a | D19 bước (3) và G10 "cùng lời nhắc không bao giờ im": nhắc người mỗi 30 phút, mãi mãi | PagerDuty lặp tối đa 9 lần rồi ngừng thông báo, và sự cố vẫn gán cho người. Ancker: cảnh báo lặp lại bị bỏ qua 87,9% sau lần bỏ qua đầu. Vance: người quen dần với cảnh báo giống hệt nhau. orchestration-lessons đọc PagerDuty mạnh hơn những gì trang tài liệu nói | 2, 7 |
| b | G10 "`stop_hierarchy` … luôn cần người xác nhận" | Người tự gõ lệnh thì lời xin thứ hai là thừa (Magentic-UI). Duyệt từ bên ngoài không giảm lỗi (DORA). `tropero stop` hôm nay đã không cần duyệt. Đề xuất: chỉ khi Chief xin mới cần duyệt | 2, 4 |
| c | G10 "Chief chỉ tác động lên cấp dưới trực tiếp", trong khi `stop_hierarchy all` dừng cả cháu | Hai điều này gỡ được nếu viết rõ: tropero thực hiện lệnh dừng mà người đã duyệt, Chief không tự chạm vào cháu. PC C8 cũng đòi ghi đây là ngoại lệ của D58 | 4 |
| d | G10 "chạm trần thì không mở thêm việc mới, việc đang chạy không bị giết" | Đúng mẫu ResourceQuota. Nhưng phần vượt bằng tổng phần còn lại của các trần nhiệm vụ (ví dụ 20M token), và lượt của ghế không đi qua cửa nhận nào. LiteLLM và AWS chặn từng yêu cầu. Phải nói trước phần vượt, hoặc thêm ngưỡng cứng | 5 |
| e | G10 không có hạng mục nào cho cấu hình agent nằm trong repo | Paseo nạp `settingSources` có `project`. Claude Code dùng hook, `env` và `.mcp.json` của thư mục chưa được tin khi chạy qua SDK. `start_coordinator` trong repo vừa clone sẽ chạy mã của repo. Gắn với D80 | 6 |
| f | `prepare_repository` dùng Git trên máy | Git 2.54.0 nằm trong vùng ảnh hưởng của đợt vá 2026-11, và có một lỗi chỉ cần clone thường. Cần một sàn phiên bản | 6 |
| g | G10 "Chief là đỉnh của thang leo (D19): câu hỏi … dừng ở Chief trước khi tới người" | "Dừng ở Chief" thêm 30 phút cho mỗi bậc ghế (PC B6). Chief không trả lời được (D58), và đoán ý người thì sai (Park) hoặc lộ đáp án (Magentic-UI). Đề xuất: Chief được báo song song, chỉ thúc hoặc trích nguyên văn | 7 |
| h | D73 "nội dung để người đọc do tropero dựng từ sự thật", cộng với `askApproval` ghi đè nội dung của mục đang mở | Terraform và OpenAI gắn duyệt với một vật cố định. Nội dung đổi dưới tay người thì cái người duyệt không phải cái được làm | 2 |

**Với các đề xuất của [g10-paseo-and-code.md](g10-paseo-and-code.md)** (không phải ROADMAP, nhưng người quyết nên thấy):

- **C9:** "lời nhắc lặp áp cho mọi mục duyệt". Nguồn ở mục 2 và 7 ủng hộ nhắc có trần và giãn dần, không lặp đều.
- **C11 (a):** leo qua Manager rồi Chief, thêm 60 phút trước khi tới người. Mục 7 đề xuất báo song song.
- **C8 (a):** từ chối khi tập nút đổi. Mục 4 đề xuất duyệt theo phạm vi và đóng cửa nhận việc trước khi đếm nút. Lý do: dừng là việc gấp, và dừng thêm một nút trong phạm vi vẫn đúng ý người.
- **C12 (a):** trần cộng dồn. Mọi gateway đã đọc đều có chu kỳ đặt lại. Trần cộng dồn dùng được, nhưng chỉ khi người tự nâng.

---

## Áp vào G10

| Hạng mục | Đề xuất | Mục |
| --- | --- | --- |
| Vai trò của Chief | Một bàn điều khiển. Mỗi tool có lệnh CLI tương ứng. Không thuật lại lời. Danh sách việc không bao giờ làm thành các ô `never` | 1 |
| `list_environment` | Bảng dựng từ sổ cái (cộng phần của Paseo theo PC C2), không qua lời kể của Chief | 1 |
| `prepare_repository` | Clone cách ly gồm kiểm URL, `ls-remote`, `--no-checkout` với cấu hình chặn, xem cây, đổi tên không ghi đè. Không đệ quy, không tự tin cậy, có sàn phiên bản Git | 6 |
| `start_coordinator` | Bị chặn bởi trần ở cửa nhận việc. Repo chưa tin thì từ chối, hoặc mở với `settingSources` không có `project` | 5, 6 |
| `open_workspace`, `rename_workspace`, `resume_manager` | Tên phải khác xa `prepare_repository`. Ủng hộ bỏ `resume_manager` (PC C7) | 3 |
| `stop_hierarchy` | Duyệt theo phạm vi + đích + thế hệ. Đóng cửa nhận việc trước, kể cả việc giao thư. Hạn chờ mỗi nút. Năm trạng thái báo cáo cộng cờ `not_in_preview`. Người gõ từ CLI thì không cần duyệt | 2, 4 |
| "Chief chỉ tác động lên cấp dưới trực tiếp" | Giữ cho tool của Chief. Ghi `stop_hierarchy` là thao tác của tropero sau khi người duyệt, một ngoại lệ có tên của D58 | 4 |
| Luồng duyệt chung | `subject` là dạng chuẩn của mọi tham số. Nội dung đóng băng. Thêm `expired` và `superseded`. Xét lại điều kiện lúc làm. Nhật ký thao tác khoá theo số mục. Từ chối là cuối cùng | 2 |
| Lời nhắc của luồng duyệt | Có trần và giãn dần. Mục không bao giờ biến mất khỏi inbox | 2, 7 |
| Bảng tool × vai | Ô `never` tường minh. Lỗi là cấm. Kiểm toàn bộ tích Descartes, cộng ca gọi tên lạ và ca gọi vào cháu. Ảnh chụp bảng | 3 |
| Chief là đỉnh thang | Được báo song song, không thêm bậc 30 phút. Chỉ thúc, hoặc trích nguyên văn có kiểm. Không chạm `intent`, mục duyệt, trần | 7 |
| Kênh để ghế gọi người (ROADMAP mục 7) | Không cần kênh riêng: câu hỏi của ghế vào cùng hàng chờ | 7 |
| Trần toàn môi trường | Đếm token, hai ngưỡng. Chặn ở mọi cửa nhận việc. Lỗi có kiểu, không thử lại. In ra phần có thể vượt. Tính cả lượt của ghế | 5 |
| Điều kiện "Chief dựng dự án từ số không" | Chạy hai lần, qua CLI và qua Chief. Repo vừa clone chưa được tin thì Manager không chạy cấu hình agent của repo | 1, 6 |
| Điều kiện "`stop_hierarchy all` … báo cáo từng nút" | Thêm: một ghế được mở trong lúc đang dừng cũng bị dừng, hoặc bị từ chối mở | 4 |

## Bỏ

- **Chief viết lời giao việc, hoặc tóm tắt lời của tầng dưới cho người**: bước thuật lại là chỗ hỏng đã đo được (LangChain).
- **Định tuyến bằng model kiểu `SelectorGroupChat`**: không tất định.
- **Agent Inspector kiểm mọi tin**: intent-fidelity mục 5 đã bác giám sát kiểu đọc mọi trace.
- **Duyệt theo loại, có hiệu lực dài hạn** (`always_approve`): một lần duyệt cũ cho phép thao tác mới.
- **LLM judge xếp mức rủi ro lúc chạy**: các loại thao tác là danh sách đóng, xếp sẵn được.
- **Coi mục hết hạn như đã duyệt**: im lặng không phải là duyệt.
- **Engine chính sách ngoài (OPA, Cedar)**: phụ thuộc thừa cho một bảng vài chục ô, và Cedar mở cửa khi policy lỗi.
- **Mô hình quyền chỉ cộng thêm kiểu RBAC**: không diễn đạt được `never`.
- **Dừng song song không theo thứ tự, hoặc giết nút không đọc lượt cuối**: để lại con mồ côi và mất kết quả.
- **Tự mở lại sau khi dừng**: dừng theo lệnh không phải khởi động lại kiểu Erlang.
- **Trần bằng đô**: D28, và dữ liệu nhà cung cấp trễ 8–12 giờ.
- **Chặn trước dựa trên ước lượng token của agent**: tương quan ≤ 0,39.
- **Giết việc khi chạm trần**: trái với ROADMAP.
- **`--recurse-submodules`, clone thẳng vào đích, tự tin cậy repo sau khi clone**: xem các CVE và phép đo ở mục 6.
- **Chief tự suy ra câu trả lời thay người**: đoán sai và lộ đáp án.
- **Mỗi tầng ghế là một bậc 30 phút của thang**: làm chậm mà không thêm ai trả lời được.
- **Nhắc lại vô hạn bằng cùng một câu chữ**: người quen dần và bỏ qua.

## Chưa xem

- Garcia-Molina và Salem, "Sagas" (PDF ở cornell.edu): bản quét ảnh, không dựng lại được chữ. Dùng trang Compensating Transaction của Azure thay thế.
- EUR-Lex, PSD2 RTS 2018/389, điều 5 (dynamic linking): trang trả về rỗng.
- Toàn văn Vance và cộng sự 2018 (MISQ): PDF trả 403; chỉ đọc tóm tắt trên AISeL.
- Toàn văn bài CHI 2015 về cảnh báo polymorphic: chưa mở.
- Parasuraman và Manzey 2010 về complacency và automation bias: chưa mở (intent-fidelity cũng ghi chưa đọc).
- AWS, "Exponential Backoff and Jitter": chỉ lấy được phần điều hướng, không có thân bài.
- LiteLLM, trang ngân sách theo user và key: trang rỗng rồi 404; đã đọc trang team budgets thay thế.
- Kubernetes RBAC, phần chống leo quyền: bị cắt khi tải.
- Claude Code hooks, phần điều khiển quyết định của `PreToolUse`: bị cắt. Phần thứ tự ưu tiên lấy từ trang permissions.
- Temporal, chi tiết validator của Update.
- Magentic-One và Magentic-UI, phần sau khoảng ký tự 100 000, gồm prompt của judge ở phụ lục B của Magentic-UI.
- Blog GitHub về đợt vá Git tháng 11/2026 (`git-security-vulnerabilities-announced-7`): chuyển hướng không được theo. Đã dùng thông báo trên oss-security thay thế.
- Apple Git-157 có vá ngược các lỗi tháng 11/2026 hay không: không tìm được nguồn.
- Hành vi của git-lfs với `.lfsconfig` của repo: git-lfs chưa cài, nên chưa đo.
- Pi xử lý cấu hình dự án (tương đương `.claude/`, `.mcp.json`) thế nào: chưa xem.
- Archive của Paseo làm gì với file và worktree: chưa đo (g9 và PC D5 cũng ghi cần đo).
- Toàn văn "On the Resilience of LLM-Based Multi-Agent Collaboration with Faulty Agents": chỉ đọc tóm tắt, nên chưa biết 10,5% và 23,7% thuộc cấu trúc nào.
- Toàn văn RAG-MCP, "Less is More", Relign, CaMeL, Park, MAC, arXiv:2604.22750, "Tokenomics" và bài Cedar: chỉ đọc tóm tắt.
