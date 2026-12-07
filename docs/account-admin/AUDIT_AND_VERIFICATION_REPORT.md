# AUDIT_AND_VERIFICATION_REPORT — Báo cáo Kiểm tra & Trạng thái Thực tế

Báo cáo này tách bạch rõ giữa phần **đã kiểm tra tự động/cục bộ**, phần **đã triển khai lên Firebase**, và phần **phụ thuộc tương tác người dùng hoặc phân quyền IAM trên Google Cloud**.

---

## 1. Đã triển khai & Kiểm thử Tự động (Unit & Security Tests)

- **Firestore Security Rules (`firestore.rules`)**:
  - Đã kiểm tra cú pháp & security lint bằng `@firebase/eslint-plugin-security-rules` (`npx eslint firestore.rules` -> thoát `0`).
  - Đã kiểm thử bằng `src/services/firebase/firestore.rules.test.ts` (8/8 test cases pass: kiểm tra cấu trúc rules, tách `/private/info`, giới hạn TTL 7 ngày cho `activitySessions`/`syncErrors`, cấm client sửa `role` khi không phải admin, bảo vệ `super_admin` không thể hạ quyền/xóa).
  - Đã triển khai (`DeployRules`) thành công lên project `lookeng-up` (database ID `ai-studio-lookeng-db31f7d6-96a5-4952-a1be-dbe444b137c0`).
- **Cloud Sync Engine (`src/services/cloudSync/syncEngineCore.test.ts`)**:
  - Đã test deterministically safe doc ID (`toSafeDocId`), hợp nhất LWW + SM-2 + `sourceRefs`, khử trùng lặp qua `recentMutationIds`, và làm sạch trường theo blueprint.
- **Retention & Analytics Aggregation (`src/services/analytics/retentionCore.test.ts`)**:
  - Đã test ngưỡng cắt 7 ngày, phát hiện `lastSeenBucket` quá hạn 7 ngày, và tính DAU/WAU/MAU theo ngày và tập phiên duy nhất.
- **Zod Export / Import Schema (`src/services/exportImportSchema.test.ts`)**:
  - Đã test validate dữ liệu sao lưu hợp lệ và từ chối payload JSON lỗi cấu trúc.
- **Inventory Metadata (`src/services/inventory/staticInventory.test.ts`)**:
  - Đã đối chiếu số liệu từ `public/dict-pack/packs-manifest.json`, `public/dict-pack/shard-manifest.json`, và báo cáo `data-sources/offline-dictionary-public-6d6/audit/*.json` (`214,730` entries, `358,074` senses, `223,795` inflections, `303` prefix shards, `333` pack shards, `44` nguồn công khai, `57,404` mục holdback).

---

## 2. Build, TypeScript & Trình duyệt thực tế

- **TypeScript (`npm run lint`) & Production Build (`npm run build`)**: Được chạy lại sau mọi chỉnh sửa cuối cùng để bảo đảm không có lỗi kiểu dữ liệu hoặc bundle nhầm `firebase-admin` vào client.
- **Playwright Browser QA (`http://localhost:3000`)**:
  - Kiểm tra hiển thị chế độ Khách tại Trang chủ tra từ điển và Trang Cài đặt (`/settings`) trên cả Desktop (`1440x900`) và Mobile (`390x844`).
  - Xác nhận nút `"Đăng nhập bằng Google"`, thống kê dữ liệu cục bộ, chức năng Export JSON, giao diện responsive không tràn ngang, và `AdminDashboardSection` ẩn hoàn toàn khi chưa đăng nhập Admin.

---

## 3. Các hạng mục phụ thuộc tương tác trực tiếp trên Google Cloud / Browser người dùng

| Hạng mục | Trạng thái hiện tại | Hành động cần phía người dùng (nếu muốn kích hoạt) |
|---|---|---|
| **Đăng nhập popup Google thực tế (OAuth Consent & Session)** | Chưa tự chạy tương tác đăng nhập tài khoản Google thật trong headless sandbox | Mở ứng dụng trên trình duyệt thật -> Cài đặt -> bấm **Đăng nhập bằng Google** bằng tài khoản `ngominhthuanbg1612007@gmail.com` hoặc `taikhoanphubg4@gmail.com` để kiểm tra đồng bộ cloud & Admin Dashboard. |
| **Firebase Realtime Database (`presence`)** | Đã hỗ trợ `database.rules.json` và fallback an toàn nếu chưa có `databaseURL` | Nếu chưa bật Realtime Database trên Firebase Console của `lookeng-up`, tạo RTDB mặc định và bổ sung `databaseURL` nếu muốn hiển thị chấm online tức thời. (Mặc định Admin Dashboard vẫn hoạt động bình thường nhờ fallback `activitySessions`). |
| **Express Server Admin SDK (`server/firebaseAdmin.ts`)** | Đã cài đặt đầy đủ; có cơ chế phân loại lỗi `IAM_PERMISSION_REQUIRED` và tự fallback về Client SDK có kiểm soát bởi Rules | Nếu muốn bật server-side Custom Claims, server-side xóa Auth User & cleanup qua Express API trong AI Studio preview, cần cấp tối thiểu `roles/datastore.user` và `roles/firebaseauth.admin` cho service account `ais-sandbox@ais-asia-southeast1-76fb13381d.iam.gserviceaccount.com`. |
| **Cloud Functions (`functions/src/index.ts`)** | Mã nguồn tham chiếu sẵn sàng triển khai; **chưa deploy** vì project đang dùng gói Spark ($0) | Giữ nguyên trên Spark và sử dụng nút dọn 7 ngày trong Admin Dashboard, hoặc chỉ deploy nếu nâng cấp Blaze về sau. |

---

## 4. Khuyến nghị bảo mật trước khi mở rộng công khai

- Trước khi phát hành rộng rãi tới nhiều người dùng thật, hãy rà soát lại `firestore.rules` và `database.rules.json` (đặc biệt là giới hạn đọc `dailyMetrics`, `users`, và chính sách truy cập `activitySessions`).
- Thường xuyên kiểm tra mục `H. Hệ thống & Log` để dọn `activitySessions` / `syncErrors` quá 7 ngày khi vận hành trên gói Spark.
