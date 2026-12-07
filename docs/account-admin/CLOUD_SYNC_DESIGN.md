# Thiết Kế Đồng Bộ Đám Mây Local-First — LookEng

## 1. Nguyên tắc cốt lõi
1. **Local-First**: Mọi thao tác học tập ghi ngay vào IndexedDB `TraTuDB` trước để phản hồi tức thì và dùng mượt khi offline.
2. **Hàng đợi Outbox (`LookEngSyncDB`)**: Các hook Dexie trên `TraTuDB` (được bảo vệ bởi `runWithSyncSuppressed` khi áp dữ liệu từ cloud/import/xóa máy) ghi mutation vào `LookEngSyncDB.outbox`.
3. **Batch & Debounce**: `syncManager.ts` gộp thay đổi sau 1.5s không thao tác và commit theo từng lô tối đa 35 bản ghi (`writeBatch`), cập nhật trạng thái `synced` **chỉ sau khi** Firestore xác nhận commit thành công.

## 2. Dữ liệu ĐƯỢC đồng bộ vs KHÔNG đồng bộ
- **Được đồng bộ** (theo từng user `/users/{uid}/...`):
  - `vocabEntries` (kèm trạng thái SM-2 `ease`, `interval`, `reps`, `lapses`, `nextReviewAt`, `sourceRefs`)
  - `favorites`, `history`, `lists` + `listWords`
  - `moduleProgress`, `grammarRead`, `progress` (truyện)
  - `learningActivities` + `stats` (gộp theo ngày vào `learningDays/{day}`)
  - `settings` (`theme`, `defaultDictTab`, `lastDictTab`, `fontSize`, `reduceMotion`, `aiOrder`)
- **Tuyệt đối KHÔNG đồng bộ**:
  - Shards từ điển offline (`public/dict-pack/*`, `LookEngOfflineDictDB`)
  - Cache từ điển/truyện/ngữ pháp (`lookups`, `grammarCache`, `storyCache`, `quoteVocabCache`)
  - Audio, hình ảnh, dữ liệu tĩnh trong `src/data/`

## 3. Guest Merge & Xử lý xung đột đa thiết bị
- Khi Guest đăng nhập lần đầu: đọc dữ liệu máy + kéo dữ liệu cloud (`limit(500)`), gộp không phá hủy (ưu tiên tiến độ SM-2 cao hơn, giữ gộp `sourceReferences`, deduplicate lịch sử & hoạt động theo ngày).
- **An toàn dữ liệu**: Ghi dữ liệu Guest lên Cloud thành công **trước** rồi mới áp dữ liệu Cloud về máy và đánh dấu checkpoint `guestMerged: true` trong `/users/{uid}/syncMeta/state`.
- Mỗi tài liệu lưu `docId` an toàn (`^[a-zA-Z0-9_-]+$` via FNV-1a 64-bit), `revision`, `clientUpdatedAt`, `mutationId` (idempotency 20 ID gần nhất), và cờ `deleted` (tombstone) theo chiến lược Last-Write-Wins.
