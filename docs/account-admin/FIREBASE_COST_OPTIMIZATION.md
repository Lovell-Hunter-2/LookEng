# FIREBASE_COST_OPTIMIZATION — Chiến lược tối ưu chi phí cho gói Spark ($0/tháng)

LookEng vận hành trên project `lookeng-up` ở gói **Spark (miễn phí $0/tháng)**. Mọi thành phần đều được thiết kế để giảm tối đa số lượt đọc/ghi Firestore, tránh đọc tràn bộ dữ liệu và không phụ thuộc vào Cloud Functions trả phí Blaze.

## 1. Local-first & Offline Dictionary Packs
- **Tra từ điển không gọi Firestore**: Toàn bộ 214,730 mục từ công khai (`6D6.1.0-public-domain-integrated`) nằm trong gói offline/IndexedDB trên thiết bị, bằng **0 lượt đọc Firestore**.
- **Đọc/ghi tức thì tại IndexedDB (`TraTuDB`)**: Người dùng thao tác tra từ, thêm flashcard, ôn tập SM-2 hoặc đọc truyện mà không phát sinh request mạng mỗi lần chạm.

## 2. Hàng đợi gộp & Debounce Outbox (`LookEngSyncDB` + `syncManager.ts`)
- Mọi thay đổi cục bộ được ghi nhận vào `LookEngSyncDB.outbox` theo khóa tổng hợp (`table::id`), giúp tự động gộp nhiều lần chỉnh sửa liên tiếp cùng một từ trước khi đẩy lên cloud.
- **Debounce ~1.5 giây**: Tránh bắn write lẻ tẻ khi người dùng ôn tập nhiều thẻ flashcard liên tiếp.
- **Ghi theo lô `writeBatch` (tối đa 35 lệnh/batch)**: Gộp nhiều bản ghi vào cùng đợt đồng bộ, giảm overhead kết nối.
- **Lược sử `history` & tổng hợp theo ngày `learningDays`**:
  - Mỗi ngày học tập (`learningDays/{day}`) được gộp thành **1 document duy nhất/ngày** chứa `categoryPoints` và danh sách `activities` (giới hạn 250 mục/ngày), thay vì tạo hàng trăm document rời rạc mỗi ngày.

## 3. Tối ưu Telemetry & Retention 7 ngày
- **Heartbeat 60 giây khi tab đang active**: `activityTracker.ts` chỉ gửi heartbeat mỗi 60 giây khi người dùng đang mở và xem ứng dụng (`document.visibilityState === 'visible'`), tránh bắn ghi liên tục mỗi vài giây.
- **Chỉ giữ `activitySessions` và `syncErrors` trong 7 ngày** (`expiresAtMs <= now + 7 ngày`): Giữ dung lượng lưu trữ Firestore ở mức rất nhỏ và các truy vấn Admin đọc nhanh.
- **Dọn dữ liệu không cần Cloud Functions (Spark-friendly)**:
  - Admin có thể chạy dọn 7 ngày trực tiếp từ tab `H. Hệ thống & Log` trên Admin Dashboard (hoặc qua `/api/admin/retention/cleanup` khi đã cấp IAM).
  - Thư mục `functions/` chỉ lưu mã nguồn Cloud Functions tham chiếu để sẵn sàng triển khai nếu dự án nâng cấp lên Blaze sau này.

## 4. Giới hạn truy vấn trong Admin Dashboard
- Tất cả các lệnh `getDocs` trên Admin Dashboard đều có `limit(...)` rõ ràng (`users`: 200, `activitySessions`: 400, `dailyMetrics`: 60, `adminLogs`: 60, `syncErrors`: 60), kết hợp phân trang phía client (8 người dùng/trang), không đọc toàn bộ collection khi dữ liệu lớn.
- Kho từ điển và thống kê nguồn license được nạp từ `src/services/inventory/staticInventory.ts`, hoàn toàn không tốn lượt đọc Firestore.
