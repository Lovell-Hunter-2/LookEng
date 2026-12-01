# Thư viện dữ liệu học tiếng Anh offline (`src/data`)

Thư viện dữ liệu độc lập, tĩnh 100%, chuẩn hóa kiểu TypeScript trong `src/types/index.ts` và tái sử dụng qua entry point `src/data/index.ts`.

## Cấu trúc thư mục

- `src/data/index.ts`: Cổng xuất dữ liệu thống nhất và `getKnowledgeLibraryOverview()`.
- `src/data/grammar/`:
  - `topics.json`: Danh mục 111 chủ đề ngữ pháp (`topics`) và 15 mẫu câu (`sentencePatterns`).
  - `core.json`: 20 bài học cốt lõi & mẫu câu bổ sung (`pattern-11`, `pattern-12`, `pattern-13`, `pattern-15`).
  - `chunks/tenses.json`: Nhóm bài học Thì chi tiết kèm bài tập tương tác (`1, 21, 52, 56, 73`).
  - `chunks/parts-of-speech.json`: Batch 1 nhóm Từ loại chi tiết kèm bài tập tương tác (`4, 9, 19, 20, 27, 30, 31, 68`).
  - `chunks/parts-of-speech-2.json`: Batch 2 nhóm Từ loại chi tiết kèm bài tập tương tác (`74, 76, 83, 84, 86, 87, 94`).
  - `chunks/verbs.json`: Batch 3 nhóm Động từ chi tiết kèm bài tập tương tác (`2, 13, 14, 93, 95, 97, 98, 104, 111`).
  - `chunks/sentences.json`: Batch 4 nhóm Câu chi tiết kèm bài tập tương tác (`8, 12, 15, 16, 54, 55, 57, 58, 59, 66, 91, 100`).
  - `chunks/structures-1.json`: Batch 5 nhóm Cấu trúc (10 chủ đề nền tảng A2–B1) chi tiết kèm bài tập tương tác (`22, 23, 26, 28, 29, 33, 36, 43, 60, 63`).
  - `chunks/structures-2.json`: Batch 6 nhóm Cấu trúc (15 chủ đề A2–B1) chi tiết kèm bài tập tương tác (`32, 34, 38, 39, 40, 41, 45, 47, 50, 62, 64, 67, 85, 90, 96`).
  - `chunks/structures-3.json`: Batch 7 nhóm Cấu trúc (14 cấu trúc đơn lẻ còn thiếu A2–B1) chi tiết kèm bài tập tương tác (`18, 24, 25, 35, 37, 42, 44, 46, 48, 49, 51, 53, 61, 65`).
  - `chunks/structures-4.json`: Batch 8 hoàn thành nhóm Cấu trúc (11 chủ đề tổng hợp, giao tiếp & liên kết A2–B1) chi tiết kèm bài tập tương tác (`75, 77, 78, 79, 80, 81, 82, 89, 107, 108, 109`).
  - `index.ts`: Gộp `core.json` + các file `chunks/*.json` vào `GRAMMAR_LESSONS`.
- `src/data/vocab/index.ts`:
  - `../irregularVerbs.json`: 360 động từ bất quy tắc (`IrregularVerb[]`).
  - `../partsOfSpeech.json`: 10 mục từ loại & tham khảo (`ReferenceItem[]`).
  - `../pronunciation.json`: Quy tắc trọng âm, phát âm `-s/-es`, `-ed`, bảng IPA (`PronunciationLibraryData`).
- `src/data/expressions/index.ts`:
  - `../idioms.json`: Thành ngữ Anh (`type: 'en'`) và Tục ngữ Việt (`type: 'vi'`) (`IdiomItem[]`).
  - `../proverbs.json`: Châm ngôn hay song ngữ (`ProverbItem[]`).
  - `../quotes.json`: Danh ngôn kèm giải nghĩa từ vựng IPA (`QuoteItem[]`).
- `src/data/stories/index.ts`:
  - `stories.json`: Truyện ngắn, truyện cổ tích, truyện cười, ngụ ngôn, luận mẫu, báo song ngữ (`StoryItem[]`).

## Cách bổ sung kiến thức mới

1. **Thêm chủ đề ngữ pháp theo nhóm**: Tạo file mới `src/data/grammar/chunks/<ten-nhom>.json` theo schema `Record<string, GrammarContent>` (gồm `id`, `titleEn`, `titleVi`, `category`, `level`, `summary`, `signals`, `sections`, `specialCases`, `comparisonTable`, `relatedTopics`, `exercises`), sau đó import và merge vào `GRAMMAR_LESSONS` trong `src/data/grammar/index.ts`.
2. **Thêm động từ / thành ngữ / châm ngôn / danh ngôn / truyện**: Thêm object mới đúng interface tương ứng trong `src/types/index.ts` vào file `.json` của module; mọi số đếm, bộ lọc, flashcard và quiz trên giao diện sẽ tự động cập nhật.
3. **Kiểm tra dữ liệu**: Chạy `npx tsx --test src/services/coreLogic.test.ts` để xác thực schema và tính toàn vẹn trước khi build.
