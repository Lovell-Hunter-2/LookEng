# Hướng Dẫn Thiết Lập Firebase — LookEng Up

## 1. Thông tin Project thực tế
- **Project Name**: LookEng Up
- **Project ID**: `lookeng-up`
- **Project Number**: `854428977837`
- **Firestore Database ID**: `ai-studio-lookeng-db31f7d6-96a5-4952-a1be-dbe444b137c0`
- **Billing Plan**: Spark ($0/month — free tier)
- **Super Admin mặc định**:
  - `ngominhthuanbg1612007@gmail.com`
  - `taikhoanphubg4@gmail.com`

## 2. Cấu hình đã triển khai tự động
- `firebase-applet-config.json` đã được cấp phát bởi AI Studio (`ProvisionFirebase` vào đúng `lookeng-up`).
- `firestore.rules` đã được kiểm tra bằng ESLint (`@firebase/eslint-plugin-security-rules`) và đẩy lên project `lookeng-up` qua `DeployRules`.

## 3. Cấp quyền IAM cho Server Preview Admin SDK (Tùy chọn cho endpoint quản trị server)
Server Express (`server/firebaseAdmin.ts`) chạy dưới service account của môi trường preview AI Studio:
- Service Account Email: `ais-sandbox@ais-asia-southeast1-76fb13381d.iam.gserviceaccount.com`
- Để các route `firebase-admin` (`/api/admin/*`, `setCustomUserClaims`, `deleteUser`, retention cleanup từ backend) hoạt động trực tiếp trên `lookeng-up`, chủ sở hữu cần vào Google Cloud IAM của `lookeng-up` và gán tối thiểu 2 role sau (không gán Owner/Editor):
  1. `roles/datastore.user` (đọc/ghi Firestore từ server)
  2. `roles/firebaseauth.admin` (đặt Custom Claims & xóa tài khoản Auth từ server)

> Lưu ý: Nếu chưa cấp IAM cho service account preview, ứng dụng **vẫn hoạt động bình thường** qua Client SDK + `firestore.rules` (tính năng xóa tài khoản tự chuyển sang luồng `client_fallback`, Admin Dashboard vẫn đọc/cập nhật đúng theo `isAdmin()` trên Firestore Rules).

## 4. Realtime Database (Presence) & Authorized Domains
- **Authorized domains**: Đảm bảo domain chạy preview và production (ví dụ `lookeng-up.firebaseapp.com`, domain Vercel, `localhost`) nằm trong Firebase Authentication -> Settings -> Authorized domains.
- **Realtime Database**: Nếu bật Realtime Database trên `lookeng-up`, deploy `database.rules.json` và cấu hình `databaseURL` (hoặc `VITE_FIREBASE_DATABASE_URL`). Nếu chưa bật RTDB, LookEng tự động fallback dùng trạng thái online từ Firestore `activitySessions` mà không gây lỗi ứng dụng.
