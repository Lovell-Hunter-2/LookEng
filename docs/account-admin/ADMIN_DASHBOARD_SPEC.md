# ADMIN_DASHBOARD_SPEC — Đặc tả Admin Dashboard LookEng

## 1. Quyền truy cập & Giao diện hiển thị

- **Vị trí gắn kết**: Trang Cài đặt (`/settings`, bên dưới `<AccountCenterSection />`), chỉ render khi `useAuth().isAdmin === true` và `user != null`.
- **Đối tượng khách & người dùng thường**: Component `AdminDashboardSection` trả về `null` ngay từ đầu (`if (!isAdmin || !user) return null`), không render khung trống hoặc nút chuyển quyền.
- **Bảo vệ dữ liệu phía máy chủ/Rules**: Mọi truy vấn đọc/ghi vào `/users` (list), `/activitySessions`, `/dailyMetrics`, `/adminLogs`, `/syncErrors`, `/systemMeta`, `/admins` đều bị chặn bởi `firestore.rules` nếu `isAdmin()` trả về `false`.
- **Super Admin cố định**:
  - `ngominhthuanbg1612007@gmail.com`
  - `taikhoanphubg4@gmail.com`
  - Không thể bị hạ quyền, khóa hoặc xóa cả qua API (`/api/admin/users/:uid`), Firestore Rules lẫn nút thao tác trên UI.

## 2. Cấu trúc 8 Phân hệ (Tabs A–H)

| Tab | Tên hiển thị | Dữ liệu sử dụng | Tính năng chính |
|---|---|---|---|
| **A** | `A. Tổng quan` | `users`, `activitySessions`, `dailyMetrics`, RTDB `presence`, `DICTIONARY_INVENTORY_SNAPSHOT` | Tổng tài khoản, DAU/WAU/MAU thực, người dùng mới hôm nay, phiên đang online (RTDB + fallback phiên hoạt động gần nhất), số từ vựng công khai, lỗi đồng bộ & trạng thái dọn 7 ngày. |
| **B** | `B. Người dùng` | `users/{uid}`, `users/{uid}/private/info` | Tìm kiếm theo UID/email/tên, lọc theo vai trò (`user` / `admin` / `super_admin`) và trạng thái (`active` / `locked`), phân trang (8 dòng/trang), Khóa/Mở khóa tài khoản, Nâng/Hạ quyền Admin, Xóa dữ liệu người dùng (chặn thao tác lên Super Admin bảo vệ). |
| **C** | `C. Phân tích ND` | `activitySessions` (<= 7 ngày), `dailyMetrics`, bộ lọc `today` / `7d` / `30d` / `custom` | DAU, WAU, MAU (đếm duy nhất theo `dailyMetrics` và `activitySessions`), thời lượng phiên trung bình (phút), tỷ lệ nền tảng (`web` / `pwa` / `mobile`), bảng tổng hợp theo ngày. |
| **D** | `D. Học tập` | Tổng hợp trường đếm trong `users/{uid}` | Tổng số từ đã lưu, lượt ôn tập SM-2, tổng điểm học tập, chuỗi ngày cao nhất (streak), số ngày hoạt động trung bình và Top người học theo điểm số. **Không chứa nội dung từ khóa tìm kiếm cá nhân.** |
| **E** | `E. Kho từ điển` | `DICTIONARY_INVENTORY_SNAPSHOT` (`src/services/inventory/staticInventory.ts`) | Hiển thị chính xác version `6D6.1.0-public-domain-integrated`, 214,730 entries, 358,074 senses, 223,795 inflections, 303 prefix shards, 333 pack shards, 79,772,243 bytes gzip, 57,404 entries bị giữ lại (holdback), SHA-256 của `packs-manifest.json` và `shard-manifest.json`. |
| **F** | `F. Nội dung` | `getLearningContentInventory()` | Thống kê trực tiếp số lượng chủ đề Ngữ pháp, Truyện song ngữ, Bài luyện Shadowing, Cụm từ & Thành ngữ, Danh ngôn, và Động từ bất quy tắc có trong app. |
| **G** | `G. Nguồn & License` | `DICTIONARY_INVENTORY_SNAPSHOT.sources` & holdback stats | Tìm kiếm theo tên nguồn, repository hoặc license; kiểm tra danh sách 44 nguồn công khai đủ điều kiện phân phối và phần dữ liệu holdback (`skypediacode-en-vi`, `leipzig-glossing-rules`). |
| **H** | `H. Hệ thống & Log` | `systemMeta/retention`, `syncErrors`, `adminLogs`, `<AiAndServiceAdminSection />` | Nút chạy thủ công dọn dữ liệu quá 7 ngày (`handleRunRetentionCleanup`), nhật ký thao tác Admin (`adminLogs`), danh sách lỗi đồng bộ gần nhất (`syncErrors` có TTL 7 ngày), cấu hình thứ tự AI và kiểm tra `/api/health`. |

## 3. Cơ chế Backend API & Client Fallback

- Khi AI Studio preview service account (`ais-sandbox@...`) đã được cấp IAM trên project `lookeng-up`, các thao tác `PATCH/DELETE /api/admin/users/:uid` và `POST /api/admin/retention/cleanup` chạy qua Express Admin SDK (`server/adminRoutes.ts`) để đồng thời cập nhật Custom Claims / xóa Auth user.
- Khi môi trường chưa cấp IAM (`iamStatus === 'iam_required'`), giao diện tự động fallback sang thao tác trực tiếp qua Firestore Client SDK trong phạm vi được `firestore.rules` cho phép và ghi đầy đủ `adminLogs`.
