# Schema Firestore & Security Rules — LookEng

## 1. Cấu trúc Collections (`firebase-blueprint.json`)
- `/users/{uid}`: Hồ sơ phi-PII (`displayName`, `photoURL`, `role`, `accountStatus`, bộ đếm tổng hợp `learningStreak`, `learningPoints`, `totalSavedWords`, `totalReviewedCards`, `activeDaysCount`).
- `/users/{uid}/private/info`: Tách biệt PII (`email`, `lastPlatform`, `lastSeenBucket`), chỉ Owner hoặc Admin được phép `get`.
- `/users/{uid}/settings/preferences`: Cài đặt ứng dụng (chỉ Owner).
- `/users/{uid}/vocab/{docId}`, `favorites/{docId}`, `history/{docId}`, `progress/{docId}`, `learningDays/{day}`, `lists/{docId}`, `syncMeta/state`: **Chỉ Owner** được phép đọc/ghi; ngay cả Admin cũng **không** có quyền đọc từ vựng hay lịch sử tra cứu cá nhân.
- `/activitySessions/{sessionId}`: Phiên hoạt động giới hạn 7 ngày (`expiresAtMs <= request.time + 7d`), cấm trường từ khóa/nội dung.
- `/dailyMetrics/{day}`: Bộ đếm tổng hợp DAU/sessions/activeSeconds/platform theo ngày (không chứa UID cá nhân).
- `/admins/{uid}`, `/adminLogs/{logId}` (bất biến — cấm update/delete), `/syncErrors/{errorId}` (7 ngày), `/systemMeta/{docId}`.

## 2. Kiểm soát an toàn (Eight Pillars & ESLint)
- Quy tắc mặc định chặn toàn bộ (`allow read, write: if false`).
- Mọi thao tác yêu cầu `request.auth.token.email_verified == true`.
- Kiểm tra danh sách trường chặt chẽ (`keys().hasAll(...) && keys().hasOnly(...)` + `affectedKeys().hasOnly(...)`) và giới hạn kích thước chuỗi/mảng.
- Đã kiểm tra qua ESLint `@firebase/eslint-plugin-security-rules` (0 lỗi) và test suite `src/services/firebase/firestore.rules.test.ts` (8/8 pass) trước khi deploy lên `lookeng-up`.
