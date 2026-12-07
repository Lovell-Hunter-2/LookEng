# Kiến Trúc Xác Thực & Phân Quyền — LookEng

## 1. Chế độ Khách (Guest Mode)
- LookEng hoạt động 100% không cần tài khoản ở chế độ Khách.
- Dữ liệu cá nhân (từ vựng, lịch sử, yêu thích, tiến độ, hoạt động, cài đặt) lưu tại IndexedDB `TraTuDB`.
- Kho từ điển offline lưu riêng tại `LookEngOfflineDictDB`.

## 2. Đăng nhập Google (`src/store/useAuth.ts`)
- Sử dụng `signInWithPopup(auth, googleProvider)` để tương thích tốt trong môi trường iframe và PWA.
- Lắng nghe `onAuthStateChanged` tập trung.
- Ngay sau khi đăng nhập thành công:
  1. Khởi tạo/cập nhật `/users/{uid}` (dữ liệu không nhạy cảm) và `/users/{uid}/private/info` (email, nền tảng).
  2. Gọi `POST /api/account/bootstrap` kèm `Authorization: Bearer <ID_TOKEN>`.
  3. Kiểm tra trạng thái `accountStatus`: nếu bị khóa (`locked`), tắt mọi ghi đồng bộ lên đám mây nhưng vẫn giữ dữ liệu cục bộ để người dùng không mất học liệu.

## 3. Phân quyền RBAC & Bảo vệ Super Admin
- **Email Allowlist mặc định**: `ngominhthuanbg1612007@gmail.com` và `taikhoanphubg4@gmail.com` (bắt buộc `email_verified === true`).
- **Admin Registry**: `/admins/{uid}` chứa danh sách Admin đáng tin cậy (`role: 'super_admin' | 'admin'`, cờ `protected: true` cho Super Admin).
- Cả **Firestore Security Rules** và **Express Admin API** đều chặn tuyệt đối mọi thao tác khóa, hạ quyền hoặc xóa đối với Super Admin mặc định.
