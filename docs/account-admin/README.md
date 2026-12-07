# Tài liệu Kiến trúc Tài khoản, Cloud Sync & Admin Dashboard — LookEng

Bộ tài liệu này mô tả đầy đủ kiến trúc tích hợp Firebase (`lookeng-up` — Spark Plan), xác thực Google, đồng bộ Local-first, chính sách riêng tư 7 ngày và bảng điều khiển quản trị cho ứng dụng **LookEng**.

## Mục lục tài liệu

1. [FIREBASE_SETUP.md](./FIREBASE_SETUP.md) — Cấu hình project `lookeng-up`, Named Firestore Database ID, danh sách Super Admin, thiết lập RTDB/Auth và phân quyền IAM preview.
2. [AUTH_ARCHITECTURE.md](./AUTH_ARCHITECTURE.md) — Luồng Google Sign-In (`signInWithPopup`), chế độ Khách (Guest Mode), bootstrapping quyền Admin/Super Admin, và phát hiện tài khoản bị khóa.
3. [CLOUD_SYNC_DESIGN.md](./CLOUD_SYNC_DESIGN.md) — Cơ chế Local-first (`TraTuDB` + `LookEngSyncDB` outbox), chiến lược hợp nhất dữ liệu Khách an toàn (Guest Merge), xử lý xung đột LWW + SM-2, và chống trùng lặp `mutationId`.
4. [FIRESTORE_SCHEMA_AND_RULES.md](./FIRESTORE_SCHEMA_AND_RULES.md) — Cấu trúc collections/subcollections, tách PII `/private/info`, chuẩn hóa Map/List, và bảo vệ `firestore.rules` + `database.rules.json`.
5. [PRIVACY_AND_RETENTION_POLICY.md](./PRIVACY_AND_RETENTION_POLICY.md) — Chính sách không ghi nhận nội dung tra cứu vào telemetry và lưu giữ dữ liệu hoạt động chi tiết tối đa 7 ngày.
6. [ADMIN_DASHBOARD_SPEC.md](./ADMIN_DASHBOARD_SPEC.md) — Đặc tả chi tiết 8 phân hệ (A–H) của Admin Dashboard và phân quyền thao tác quản trị.
7. [EXPORT_IMPORT_AND_ACCOUNT_DELETION.md](./EXPORT_IMPORT_AND_ACCOUNT_DELETION.md) — Xác thực JSON Export/Import bằng Zod và quy trình xóa tài khoản có Re-auth + giữ/xóa dữ liệu cục bộ tùy chọn.
8. [FIREBASE_COST_OPTIMIZATION.md](./FIREBASE_COST_OPTIMIZATION.md) — Kiến trúc tối ưu chi phí đọc/ghi Firestore phù hợp gói Spark ($0/tháng).
9. [AUDIT_AND_VERIFICATION_REPORT.md](./AUDIT_AND_VERIFICATION_REPORT.md) — Báo cáo trạng thái kiểm thử tự động, kiểm tra trình duyệt, triển khai rules và các bước cần xác nhận thủ công.
