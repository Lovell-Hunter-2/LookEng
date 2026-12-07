# EXPORT_IMPORT_AND_ACCOUNT_DELETION — Sao lưu JSON & Xóa tài khoản an toàn

## 1. Kiến trúc Sao lưu / Nhập JSON (`Export / Import`)

### Xác thực Schema bằng Zod (`src/services/exportImportSchema.ts`)
- Mọi tệp JSON nhập vào từ người dùng đều đi qua `parseAndValidateBackupJson(rawJson)` sử dụng `LookEngBackupSchema` trước khi chạm tới IndexedDB (`TraTuDB`).
- Kiểm tra chặt:
  - Phiên bản định dạng (`version` số nguyên từ 1 đến 10).
  - Kiểu dữ liệu và giới hạn độ dài chuỗi cho `vocabEntries`, `learningActivities`, `favorites`, `history`, `lists`, `listWords`, `settings`, `moduleProgress`, v.v.
  - Ngăn file JSON hỏng hoặc sai cấu trúc gây lỗi ngầm; trả về thông báo lỗi tiếng Việt chỉ rõ đường dẫn trường bị sai.

### Gộp an toàn không trùng lặp (`src/services/db.ts` — `importAllDataJson`)
- **Từ vựng (`vocabEntries`)**: Đưa qua `bulkPut` theo khóa `id`, tự chuẩn hóa thuật ngữ, chỉ ghi đè khi hợp lệ.
- **Lịch sử (`history`)**: Khử trùng lặp theo cặp `${word.trim().toLowerCase()}::${lang}` giữ bản mới nhất theo `searchedAt`.
- **Danh sách tùy chọn (`lists` & `listWords`)**: Ghép tên list hiện có, tránh tạo bản sao dư thừa theo cặp `${listId}::${word.toLowerCase()}`.
- **Hoạt động học tập (`learningActivities`)**: Chỉ bổ sung nếu `dedupKey` trong ngày chưa tồn tại.
- **Tích hợp Cloud Sync (`src/pages/SettingsPage.tsx`)**: Sau khi nhập JSON thành công khi đã đăng nhập Google, ứng dụng cập nhật state UI và cho phép đồng bộ thay đổi mới lên Firestore qua outbox `LookEngSyncDB`.

---

## 2. Quy trình Xóa tài khoản (`AccountCenterSection.tsx` & `DELETE /api/account/me`)

### Nguyên tắc bảo vệ người dùng
1. **Xác nhận hai bước**: Người dùng phải mở hộp thoại xóa tài khoản và gõ chính xác từ xác nhận `XOA`.
2. **Tùy chọn dữ liệu trên thiết bị**: Mặc định **giữ lại** dữ liệu học tập cục bộ trong IndexedDB dưới chế độ Khách; chỉ xóa sạch `TraTuDB` khi người dùng chủ động đánh dấu tùy chọn `"Đồng thời xóa sạch dữ liệu học tập đang lưu trên thiết bị này"`.
3. **Xác thực lại gần đây (`Recent Re-authentication`)**:
   - Phía Express server (`DELETE /api/account/me`) kiểm tra `auth_time`: nếu phiên đăng nhập đã cũ hơn 15 phút (`MAX_REAUTH_AGE_SECONDS = 900`), server trả HTTP `403` với `code: 'REAUTH_REQUIRED'`.
   - Client tự động gọi `reauthenticateGoogle()` (`reauthenticateWithPopup`) trước khi gửi lại yêu cầu xóa.
   - Ở chế độ client fallback (khi server chưa có IAM), `firebase/auth` `deleteUser()` cũng tự xử lý `auth/requires-recent-login` bằng popup xác thực lại.

### Thứ tự dọn dữ liệu khi xóa tài khoản
1. Dừng heartbeat theo dõi phiên (`stopPrivacySafeSessionTracking`).
2. Gọi `DELETE /api/account/me`:
   - Nếu Admin SDK khả dụng: xóa đệ quy subcollections (`vocab`, `favorites`, `history`, `progress`, `learningDays`, `lists`, `settings`, `syncMeta`, `private`), hồ sơ `/users/{uid}`, quyền `/admins/{uid}`, xóa các `activitySessions` theo `uid`, xóa node `/presence/{uid}` trên RTDB và xóa tài khoản khỏi Firebase Auth.
   - Nếu server trả về `mode: 'client_fallback'` (chưa cấp IAM): client tự xóa lần lượt các subcollections và tài liệu thuộc sở hữu của `uid` trên Firestore (trong phạm vi `firestore.rules`), xóa presence trên RTDB và gọi `deleteUser(auth.currentUser)`.
3. Xóa hàng đợi outbox `LookEngSyncDB` (`onSignedOut()`) và chỉ xóa `TraTuDB` nếu checkbox xóa dữ liệu cục bộ được chọn.
