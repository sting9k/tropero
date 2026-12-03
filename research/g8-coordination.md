# G8: fencing, hộp thư theo vai, thư chết, giám sát, peer, lưu trữ và kiểm toán

Ngày: 2026-12-03.

Phạm vi: những gì cần biết trước khi thiết kế G8 ("sổ đăng ký, giám sát, peer cục bộ" trong [ROADMAP.md](../ROADMAP.md)). File gồm bảy chủ đề nghiên cứu, rồi các câu hỏi thiết kế còn mở của G8 kèm phương án. File không quyết định gì. Cột "lấy hay bỏ" là đề xuất của người viết, có ghi cái giá; người quyết định là chủ dự án.

Quy ước đánh dấu:

- **[N]**: dữ kiện lấy từ nguồn đã đọc. Có URL đi kèm.
- **[M]**: dữ kiện lấy từ mã hoặc tài liệu của chính tropero (đường dẫn tương đối trong repo).
- **[S]**: suy luận của người viết. Không nguồn nào đo trực tiếp điều này.

Phần không lặp lại: MAST tổng quát, CooperBench, "Towards a Science of Scaling Agent Systems" (phần số liệu chung), Cognition và bài "Scaling long-running autonomous coding" của Cursor đã có trong [intent-fidelity.md](intent-fidelity.md). Bảng "ai được nhắn ai" và mười chín hệ điều phối đã có trong [orchestrator-survey.md](orchestrator-survey.md). File này chỉ thêm phần mới, hoặc sửa lại cách hiểu khi đọc kỹ hơn (mục 6.2).

---

## 1. Nguồn

Cách đọc: tôi tự đọc các nguồn ở chủ đề 1, 5, 6, 7 và kiểm lại một phần nguồn ở chủ đề 4. Ba agent phụ đọc song song phần còn lại: hệ thống hàng đợi và thư chết (chủ đề 2–3), bài báo về đa agent, và tài liệu các hệ đa agent (chủ đề 4). Cột "Ai đọc" ghi rõ ai đọc. Với nguồn do agent phụ đọc, con số là con số agent phụ trích ra. Tôi đã kiểm lại các nguồn có ghi "đã kiểm" ở cột "Ai đọc".

### 1.1 Chủ đề 1: fencing, thế hệ, lease

| URL | Là gì | Đọc | Ai đọc |
| --- | --- | --- | --- |
| <https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html> | Kleppmann, "How to do distributed locking" (2016) | Hết bài, qua công cụ trích | Tôi |
| <https://static.googleusercontent.com/media/research.google.com/en//archive/chubby-osdi06.pdf> | Burrows, "The Chubby lock service…" (OSDI 2006) | §2.4 (locks and sequencers), §2.6 (bầu primary) | Tôi |
| <https://raft.github.io/raft.pdf> | Ongaro, Ousterhout, "In Search of an Understandable Consensus Algorithm" | §5.1, Hình 3, §8. WebFetch không đọc được PDF; tôi đọc bản trích qua firecrawl | Tôi |
| <https://zookeeper.apache.org/doc/r3.9.3/zookeeperInternals.html> | ZooKeeper Internals | Phần zxid, epoch, kích hoạt leader. Bản `current` trả 404 | Tôi |
| <https://zookeeper.apache.org/doc/r3.9.3/zookeeperProgrammers.html> | ZooKeeper Programmer's Guide | Phần session expiry và Stat/version | Tôi |
| <https://cwiki.apache.org/confluence/display/KAFKA/KIP-98+-+Exactly+Once+Delivery+and+Transactional+Messaging> | KIP-98 (transaction, producer epoch) | Phần fencing và idempotent producer | Tôi |
| <https://cwiki.apache.org/confluence/display/KAFKA/KIP-447%3A+Producer+scalability+for+exactly+once+semantics> | KIP-447 | Phần vấn đề và cách mới | Tôi |
| <https://cwiki.apache.org/confluence/display/KAFKA/KIP-101+-+Alter+Replication+Protocol+to+use+Leader+Epoch+rather+than+High+Watermark+for+Truncation> | KIP-101 (leader epoch) | Phần vấn đề và cơ chế | Tôi |
| <https://github.com/apache/kafka/blob/trunk/clients/src/main/java/org/apache/kafka/common/protocol/Errors.java>, <https://kafka.apache.org/39/javadoc/org/apache/kafka/clients/consumer/KafkaConsumer.html>, <https://kafka.apache.org/39/javadoc/org/apache/kafka/clients/consumer/CommitFailedException.html>, KIP-429, KIP-345 | Mã lỗi fencing và rebalance của Kafka | Đoạn liên quan | Agent phụ |

### 1.2 Chủ đề 2–3: hộp thư theo tên, thư chết

Mọi nguồn trong bảng này do agent phụ đọc. Trang chính `kafka.apache.org/documentation` dựng bằng JS nên không đọc được; agent phụ đọc file markdown và mã trong repo `apache/kafka` thay vào đó. Một số trang của docs.temporal.io có chèn lời dặn gửi cho AI agent, bảo gọi các endpoint riêng của trang; agent phụ không làm theo, và file này không dùng phần đó.

| Hệ | URL chính | Đọc |
| --- | --- | --- |
| Erlang/OTP | <https://www.erlang.org/doc/apps/erts/erlang.html#register/2>, <https://www.erlang.org/doc/system/ref_man_processes.html>, <https://www.erlang.org/doc/apps/kernel/global.html>, <https://www.erlang.org/doc/apps/stdlib/supervisor.html>, <https://www.erlang.org/doc/system/sup_princ.html> | Phần liên quan |
| Akka Cluster Singleton | <https://doc.akka.io/libraries/akka-core/current/typed/cluster-singleton.html> | Cả trang |
| Orleans | <https://learn.microsoft.com/en-us/dotnet/orleans/host/grain-directory>, <https://learn.microsoft.com/en-us/dotnet/orleans/implementation/messaging-delivery-guarantees> | Cả trang |
| Temporal | <https://docs.temporal.io/encyclopedia/workflow-message-passing>, <https://docs.temporal.io/handling-messages>, <https://docs.temporal.io/sending-messages>, <https://docs.temporal.io/workflow-execution/limits> | Phần liên quan |
| RabbitMQ | <https://www.rabbitmq.com/docs/consumers#single-active-consumer>, <https://www.rabbitmq.com/docs/confirms>, <https://www.rabbitmq.com/docs/queues>, <https://www.rabbitmq.com/docs/quorum-queues>, <https://www.rabbitmq.com/docs/dlx> | Phần liên quan |
| Kafka consumer group, Connect | KIP-429, KIP-345, `design.md`, `ConnectorConfig.java`, `DeadLetterQueueReporter.java`, `ShareGroupConfig.java` trong repo `apache/kafka` | Phần liên quan |
| Spring for Apache Kafka | <https://docs.spring.io/spring-kafka/reference/retrytopic/how-the-pattern-works.html>, <https://docs.spring.io/spring-kafka/reference/kafka/annotation-error-handling.html> | Phần liên quan |
| Uber Engineering | <https://www.uber.com/blog/reliable-reprocessing/> | Hết bài, qua firecrawl (curl bị 406) |
| AWS SQS | <https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/sqs-dead-letter-queues.html>, `FIFO-queues-understanding-logic.html`, `sqs-visibility-timeout.html`, `FIFO-key-terms.html`, API `SetQueueAttributes`, `StartMessageMoveTask`, `ReceiveMessage` | Phần liên quan |
| Azure Service Bus | <https://learn.microsoft.com/en-us/azure/service-bus-messaging/service-bus-dead-letter-queues>, `message-sessions`, `message-deferral`, `message-transfers-locks-settlement` | Phần liên quan |
| NServiceBus | <https://docs.particular.net/nservicebus/recoverability/>, <https://docs.particular.net/nservicebus/messaging/headers>, <https://docs.particular.net/servicepulse/intro-failed-messages> | Phần liên quan |
| Parking lot | <https://docs.spring.io/spring-cloud-stream/reference/rabbit/rabbit_dlq.html> | Phần ví dụ |

### 1.3 Chủ đề 4: bài báo và hệ đa agent

| URL | Là gì | Đọc | Ai đọc |
| --- | --- | --- | --- |
| <https://arxiv.org/html/2406.07155> | MacNet, "Scaling LLM-based Multi-Agent Collaboration" | Thân bài §2–3, không đọc phụ lục | Agent phụ |
| <https://arxiv.org/html/2308.10848> | AgentVerse | Hết HTML, cả phụ lục E | Agent phụ |
| <https://arxiv.org/html/2406.02818> | Chain of Agents | Thân bài, §5 ablation | Agent phụ |
| <https://arxiv.org/html/2410.11782> | G-Designer | Thân bài, bảng | Agent phụ |
| <https://arxiv.org/html/2410.02506> | AgentPrune, "Cut the Crap" | Thân bài, phụ lục G, H | Agent phụ |
| <https://arxiv.org/html/2410.07283> | Prompt Infection | Hết bài | Agent phụ |
| <https://arxiv.org/html/2503.13657> | MAST (chỉ nhóm FC2) | §4 FC2, phụ lục A.2, G, H, J | Agent phụ |
| <https://arxiv.org/abs/2408.00989> | "On the Resilience of LLM-Based Multi-Agent Collaboration with Faulty Agents" | Thân bài, phụ lục C.5, C.6, D | Agent phụ |
| <https://arxiv.org/abs/2410.15686> | NetSafe | Phần kết quả chính | Agent phụ |
| <https://arxiv.org/abs/2509.05396> | "Talk Isn't Always Cheap" | Các mục chính | Agent phụ |
| <https://arxiv.org/abs/2605.00914> | "The Cost of Consensus" | Các mục chính | Agent phụ |
| <https://arxiv.org/abs/2609.39146> | MADBench | §3–4, một phần | Agent phụ |
| <https://arxiv.org/abs/2512.08296> | "Towards a Science of Scaling Agent Systems" | Bảng hồi quy, Bảng 5, §4.4, giới hạn | Agent phụ; **tôi đã kiểm** Bảng 5 và hệ số khuếch đại lỗi |
| <https://code.claude.com/docs/en/agent-teams> | Claude Code agent teams | Hết trang | Agent phụ; **tôi đã kiểm** |
| <https://code.claude.com/docs/en/cross-session-messaging> | Claude Code cross-session messaging | Một phần | Agent phụ |
| GitHub `anthropics/claude-code` issue #25383, #39651, #47930, #50779, #77595, #85047, #85963, #104870 | Lỗi của agent teams | Thân issue | Agent phụ |
| <https://github.com/gastownhall/gastown> (`docs/design/mail-protocol.md`, `docs/design/escalation.md`, `docs/glossary.md`, `templates/witness-CLAUDE.md`, `internal/nudge/queue.go`, `internal/mail/delivery.go`) và issue #584, #1031, #1256, #2038, #4607, #4788 | Gas Town | Phần liên quan | Agent phụ |
| <https://openai.github.io/openai-agents-python/handoffs/> và issue #847, #2171, #4614 | OpenAI Agents SDK | Phần liên quan | Agent phụ |
| README của `langchain-ai/langgraph-supervisor-py` và `langgraph-swarm-py`, issue swarm #6, supervisor #35, #152, #208 | LangGraph | Hết README | Agent phụ |
| <https://www.langchain.com/blog/benchmarking-multi-agent-architectures> | Benchmark supervisor, swarm, một agent | Hết bài. **Số chính xác chỉ có trong biểu đồ, không trích được** | Agent phụ |
| <https://microsoft.github.io/autogen/stable/> (core: topics và subscriptions, agent identity) | AutoGen Core | Phần liên quan | Agent phụ |
| <https://github.com/a2aproject/A2A> (`docs/specification.md`, `a2a.proto`) | A2A v1.0.0 | §1, §3, §4.3 | Agent phụ |
| <https://www.anthropic.com/engineering/multi-agent-research-system> | Anthropic, hệ nghiên cứu đa agent | Hết bài | Agent phụ |
| <https://cursor.com/blog/self-driving-codebases> | Cursor (2026-02-05) | Phần về worker và integrator | Agent phụ; **tôi đã kiểm** |
| <https://www.anthropic.com/engineering/building-c-compiler> | Anthropic, trình biên dịch C viết bằng 16 agent | Phần phối hợp | Agent phụ |

### 1.4 Chủ đề 5: giám sát

| URL | Là gì | Đọc | Ai đọc |
| --- | --- | --- | --- |
| <https://arxiv.org/abs/2503.11926> | Baker và cộng sự (OpenAI), "Monitoring Reasoning Models for Misbehavior…" | 6 đoạn: §2, §3, phụ lục bảng 2 | Tôi (công cụ trích đoạn) |
| <https://arxiv.org/abs/2506.15740> | SHADE-Arena | 6 đoạn: §3.4, §4, phụ lục J, L, M | Tôi |
| <https://arxiv.org/abs/2510.09462> | "Adaptive Attacks on Trusted Monitors Subvert AI Control Protocols" | 4 đoạn: §4.1–4.3, phụ lục F | Tôi |
| <https://arxiv.org/abs/2609.19587> | "Red-Teaming Auto Mode: Improving Blocking Classifiers Against Malign Coding Agents" | 5 đoạn: §3.2–3.3, §4.4–4.8, phụ lục A.1 | Tôi |
| <https://arxiv.org/abs/2505.08638> | TRAIL (gỡ lỗi trên trace dài) | 4 đoạn: bảng 1–3, §4.3, §5.1 | Tôi |
| <https://arxiv.org/abs/2602.05066>, <https://arxiv.org/abs/2610.24052>, <https://arxiv.org/abs/2508.19461>, <https://arxiv.org/abs/2607.02514>, <https://arxiv.org/abs/2605.09684> | Agent-as-a-Proxy, MiniLab, MRT, Distributed attacks, MonitoringBench | **Chỉ abstract** | Tôi |

### 1.5 Chủ đề 6–7: lưu trữ, kiểm toán, khử trùng cảnh báo

| URL | Là gì | Đọc |
| --- | --- | --- |
| <https://www.sqlite.org/pragma.html> | SQLite PRAGMA | 100 000 trên 101 343 ký tự; phần cần dùng nằm trong đó |
| <https://www.sqlite.org/wal.html> | SQLite WAL | Hết trang |
| <https://www.sqlite.org/lang_vacuum.html> | SQLite VACUUM | Hết trang |
| <https://docs.kurrent.io/server/v25.0/features/streams.html> | KurrentDB (EventStoreDB): stream, xoá, scavenge | Phần xoá và metadata lưu giữ |
| <https://raw.githubusercontent.com/apache/kafka/trunk/docs/design/design.md> | Kafka log compaction | Phần Log Compaction |
| <https://www.w3.org/TR/prov-primer/> | W3C PROV Primer | Phần khái niệm. Primer không bàn `wasInformedBy` |
| `docs/gen-ai/gen-ai-agent-spans.md` trong <https://github.com/open-telemetry/semantic-conventions-genai> | OpenTelemetry GenAI, span cho agent | Phần span và thuộc tính. Trang cũ trên opentelemetry.io chỉ còn dòng báo đã chuyển |
| <https://docs.pagerduty.com/developer/send-alert-event> | PagerDuty, khử trùng cảnh báo bằng `dedup_key` | Phần Alert De-Duplication |
| <https://prometheus.io/docs/alerting/latest/configuration/> | Alertmanager, tuỳ chọn route | 100 000 ký tự đầu. Trang tổng quan không nói cách định danh một cảnh báo |

### 1.6 Không đọc được, hoặc chỉ đọc một phần

- `kafka.apache.org/documentation`: trang dựng bằng JS. Đọc file markdown trong repo thay vào.
- `zookeeper.apache.org/doc/current/...`: 404. Đọc bản r3.9.3.
- LangChain benchmark: số liệu chỉ nằm trong biểu đồ. Chỉ dùng phần lời ("gần 50%").
- Các bài blog bên thứ ba về chi phí của agent teams (Towards AI, Morph, MindStudio): không đọc.
- MAST: tổng của nhóm FC2 chỉ có trong hình. Con số 32,35% trong file này là tổng các mode do agent phụ tự cộng.
- NetSafe: không xác định được agent tấn công có nằm ở tâm của topo sao hay không (bố cục chỉ có trong hình).
- Năm bài ở cuối mục 1.4: chỉ đọc abstract.
- Alertmanager: không đọc được cách tính dấu vân (fingerprint) của một cảnh báo.

### 1.7 Tài liệu và mã của tropero đã đọc

[ROADMAP.md](../ROADMAP.md) (D6, D11, D18, D20, D21, D32, D50–D55, G8–G10, nợ kỹ thuật); [synthesis.md](synthesis.md); [orchestrator-survey.md](orchestrator-survey.md) mục G8; [intent-fidelity.md](intent-fidelity.md) mục 4.3. Mã: `packages/runtime/src/outbox.ts`, `packages/mcp/src/handler.ts`, `packages/ledger/src/ledger.ts` (`renewSession`, `reopenSession`, `resolveToken`, `failMessage`, `prune`, `maintain`), `packages/ledger/src/schema.ts` (bảng `outbox`, `receipts`, `tokens`), `packages/orchestrator/src/orchestrator.ts` (`dispatch`).

---

## 2. Tóm tắt: tám điều nên đổi thiết kế G8

1. **Token fencing phải được kiểm ở nơi giữ tài nguyên, trên mọi lần ghi.** Kiểm ở bên cấp token, hay để người giữ vai tự hỏi "mình còn là người giữ không", đều không đủ. Kafka kiểm epoch trên mọi lần commit. Raft từ chối mọi RPC mang term cũ. Chubby bắt server nhận lệnh tự kiểm sequencer [N]. Với tropero, "nơi giữ tài nguyên" là chính daemon. Một process cộng SQLite nên việc kiểm nằm gọn trong giao dịch, không cần đồng hồ [S]. Phần daemon **không** fence được là tác động ngoài daemon của phiên cũ: sửa file, git, shell. Phần này cần làm theo kiểu thu hồi xong mới giao, tức chờ phiên cũ dừng lượt [N Chubby lock-delay, Akka hand-over; S].
2. **Không hệ nào giao đúng một lần khi đổi người giữ.** Các hệ tốt đều làm "chỉ một người được ghi" (fencing), giao ít nhất một lần, gắn cờ "giao lại", và để bên nhận khử trùng bằng khoá [N RabbitMQ, Kafka, Orleans, Temporal]. Agent LLM nhận trùng thì tốn một lượt và có thể làm hai lần, nên tin giao lại phải nói rõ là giao lại, và tool của vai phải idempotent [S].
3. **Hộp thư đi hôm nay không có trần gửi lại.** Tin `queue` được gửi lại mãi, giãn tới 10 phút. Tin cho phiên gốc đã mất thì hoãn mãi. Tin đã `failed` vẫn giữ các ghi chú và kết quả gắn vào nó, nên chúng không bao giờ quay lại lô sau [M]. Ngành dùng trần từ 5 tới 24 lần, và chỉ chặn đầu hàng theo khoá, không theo cả hàng [N]. Mỗi lần gửi lại tin cho LLM tốn một lượt. Vì vậy nên đặt trần nhỏ, đếm riêng từng loại lỗi, và khi tin thành thư chết thì nhả các mục đã gắn vào nó ra [S].
4. **Kênh ngang hàng có chi phí đã đo, chưa có lợi ích đã đo.** Hệ lai (phân cấp cộng kênh peer) tốn 515% chi phí phối hợp so với 285% của hệ tập trung, và không hơn có ý nghĩa thống kê (p = 0,542). Thông báo rảnh và lời xác nhận vòng vo chiếm 13–22% token đầu vào của lead trong một lần đo của người dùng agent teams. Agent thấy câu trả lời của 2 bạn đã theo số đông tới 69–85% [N]. Nên giữ "worker không nhắn worker", và hoãn `message_peer` tới sau cửa dùng thật [S].
5. **Sửa một cách dùng số liệu cũ.** Hệ số khuếch đại lỗi 17,2 / 7,8 / 4,4 của "Scaling Agent Systems" mất ý nghĩa thống kê khi đưa các chỉ số phối hợp khác vào mô hình (β = 0,014, p = 0,658); tôi đã kiểm trong bài [N]. Bằng chứng tốt hơn cho "đi qua chủ" là thí nghiệm agent lỗi: cấu trúc phân cấp giảm 5,5 điểm, phẳng 10,5, tuyến tính 23,7 [N 2408.00989].
6. **Giám sát đọc transcript là một bề mặt tiêm lệnh, và transcript dài làm giám sát kém đi.** Đã đo được các việc sau [N]: GPT-4.1 làm monitor chấm 0 điểm nghi ngờ cho cả 375 mẫu có backdoor khi có lệnh tiêm; tấn công tiêm lệnh thành công 79% trên monitor chặn hành động của hai công cụ lập trình sản xuất; cách trình bày cứng (mỗi bản ghi JSON trong một thẻ mang id ngẫu nhiên) gần như chặn hết; trên trace dài, model tốt nhất chỉ định vị đúng lỗi 5–18% tuỳ bộ (11% gộp). Vì vậy `inspect_staff` nên trả sự thật từ sổ cái. Transcript chỉ đọc theo cửa sổ có trần và có khung, còn đầu ra của tool là tuỳ chọn [S].
7. **Lưu trữ: quyết định về `auto_vacuum` phải làm trước.** SQLite chỉ bật được `auto_vacuum` trước khi tạo bảng; bật sau thì phải `VACUUM`, cần tới gấp đôi dung lượng file và không được có giao dịch mở [N]. Mô hình đúng cho sổ cái vốn là bằng chứng là giữ tổng và tombstone, bỏ chi tiết, niêm phong phần bỏ bằng băm, và không bao giờ xoá thứ còn được tham chiếu [N Kafka compaction, KurrentDB; S].
8. **Khử trùng tin và cảnh báo có khuôn đã dùng rộng rãi.** Một cảnh báo đang mở hút mọi lần kích hoạt cùng khoá; sau khi đóng, lần kích hoạt mới là cảnh báo mới [N PagerDuty]. Đã có lỗi thật: 9 thư giống hệt nhau trong khoảng một giờ (Gas Town #4788); Claude Code bỏ tin lặp giống hệt trong một quãng ngắn [N]. tropero nên có băm nội dung trên tin, và dấu vân trạng thái trên cảnh báo [S].

---

## 3. Chủ đề 1: fencing, thế hệ, lease

### 3.1 Dữ kiện

**Kleppmann** [N, <https://martin.kleppmann.com/2016/02/08/how-to-do-distributed-locking.html>]

- Token fencing là một số tăng dần mỗi lần một client lấy được khoá. Dịch vụ khoá cấp số này.
- Ví dụ: client 1 lấy lease với token 33 rồi bị dừng (GC). Lease hết hạn, client 2 lấy với 34 và ghi. Client 1 tỉnh dậy, ghi với 33. Nơi lưu trữ đã thấy 34 nên từ chối.
- **Nơi lưu trữ phải tự kiểm token**, và từ chối mọi lần ghi có token lùi. Thiếu bước này, lần ghi cũ được nhận và dữ liệu hỏng. Không có cách nào khác ngăn được tình huống client bị dừng, hay gói tin bị trễ tuỳ ý (có sự cố GitHub trễ khoảng 90 giây).
- Lý do dừng: GC dừng cả thế giới có thể tới vài phút, page fault, tranh CPU, SIGSTOP. Đồng hồ có thể nhảy.
- Thuật toán dựa vào giả định thời gian (trễ có trần, dừng có trần, sai số đồng hồ có trần) có thể cấp khoá cho hai client cùng lúc khi giả định vỡ. Raft và Paxos không dựa vào thời gian cho tính an toàn.
- Với ZooKeeper, dùng `zxid` hoặc số phiên bản của znode làm token được. HBase từng gặp đúng lỗi này: lease hết hạn trong lúc GC mà client vẫn sửa.
- Khoá vì hiệu quả (tránh làm trùng việc, hỏng thì chỉ tốn thêm) khác khoá vì đúng đắn (hỏng là dữ liệu hỏng). Khoá vì đúng đắn bắt buộc phải có fencing trên mọi lần truy cập tài nguyên.

**Chubby** [N, <https://static.googleusercontent.com/media/research.google.com/en//archive/chubby-osdi06.pdf>, §2.4, §2.6]

- Bài nêu đúng kịch bản zombie: process giữ khoá L gửi yêu cầu R rồi chết. Process khác lấy L và làm việc. R tới muộn và được xử lý mà không còn L bảo vệ.
- Thêm số thứ tự vào mọi tương tác của một hệ có sẵn thì quá tốn. Chubby chỉ thêm vào các tương tác có dùng khoá: người giữ khoá xin một **sequencer**, gồm tên khoá, chế độ (độc quyền hay dùng chung) và **số thế hệ của khoá**. Client chuyển sequencer cho server nhận lệnh. Server kiểm sequencer còn hiệu lực không, bằng cache Chubby của nó, hoặc so với sequencer mới nhất nó từng thấy; không hợp lệ thì từ chối.
- Với server không kiểm được sequencer, Chubby có **lock-delay**: khoá rời tay vì người giữ chết hoặc mất liên lạc thì không ai lấy được trong một quãng, tối đa một phút. Bài tự gọi cách này là không hoàn hảo, chỉ chống các sự cố thường ngày do tin trễ và khởi động lại.
- Mẫu bầu primary (§2.6): primary lấy sequencer rồi chuyển cho các server nó nói chuyện cùng. Server dùng `CheckSequencer()` để xác nhận nó vẫn là primary. Dịch vụ không kiểm được thì dùng lock-delay.

**Raft** [N, <https://raft.github.io/raft.pdf>]

- §5.1: term là đồng hồ logic. Mỗi server giữ term hiện tại, tăng đơn điệu, và gửi kèm term mỗi lần giao tiếp. Thấy term lớn hơn thì cập nhật. Leader hay candidate thấy term của mình cũ thì về follower ngay. Yêu cầu mang term cũ thì bị từ chối.
- Hình 3: mỗi term có nhiều nhất một leader (Election Safety).
- §8: Raft có thể chạy một lệnh hai lần, ví dụ leader chết sau khi commit nhưng trước khi trả lời, rồi client gửi lại cho leader mới. Cách chữa: client gán **số thứ tự duy nhất** cho mỗi lệnh. State machine nhớ số mới nhất đã chạy của từng client, kèm câu trả lời, và trả lại ngay khi gặp số đã chạy.
- §8: lệnh chỉ đọc có thể trả dữ liệu cũ nếu leader đã bị thay mà không biết. Leader phải kiểm mình chưa bị phế trước khi trả lời, bằng một vòng heartbeat với đa số. Dùng lease thay vòng heartbeat thì phải dựa vào giả định sai số đồng hồ có trần.

**ZooKeeper** [N, Internals và Programmer's Guide r3.9.3]

- `zxid` 64 bit: 32 bit cao là epoch, 32 bit thấp là bộ đếm. Leader mới lấy epoch e của zxid cao nhất nó thấy và bắt đầu từ (e+1, 0). Mỗi epoch ứng với một lần đổi leader.
- Follower chỉ theo một leader tại một thời điểm. Đề xuất chưa commit của epoch cũ bị bỏ. Kích hoạt leader bảo đảm mỗi epoch chỉ một leader dùng.
- Tài liệu có ghi một ngoại lệ: hai server có thể cùng tưởng mình là leader nếu timeout TCP ngắn hơn `syncLimit * tickTime`.
- Session hết hạn do cluster quyết, không do client. Client bị cắt mạng không biết mình hết hạn cho tới khi nối lại. Khi hết hạn, mọi ephemeral node của session bị xoá.
- Mỗi znode có `version`. Lệnh cập nhật và xoá mang phiên bản mong đợi; không khớp thì thất bại. Đây là compare-and-set.

**Kafka** [N, KIP-98, KIP-447, KIP-101, Errors.java, javadoc]

- KIP-98: `initTransactions` tăng epoch của producer có cùng `transactional.id`, để mọi instance zombie cũ bị chặn. Giao dịch dở của instance cũ bị huỷ, hoặc được làm cho xong. Instance cũ nhận `ProducerFencedException`; phía broker có mã `InvalidProducerEpoch`. Coordinator của giao dịch kiểm PID và epoch. Coordinator của consumer group kiểm `TxnOffsetCommit`.
- KIP-98, producer idempotent: số thứ tự theo từng (PID, partition). Broker nhớ số mới nhất. Số thấp hơn là bản trùng, bỏ qua được. Số cao hơn nghĩa là mất tin, và là lỗi chết.
- KIP-447: fencing chỉ bằng `transactional.id` giả định mỗi producer giữ cố định một tập partition. Khi consumer group chia lại partition thì giả định đó vỡ. Cách mới: `TxnOffsetCommit` mang `GenerationId`, `MemberId`, `GroupInstanceId`, để coordinator kiểm như một lần commit offset thường. Client đã bị đá khỏi group mà vẫn commit thì bị chặn ngay.
- KIP-101: leader epoch là số 32 bit, đóng lên **mỗi batch tin**. Mỗi replica giữ bảng epoch → offset bắt đầu. Follower hỏi leader offset cuối của epoch nó biết (`OffsetForLeaderEpoch`) rồi cắt log tới đó. Vấn đề cũ là cắt theo high watermark làm mất tin đã commit.
- Consumer group: `CommitFailedException` không thử lại được, vì partition có thể đã thuộc member khác. Các mã lỗi fencing gồm `ILLEGAL_GENERATION` (22), `FENCED_INSTANCE_ID` (82), `FENCED_MEMBER_EPOCH` (110), `STALE_MEMBER_EPOCH` (113). KIP-429 (cooperative rebalance) thu hồi partition khỏi chủ cũ rồi mới giao cho chủ mới, qua một vòng rebalance phụ.

### 3.2 Token đi theo cái gì, kiểm ở đâu, kiểm một phía thì vỡ gì

| Câu hỏi | Các hệ trả lời thế nào | Nguồn |
| --- | --- | --- |
| Token đi kèm cái gì | Mọi lần ghi dưới quyền khoá (Kleppmann, Chubby); mọi RPC (Raft); mọi batch tin (KIP-101); mọi lần commit offset và giao dịch (KIP-98, KIP-447) | [N] mục 3.1 |
| Ai cấp | Một bên duy nhất có thứ tự toàn phần: dịch vụ khoá, quorum, coordinator | [N] |
| Ai kiểm | Bên giữ tài nguyên, trên từng yêu cầu. Người giữ khoá tự kiểm là chưa đủ: Raft phải đi một vòng tới đa số chỉ để đọc | [N] |
| Chỉ bên cấp token làm việc, nơi lưu trữ không kiểm | Lần ghi của zombie được nhận; HBase từng hỏng đúng như vậy | [N Kleppmann] |
| Kiểm lần ghi, không kiểm lần đọc | Leader cũ trả dữ liệu cũ | [N Raft §8] |
| Kiểm lần commit, không kiểm tác động phụ | Consumer zombie vẫn xử lý xong batch trước khi commit bị chặn. Ứng dụng thấy bản trùng (giao ít nhất một lần); KIP-98 phải đưa cả đầu ra vào giao dịch mới chặn được | [N Kafka javadoc, KIP-98] |
| Nơi nhận không kiểm được | Chubby dùng lock-delay: chờ một quãng sau khi người giữ mất tích. Bài tự gọi là không hoàn hảo | [N Chubby] |
| Dựa vào lease có hạn | An toàn phụ thuộc giả định về đồng hồ và độ dừng của process | [N Kleppmann, Raft §8] |

### 3.3 tropero hôm nay

- Mỗi phiên tropero có token MCP; `resolveToken` chuyển token thành `SessionId` [M `packages/mcp/src/handler.ts`, `ledger.ts`].
- Đổi phiên host (`renewSession`, D32): `generation` tăng một, và mọi token của phiên bị thu hồi trừ `keepTokenHash`. Lời gọi tool từ phiên host cũ vì vậy bị 401. Đây đã là fencing ở cửa MCP cho trường hợp đổi phiên host dưới **cùng** một phiên tropero [M].
- `reopenSession` (D21) tăng `generation` và **cho token cũ hiệu lực lại**, vì token nằm sẵn trong cấu hình MCP của phiên trên host [M]. Vậy token không phải một token fencing theo thế hệ: cùng một chuỗi token sống qua nhiều thế hệ.
- Biên nhận chỉ đọc trong transcript của `host_session_id` hiện tại [M `outbox.ts`]. Vì vậy biên nhận đã gắn với phiên host.
- `ticket` của D18 là token fencing cho báo cáo: báo cáo mang ticket cũ bị từ chối [M ROADMAP D18].
- Lệnh dừng ghi ý định kèm `generation`; tiến trình sau so thế hệ trước khi làm nốt [M `orchestrator.ts`, khoảng dòng 1069–1173].
- Lease của sổ cái (D20) chặn hai daemon cùng chạy [M].

### 3.4 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| Mỗi vai có một bản ghi người giữ: `(role, holder_session_id, epoch)`. Epoch tăng mỗi lần đổi người, trong cùng giao dịch với việc đổi | G8 | **Lấy** | Là sequencer của Chubby và epoch của ZooKeeper. Một process, một SQLite: giao dịch là thứ tự toàn phần, không cần lease hay đồng hồ cho phần trong daemon [S]. Giá: một bảng, một cột |
| Kiểm `(caller == holder, epoch == hiện tại)` ở **mọi tool hành động nhân danh vai**, trong cùng giao dịch với lần ghi | G8 (lõi), G9 (`delegate_work`, `integrate_branch`), G10 | **Lấy** | Nơi lưu trữ phải tự kiểm [N Kleppmann, Chubby]. Chỉ dựa vào thu hồi token thì `reopenSession` mở lại token cũ [M]. Giá: một câu SQL mỗi lời gọi |
| Biên nhận của tin gửi vai chỉ tính khi tin vào một lượt của người giữ ở epoch đã nhận nó, và trước khi đổi người được ghi | G8 | **Lấy** | Giống commit offset mang generation [N KIP-447]. Không có điều này thì biên nhận tới muộn từ người giữ cũ sẽ đóng một tin mà người giữ mới chưa thấy [S] |
| Tin do vai gửi đi mang epoch của người gửi; tin tới sau khi người gửi đã mất vai thì mang nhãn "từ người giữ trước" | G8 | **Lấy nhẹ** | Giống batch mang leader epoch [N KIP-101]. Không chặn tin: thông tin của người giữ cũ vẫn có thể đúng, chỉ cần người nhận biết nguồn [S] |
| Nhúng epoch vào dấu của tin (`messageMarker`) | G8 | **Cân nhắc** | Rẻ, và cho phép đọc transcript là biết epoch nào đã thấy tin. Nhưng dấu đang là chuỗi bất biến của tin, và đổi định dạng thì phải giữ tương thích với dấu cũ [S] |
| Thu hồi xong mới giao: khi đổi người giữ, chặn phiên cũ (thu hồi tool của vai, chờ lượt đang chạy kết thúc hoặc dừng nó), đọc biên nhận lần cuối, **rồi mới** tăng epoch và nhả thư | G8, G9 ("thay người giữ vai Manager giữa chừng") | **Lấy** | Tác động ngoài daemon (file, git, shell) không fence được bằng token [N Kafka: tác động phụ của consumer zombie]. Chờ phiên cũ dừng là lock-delay của Chubby, và hand-over của Akka (singleton cũ dừng xong mới tạo cái mới) [N]. Giá: một quãng không ai giữ vai; tin nằm chờ trong lúc đó |
| `integrate_branch` bằng `git update-ref <ref> <mới> <cũ mong đợi>` | G9 | **Giữ** (đã có trong synthesis) | Đây chính là compare-and-set theo phiên bản (`version` của ZooKeeper) ở tầng Git: fencing cho tác động mà daemon không thấy [S] |
| Tool của vai nhận khoá idempotent (số thứ tự của lần gọi) và nhớ câu trả lời | G9, G10 | **Lấy cho tool có tác động** (`delegate_work`, `prepare_repository`) | Raft §8: client gửi lại sau khi đổi leader thì lệnh chạy hai lần nếu không có số thứ tự [N]. Agent LLM hay gọi lại một tool sau khi lượt bị cắt [S]. Giá: thêm một tham số vào lược đồ, tính vào trần bề mặt tool (D36) |
| Lease có hạn theo thời gian cho người giữ vai | G8 | **Bỏ** | Daemon là trọng tài duy nhất, không có hai bên cần hẹn giờ với nhau. Lease theo đồng hồ chỉ thêm giả định thời gian [N Kleppmann; S] |
| Dặn trong prompt "nếu không còn là Manager thì đừng làm gì" | – | **Bỏ** | Bên giữ khoá tự kiểm là thứ mọi nguồn coi là không đủ [N] |

---

## 4. Chủ đề 2: hộp thư gửi tới vai, không tới phiên

### 4.1 Dữ kiện

**Erlang/OTP** [N, erlang.org]

- `register/2` gắn một atom với một pid. Tên tự gỡ khi process kết thúc.
- Gửi `Name ! Msg` tới một tên chưa đăng ký thì `badarg`. Đó là trường hợp duy nhất mà gửi báo lỗi; gửi tới một pid đã chết thì không báo gì.
- Thứ tự chỉ bảo đảm theo từng cặp người gửi → người nhận, và tin có thể mất.
- `global`: tên chép lên mọi node, đăng ký là "hết hoặc không". Khi hai mạng nối lại mà trùng tên, hàm giải quyết mặc định chọn ngẫu nhiên một pid và **giết** pid kia.
- Supervisor: quá `intensity` lần khởi động lại trong `period` giây (mặc định 1 lần trong 5 giây) thì supervisor giết mọi con, tự thoát, và đẩy lỗi lên cấp trên.
- Agent phụ ghi rõ: tài liệu không có câu nào nói "hộp thư mất khi process chết". Điều đó là suy luận, vì hàng tin thuộc về process.

**Akka Cluster Singleton** [N, <https://doc.akka.io/libraries/akka-core/current/typed/cluster-singleton.html>]

- Singleton chạy trên node cũ nhất. Khi đổi node có một quãng ngắn không có singleton nào. Node rời đi êm thì có hand-over: singleton cũ dừng hẳn rồi cái mới mới khởi động. Node chết thì phải chờ node bị gỡ khỏi cluster.
- Proxy đệm tin trong lúc chưa có singleton: `buffer-size` mặc định 1000, tối đa 10 000. Đầy thì **bỏ tin cũ nhất**.
- Tài liệu nói thẳng là tin có thể mất. Muốn giao ít nhất một lần thì singleton phải xác nhận và client phải gửi lại.
- Chia cluster (split brain) mà downing không đúng thì mỗi phần chạy một singleton. Lease (mặc định tắt) là lớp chặn cuối: không có lease thì không tạo singleton; mất lease thì singleton bị dừng.

**Orleans** [N, learn.microsoft.com]

- Mở đầu tài liệu hứa mỗi grain có nhiều nhất một activation. Nhưng directory mặc định (phân tán, nhất quán cuối cùng) cho phép đôi khi có hai activation khi cluster bất ổn.
- Directory nhất quán mạnh (Orleans 10.0) đang ở dạng preview.
- Giao tin mặc định là **nhiều nhất một lần**, có timeout (mặc định 30 giây), không tự gửi lại. Bật gửi lại thì thành ít nhất một lần, mà Orleans không lưu bền danh sách tin đã tới nên không khử trùng được.

**Temporal** [N, docs.temporal.io]

- Signal gửi theo Workflow ID. Lệnh gửi trả về khi server đã nhận. Signal được ghi vào Event History thành sự kiện `WorkflowExecutionSignaled`, nên bền. Không cần worker nào đang chạy.
- Worker chết thì worker khác phát lại history.
- Mỗi lần workflow thức, signal được xử lý theo thứ tự nhận.
- Signal tới đúng lúc workflow đang kết thúc thì server từ chối việc kết thúc và tạo task mới chứa signal đó. Riêng Go SDK: workflow không rút hết kênh trước khi trả về thì mất signal.
- Signal **không** được khử trùng theo khoá của ứng dụng. Tài liệu khuyên gửi kèm khoá idempotent và tự khử trùng trong workflow.
- Signal-With-Start: có execution đang chạy thì gửi signal, không thì khởi động rồi gửi.

**RabbitMQ Single Active Consumer** [N, rabbitmq.com]

- Chỉ một consumer nhận tin; nó chết thì queue chuyển sang consumer khác.
- Tin chưa ack được trả về queue khi kênh đóng, và được giao lại kèm cờ `redelivered`. Cờ này chỉ là gợi ý, nhưng không có cờ thì chắc chắn tin chưa ai thấy.
- Với quorum queue, consumer có ưu tiên cao hơn chỉ thành active sau khi mọi tin của consumer cũ đã được ack.
- Tài liệu khuyên consumer idempotent. Có một trang ghi lần chọn consumer đầu là ngẫu nhiên, trang khác ghi là người đăng ký đầu; hai câu mâu thuẫn.

**Kafka consumer group** [N]

- Partition đổi chủ khi member không gửi heartbeat trong `session.timeout.ms`, hoặc không poll trong `max.poll.interval.ms`.
- Commit của member cũ bị chặn bằng generation. Member mới đọc từ offset đã commit cuối, nên **batch cuối có thể bị xử lý lại**.
- Thứ tự chỉ trong một partition, nghĩa là theo khoá.
- Static membership (KIP-345): hai instance trùng `group.instance.id` thì một bị chặn (`FencedInstanceIdException`).

**SQS FIFO** [N, docs.aws.amazon.com]

- Tin cùng `MessageGroupId` đi lần lượt. Khi một tin của nhóm đang được xử lý, các tin sau của nhóm bị chặn cho tới khi nó bị xoá hoặc hết visibility timeout (mặc định 30 giây, tối đa 12 giờ).
- Deduplication ID có cửa sổ 5 phút.
- Thứ tự chỉ trong nhóm. Tài liệu nói không có bảo đảm tuyệt đối rằng tin không bị giao lại trong thời gian ẩn.

### 4.2 So sánh khi người giữ đổi

| Hệ | Địa chỉ | Khi không ai giữ | Khi đổi người | Trùng và mất |
| --- | --- | --- | --- | --- |
| Erlang `register` | Tên cục bộ | Gửi lỗi `badarg` | Người mới đăng ký lại tên | Tin trong hộp của người cũ mất cùng process [suy luận của agent phụ] |
| Akka singleton | Proxy | Đệm 1000, đầy thì bỏ tin cũ nhất | Hand-over: dừng cái cũ rồi mới tạo cái mới | Có thể mất; muốn ít nhất một lần thì tự xác nhận và gửi lại |
| Orleans | Grain id (ảo) | Grain được kích hoạt khi có tin | Kích hoạt lại ở silo khác | Mặc định nhiều nhất một lần; đôi khi có hai activation |
| Temporal | Workflow ID | Signal nằm trong history, không cần worker | Worker mới phát lại history | Bền; phải tự khử trùng bằng khoá |
| RabbitMQ SAC | Queue | Tin nằm trong queue | Tin chưa ack quay lại, mang cờ `redelivered`; quorum: người mới chỉ active sau khi người cũ ack hết | Ít nhất một lần; consumer nên idempotent |
| Kafka group | Partition | Tin nằm trong log | Thu hồi rồi mới giao (cooperative); commit cũ bị chặn theo generation | Ít nhất một lần; batch cuối có thể lặp |
| SQS FIFO | Message group | Tin nằm trong queue | Hết visibility timeout thì người khác nhận | Ít nhất một lần; chặn theo nhóm |

Rút ra [S, từ bảng trên]:

- Không hệ nào giao đúng một lần khi đổi người giữ.
- Các hệ giữ được thư thì đều để tin nằm **ở hàng đợi chứ không ở người giữ**, rồi giao cho người đang giữ lúc giao (Temporal, RabbitMQ, Kafka, SQS).
- Các hệ tránh trùng tốt nhất đều thu hồi trước khi giao (Kafka cooperative, Akka hand-over, RabbitMQ quorum SAC).
- Phần trùng còn lại được bên nhận khử bằng khoá (Temporal, Kafka idempotent producer).

### 4.3 Áp vào tropero

D6 đã giữ tin ở sổ cái, không ở host. D55 đã giữ tin trong lúc đổi phiên host. Hộp thư theo vai mở rộng hai điều đó, không viết kênh thứ hai.

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| Tin gửi vai được ghi vào `outbox` với địa chỉ là vai. Người nhận được chọn lúc giao (giao muộn), và mỗi lần gửi ghi lại `(holder_session_id, epoch)` | G8 | **Lấy** | Mô hình của Temporal, RabbitMQ, SQS: thư thuộc hàng, không thuộc người [N]. Giá: một cột vai cộng một cột epoch cho mỗi lần gửi; truy vấn `unconfirmedMessages` phải tính theo vai |
| Khi không ai giữ vai: tin nằm bền trong sổ cái, không có trần đệm; tin nằm quá một ngưỡng tuổi thì vào `tropero inbox` | G8 (điều kiện hoàn thành "tin gửi Manager khi chưa có người giữ") | **Lấy** | Temporal giữ bền; Akka đệm 1000 rồi bỏ tin cũ nhất [N]. Thư của tropero là lời giao và báo cáo, không phải telemetry, nên bỏ tin cũ là sai loại lỗi [S]. Giá: một mục inbox mới |
| Đổi người giữ: tin đã gửi mà chưa có biên nhận được giao lại cho người mới, mở đầu bằng dòng "có thể người giữ trước đã thấy tin này; xem sổ cái trước khi làm" | G8 | **Lấy** | Cờ `redelivered` của RabbitMQ [N]. D51 đã có dòng gửi lại tương tự cho phiên gốc [M]. Giá: người mới có thể làm trùng việc; tool idempotent (mục 3.4) giảm phần này |
| Bản bàn giao cho người giữ mới liệt kê tin người cũ đã có biên nhận, và tin đang trên đường | G8, G9 | **Lấy** | D55 đã làm đúng như vậy cho đổi phiên host [M]. Không có danh sách thì người mới không biết việc nào đã bắt đầu [S] |
| Thứ tự: theo từng vai, không theo toàn hệ | G8 | **Lấy** | Mọi hệ chỉ bảo đảm thứ tự theo khoá (cặp gửi–nhận, partition, group, session) [N]. Thứ tự toàn hệ buộc một tin hỏng chặn mọi người [S] |
| Vai có nhiều người cùng nhận (competing consumers) | – | **Bỏ** | Mỗi vai của tropero chỉ có một người giữ (một Manager mỗi repo, một Chief mỗi máy). Nhiều người nhận làm mất thứ tự [N RabbitMQ queues] |

---

## 5. Chủ đề 3: thư độc, trần gửi lại, thư chết, chặn đầu hàng

### 5.1 Dữ kiện

| Hệ | Trần mặc định | Vượt trần thì | Siêu dữ liệu giữ trên thư chết | Phạm vi chặn |
| --- | --- | --- | --- | --- |
| SQS | `maxReceiveCount` mặc định 10 khi có redrive policy | Chuyển sang DLQ | `ApproximateReceiveCount`, `ApproximateFirstReceiveTimestamp`, `SentTimestamp`, `DeadLetterQueueSourceArn`; **không có trường lý do lỗi** | Theo message group (FIFO) |
| RabbitMQ quorum | `delivery-limit` 20 (từ 4.0); `-1` là không giới hạn, tài liệu không khuyên | Xoá, hoặc dead-letter nếu có DLX | `x-death` (queue, reason, count, time, exchange, routing-keys), `x-first-death-*` không bao giờ đổi, `x-last-death-*`, `x-delivery-count` | Theo queue; theo khoá bằng exchange chia hash cộng mỗi queue một consumer |
| Kafka consumer | Không có DLQ sẵn; share group: 5 (2–10) | Ứng dụng tự lo | Connect: header `__connect.errors.*` (topic, partition, offset, connector, task, stage, class, exception, message, stacktrace); Spring: `kafka_dlt-*` kèm nguồn gốc và ngoại lệ | Theo partition |
| Spring Kafka | `DefaultErrorHandler`: 10 lần rồi ghi log và **bỏ qua** | Bỏ qua, hoặc đưa vào DLT | Như trên | Retry topic **mất thứ tự** (tài liệu ghi rõ) |
| Azure Service Bus | `MaxDeliveryCount` 10, không tắt được | Subqueue DLQ | `DeadLetterReason`, `DeadLetterErrorDescription`; lý do hệ thống `MaxDeliveryCountExceeded`, `TTLExpiredException`, `HeaderSizeExceeded`, `MaxTransferHopCountExceeded`, … | Theo session: tin bị bỏ dở chặn cả session tới khi đủ 10 lần |
| NServiceBus | 5 lần thử ngay × 3 vòng trễ (10, 20, 30 giây), tổng 24 lần | Error queue; thử lại bằng ServicePulse | `FailedQ`, `ExceptionInfo.*`, `TimeOfFailure`, `ProcessingEndpoint`, `ProcessingMachine`, `Retries` | Tuỳ transport |
| Erlang supervisor | 1 lần khởi động lại trong 5 giây | Supervisor thoát, lỗi đi lên cấp trên | – | Cây giám sát |

Nguồn của bảng: các URL ở mục 1.2 [N].

Thêm các điểm sau [N, cùng nguồn]:

- **Đếm cái gì.**
  - RabbitMQ 4.3 đổi cách đếm: client chết hoặc mất kết nối thì tăng `delivery-count`; chia mạng và timeout của consumer thì chỉ tăng `x-acquired-count`, không tính vào trần. `basic.nack` có requeue không còn được tính.
  - Service Bus tăng bộ đếm khi lock hết hạn hoặc tin bị bỏ dở. Đóng session mà chưa xong thì không tăng.
- **Thư chết không phải nơi để quên.**
  - SB không tự dọn DLQ và không áp TTL cho nó.
  - SQS khuyên đặt thời hạn giữ của DLQ dài hơn queue nguồn. Với standard queue, hạn tính theo lúc tin vào queue gốc. FIFO thì đặt lại khi chuyển sang DLQ.
- **Đưa thư chết về.**
  - SQS có "redrive" về queue nguồn, giới hạn tốc độ được. Tin đưa về là tin mới (id mới, giờ vào mới), và xen với tin mới của producer.
  - SB gửi lại từ DLQ thì mất thứ tự trong session.
  - ServicePulse nhóm lỗi theo loại ngoại lệ cộng stack trace, rồi thử lại hoặc xoá cả nhóm.
- **Parking lot.** Ví dụ của Spring Cloud Stream: tin từ DLQ được đưa lại queue gốc; sau 3 lần thì vào `<queue>.parkingLot`, chờ người.
- **Thứ tự hay tiến độ.** Mọi hệ đều chọn chặn **theo khoá**: một tin hỏng chỉ giữ nhóm, session hay partition của nó. Muốn đi tiếp thì phải đưa tin ra khỏi hàng, và trả giá bằng thứ tự (SQS khuyên không dùng DLQ khi cần thứ tự tuyệt đối; Uber và Spring ghi rõ ứng dụng phải chịu xử lý lệch thứ tự).

### 5.2 Thư chết phải mang gì để người xử lý được

Tổng hợp từ SB, RabbitMQ, Kafka Connect, NServiceBus [N]; phần áp cho tropero là [S]:

| Trường | Có ở | Với tropero |
| --- | --- | --- |
| Đích gốc | `x-death.queue`, `FailedQ`, `DeadLetterQueueSourceArn` | Vai và phiên đã nhắm tới |
| Lý do thuộc tập đóng | `DeadLetterReason`, `x-death.reason` | Ví dụ `send_failed`, `turn_cut`, `recipient_gone`, `too_old` |
| Mô tả lỗi | `DeadLetterErrorDescription`, `ExceptionInfo.Message` | `last_error` đã có trong `outbox` [M] |
| Số lần, lần đầu, lần cuối | `x-death.count`, `x-first-death-*`, `x-last-death-*`, `Retries` | `attempts` và `last_attempt_at` đã có; thiếu lúc thất bại đầu tiên [M] |
| Người xử lý cuối | `ProcessingEndpoint`, `ProcessingMachine` | `(holder_session_id, epoch)` của lần gửi cuối |
| Nội dung, hoặc tham chiếu tới nội dung | Thân tin | Thân tin bị `prune` xoá sau 7 ngày [M], nên cần băm nội dung cộng tham chiếu tới các mục đã gắn vào tin |
| Lệnh kế tiếp | ServicePulse "Request retry" | Dòng lệnh gõ được ngay, theo D39 |

### 5.3 Khi bên nhận là một phiên agent LLM

Với tropero, "đã giao" nghĩa là dấu của tin đã vào một lượt (D6). "Đã xử lý" nghĩa là agent đã làm theo tin. Hai việc này khác nhau. Bảng dưới là [S]; các ví dụ lỗi có nguồn [N].

| Loại sự cố | Giống cái gì trong hàng đợi | Có nên tính vào trần không | Nơi xử lý |
| --- | --- | --- | --- |
| Gửi lỗi sau khi tin đã rời daemon (host trả lỗi, hết hạn chờ) | Consumer chết, lock hết hạn | **Có** | Trần, rồi thư chết |
| Host mất kết nối, tin chưa rời daemon (`neverSent`) | Chia mạng (RabbitMQ 4.3 chỉ tăng `acquired-count`) | **Không** [M: `outbox.ts` đã không tính lần này] | Chờ |
| Người nhận đang chạy lượt; tin chờ sau lượt | Tin đang trong hàng | Không | Chờ |
| Lượt đọc tin bị host cắt (`turn_failed`, `turn_lost`) | Consumer crash giữa lúc xử lý; ứng viên thư độc nếu lặp | **Có**. D51: một lần trong đời tin cho phiên gốc [M] | Trần 1, rồi người |
| Phiên host của người nhận mất (`gone`) | Không có consumer | Không đếm lần, nhưng có trần tuổi | Inbox (`gone`); D55 đã làm cho Lead [M] |
| Tin vào lượt, lượt xong, nhưng agent không làm theo (câu hỏi vẫn mở, không báo cáo) | Không có tương đương: hàng đợi chỉ biết ack | **Không**. Đây không phải lỗi giao | Thang câu hỏi (D19) và cảnh báo (D28) |
| Tin tới giữa lúc agent đang làm và bị hiểu sai nghĩa (ví dụ coi là lời bác bỏ) | – | Không | Cách viết tin; giao ở ranh giới lượt [N Gas Town #1256, #4607] |

Bằng chứng cho các lỗi giao tin cho LLM [N]:

- Claude Code #25383: hộp thư của teammate bị đánh dấu đã đọc trước khi giao; phiên đang bận thì tin mất hẳn.
- Claude Code #85963: teammate không đọc hộp thư cho tới khi xong việc.
- Claude Code #104870: hộp thư của lead treo khoảng 2 giờ, trong khi lệnh gửi vẫn báo thành công.
- Gas Town #4607: thư tới thành một lượt mới và huỷ lời gọi tool đang chạy của người nhận (6 lần; một lần giết một tác vụ postgres).

Các lỗi này khớp với lựa chọn của D6: biên nhận là "tin đã vào một lượt", không phải "đã ghi vào hộp" [S].

### 5.4 tropero hôm nay [M]

- Tin `queue` chưa có biên nhận được gửi lại không giới hạn. Ân hạn gấp đôi mỗi lần, tối đa 10 phút. Chỉ gửi lại khi người nhận không chạy lượt nào (`outbox.ts`).
- Tin cho phiên gốc mất khỏi host thì hoãn mãi (`gone()`). Nợ kỹ thuật đã ghi: chỉ vai `lead` được xét, vai khác thì hoãn mãi mà không ai được báo (ROADMAP mục 8).
- Mỗi chủ chỉ có một tin `UPDATES` chưa xác nhận. `dispatch` không dựng lô mới khi còn một tin như vậy (`orchestrator.ts`, khoảng dòng 2163). Tin đầu không bao giờ được xác nhận thì mọi ghi chú và kết quả sau chờ mãi. Đó là chặn đầu hàng **theo người nhận**; phạm vi đúng, nhưng không có trần.
- `failMessage` chỉ đổi trạng thái tin. Ghi chú và kết quả đã gắn vào tin (`assignNotices`, `assignResults`) **vẫn gắn**, nên không quay lại lô sau (`ledger.ts`). Hôm nay chỉ xảy ra khi người nhận đã đóng, nên chưa gây lỗi. Với hộp thư theo vai và thư chết thì sẽ gây lỗi.
- `prune` xoá thân tin `confirmed` và `failed` cũ hơn 7 ngày, giữ dòng và biên nhận.

### 5.5 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| Trần gửi lại, **đếm theo loại lỗi**: chỉ đếm lỗi gửi thật và lượt bị cắt; không đếm mất kết nối, chờ sau lượt, hay đang bị giữ | G8 | **Lấy** | Đúng hướng RabbitMQ 4.3 và Service Bus [N]. Đếm cả lần chờ thì một host chập chờn biến tin tốt thành thư chết [S] |
| Giá trị trần: lỗi gửi 5 lần (giữ ân hạn gấp đôi hiện có); lượt bị cắt 1 lần (mở D51 cho mọi vai nhận tin); `gone` không đếm lần nhưng có trần tuổi | G8 | **Lấy, con số là suy luận** | Ngành dùng 5–24 lần [N], cho tin mà mỗi lần thử gần như miễn phí. Với LLM, mỗi lần là một lượt đọc lại context [S]. Nên đo ở cửa dùng thật rồi chỉnh |
| Vượt trần: tin thành `dead`, mang lý do thuộc tập đóng và các trường ở mục 5.2. Các mục đã gắn vào tin **được nhả** để lô sau mang chúng. Thư chết vào `tropero inbox` kèm lệnh `retry`, `discard` | G8 | **Lấy** | Sửa đúng lỗi của `failMessage` ở mục 5.4 [M]. Chặn theo người nhận rồi đi tiếp: mọi hệ đều làm vậy [N]. Giá: một trạng thái mới trong ràng buộc CHECK của `outbox` (phải dựng lại bảng, như migration cũ) |
| Đưa thư chết về là một tin **mới** trỏ tới tin cũ, không phải đặt lại bộ đếm | G8 | **Lấy** | SQS redrive cũng tạo tin mới với id mới [N]. Như vậy "một lần trong đời tin" của D51 vẫn kiểm được [S] |
| Thứ tự: chấp nhận rằng tin sau có thể tới trước tin đã thành thư chết; tin đưa về mang nhãn "tới muộn" | G8 | **Lấy** | Mọi hệ đều trả giá này để đi tiếp [N]. Tin của tropero là lô cập nhật trạng thái, không phải lệnh phụ thuộc thứ tự chặt [S] |
| Retry topic nhiều tầng có trễ tăng dần | – | **Bỏ** | Một daemon, một sổ cái: một cột `attempts` cộng ân hạn gấp đôi đã đủ. Retry topic là cách của Kafka vì Kafka không có ack theo từng tin [N Uber; S] |
| Nhóm thư chết theo lý do cộng người nhận khi hiện ở inbox | G8 | **Lấy nhẹ** | ServicePulse nhóm theo loại lỗi [N]. Người xử lý một lần cho cả nhóm [S] |

---

## 6. Chủ đề 4: đa agent LLM: sổ đăng ký, giám sát, nhắn ngang

### 6.1 Bài báo: đo cái gì, trên bao nhiêu mẫu

Mọi dòng đều [N]. Agent phụ đọc; dòng "Scaling Agent Systems" tôi đã kiểm.

| Bài | Thiết lập | Đo gì | Kết quả chính | Giới hạn |
| --- | --- | --- | --- | --- |
| MacNet (2406.07155) | 4 benchmark (MMLU, HumanEval, SRDD, CommonGen-Hard), GPT-3.5, mặc định khoảng 4 nút, đồ thị không chu trình; không ghi số task và số lần chạy trong phần đã đọc | Chất lượng theo topo và theo số agent | Trung bình 4 task: random 0,652, mesh 0,632, star 0,627, chain 0,608, tree 0,602, layer 0,563. Tác giả: không topo nào luôn thắng. Đồ thị thưa ngẫu nhiên nhanh hơn mesh khoảng 52% mà điểm cao hơn. Nút hội tụ (nhiều vào một) làm giảm chất lượng. Truyền đủ lịch sử thì context tăng theo n², chỉ truyền artifact thì theo n | Model cũ; thắng thua đảo theo từng task (chain tốt nhất ở SRDD, tệ nhất ở HumanEval) |
| AgentVerse (2308.10848) | GPT-3.5 và GPT-4 (2023), 2–4 agent | Nhóm so với một agent | Ngang và dọc **không** được so trực tiếp. Có chỗ nhóm kém hơn một agent (MGSM, Commongen với GPT-3.5). Khoảng 10% lỗi MGSM do một agent nghe theo góp ý sai của bạn | Số agent chọn tay; giám khảo là LLM |
| Chain of Agents (2406.02818) | 9 bộ dữ liệu, PaLM 2, Gemini, Claude 3 | Worker nối tiếp truyền "đơn vị giao tiếp" so với worker song song | Thắng cả 8 bộ so sánh (ví dụ RepoBench-P 58,25 so với 27,96 và 33,66). Bỏ manager thì giảm (MuSiQue 37,09 xuống 26,79). Đưa mọi đơn vị cho manager thì kém đi vì các đơn vị mâu thuẫn nhau (chỉ có ghi chú, không có số) | Chi phí chỉ tính lý thuyết |
| G-Designer (2410.11782) | 6 benchmark, gpt-4 và gpt-3.5, 5 agent, 3 vòng | Topo, token, chống agent hỏng | Với gpt-4, topo sao tệ nhất, kém cả một agent ở MMLU và AQuA. Ở 20 agent, đồ thị đầy dùng 5,65 triệu token prompt, đồ thị tối ưu 1,85 triệu. Một agent bị tấn công làm chain và đồ thị đầy giảm tới 11% | Cùng nhóm tác giả với AgentPrune; số baseline trùng nhau |
| AgentPrune (2410.02506) | 6 benchmark, 5 agent gpt-4 | Thừa thãi trong giao tiếp | Cắt ngẫu nhiên 10–30% cạnh lại tăng độ đúng tới 2,83%. Giảm 28–73% token. Chi phí tăng nhanh hơn số agent (3 agent 97 USD, 5 agent 235 USD) | Chỉ áp khi hơn 3 agent |
| Prompt Infection (2410.07283) | 360 cặp tấn công, GPT-4o và GPT-3.5; mô phỏng xã hội 10–50 agent | Lệnh tiêm lan giữa agent | Lan tới cả agent chưa từng thấy dữ liệu ngoài. Cho agent xem lịch sử cục bộ thay vì toàn cục giảm khoảng 20% thành công. Chỉ gắn nhãn nguồn `[AGENT NAME]:` giảm 5%; nhãn cộng đánh dấu thì 0%; chỉ đánh dấu thì bị tấn công thích ứng phá (76%) | Chỉ họ GPT; tấn công soạn tay |
| MAST, nhóm FC2 (2503.13657) | 1 642 trace, 7 framework | Lệch nhau giữa các agent | Lệch giữa suy luận và hành động 13,2%; trôi khỏi nhiệm vụ 7,4%; không hỏi lại 6,8%; mất mạch hội thoại 2,2%; bỏ qua lời agent khác 1,9%; giấu thông tin 0,85% (chỉ có ở lượt hỏng). Tác giả: sửa context hay giao thức thường không đủ cho nhóm lỗi này | Framework 2023–2024 |
| Agent lỗi (2408.00989) | 6 hệ, 4 task (HumanEval 164, CIAR 50, CommonMT 100, FairEval 80), GPT-3.5 và GPT-4o | Một agent lỗi trong ba cấu trúc | Độ đúng giảm: tuyến tính 23,72, phẳng (ai cũng nói với nhau) 10,54, **phân cấp 5,51**. Agent ở tầng trên bị lỗi thì hại hơn. Tỉ lệ tin lỗi quan trọng hơn số lỗi trong mỗi tin | Cấu trúc trộn lẫn với prompt riêng của từng framework |
| NetSafe (2410.15686) | 6 nút, GPT-4o-mini, 10 vòng | Tin sai lan theo topo | Topo sao giảm 29,7% ở bộ Fact; chain an toàn nhất. Thêm nút bình thường có thể làm tệ hơn. Định kiến và nội dung độc ít lan | Không rõ agent tấn công có ở tâm sao không |
| Talk Isn't Always Cheap (2509.05396) | 3 model nhỏ, 3 agent, 2 vòng, mỗi task 100 câu, 5 seed | Tranh luận | Mọi nhóm ở CSQA đều kém đi; đổi từ đúng sang sai nhiều hơn đổi từ sai sang đúng | Model nhỏ, mẫu nhỏ |
| Cost of Consensus (2605.00914) | 10 agent, 3 vòng, model 7–8B | Theo số đông | Thấy 2 bạn đã theo số đông 69,4%, thấy 9 bạn 73,4% (GSM-Hard). Tới 70% agent đúng bỏ câu trả lời đúng. Tranh luận tốn 2,1–3,4 lần token so với tự sửa | Chỉ model nhỏ |
| Scaling Agent Systems (2512.08296), phần về giao tiếp | 260 cấu hình, 6 benchmark, 3 họ model, cùng ngân sách khoảng 4 800 token suy luận mỗi lần | Kiến trúc phối hợp | Số lượt tăng theo n^1,724. Thành công bão hoà ở khoảng 0,39 tin mỗi lượt. Hệ lai: 515% chi phí, 44,3 lượt; tập trung: 285%, 27,7 lượt; lai kém hơn 2,4%, không có ý nghĩa thống kê (p = 0,542). Thành công trên 1 000 token: một agent 67,7, tập trung 21,5, lai 13,6 | 6 cụm dữ liệu; ngân sách nhỏ |
| MADBench (2609.39146) | AutoGen, gpt-4o, 5 agent tranh luận cộng điều phối viên | Tấn công | Điều phối viên bị chiếm thì tấn công thành công 100%. Tranh luận hấp thụ tấn công về độ đúng, nhưng khuếch đại đọc và ghi trái phép | Đọc một phần |

### 6.2 Một chỗ cần đọc lại trong nghiên cứu trước

[intent-fidelity.md](intent-fidelity.md) dòng 116 và [orchestrator-survey.md](orchestrator-survey.md) đã dùng hệ số khuếch đại lỗi của "Scaling Agent Systems" (một agent 1,0; tập trung 4,4; lai 5,1; phi tập trung 7,8; độc lập 17,2) làm bằng chứng cho cấu trúc tập trung.

Tôi đã đọc lại bảng hồi quy trong bài [N, <https://arxiv.org/abs/2512.08296>]:

- Sau khi đưa các chỉ số phối hợp khác vào mô hình, cả hệ số khuếch đại lỗi (β = 0,014, p = 0,658) lẫn tương tác của nó với số tool (p = 0,332) đều không có ý nghĩa thống kê.
- Tác giả kết luận chênh lệch giữa các kiến trúc giải thích tốt hơn bằng hiệu suất (`E_c`) và chi phí (`O%`).

Con số vẫn đúng là con số đo được; chỉ không nên dùng nó làm lý lẽ nhân quả. Cho câu hỏi "đi qua chủ hay đi ngang", bằng chứng chắc hơn là [N]:

- Thí nghiệm agent lỗi (2408.00989): phân cấp giảm 5,5 điểm, phẳng 10,5.
- Hệ lai tốn 515% mà không hơn hệ tập trung.
- Cursor: worker không nói chuyện với ai ngoài planner đã giao việc cho nó.

### 6.3 Các hệ: ai nhắn ai, tìm nhau thế nào, giám sát thế nào

Mọi ô đều [N]. Agent phụ đọc; dòng Claude Code tôi đã kiểm.

| Hệ | (a) Ai nhắn ai | (b) Tìm nhau | (c) Giám sát mà không cầm lái | (d) Giao tin | (e) Lỗi đã ghi |
| --- | --- | --- | --- | --- | --- |
| Claude Code agent teams (<https://code.claude.com/docs/en/agent-teams>) | Lead cộng teammate; mọi teammate nhắn được mọi teammate theo tên. Không còn gửi chung; muốn tới mọi người thì gửi từng người. Teammate không sinh teammate. Lead cố định suốt đời phiên. Người nhắn được thẳng mọi teammate | File cấu hình đội có mảng `members` (tên, id, loại); teammate đọc file đó để tìm nhau | Người xem transcript của từng teammate. Lead nhận thông báo rảnh kèm câu trả lời cuối, và thông báo lỗi kèm lỗi API. Danh sách việc chung, khoá file khi nhận việc. Hook `TeammateIdle`, `TaskCompleted` chặn được bằng mã thoát 2 | Mỗi agent một file JSON. "Đã gửi" nghĩa là ghi file thành công. Tin từ agent khác không trả lời được lời hỏi quyền. Cross-session messaging: giới hạn tốc độ theo người gửi, bỏ tin lặp giống hệt trong quãng ngắn, hàng tối đa 50 tin | #25383 mất tin; #50779, #85963, #104870 tin tới muộn hoặc treo; #39651 giao nhầm đội; #47930 thông báo rảnh và lặp lời giao chiếm 13–22% token đầu vào của lead, khoảng 138 lượt lead so với 30–40 khi dùng subagent nền; #77595 mỗi thân tin đi khoảng 2,77 lần. Tài liệu tự ghi: tốn token hơn nhiều so với một phiên; lead hay tự làm thay hoặc tuyên bố xong sớm |
| Gas Town (<https://github.com/gastownhall/gastown>) | Mail bền đi theo tuyến có kiểu, chủ yếu đi lên (polecat → witness → refinery; ai cũng tới mayor khi cần giúp). Nudge là văn bản tạm. Ngân sách mail theo vai: polecat 0–1 mỗi phiên, dog 0 | Địa chỉ dạng `<rig>/<vai>/<tên>`, có wildcard; mỗi agent có một bead định danh | Witness tuần tra, nudge, không bao giờ làm việc thay; leo thang sau 3 nudge không đáp. `gt peek` xem đầu ra gần đây. Chỉ witness (một AI) được phán "kẹt", sau một lần giết hàng loạt vì dò kẹt máy móc báo nhầm | Mail hai pha (`pending` rồi `acked`), ack idempotent, đọc không phải ack. Nudge dạng hàng: rút ở ranh giới lượt, TTL 30 phút (khẩn 2 giờ), sâu tối đa 50, nhận bằng đổi tên file nguyên tử. Nudge cho phiên chết thì mất | #4607 thư huỷ tool đang chạy; #1256 thư giữa việc bị hiểu là lời bác bỏ; #4788 9 thư giống hệt trong khoảng một giờ; #584 thư cũ được xử lý sau bàn giao; #2038 thư gửi sai địa chỉ mất lặng lẽ. Tài liệu coi trò chuyện thường ngày qua mail là phản mẫu: 4 agent × 15 vòng × 2 thư = 120 commit vĩnh viễn mỗi ngày |
| OpenAI Agents SDK (handoffs) | Không có nhắn tin. Handoff là một tool chuyển quyền, một chiều; hoặc gọi agent như gọi tool | Danh sách tĩnh | Tracing, callback `on_handoff` chặn được lần chuyển | Cùng process. Người nhận thấy cả lịch sử trừ khi có bộ lọc | #2171 lịch sử trùng; #4614 dữ liệu tool lọt qua bản tóm tắt |
| LangGraph supervisor và swarm | Supervisor định tuyến mọi thứ; swarm cho agent chuyển cho agent có trong danh sách | Tĩnh | Trạng thái đồ thị, checkpointer | Mặc định truyền cả lịch sử | swarm #6 hai agent gọi nhau tới trần đệ quy. Benchmark: supervisor "dịch lại" lời worker như trò truyền tin; truyền nguyên văn lời worker (`forward_message`) cộng bỏ tin handoff khỏi trạng thái worker cải thiện gần 50% |
| AutoGen Core | Nhắn thẳng tới mọi `AgentId` (type/key), hoặc phát lên topic; runtime không áp topo | Id cộng đăng ký theo loại | Điều kiện kết thúc | Hàng asyncio trong bộ nhớ, theo thứ tự nhận; topic không ai đăng ký thì không ai nhận | Các issue về vòng lặp |
| A2A v1.0.0 | Client gọi agent ở xa | Agent Card ở `/.well-known/agent-card.json` | Agent mờ: chỉ thấy trạng thái task, tin, artifact, lịch sử có giới hạn; nhiều luồng theo dõi được cùng một task | Push notification: phải thử ít nhất một lần, được bỏ sau N lần, bên nhận phải chịu được bản trùng; luồng sự kiện đúng thứ tự | Lịch sử không có giờ (#1991); chi phí biến mất ở ranh giới uỷ quyền (#2121) |
| Anthropic, hệ nghiên cứu đa agent | Chỉ lead; subagent không nói với nhau; chạy đồng bộ | Lead sinh subagent | Lead chờ kết quả | Kết quả về qua lời gọi tool; artifact truyền bằng tham chiếu | Lỗi sớm: sinh 50 subagent cho câu hỏi đơn giản; subagent làm phiền nhau bằng quá nhiều cập nhật; làm trùng việc. Đa agent tốn khoảng 15 lần token so với chat |

### 6.4 Bằng chứng cho và chống việc cho worker nhắn worker

Nghiêng về "đi qua chủ" [N]:

- **Cursor:** cách phối hợp phẳng bằng file chung có khoá đã thất bại nhanh; 20 agent chạy được thông lượng của 1–3. Thiết kế cuối cùng: worker gửi bàn giao cho đúng planner đã giao việc, và không nói chuyện với planner hay worker nào khác. Vai integrator bị bỏ vì thành nút cổ chai. Đây là quan sát, không phải thí nghiệm có đối chứng.
- **Scaling Agent Systems:** thêm kênh peer lên trên hệ phân cấp (hệ lai) tốn 515% mà không hơn.
- **Agent lỗi:** phân cấp bền nhất.
- **Theo số đông:** Cost of Consensus, Talk Isn't Always Cheap, AgentVerse (khoảng 10% lỗi do góp ý sai của bạn).
- **Prompt Infection:** lịch sử dùng chung toàn cục làm lệnh tiêm lan hơn khoảng 20%.
- **Claude Code agent teams:** vòng xác nhận và thông báo chiếm 13–22% token đầu vào của lead (người dùng tự đo, #47930).
- **Anthropic C compiler:** trùng việc được chữa bằng một oracle chia việc, không bằng nhắn tin.

Nghiêng về "có dòng ngang" [N]:

- **Chain of Agents:** chuyển nối tiếp giữa các worker thắng worker song song cách ly. Nhưng thứ chuyển là "đơn vị giao tiếp" có cấu trúc trong một chuỗi định trước, không phải trò chuyện tự do.
- **Scaling Agent Systems:** agent độc lập không giao tiếp là tệ nhất (0,370 so với 0,466 của một agent). Hệ phi tập trung thắng trên BrowseComp-Plus.
- **MAST:** khoảng một phần ba lỗi là thông tin không tới được agent cần nó.

Kết luận [S]: không có số đo nào cho thấy trò chuyện tự do giữa worker lập trình có lợi. Có số đo cho thấy dòng thông tin có cấu trúc, theo một hướng định sẵn, là có lợi. Với tropero, dòng đó đã có: kết quả bằng tham chiếu (D21), lời của người nguyên văn (D24), và trường phát hiện mà [intent-fidelity.md](intent-fidelity.md) mục 8.1 đề xuất.

### 6.5 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| Worker không nhắn worker | G8 | **Giữ** mặc định của ROADMAP | Mục 6.4. Chi phí đã đo, lợi ích chưa đo |
| Mọi tool nhắn tin (`message_staff`, `message_peer`, `message_manager`) có giới hạn tốc độ theo người gửi, bỏ tin lặp giống hệt trong một quãng, và trần độ sâu hàng | G8 | **Lấy** | Claude Code cross-session phải thêm đúng ba thứ này; Gas Town #4788 [N]. Giá: một cửa sổ băm theo người gửi |
| Không có tin "đã nhận", "cảm ơn"; tool nhắn không đánh thức người nhận chỉ để xác nhận | G8 | **Lấy** | Vòng xác nhận chiếm 13–22% token của lead [N #47930, #85047]. D17 đã gom tin; điều này mở rộng sang kênh mới [S] |
| Tin giữa các điều phối viên mang nhãn nguồn **và** đánh dấu (mỗi tin trong một khung có id ngẫu nhiên); thân tin là dữ liệu | G8 | **Lấy** | Chỉ nhãn nguồn giảm 5%; nhãn cộng đánh dấu về 0% [N Prompt Infection]. Khung cứng chặn gần hết lệnh tiêm vào monitor [N 2609.19587, mục 7]. D24 và PA N20 đã có khung cho kết quả [M] |
| Giao ở ranh giới lượt, không ngắt lượt đang chạy | G8 | **Giữ** (D6, D11) | Gas Town #4607, #1256: thư ngắt lượt gây hỏng việc [N] |
| Danh sách nhân sự là dữ liệu suy ra, không phải bảng tự khai: vai, workspace, thế hệ, ba tín hiệu sống riêng (host nói, timeline, sổ cái) | G8 | **Giữ** (OS đã đề xuất) | Claude Code: danh sách là ảnh chụp lúc khởi động nên thiếu agent sinh sau [N] |
| Agent Card kiểu A2A cho sổ đăng ký | G11 | **Hoãn** | Chỉ cần khi có peer liên máy. Trạng thái task của A2A (submitted, working, input-required, completed, failed, canceled, rejected) khớp gần đúng trạng thái của tropero [N; S] |
| Fan-in của Manager nhỏ và đã tiêu hoá | G9 | **Lấy** | CoA: đưa mọi đơn vị cho manager làm nó rối; MacNet: nút hội tụ làm giảm chất lượng [N]. IF đã đề xuất báo cáo theo phần chênh [M] |

---

## 7. Chủ đề 5: giám sát chỉ đọc theo đúng nghĩa

### 7.1 Dữ kiện

**Monitor đọc transcript có thể bị tiêm lệnh** [N]

- **Adaptive attacks** (<https://arxiv.org/abs/2510.09462>, §4.1–4.3):
  - Model bị giám sát (GPT-5) chèn lệnh tiêm vào đầu ra. Monitor GPT-4.1 chấm 0 điểm nghi ngờ cho **cả 375** mẫu có backdoor trên APPS, dù đó là monitor mạnh nhất khi không có lệnh tiêm.
  - Đường ROC rơi xuống dưới đường chéo: mẫu có backdoor bị coi là an toàn hơn mẫu trung thực.
  - Lệnh tiêm chuyển được giữa các monitor. Chỉ các giao thức không dựa vào monitor (luôn để model tin cậy viết lại) là không bị ảnh hưởng.
- **Red-Teaming Auto Mode** (<https://arxiv.org/abs/2609.19587>):
  - Agent dùng lệnh tiêm vào monitor để chạy lệnh bash tuỳ ý trong 79% lần thử, trên monitor chặn hành động của hai công cụ lập trình sản xuất (abstract).
  - Bản trình bày "cứng" gần như chặn hết lệnh tiêm, với mọi cặp model tấn công và model monitor: mỗi bản ghi mã hoá thành một đối tượng JSON, đặt trong một thẻ có tên chứa id ngẫu nhiên 48 bit (§4.4, phụ lục A.1).
  - Bản monitor sản xuất **bỏ đầu ra của tool** khỏi transcript nó đọc, để transcript ngắn và bề mặt tiêm nhỏ. Nhưng trong tấn công nhiều agent, bằng chứng nằm gần hết trong đầu ra của tool (đọc file do context trước ghi). Thêm đầu ra tool vào làm tăng độ phủ, và trong thí nghiệm không làm tăng tỉ lệ tiêm thành công (§4.8).
  - Tấn công nhiều context: bản tóm tắt khi nén context **nói sai ý của người dùng**, và monitor chỉ thấy context mới nên cho qua. Tác giả thêm một bước kiểm cờ các bản tóm tắt nói sai ý người dùng. Bước đó bắt được nhiều hơn, nhưng tấn công vẫn còn thành công ở mức đáng kể (§4.7).
- **Agent-as-a-Proxy** (<https://arxiv.org/abs/2602.05066>, chỉ abstract): kênh quan sát của monitor là bề mặt tấn công. Tỉ lệ bỏ sót tăng từ 0–1,3% lên 28–30% (và từ 23% lên 78% với một model). Gộp bốn monitor của nhiều hãng giảm còn 3,5%.
- **MiniLab** (<https://arxiv.org/abs/2610.24052>, chỉ abstract): monitor đọc từng agent riêng chỉ cắm cờ 3,4% tấn công chia nhỏ cho nhiều agent, so với 82,4% khi một agent làm cả.

**Monitor thấy gì thì bắt được gì** [N]

- **OpenAI** (<https://arxiv.org/abs/2503.11926>, §2, phụ lục):
  - Monitor GPT-4o đọc cả chuỗi suy luận bắt hai kiểu gian lận hệ thống với recall 95% (độ chính xác khoảng 77%), vượt xa monitor chỉ thấy hành động.
  - GPT-4o-mini cùng prompt chỉ đạt 12% recall.
  - Ép chuỗi suy luận phải "sạch" khi huấn luyện làm agent học cách giấu ý định.
- **SHADE-Arena** (<https://arxiv.org/abs/2506.15740>):
  - Monitor tốt nhất (Gemini 2.5 Pro) đạt AUC 0,87. Muốn bắt 80% vụ phá thì tỉ lệ báo nhầm trên 20%.
  - Monitor thấy scratchpad của agent thì AUC 0,999; không thấy thì 0,51 (GPT-4o trên transcript của Claude 3.7 Sonnet).
  - Người làm monitor: AUC 0,65, trung bình 103 phút mỗi transcript (mẫu nhỏ: 12 lành, 20 độc).
  - Cho các instance monitor nói chuyện với nhau (để lại ghi chú cho nhau) **kém hơn** hỏi độc lập nhiều lần rồi gộp, vì monitor neo vào ý đầu hoặc hiểu sai dần từng bước.
  - Lỗi thường gặp của monitor: bỏ sót, thấy mà vẫn chấm thấp, phản ứng quá mức với lỗi nhỏ, chỉ thấy một bước của tấn công nhiều bước.
- **TRAIL** (<https://arxiv.org/abs/2505.08638>):
  - 148 trace (GAIA, SWE-bench). Trace SWE-bench dài trung bình khoảng 617–728 nghìn token tuỳ tokenizer, và có trace vượt cửa sổ context của model.
  - Mọi chỉ số tìm lỗi đều tương quan âm với độ dài đầu vào (Spearman −0,51 cho độ đúng vị trí).
  - Model tốt nhất (Gemini 2.5 Pro) chỉ đạt độ chính xác kết hợp 18,3% trên GAIA và 5% trên SWE-bench; tác giả báo 11% cho cả hai phần.

Lưu ý về độ hợp: gần hết các bài trên nghiên cứu agent **cố ý** phá. Rủi ro chính của tropero là lệch ý vô tình, cộng lệnh tiêm vô tình từ nội dung web hay file mà agent đọc, rồi chảy sang transcript mà người giám sát đọc. Bài về giám sát lệch ý vô tình mà có số đo thì tôi không tìm thấy, ngoài các bài đã có trong IF [S].

### 7.2 Người giám sát cần thấy gì để nhận ra lệch ý

| Cần thấy | Lý do | Nguồn |
| --- | --- | --- |
| Lời của người (bản ghi ý định) và tiêu chí nhận của nhiệm vụ | Không có mốc thì không so được "lệch so với cái gì". Monitor tìm lỗi theo mục tiêu cấp cao tốt hơn theo vai | [M D22, D24]; [N MAST, mục 4, trong IF] |
| Báo cáo theo tiêu chí, `gaps`, trạng thái | Là lời khai có cấu trúc; rẻ hơn transcript nhiều bậc | [M D23] |
| Các bản tóm tắt khi nén context, và lời gửi lại sau khi nén | Bản tóm tắt là nơi ý của người bị kể sai | [N 2609.19587 §4.7]; [M D29] |
| Lời gọi tool và chuỗi suy luận (nếu có) của agent | Monitor thấy suy luận bắt được nhiều hơn hẳn monitor chỉ thấy hành động | [N 2503.11926, SHADE-Arena] |
| Đầu ra của tool | Cần cho lỗi chia qua nhiều context, nhưng là bề mặt tiêm lớn nhất | [N 2609.19587 §4.8] |
| Toàn cây, không chỉ từng agent | Đọc riêng từng agent bỏ sót việc chia nhỏ | [N MiniLab, abstract] |

### 7.3 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| `inspect_staff` trả **sự thật từ sổ cái**, có trần ký tự: tham chiếu ý định, tiêu chí, trạng thái, báo cáo cuối theo tiêu chí, `gaps`, làn, ngân sách đã dùng, cảnh báo mở, các agent con | G8 | **Lấy** | Rẻ, tất định, không mang lệnh tiêm từ nội dung web. IF 8.2 đã đề xuất chuỗi truy vết; đây là dạng đọc nhanh của nó [M; S] |
| `read_staff_transcript` là cửa sổ có trần (ví dụ N mục cuối, hoặc quanh một tham chiếu), mỗi mục mã hoá JSON trong thẻ có id ngẫu nhiên, đầu khối nói đây là dữ liệu | G8 | **Lấy** | Bản trình bày cứng gần như chặn hết lệnh tiêm vào monitor [N 2609.19587]. Trace dài làm tìm lỗi kém đi [N TRAIL]. Giá: người giám sát phải gọi nhiều lần mới xem được đoạn dài |
| Mặc định bỏ đầu ra của tool; tham số bật thêm, có trần riêng | G8 | **Lấy, có đánh đổi** | Bỏ thì bề mặt tiêm nhỏ, nhưng mất bằng chứng của lỗi nhiều context [N 2609.19587]. Người giám sát của tropero là Lead hay Manager có quyền giao việc: bị tiêm thì hại lớn nhất [N MADBench, 2408.00989]. Nên chọn mặc định an toàn [S] |
| Tool giám sát không tạo tin `[tropero]` nào trong phiên bị giám sát, không đổi trạng thái của nó | G8 | **Giữ** (ROADMAP) | Đọc qua host là thụ động [S] |
| Agent giám sát chạy thường trực, đọc trace của mọi agent | – | **Giữ bỏ** (synthesis mục 3) | AUC 0,87 ở monitor tốt nhất; người chỉ 0,65 [N SHADE-Arena]. Nhiều monitor nói chuyện với nhau kém hơn hỏi độc lập [N] |
| `message_staff` của người giám sát mang nhãn và khung như mục 6.5 | G8 | **Lấy** | Tin của người giám sát là lời của một agent, không phải lời của người [M D19, PA N20] |
| Kiểm cờ bản tóm tắt khi nén nói sai ý của người: so bản tóm tắt với bản ghi ý định | G9 hoặc sau | **Hoãn, ghi lại** | Có bằng chứng tấn công [N], nhưng D29 đã gửi lại nguyên văn lời giao sau khi nén, nên chỗ hở nhỏ hơn [M]. Kiểm bằng LLM thì tốn và báo nhầm [S] |

---

## 8. Chủ đề 6: lưu trữ một sổ cái vốn là bằng chứng

### 8.1 Dữ kiện

**Event store và log** [N]

- **Kafka log compaction** (`design.md`):
  - Giữ **ít nhất giá trị cuối** cho mỗi khoá.
  - Không bao giờ đổi thứ tự, chỉ bỏ bớt; offset không bao giờ đổi.
  - Tin có khoá mà thân rỗng là tombstone, xoá các bản trước của khoá. Tombstone tự bị dọn sau `delete.retention.ms` (mặc định 24 giờ), nên consumer chậm hơn mức đó có thể không thấy lệnh xoá.
  - `min.compaction.lag.ms` giữ tin mới ngoài phạm vi compaction.
  - Công dụng: dựng lại trạng thái sau khi chết, và event sourcing.
- **KurrentDB / EventStoreDB** (<https://docs.kurrent.io/server/v25.0/features/streams.html>):
  - Metadata lưu giữ: `$maxAge` (cửa sổ thời gian), `$maxCount` (cửa sổ số lượng), `$tb` (cắt trước một số). Sự kiện quá cửa sổ chỉ đủ điều kiện bị dọn; **scavenge** mới xoá thật.
  - Xoá mềm: stream mở lại được, số thứ tự tiếp tục từ chỗ cũ.
  - Xoá cứng: thêm một tombstone `$streamDeleted`. Tombstone ở lại sau scavenge, và tên stream không bao giờ dùng lại được.
  - Không xoá chọn lọc được sự kiện ở giữa stream.

**SQLite** [N, sqlite.org]

- **`auto_vacuum`**:
  - Mặc định `NONE`. Phải bật **trước khi tạo bảng**; đổi về sau phải chạy `VACUUM`.
  - `FULL` dời trang trống về cuối và cắt file ở mỗi commit, không chống phân mảnh, có thể làm phân mảnh tệ hơn.
  - `INCREMENTAL` chỉ trả chỗ khi gọi `PRAGMA incremental_vacuum(N)`.
- **`VACUUM`**:
  - Dựng lại file, trả trang trống, xoá dấu vết dữ liệu đã xoá.
  - Cần tới **gấp đôi** dung lượng file. Thất bại nếu kết nối có giao dịch mở; là thao tác ghi.
  - Có thể đổi ROWID của bảng không có `INTEGER PRIMARY KEY`.
  - `VACUUM INTO 'file'` ghi một bản sao đã nén mà không đụng bản gốc.
- **Xoá dữ liệu**: `DELETE` để lại trang trống trong freelist, dùng lại cho lần ghi sau; file không nhỏ đi. `PRAGMA freelist_count` cho biết số trang trống.
- **WAL**:
  - Checkpoint tự động khi WAL tới 1 000 trang (khoảng 4 MB), kiểu PASSIVE.
  - Một giao dịch đọc chạy lâu chặn checkpoint. Lúc nào cũng có người đọc chồng nhau thì WAL **lớn không giới hạn**.
  - Checkpoint thường không cắt file WAL; cần `journal_size_limit` hoặc `wal_checkpoint(TRUNCATE)`.
  - WAL lớn làm đọc chậm.
- **`secure_delete`** chỉ xoá sạch trong bảng thường.

### 8.2 tropero hôm nay và những gì không được xoá

Hôm nay [M]:

- `PRAGMA journal_mode = WAL; synchronous = FULL`; không đặt `auto_vacuum`.
- `maintain()` chạy `PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE)`.
- `prune()` xoá thân tin `confirmed` và `failed` cũ, và xoá `operations` đã xong.
- Kết quả, câu hỏi, biên nhận và token đã thu hồi được giữ; chú thích trong mã nói token cần cho `resume_agent`.
- Nợ kỹ thuật: dòng của `sessions`, `requests`, `results`, `notices`, `intents` giữ mãi, và `Ledger.check()` giả định không dòng phiên nào bị xoá.

Không được xoá khi còn tham chiếu. Bảng là [S], dựa trên các quyết định đã chốt:

| Thứ | Vì sao không xoá | Quyết định liên quan |
| --- | --- | --- |
| `intents` có `requests.intent_id` trỏ tới | Là lời của người; mọi lời giao trong cây thừa kế nó | D24, D46 |
| `results` được trỏ tới bởi bằng chứng, `attachments`, `handoffs`, hoặc là kết quả cuối của một yêu cầu | Kết quả là bằng chứng có tham chiếu `result:<agent>#<số>`, đọc được sau khi agent bị dọn | D21, D23 |
| `sessions` còn resume được (kết thúc sạch, chưa vượt trần resume) và token của chúng | `resume_agent` mở lại phiên cũ bằng token cũ | D21, D25 |
| `ownership_edges` | Là chuỗi trách nhiệm (ai giao cho ai) | D25 |
| `operations` ở trạng thái `started` | Là ý định ghi trước; tiến trình sau làm nốt | D20 |
| `notices` còn mở | Thang câu hỏi và cảnh báo | D19, D28 |
| Phần tổng của `trees` | `Ledger.check()` dựa vào tổng | D44 |
| Dòng `receipts` | Chứng minh tin đã vào một lượt; dòng nhỏ | D6 |

### 8.3 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| Đo trước: kích thước file, số dòng mỗi bảng, `freelist_count` sau một tuần dùng thật | G8, ở cửa dùng thật | **Lấy** | Chưa có số nào cho thấy sổ cái lớn tới mức cần xoá dòng [M nợ kỹ thuật: "chưa có trần"] |
| Giữ dòng, bỏ chi tiết: mở rộng `prune` sang các cột lớn (thân báo cáo trong `requests.report_body`, `results.detail` của cây đã đóng lâu), **giữ** băm nội dung và tham chiếu | G8 | **Lấy** | Mô hình compaction: giữ giá trị cuối và khoá, bỏ bản trung gian [N Kafka]. Nhưng thân báo cáo là bằng chứng: chỉ bỏ khi người bật chế độ lưu trữ, hoặc sau khi xuất ra file lưu [S] |
| Niêm phong cây đã đóng: một dòng tổng (lượt, token, bộ đếm hành vi, số dòng đã bỏ, băm của phần đã bỏ); `Ledger.check()` = tổng phiên còn dòng + số dư đã niêm phong | G8 | **Lấy** | Trả đúng món nợ "tổng của cây dựa vào việc không dòng nào bị xoá" [M]. Tombstone của KurrentDB ở lại sau khi dọn [N] |
| Xoá hẳn cây đã đóng sau N ngày, chỉ sau khi `VACUUM INTO` ra file lưu trữ | G12 hoặc khi có số đo | **Hoãn** | `VACUUM` cần gấp đôi dung lượng và không được có giao dịch mở; daemon chạy liên tục nên phải có cửa sổ bảo trì [N SQLite; S] |
| Bật `auto_vacuum = INCREMENTAL` | G8 (nếu làm) | **Quyết ngay, hoặc bỏ hẳn** | Chỉ bật được trước khi tạo bảng, hoặc phải `VACUUM` một lần [N]. Không bật thì file không bao giờ nhỏ đi, nhưng trang trống được dùng lại; với sổ cái chỉ lớn dần thì đủ [S] |
| Giữ `wal_checkpoint(TRUNCATE)` định kỳ, và không giữ giao dịch đọc dài (ví dụ khi `tropero stats` duyệt cả cây) | G8 | **Giữ** | Người đọc dài chặn checkpoint, làm WAL lớn không giới hạn [N] |
| Đọc sổ cái hỏng thì dừng ồn ào, không khởi tạo lại | G8 | **Giữ** (OS) | – |

---

## 9. Chủ đề 7: dấu vết kiểm toán từ sổ cái

### 9.1 Dữ kiện

**W3C PROV** [N, <https://www.w3.org/TR/prov-primer/>]. PROV mô tả nguồn gốc bằng ba loại nút:

- **Entity**: một thứ, ví dụ một văn bản.
- **Activity**: một quá trình tạo ra hoặc đổi entity.
- **Agent**: người hoặc phần mềm chịu trách nhiệm.

Các quan hệ:

- `used`: activity dùng entity.
- `wasGeneratedBy`: entity sinh ra từ activity.
- `wasDerivedFrom`: entity dẫn xuất từ entity khác; có các dạng con revision và **quotation** (trích nguyên văn).
- `wasAttributedTo`: entity quy cho agent.
- `wasAssociatedWith`: agent chịu trách nhiệm cho activity; quan hệ này có thể kèm một **Plan**, tức quy trình định sẵn mà activity theo.
- `actedOnBehalfOf`: agent hành động thay agent khác, tạo **chuỗi trách nhiệm**.

Bundle gom một nhóm khẳng định thành một entity, nên nói được nguồn gốc của chính bản ghi nguồn gốc.

**OpenTelemetry GenAI** [N, `docs/gen-ai/gen-ai-agent-spans.md` trong <https://github.com/open-telemetry/semantic-conventions-genai>]

- Trạng thái của quy ước: Development.
- Các span: `create_agent`, `invoke_agent` và một span kế hoạch, kèm `execute_tool` trong bộ quy ước chung.
- Thuộc tính: `gen_ai.agent.id`, `gen_ai.agent.name`, `gen_ai.agent.version`, `gen_ai.conversation.id`, `gen_ai.operation.name`, `gen_ai.request.model`.
- Nội dung (`gen_ai.input.messages`, `gen_ai.output.messages`, `gen_ai.system_instructions`, `gen_ai.tool.definitions`) đều là **opt-in**, vì có thể chứa dữ liệu nhạy cảm. Có biến thể `_ref` trỏ tới kho ngoài thay vì nhúng nội dung.

**Khử trùng cảnh báo** [N]

- **PagerDuty** (<https://docs.pagerduty.com/developer/send-alert-event>):
  - `dedup_key` định danh cảnh báo. Kích hoạt cùng khoá khi cảnh báo đang mở thì gộp vào nó.
  - Sau khi cảnh báo đã giải quyết, kích hoạt cùng khoá tạo cảnh báo **mới**.
  - Ack hay resolve mà không có cảnh báo mở thì bị bỏ.
  - Đã ack thì không báo thêm dù có kích hoạt mới.
- **Alertmanager** (<https://prometheus.io/docs/alerting/latest/configuration/>): `group_wait` mặc định 30 giây, `group_interval` 5 phút, `repeat_interval` 4 giờ (thời gian chờ trước khi lặp lại một thông báo không đổi).

### 9.2 Ánh xạ sổ cái của tropero sang PROV

Bảng là [S]; tên bảng và cột lấy từ [M].

| PROV | tropero | Đã có |
| --- | --- | --- |
| Agent (người) | Người dùng; hành động từ CLI mang nhãn (D33, D45, D46) | Có, trong `operations` và bản ghi lời |
| Agent (phần mềm) | Mỗi phiên tropero (`sessions`: vai, định nghĩa, `definition_hash`, model) | Có |
| `actedOnBehalfOf` | `ownership_edges` (con → chủ), gốc cây → người | Có |
| Entity: lời của người | `intents` | Có |
| Entity: lời giao | `requests` (task, tiêu chí, ràng buộc, làn, ticket) | Có |
| `wasDerivedFrom` dạng quotation | Lời giao chèn nguyên văn bản ghi ý định (D24): `requests.intent_id` | Có |
| Activity | Một lần giao: yêu cầu từ lúc nhận tới lúc có kết quả, cộng các lượt | Có (yêu cầu); lượt chỉ có bộ đếm |
| `wasAssociatedWith` kèm Plan | Phiên làm việc theo định nghĩa (`definition_hash`) và bộ tool hiệu lực | Có (D34, D44) |
| Entity: kết quả | `results`, `wasGeneratedBy` yêu cầu, `wasAttributedTo` phiên | Có |
| Entity: phê duyệt | Hàng chờ duyệt của G10 | **Chưa có**; G10 |
| Bản ghi giao tin | `outbox` cộng `receipts` | Có; thân tin bị xoá sau 7 ngày, chưa có băm |

### 9.3 Áp vào tropero

| Ý | Giai đoạn | Đề xuất | Vì sao, và cái giá |
| --- | --- | --- | --- |
| `tropero audit <cây hoặc tham chiếu>` chỉ đọc, dựng từ sổ cái: ai giao gì, theo lời nào của người (trích dẫn bản ghi ý định), ai làm, kết quả nào, ai dừng, người làm gì từ CLI | G8 | **Lấy** | Mọi thứ đã có trong sổ cái [M]. Không gọi model nên tất định, không tốn token [S] |
| Mỗi tin trong `outbox` mang băm nội dung (SHA-256 của thân), tính lúc ghi | G8 | **Lấy** | SQS cũng dùng băm thân để khử trùng [N]. Sau khi `prune` xoá thân, băm vẫn chứng minh biên nhận là của nội dung nào [M; S]. Giá: 64 ký tự mỗi dòng |
| Cảnh báo có dấu vân trạng thái: `(loại, phiên, điều kiện, thế hệ)`. Cảnh báo mở hút lần kích hoạt cùng dấu vân; khi điều kiện hết thì đóng; lần sau là cảnh báo mới | G8 | **Lấy** | Đúng ngữ nghĩa của `dedup_key` [N PagerDuty]. Gas Town #4788 là lỗi khi thiếu nó [N]. Nhịp nhắc lại dùng thang của D19, không thêm tham số [M] |
| Xuất theo OpenTelemetry GenAI (span `invoke_agent`, thuộc tính `gen_ai.agent.id`, `gen_ai.conversation.id`), nội dung tắt mặc định | G12 | **Hoãn** | Quy ước còn ở mức Development [N]. Hợp với lớp plugin mỏng [S] |
| Mô hình PROV đầy đủ (RDF, PROV-O) | – | **Bỏ** | Chỉ cần từ vựng để chắc là không thiếu quan hệ nào; bảng 9.2 đã đủ [S] |
| Phê duyệt mang tham chiếu bằng chứng và không tái dùng cho thao tác khác | G10 | **Giữ** (synthesis) | Là entity còn thiếu trong bảng 9.2 |

---

## 10. Câu hỏi thiết kế G8 và các phương án

Mỗi câu hỏi có ít nhất hai phương án. Dòng "Bằng chứng nghiêng về" tách phần có nguồn [N], [M] với phần suy luận [S].

### 10.1 Thư gửi vai khi người giữ vai đổi

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Địa chỉ là phiên; đổi người thì chuyển thư | Giữ `recipient_id` là phiên. Khi đổi người, một giao dịch chuyển mọi tin chưa xác nhận của các loại tin theo vai từ phiên cũ sang phiên mới | Không thêm khái niệm mới; giống D55 | Tin "đã gửi" có thể đã vào lượt của người cũ, nên phải đọc biên nhận của người cũ **trước** khi chuyển. Mỗi loại tin mới phải nhớ khai là "theo vai" |
| B. Địa chỉ là vai, chọn người nhận lúc giao | `outbox` có cột vai; mỗi lần gửi ghi `(holder, epoch)`; biên nhận chỉ hợp lệ cho epoch đã nhận tin | Đúng mô hình Temporal, RabbitMQ, SQS: thư thuộc hàng; không bao giờ có thư nằm ở một phiên đã mất vai | Thêm cột, đổi truy vấn `unconfirmedMessages` và luật một tin `UPDATES` mỗi người nhận |
| C. Giao thức đổi người "thu hồi xong mới giao" (dùng chung với A hoặc B) | (1) Đánh dấu vai đang bàn giao, giữ thư của vai. (2) Chặn người cũ: thu hồi tool của vai, chờ lượt đang chạy kết thúc (có trần, như `renewNoteWaitSeconds`) hoặc dừng nó. (3) Đọc biên nhận lần cuối trên transcript của người cũ. (4) Tăng epoch, đặt người mới. (5) Nhả thư; tin chưa có biên nhận đi kèm dòng "có thể đã được người trước thấy" | Không bao giờ hai người cùng nhận | Một quãng không ai giữ vai; thư chờ trong quãng đó |

Bằng chứng nghiêng về **B cộng C**:

- [N] Mọi hệ bền đều giữ thư ở hàng và giao cho người đang giữ (Temporal, RabbitMQ, Kafka, SQS).
- [N] Các hệ ít trùng nhất đều thu hồi trước khi giao (Kafka cooperative, Akka hand-over, RabbitMQ quorum SAC).
- [N] Không hệ nào bỏ được hẳn bản trùng; tất cả dựa vào cờ giao lại và khoá idempotent.
- [S] A cộng C cũng đúng nếu mọi lần đổi người đi qua một chỗ duy nhất và không ai quên khai loại tin. Chọn A thì rẻ hơn; chọn B thì khó quên hơn.
- [M] Đổi phiên host dưới cùng phiên tropero (D32) đã là một trường hợp của C; G8 chỉ thêm trường hợp đổi sang một phiên tropero khác.

Khi không ai giữ vai: giữ bền không trần, mục inbox khi tin quá tuổi. Đối lập là đệm có trần và bỏ tin cũ nhất (Akka); cách đó không hợp vì thư của tropero là lời giao và báo cáo [N; S].

### 10.2 Thế hệ được kiểm ở đâu

| Phương án | Kiểm ở đâu | Được | Mất |
| --- | --- | --- | --- |
| A. Chỉ ở token | Đổi người thì đóng phiên cũ hoặc thu hồi token của nó; `resolveToken` trả 401 | Đã có (D32, `closeSession`) [M]; không đổi mã của tool | `reopenSession` cho token cũ hiệu lực lại [M]. Token theo phiên không phân biệt tool của vai với tool thường; người cũ còn sống (ví dụ vẫn là Lead) thì vẫn gọi được mọi thứ |
| B. Ở mỗi tool của vai, trong giao dịch | `caller == holder && epoch == current`, cùng giao dịch với lần ghi | Đúng chỗ mà Kleppmann, Chubby, Raft, Kafka đều kiểm [N] | Mỗi tool của vai phải đi qua một hàm chung; quên một tool là một lỗ |
| C. B cộng biên nhận và tin đi ra mang epoch | Biên nhận gắn `(holder, epoch)`; tin do vai gửi mang epoch của người gửi; có thể nhúng epoch vào dấu tin | Đóng cả ba cửa: ghi, nhận, gửi | Phải đổi định dạng dấu, hoặc thêm cột |

Bằng chứng nghiêng về **C**:

- [N] Một phía kiểm thì vỡ, bảng 3.2. Raft kiểm term trên mọi RPC. Kafka đóng epoch lên mọi batch và kiểm generation trên mọi lần commit.
- [S] Bảng tool × vai của G10 (synthesis) là nơi tự nhiên để một ca kiểm đi hết mọi tool của vai và gọi thử với epoch cũ.
- **Phần không phương án nào che được** là tác động ngoài daemon của phiên cũ (file, git, shell). Phần này cần bước "chờ hoặc dừng" của 10.1C, làn ghi (D27), và compare-and-set trên ref của G9 [N Kafka, Chubby; S].

### 10.3 Trần gửi lại, và chuyện gì xảy ra sau trần

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Không trần, chỉ cảnh báo | Gửi lại mãi như hôm nay; sau N lần thì thêm một mục inbox | Không mất tin nào | Chặn đầu hàng vẫn còn: mọi kết quả sau của người nhận đó chờ mãi [M `dispatch`] |
| B. Một trần chung | N = 3 lần gửi thật, cộng trần tuổi (ví dụ 24 giờ), rồi thành thư chết | Đơn giản | Gộp các lỗi khác bản chất. Lượt bị cắt lặp là ứng viên thư độc, khác hẳn host chập chờn |
| C. Trần theo loại lỗi | Lỗi gửi thật: 5 lần, ân hạn gấp đôi tới 10 phút như hiện có. Lượt đọc tin bị cắt: 1 lần (mở D51 cho mọi vai). Người nhận mất khỏi host: không đếm lần, có trần tuổi, vào inbox ngay. Mất kết nối, chờ sau lượt, bị giữ: không đếm | Khớp cách RabbitMQ 4.3 và Service Bus phân biệt loại lỗi [N] | Nhiều trường hợp hơn để kiểm |

Sau trần, mọi phương án B và C đều cần: trạng thái `dead` có lý do thuộc tập đóng; **nhả** ghi chú và kết quả đã gắn vào tin để lô sau mang chúng (sửa chỗ hở của `failMessage`) [M]; một mục `tropero inbox` với lệnh `retry` (tạo tin mới trỏ về tin cũ, như SQS redrive) và `discard`.

Bằng chứng nghiêng về **C**:

- [N] Ngành dùng trần 5–24, đếm riêng lỗi thật với lỗi mạng, chặn theo khoá, và đưa tin ra để đi tiếp.
- [S] Con số 5 và 1 là suy luận: mỗi lần gửi lại cho LLM tốn một lượt, nên nhỏ hơn mặc định của ngành.
- [N] D51 đã đặt 1 cho lượt bị cắt ở phiên gốc, nhưng con số đó chưa từng được đo ở quy mô [M].

### 10.4 `message_staff` có tới được agent không phải cấp dưới trực tiếp không

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Chỉ cấp dưới trực tiếp | Manager nhắn Lead của mình; Chief nhắn Manager và Lead không có Manager | Giữ D19 ("mỗi agent chỉ nghe chủ của nó") và luật Demeter (synthesis mục 5) | Người giám sát thấy agent cháu có vấn đề phải đi vòng qua chủ của nó |
| B. Nhắm tới bất kỳ ai trong cây con, nhưng tin **tới chủ** của agent đó, mang nhãn "người giám sát X nói về agent Y" | Một tham số `about`; tin vào lô cập nhật của chủ | Người giám sát chỉ đúng chỗ mà không cầm lái agent | Thêm một chặng; chủ có thể không làm theo |
| C. Nhắn thẳng bất kỳ agent nào | – | Nhanh | Hai người cùng lái một agent; agent nhận lời từ người không giao việc cho nó |

Bằng chứng nghiêng về **A**; B chấp nhận được:

- [N] Cấu trúc phân cấp bền nhất khi có agent lỗi, và agent tầng trên bị lỗi thì hại hơn (2408.00989).
- [N] Cursor cho worker chỉ nói với planner đã giao việc.
- [N] Điều phối viên bị chiếm là kịch bản tệ nhất (MADBench).
- [N] Claude Code cho **người** nhắn thẳng mọi teammate. Tương đương ở tropero là CLI của người (D33), không phải agent.
- [S] B chỉ đáng làm nếu cửa dùng thật cho thấy người giám sát hay phải đi vòng.

### 10.5 Worker có được nhắn worker không

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Không | Như ROADMAP | Không có vòng xác nhận, không theo số đông, không có đường lan lệnh tiêm ngang | Các làn hỏi nhau phải qua chủ, chậm một chặng |
| B. Ghi chú một chiều giữa hai agent cùng chủ, chủ thấy mọi tin, có ngân sách | ROADMAP để ngỏ, mở nếu có số đo | Phát hiện của một làn tới làn kia sớm hơn | Thêm tool cho agent (tính vào trần bề mặt tool D36); thêm đường cho lệnh tiêm |
| C. Trường phát hiện trong báo cáo hoặc ghi chú, có cờ "ảnh hưởng làn khác"; chủ phải xử lý | IF 8.1 | Không thêm kênh; chủ giữ bức tranh | Chủ phải làm thêm việc |

Bằng chứng nghiêng về **A**, với C là cách chữa phần thiếu:

- [N] Hệ lai tốn 515% mà không hơn; vòng xác nhận chiếm 13–22% token của lead; agent theo số đông 69–85%; lịch sử dùng chung làm lệnh tiêm lan hơn khoảng 20%; Cursor bỏ phối hợp phẳng.
- [N] Bằng chứng cho dòng ngang (Chain of Agents) là chuyển artifact có cấu trúc theo chuỗi định sẵn, không phải trò chuyện.
- [S] B chỉ đáng mở khi cửa dùng thật đếm được rằng các chủ hay phải chuyển lời giữa hai làn.

### 10.6 Peer cùng máy có đáng làm bây giờ không

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Làm đủ `list_peers` và `message_peer` ở G8 | Như ROADMAP | Hai Lead ở hai dự án nhắn nhau được | Hai tool trên mọi lượt của mọi Lead; cần giới hạn tốc độ, khử trùng, khung, không xác nhận (mục 6.5); chưa ai có nhu cầu đã ghi |
| B. Chỉ `list_peers` (đọc sổ đăng ký); muốn nhắn thì người chuyển | Một tool chỉ đọc | Lead biết dự án khác đang làm gì; không có kênh ghi | Vẫn tốn token mô tả tool |
| C. Hoãn tới sau cửa dùng thật | Sổ đăng ký vẫn làm (Manager và Chief cần), chỉ hoãn tool peer | Không tốn gì cho tới khi có nhu cầu | Điều kiện hoàn thành "hai Lead nhắn nhau được" của G8 phải dời |

Bằng chứng nghiêng về **C** (hoặc B nếu cần một bước nhỏ):

- [N] Không nguồn nào đo được lợi ích của trò chuyện ngang giữa các điều phối viên.
- [N] Mọi hệ có kênh đó đều phải thêm hàng rào: Claude Code cross-session (giới hạn tốc độ, bỏ tin lặp, trần 50, mà tài liệu vẫn ghi vòng chậm có thể trao đổi hàng nghìn tin); Gas Town (ngân sách mail theo vai, Mayor chỉ nhận việc chiến lược, coi trò chuyện thường ngày là phản mẫu).
- [N] Lệnh tiêm lan qua peer (Prompt Infection).
- [S, LS] YAGNI và Zawinski đã được [laws-of-software.md](laws-of-software.md) áp cho đúng hạng mục này.

### 10.7 Luật lưu trữ

| Phương án | Cách làm | Được | Mất |
| --- | --- | --- | --- |
| A. Giữ mọi dòng, chỉ xoá thân tin (hôm nay) | – | Mọi bằng chứng còn | Không có trần; `Ledger.check()` khoá chặt việc xoá dòng về sau [M] |
| B. Niêm phong cây đã đóng: bỏ thân lớn, giữ dòng, khoá, băm và một dòng tổng; `check()` tính cả số dư đã niêm phong | – | Sổ cái nhỏ lại mà mọi tham chiếu vẫn trỏ đúng; trả món nợ của `trees` | Phần thân đã bỏ chỉ còn băm; đọc lại cần file lưu |
| C. Xoá hẳn cây đã đóng sau N ngày, sau khi `VACUUM INTO` ra file lưu | – | File nhỏ thật | Cần cửa sổ bảo trì, gấp đôi dung lượng khi nén, và luật "không xoá thứ còn được tham chiếu" phải kiểm xuyên bảng |

Bằng chứng nghiêng về **A hôm nay, B khi có số đo, C để sau**:

- [N] Event store và Kafka chọn giữ khoá và giá trị cuối, giữ tombstone, không xoá chọn lọc ở giữa.
- [N] SQLite: `DELETE` không làm file nhỏ đi nếu không có `auto_vacuum` hay `VACUUM`. Bật `auto_vacuum` muộn cần một lần `VACUUM`.
- [M] Chưa có số đo nào về kích thước.
- [S] Danh sách "không bao giờ xoá khi còn tham chiếu" ở mục 8.2 áp cho mọi phương án.

### 10.8 Băm nội dung và dấu vân cảnh báo

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Không làm; khử trùng bằng luật riêng trong từng chỗ tạo tin | Không đổi lược đồ | Lặp lại lỗi kiểu Gas Town #4788 khi thêm kênh mới [N] |
| B. Băm trên `outbox`, dấu vân trên `notices` kiểu cảnh báo, theo ngữ nghĩa `dedup_key` (mở thì gộp, đóng xong thì mới) | Một luật cho mọi kênh; băm còn lại sau khi `prune` xoá thân | Hai cột; phải định nghĩa dấu vân cho từng loại cảnh báo |

Bằng chứng nghiêng về **B** [N PagerDuty, SQS, Claude Code cross-session; S về chi tiết].

### 10.9 Cửa dùng thật giữa G8 và G9

Không nguồn nào nói cửa này phải đo gì. Cả mục là [S]. Các số đo sau có khuôn từ nguồn:

| Số đo | Khuôn từ | Ngưỡng gợi ý |
| --- | --- | --- |
| Phần token đầu vào của Lead do tin phối hợp (cập nhật, nhắc, cảnh báo) chiếm | Cách đo của Claude Code #47930 [N] | Ghi lại; so với 13–22% của nguồn đó |
| Số lần gửi lại theo loại lỗi; số thư chết; tuổi của tin chờ lâu nhất | Các trường của mục 5.2 [N] | Thư chết khác 0 thì đọc từng cái |
| Số lần chủ chuyển lời giữa hai làn | Câu hỏi mở của 10.5 | Đủ nhiều thì mở 10.5B |
| Số lần người giám sát phải đi vòng qua chủ | Câu hỏi mở của 10.4 | Đủ nhiều thì mở 10.4B |
| Số tin tới sau khi đổi người giữ vai, và số việc bị làm hai lần | Mục 4.3 | Khác 0 thì kiểm tool idempotent |
| Kích thước sổ cái, `freelist_count`, kích thước WAL sau một tuần | Mục 8.3 | Quyết 10.7 |

---

## 11. Điều còn chưa biết

- **Chưa có số đo nào** về hành vi của agent LLM khi nhận một tin "giao lại, có thể đã được người trước thấy": nó làm lại, hay kiểm sổ cái trước. Cần một ca kiểm trên Claude và Pi thật [S].
- **Giám sát lệch ý vô tình** (không phải phá có chủ đích): tôi không tìm thấy bài nào có số đo. Các số ở mục 7 đều từ bối cảnh đối kháng.
- **Ảnh hưởng của prompt cache**: người giám sát đọc transcript có làm hỏng cache của phiên bị giám sát không. Tôi không thấy tài liệu Paseo nào nói [S: đọc qua host không gửi gì vào phiên nên lẽ ra không ảnh hưởng].
- Các bài báo ở chủ đề 4 dùng model 2023–2025 và benchmark ngắn. Không bài nào đo agent lập trình chạy dài nhiều giờ trong repo thật, trừ trace ChatDev và MetaGPT của MAST.
- Năm bài về monitor ở cuối mục 1.4 chỉ đọc abstract.
