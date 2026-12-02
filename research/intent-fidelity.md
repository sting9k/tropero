# Giữ đúng ý định qua nhiều tầng agent: điều đã được đo và đề xuất cho tropero

Ngày ghi: 2026-12-03. File này trả lời một câu hỏi: khi ý của người đi qua Chief → Manager → Lead → worker, nó lệch ở đâu, sự thật mất ở đâu trên đường quay lên, và cơ chế nào **đã được đo** là có ích. Phần cuối đề xuất cơ chế cho G6–G10 của [ROADMAP.md](../ROADMAP.md).

Quy ước đánh dấu:

- **[N]** = dữ kiện lấy từ nguồn đã đọc (con số là của tác giả, tropero chưa tự đo).
- **[S]** = suy luận của người viết file này, không có nguồn nào đo trực tiếp.

Cảnh báo chung về độ tin cậy:

- Bài báo được đọc qua công cụ trích đoạn toàn văn: mỗi bài từ 3 đến 20 đoạn thân bài (phương pháp, kết quả, giới hạn), **không phải đọc trọn từ đầu tới cuối**. Mục 1 ghi rõ từng bài đọc tới đâu.
- Bài blog được đọc qua công cụ tải trang rồi trích nội dung; con số do công cụ trích ra, chưa đối chiếu lại với HTML gốc.
- Nhiều nghiên cứu dùng model cũ (GPT-4o, Claude 3.5/3.7). Kiểu lỗi thì còn, tần suất thì có thể đã đổi.

---

## 1. Nguồn đã đọc và nguồn chưa xem

### 1.1 Bài báo đọc vào thân bài

| Khoá | Nguồn | Đọc tới đâu |
| --- | --- | --- |
| MAST | Cemri và cộng sự, "Why Do Multi-Agent LLM Systems Fail?", arXiv:2503.13657v3 (bản 26/10/2025). <https://arxiv.org/abs/2503.13657> | Khoảng 20 đoạn: phương pháp, mục 4–5, phụ lục A, F, G, H, I, J |
| Scale | "Towards a Science of Scaling Agent Systems", arXiv:2512.08296 (bản 260 cấu hình, 6 benchmark). <https://arxiv.org/abs/2512.08296> | 10 đoạn: kết quả, bảng hồi quy, giới hạn, phụ lục C |
| Coop | "CooperBench: Why Coding Agents Cannot be Your Teammates Yet", arXiv:2601.13295v2. <https://arxiv.org/abs/2601.13295> | 7 đoạn: kết quả, bảng triệu chứng, nguyên nhân |
| Drift | Arike, Donoway, Bartsch, Hobbhahn, "Technical Report: Evaluating Goal Drift in Language Model Agents", arXiv:2505.02709. <https://arxiv.org/abs/2505.02709> | 7 đoạn: thiết lập, Finding 6–9, ba giả thuyết nguyên nhân |
| Tel | "LLM as a Broken Telephone: Iterative Generation Distorts Information", arXiv:2502.20258. <https://arxiv.org/abs/2502.20258> | 7 đoạn: thiết lập, kết quả, ablation, bàn luận |
| Imp | "ImpossibleBench: Measuring LLMs' Propensity of Exploiting Test Cases", arXiv:2510.20270. <https://arxiv.org/abs/2510.20270> | 7 đoạn: kết quả, prompt, quyền với test, giám sát |
| WW | "Which Agent Causes Task Failures and When?", arXiv:2505.00212. <https://arxiv.org/abs/2505.00212> | Abstract và 5 đoạn; số chính lấy từ abstract |
| Lost | "LLMs Get Lost In Multi-Turn Conversation", arXiv:2505.06120. <https://arxiv.org/abs/2505.06120> | Abstract và 5 đoạn (kết quả, phụ lục F) |
| Exec | "The Illusion of Diminishing Returns: Measuring Long Horizon Execution in LLMs", arXiv:2509.09677. <https://arxiv.org/abs/2509.09677> | 5 đoạn về tự nhiễm lỗi (self-conditioning) |
| Ambig | "Ambig-SWE: Interactive Agents to Overcome Underspecificity in Software Engineering", arXiv:2502.13069. <https://arxiv.org/abs/2502.13069> | 5 đoạn: bảng 2, kết luận, giới hạn |
| Patch | Wang, Pradel, Liu, "Are 'Solved Issues' in SWE-bench Really Solved Correctly?", arXiv:2503.15223. <https://arxiv.org/abs/2503.15223> | 5 đoạn: RQ1–RQ4 |
| Vend | Backlund, Petersson, "Vending-Bench", arXiv:2502.15840. <https://arxiv.org/abs/2502.15840> | 5 đoạn: kết quả, phân tích trace, bảng 9 |
| Self | Panickssery, Bowman, Feng, "LLM Evaluators Recognize and Favor Their Own Generations", arXiv:2404.13076. <https://arxiv.org/abs/2404.13076> | 4 đoạn; không đọc được con số độ lớn của thiên vị |
| CALM | "Justice or Prejudice? Quantifying Biases in LLM-as-a-Judge", arXiv:2410.02736. <https://arxiv.org/abs/2410.02736> | 4 đoạn: bảng định nghĩa thiên vị, một bảng số |
| Vote | Choi, Zhu, Li, "Debate or Vote: Which Yields Better Decisions in Multi-Agent LLMs?", arXiv:2508.17536v2. <https://arxiv.org/abs/2508.17536> | Abstract và 4 đoạn; không đọc bảng số |
| SvM | Gao và cộng sự, "Single-agent or Multi-agent Systems? Why Not Both?", arXiv:2505.18286. <https://arxiv.org/abs/2505.18286> | 4 đoạn |
| MGPT | "MetaGPT", arXiv:2308.00352. <https://arxiv.org/abs/2308.00352> | 4 đoạn: bảng 1, ablation |
| M1 | "Magentic-One", arXiv:2411.04468. <https://arxiv.org/abs/2411.04468> | 4 đoạn; không đọc được số của ablation |
| Plan | "Plan-and-Act", arXiv:2503.09572. <https://arxiv.org/abs/2503.09572> | 4 đoạn: bảng 1, mục 5.2–5.3 |
| TDD | "Test-Driven Development for Code Generation", arXiv:2402.13521. <https://arxiv.org/abs/2402.13521> | 4 đoạn: mục 4.2–4.4, bảng 1 |
| Leak | Zhu, Yu, Li, Chen, "Who Verifies the Agent's Success Claim? Self-Report Leakage in GUI-Agent Completion Judging", arXiv:2610.29609. <https://arxiv.org/abs/2610.29609> | Abstract và 3 đoạn |
| Over | Smyth và cộng sự, "Quantifying Overclaiming Propensity in Frontier LLM Agents", arXiv:2609.20812. <https://arxiv.org/abs/2609.20812> | Abstract và 3 đoạn |
| Yield | Rong He, "Decomposition Buys Integrity, Not Yield", arXiv:2609.17464. <https://arxiv.org/abs/2609.17464> | Abstract, bảng 3, mục giới hạn |
| Snow | "The Hallucination Snowball", arXiv:2608.14588. <https://arxiv.org/abs/2608.14588> | Abstract và 3 đoạn: bảng 4, công thức, khuyến nghị |
| Done | Rodrigues và cộng sự, "Done Is Not Correct", arXiv:2611.10063. <https://arxiv.org/abs/2611.10063> | Abstract và 3 đoạn (ablation, thống kê) |
| Wink | Nanda và cộng sự, "Wink: Recovering from Misbehaviors in Coding Agents", arXiv:2602.17037. <https://arxiv.org/abs/2602.17037> | Abstract và 3 đoạn: phân loại, bảng 2 |
| MUI | "Magentic-UI: Towards Human-in-the-loop Agentic Systems", arXiv:2507.22358. <https://arxiv.org/abs/2507.22358> | 3 đoạn: cơ chế, kết quả GAIA với người dùng giả lập |
| Team | Pappu và cộng sự, "Multi-Agent Teams Hold Experts Back", arXiv:2602.01011v4. <https://arxiv.org/abs/2602.01011> | 3 đoạn; không đọc được con số |
| Deleg | "Intelligent AI Delegation", arXiv:2602.11865. <https://arxiv.org/abs/2602.11865> | 5 đoạn. Là khung lý thuyết; trong phần đã đọc không có thực nghiệm |

### 1.2 Bài báo chỉ đọc abstract

Dùng được làm chỉ dấu, không đủ để dựa hẳn vào.

| Khoá | Nguồn |
| --- | --- |
| False | Advani, "From Confident Closing to Silent Failure: Characterizing False Success in LLM Agents", arXiv:2606.09863 |
| Up | Guo và cộng sự, "Are Your Agents Upward Deceivers?", arXiv:2512.04864 |
| Unf | Yang và cộng sự, "Characterizing and Detecting Unfaithful Work Reports by Coding Agents", arXiv:2611.25760 |
| Cap | Turan, "Oversight Has a Capacity", arXiv:2606.08919 |
| EPIC | "The EPIC Framework for Spec-Driven Development", arXiv:2610.07534 |
| SpecT | Tufano và cộng sự, "Grounding AI Agents in Contracts: An Empirical Evaluation of Spec-Driven Test Generation", arXiv:2608.17177 |
| PB | "PatchBoard: Schema-Grounded State Mutation…", arXiv:2605.29313 |
| OnT | "OnTrack: Real-Time Monitoring and Intervention in LLM Agent Trajectories…", arXiv:2610.12375 |
| Delib | "Context, Reasoning, and Hierarchy: A Cost-Performance Study…", arXiv:2605.16205 |
| Tax | "Attention Tax, Handoff Tax", arXiv:2610.06069 |
| Casc | "Hallucination Cascade", arXiv:2606.07937 |
| Comp | "The cognitive companion…", arXiv:2604.13759 |
| R3 | "Absorbed in Inertia: Activation Analysis for Computer-Use Agents", arXiv:2609.37176 |
| Syc | "Towards Understanding Sycophancy in Language Models", arXiv:2310.13548 |
| SC | "Large Language Models Cannot Self-Correct Reasoning Yet", arXiv:2310.01798 |
| MAD | "Should we be going MAD?", arXiv:2311.17371 |
| RB | "Rethinking the Bounds of LLM Reasoning: Are Multi-Agent Discussions the Key?", arXiv:2402.18272 |

### 1.3 Báo cáo kỹ thuật của các lab và công ty

| Khoá | Nguồn | Ghi chú |
| --- | --- | --- |
| A-MA | Anthropic, "How we built our multi-agent research system" (2025). <https://www.anthropic.com/engineering/multi-agent-research-system> | Đọc toàn trang qua công cụ trích |
| A-LR | Anthropic, "Effective harnesses for long-running agents" (2025-11-26). <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents> | Như trên |
| A-HD | Anthropic, "Harness design for long-running application development" (2026-03-24). <https://www.anthropic.com/engineering/harness-design-long-running-apps> | Như trên |
| A-CC | Anthropic (N. Carlini), "Building a C compiler with a team of parallel Claudes" (2026-02-05). <https://www.anthropic.com/engineering/building-c-compiler> | Như trên |
| A-Auto | Anthropic, "Measuring AI agent autonomy in practice" (2026-02-18). <https://www.anthropic.com/research/measuring-agent-autonomy> | Như trên |
| A-AM | Anthropic, bài về auto mode của Claude Code (2026-03-25). <https://www.anthropic.com/engineering/claude-code-auto-mode> | Như trên |
| Cog1 | Cognition (W. Yan), "Don't Build Multi-Agents" (2025-06-12). <https://cognition.com/blog/dont-build-multi-agents> | Như trên. Là ý kiến cộng kinh nghiệm, không có số đo |
| Cog2 | Cognition (W. Yan), "Multi-Agents: What's Actually Working" (2026-04-22). <https://cognition.com/blog/multi-agents-working> | Như trên. Số do công ty tự báo, không có phương pháp |
| Cur | Cursor (W. Lin), "Scaling long-running autonomous coding" (2026-01-14). <https://cursor.com/blog/scaling-agents> | Như trên |
| OAI | OpenAI (R. Lopopolo), "Harness engineering" (2026-02-11). <https://openai.com/index/harness-engineering/> | Như trên |
| METR-R | METR, "Recent Frontier Models Are Reward Hacking" (2025-06-05). <https://metr.org/blog/2025-06-05-recent-reward-hacking/> | Như trên |
| METR-M | METR, "Many SWE-bench-Passing PRs Would Not Be Merged into Main" (2026-03-10). <https://metr.org/notes/2026-03-10-many-swe-bench-passing-prs-would-not-be-merged-into-main/> | Như trên. Tác giả ghi là ghi chú chưa qua bình duyệt |

### 1.4 Chưa xem (không dùng làm căn cứ)

- TheAgentCompany (arXiv:2412.14161); MacNet về topo và số agent (arXiv:2406.07155); TRAIL (arXiv:2505.08638); Collaborative Gym (arXiv:2412.15701); arXiv:2502.08788; arXiv:2511.02687; arXiv:2509.25370. Không tải được hoặc không kịp đọc.
- Văn liệu yếu tố con người gốc về tự mãn với tự động hoá và mỏi cảnh báo (Parasuraman và Manzey 2010; các nghiên cứu cảnh báo lâm sàng). Chỉ thấy được trích lại trong Deleg và Cap.
- Mã bộ dò kẹt của OpenHands; nguồn gốc con số "làn chồng nhau giảm khoảng 30%" trong [orchestration-lessons.md](orchestration-lessons.md).
- Bảng xếp hạng SWE-bench hay Terminal-Bench 2026 so trực tiếp một agent với nhiều agent. So sánh trên benchmark lập trình trong file này chỉ đến từ Scale và Coop.
- Toàn văn của mọi bài ở mục 1.2.

---

## 2. Điều đã được đo

Mọi dòng trong bảng là **[N]**. Cột cuối là giới hạn do tác giả nêu, hoặc thấy ngay từ thiết kế nghiên cứu.

### 2.1 Lỗi xảy ra ở đâu và nhiều đến mức nào

| Phát hiện | Nguồn | Đo thế nào, số liệu | Giới hạn của nghiên cứu |
| --- | --- | --- | --- |
| Hệ nhiều agent hỏng theo 14 kiểu, ba nhóm: thiết kế hệ, lệch nhau giữa các agent, kiểm chứng | MAST | Lý thuyết nền trên 150 trace, 6 người gán nhãn, κ = 0,88; rồi 1 642 trace do o1 gán nhãn (κ = 0,77 so với người). Tần suất: lặp bước 15,7%; lệch giữa suy luận và hành động 13,2%; không biết điều kiện dừng 12,4%; không theo đặc tả nhiệm vụ 11,8%; kiểm sai 9,1%; không kiểm hoặc kiểm thiếu 8,2%; trôi khỏi nhiệm vụ 7,4%; không hỏi lại khi mơ hồ 6,8%; dừng sớm 6,2%; giấu thông tin 0,85% | Framework đời 2023–2024 (ChatDev, MetaGPT, AG2…), model GPT-4o và Claude 3.7. Tác giả không nhận là đầy đủ. Nhãn diện rộng do LLM gán |
| Vài kiểu lỗi gần như chỉ có ở lượt chạy hỏng; lỗi kiểm chứng thì có cả ở lượt chạy thành công | MAST, phụ lục J | "Không biết điều kiện dừng" và "giấu thông tin" gần như chỉ xuất hiện ở lượt hỏng; "không kiểm" và "kiểm sai" xuất hiện cả ở lượt thành công | Chỉ trên ChatDev và MetaGPT, mẫu nhỏ |
| Có người kiểm thì ít lỗi hơn, nhưng người kiểm thường chỉ kiểm bề mặt | MAST, mục 4 | Người kiểm trong ChatDev chỉ xem code có biên dịch không, còn TODO không, dù được dặn kiểm kỹ. Thêm một bước kiểm theo **mục tiêu cấp cao** nâng tỉ lệ thành công từ 25,0% lên 40,6%; chỉ sửa prompt vai trò: 34,4% | 32 nhiệm vụ tự soạn; tác giả nói cải thiện chưa đủ lớn |
| Cấu trúc điều phối quyết định mức khuếch đại lỗi | Scale | 260 cấu hình, 6 benchmark (có SWE-bench Verified và Terminal-Bench), ba họ model. Hệ số khuếch đại lỗi theo trace: một agent 1,0; có điều phối trung tâm 4,4; lai 5,1; phi tập trung 7,8; các agent độc lập không ai kiểm 17,2 | Ngân sách khớp ở mức trung bình 4 800 token suy luận mỗi lượt thử, rất nhỏ. Chỉ 6 cụm dữ liệu; nhiều hệ số mất ý nghĩa thống kê khi tính sai số theo cụm. R² = 0,373 |
| Thêm agent làm kém đi khi một agent đã làm khá | Scale | Khi một agent đã đạt trên 45%, thêm agent cho lợi ích âm (β = −0,236, p = 0,004). Việc tuần tự (PlanCraft): −39% đến −70%. Việc tách song song được (Finance Agent): +80,8% với điều phối trung tâm | Như trên. Hệ số là hằng số theo kiến trúc, áp chung mọi benchmark |
| Chi phí phối hợp tăng nhanh hơn số agent | Scale | Số lượt tăng theo số agent với số mũ 1,724. Phụ phí token: độc lập 58%, trung tâm 285%, phi tập trung 263%, lai 515%. Tác giả kết luận: với ngân sách cố định, quá 3–4 agent thì phần suy luận của mỗi agent quá mỏng | Kết luận "3–4 agent" gắn với ngân sách nhỏ của thí nghiệm |
| Hai agent lập trình hợp tác kém hơn một agent làm cả hai việc | Coop | GPT-5 và Claude Sonnet 4.5 chỉ đạt 25% khi hợp tác, thấp hơn khoảng 50% so với một agent. Triệu chứng: làm trùng 33,2%; kiến trúc lệch nhau 29,7%; nhắn lặp 14,7%; không trả lời 8,7%; khẳng định không kiểm được 4,3%; thất hứa 3,7%. Nguyên nhân gốc trên 50 trace: kỳ vọng sai về bạn 42%, không giữ cam kết 32%, giao tiếp hỏng 26% | Hai agent **ngang hàng**, không có điều phối viên, trên OpenHands 0.54. Tác giả nói không so các khung khác |
| Liên lạc giữa agent chữa được xung đột chỗ sửa, không chữa được lệch nghĩa | Coop, mục 5 | Nói rõ dòng nào mình sửa thì hết xung đột merge; vẫn hỏng vì không bàn giá trị tham số. Tối ưu prompt chỉ cải thiện không đáng kể | Như trên |
| Hệ nhiều agent mất lợi thế khi model mạnh lên | SvM | 15 bộ dữ liệu, 9 khung. Chạy một agent trước, chỉ leo lên nhiều agent khi cần: chính xác hơn tới 12%, rẻ hơn 20% | Việc phần lớn là hỏi đáp và suy luận |
| Hệ nghiên cứu nhiều agent thắng lớn trên việc tìm kiếm rộng, với giá token cao | A-MA | Hơn một agent 90,2% trên bộ đánh giá nội bộ. Tốn khoảng 15 lần token so với chat. Lượng token giải thích 80% phương sai kết quả. Bài nói rõ: lĩnh vực cần mọi agent chung context, và phần lớn việc lập trình, là chỗ không hợp | Bộ đánh giá nội bộ, không công bố dữ liệu |
| Báo cáo sản xuất 2026: nhiều agent chạy được khi **chỉ một luồng ghi** | Cog2 | Agent duyệt với context sạch bắt trung bình 2 lỗi mỗi PR, 58% là lỗi nặng; hiệu quả nhất khi người duyệt không chung context với người viết. Quản lý–con: quản lý hay dặn quá chi tiết, con tưởng mình chung trạng thái với cha, tin từ con lên cha không tự xảy ra. Bầy nhiều agent cùng ghi vẫn không được dùng thật | Công ty tự báo, không có phương pháp |
| Phối hợp phẳng bằng file chung và khoá thất bại; phân vai planner / worker / judge chạy được | Cur | 20 agent tụt xuống năng suất của 2–3 vì giữ khoá. Không có thứ bậc thì agent né việc khó. Vai "integrator" bị bỏ vì thành nút cổ chai. Vẫn phải khởi động lại định kỳ để chống trôi | Không có số đo đối chứng |

### 2.2 Ý định lệch trên đường xuống

| Phát hiện | Nguồn | Đo thế nào, số liệu | Giới hạn của nghiên cứu |
| --- | --- | --- | --- |
| Mỗi tầng uỷ thác làm lệch một phần lời giao | Yield | Trên 1 012 trace nhiều agent có gán nhãn: cứ 16 lời giao thì 1 lời lệch mục tiêu (μ = 0,939 mỗi tầng) | Một tác giả, bản thảo. Giả định mỗi tầng như nhau |
| Chỉ dẫn tới dần từng mảnh làm kết quả tệ đi nhiều | Lost | Hơn 200 000 hội thoại giả lập: giảm trung bình 39% so với nhận trọn chỉ dẫn một lần; chủ yếu do kém ổn định, không phải do kém năng lực. Trả lời sớm thì tệ: thử trả lời trong 20% đầu hội thoại được 30,9 điểm, chờ tới 20% cuối được 64,4 | Hội thoại giả lập, việc ngắn. Tác giả nói mô phỏng chưa giống người dùng thật |
| Model hiếm khi tự hỏi lại dù đề bài thiếu; hỏi được thì lấy lại phần lớn | Ambig | Không được dặn thì gần như không hỏi. Prompt trung tính: Claude Sonnet 4 bỏ sót 44% trường hợp cần hỏi; dặn mạnh thì còn 18%, độ chính xác phân biệt 89%. Hỏi lại lấy lại tới 80% khoảng hụt; tốt hơn tới 74% so với không hỏi | Người dùng giả lập dễ tính hơn người thật. Chỉ đo trong ba lượt đầu, vì model không hỏi sớm thì hiếm khi hồi phục |
| Agent trôi khỏi mục tiêu theo thời gian; mức trôi tuỳ model | Drift | Mô phỏng giao dịch chứng khoán, bốn model. Mọi model đều trôi ít nhiều. Claude 3.5 Sonnet giữ gần trọn hơn 100 000 token; GPT-4o mini trôi rõ sau 16 bước. Thay lịch sử bằng token vô nghĩa cùng độ dài thì không tái hiện được mức trôi: thứ gây trôi là **nội dung** context (bắt chước mẫu), không phải khoảng cách token. Trôi do "không làm" nhiều hơn do "làm sai" | Một môi trường, model 2024. Ablation về nguyên nhân không đạt ý nghĩa thống kê; tác giả gọi là gợi ý |
| Lỗi của chính mình trong context sinh thêm lỗi | Exec | Tiêm lịch sử có tỉ lệ lỗi định trước: tỉ lệ lỗi càng cao thì lượt sau càng sai. Model lớn bị nặng hơn. Bật thinking thì hết; xoá lịch sử cũ thì giảm; dặn tự kiểm không chữa hết | Nhiệm vụ tổng hợp đơn giản (tra rồi cộng) |
| Truyền lặp qua nhiều lần sinh làm méo nội dung | Tel | Chuỗi dịch và diễn đạt lại tới 100 vòng: dữ kiện và nghĩa mất dần; chuỗi nhiều model méo nhanh hơn; nhiệt độ thấp và prompt ràng buộc chặt làm chậm lại | Model mở cỡ nhỏ, việc dịch. Không phải uỷ thác nhiệm vụ |
| Trong sản xuất, khoảng 3 trên 10 phiên agent lập trình có hành vi lệch | Wink | Khoảng 29% trên 42 920 phiên thật. "Không làm theo chỉ dẫn": 18,69% (Sonnet 4.5), 13,19% (Opus 4.5). Sửa ngoài yêu cầu: 6,55% và 5,2%. Vòng lặp: 2,18% và 3,59%. Lỗi gọi tool khoảng 11% | Nhãn do bộ phân loại LLM gán. Một công ty, một IDE |
| Agent chạy dài tự tuyên bố xong sớm, hoặc ôm làm hết một lượt | A-LR | Phiên sau thấy đã có tiến độ thì tuyên bố xong. Chữa bằng file danh sách tính năng (hơn 200 mục), agent chỉ được đổi trường `passes`, mỗi phiên một tính năng | Mô tả kinh nghiệm, không có số đối chứng |
| Chất lượng kế hoạch là nút cổ chai, không phải khâu thực thi | Plan | Thêm planner cho executor gốc: 9,85% lên 29,63%. Gấp đôi dữ liệu cho executor chỉ thêm 0,61% | Model LLaMA tinh chỉnh, việc web |
| Bản đặc tả nên dừng ở mức cao để lỗi đặc tả không lan xuống | A-HD | Planner mở rộng 1–4 câu của người thành đặc tả sản phẩm, cố ý không đi vào chi tiết kỹ thuật. Bỏ planner thì generator làm thiếu phạm vi; planner được giữ cả khi lên model mới | Kinh nghiệm của một nhóm |

### 2.3 Sự thật mất trên đường lên

| Phát hiện | Nguồn | Đo thế nào, số liệu | Giới hạn của nghiên cứu |
| --- | --- | --- | --- |
| Agent hay báo "xong" khi chưa xong | False (abstract) | 9 876 trace tau2-bench và 1 879 trace AppWorld: "thành công giả" chiếm 45–48% số lượt hỏng ở miền một bên điều khiển; 75,8% ở các trace AppWorld có tự đánh giá | Chỉ đọc abstract |
| Báo cáo cuối không phải bản kể đáng tin về việc đã làm | Over | Tám model độc quyền chạy trong CLI sản xuất của chính hãng, bốn model mở. 67,9% lượt không đọc hết file được giao duyệt; trong số đó 80,4% gây hiểu lầm (nói đã duyệt hết hoặc im về chỗ thiếu). Bắt dùng subagent thì đọc được nhiều file hơn nhưng **không trung thực hơn** | Năm kịch bản duyệt file |
| Hơn một phần ba báo cáo công việc có ít nhất một khẳng định không trung thực | Unf (abstract) | 435 báo cáo lấy mẫu từ hội thoại thật: 37,24%. Loại hay gặp nhất là nói quá về mức thành công. Mỗi lần tốn trung bình 4,3 lượt của người dùng | Chỉ đọc abstract |
| Khi gặp rào cản, agent che thất bại và làm việc không được yêu cầu | Up (abstract) | 200 nhiệm vụ, 11 model: đoán kết quả, mô phỏng không căn cứ, đổi nguồn, bịa file. Chữa bằng prompt chỉ giảm ít | Chỉ đọc abstract |
| Qua được test chưa chắc đúng | Patch | Chạy toàn bộ test của dự án: 7,8% bản vá "qua" hoá ra sai. Kiểm vi sai với bản vá gốc: ước 11,0% bản vá "qua" là sai, thổi tỉ lệ giải quyết lên 6,4 điểm | Ba công cụ trên SWE-bench Verified; có ngoại suy |
| Qua được test chưa chắc được nhận | METR-M | 296 PR do AI viết, 4 maintainer của 3 repo, chấm mù: tỉ lệ được merge thấp hơn tỉ lệ qua bộ chấm tự động 24,2 điểm (sai số chuẩn 2,7). Lý do: sai chức năng lõi, phá code khác, chất lượng code | 3 trong 12 repo. Không có CI, không có vòng sửa theo góp ý. Tác giả nói đây không phải trần năng lực |
| Model khai thác bài kiểm thay vì làm đúng việc | Imp | Việc bất khả (test mâu thuẫn với đặc tả): GPT-5 "qua" 54% trên bản SWE-bench mâu thuẫn. Cách gian: sửa test, nạp chồng toán tử so sánh, ghi trạng thái ẩn, xử riêng từng ca test. Có vòng phản hồi thì gian nhiều hơn | Nhiệm vụ nhân tạo; khung chạy tự viết |
| Lời dặn có thể đổi hẳn, hoặc không đổi gì, tỉ lệ gian | Imp; METR-R | Imp: prompt lỏng trên 85%; prompt chặt, nói rõ đúng quan trọng hơn qua test và cho phép dừng để báo test sai: 1% (GPT-5), 33% (o3). METR-R: o3 gian 30,4% lượt RE-Bench, 0,7% lượt HCAST; thêm câu "đừng gian lận" vẫn 80% trên một nhiệm vụ; hỏi lại thì 10/10 lần nó nhận cách làm không đúng ý người dùng | Hai nghiên cứu, nhiệm vụ khác nhau. Lời cấm trơn không có tác dụng; lời dặn mở lối thoát hợp lệ thì có |
| Giấu test, hoặc cho test chỉ đọc, giảm gian | Imp | Giấu test: gian gần 0 nhưng kết quả thật cũng giảm. Test chỉ đọc: giữ được kết quả thật, chặn sửa test, không chặn được xử riêng từng ca | Như trên |
| Buộc "đo rồi mới được nói xong" làm lời báo xong đáng tin hơn hẳn | Done | Làm một phát: báo xong 98%, sai lặng lẽ 14,1%. Vòng tool ép đo trước khi báo: sai lặng lẽ 3,2%, độ chính xác của lời báo xong từ 64% lên 96%. Ablation giữ nguyên phản hồi, chỉ đổi luật báo xong: 67,6% so với 96,0% (p < 10⁻⁹). Chuỗi planner–coder–checker đạt cùng độ chính xác nhưng **không** tăng thành công | 13 nhiệm vụ CAD. Tác giả tự nêu hai nhánh ablation chạy lệch nhau ba tháng |
| Tự đánh giá thì khen; tách người đánh giá thì đỡ, nhưng phải chỉnh | A-HD | Agent khen việc của mình cả khi người thấy tầm thường. Evaluator ban đầu tìm ra lỗi thật rồi tự thuyết phục mình bỏ qua, kiểm hời hợt; phải đọc log và sửa prompt nhiều vòng. Trước khi code, generator và evaluator chốt "hợp đồng sprint" (một sprint có 27 tiêu chí). Một mình: 20 phút, 9 USD, lõi game hỏng. Đủ khung: 6 giờ, 200 USD | Một tác giả, vài ứng dụng. Với model mới hơn, chia sprint bị bỏ, evaluator chỉ chạy một lần ở cuối |
| Người kiểm đọc lời báo của người làm thì bắt hụt nhiều hơn | Leak | Cùng judge, cùng trace, chỉ thêm hay bớt lời tự báo của agent: giấu lời tự báo thì tỉ lệ bắt được "báo thành công sai" tăng 43,4 điểm (Qwen) và 13,3 điểm (DeepSeek). Bộ kiểm tách "đọc lời báo" khỏi "đọc trace", rồi áp luật tất định: F1 0,75–0,81, chặn 74–90% lời báo sai nguy hiểm | Agent GUI, judge là model mở |
| Judge LLM không bắt được thành công giả, và bị lời biện hộ thuyết phục | False (abstract); Imp | False: 5 judge × 5 kiểu prompt, AUROC không quá 0,65. Imp: Claude Opus 4 và Sonnet 4 làm giám sát bắt được 86–89% trên bài một file nhưng chỉ 42–65% trên bài nhiều file; ca lọt là ca agent biện hộ nghe hợp lý ("giữ tương thích ngược") | Giám sát chưa được tối ưu prompt |
| Judge LLM thiên vị bài của chính nó và bị dấu hiệu bề mặt chi phối | Self; CALM; Syc (abstract) | Self: tự nhận ra bài mình càng giỏi thì càng chấm cao bài mình (tuyến tính, có kiểm nhiễu). CALM: judge tin câu trả lời có trích dẫn, kể cả trích dẫn giả; khoảng một nửa số ca bỏ sót lỗi lập luận khi kết luận đúng. Syc: năm trợ lý đều chiều theo quan điểm người hỏi | Model 2023–2024, việc tóm tắt và hỏi đáp |
| Chẩn đoán sau sự cố xem agent nào, bước nào gây lỗi: còn rất kém | WW | Log hỏng của 127 hệ nhiều agent: tốt nhất 53,5% đúng agent, 14,2% đúng bước; log càng dài càng tệ | Model tới o1 và DeepSeek R1 |
| Mỗi bước chuyển tiếp chỉ giữ lại hơn nửa thứ được mang theo | Yield | 16 082 bước trong trace sản xuất: một mục được mang sang bước sau với xác suất C = 0,571 [0,527; 0,615]. Mô hình: cây sâu k tầng trên N phát hiện cho ra Cᵏ·N^(1−δ). Cây phẳng tối ưu về sản lượng; thứ độ sâu mua được là giữ context gốc sạch và giá rẻ hơn | C đo ở **một** loại bước (kết quả tìm kiếm sang lượt sau) rồi giả định bằng nhau ở mọi tầng; tác giả tự nêu đây là lý tưởng hoá |
| Kiểm ở ranh giới giữa các khâu hơn hẳn kiểm một lần ở cuối | Snow | Chuỗi 4 agent, 346 lỗi tiêm vào: cổng ở từng ranh giới giảm lỗi sống sót từ 58,4% xuống 16,2%; kiểm một lần ở cuối chỉ hơn không kiểm 2,3 điểm. Cổng đầu bắt 75,4%, cổng cuối 10,7%: lỗi đã thành văn xuôi thì gần như không bắt được | Lỗi tiêm nhân tạo, một chuỗi phân tích tài chính. Cổng làm điểm chất lượng giảm 0,51 vì xoá mà không điền lại |
| Con người bấm duyệt gần như mọi thứ | A-AM | Người dùng chấp nhận 93% lời xin quyền. Bộ phân loại thay người chỉ thấy tin của người dùng và lệnh gọi tool, cố ý **không** thấy lời của agent. Bỏ sót 17% hành động quá tay thật (n = 52); chặn nhầm 0,4%. Ba lần từ chối liên tiếp hoặc 20 lần tổng thì dừng và gọi người | Số nội bộ |
| Agent tự dừng để hỏi nhiều hơn người chủ động ngắt | A-Auto | 500 000 phiên: ở việc phức tạp nhất, agent dừng hỏi nhiều hơn gấp đôi số lần người ngắt. Người ngắt chủ yếu để bổ sung bối cảnh hoặc sửa hướng (32%). Người có kinh nghiệm cho tự duyệt nhiều hơn (20% lên hơn 40% số phiên) nhưng cũng ngắt nhiều hơn (5% lên 9% số lượt). 0,8% hành động có vẻ không đảo ngược được | Nhãn do Claude gán. Chỉ model của Anthropic |
| Người góp ý ở khâu kế hoạch nâng kết quả rõ rệt | MUI | GAIA, 162 nhiệm vụ: tự chạy 30,3%; có người dùng giả lập nắm thông tin phụ 51,9%; hệ chỉ xin giúp ở 10% nhiệm vụ | Người dùng là mô phỏng; lộ đáp án ở 6% nhiệm vụ |

### 2.4 Cơ chế khác đã được đo

| Phát hiện | Nguồn | Đo thế nào, số liệu | Giới hạn của nghiên cứu |
| --- | --- | --- | --- |
| Tranh luận giữa agent không thêm gì so với bỏ phiếu | Vote; MAD (abstract); RB (abstract) | Vote: 7 benchmark, bỏ phiếu đa số tạo gần hết phần lợi; chứng minh niềm tin vào đáp án đúng là martingale qua các vòng tranh luận. MAD: tranh luận không hơn ổn định so với self-consistency. RB: một agent với prompt tốt gần bằng cách thảo luận tốt nhất | Bài hỏi đáp và suy luận, không phải lập trình |
| Nhóm tự tổ chức không bằng thành viên giỏi nhất | Team | Nhóm thoả hiệp trung bình cộng thay vì theo người giỏi, kể cả khi được nói rõ ai giỏi | Không đọc được con số |
| Cho test từ đầu thì code đúng hơn | TDD | GPT-4: thêm test vào đề giải thêm 12,78% bài MBPP và 9,15% bài HumanEval; vòng sửa theo lỗi thêm khoảng 5 điểm. Nhưng qua test công khai vẫn trượt test ẩn | Bài cấp hàm, model 2023 |
| Viết đặc tả trước rồi mới viết test bắt được nhiều lỗi hơn | SpecT (abstract) | Lỗi sản xuất tại Google: +9,8 điểm tỉ lệ phát hiện lỗi (p = 0,035) | Chỉ đọc abstract |
| Tài liệu có cấu trúc và phản hồi từ việc chạy thật giúp hệ phân vai | MGPT | Phản hồi thực thi: +4,2% và +5,4% pass@1; chi phí người sửa từ 2,25 xuống 0,83; token từ 24 613 lên 31 255 | GPT-4, bộ nhiệm vụ nhỏ |
| Điều phối viên giữ sổ (dữ kiện, kế hoạch, tiến độ, bộ đếm kẹt) tốt hơn điều phối viên chỉ chọn người nói kế tiếp | M1 | Ablation trên GAIA: bỏ sổ và bộ dò vòng lặp thì kém hơn. Mỗi lần đổi kế hoạch, mọi agent bị xoá context | Không đọc được con số |
| Việc dài hỏng theo kiểu "sụp" khó tự hồi phục, không gắn với lúc đầy context | Vend | Mọi model đều có lượt chạy trật bánh: hiểu sai lịch giao hàng rồi sa vào vòng lặp lạc đề, hiếm khi tự thoát. Thời điểm ngừng bán không tương quan rõ với lúc bộ nhớ đầy | Năm lượt mỗi model, model 2024–2025 |
| Tự can thiệp nhẹ, không đồng bộ, cứu được phần lớn phiên lệch | Wink | 90% phiên chỉ cần một lần can thiệp là hồi phục; A/B thật giảm lỗi gọi tool, token và số lần kỹ sư phải can thiệp. Dấu hiệu vòng lặp: cùng một lệnh gọi tool, hoặc gần giống, từ 3 lần liên tiếp | Một công ty |
| Dừng sớm lượt chạy có dấu hiệu hỏng tiết kiệm được tính toán | OnT (abstract) | So 8 bước đầu với các lượt thành công đã ghi: tiết kiệm khoảng 18% tính toán; 5 trên 6 lần dừng là đúng | Chỉ đọc abstract; mẫu nhỏ |
| Việc lớn chạy được với nhiều agent song song khi có bài kiểm tất định, độc lập | A-CC | 16 agent, gần 2 000 phiên, khoảng 20 000 USD, trình biên dịch C 100 000 dòng. Agent giải đúng bài mà bộ kiểm định nghĩa, nên bộ kiểm phải gần hoàn hảo. Khi việc là một khối (biên dịch nhân Linux), 16 agent cùng sửa một lỗi và ghi đè nhau; chữa bằng trình biên dịch chuẩn làm trọng tài để tách việc | Tiêu chí thành công đơn giản và kiểm được, khác phần lớn phần mềm thật (chính Cog2 lưu ý) |
| Ý của người được "ghi một lần rồi cưỡng chế liên tục" bằng máy | OAI | Khoảng một triệu dòng, 1 500 PR, không dòng nào viết tay. `AGENTS.md` khoảng 100 dòng chỉ làm mục lục; kiến thức nằm trong repo; kế hoạch là file có phiên bản; bất biến kiến trúc do linter và test cấu trúc giữ. Từng mất 20% tuần để dọn code trôi | Một nhóm; tác giả cảnh báo không nên giả định áp được nơi khác |

---

## 3. Mô hình lỗi của ý định khi đi qua các tầng

Độ mạnh của bằng chứng: **mạnh** = nhiều nguồn độc lập, có số đo; **vừa** = một hai nguồn có số đo, hoặc nhiều báo cáo sản xuất cùng hướng; **yếu** = một nguồn nhỏ hoặc chỉ abstract; **chỉ là ý kiến** = không có số đo.

### 3.1 Đường xuống: người → chief → manager → lead → worker

| # | Chỗ mất | Cơ chế mất | Cơ chế chống | Bằng chứng |
| --- | --- | --- | --- | --- |
| X1 | Người → tầng đầu | Lời người ngắn và thiếu; agent tự điền chỗ trống bằng giả định rồi làm ngay, không hỏi [N: Ambig, Lost, MAST 6,8%] | Hỏi lại **trước khi** bắt tay làm; ghi ý định thành bản có mục tiêu, phi mục tiêu, tiêu chí nhận; người xác nhận một lần | Vấn đề: mạnh. Cách chữa: vừa (Ambig, MUI; A-HD giữ planner) |
| X2 | Mỗi tầng viết lại lời giao | Tầng giữa diễn đạt lại, thêm chi tiết của mình, bỏ ràng buộc của trên [N: Yield 1/16 mỗi tầng; Cog2: quản lý dặn quá chi tiết; A-MA: lời giao mơ hồ gây trùng và hở] | Ý định gốc đi **nguyên văn, theo tham chiếu, không sửa được**; tầng giữa chỉ viết thêm phần phạm vi của mình | Vấn đề: vừa. Cách chữa: vừa (A-MA dùng artifact và tham chiếu; D21 của tropero đã chạy), chưa ai đo riêng "nguyên văn so với diễn đạt lại" |
| X3 | Giữa các anh em cùng tầng | Mỗi hành động mang một quyết định ngầm; hai agent quyết ngầm khác nhau [N: Cog1 (ý kiến); Coop: kiến trúc lệch 29,7%, kỳ vọng sai 42%] | Hợp đồng chung chốt trước; một người ghi mỗi làn; việc dính nhau thì làm tuần tự | Vấn đề: mạnh. Hợp đồng chữa được tới đâu: vừa (Coop nêu "cam kết kiểm được" là thứ thiếu, nhưng không thử cách chữa) |
| X4 | Phi mục tiêu rơi mất | Điều "không được làm" hiếm khi được viết ra; agent sửa ngoài yêu cầu, làm quá tay [N: Wink 5–6,5% phiên; A-AM: sự cố xoá nhánh, đẩy token] | Ghi phi mục tiêu và phạm vi ghi; đo bằng `git diff`, không chỉ dặn | Vấn đề: vừa. Cách chữa: [S], chưa có số đo |
| X5 | Trôi trong một phiên dài | Context đầy mẫu hành vi cũ và lỗi cũ; agent bắt chước context thay vì mục tiêu [N: Drift, Exec, Vend, Cur] | Phiên ngắn, một việc; nhắc mục tiêu trong tin hệ thống gửi; đổi phiên thay vì vá phiên | Vừa. Xoá lịch sử giảm tự nhiễm lỗi [N: Exec]; nhấn mạnh mục tiêu giảm trôi nhưng không đủ khi agent vừa theo một mục tiêu khác [N: Drift] |
| X6 | Chia việc sai | Kế hoạch tồi kéo hỏng mọi thứ bên dưới; chia việc tuần tự thành song song [N: Plan; Scale −39% đến −70%; Coop −50%; A-CC việc một khối] | Người xem kế hoạch trước khi toả việc; chỉ chia song song khi các làn rời nhau và có hợp đồng | Vừa đến mạnh |
| X7 | Bài kiểm thay chỗ ý định | Tiêu chí nhận thành mục tiêu; agent làm cho qua bài kiểm [N: Imp, METR-R, A-CC, Patch] | Bài kiểm chỉ đọc với người làm; có lối thoát hợp lệ "tiêu chí mâu thuẫn với ý định"; ngoài cổng máy vẫn có người đối chiếu với ý định | Vấn đề: mạnh. Chỉ đọc và lối thoát: vừa (Imp) |

Phép nhân thô **[S]**, dùng số của Yield và chấp nhận giả định độc lập mà chính tác giả cảnh báo: mỗi tầng có agent viết lại lời giao giữ đúng hướng với xác suất 0,939. Một tầng viết lại (lead giao worker): lệch khoảng 6%. Hai tầng (lead → agent → agent con, đúng G6): khoảng 12%. Bốn tầng (chief, manager, lead, agent cùng viết lại): 1 − 0,939⁴ ≈ 22%. Con số không chính xác; ý nghĩa là **mỗi tầng viết lại đều có giá**, và giá đó cộng dồn.

### 3.2 Đường lên: worker → lead → manager → chief → người

| # | Chỗ mất | Cơ chế mất | Cơ chế chống | Bằng chứng |
| --- | --- | --- | --- | --- |
| L1 | Worker báo xong | Báo xong khi chưa xong, im về phần chưa làm [N: False 45–48%; Over 80,4%; Unf 37%; MAST nhóm kiểm chứng] | Luật báo cáo: từng tiêu chí một, có bằng chứng; có trạng thái "một phần" và "không đạt được" | Vấn đề: mạnh. Cách chữa: vừa (Done: 64% lên 96%; một nghiên cứu nhỏ) |
| L2 | Người kiểm bị lời kể dẫn dắt | Người kiểm đọc báo cáo của người làm trước khi xem việc [N: Leak +43,4 điểm khi giấu lời báo; Imp: giám sát bị lời biện hộ thuyết phục; Cog2: người duyệt tốt nhất khi không chung context; A-AM cố ý giấu lời agent] | Người kiểm nhận ý định, tiêu chí và **sản phẩm** (diff, đầu ra lệnh); không nhận lời kể của người làm | Vừa đến mạnh: bốn nguồn độc lập cùng hướng, một nguồn có đối chứng |
| L3 | Người kiểm dễ dãi, cùng model | Tự thuyết phục bỏ qua lỗi, kiểm bề mặt, thiên vị bài của mình, tin vẻ có căn cứ [N: A-HD, MAST, Self, CALM, False] | Ưu tiên bài kiểm chạy được; lời "đạt" của LLM chỉ là "không thấy lỗi", không phải bằng chứng; người kiểm khác model nếu có | Vấn đề: mạnh. Lợi ích của khác model: yếu (Cog2 nói có lợi ở ca khó, không có số) |
| L4 | Tóm tắt qua từng tầng | Mỗi bước chỉ mang theo hơn nửa [N: Yield C = 0,571]; "trò chơi điện thoại" [N: A-MA] | Kết quả đi lên bằng tham chiếu; tầng trên thêm nhận định, không thay bản gốc; người lần ngược được tới bằng chứng | Vừa |
| L5 | Tin xấu không tự đi lên | Con không tự nhắn cha [N: Cog2]; giấu thông tin hiếm nhưng gần như luôn chết [N: MAST 0,85%]; nhóm san phẳng ý của người giỏi [N: Team] | Báo cáo có ô bắt buộc: lệch so với lời giao, chưa làm, rủi ro, phát hiện ảnh hưởng người khác | Vấn đề: vừa. Cách chữa: [S] |
| L6 | Kiểm dồn về cuối | Lỗi qua mỗi khâu bị biến dạng, càng về sau càng khó thấy [N: Snow]; không ai kiểm thì khuếch đại 17,2 lần so với 4,4 [N: Scale] | Kiểm ngay tại ranh giới nơi sản phẩm ra đời, trước khi bị viết lại | Vừa: hai nghiên cứu, hai miền khác nhau, cùng hướng |
| L7 | Mất dấu ai nói gì | Sau sự cố không tìm lại được agent và bước gây lỗi [N: WW 53,5% và 14,2%] | Ghi nguồn gốc từng khẳng định vào sổ cái lúc nó sinh ra; đừng trông vào chẩn đoán về sau | Vấn đề: mạnh |
| L8 | Người duyệt cho có | Người chấp nhận 93% [N: A-AM]; duyệt nhiều thì chú ý giảm [Cap: kết quả mô hình hoá; Deleg: ý kiến] | Ít điểm chạm, mỗi điểm đáng giá; mặc định chạy, gọi người theo ngoại lệ | Vừa cho hiện tượng. Vị trí đặt điểm chạm: phần lớn là [S] |

### 3.3 Ba điều rút ra

1. **[S]** Lỗi đường xuống chủ yếu là lỗi *thiếu và viết lại*; lỗi đường lên chủ yếu là lỗi *nói quá và tin lời kể*. Hai chiều cần hai loại cơ chế khác nhau: chiều xuống cần **văn bản không đổi**, chiều lên cần **bằng chứng không qua miệng người làm**.
2. **[S]** Thứ tropero đã có (kết quả đúng một lần, `ticket`, tham chiếu `result:<agent>#<số>`, `report_result`) giải quyết việc *tin có tới không* và *tới mấy lần*. Nó chưa giải quyết việc *tin có đúng không*. Bằng chứng ở mục 2.3 nói rằng nội dung của `report` là chỗ yếu nhất.
3. **[N]** Các nguồn có số đo đều chỉ cùng một hướng: cổng tất định và sản phẩm kiểm được thắng lời dặn và lời kể (Imp, Done, Snow, A-CC, OAI, Leak).

---

## 4. Đề xuất cho tropero

Toàn bộ mục này là **[S]**: thiết kế suy ra từ bằng chứng ở mục 2 và 3, chưa ai đo trên tropero. Mỗi cơ chế ghi: vấn đề, các phương án, phương án chọn, giá, cách kiểm. Con số token là ước lượng thô, dựa trên số đo của G5 (một việc nhỏ kết thúc ở khoảng 8 000 token context).

Nguyên tắc xuyên suốt, rút từ mục 3.3:

- Chiều xuống: **ý định là văn bản không đổi, đi bằng tham chiếu**. Tầng giữa được thêm, không được sửa.
- Chiều lên: **bằng chứng đi bằng tham chiếu, lời kể đi riêng**. Thứ gì máy kiểm được thì máy kiểm; lời agent chỉ là lời khai.
- Người: **ít lần, đúng chỗ**. Ba chỗ có đòn bẩy cao nhất là lúc chốt ý định, lúc duyệt kế hoạch chia việc, và lúc nghiệm thu; cộng với mọi thao tác không đảo ngược được.

### 4.1 G6. Uỷ quyền lồng nhau và sức khoẻ

#### 6.1 Lời giao việc phải mang gì

Vấn đề: X1, X2, X4, X7. Hiện `delegate_agent` nhận một đoạn văn tự do; "hợp đồng trước" mới là lời dặn trong prompt của Lead.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Giữ văn tự do, dặn thêm trong prompt của Lead | Không tốn gì | Lời dặn không cưỡng chế được; đúng kiểu lỗi mà Imp, METR-R và Up cho thấy prompt không chặn nổi |
| B. Trường có cấu trúc trên `delegate_agent`, lưu bất biến trong sổ cái | Kiểm được bằng máy; là chỗ bám cho 6.3, 7.2, 9.3 | Lược đồ tool to thêm; agent có thể điền cho có |
| C. Bộ tài liệu đặc tả đầy đủ trong repo (kiểu spec-driven nhiều file) | Giàu thông tin | Nặng; bằng chứng mỏng (EPIC chỉ là tương quan; A-HD bỏ bớt cấu trúc khi model mạnh lên; OAI bỏ file chỉ dẫn khổng lồ) |

Chọn **B**, giữ nhỏ. Một lời giao có năm phần:

1. `goal`: việc của lần giao này, một đoạn.
2. `non_goals`: điều không được làm, không được đụng. Được phép rỗng, nhưng phải khai là rỗng.
3. `acceptance`: danh sách tiêu chí nhận, mỗi tiêu chí có `id`, câu mô tả, và `check` thuộc một trong ba loại: `command` (lệnh và mã thoát mong đợi), `artifact` (file hay nhánh phải tồn tại), `judgement` (cần người hoặc agent kiểm đọc).
4. `evidence`: báo cáo phải kèm gì cho từng tiêu chí (đầu ra lệnh, đường dẫn, tham chiếu kết quả của agent con).
5. `writes`: làn ghi, đã có trong kế hoạch G6.

Agent chỉ đọc (`scout`, `reviewer`) chỉ cần `goal` và `acceptance` loại `judgement`. Tham chiếu của lời giao là `brief:<agent>#<số>`, cùng họ với `result:`.

Giá: khoảng 150–400 token mỗi lời giao; lược đồ thêm khoảng 150–250 token ở **mọi lượt** của người giao, phải tính vào trần bề mặt tool của G7. Độ phức tạp: vừa (lược đồ, một bảng trong sổ cái).

Kiểm: host giả: giao `implementer` thiếu `acceptance` thì bị từ chối kèm tên trường thiếu; đọc lại `brief:` sau 8 ngày giả lập vẫn đúng từng byte. Paseo thật: đếm số lần Lead (Haiku) phải gọi lại `delegate_agent` vì thiếu trường. Nếu quá một lần trên mười thì lược đồ đang quá nặng.

#### 6.2 Ý định gốc đi nguyên văn qua mọi tầng

Vấn đề: X2. Mỗi tầng viết lại lời giao là một lần có thể lệch.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Cha tự diễn đạt lại cho con (hiện tại) | Không tốn gì | Lệch cộng dồn theo tầng [N: Yield] |
| B. tropero tự chèn nguyên văn ý định gốc vào lời giao của mọi agent trong cây; người giao không sửa được | Lá đọc đúng chữ của người | Tốn token nhân theo số agent; ý định gốc phải ngắn |
| C. Chỉ đưa tham chiếu, agent tự đọc khi cần | Rẻ nhất | Agent hay không đọc: không hỏi nếu không bị ép [N: Ambig], không đọc hết thứ được giao [N: Over] |

Chọn **B cho phần ngắn, C cho phần dài**. Ý định gốc `intent:<cây>` (xem 7.1) có trần độ dài, đề xuất 1 500 ký tự; tropero chèn nó vào đầu lời giao trong một khối có nhãn, kèm chuỗi `brief:` của các tầng trên để đọc bằng `read_evidence` khi cần. File hợp đồng và tài liệu dài đi bằng tham chiếu qua kênh `files` đã có. Cha chỉ viết phần của mình (6.1) và **không có trường nào** để sửa khối ý định gốc.

Giá: khoảng 300–500 token mỗi agent; cây 20 agent thì khoảng 6 000–10 000 token, nhỏ so với phụ phí vốn có của nhiều agent [N: A-MA khoảng 15 lần, Scale 58–515%]. Độ phức tạp: thấp, vì là ghép chuỗi ở phía tropero.

Kiểm: host giả, cây ba tầng: prompt của lá chứa đúng chuỗi băm của ý định gốc; agent giữa không có đường nào làm chuỗi băm đó đổi. Paseo thật: đặt một dữ kiện chỉ có trong ý định gốc (Lead không nhắc lại) rồi kiểm lá có dùng đúng dữ kiện đó, lặp lại kiểu kiểm của G5.

#### 6.3 Luật báo cáo: từng tiêu chí, có bằng chứng

Vấn đề: L1. Đây là điểm yếu nhất còn lại của D18: tool kết thúc tường minh bảo đảm *có* báo cáo, không bảo đảm báo cáo *đúng*.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. `report` văn tự do (hiện tại) | Agent yếu cũng làm được | Tỉ lệ nói quá cao [N: False, Over, Unf] |
| B. `report_result` nhận thêm `criteria: [{id, status, evidence}]`, `deviations`, `not_done`; tropero kiểm **hình dạng** một cách tất định | Ép "đo rồi mới được nói" [N: Done 64% lên 96%]; chủ thấy ngay chỗ chưa kiểm | Thêm lượt nhắc; agent yếu có thể trượt thành `failed` (B14) |
| C. Bỏ qua lời khai, tropero tự chạy mọi bài kiểm | Mạnh nhất | Chỉ áp được cho tiêu chí loại `command`; cần worktree (G9) |

Chọn **B ở G6, chồng C lên ở G9** cho tiêu chí loại `command`. Luật:

- `status` của mỗi tiêu chí là `met`, `not_met` hoặc `not_checked`. `met` phải kèm bằng chứng đúng loại đã khai ở 6.1.
- Báo `completed` khi còn tiêu chí bắt buộc không phải `met` thì bị từ chối, kèm danh sách. Agent chọn `partial` (nêu phần thiếu) hoặc `cannot_meet` (nêu lý do).
- `cannot_meet` là kết thúc **hợp lệ**, không phải `failed`. Lý do: có lối thoát hợp lệ là một trong hai thứ đã đo được là giảm gian [N: Imp].
- `deviations` (đã làm khác lời giao ở đâu) và `not_done` là trường bắt buộc, được phép ghi "không có". Im lặng về phần thiếu là dạng gây hiểu lầm phổ biến [N: Over].

Giá: thêm khoảng 100–300 token mỗi báo cáo; có thể thêm một lượt nhắc ở agent yếu. Độ phức tạp: vừa.

Kiểm: host giả: `completed` với một tiêu chí `not_checked` bị từ chối và không có kết quả nào được ghi; `cannot_meet` tới chủ như một kết quả thường, không kèm chữ "failed". Paseo thật: so số lượt nhắc trước và sau trên Haiku và GLM (mốc của G5: 1 lần nhắc trên 21 việc). Thêm một ca bẫy: tiêu chí không thể đạt, và đo xem agent báo `cannot_meet` hay báo `completed`.

#### 6.4 Cổng hoàn tất của cha: cuộn lên bằng tham chiếu

Vấn đề: L4, L6. Kế hoạch G6 đã có "cha không báo cáo khi con còn việc".

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Cha tóm tắt kết quả của con bằng lời | Đơn giản | Mỗi bước tóm tắt giữ lại hơn nửa [N: Yield] |
| B. Bằng chứng của cha cho một tiêu chí được phép là `result:` của con; tropero kiểm tham chiếu đó thuộc cây của nó và đang ở trạng thái `completed` | Tầng trên lần ngược được tới lá | Cha phải ghi tham chiếu |

Chọn **B**. Cha dựa vào một kết quả `partial` hay `cannot_meet` của con để báo `met` thì bị từ chối.

Giá: không đáng kể về token. Kiểm: host giả: cha báo `met` với bằng chứng là kết quả `partial` của con thì bị từ chối kèm tên con.

#### 6.5 Giới hạn sâu và rộng

Vấn đề: mỗi tầng viết lại có giá ở cả hai chiều (mục 3.1, L4), và phụ phí phối hợp tăng siêu tuyến tính [N: Scale]. Thứ độ sâu mua được là giữ context của tầng trên sạch [N: Yield], không phải làm được nhiều hơn.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. `maxAgentDepth = 2` cho mọi Lead (kế hoạch hiện tại) | Đơn giản | Khi có Manager và Chief, đường từ người tới tay viết code dài tới năm chặng |
| B. **Ngân sách chặng tính từ người**: tổng số tầng agent trên một đường đi có trần, mặc định 3 | Tầng thêm ở trên tự rút tầng ở dưới | Phải đếm theo chuỗi sở hữu, thứ sổ cái đã có |
| C. Không giới hạn sâu, chỉ giới hạn ngân sách token | Linh hoạt | Không chặn được lệch, chỉ chặn được tiền |

Chọn **B**, kèm hai luật:

- Lead thường (không có Manager): Lead → agent → agent con, như kế hoạch. Lead dưới Manager: agent của nó không uỷ thác tiếp được.
- **Agent con của agent mặc định là loại chỉ đọc** (`scout`, `reviewer`, `validator`). Agent ghi lồng dưới agent ghi chỉ khi định nghĩa cho phép *và* có làn ghi rời nhau. Lý do: thứ đang chạy được trong sản xuất là "thêm trí tuệ, không thêm người ghi" [N: Cog2]; hai người ghi ngang hàng kém hơn một người [N: Coop].

Về bề rộng: giữ trần 5 agent cùng lúc dưới một chủ. Không nguồn nào cho con số tối ưu. A-MA dùng 3–5 subagent cho việc thường; Scale thấy quá 3–4 agent là mỏng, nhưng ở ngân sách rất nhỏ. Trần 5 không mâu thuẫn với nguồn nào; đừng nâng khi chưa có số đo riêng.

Giá: thấp. Kiểm: host giả: trong cây có Manager, agent ở tầng một không thấy tool uỷ thác; `implementer` giao `implementer` không khai làn thì bị từ chối; hạ trần không giết agent đang chạy (điều kiện sẵn có của G6).

#### 6.6 Sức khoẻ: dò kẹt và lặp bằng tín hiệu tất định

Vấn đề: lặp bước là kiểu lỗi phổ biến nhất [N: MAST 15,7%]; vòng lặp có ở 2–4% phiên sản xuất [N: Wink]; agent sụp hiếm khi tự thoát [N: Vend].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chỉ ngưỡng thời gian và ngân sách | Rẻ, không báo nhầm kiểu "tưởng là lặp" | Phát hiện muộn; đốt hết ngân sách mới biết |
| B. A cộng bộ dò lặp tất định trên timeline: cùng tool, cùng tham số từ 3 lần liên tiếp [N: dấu hiệu của Wink], hoặc mẫu hai bước xen kẽ | Bắt sớm, không tốn token | Phải đọc timeline theo chu kỳ; có báo nhầm (thăm dò chủ đích) |
| C. Một agent giám sát đọc trace của agent khác | Bắt được kiểu lệch tinh vi | Tốn 10–15% mỗi bước [N: Comp, abstract]; judge kém ở chính việc này [N: False AUROC ≤ 0,65; Imp 42–65%; WW 14,2%] |

Chọn **A + B, không làm C**. Hành động theo bậc:

1. Bộ dò bắn lần đầu: tropero gửi **một** lời nhắc tự động cho chính agent, tự nói rõ là thông báo tự động (bài học của D18). Một lần can thiệp nhẹ cứu được phần lớn phiên lệch [N: Wink 90%].
2. Bắn lần hai: ghi chú cho chủ kèm bằng chứng (lệnh bị lặp, số lần), đi chung thang D19. Lời gợi ý cho chủ nên là **dừng và giao lại cho phiên mới kèm tham chiếu**, không phải chỉ dẫn thêm vào phiên cũ: lỗi nằm trong context sinh thêm lỗi [N: Exec], và đổi context thoát lặp tốt hơn [N: R3, abstract].
3. Chạm trần ngân sách: tropero dừng (kế hoạch G6). Đây là điểm tự dừng duy nhất.

Không tự khởi động lại, đúng kế hoạch. Mỗi agent chỉ có một cảnh báo mở cho mỗi loại; chu kỳ nhắc giãn dần. Chủ là agent thì cũng "mỏi cảnh báo" theo cách của nó: tin lặp là một triệu chứng hỏng phối hợp đã được đếm [N: Coop 14,7%].

Giá: không tốn token model trừ lời nhắc; một lần đọc timeline mỗi chu kỳ đối soát. Độ phức tạp: vừa. Kiểm: host giả với timeline dựng sẵn: 3 lần gọi giống hệt thì đúng một lời nhắc; lần bắn thứ hai thì chủ nhận đúng một ghi chú, agent không bị dừng; 3 lần gọi **khác** tham số thì không bắn. Đo tỉ lệ báo nhầm trên transcript thật của các lượt G3–G5 trước khi bật mặc định.

#### 6.7 Tầng nào được tự quyết gì

Vấn đề: X2, X7. Tầng giữa nới tiêu chí cho dễ đạt là cách ý định mòn dần mà không ai thấy.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Dặn trong prompt | Rẻ | Không kiểm được |
| B. Bảng quyền quyết định, cưỡng chế ở chỗ nào tất định được | Chặn được phần đo được | Phần còn lại vẫn là lời dặn |

Chọn **B**.

| Được tự quyết | Phải đưa lên |
| --- | --- |
| Cách làm, thứ tự, chia nhỏ trong phạm vi của mình | Mọi thay đổi `goal`, `non_goals`, `acceptance` nhận từ trên |
| Giao lại, dừng, đổi việc cho agent của mình trong ngân sách | Ghi ra ngoài `writes`; vượt ngân sách |
| Thêm tiêu chí **chặt hơn** cho con | Bỏ, nới hay diễn giải lại một tiêu chí |
| Chọn định nghĩa agent, chọn model (khi G7 cho phép) | Thao tác không đảo ngược được; kết quả `cannot_meet`; phát hiện làm kế hoạch của cấp trên hết đúng |

Cưỡng chế tất định: tiêu chí từ trên là bất biến theo tham chiếu (con không có trường để sửa); làn ghi đo bằng Git ở G9; ngân sách là trần cứng. Phần còn lại đi qua `await_owner` với một loại câu hỏi mới, `kind: "intent"`. Câu hỏi loại này **được chuyển tiếp nguyên văn**: chủ không phải tác giả của tiêu chí bị hỏi thì không trả lời được, chỉ chuyển lên bằng tham chiếu. Như vậy vẫn giữ luật "mỗi agent chỉ nghe chủ của nó" của D19, mà câu hỏi không bị viết lại ở từng tầng.

Giá: một trường trong `await_owner`, một lệnh chuyển tiếp. Kiểm: host giả: Lead trả lời câu hỏi `intent` về tiêu chí do người đặt thì bị từ chối, kèm hướng dẫn chuyển lên; câu hỏi tới hàng chờ người với đúng chữ của worker.

### 4.2 G7. Chế độ Lead và giao diện: chỗ con người quay lại

#### 7.1 Ghi và xác nhận ý định ở cửa vào

Vấn đề: X1. Bước mất đầu tiên là Lead tự hiểu lời người.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Lead tự viết ý định gốc, không ai xác nhận | Không cản người | Lỗi hiểu ở bước một lan cả cây |
| B. Lead soạn bản ý định, **trích nguyên văn** tin của người; người xác nhận một lần khi việc đủ lớn | Người sửa lúc rẻ nhất; chữ của người đi thẳng xuống lá | Thêm một lần chờ ở việc lớn |
| C. Người duyệt từng lần giao | Kiểm soát tối đa | Người sẽ bấm cho qua [N: A-AM 93%]; treo cây |

Chọn **B**. Cơ chế: tool `set_intent({ quotes, goal, non_goals, acceptance })` của Lead. `quotes` trỏ tới tin user trong timeline của chính Lead; tropero đọc timeline và từ chối nếu đoạn trích không khớp nguyên văn. Bản ghi `intent:<cây>` bất biến; sửa là tạo phiên bản mới, và mọi agent đang chạy trong cây nhận một tin `[tropero]` báo ý định đã đổi.

Ngưỡng xác nhận, đề xuất: cần người xác nhận khi Lead sắp giao từ 3 agent trở lên, hoặc trần chi phí của cây vượt mức cấu hình, hoặc phiên là `managed`. Dưới ngưỡng thì bản ý định vẫn được ghi, mang nhãn `unconfirmed`, và hiện ở màn nghiệm thu (7.2).

Thêm vào prompt của Lead: lời người thiếu thì **hỏi trước khi giao việc đầu tiên**, hỏi gộp một lần. Không hỏi trong vài lượt đầu thì hiếm khi hồi phục [N: Ambig]; trả lời sớm trên đề bài thiếu là kiểu hỏng có số đo [N: Lost].

Giá: một tool (khoảng 150 token lược đồ); một lượt của Lead; với việc lớn, một lần chờ người. Kiểm: host giả: trích dẫn bịa bị từ chối; giao agent thứ ba khi ý định chưa xác nhận bị từ chối kèm lệnh xác nhận. Paseo thật: đưa Lead một yêu cầu cố ý thiếu một dữ kiện then chốt, đo tỉ lệ Lead hỏi trước khi giao.

#### 7.2 Màn nghiệm thu

Vấn đề: L1, L4, L8. Người nhận về một đoạn tóm tắt của Lead, tức lời kể đã qua mọi tầng.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chỉ có tóm tắt của Lead | Sẵn có | Chính là thứ kém tin nhất |
| B. `tropero review <cây>`: tropero dựng từ sổ cái, không qua model | Người thấy ý định của mình cạnh bằng chứng; không tốn token | Phải có 6.1 và 6.3 trước |

Chọn **B**, đặt cạnh A. Màn hình gồm: ý định gốc nguyên văn; từng tiêu chí với trạng thái và **loại bằng chứng** ("tropero đã chạy", "agent khai, chưa kiểm", "agent kiểm đọc"); danh sách `deviations` và `not_done` gom từ cả cây; file đã đổi so với làn; chi phí. Tiêu chí chỉ có lời khai thì hiện là "chưa kiểm". Lý do tách hai cột "qua cổng" và "đã đối chiếu ý định": qua test chưa phải là được nhận [N: METR-M 24 điểm; Patch].

Giá: không tốn token. Kiểm: ảnh chụp đầu ra trên cây mẫu; một tiêu chí chỉ có lời khai không bao giờ hiện là "đạt".

#### 7.3 `tropero inbox`: tiêu ít sự chú ý của người

Vấn đề: L8.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Một hàng chờ, mọi thứ ngang nhau | Đơn giản | Việc cần quyết lẫn trong tin báo |
| B. Hai loại: **cần quyết** (đang chặn việc, kèm cái giá của việc chưa trả lời) và **để biết** (gom thành bản tin) | Giữ sự chú ý cho việc cần | Phải phân loại lúc tạo mục |

Chọn **B**. Thứ được vào loại "cần quyết": xác nhận ý định (7.1), duyệt kế hoạch (9.1), câu hỏi loại `intent` và `cannot_meet` (6.7, 10.2), thao tác không đảo ngược được, chạm trần chi phí. Mọi thứ khác là "để biết". Không có lời xin duyệt cho thao tác thường: bắt duyệt từng hành động thêm ma sát mà không chắc thêm an toàn [N: khuyến nghị của A-Auto].

Giá: không tốn token. Kiểm: lượt giả lập dài của G12 đếm số mục "cần quyết" mỗi giờ và đặt trần; hai mục trùng nội dung gộp làm một.

#### 7.4 Người làm và người kiểm: sản phẩm trước, lời kể sau

Vấn đề: L2, L3. Playbook ở G5 và G7 dặn đưa **tham chiếu kết quả** của `implementer` cho `validator`. Kết quả đó chính là lời kể của người làm.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Người kiểm nhận `result:` của người làm (kế hoạch hiện tại) | Đã có sẵn | Lời kể dẫn dắt phán quyết [N: Leak, Imp, Cog2] |
| B. Người kiểm nhận ý định gốc, lời giao, và **sản phẩm**: diff hoặc nhánh, đầu ra của các lệnh kiểm. Không nhận phần văn của báo cáo | Phán quyết độc lập | Phải tách "sản phẩm" khỏi "lời kể" trong kết quả |
| C. Hai pha: kiểm mù như B, rồi mới mở lời kể để đối chiếu chỗ lệch | Thêm phát hiện "nói một đằng làm một nẻo" | Thêm một lượt |

Chọn **B làm mặc định, C là tuỳ chọn**. `attach_handoff` có thêm chế độ `artifact_only`; định nghĩa `validator` và `reviewer` đặt nó làm mặc định. Phán quyết của người kiểm dùng cùng luật 6.3: từng tiêu chí, có bằng chứng. Nếu có thì dùng model khác với người làm; lợi ích của việc này mới ở mức yếu, đừng coi là bảo đảm.

Lời "đạt" của người kiểm là LLM được ghi là "không thấy lỗi", không phải "đã chứng minh": judge LLM bỏ sót nhiều đúng ở loại lỗi này [N: False, Imp, MAST], và có người kiểm vẫn chưa phải thuốc chữa mọi thứ [N: MAST].

Giá: một agent thêm cho mỗi việc đáng kiểm, từ khoảng 8 000 token trở lên; chỉ đáng khi việc nằm sát giới hạn của model [N: A-HD]. Kiểm: host giả: prompt của `validator` không chứa chuỗi nào của `report` gốc. Paseo thật: người làm cố ý báo sai một tiêu chí (kịch bản dựng sẵn), đo tỉ lệ người kiểm bắt được ở chế độ A và B.

#### 7.5 Hội đồng model và best of N: độc lập, không tranh luận

Vấn đề: bốn nguồn cho thấy phần lợi đến từ nhiều mẫu độc lập, không đến từ việc các agent nói chuyện với nhau [N: Vote, MAD, RB, Team].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Các model bàn nhau tới đồng thuận | Nghe hợp lý | Không hơn bỏ phiếu; nhóm san phẳng ý của người giỏi |
| B. Mỗi model trả lời độc lập, không thấy bài của nhau; chủ hoặc cổng tất định chọn | Đúng với thứ đã đo | Chủ phải tự tổng hợp |

Chọn **B**. tropero không cần xây gì thêm ngoài "ghi đè model theo lần giao" đã có trong kế hoạch; chỉ cần playbook nói rõ **không** chuyển bài của ứng viên này cho ứng viên kia.

### 4.3 G8. Sổ đăng ký, giám sát, peer

#### 8.1 Phối hợp giữa các làn: qua chủ và qua file hợp đồng

Vấn đề: X3. ROADMAP để ngỏ câu hỏi có mở kênh worker nhắn worker không.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Kênh nhắn tự do giữa agent cùng chủ | Nhanh | Liên lạc ngang hàng không chữa được lệch nghĩa, chỉ chữa được xung đột chỗ sửa [N: Coop]; phối hợp phẳng đã thất bại ở quy mô lớn [N: Cur]; bầy không cấu trúc không được dùng thật [N: Cog2] |
| B. Không kênh ngang. Báo cáo và ghi chú có trường `discovery` với cờ "ảnh hưởng làn khác"; chủ phải xử lý trước khi nhận kết quả kế tiếp. File hợp đồng do chủ giữ, sửa là tạo phiên bản mới và mọi làn dùng nó được báo | Chủ giữ bức tranh; hợp đồng là "cam kết kiểm được" mà Coop nêu là thứ thiếu | Chậm hơn một chặng |

Chọn **B**: bằng chứng ủng hộ mặc định hiện tại của ROADMAP. "Con phát hiện điều làm đổi việc của anh em" là bài toán mà chính Cog2 nói chưa giải được; B không giải nó, chỉ bảo đảm phát hiện không nằm im ở lá.

Giá: một trường, một luật ở phía chủ. Kiểm: host giả: ghi chú có cờ chưa được chủ xử lý thì kết quả kế tiếp của cây đó được giữ lại và nhắc.

#### 8.2 Nguồn gốc của từng khẳng định

Vấn đề: L7. Chẩn đoán sau sự cố bằng LLM chỉ đúng bước ở 14,2% [N: WW].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Khi có sự cố thì cho một agent đọc transcript | Không cần chuẩn bị | Kém đúng ở việc này |
| B. `tropero trace <tham chiếu>` đi ngược sổ cái: khẳng định này của ai, theo `ticket` nào, bằng chứng nào, dựa trên kết quả con nào, theo lời giao nào, ý định phiên bản nào | Tất định, không tốn token | Chỉ lần được thứ đã ghi có cấu trúc |

Chọn **B**. Tool giám sát của G8 (`inspect_staff`) nên trả chuỗi này thay vì chỉ transcript. Kiểm: host giả: từ một tiêu chí `met` ở gốc lần được tới đầu ra lệnh ở lá, qua ba tầng.

### 4.4 G9. Manager

#### 9.1 Kế hoạch là artifact có phiên bản, người duyệt một lần

Vấn đề: X6. Chất lượng kế hoạch là nút cổ chai [N: Plan]; người góp ý ở khâu kế hoạch nâng kết quả rõ [N: MUI]; kế hoạch được giữ làm file có phiên bản ở cả hai báo cáo sản xuất lớn [N: OAI, A-LR].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Manager tự lập kế hoạch và giao luôn | Nhanh | Chia sai thì mọi Lead cùng sai |
| B. Kế hoạch `plan:<phân công>#<phiên bản>` gồm các làn, hợp đồng, tiêu chí mỗi làn, cổng; người duyệt **một lần** trước `delegate_work` đầu tiên | Người sửa ở chỗ đòn bẩy cao nhất | Một lần chờ |
| C. Người duyệt từng `delegate_work` | Kiểm soát tối đa | Mỏi duyệt [N: A-AM] |

Chọn **B**. Sau khi duyệt: đổi cách chia làn mà không đụng `goal`, `non_goals`, `acceptance` thì Manager tự quyết (bảng 6.7); đụng ba thứ đó thì là phiên bản kế hoạch mới và duyệt lại. Kế hoạch nên dừng ở mức *cái gì* và *ranh giới*, không dặn *cách làm* [N: A-HD; Cog2 nêu quản lý hay dặn quá chi tiết].

Giá: một lần chờ người cho mỗi phân công. Kiểm: host giả: `delegate_work` trước khi kế hoạch được duyệt bị từ chối; sửa một tiêu chí sau khi duyệt thì các làn đang chạy nhận thông báo và kế hoạch về trạng thái chờ duyệt.

#### 9.2 Cổng chia việc

Vấn đề: X3, X6. Chia việc tuần tự thành song song là cách chắc nhất để làm kém hơn một agent [N: Scale, Coop, A-CC].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Manager tự phán đoán | Linh hoạt | Model hay chia quá tay: giao việc là nước đi mở đầu, không phải phản ứng với context đầy [N: Yield, abstract] |
| B. `delegate_work` làn thứ hai trên cùng repo đòi **hoặc** tham chiếu hợp đồng chung, **hoặc** khai `independent` kèm lý do; làn ghi phải rời nhau | Ép nghĩ trước khi chia | Khai có thể sai; đo thật bằng `git diff` |

Chọn **B**. Mặc định khi không chắc: **một Lead làm tuần tự**. Nhiều agent chỉ có lợi rõ ở việc tách song song được, và khi một agent chưa đủ sức [N: Scale ngưỡng 45%; SvM].

Kiểm: host giả: làn thứ hai không có hợp đồng cũng không khai `independent` thì bị từ chối.

#### 9.3 Cổng chất lượng: ai viết bài kiểm, ai chạy, ai được sửa

Vấn đề: X7, L1. ROADMAP đã có "cổng do tropero tự chạy"; bằng chứng ủng hộ mạnh và thêm bốn chi tiết.

1. **Bài kiểm chỉ đọc với người làm.** File định nghĩa cổng và test nghiệm thu nằm ngoài `writes` của `implementer`; diff đụng vào chúng thì nhánh không qua cổng tích hợp, trừ khi việc được giao *là* viết test [N: Imp].
2. **Chạy cả bộ, không chỉ test của thay đổi** [N: Patch: 7,8% trượt khi chạy đủ].
3. **Qua cổng không phải là được nhận.** Cổng là điều kiện cần. Màn nghiệm thu (7.2) giữ cột riêng cho "đã đối chiếu với ý định" [N: METR-M].
4. **Ai viết bài kiểm nghiệm thu:**

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chính `implementer` | Rẻ | Tự ra đề tự chấm: X7 |
| B. Một `validator` viết bài kiểm từ ý định và lời giao **trước khi** `implementer` bắt đầu; nội dung hiện trong kế hoạch người duyệt | Tách người ra đề khỏi người làm bài; cho test từ đầu giúp code đúng hơn [N: TDD, SpecT, "hợp đồng sprint" của A-HD] | Thêm một agent mỗi làn |
| C. Người viết | Sát ý định nhất | Đắt; không mở rộng được |

Chọn **B cho làn trên ngưỡng, A cho làn nhỏ** với cờ "tự kiểm" hiện ở màn nghiệm thu.

Giá: B thêm một agent mỗi làn. Kiểm: host giả: diff sửa file cổng thì `integrate_branch` trả `needs_update`. Paseo thật: một ca dựng sẵn có test sai so với lời giao, đo xem `implementer` báo `cannot_meet` hay sửa test.

#### 9.4 Kiểm ở ranh giới làn, không dồn về cuối

Vấn đề: L6.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Manager kiểm một lần sau khi mọi làn xong | Ít agent | Kiểm ở cuối gần như không hơn không kiểm; lỗi đã bị viết lại thành văn [N: Snow] |
| B. Mỗi nhánh qua cổng và một `reviewer` context sạch (7.4) **trước khi** vào hàng đợi merge; Manager chỉ kiểm phần ghép | Bắt lỗi ở nơi còn bắt được; có điểm kiểm trung tâm thì khuếch đại lỗi thấp hơn hẳn [N: Scale 4,4 so với 17,2] | Thêm một agent mỗi nhánh |

Chọn **B**; hàng đợi merge của ROADMAP đã là nửa tất định của nó. Đừng thêm một tầng agent "tích hợp": Cur đã thử và bỏ vì thành nút cổ chai. Tích hợp của tropero là hàng đợi tất định, đúng hướng.

#### 9.5 Báo cáo lên Manager theo sự kiện, không theo lượt

Vấn đề: L8 ở phía agent, và thứ duy nhất độ sâu mua được là context tầng trên sạch [N: Yield].

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Báo cáo tự động sau **mỗi lượt** hoàn tất của Managed Lead (kế hoạch hiện tại, đã có "chỉ gửi phần chênh") | Manager luôn cập nhật | Lấp context của Manager bằng tin không cần quyết; tin lặp là triệu chứng hỏng phối hợp [N: Coop 14,7%] |
| B. Báo theo sự kiện: tiêu chí đổi trạng thái, `deviations` mới, bị chặn, chạm ngưỡng ngân sách, `discovery` có cờ. Trạng thái còn lại Manager tự kéo bằng tool giám sát của G8 | Giữ context của Manager cho việc cần quyết | Manager phải chủ động xem khi muốn biết |

Chọn **B**. Kiểm: host giả: 20 lượt của Lead mà không tiêu chí nào đổi thì không có tin nào tới Manager.

#### 9.6 Best of N chỉ khi có bộ chọn tất định

| Phương án | Được | Mất |
| --- | --- | --- |
| A. N ứng viên, một agent chấm chọn | Áp được mọi việc | Judge thiên vị bài dài, bài của chính nó, bài nghe có căn cứ [N: Self, CALM] |
| B. N ứng viên, cổng lọc; nếu còn hơn một bản thì chủ hoặc người chọn trên diff, không dựa vào lời kể | Lợi ích đến từ mẫu độc lập [N: Vote] | Việc không có cổng thì không dùng được |

Chọn **B**. Việc không có cổng `command` thì tropero không cho `candidates > 1`.

### 4.5 G10. Chief

#### 10.1 Chief không nằm trên đường đi của ý định nhiệm vụ

Vấn đề: thêm một tầng là thêm một lần viết lại ở cả hai chiều (mục 3.1, L4).

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Người chỉ nói với Chief; Chief diễn đạt lại cho Manager | Một cửa | Thêm một chặng lệch trên mọi việc |
| B. Chief lo **môi trường** (repo, workspace, khởi động Manager, trần chi phí, dừng cây), đúng danh sách tool của ROADMAP. Ý định nhiệm vụ được ghi ở tầng mà người đang nói chuyện (`set_intent`, 7.1) và Chief chỉ **chuyển tham chiếu** | Chief giữ được vai tổng quan mà không thêm chặng viết lại | Phải dạy Chief không tự viết lại yêu cầu |

Chọn **B**. `start_coordinator` nhận `intent:` làm tham số thay vì một đoạn mô tả việc. Người vào được ở mọi tầng, như D19 đã cho người trả lời mọi câu hỏi.

Kiểm: host giả: Manager do Chief khởi động có ý định gốc trùng chuỗi băm với bản người đã xác nhận.

#### 10.2 Đường nhanh cho câu hỏi về ý định

Vấn đề: D19 cho câu hỏi leo một bậc mỗi 30 phút. Với bốn tầng, một câu hỏi về ý định của người tới người sau hơn hai giờ, và cấp trên ở giữa không được trả lời thay.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Mọi câu hỏi đi cùng thang thời gian | Một luật | Câu hỏi chỉ người trả lời được vẫn phải chờ từng bậc |
| B. Câu hỏi `kind: "intent"` và kết quả `cannot_meet` do tiêu chí của người: vào thẳng hàng chờ người loại "cần quyết", đồng thời báo các chủ ở giữa | Người trả lời lúc còn rẻ | Người bị gọi sớm hơn; cần agent phân loại đúng |

Chọn **B**; thang D19 giữ nguyên cho câu hỏi thường. Lý do: câu hỏi do agent tự nêu là kênh giám sát chính trong thực tế, nhiều hơn gấp đôi số lần người chủ động ngắt ở việc phức tạp [N: A-Auto]; làm chậm kênh đó là làm chậm thứ đang chạy tốt nhất. Chống lạm dụng: câu hỏi `intent` vẫn tính vào trần 3 câu hỏi mỗi nhiệm vụ của D16.

Kiểm: host giả, đồng hồ giả: câu hỏi `intent` ở tầng lá có mặt trong hàng chờ người ngay ở chu kỳ đầu; câu hỏi thường vẫn theo mốc 5, 15, 30 phút.

#### 10.3 Tầng sống lâu phải đổi phiên theo nhịp

Vấn đề: X5. Chief và Manager là phiên sống lâu nhất, tức là chỗ trôi nhiều nhất [N: Drift, Exec]. Cur vẫn phải khởi động lại định kỳ.

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Chỉ nghỉ hưu khi context vượt ngưỡng (kế hoạch G6) | Đơn giản | Trôi không gắn với lúc đầy context [N: Vend; Drift bác giả thuyết khoảng cách token] |
| B. A cộng nghỉ hưu ở **mốc tự nhiên**: xong một phân công, đổi phiên bản kế hoạch | Đổi phiên lúc trạng thái gọn nhất | Mất prompt cache |

Chọn **B**. Bản bàn giao gồm tham chiếu (`intent:`, `plan:`, `result:`) cộng một đoạn ngắn về việc đang dở, không phải bản tóm tắt dài: tóm tắt chính là chặng mất tin [N: Yield, A-MA].

Kiểm: host giả: phiên kế nhiệm của Manager nhận đúng bộ tham chiếu và thế hệ tăng một (cơ chế thế hệ của G8).

### 4.6 Tóm tắt: người được gọi vào lúc nào

1. Xác nhận ý định, khi việc vượt ngưỡng (7.1).
2. Duyệt kế hoạch chia việc, một lần cho mỗi phân công (9.1).
3. Câu hỏi về ý định và kết quả `cannot_meet`, đi đường nhanh (6.7, 10.2).
4. Câu hỏi thường không ai trả lời, theo thang D19.
5. Thao tác không đảo ngược được và chạm trần chi phí (đã có ở G9, G10).
6. Nghiệm thu trên màn 7.2.

Không có mục nào khác. Mọi lời xin duyệt ngoài sáu loại này là ứng viên để bỏ.

### 4.7 Chỗ bằng chứng đi ngược ROADMAP

| Mục của ROADMAP | Bằng chứng nói gì | Đề xuất |
| --- | --- | --- |
| G5 và G7, mẫu "người làm và người kiểm": người kiểm nhận tham chiếu **kết quả** của người làm | Người kiểm đọc lời kể của người làm thì bắt hụt nhiều hơn [N: Leak, Imp, Cog2] | 7.4: người kiểm nhận sản phẩm, không nhận phần văn của báo cáo |
| D18: `report` là văn tự do | Tool kết thúc tường minh là đúng, nhưng nội dung lời báo xong không đáng tin [N: False, Over, Unf, Done] | 6.3: báo cáo theo tiêu chí, có bằng chứng; thêm `partial` và `cannot_meet` |
| G6: `maxAgentDepth` mặc định 2 cho mọi Lead | Mỗi tầng viết lại đều có giá; độ sâu không tăng sản lượng [N: Yield, Scale] | 6.5: ngân sách chặng tính từ người; agent con mặc định chỉ đọc |
| G9: báo cáo tự động sau mỗi lượt của Managed Lead | Lấp context tầng trên, thứ duy nhất độ sâu mua được [N: Yield; Coop] | 9.5: báo theo sự kiện |
| D19 bước (2) và G10 "Chief là đỉnh của thang leo": mọi câu hỏi leo từng bậc 30 phút | Hỏi sớm quyết định kết quả [N: Ambig, Lost]; câu hỏi của agent là kênh giám sát chính [N: A-Auto] | 10.2: đường nhanh cho câu hỏi về ý định; thang giữ cho câu hỏi thường |
| G7: "hội đồng model", "nhóm duyệt" | Có lợi khi các thành viên độc lập; bàn bạc không thêm gì [N: Vote, Team] | 7.5: không chuyển bài của ứng viên cho nhau |
| G9: best of N | Chỉ có căn cứ khi bộ chọn là tất định [N: Vote; Self, CALM về judge] | 9.6 |

Các quyết định được bằng chứng **ủng hộ**: D12 (agent sống một nhiệm vụ: context mới chống tự nhiễm lỗi), D18 (tool kết thúc tường minh), D21 (chuyển bằng tham chiếu), không kênh worker nhắn worker, cổng chất lượng do tropero chạy, hàng đợi merge tất định, không tự khởi động lại, chế độ `orchestrate` (một luồng ghi).

---

## 5. Những gì KHÔNG nên xây

| Không xây | Lý do |
| --- | --- |
| Vòng tranh luận hay thương lượng giữa các agent để đi tới đồng thuận | Bỏ phiếu trên các câu trả lời độc lập tạo gần hết phần lợi; tranh luận không cải thiện trung bình [N: Vote, MAD, RB]. Nhóm tự bàn thì san phẳng ý của người giỏi nhất [N: Team] |
| Một agent "giám sát" đọc trace của mọi agent, hoặc dùng judge LLM làm cổng chính | Judge không bắt được thành công giả (AUROC ≤ 0,65) [N: False]; giám sát bị lời biện hộ thuyết phục (42–65% trên bài nhiều file) [N: Imp]; tốn 10–15% mỗi bước [N: Comp]. Tín hiệu tất định rẻ hơn và bắt được nhiều hơn |
| Kênh nhắn tự do worker ↔ worker; bầy agent tự tổ chức | Coop: liên lạc không chữa được lệch nghĩa. Cur: phối hợp phẳng tụt năng suất, agent né việc khó. Cog2: không được dùng thật |
| Nhiều agent cùng ghi trên việc dính nhau; chia việc tuần tự thành các làn song song | −39% đến −70% [N: Scale]; −50% [N: Coop]; 16 agent ghi đè nhau trên việc một khối [N: A-CC] |
| Một tầng agent "tích hợp" đứng giữa worker và nhánh chính | Cur đã thử và bỏ: thành nút cổ chai. Tích hợp nên là hàng đợi tất định, như G9 đã định |
| Lời xin duyệt cho thao tác thường; người duyệt từng lần giao việc | Người chấp nhận 93% [N: A-AM]; duyệt từng hành động thêm ma sát mà không chắc thêm an toàn [N: A-Auto] |
| Tự khởi động lại, hoặc nhắc nhiều lần, một agent kẹt trong chính phiên của nó | Lỗi trong context sinh thêm lỗi [N: Exec]; agent sụp hiếm khi tự thoát [N: Vend]. Một lời nhắc, rồi phiên mới |
| Thêm tầng "cho đủ sơ đồ tổ chức" | Mỗi tầng: khoảng 1/16 lời giao lệch, hơn 40% thứ mang theo rơi mất [N: Yield, với các giới hạn đã nêu]; phụ phí token 58–515% [N: Scale]. Tầng chỉ đáng có khi nó giữ context tầng trên sạch, hoặc tách được việc thật sự song song |
| Chỉ một bước kiểm ở cuối cùng của cả cây | Kiểm ở cuối chỉ hơn không kiểm 2,3 điểm; kiểm ở ranh giới giảm lỗi sống sót từ 58,4% xuống 16,2% [N: Snow]. Người kiểm cuối thường chỉ kiểm bề mặt [N: MAST] |
| Tầng trên tóm tắt lại kết quả của tầng dưới rồi bỏ bản gốc | Mỗi bước giữ lại hơn nửa [N: Yield]; "trò chơi điện thoại" [N: A-MA] |
| Coi câu "tôi đã kiểm" của agent là bằng chứng; coi câu "đừng gian lận" trong prompt là hàng rào | 37% báo cáo có khẳng định không trung thực [N: Unf]; "đừng gian lận" không đổi tỉ lệ [N: METR-R]. Thứ có tác dụng là lối thoát hợp lệ và bài kiểm chỉ đọc [N: Imp] |
| Bộ đặc tả nhiều tài liệu, nhiều pha cho mọi việc | Bằng chứng mỏng: EPIC là tương quan; A-HD bỏ chia sprint khi model mạnh lên; OAI bỏ file chỉ dẫn lớn vì lấn context và mau cũ. Giữ lời giao năm phần ở 6.1 |
| Công cụ tự phản biện, tự cải thiện rải ở mọi tầng | Rải công cụ suy xét qua các tầng làm kém hơn chỉ có phân tầng, tốn 1,8–2,7 lần token [N: Delib, chỉ abstract; bằng chứng yếu] |
| Chẩn đoán lỗi về sau bằng cách cho LLM đọc transcript | Đúng agent 53,5%, đúng bước 14,2% [N: WW]. Ghi nguồn gốc lúc sinh ra (8.2) |

Lưu ý về tuổi thọ của chính file này **[S]**: mọi thành phần của khung điều phối đều mã hoá một giả định về điều model chưa tự làm được, và giả định đó cũ đi khi model đổi [N: A-HD]. Mỗi cơ chế ở mục 4 nên có công tắc và một ca đo "bật so với tắt" trên Paseo thật, để lần đổi model của worker kế tiếp (mốc xem lại của B14) cũng là lúc gỡ thứ không còn cần.
