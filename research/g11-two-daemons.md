# G11: đo trên hai daemon Paseo thật, và vài điều đo về Git

Ngày đo: 2026-12-03 và 2026-12-04. Hai daemon Paseo 0.18.2 trên cùng một máy: **A** nghe `127.0.0.1:6790`, **B** nghe `127.0.0.1:6791`, mỗi daemon một thư mục nhà riêng. A đăng ký B bằng `paseo host add 127.0.0.1:6791 --label B`; B không đăng ký A. Client là `@getpaseo/client` 0.18.2, cùng gói mà lớp tiếp hợp của tropero dùng.

Mục đích: trước khi viết mã G11, biết chắc thứ gì của Paseo chở được một bản ghi nhỏ từ tropero máy này sang tropero máy kia, khi chỉ một bên gọi được bên kia. Hai tài liệu đọc mã và đọc nguồn đi trước là [g11-paseo-and-code.md](g11-paseo-and-code.md) và [g11-delivery-and-triggers.md](g11-delivery-and-triggers.md); tài liệu này chỉ ghi thứ **đã chạy**.

## 1. Đường nối

| Đo gì | Kết quả |
| --- | --- |
| `paseo host add` | Trả một id đăng ký (`hst_…`); trạng thái `online` trong vòng 2 giây. File `hosts.json` của A có quyền `0600` |
| `hosts.list()` trên A | `{ self: { serverId, label }, hosts: [{ registrationId, serverId, label, status, … }] }`. Hai daemon cùng máy tự báo **cùng một nhãn** (tên máy); `serverId` thì khác nhau |
| `hosts.client(serverId của B)` trên A | Có client trong 6 ms. `workspaces.list` qua route: 2 ms, thấy workspace của B kèm metadata |
| Chiều ngược lại | B không có route nào tới A: B không đăng ký A, và Paseo không cho đi nhờ route của bên kia |

## 2. Metadata của workspace làm nơi đặt bản ghi

| Đo gì | Kết quả |
| --- | --- |
| `workspaces.open(thư mục)` | Mở được một workspace **không có agent** (73 ms). Gọi lần hai với cùng thư mục: trả **đúng workspace đó** (cùng id) |
| `setMetadata` từ B (cục bộ) và từ A (qua route) | 3 ms cả hai, với một giá trị 2000 ký tự |
| Hai bên cùng ghi, mỗi bên 20 lần, mỗi lần một khoá khác | Đủ 40 khoá. Phép ghi là **vá từng khoá**, không ghi đè cả bản đồ. Ghi giá trị `null` thì khoá mất |
| Sự kiện | Client cục bộ của B (đã `workspaces.list({ subscribe })`) nhận `workspace_update` kèm cả workspace khi A ghi qua route |
| Cỡ | Một giá trị 1 000 000 ký tự: ghi được (24 ms). 1000 khoá × 200 ký tự trong một lần ghi: 8 ms. Không gặp trần nào của Paseo |
| Liệt kê | `workspaces.list` phân trang, mỗi trang nhiều nhất **200** (xin 500 bị từ chối ở phía client) |
| Archive rồi mở lại | Workspace đã archive **không còn trong danh sách**; ghi metadata vào nó vẫn không báo lỗi. `workspaces.open` với cùng thư mục trả **lại đúng workspace đó**, metadata còn nguyên, kể cả khoá ghi trong lúc nó bị archive |
| Project | Mở workspace ở một thư mục làm Paseo có một project cho thư mục đó (hiện trong `projects.list`) |
| Đọc theo id | `workspaces.ref(id).refresh()` trả `null` cho workspace **đã archive**, y như cho một id không tồn tại; cục bộ và qua route như nhau |
| Ghi vào id không tồn tại | `setMetadata` hỏng với `Workspace not found`, cục bộ và qua route; route vẫn dùng tiếp được |
| Đặt tên | `setTitle` trên workspace không agent: được, và tên hiện ở cả `title` lẫn `name` |

## 2b. Danh tính và route

| Đo gì | Kết quả |
| --- | --- |
| Nhãn daemon tự báo (`hosts.list().self.label`) | Là **tên máy** do hệ điều hành đặt, thường có tên người dùng trong đó. Nhãn của một host đã đăng ký (`hosts[].label`) là chữ người gõ ở `paseo host add --label` |
| `hosts.client(serverId lạ)` | Hỏng với mã `host_unknown` |
| Hai client **cùng `clientId`** nối một daemon | Client thứ hai nối vào thì mọi route client thứ nhất đang mở bị đóng (`DAEMON_CONNECTION_LOST`, nguyên nhân `permission_denied` hoặc "Host access was disabled, replaced or removed"); lời gọi thẳng của client thứ nhất vẫn chạy; mở route mới thì cả hai cùng dùng được |
| Client nối thẳng B và một route từ A vào B, cùng `clientId` | Không đụng nhau |
| Đóng client khi còn route (lành, hỏng, đã `dispose`) | Không sinh lỗi không được bắt |

Hệ quả: tên một tropero tự xưng với máy khác **không** lấy từ nhãn daemon (tên máy sẽ theo thư vào prompt của agent ở máy khác, tức là tới nhà cung cấp model): D113 dùng khoá `peers.name`, mặc định là mấy ký tự đầu của `serverId`. Và một lời gọi qua route hỏng thì lớp tiếp hợp bỏ route đó, lần gọi sau mở route mới: một lệnh CLI nối cùng daemon với cùng `clientId` chỉ làm hỏng nhiều nhất một vòng quét.

## 3. Mất và có lại đường nối

Dừng B ở khoảng giây thứ 8, bật lại ở khoảng giây thứ 20, trong lúc A đọc qua route mỗi giây:

- Lời gọi qua route **hỏng ngay**, không treo: `DaemonConnectionError`, mã `DAEMON_CONNECTION_LOST`, kèm `serverId` của B.
- Lần đọc tốt đầu tiên ở giây thứ 53: khoảng **33 giây** sau khi B có lại. Paseo tự nối lại; client không phải làm gì.
- Metadata của workspace còn nguyên qua lần khởi động lại của B.

## 4. Áp vào G11

| Điều đo được | Dùng thế nào | Quyết định |
| --- | --- | --- |
| Route một chiều, một chặng | Bên có route làm mọi việc chở, cho cả hai chiều thư | D111 |
| Workspace không agent, mở lại được theo thư mục, sống qua archive | Mỗi tropero có một workspace "hộp thư"; "bảo đảm có hộp thư" là một lời gọi lặp lại được | D111 |
| Vá từng khoá, hai bên ghi cùng lúc không mất khoá | Mỗi bản ghi một khoá; không cần khoá chung hay so phiên bản | D112 |
| Lời gọi hỏng ngay khi mất route; ghi xong mà mất câu trả lời thì không biết đã ghi chưa | Giao ít nhất một lần, khử trùng ở bên nhận, biên nhận nằm cạnh bản ghi | D112 |
| Hai daemon cùng nhãn | Khoá theo `serverId`; nhãn chỉ để người và agent đọc, trùng thì thêm đuôi | D113 |
| Có sự kiện `workspace_update` | **Không dùng**: quét định kỳ 5 giây đủ cho thư giữa các điều phối viên, và một đường đọc duy nhất dễ kiểm hơn hai đường | D111 |
| Liệt kê phân trang 200 | Sau lần tìm đầu, đọc thẳng workspace hộp thư theo id; chỉ liệt kê lại khi không còn thấy nó | D111 |

Chưa đo: route đi qua relay của Paseo (hai máy thật khác mạng). Mọi phép đo trên là qua TCP trực tiếp trên một máy. Thứ tropero dựa vào (vá từng khoá, lỗi `DAEMON_CONNECTION_LOST`, đọc và ghi qua `hosts.client`) là hành vi của giao thức, không của đường truyền, nhưng độ trễ và thời gian nối lại qua relay sẽ khác.

## 5. Git (đo lúc sửa `prepare_repository` ở G10; Git 2.54.0)

Ghi ở đây vì cùng đợt đo và vì chúng quyết định cách D101 hỏi Git:

- `git ls-remote --get-url <url>` áp các luật `insteadOf` trong cấu hình **cục bộ của repo ở thư mục đang đứng**. `git clone` thì không đọc cấu hình của repo ở thư mục đang đứng.
- Luật `includeIf "gitdir:<thư mục>/"` trong cấu hình chung của người dùng áp cho `git clone` **vào** thư mục đó, và cho `ls-remote` chạy trong một repo nằm ở đó; không áp khi chạy từ `/`.
- `GIT_DIR` trỏ vào đường dẫn không tồn tại làm lệnh hỏng.
- `git grep -lza -E '(^|[[:space:]])filter=' <commit> -- ':(glob)**/.gitattributes'` liệt kê các file `.gitattributes` có khai filter ngay từ cây của một commit, không cần checkout.

Hệ quả đã áp: hỏi địa chỉ và hỏi remote từ một repo rỗng tạm đặt **cạnh đích** (`asIfClonedTo`), để Git trả lời đúng như lần lấy về sẽ thấy.
