# G9: tích hợp nhánh, cổng chất lượng, best of N, worktree, đo làn, báo cáo theo phần chênh, quyền đẩy mã

Ngày ghi: 2026-12-03. File này là kiến thức để quyết thiết kế G9, không phải quyết định. Mỗi mục trả lời một câu hỏi theo bốn phần: nguồn, ý chính, phương án, đề xuất. Quyết định vẫn thuộc [ROADMAP.md](../ROADMAP.md).

**Không lặp lại** những gì đã có trong các file trước, chỉ dẫn về chúng:

- [orchestrator-survey.md](orchestrator-survey.md) mục G9: tích hợp bằng CAS trên ref, hàng đợi không gọi model, bằng chứng gắn SHA, lệnh kiểm lấy từ nhánh đích, lỗi tích hợp có kiểu, "thu trước khi dọn", worktree mới tạo từ head hiện tại, worker không push, best of N tắt mặc định, bỏ merge gộp lô.
- [intent-fidelity.md](intent-fidelity.md) 7.5, 9.5, 9.6: best of N chỉ khi có bộ chọn tất định; báo lên Manager theo sự kiện chứ không theo lượt; judge LLM thiên vị.
- [synthesis.md](synthesis.md) mục 6 và [g8-coordination.md](g8-coordination.md) (fencing, `update-ref` là compare-and-set, fan-in của Manager phải nhỏ).

File này đào sâu bằng nguồn gốc (tài liệu, mã, bài báo) và bằng **thử trực tiếp với Git**, rồi chỉ ra chỗ các đề xuất cũ còn thiếu hoặc sai.

Ký hiệu:

- **[DOC]**: tài liệu chính thức.
- **[SRC]**: mã nguồn.
- **[BÀI]**: bài báo.
- **[ĐO]**: tôi tự chạy trên git 2.54.0 (Apple Git-157), macOS, trong một repo nháp. Lệnh và kết quả nằm ở từng mục.
- **[AP]**: nguồn do agent phụ đọc. Tôi đã đọc lại các chỗ chịu tải chính, ghi rõ ở từng mục; phần còn lại chỉ dùng làm định hướng.

---

## 0. Tóm tắt: những điều làm đổi hạng mục G9

1. **Tiến một nhánh đang được checkout là phá checkout của người** [ĐO]. `git update-ref refs/heads/main <mới> <cũ>` thành công (mã 0) ngay cả khi `main` đang mở ở checkout chính. Sau đó, checkout của người thấy commit vừa tích hợp như một thay đổi đã stage theo chiều xoá (`D  b.txt`). Một lần `git commit` của người sẽ xoá ngược việc đã tích hợp. `git branch -f` và `git push` vào nhánh đang checkout đều từ chối đúng vì lý do này; `update-ref` thì không. `integrate_branch` phải kiểm `git worktree list --porcelain` trước khi ghi.
2. **`git status` sạch chưa đủ để gỡ worktree** [ĐO]. `git worktree remove` không có `--force` vẫn xoá lặng lẽ file bị ignore (`.env`, `node_modules`) với mã 0. Worktree ở HEAD rời có commit riêng cũng bị gỡ với mã 0, và commit đó không còn ref nào trỏ tới; reflog HEAD của worktree mất theo. Paseo còn gỡ bằng `--force`. Điều kiện gỡ cần thêm ba phép kiểm: file ignore, HEAD, và tổ tiên hoặc ref lưu trữ.
3. **Agent trong worktree ghi được cấu hình Git dùng chung, và cấu hình đó chạy lệnh trong tiến trình của tropero** [ĐO]. `git config core.fsmonitor <script>` đặt từ một worktree làm mọi `git status` sau đó, ở mọi worktree, chạy script đó. `core.hooksPath` cũng vậy: `git worktree add` chạy hook `post-checkout`. Mọi lời gọi Git của tropero phải tắt các đường này, và phải đối chiếu băm của cấu hình chung.
4. **Mã thoát 1 của `git merge-tree --write-tree` không chỉ có nghĩa "xung đột"** [ĐO]. Tài liệu nói mã khác 0 và 1 là lỗi. Thực tế trên 2.54.0: tham chiếu sai (`nope`, `main~5` không tồn tại) cũng trả mã 1, stdout rỗng. Phải xác thực hai ref bằng `rev-parse --verify` trước, hoặc coi stdout rỗng là lỗi.
5. **`git diff --name-only` giấu đường dẫn gốc của một lần đổi tên** [ĐO]. Dời `outside.txt` vào `lane/inside.txt` thì chỉ in `lane/inside.txt`, nên làn trông như được giữ trong khi một file ngoài làn đã bị xoá. Đo làn phải dùng plumbing `git diff-tree -r -z --no-renames --name-status`. Lệnh này không đọc `diff.renames` của người dùng.
6. **Cổng không bắt được xung đột ngữ nghĩa nếu chạy trên nhánh thay vì trên kết quả tích hợp.** Uber đo được 5% xác suất xung đột thật chỉ với hai thay đổi chạm cùng vùng, và 40% với 16 [BÀI]. `merge-tree` sạch không nói gì về điều này [ĐO].
7. **Best of N: bộ chọn là nút cổ chai, không phải việc sinh.** Mọi nguồn đo đều thấy khoảng cách lớn giữa "có ít nhất một bản đúng" và "chọn đúng bản đúng". Lợi ích thực tế trên SWE-bench Verified là khoảng +5 tới +8 điểm, với N nhỏ (3–5) [BÀI]. Đề xuất: N ≤ 3, lọc bằng cổng, gộp các bản có cùng tree SHA, so sánh có cấu trúc với tiêu chí của người.
8. **Báo cáo theo phần chênh phải do tropero dựng từ sổ cái.** Con trỏ chỉ tiến khi tin có biên nhận. Con trỏ rơi ra ngoài hạn lưu (D64) thì báo rõ, như `410 Gone` của Kubernetes. Thao tác của Manager mang SHA mà nó dựa vào, để không hành động trên bản tóm tắt cũ.
9. **Trên một máy cá nhân, tropero không giữ được thông tin đăng nhập của người khỏi agent có shell.** `git credential fill`, `gh` và socket ssh-agent đều dùng được với cùng user. Việc làm được: không có tool push trong G9, bỏ biến token khỏi môi trường agent, và dựa vào luật phía server. Không được gọi đây là hàng rào.

---

## 1. Hàng đợi merge và tích hợp có cổng

### Nguồn

- Hàng đợi: bors-ng README <https://raw.githubusercontent.com/bors-ng/bors-ng/master/README.md> và homu README <https://raw.githubusercontent.com/rust-lang/homu/master/README.md> [SRC]; Zuul <https://zuul-ci.org/docs/zuul/latest/gating.html>; GitLab <https://docs.gitlab.com/ci/pipelines/merge_trains/>; GitHub <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue>; Mergify <https://docs.mergify.com/merge-queue/batches/>, <https://docs.mergify.com/merge-queue/batches/failures/>; Graphite <https://graphite.com/docs/graphite-merge-queue> [DOC]
- Ananthanarayanan và cộng sự, "Keeping Master Green at Scale", EuroSys 2019 (SubmitQueue của Uber), PDF: <https://lethain.com/static/blog/2019/eurosys19uber.pdf> [BÀI]
- Git: <https://git-scm.com/docs/git-merge-tree>, <https://git-scm.com/docs/git-merge-base>, <https://git-scm.com/docs/git-update-ref> [DOC]; ghi chú phát hành 2.38–2.50 trong `Documentation/RelNotes/` của <https://github.com/git/git> [SRC]; các cách merge của GitHub <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/about-merge-methods-on-github>; Git của Debian 12 <https://packages.debian.org/bookworm/git> [DOC]

### Ý chính

**Luật gốc.** homu nêu đúng ý: kiểm phải chạy *ngay trước khi merge*, không phải lúc PR được mở, vì các PR khác merge sau đó vẫn làm nhánh mặc định hỏng [homu README]. bors-ng merge nhánh chính với các PR vào nhánh `staging`, chạy CI trên đúng commit đó, đạt thì fast-forward nhánh chính tới `staging`; nhánh chính khi đó chứa "đúng từng bit" thứ vừa được kiểm. Ví dụ trong README chính là một xung đột ngữ nghĩa: PR 1 đổi tên `bifurcate()`, PR 2 thêm một lời gọi tới tên cũ; mỗi PR đạt riêng, gộp lại thì hỏng, không có xung đột văn bản nào. bors-ng nay **ngừng nhận tính năng** và khuyên dùng merge queue của GitHub [bors-ng README].

**Các hệ hiện có khác nhau ở cách đánh đổi thông lượng lấy công tính toán.**

| Hệ | Cơ chế | Khi một mục hỏng | Chi tiết đáng chú ý |
| --- | --- | --- | --- |
| bors-ng | Gộp lô vào `staging`, hỏng thì chia đôi | Chia đôi tới khi còn một PR, rồi trả PR đó về người viết | Chi phí O(E log N) so với O(N) của bản bors đầu (kiểm từng PR một) [bors-ng README] |
| Zuul | Kiểm suy đoán: mục thứ N chạy trên N−1 mục phía trước, giả định chúng sẽ đạt | Bỏ kết quả của mọi mục phía sau, chạy lại không có mục hỏng | Cửa sổ chủ động bắt đầu ở 20, +1 mỗi lần merge đạt, chia đôi mỗi lần hỏng (kiểu TCP), có sàn. Tài liệu tự nhận khi hỏng nhiều thì tốn tài nguyên "ngày càng lớn mà được ít" [Zuul] |
| GitLab merge trains | Mỗi MR chạy pipeline trên kết quả gộp của các MR phía trước | MR hỏng bị gỡ, pipeline phía sau bị huỷ và chạy lại | Mặc định 20 pipeline song song. Pipeline hỏng của train không thử lại được: phải xếp lại MR; với job chập chờn, tài liệu khuyên `retry`. "Merge immediately" khởi động lại cả train [GitLab] |
| GitHub merge queue | Nhóm `merge_group` = nhánh đích + các PR phía trước + PR này | PR hỏng bị gỡ, các nhóm phía sau dựng lại | Đồng thời 1–100. Có hạn chờ check. Tắt "Only merge non-failing pull requests" thì một PR từng trượt vẫn merge được nếu nhóm sau chứa nó đạt: giúp với test chập chờn, đổi lại bằng chứng không còn gắn với từng PR. "Jump to the front" dựng lại mọi nhóm đang chạy [GitHub] |
| Mergify | Lô 1–128 PR, chờ đủ lô (mặc định 30 giây) | Cắt lô thành nhiều phần có thứ tự theo số check song song. PR cuối không bao giờ được kiểm riêng: các phần khác đạt thì nó là thủ phạm | `skip_intermediate_results` là chống chập chờn. Bật "require branches to be up to date" của GitHub thì lô không merge được [Mergify] |
| Graphite | Biết stack: xếp cả stack thì kiểm song song cả stack | Tài liệu không nói các PR phía sau trong stack ra sao | Tuỳ chọn fast-forward riêng của Graphite; không dùng chung với merge queue của GitHub [Graphite] |

**Số đo của Uber** (Hình 1, 2 và mục 2.2, 10 của bài) [BÀI]:

- Xung đột thật: thay đổi thứ n đạt riêng, n−1 thay đổi trước gộp lại đạt, gộp cả n thì hỏng. Xác suất là 5% với hai thay đổi có thể chạm nhau, và 40% với 16.
- Thay đổi "cũ" 1–10 giờ so với HEAD có 10–20% khả năng làm nhánh chính đỏ.
- Một hàng đợi đơn với 1 000 thay đổi mỗi ngày, mỗi thay đổi 30 phút, thì thay đổi cuối chờ hơn 20 ngày.
- Mục 10 tự nhận giới hạn: hệ giữ thứ tự nộp, nên thay đổi nhỏ phải chờ sau một thay đổi lớn chạy lâu. Đây chính là vấn đề chết đói và công bằng.

**Các kiểu hỏng rút ra:**

| Kiểu hỏng | Ví dụ trong nguồn | Với hàng đợi cục bộ của tropero |
| --- | --- | --- |
| Cổng chập chờn | GitHub, GitLab và Mergify đều có đường riêng cho nó: bỏ cờ non-failing, `retry`, `skip_intermediate_results` | Hàng đợi nối tiếp nên không có hiệu ứng nhóm. Còn lại câu hỏi "đạt sau khi thử lại" có tính là đạt không (mục 2) |
| Chết đói | Uber mục 10: thứ tự cố định, việc lớn chặn việc nhỏ. Nhánh bị trả về vì gốc đã đổi, xếp lại ở cuối hàng, có thể bị trả về mãi | Vài nhánh mỗi repo; vẫn cần thứ tự theo lần xin đầu tiên và trần số lần bị trả |
| Chia đôi lô | bors-ng, Mergify: tốn O(E log N) lần chạy; mục cuối được suy ra chứ không kiểm | Không cần: không gộp lô |
| Gốc cũ | Uber: 1–10 giờ thì 10–20% làm đỏ. GitHub "strict" bắt cập nhật trước khi merge | Kiểm trên đúng commit sẽ thành nhánh đích; gốc đổi thì kiểm lại |
| Xung đột ngữ nghĩa | Ví dụ `bifurcate` của bors-ng; tôi dựng lại được [ĐO] | Chỉ cổng chạy trên kết quả tích hợp mới bắt được, và chỉ khi cổng có test chạm tới chỗ đó |

**Nguyên thuỷ của Git, đã đọc tài liệu và thử.**

`git merge-tree --write-tree <a> <b>` [DOC]:

- Tính merge như `git merge` (ba chiều, dò đổi tên, gộp nhiều gốc chung). Không đọc, không ghi index hay worktree, không tạo commit, không đổi ref. Nó **có ghi object** (cây kết quả); `--quiet` (git 2.50) thoát sớm khi gặp xung đột và tránh ghi phần lớn object.
- Stdout: merge sạch thì một dòng OID của cây; có xung đột thì OID của cây (có dấu xung đột), danh sách `<mode> <object> <stage> <tên file>`, rồi các thông điệp. `--name-only` chỉ in tên file; `-z` dùng NUL.
- Tài liệu dặn: không suy ra "sạch" từ danh sách file rỗng (có xung đột đổi tên thư mục không có file nào), không dò cây để tìm xung đột, không cho máy đọc phần thông điệp.
- Mã thoát theo tài liệu: 0 sạch, 1 xung đột, khác là lỗi. **Thực tế** [ĐO]:

  ```
  git merge-tree --write-tree t1 t2      → in OID cây,                         mã 0
  git merge-tree --write-tree t1 t3      → OID + 3 dòng stage của f.txt + CONFLICT, mã 1
  git merge-tree --write-tree t1 nope    → stderr "nope - not something we can merge", stdout rỗng, mã 1
  git merge-tree --write-tree --quiet t1 t3 → không in gì, mã 1
  ```

  Lỗi tham chiếu và xung đột cùng ra mã 1.
- `--stdin` đảo quy ước: dòng trạng thái của từng merge là 1 nếu sạch, 0 nếu xung đột; mã thoát là 0 dù có xung đột [DOC, ĐO].
- Phiên bản [SRC]: `--write-tree` 2.38; `--stdin` 2.39 (2.49 vá một lỗi deadlock); `--merge-base` 2.40, không nhận nhiều gốc chung và có thể "mất một số thay đổi" so với `git merge` [DOC]; `-X` 2.43; đối số là cây 2.45; `--quiet` 2.50. Debian 12 ship 2.39.5: có `--write-tree`, chưa có `--merge-base` lẫn `--quiet`.
- Xung đột ngữ nghĩa [ĐO]: nhánh `s1` đổi `def f` thành `def g`; nhánh `s2` thêm `use2.py` gọi `from api import f`. `merge-tree` trả mã 0, và cây kết quả chứa đồng thời `def g(x)` và `from api import f`.

`git merge-base --is-ancestor A B` [DOC, ĐO]:

- Mã 0: A là tổ tiên của B; mã 1: không phải; lỗi là mã khác 1 (ref sai cho 128 [ĐO]). Đây là phép chứng minh "đã tích hợp": nhánh đích chứa commit đầu nhánh.
- Phép này chỉ đúng khi commit không bị viết lại. Squash và rebase tạo SHA mới, GitHub ghi rõ SHA gốc mất [GitHub merge methods]; khi đó bằng chứng gỡ worktree phải dựa vào thứ yếu hơn (so cây, patch-id).

`git update-ref <ref> <mới> <cũ>` [DOC]: chỉ ghi nếu giá trị hiện tại bằng `<cũ>` (40 số 0 hoặc rỗng: ref phải chưa tồn tại). `--stdin` có `start/prepare/commit/abort` và `verify`: nhiều ref cùng khoá, khớp hết thì ghi hết, không thì không ghi gì, nhưng người đọc đồng thời có thể thấy một phần. `-m` ghi lý do vào reflog.

**Ghi vào nhánh đang được checkout** [ĐO]. Repo nháp, `main` đang mở ở checkout chính:

```
git branch -f main <mới>                    → fatal: cannot force update the branch 'main' used by worktree …, mã 128
git update-ref refs/heads/main <mới> <cũ>   → mã 0
git status --porcelain                      → "D  b.txt"   (file của commit vừa tích hợp hiện ra như đã stage để xoá)
```

Git tự từ chối `push` vào nhánh đang checkout của repo không bare. Lý do in ra: làm index và worktree lệch với thứ vừa đẩy vào, và phải `git reset --hard` [ĐO, thông điệp của `receive-pack`]. `update-ref` là plumbing nên không kiểm. Còn `git merge --ff-only <commit>` chạy *trong* worktree đang mở nhánh đó thì tiến cả ref lẫn file, và từ chối nếu phải ghi đè thay đổi cục bộ [ĐO].

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. **Chỉ fast-forward.** Nhánh đích chưa đổi kể từ gốc của nhánh: commit ứng viên chính là đầu nhánh, cổng chạy trên SHA đó, rồi `update-ref` CAS. Gốc đã đổi: trả `needs_update` (`base_moved`) để Lead tự rebase | Lịch sử thẳng. SHA đã kiểm = SHA được tích hợp = đầu nhánh, nên phép tổ tiên chứng minh trọn. Không commit nào do tropero viết | Mỗi lần gốc đổi tốn một lượt của Lead và một lần chạy cổng. Với k nhánh xong gần nhau, nhánh cuối có thể bị trả k−1 lần |
| B. **Commit merge do tropero dựng.** `merge-tree --write-tree T H` sạch thì `commit-tree <cây> -p T -p H` thành ứng viên C; cổng chạy trên C; `update-ref` CAS. Xung đột thì trả `needs_update` (`conflict`, kèm file) | Không cần lượt model khi không có xung đột văn bản. H vẫn là tổ tiên (cha thứ hai), nên phép chứng minh vẫn đúng. Bắt được xung đột ngữ nghĩa vì cổng chạy trên C. Giống `staging` của bors | Lịch sử có commit merge. Commit do tropero viết (tác giả, nội dung lời commit). Repo bật "linear history" sẽ không chịu |
| C. Tropero tự rebase (cherry-pick hay `git replay`) rồi cập nhật nhánh | Lịch sử thẳng, không cần Lead | Viết lại SHA: đầu nhánh cũ không còn là tổ tiên. Nhánh đang mở trong worktree của Lead thì không được dời ref dưới chân nó (đúng lỗi của `update-ref` ở trên) |
| D. Squash | Lịch sử gọn | Mất phép tổ tiên. Tiền lệ của GitHub cho thấy dùng lại nhánh sau squash sinh xung đột lặp lại [GitHub merge methods] |
| E. Gộp lô, kiểm suy đoán | Thông lượng cao khi hàng dài | Phải có chia lô, huỷ và dựng lại. Bằng chứng gắn với nhóm, không gắn với từng nhánh. Quy mô của tropero (vài nhánh mỗi repo) không cần; Zuul tự nhận phí khi hỏng nhiều |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy** A làm mặc định, đúng như ROADMAP. **Lấy** B làm tuỳ chọn theo phân công (`integration: "ff" | "merge"`), vì đó là cách duy nhất giữ được phép chứng minh tổ tiên mà không tốn lượt model mỗi lần gốc đổi. **Bỏ** C, D, E. Một lần `integrate_branch`, nối tiếp theo từng dự án, gồm các bước sau.

1. **Ghi ý định trước** (theo khuôn D20): dòng `integrations` gồm nhánh, SHA đầu nhánh lúc xin (H), ref đích, SHA đích (T) và trạng thái.
2. **Xác thực ref** bằng `git rev-parse --verify --end-of-options <ref>^{commit}`. Đầu nhánh hiện tại khác H thì trả `branch_moved`: Lead commit thêm sau khi xin, tức lời xin đã cũ.
3. **Đối chiếu băm cấu hình Git dùng chung** (mục 4).
4. **Đo làn** trên `merge-base(T, H)..H` (mục 5). Ngoài làn thì trả `out_of_lane`. Diff chạm tệp cổng hoặc tệp được bảo vệ thì thành mục `needs_human`.
5. **Dựng ứng viên.** `merge-base --is-ancestor T H` trả 0 thì C = H. Không thì:
   - chế độ `ff`: chạy `merge-tree --write-tree --name-only -z T H` chỉ để báo trước cho Lead rằng rebase sẽ xung đột ở file nào, rồi trả `base_moved`;
   - chế độ `merge`: dựng C như phương án B.
6. **Chạy cổng trên C** (mục 2). Bằng chứng khoá theo (C, băm định nghĩa cổng). C bất biến nên bằng chứng đạt dùng lại được khi lời xin bị trả rồi gửi lại y nguyên.
7. **Kiểm nơi nhánh đích đang mở.**
   - Không worktree nào mở nhánh đích: `git update-ref -m "tropero: integrate <phân công>" refs/heads/<đích> C T`.
   - Nhánh đích đang mở trong một worktree sạch: `git -C <worktree đó> merge --ff-only C`, sau khi `verify` T vẫn đúng. Cửa sổ giữa hai bước rất ngắn và nằm trong khoá của dự án.
   - Worktree đó bẩn: `needs_human`, không bao giờ `update-ref`.
8. **CAS hỏng** (nhánh đích bị đổi ngoài hàng đợi): quay lại bước 5.
9. **Chứng minh** bằng `merge-base --is-ancestor H <đích>`, ghi vào sổ cái, báo Lead và Manager.

Các điểm phụ:

- **Phục hồi sau khi chết:** đích bằng C thì đã tích hợp; đích bằng T thì làm lại; khác cả hai thì đánh giá lại từ bước 5.
- **Thứ tự** theo lần xin *đầu tiên* của phân công, không theo lần gửi lại: nhánh bị trả `base_moved` giữ chỗ cũ. Mỗi phân công có trần số lần bị trả `base_moved`, vượt trần thì vào `tropero inbox`. Chặn được kiểu chết đói ở trên mà không cần cơ chế công bằng nào khác.
- **Sàn phiên bản Git là 2.38**, kiểm lúc daemon khởi động. Không dùng `--merge-base` và `--quiet`, để chạy được trên Debian 12.
- **Điều kiện hoàn thành** "gặp xung đột thì không thay đổi gì" đúng với ref, index và worktree, nhưng `merge-tree` vẫn ghi object không ai trỏ tới (gc sẽ dọn). Nên viết là "không ref, index hay file nào đổi".

---

## 2. Cổng chất lượng do bộ điều phối chạy

### Nguồn

Agent phụ đọc phần lớn [AP]. Tôi đọc lại `grading.py` của SWE-bench, trang hooks của Claude Code, và trang risks-and-mitigations của Copilot coding agent; các con số khác của mục này là [AP].

- SWE-bench: <https://www.swebench.com/SWE-bench/reference/harness/> [DOC]; `run_evaluation.py`, `docker_utils.py`, `grading.py`, `infra_failure.py` trong <https://github.com/SWE-bench/SWE-bench/tree/main/swebench/harness>, `test_spec/python.py` ở tag v3.0.0 [SRC]; <https://openai.com/index/introducing-swe-bench-verified/>
- SWE-agent: `tools/submit/bin/submit`, `tools/review_on_submit_m/bin/submit`, `config/default.yaml` trong <https://github.com/SWE-agent/SWE-agent> [SRC]. OpenHands: <https://docs.openhands.dev/openhands/usage/sandboxes/overview.md>. Aider: <https://aider.chat/docs/usage/lint-test.html>, `aider/coders/base_coder.py` trong <https://github.com/Aider-AI/aider> [DOC, SRC]
- Claude Code: <https://code.claude.com/docs/en/hooks>, <https://code.claude.com/docs/en/sandboxing>. Codex CLI: <https://learn.chatgpt.com/docs/sandboxing> (đích chuyển hướng 308 từ developers.openai.com), `codex-rs/linux-sandbox/README.md` và `codex-rs/config/src/shell_environment_policy.rs` trong <https://github.com/openai/codex>. Copilot: <https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent>, <https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations>
- GitHub: <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches>, <https://docs.github.com/en/rest/checks/runs>, <https://docs.github.com/en/rest/commits/statuses>, <https://docs.github.com/en/actions/reference/limits>, <https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-cancellation> [DOC]
- Chập chờn và kín: <https://testing.googleblog.com/2016/05/flaky-tests-at-google-and-how-we.html>; Bazel <https://bazel.build/reference/test-encyclopedia>, <https://bazel.build/reference/command-line-reference>, <https://bazel.build/basics/hermeticity>; Buildkite <https://buildkite.com/docs/test-engine/quarantine>, <https://buildkite.com/docs/pipelines/configure/tests/flaky-tests> [DOC]

### Ý chính

**Hệ chấm điểm nghiêm túc không tin lời và không tin log.**

- **SWE-bench lấy test từ chỗ đáng tin.** Bộ chấm đặt lại các file test về `base_commit`, áp bản test của chính benchmark, chạy, rồi đặt lại lần nữa [SRC v3.0.0]. Bản vá của agent không quyết định test nào chạy.
- **SWE-bench ghi mã thoát, không chỉ log.** Mã thoát của lệnh test được ghi vào log. Log báo không có lỗi mà mã thoát khác 0 thì log bị bác, vì một bản vá có thể tự in dòng `PASSED` (ví dụ qua hook `conftest.py`) [SRC `grading.py`, tôi đã đọc lại].
- **SWE-bench coi "không chạy test nào" là chưa chạy, không phải đạt.** Ví dụ "Executed 0 of 0"; mẫu `SUITE_RAN` [SRC].
- **SWE-bench có hạn chờ 1 800 giây** mỗi instance. Hết giờ thì gửi `kill -TERM` vào tiến trình trong container và ghi dòng "Timeout error" [SRC].
- **SWE-bench tách lỗi hạ tầng.** `infra_failure.py` gắn nhãn OOM, Docker hỏng, DNS, "collected 0 items" để tách khỏi bản vá sai. Nhãn chỉ để tham khảo, không đổi mẫu số [SRC].
- **SWE-bench Verified:** 93 lập trình viên gán nhãn 1 699 mẫu. 61,1% bị đánh dấu có test có thể bác oan lời giải đúng. Còn lại 500 mẫu [DOC].
- **`submit` của SWE-agent không chạy test.** Chế độ review bắt agent chạy lại script tái hiện lỗi và hoàn tác file test đã sửa, rồi mới cho `submit -f`. Đầu ra mỗi lần quan sát cắt ở 100 000 ký tự [SRC].
- **Aider:** `--test-cmd`, `--auto-test` (mặc định tắt). Mã thoát khác 0 là trượt; đầu ra được đưa lại cho model, tối đa 3 vòng sửa (`max_reflections = 3`) [SRC].
- **Hook của Claude Code** [DOC, đã đọc lại]: mã 2 ở `Stop` không cho Claude dừng; hạn chờ mặc định 600 giây cho hook `command`; đầu ra chặn ở 10 000 ký tự, phần vượt ghi ra file và Claude nhận đường dẫn kèm 2 000 ký tự đầu. Hook chạy *trong* phiên của agent, ngoài sandbox, và cấu hình trong dự án sửa được.
- **Copilot coding agent:** workflow không chạy trên commit của agent cho tới khi một người có quyền ghi bấm duyệt; luật nhánh và check bắt buộc của repo áp cho PR của nó [DOC].
- **GitHub gắn check vào commit** [DOC, AP]: check run bắt buộc có `head_sha`, chỉ check trên commit mới nhất được tính; một check bắt buộc ghim được vào một GitHub App nguồn, trạng thái cùng tên từ nguồn khác không làm nó đạt; `output.text` tối đa 65 535 ký tự; kết luận là tập đóng `success, failure, neutral, cancelled, skipped, timed_out, action_required, stale`. Actions: `timeout-minutes` mặc định 360; khi huỷ gửi SIGINT, 7,5 giây sau SIGTERM, 2,5 giây sau nữa giết cả cây tiến trình.
- **Chập chờn ở Google** [AP]: khoảng 1,5% lần chạy test chập chờn; khoảng 84% lần chuyển từ đạt sang trượt sau merge có dính test chập chờn. Chạy lại, "chỉ trượt sau 3 lần" và cách ly đều được tác giả ghi là có thể che lỗi thật.
- **Bazel** [DOC, AP]: chỉ mã thoát 0 là đạt, chữ PASS/FAIL bị bỏ qua; hạn chờ theo cỡ 60, 300, 900, 3 600 giây; `--flaky_test_attempts` mặc định 1 lần cho test thường, 3 cho test `flaky=1`, và test phải chạy hơn một lần mới đạt được báo **FLAKY**; HOME là thư mục tạm, `TZ=UTC`; sandbox vẫn cho mạng theo mặc định.
- **Buildkite** [DOC, AP]: "muted" vẫn chạy và ghi kết quả nhưng không chặn build, "skipped" thì không có dữ liệu; "passed on retry" nghĩa là cùng một SHA vừa trượt vừa đạt.

**Kín (hermetic) trên máy cá nhân là không thực tế; "kiểm soát và ghi dấu vân" thì được.**

- Sandbox của Claude Code (Seatbelt trên macOS, bubblewrap trên Linux) chặn ghi và mạng, nhưng **đọc được cả máy** theo mặc định [DOC].
- Codex CLI tắt mạng theo mặc định và đặt `.git` chỉ đọc trong vùng được ghi [DOC]. Theo mã của Codex, môi trường mặc định thừa kế mọi biến và không tự lọc `*TOKEN*`, `*SECRET*` [SRC, AP].
- Trên macOS không có PID namespace, nên giết cả nhóm tiến trình (`setsid` rồi `kill(-pgid)`) vẫn để lọt tiến trình con đã tự tách nhóm. Codex ghi nhận đúng giới hạn này cho chế độ không có namespace [SRC, AP].

### Phương án và trade-off

**Định nghĩa cổng nằm ở đâu.**

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Manager viết `gates` tự do trong `ProjectAssignment` (ROADMAP hiện tại) | Linh hoạt | Model quyết định thước đo của chính cây nó điều. Manager làm cổng yếu đi được mà người không thấy |
| B. Người khai cổng một lần cho repo: tệp đã commit trên nhánh đích, đọc từ nhánh đích lúc tích hợp, hoặc cấu hình của tropero. Phân công chỉ **thêm** được cổng hoặc nâng cổng tuỳ chọn thành bắt buộc | Cổng là tiêu chí nhận của người, giữ nguyên qua mọi tầng; giống check ghim nguồn của GitHub và test đặt lại của SWE-bench | Người phải khai một lần. Đổi cổng là một commit lên nhánh đích, đi qua người |
| C. Tin hook `Stop` trong phiên agent | Phản hồi sớm, rẻ | Hook nằm trong tầm với của agent; không phải bằng chứng |

**Chạy cổng ở đâu.**

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Trong worktree của Lead | Không tốn cài đặt | Agent sửa được file giữa lúc chạy; có thay đổi chưa commit; SHA không xác định |
| B. Worktree tích hợp riêng của tropero, mỗi dự án một cái, khoá lại; `checkout --detach C`, `clean -ffd` (giữ file ignore như `node_modules`) | Đúng SHA; nhanh vì giữ thư mục phụ thuộc | File ignore cũ (cache build) có thể che lỗi |
| C. Worktree mới mỗi lần, thêm lệnh `setup` | Sạch nhất | Chậm (cài phụ thuộc mỗi lần) |
| D. Container hay devcontainer | Gần kín nhất | Ngoài phạm vi: tropero không phải sandbox (ROADMAP mục 1) |

**Chập chờn.** Có ba cách: (a) không thử lại; (b) thử lại trên **cùng SHA**, đạt thì ghi `flaky` và tính là đạt; (c) cách ly do người khai, cổng vẫn chạy nhưng không chặn (kiểu "muted" của Buildkite).

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy** định nghĩa cổng theo phương án B, và **sửa** câu ROADMAP "`ProjectAssignment` khai các lệnh kiểm": phân công chỉ được thêm cổng. Diff chạm tệp cổng thì thành mục `needs_human`, như orchestrator-survey đã đề xuất.

**Lấy** worktree tích hợp B. Cổng khai `fresh: true` thì dùng C. Mọi lệnh Git trên worktree này chạy với `-c core.hooksPath=/dev/null -c core.fsmonitor=false` (mục 4).

**Bản ghi bằng chứng** cho mỗi lần chạy một cổng là tối thiểu sau, mỗi trường có lý do:

| Trường | Vì sao |
| --- | --- |
| `gate` (tên), `argv`, nguồn định nghĩa (đường dẫn + blob SHA trên nhánh đích, hoặc khoá cấu hình) | Biết đã chạy đúng lệnh của người |
| `commit` (C) và `tree` của C; `base` (T); kiểu ứng viên (`ff` hoặc `merge`) | Bằng chứng gắn SHA; SHA đổi thì bằng chứng hết hiệu lực |
| `attempt`, `started_at`, `duration_ms` | Phân biệt lần thử lại, đo cổng chậm dần |
| `exit_code`, `signal`, `timed_out` | Phán quyết chỉ dựa vào đây, không dựa vào chữ trong log |
| `verdict` ∈ `pass, fail, timed_out, error, flaky, canceled` | Tập đóng, theo khuôn kết luận của check run và nhãn hạ tầng của SWE-bench; `error` là không khởi động được (lệnh không có, thiếu quyền) |
| `output_bytes`, `output_sha256`, đường dẫn log đầy đủ, `excerpt` (đầu + cuối) | Lưu đủ, chỉ cho model xem một lát |
| dấu vân môi trường: OS, bản Git, băm danh sách biến môi trường được giữ, băm cấu hình Git chung | Không kín thì ít nhất biết đã chạy trong điều kiện nào |

**Giới hạn thời gian và đầu ra.** `timeoutSeconds` theo từng cổng, mặc định 600 (ngang hook của Claude Code), trần 3 600. Cổng chạy trong nhóm tiến trình riêng; hết giờ thì gửi INT, 7,5 giây sau TERM, 2,5 giây sau KILL cho cả nhóm, theo nhịp của Actions. Log lưu đủ tới một trần byte (ví dụ 10 MB, vượt thì có cờ `truncated`). Phần đưa vào tin cho model là 2 000 ký tự đầu cộng 6 000 ký tự cuối, kèm dòng nói đã cắt và đường dẫn log: lỗi thường nằm ở cuối, và tin của tropero đi vào context của Lead nên không được dài như 100 000 ký tự của SWE-agent.

**Chập chờn.** Mặc định không thử lại. Người khai `retries` (tối đa 2) cho từng cổng; đạt sau khi thử lại thì `verdict = flaky`, vẫn tính là đạt cho cổng đó, và hiện trong báo cáo lên Manager. Không bao giờ thử lại trên SHA khác. **Bỏ** cách ly ở G9: chưa ai cần, và Google đã cảnh báo nó che lỗi thật.

**Môi trường.** Cổng chạy với **đúng môi trường của agent trong room** (D14), không với môi trường của daemon: mã do agent viết chạy trong cổng, nên nếu daemon mang một biến mà agent không có (ví dụ `GH_TOKEN` của shell đã khởi động tropero) thì một test do agent viết sẽ đọc được nó. Không hứa kín, không tắt mạng ở G9, và tài liệu nói rõ điều đó.

**Bỏ** việc đọc log để đoán "có test nào chạy không". Cổng là lệnh của người; một lệnh trả 0 mà không chạy gì là lỗi của định nghĩa cổng. Ghi vào rủi ro.

---

## 3. Best of N cho một việc

### Nguồn

Agent phụ đọc. Tôi đọc lại tóm tắt của CodeMonkeys và bảng loại bỏ từng phần của Agentless.

- Bài báo [BÀI]: AlphaCode <https://arxiv.org/pdf/2203.07814>; CodeT <https://arxiv.org/abs/2207.10397> (tóm tắt); Large Language Monkeys <https://arxiv.org/html/2407.21787>; Agentless <https://arxiv.org/html/2407.01489v2>; CodeMonkeys <https://arxiv.org/html/2501.14723>; SWE-Gym <https://arxiv.org/html/2412.21139>; R2E-Gym <https://arxiv.org/html/2504.07164>; Trae Agent <https://arxiv.org/html/2507.23370v1>; S* <https://arxiv.org/html/2502.14382>; "Inference Scaling fLaws" <https://arxiv.org/html/2411.17501>; PatchDiff <https://arxiv.org/abs/2503.15223>
- Judge LLM [BÀI]: MT-Bench <https://arxiv.org/html/2306.05685v4>; <https://arxiv.org/abs/2305.17926>, <https://arxiv.org/abs/2404.13076>, <https://arxiv.org/abs/2406.07791> (tóm tắt); CodeJudgeBench <https://arxiv.org/html/2507.10535v2>
- Công bố của các hãng: Anthropic <https://www.anthropic.com/news/claude-3-7-sonnet>, <https://www.anthropic.com/news/claude-4>, <https://www.anthropic.com/engineering/multi-agent-research-system>, <https://code.claude.com/docs/en/best-practices>; OpenHands <https://openhands.dev/blog/sota-on-swe-bench-verified-with-inference-time-scaling-and-critic-model>, <https://arxiv.org/abs/2603.03800>; Augment <https://www.augmentcode.com/blog/1-open-source-agent-on-swe-bench-verified-by-combining-claude-3-7-and-o1>; Codex CLI (`codex cloud --attempts`, 1–4) <https://learn.chatgpt.com/docs/cli/reference>; Cognition <https://docs.devin.ai/use-cases/gallery/batch-3-agents-best-solution>; `/best-of-n` trong worktree <https://docs.grok.com/build/agents-window/configuration/worktrees> (đích chuyển hướng 308 của <https://cursor.com/docs/configuration/worktrees>, tôi kiểm bằng `curl -I`)

### Ý chính

**Sinh nhiều bản làm tăng độ phủ; chọn mới là chỗ mất.**

| Nguồn | Oracle (có ít nhất một bản đúng) | Bản được chọn | Ghi chú |
| --- | --- | --- | --- |
| Agentless, SWE-bench Lite, 40 bản | 42,0% | 32,0% | Bỏ phiếu đa số 25,67% → thêm test hồi quy 27,00% → thêm test tái hiện 32,00% (đã đọc lại) |
| CodeMonkeys, SWE-bench Verified, 10 bản | 69,8% | 57,4% | Chọn ngẫu nhiên 45,8%. Chọn thì tốn 5,8% ngân sách, sinh bản sửa tốn 59,6%. Tóm tắt xác nhận 57,4% và ~2 300 USD |
| SWE-Gym, k = 16 | 42,8% | 32,0% | Khoảng cách giữa bộ chọn đã huấn luyện và oracle tăng theo k |
| R2E-Gym, k = 26 | 64,4% | 51,0% | Chỉ test khoảng 43,7%; chỉ đọc trajectory khoảng 42,8%; lai cả hai 51,0% |
| Trae Agent, N = 3, ba model | 73,4% | 65,7% | Chọn ngẫu nhiên 56,3%. Judge kiểu LLM đi lên rồi đi xuống khi N tăng từ 1 tới 10 |
| AlphaCode, 1M mẫu (đọc từ hình) | ≈35,7% | ≈28,5% | Gom cụm theo hành vi trên input sinh ra hơn hẳn chỉ lọc |

**Lợi ích thực tế vừa phải, N nhỏ.**

- Anthropic, chế độ "nhiều lần thử song song, bỏ bản làm hỏng test hồi quy nhìn thấy được, chấm bằng model": 63,7% → 70,3% (Claude 3.7 Sonnet); khoảng 72,5% → 79,4% (Claude 4). N không công bố.
- OpenHands: 60,6% với một lần chạy, 66,4% với năm lần kèm critic đã huấn luyện. Bản 2026 với điểm dừng sớm trung bình chỉ dùng 1,35 lần thử trên 8.
- Augment: ensemble thêm 3–8%, nhưng bỏ vì "quá đắt cho thực tế".
- Stroebl và cộng sự: với bộ kiểm không hoàn hảo, lấy mẫu lại không vượt được một trần cố định; số mẫu tối ưu thường dưới 10, có cấu hình chỉ ≤ 5.

**Test là oracle ồn.** Lọc bằng test hồi quy có tỉ lệ dương tính giả 33% (Trae). Dưới 20% test do model sinh phân biệt được bản đúng với bản sai, và có test "độc" (R2E-Gym). 7,8% bản vá "đạt" SWE-bench lại trượt bộ test đầy đủ của dự án (PatchDiff). 11,3% bài của SWE-bench Lite có test chập chờn (Monkeys).

**Judge LLM yếu và lệch.** GPT-4 giữ nguyên phán quyết khi đảo thứ tự hai bài chỉ 65% số lần (MT-Bench). Với mã, đảo thứ tự làm độ chính xác lệch tới 14% (CodeJudgeBench). Model nhận ra văn của chính nó và thiên vị nó; ẩn danh không xoá được điều này (2404.13076). Judge đọc lời giải thích của agent thì bị lời đó dẫn: chỉ cho xem bản vá thì R2E-Gym tụt từ 42,8 xuống 37,6, và tác giả coi lời giải thích là tín hiệu phong cách, không phải bằng chứng đúng sai.

**Khi nào đáng.** Cognition chạy ba phiên, mỗi phiên một hướng, cùng một lệnh đo; "tốt nhất" là danh sách tiêu chí có thứ tự **viết trước**; tốn gấp 3; không hợp cho sửa lỗi hiển nhiên, CRUD, cấu hình. Tài liệu `/best-of-n`: không chấm tự động, người chọn, không tự merge. Anthropic: cùng model trên cùng việc cho ra song song chứ không cho ra câu trả lời khôn hơn; người kiểm được bảo đi tìm lỗi thì "luôn tìm được gì đó". Trộn model làm tăng độ phủ (Trae).

### Phương án và trade-off

| Bộ chọn | Được | Mất |
| --- | --- | --- |
| Cổng (lệnh của người) | Tất định, rẻ (5,8% ngân sách ở CodeMonkeys) | Chỉ phân biệt được những gì test chạm tới; có dương tính giả |
| Gộp theo kết quả: cùng tree SHA là cùng bản; bỏ phiếu trên diff đã chuẩn hoá | Miễn phí với Git (tree SHA); Agentless và Trae dùng | Hai bản đúng viết khác nhau thì không gộp được |
| Judge LLM | Áp được cho mọi việc | Thiên vị thứ tự, độ dài, văn của chính nó; khi N lớn thì kém hơn |
| Chủ (Lead hay Manager) chọn trên bằng chứng có cấu trúc | Chủ giữ lời của người (D24) và tiêu chí (D22) | Chủ cũng là model, cũng thiên vị |
| Người chọn | Đúng ý người nhất | Chậm; tốn sự chú ý của người |

| Cách chạy | Được | Mất |
| --- | --- | --- |
| N song song | Nhanh; các bản độc lập | Tốn gấp N dù bản đầu đã đạt |
| Tuần tự, dừng khi một bản qua cổng | Tốn trung bình khoảng 1,x lần (OpenHands 1,35/8) | Chậm. Chỉ tìm được "một bản đạt", không tìm được "bản tốt nhất" giữa các hướng khác nhau |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy:**

- `candidates` trong khoảng 2–3, mặc định tắt (D37, D52).
- Chỉ nhận khi phân công có ít nhất một cổng bắt buộc dạng lệnh, như IF 9.6.
- Mỗi ứng viên một worktree từ cùng một SHA gốc và cùng lời giao nguyên văn. Được phép khác model (danh sách `delegate.models`) và một dòng "hướng tiếp cận" có nhãn; không bao giờ cho ứng viên xem bài của nhau (IF 7.5).

**Lấy chuỗi chọn tất định trước:**

1. Bỏ bản trượt cổng.
2. Gộp các bản có cùng tree SHA.
3. Còn đúng một bản: chủ được báo, không cần người.
4. Còn hơn một bản: chủ nhận một **bảng so sánh do tropero dựng**, mỗi ứng viên một cột: nhãn ẩn danh A/B/C theo thứ tự xáo; diffstat; file ngoài làn; từng cổng kèm verdict; trả lời theo từng tiêu chí `A1…An` lấy từ `report_result` nhưng chỉ phần `met/not_met/not_checked` cùng bằng chứng; `gaps`. Không đưa thân báo cáo vào bảng. Chủ phải chọn bằng cách nêu tiêu chí `A…` và câu của người mà lựa chọn dựa vào. Chủ không chọn được, hoặc hai bản đều đạt hết, thì thành mục `needs_human`.

**Bỏ:** judge LLM như một bộ phận riêng; vòng chấm hai lần đảo chỗ (chỉ cần khi có judge tự động); lô ứng viên lớn hơn 3.

**Đo ở G9** (ROADMAP mục 7 đã ghi): tỉ lệ việc có hơn một ứng viên đạt cổng, và tỉ lệ ứng viên giống hệt nhau. Hai con số này quyết định best of N có đáng giữ không.

---

## 4. Worktree cho từng agent

### Nguồn

- Git `git-worktree`: <https://git-scm.com/docs/git-worktree> [DOC]
- Claude Code worktrees: <https://code.claude.com/docs/en/worktrees> [DOC, tôi đã đọc lại cả trang]. Issue #98635, #110235, #98186, #83311 trong <https://github.com/anthropics/claude-code/issues> [AP]
- Conductor: <https://www.conductor.build/docs/concepts/git-worktrees>, <https://www.conductor.build/docs/reference/scripts> [DOC, AP]
- Mã nguồn [SRC, AP]: Crystal `main/src/services/worktreeManager.ts`, `main/src/ipc/session.ts` trong <https://github.com/stravu/crystal> (issue #196, #39); vibe-kanban `crates/worktree-manager/src/worktree_manager.rs`, `crates/local-deployment/src/container.rs` trong <https://github.com/BloopAI/vibe-kanban> (issue #3406); claude-squad `session/git/worktree_ops.go`, `session/instance.go` trong <https://github.com/smtg-ai/claude-squad>; container-use `repository/repository.go`, `repository/git.go`, `docs/environment-workflow.mdx` trong <https://github.com/dagger/container-use>
- Tài liệu [DOC, AP]: Sculptor <https://imbue.com/blog/containers>; Cursor, nay mang tên Grok Build trên trang tài liệu, <https://docs.grok.com/build/agents-window/configuration/worktrees>; Codex app <https://learn.chatgpt.com/docs/environments/git-worktrees>
- Paseo (đã có trong repo): [paseo-g6-g12.md](paseo-g6-g12.md) mục worktree, [spikes/g0/RESULTS.md](../spikes/g0/RESULTS.md) TN6

### Ý chính

**Sự thật của Git**, theo tài liệu và tự thử:

| Sự thật | Nguồn |
| --- | --- |
| `remove` chỉ gỡ worktree "sạch" (không file chưa theo dõi, không sửa file đã theo dõi). Có submodule thì cần `--force`. Bị khoá thì cần `--force` hai lần | [DOC]; [ĐO]: file chưa theo dõi hay đã sửa đều bị từ chối, mã 128; bị khoá với `-f` một lần cũng bị từ chối |
| **File bị ignore không tính là bẩn**: `.env` và `node_modules/` bị xoá cùng worktree, mã 0 | [ĐO] |
| **Worktree ở HEAD rời có commit riêng gỡ được với mã 0.** Sau đó `for-each-ref --contains` rỗng, `reflog --all` không còn dòng nào; object còn tới khi gc | [ĐO] |
| Gỡ worktree không xoá nhánh. `git branch -d` từ chối khi nhánh đang mở ở worktree khác hoặc chưa merge | [ĐO] |
| Một nhánh chỉ mở được ở một worktree; `add` từ chối nếu không có `--force` | [DOC, ĐO] |
| Mọi ref dưới `refs/` dùng chung, trừ `refs/bisect`, `refs/worktree`, `refs/rewritten`. HEAD là riêng. **Cấu hình dùng chung** trừ khi bật `extensions.worktreeConfig` | [DOC] |
| `lock` chống bị dọn; `add --lock` khoá "không có race". `prune` chỉ dọn siêu dữ liệu của worktree mất thư mục, theo `gc.worktreePruneExpire` | [DOC] |
| Mục BUGS: "support for submodules is incomplete", không khuyên nhiều checkout của một superproject | [DOC] |
| Agent đặt `core.hooksPath` hay `core.fsmonitor` từ worktree của nó thì cấu hình đó áp cho checkout chính. `fsmonitor` chạy ở mọi `git status`; `post-checkout` chạy khi `worktree add` | [ĐO] |
| Claude Code bỏ qua filter driver trong `.git/config` của repo khi tạo worktree, với lý do bất cứ ai ghi được vào repo, kể cả Claude, đều có thể đã cài một driver vào đó | [DOC] |

**Cách các công cụ khác tách và dọn:**

| Công cụ | Nơi tạo, gốc | Dọn | Có kiểm việc chưa thu không |
| --- | --- | --- | --- |
| Claude Code `--worktree`, `isolation: worktree` | `.claude/worktrees/<tên>`, nhánh `worktree-<tên>`. Gốc mặc định là nhánh mặc định của remote, fetch nếu cũ hơn 24 giờ | Lúc thoát: sạch thì gỡ cả nhánh; có việc thì hỏi; không kiểm được thì hỏi. Agent con: sạch thì gỡ ngay, không thì chờ lượt quét theo `cleanupPeriodDays` | Có: file đổi, chưa theo dõi, submodule, commit chưa push. **Không** kiểm file ignore, và tài liệu cảnh báo có thể mất. Khoá worktree khi agent chạy; lượt quét nhả khoá của tiến trình đã chết, không bao giờ nhả khoá do người đặt |
| Codex app | `$CODEX_HOME/worktrees`, HEAD rời | Giữ 15 cái gần nhất; chat ghim hay đang chạy thì không đụng | Chụp snapshot trước khi xoá, khôi phục được [AP] |
| Cursor / Grok Build | Lệnh setup trong `.cursor/worktrees.json` | Giữ 25 cái mới nhất, quét mỗi 6 giờ | **Không**: chỉ tha worktree dưới 10 phút tuổi, đang có cửa sổ, hoặc đang có agent [AP] |
| Crystal | `git worktree add -b` | `worktree remove --force` | Không [SRC, AP] |
| claude-squad | Gốc là HEAD hiện tại | `worktree remove -f` rồi `branch -D` | Không. Nút push dùng thông tin đăng nhập của người [SRC, AP] |
| vibe-kanban | Thư mục tạm, nhánh `vk/…`, tự commit sau mỗi lượt | Rảnh 72 giờ (đã archive thì 1 giờ) thì gỡ `--force` | Dựa vào việc đã tự commit; issue #3406 kể mất object, chưa xác nhận [AP] |
| container-use | Repo bare riêng cộng container; tắt hook của người | `RemoveAll` rồi `branch -D`; tài liệu khuyên "đừng ngại xoá" | Không [SRC, AP] |
| Paseo | `workspaces.create` / `agents.create({ worktree })` | `archive` chạy `git worktree remove --force`, giữ nhánh | Không; G0 đo thấy thay đổi chưa commit mất mà không có cảnh báo |

Issue của Claude Code [AP]: #98635, gỡ worktree xoá luôn một nhánh có commit không nằm ở đâu khác; #110235 và #98186, dọn tự động xoá file ignore do agent viết; #83311, các agent cách ly chạy song song commit vào nhánh của nhau và stash trong repo chính, vì ref dùng chung.

### Phương án và trade-off

| Câu hỏi | Phương án | Trade-off |
| --- | --- | --- |
| Ai tạo worktree | (a) Paseo (`agents.create({ worktree })`) | Có giao diện, `paseo.json` setup, `.worktreeinclude`. Nhưng archive gỡ bằng `--force`, và tropero không kiểm soát được đường xoá |
| | (b) tropero tự chạy `git worktree add --lock`, rồi mở agent Paseo với `cwd` là worktree đó | Đường xoá hoàn toàn trong tay tropero. Mất setup của Paseo. Chưa biết archive một workspace mà Paseo không tạo thì làm gì (câu hỏi 12 trong paseo-g6-g12.md) |
| Đặt ở đâu | Trong repo (`.claude/worktrees`, phải ignore) hay ngoài repo (`<TROPERO_HOME>/worktrees/<dự án>/…`) | Ngoài repo: không làm bẩn checkout của người, không lọt vào `git status` của người |
| Chép gì vào | Không gì; `.worktreeinclude`; lệnh `setup` | Chép `.env` là nhân bí mật ra nhiều thư mục; lệnh `setup` là một lệnh nữa người phải khai |
| Duyệt gỡ | (a) Mọi lần gỡ cần người (ROADMAP) | An toàn nhưng người bị hỏi cho cả những lần gỡ không mất gì. Best of 3 sinh hai lần duyệt mỗi việc |
| | (b) Gỡ tự động khi phép chứng minh đạt; cần người khi không đạt | Người chỉ bị hỏi khi có thể mất việc thật. Đòi phép chứng minh phải đúng |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy (b) cho câu "ai tạo"**: tropero tự tạo và gỡ worktree bằng Git. Trước khi viết mã, đo trên Paseo thật: archive một workspace nằm trên worktree không do Paseo tạo thì có đụng thư mục không, và Paseo phản ứng ra sao khi thư mục đã bị tropero gỡ. Nếu archive xoá thư mục mà không hỏi, tropero không gọi archive cho workspace đó.

**Vòng đời:**

1. **Tạo.** `git -c core.hooksPath=/dev/null worktree add --lock --reason "tropero:<phân công>" -b tropero/<phân công>/<n> <đường dẫn> <SHA đích hiện tại>`. SHA gốc ghi vào sổ cái. Tên nhánh không bao giờ dùng lại (`-b` vốn từ chối nhánh đã có). Không chép file ignore nào; phân công có thể khai `setup` (một lệnh của người, chạy như cổng, có bằng chứng).
2. **Đối chiếu cấu hình chung.** Lúc tạo, ghi băm của `$(git rev-parse --git-common-dir)/config`, `info/exclude` và danh sách tên file trong `hooks/`; trước mỗi lần tích hợp hay gỡ thì so lại. Lệch thì thành mục `needs_human`, nêu khoá nào đổi. Mọi lệnh Git của tropero chạy với `-c core.hooksPath=/dev/null -c core.fsmonitor=false`, và dùng plumbing khi có thể (`diff-tree`, `commit-tree`, `update-ref`; plumbing không chạy hook).
3. **Chứng minh trước khi gỡ.** Mọi điều sau phải đúng; điều nào sai thì đi vào danh sách gửi người.
   1. Sổ cái không có phiên nào đang mở với `cwd` trong worktree, và Paseo không có agent đang chạy ở đó.
   2. `git -c core.fsmonitor=false status --porcelain=v2 -z --untracked-files=all --ignored`: không có mục `1`, `2`, `u`, `?`. Mục `!` (ignore) chỉ được khớp danh sách "có thể dựng lại" đã khai (ví dụ `node_modules/`, `dist/`; ai khai là câu hỏi mở 3). Mục `!` ngoài danh sách được liệt kê cho người.
   3. `git ls-files -v` không có cờ `S` hoặc chữ thường (skip-worktree, assume-unchanged), trừ khi worktree dùng sparse checkout. Hai cờ này giấu thay đổi khỏi `status` [ĐO].
   4. Không submodule nào bẩn (`git submodule foreach --recursive git status --porcelain` rỗng). Có submodule thì `remove` cần `--force`, nên đường này luôn cần người.
   5. HEAD đang ở đúng nhánh của phân công, không rời, không ở nhánh khác.
   6. `merge-base --is-ancestor <đầu nhánh> <đích>` trả 0, hoặc đã tạo ref lưu trữ `refs/tropero/archive/<phân công>/<n>` trỏ tới đầu nhánh bằng `update-ref <ref> <sha> ""` (chỉ tạo mới).
4. **Gỡ.** `worktree unlock`, rồi `worktree remove <đường dẫn>` *không* `--force`; Git tự từ chối nếu có thay đổi lọt qua bước 3. Sau đó kiểm thư mục không còn và `worktree list --porcelain` không còn mục đó; xoá nhánh bằng `update-ref -d refs/heads/<nhánh> <sha>` (CAS), không dùng `branch -D`; ghi phép chứng minh (các SHA, băm đầu ra của `status`) vào sổ cái. "Kết thúc phân công chỉ khi chứng minh được worktree đã bị gỡ" là đúng bước này.
5. **Duyệt.** Phép chứng minh đạt thì gỡ tự động, kể cả worktree của các ứng viên thua: việc của chúng nằm ở ref lưu trữ, và `git worktree add <đường dẫn> refs/tropero/archive/…` dựng lại được. Không đạt thì dùng đúng luồng `tropero manager remove` của ROADMAP. Ref lưu trữ không tự hết hạn: nó chỉ bị xoá khi người xoá, hoặc bằng một lệnh dọn có xác nhận dựa theo `retention.days` (D64).

Đây là đề xuất **đổi** câu ROADMAP "Không có đường nào để model tự gỡ worktree mà không qua người duyệt". Không phải model gỡ: tropero gỡ sau một phép chứng minh trong mã. Người quyết có chấp nhận không.

**Không lấy** khoá tài nguyên (cổng mạng, DB, bộ test) ở G9. Chưa có số đo va chạm; worktree tích hợp chạy cổng nối tiếp nên không tranh nhau.

---

## 5. Đo làn khai báo bằng Git

### Nguồn

- Git `git-diff`, `git-diff-tree`, `git-status` (porcelain v2), `git-ls-files`: <https://git-scm.com/docs/git-diff>, <https://git-scm.com/docs/git-diff-tree>, <https://git-scm.com/docs/git-status>, <https://git-scm.com/docs/git-ls-files> [DOC, không đọc trọn; các hành vi dưới đây là thứ tôi đã thử]
- Claude Code, phần cưỡng chế cách ly: <https://code.claude.com/docs/en/worktrees> [DOC]
- Mã của tropero: `packages/orchestrator/src/lanes.ts`. Làn tương đối với **thư mục làm việc**; so khớp không phân biệt hoa thường; không có glob [SRC]

### Ý chính

Các thử nghiệm [ĐO], trên một nhánh có `outside.txt` ở gốc:

```
git mv outside.txt lane/inside.txt; sửa thêm một dòng; commit
git diff --name-only B...HEAD            → lane/inside.txt                (mất outside.txt)
git diff --name-status B...HEAD          → R085 outside.txt lane/inside.txt
git diff --no-renames --name-only B...HEAD → lane/inside.txt, outside.txt
git -c diff.renames=true diff-tree -r -z --name-status B HEAD → A lane/inside.txt, A lane/link.py, D outside.txt
chmod +x                                 → diff --name-status: M (thay đổi mode cũng là một lần sửa)
symlink lane/link.py → ../../repo/api.py → A lane/link.py, mode 120000    (đích của link ngoài làn, git chỉ thấy file link)
git update-index --skip-worktree f.txt (sau khi sửa f.txt) → status và diff HEAD đều rỗng; chỉ ls-files -v cho "S f.txt"
echo secretnote.txt >> <common-dir>/info/exclude → status không thấy file mới; status --ignored cho "! secretnote.txt"
git config core.hooksPath … (chạy trong worktree) → checkout chính đọc ra cùng giá trị
```

**Chứng minh được** (trên các commit của nhánh): tập đường dẫn bị thêm, sửa, xoá, đổi mode giữa `merge-base(T, H)` và H, bằng `git diff-tree -r -z --no-renames --name-status <base> <head>`. Đây là plumbing: không dò đổi tên trừ khi có `-M`, và không bị `diff.renames` của người dùng chi phối [ĐO]. Commit bất biến, nên phép đo lặp lại được.

**Chứng minh được nhưng phải hỏi đúng cách** (trạng thái chưa commit): `status --porcelain=v2 -z --untracked-files=all --ignored`, cộng `ls-files -v` để bắt skip-worktree và assume-unchanged. `info/exclude` dùng chung giấu được file khỏi `status` thường, nhưng không giấu được khỏi `--ignored`.

**Không chứng minh được bằng Git:**

- **Ghi ra ngoài worktree.** Checkout chính, worktree của agent khác, `$HOME`, `/tmp`. Claude Code tự nhận các phép kiểm của nó không theo được `cp` hay chuyển hướng shell. D53 đo thấy shell ghi được ra ngoài khi không bật hàng rào nào.
- **Ghi vào `.git` dùng chung.** `config`, `hooks/`, `info/exclude`, ref của nhánh khác (#83311), `refs/stash`. Git ghi lại những thứ này như dữ liệu của repo, không ghi như thay đổi của nhánh.
- **Tác động lúc chạy.** Cơ sở dữ liệu cục bộ, mạng, tiến trình nền.
- **File sinh ra nằm trong `.gitignore`.** Chúng vô hình với diff, và đúng là nên vô hình.

**Lệch toạ độ.** Làn tương đối với `cwd` của agent; đường dẫn của Git tương đối với gốc worktree. Agent có `cwd` là thư mục con thì phải cộng `git rev-parse --show-prefix` trước khi so. Git so đường dẫn phân biệt hoa thường, `lanes.ts` thì không; đo bằng Git rồi so bằng `covers()` thì nhất quán với lúc giao.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Đo trên commit, `diff-tree --no-renames` | Chính xác, lặp lại được | Việc chưa commit không được tính. Phải bắt agent commit (hoặc tropero commit hộ lúc agent báo cáo) |
| B. Đo trên worktree (`status`) | Thấy cả việc chưa commit | Agent giấu được bằng skip-worktree. Trạng thái đổi theo thời gian |
| C. Theo dõi hệ file (FSEvents, inotify) suốt phiên | Thấy cả ghi ra ngoài worktree | Nặng, phụ thuộc nền tảng, nhiều nhiễu (cache, tmp); vẫn không quy được cho agent nào |
| D. Chụp ref và cấu hình chung trước và sau | Bắt được ghi vào `.git` dùng chung và ref của người khác | Chỉ phát hiện, không chặn, không quy được tác giả |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy A** làm phép đo của làn, và **lấy** B chỉ để báo "còn việc chưa commit". Agent có `isolation: "worktree"` khi gọi `report_result` mà còn mục `1/2/u/?` thì kết quả mang cảnh báo `uncommitted`, vì việc đó sẽ không vào nhánh và sẽ chặn bước gỡ.

**Lấy D** ở mức rẻ: băm cấu hình chung như mục 4, và chụp `git for-each-ref --format='%(refname) %(objectname)' refs/heads refs/tropero` lúc giao và lúc báo cáo; nhánh của phân công khác bị đổi trong khoảng đó thì có cảnh báo cho chủ. **Bỏ C.**

Quy tắc so: đường dẫn của Git được dời về toạ độ của làn; một lần đổi tên tính **cả hai** đường dẫn; đổi mode tính là sửa; symlink tính theo đường dẫn của chính link.

File sinh ra mà có commit (lockfile, snapshot) không có hạng riêng: Lead khai chúng trong làn hoặc nới làn bằng `reply_agent` có `writes` (D43). Thêm một hạng "được phép ngoài làn" là thêm một đường lách.

Lời hứa phải ghi trong tài liệu: **làn được đo trên những gì đã commit vào nhánh, không phải trên mọi thứ agent ghi lên đĩa.**

---

## 6. Báo cáo của cấp điều phối dưới lên cấp trên theo phần chênh có con trỏ

### Nguồn

- Magentic-One, arXiv:2411.04468: <https://arxiv.org/html/2411.04468> [BÀI]
- Kubernetes API concepts, mục watch, `410 Gone`, bookmark: <https://kubernetes.io/docs/reference/using-api/api-concepts/> [DOC]
- CockroachDB, changefeed messages, resolved timestamp: <https://docs.cockroachlabs.com/docs/stable/changefeed-messages> [DOC]
- Martin Fowler, Event Sourcing: <https://martinfowler.com/eaaDev/EventSourcing.html>
- Anthropic, "Effective harnesses for long-running agents": <https://www.anthropic.com/engineering/effective-harnesses-for-long-running-agents>
- Trong repo: [intent-fidelity.md](intent-fidelity.md) (mỗi bước tóm tắt chỉ giữ hơn nửa, 9.5 báo theo sự kiện), [g8-coordination.md](g8-coordination.md) (fan-in nhỏ), D59, D60, D62, D64

### Ý chính

**Magentic-One.** Có hai sổ: **Task Ledger** (sự thật đã biết, sự thật cần tra, phỏng đoán, kế hoạch) và **Progress Ledger** (mỗi bước trả lời năm câu: yêu cầu đã xong chưa, có lặp không, có tiến không, ai nói tiếp, dặn gì). Bộ đếm "đứng" vượt ngưỡng (2 trong thí nghiệm) thì lập lại kế hoạch. Bỏ sổ thì hiệu năng giảm 31%. Mã lỗi trong bài có "kết luận xong trong khi tiêu chí cần thiết chưa được kiểm" và "ra lệnh đi lặp một đường sai". Năm câu đó là **tự đánh giá của model**, không phải sự thật đo được.

**Kubernetes watch.** Client liệt kê, rồi watch từ `resourceVersion` đã nhận, trả lại nguyên văn. Server chỉ giữ một khoảng lịch sử (etcd 3 mặc định khoảng 5 phút); phiên bản quá cũ thì trả `410 Gone`, và client **phải** xoá cache, liệt kê lại, rồi watch tiếp. `BOOKMARK` đẩy con trỏ đi khi không có thay đổi, để client rảnh lâu không rơi ra ngoài cửa sổ, nhưng không được giả định bookmark tới đúng nhịp.

**CockroachDB.** Resolved timestamp là mốc nước cao: không còn dòng nào có thời điểm sớm hơn sẽ tới. Giao ít nhất một lần, có thể trùng sau khi khởi động lại; người dùng gom bản ghi tới khi một resolved timestamp đóng cửa sổ.

**Event sourcing.** Trạng thái dựng lại được từ nhật ký; snapshot chỉ là cache. Phát lại nhật ký không được lặp lại tác động ra ngoài [Fowler].

**Bài của Anthropic về agent chạy dài.** Mỗi phiên mới đọc log Git, file tiến trình và danh sách tính năng dạng JSON trước khi làm; agent chỉ được sửa trường `passes`. Kiểu hỏng được kể: tuyên bố thắng sớm, đánh dấu xong mà chưa kiểm.

**Kiểu hỏng của báo cáo theo phần chênh:**

| Kiểu hỏng | Ví dụ | Hậu quả với tropero |
| --- | --- | --- |
| Tóm tắt lệch sổ | IF: mỗi bước tóm tắt giữ hơn nửa; Magentic-One kết luận xong khi tiêu chí chưa kiểm | Manager tin lời kể của Lead thay cho kết quả có bằng chứng |
| Con trỏ tiến khi tin chưa tới | Changefeed chỉ phát resolved sau checkpoint | Một báo cáo mất thì phần chênh của nó mất vĩnh viễn |
| Con trỏ rơi ra ngoài lịch sử | `410 Gone` | Sau `retention.days`, phần thân đã bỏ (D64), nên báo cáo "từ con trỏ" thiếu mà không ai biết |
| Hành động trên bản cũ | Phải trả `resourceVersion` nguyên văn; CAS của `update-ref` | Manager gọi `integrate_branch` hay `stop_lead` dựa trên báo cáo đã cũ |
| Báo quá dày | IF 9.5: báo mỗi lượt làm đầy context của Manager | Fan-in lớn, Manager rối |

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Lead tự viết báo cáo (`message_supervisor`) | Không tốn mã | Đúng kiểu hỏng "tóm tắt lệch sổ" |
| B. tropero dựng báo cáo từ sổ cái, mọi sự kiện có số thứ tự lớn hơn con trỏ của phân công, gửi sau lượt nào có phần chênh | Sự thật, kiểm được | Có thể nhiều; cần lọc theo loại |
| C. Như B nhưng chỉ gửi khi phần chênh chứa sự kiện cần quyết (IF 9.5); phần còn lại Manager kéo bằng `inspect_staff` | Context của Manager sạch | Manager phải chủ động kéo |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy C.** Sửa câu ROADMAP "báo cáo tự động sau mỗi lượt hoàn tất" thành "sau lượt nào có phần chênh thuộc các loại dưới đây". Báo cáo là một **mục** của D59 (đi trong lô cập nhật, có biên nhận, có luật gửi lại và nhả của D62), do tropero viết, không phải thư của Lead.

**Nội dung tối thiểu** để Manager nhận ra Lead đã trôi khỏi ý người. Mỗi dòng là dữ kiện của sổ cái, có tham chiếu:

1. **Khoảng con trỏ** `từ #a tới #b`, và thời điểm.
2. **Lời người mới nói với Lead** kể từ con trỏ: nguyên văn, có nhãn (D24, D46), cắt theo trần, kèm `intent:`. Đây là nguồn đổi ý hợp lệ duy nhất. Thiếu nó, Manager không phân biệt được "người đổi ý" với "Lead trôi".
3. **Việc Lead đã giao** kể từ con trỏ: tên việc, tiêu chí `A1…An`, làn, ràng buộc. Đây là chỗ ý người được Lead dịch lại, tức chỗ trôi lộ ra.
4. **Kết quả đã về:** trạng thái, `gaps` (gồm cả "làm khác lời giao"), tham chiếu `result:`.
5. **Sự thật về nhánh:** SHA đầu nhánh; file ngoài làn; từng cổng kèm verdict trên SHA đó ("chưa chạy" ghi là chưa chạy, không ghi là 0); lời xin tích hợp và kết quả của nó.
6. **Câu hỏi:** đã leo, đã trả lời, ai trả lời; cảnh báo của D28.
7. **Ngân sách:** đã dùng so với trần của phân công.
8. **Lời của Lead**, nếu có: một đoạn ngắn có nhãn "Lead viết", luôn đứng sau các dữ kiện trên.

**Luật con trỏ:**

- Con trỏ lưu theo phân công (không theo phiên, nên sống qua `tropero renew` của Manager lẫn của Lead).
- Con trỏ chỉ tiến **khi tin mang báo cáo có biên nhận**. Tin hỏng theo D62 thì báo cáo sau phủ từ con trỏ cũ.
- Con trỏ nằm trước mốc hết hạn lưu: báo cáo nói rõ "sự kiện trước ngày X đã hết hạn lưu, xem `inspect_staff`" thay cho im lặng.
- Bản bàn giao của Manager mới ghi con trỏ của từng phân công.

**Chống hành động trên bản cũ:** `integrate_branch` nhận `head` (SHA mà Manager đã xem); đầu nhánh khác thì từ chối với `branch_moved`. `stop_lead` không cần cơ chế này, vì dừng là thao tác an toàn khi làm thừa.

**Bỏ:** năm câu tự đánh giá kiểu Magentic-One trong báo cáo (tropero đã có tín hiệu đo được ở D28: đứng, lặp; và tự đánh giá của Lead đã nằm ở mục 8); kiểm cờ bản tóm tắt bằng model (g8-coordination.md đã hoãn).

---

## 7. Quyền: viết mã và công bố mã

### Nguồn

- Copilot coding agent: <https://docs.github.com/en/copilot/concepts/agents/coding-agent/risks-and-mitigations> [DOC, tôi đã đọc lại]
- claude-code-action, `docs/security.md`: <https://raw.githubusercontent.com/anthropics/claude-code-action/HEAD/docs/security.md> [SRC, AP]
- Cursor cloud agent, security và GitHub: <https://cursor.com/docs/cloud-agent/security.md>, <https://cursor.com/docs/integrations/github.md> [DOC, AP]
- Devin, GitHub integration: <https://docs.devin.ai/integrations/gh.md> [DOC, AP]
- Codex cloud, mạng và bí mật mạng: <https://learn.chatgpt.com/docs/cloud/internet-access>, <https://learn.chatgpt.com/docs/environments/cloud-environments.md> [DOC, AP]
- GitHub [DOC, AP]: installation token <https://docs.github.com/en/rest/apps/apps#create-an-installation-access-token-for-an-app>; rulesets <https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets>; `GITHUB_TOKEN` <https://docs.github.com/en/actions/concepts/security/github_token>
- Git credentials: <https://git-scm.com/docs/gitcredentials>, <https://git-scm.com/docs/git-credential> [DOC, AP]
- `ssh_config` (`AddKeysToAgent confirm`): <https://man.openbsd.org/ssh_config> [DOC, AP]

### Ý chính

**Các hệ trên đám mây tách "viết" khỏi "công bố" bằng cách để agent không bao giờ cầm khoá có quyền công bố.**

- **Copilot.** Chỉ đẩy được lên một nhánh (`copilot/…` hoặc nhánh của PR); "không chạy trực tiếp `git push`". Không duyệt, không merge được PR của mình; người đã giao việc cũng không được duyệt. Workflow chờ người có quyền ghi bấm chạy.
- **claude-code-action.** Commit và push qua script bọc, chỉ đẩy được nhánh hiện tại và bỏ qua `GIT_ASKPASS` cùng các biến `GIT_*`. Mặc định chỉ đưa ra link tạo PR, người bấm mới mở. Khuyên dùng token ngắn hạn vì token tĩnh có thể bị lấy ra qua prompt injection [AP].
- **Cursor:** token trong máy ảo hẹp hơn quyền của app. **Codex cloud:** mạng của agent tắt mặc định; "bí mật mạng" là giá trị giả, proxy chỉ thay giá trị thật cho tên miền được phép [AP].
- **Devin** dùng quyền cấp tổ chức như một người đóng góp thường, và dựa vào luật bảo vệ nhánh để chặn merge [AP].

**Phía server.** Installation token của GitHub App thu hẹp được theo repo và quyền, hết hạn sau 1 giờ. Ruleset giới hạn ai được tạo hay cập nhật nhánh theo mẫu tên [AP].

**Trên một máy cá nhân, với agent cùng user và có shell** (D9), các đường sau đều mở:

- `git credential fill` in ra tên và mật khẩu từ credential helper đã cấu hình;
- socket của ssh-agent cho xác thực bằng khoá đã nạp (không lấy được khoá, nhưng dùng được);
- `gh` đọc token của người từ keychain hay file cấu hình [AP, theo tài liệu git-credential và ssh_config].

Room (D14) chỉ đổi thư mục cấu hình của chương trình agent, không đổi user.

**Push để lại dấu** [ĐO]. Push từ bất kỳ worktree nào làm reflog chung có dòng `refs/remotes/origin/feat@{0}: update by push`. Nhưng `git push <url> HEAD:x` thẳng tới URL thì không cập nhật ref theo dõi nào, nên đây chỉ là tín hiệu yếu.

### Phương án và trade-off

| Phương án | Được | Mất |
| --- | --- | --- |
| A. Không tool nào push hay mở PR trong G9; người tự đẩy | Không có đường nào do tropero cấp | Người phải tự `git push` |
| B. Tool `publish_branch` cho Manager, tropero push bằng token của người | Tự động hơn | Manager là model; token của người nằm trong tiến trình tropero; lời "không cầm khoá" chỉ còn là chữ |
| C. Như B nhưng bằng GitHub App riêng với installation token ngắn hạn, quyền `contents` cộng `pull_requests`, chỉ đẩy được `tropero/*` theo ruleset | Đúng mẫu của Copilot | Cần cài app, cấu hình ruleset; ngoài phạm vi một repo cục bộ; hợp với G11 hơn |
| D. Chạy worker dưới user khác của hệ điều hành | Tách thật | Nặng; đụng room, đăng nhập, quyền file; ngược D14 |

### Đề xuất cho G9 (lấy / bỏ, vì sao)

**Lấy A.**

- Câu ROADMAP "agent con không nhận khoá để push hay mở PR; việc đó thuộc Manager hoặc người" nên viết lại thành: "G9 không có tool công bố. Tích hợp là cục bộ; đẩy lên remote là việc của người".
- **Lấy** việc bỏ các biến `GH_TOKEN`, `GITHUB_TOKEN`, `GITLAB_TOKEN`, `GIT_ASKPASS`, `SSH_ASKPASS` khỏi môi trường agent và cổng. Rẻ, chặn được lần push vô tình. **Không** bỏ `SSH_AUTH_SOCK` theo mặc định, vì agent có thể cần fetch qua ssh; để thành khoá cấu hình.
- **Lấy** tín hiệu "update by push" trong reflog chung làm một cảnh báo của D28 khi nó xuất hiện trong lúc phân công mở.
- Tài liệu nói thẳng: không phải hàng rào. Ai cần chặn thật thì đặt ruleset hoặc luật bảo vệ nhánh phía server.

**Hoãn C** tới G11, cùng với trigger từ ngoài. Khi đó tropero cầm installation token, agent không bao giờ cầm.

---

## Rủi ro và câu hỏi còn mở

**Rủi ro:**

- **Cổng trả 0 mà không chạy test nào.** Tropero không đọc log nên không bắt được. Định nghĩa cổng là của người, nên tài liệu phải nói rõ điều này.
- **Worktree tích hợp giữ file ignore giữa các lần chạy** (ví dụ cache build). Cổng có thể đạt nhờ artefact cũ. Cổng khai `fresh: true` sẽ tránh được, nhưng chậm.
- **Giới hạn của việc giết cả nhóm tiến trình.** Trên macOS không có PID namespace; tiến trình con tự tách nhóm sống sót sau khi cổng hết giờ. Ghi lại, không chặn.
- **Băm cấu hình chung lệch** cũng xảy ra khi chính người sửa `.git/config`, nên có báo nhầm. Mục inbox phải nêu khoá nào đổi để người nhận ra là mình.
- **Gỡ tự động khi phép chứng minh đạt** dựa vào việc danh sách "file ignore có thể dựng lại" khai đúng. Khai rộng (ví dụ `*`) thì mất file ignore do agent viết, đúng như issue #110235 của Claude Code. Danh sách phải là đường dẫn cụ thể, không nhận mẫu bao hết.
- **Chế độ `merge`** tạo commit do tropero viết; repo bật lịch sử thẳng phía server sẽ từ chối khi người đẩy lên.
- **Commit merge mà tropero dựng mang tên tác giả là ai?** Người dùng (theo `user.name`) hay một danh tính riêng của tropero. Chưa quyết.

**Câu hỏi còn mở** (cần đo hoặc người quyết):

1. Paseo 0.18.2 archive một workspace nằm trên worktree không do Paseo tạo thì làm gì với thư mục; và sau khi tropero đã gỡ thư mục thì Paseo báo gì. Phải đo trước khi chọn "tropero tự tạo worktree" (mục 4).
2. Có cần chế độ `merge` ngay ở G9 không, hay chờ số đo `base_moved`: bao nhiêu lần trả về trên một phân công khi chạy 2–3 Lead song song.
3. Danh sách "có thể dựng lại" cho file ignore do ai khai: người (cấu hình repo) hay Manager (theo phân công). Đề xuất: người, cùng chỗ với định nghĩa cổng.
4. Tệp cổng nằm trong repo (đã commit, đọc từ nhánh đích) hay trong cấu hình của tropero. Trong repo thì đi cùng mã và có lịch sử, nhưng người phải chấp nhận một tệp của tropero trong repo của mình.
5. Best of N ở cấp Manager (`delegate_work` với `candidates`) có đáng làm ở G9 không. Mỗi ứng viên là một Lead với cả cây agent: chi phí gấp N của cả cây, trong khi mọi số đo đã đọc là cho một agent làm một bản vá.
6. Thứ tự ưu tiên trong hàng đợi khi người muốn chen một nhánh lên trước. GitHub có "jump to front", nhưng nó dựng lại mọi nhóm. Hàng nối tiếp của tropero không có nhóm, nên chen lên rẻ; có cần không thì chưa rõ.

---

## Áp vào hạng mục nào của G9

| Hạng mục của ROADMAP | Đề xuất | Mục |
| --- | --- | --- |
| `ProjectAssignment` | Thêm `integration: "ff" \| "merge"` và `setup` tuỳ chọn. `gates` chỉ được thêm vào cổng của người, không được bớt. Danh sách file ignore có thể dựng lại nên nằm cùng chỗ người khai cổng (câu hỏi mở 3) | 1, 2, 4 |
| `delegate_work` (tạo worktree) | tropero tự `git worktree add --lock` từ SHA đích hiện tại, ngoài repo, nhánh `tropero/<phân công>/<n>`; ghi băm cấu hình chung. Đo hành vi archive của Paseo trước | 4 |
| Báo cáo tự động từ Managed Lead | tropero dựng từ sổ cái, chỉ khi phần chênh có sự kiện cần quyết; tám mục tối thiểu; con trỏ theo phân công, tiến khi có biên nhận, báo rõ khi rơi ra ngoài hạn lưu | 6 |
| Kết thúc phân công khi worktree đã gỡ | Phép chứng minh 6 điều kiện; gỡ không `--force`; xoá nhánh bằng CAS; ref lưu trữ | 4 |
| Kiểm `git status` trước khi archive | Chưa đủ: thêm file ignore, skip-worktree, HEAD rời, tổ tiên hoặc ref lưu trữ | 4 |
| `remove_worktree` cần người duyệt | Đổi: phép chứng minh đạt thì gỡ tự động; không đạt thì vào luồng duyệt hiện có | 4 |
| `integrate_branch` | Xác thực ref trước `merge-tree` (mã 1 không chỉ là xung đột); kiểm nhánh đích có đang mở ở worktree nào; `update-ref` CAS hoặc `merge --ff-only` trong worktree sạch; thứ tự theo lần xin đầu; trần `base_moved`; nhận `head` để chống bản cũ; sàn Git 2.38 | 1, 6 |
| Hàng đợi merge (`needs_update`) | Các loại: `conflict` (kèm file), `gate_failed` (kèm trích đoạn), `base_moved` (kèm file sẽ xung đột khi rebase), `out_of_lane`, `branch_moved` | 1, 5 |
| Cổng chất lượng do tropero chạy | Worktree tích hợp riêng; bản ghi bằng chứng 7 nhóm trường; hạn giờ theo cổng, giết cả nhóm tiến trình; log đủ có trần, trích đầu + cuối; `retries` do người khai, ra `flaky`; môi trường = môi trường của room; tắt hook và fsmonitor | 2, 4 |
| Worktree cho từng agent (`isolation: "worktree"`) | Cùng vòng đời của mục 4; báo cáo còn việc chưa commit thì mang cảnh báo `uncommitted` | 4, 5 |
| Đo làn bằng Git | `diff-tree -r -z --no-renames --name-status` trên `merge-base..head`; đổi tên tính cả hai đường dẫn; dời toạ độ theo `--show-prefix`; chụp ref và cấu hình chung để phát hiện ghi vào `.git` | 5 |
| Best of N | N ≤ 3, chỉ khi có cổng lệnh; gộp theo tree SHA; bảng so sánh ẩn danh theo tiêu chí, không có thân báo cáo; hoà thì cần người; đo tỉ lệ nhiều bản đạt | 3 |
| Quyền đẩy mã nằm ngoài worker | Không tool công bố ở G9; bỏ biến token khỏi môi trường agent và cổng; cảnh báo khi reflog có "update by push"; nói rõ không phải hàng rào; installation token để G11 | 7 |
| Trần chi phí theo phân công | Không có nguồn mới. Best of N nhân chi phí của cả cây, nên trần phải tính trước khi mở ứng viên | 3 |
| Điều kiện hoàn thành: "gặp xung đột thì không thay đổi gì" | Viết lại thành "không ref, index hay file nào đổi" (`merge-tree` vẫn ghi object) | 1 |
| Điều kiện hoàn thành: best of 3 → "hai worktree nằm trong hàng chờ duyệt gỡ" | Nếu nhận đề xuất mục 4: hai worktree được gỡ tự động, việc nằm ở `refs/tropero/archive/…` | 3, 4 |

---

## Chưa xem

- Bài "not rocket science rule" gốc: <https://graydon2.dreamwidth.org/1597.html> trả 403 với cả hai công cụ tải. Ý của luật được lấy qua README của bors-ng và homu, không qua bài gốc.
- Bản ACM của bài SubmitQueue (DOI 10.1145/3302424.3303970) trả 403; đã đọc bản PDF ở lethain.com.
- Graphite: trang <https://graphite.com/docs/merge-queue-optimizations> (cách gộp lô và xử lý stack khi hỏng) chưa mở.
- Mergify: trang chế độ hàng đợi và "two-step CI" chưa mở.
- Tài liệu Git `git-diff-tree`, `git-status`, `git-ls-files` chưa đọc trọn; các hành vi dùng trong mục 5 là thứ tôi đã tự thử.
- Kubernetes, phần cập nhật có kiểm `resourceVersion` (409 Conflict): không nằm trong phần trang đã đọc, nên mục 6 không dựa vào nó.
- Sculptor: <https://docs.imbue.com> không phân giải được tên; không thấy repo mã công khai.
- Conductor: các trang đã đọc không nói archive làm gì với thư mục, nhánh hay việc chưa commit.
- Sweep: không tìm, không mở.
- Cursor background agents: các trang tài liệu chuyển hướng 308 sang docs.grok.com; chỉ trang worktrees và trang security của cloud agent được agent phụ đọc ở đích chuyển hướng.
- Tài liệu cloud của Devin về nơi giữ thông tin đăng nhập trong máy ảo: chưa mở.
- Anthropic, "Raising the bar on SWE-bench Verified with Claude 3.5 Sonnet", và Cognition, "Devin can now Manage Devins": chưa mở.
- Toàn văn của CodeT, Self-consistency, Universal Self-Consistency, 2305.17926, 2404.13076, 2406.07791: chỉ đọc tóm tắt.
- Hook của Claude Code: phần mô tả trần số lần `Stop` chặn liên tiếp nằm ngoài đoạn tôi đọc lại, nên không dùng.
- Bot standup và email tổng hợp (digest): không tìm được nguồn gốc nào mô tả cơ chế con trỏ; mục 6 dựa vào Kubernetes, CockroachDB và event sourcing thay thế.
