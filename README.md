# Tra Từ — Ứng dụng Từ điển & Học tiếng Anh Offline-First (PWA)

**Tra Từ** là ứng dụng web tiến bộ (PWA) dành cho người Việt học tiếng Anh, hoạt động theo kiến trúc **offline-first**: tra từ điển Anh – Anh và Anh – Việt, học 111 chủ điểm ngữ pháp + 15 mẫu câu trọng tâm, bảng 182 động từ bất quy tắc, 10 chuyên mục từ loại & phát âm, ôn tập thẻ nhớ SM-2, truyện song ngữ 7 thể loại, danh ngôn & châm ngôn, thành ngữ & tục ngữ, dịch đoạn văn và gia sư AI.

---

## 1. Cài đặt và chạy cục bộ

Yêu cầu Node.js 20+ và npm:

```bash
npm install
npm run dev
```

Mặc định máy chủ Express + Vite chạy tại `http://localhost:3000`.

Kiểm tra build sản phẩm và xem trước bản production:

```bash
npm run build
npm run preview
```

Chạy kiểm thử đơn vị (unit tests):

```bash
npx --yes tsx --test src/services/coreLogic.test.ts
```

---

## 2. Triển khai lên Vercel

Ứng dụng hỗ trợ chạy vừa bằng Express (`server.ts`) vừa bằng cặp Serverless Functions `/api/*` tương thích Vercel:

1. Đưa mã nguồn lên GitHub và truy cập **Vercel → New Project → Import Git Repository**.
2. Chọn **Framework Preset: Vite** (Build Command: `npm run build`, Output Directory: `dist`).
3. Thêm các biến môi trường cần thiết ở mục **Environment Variables** (xem bảng bên dưới).
4. Nhấn **Deploy** (hoặc **Redeploy** sau khi cập nhật biến môi trường).

---

## 3. Bảng biến môi trường (chỉ đọc ở `/api` và `/lib`)

Mọi biến không bắt buộc khi bỏ trống sẽ không gây lỗi; hệ thống tự động bỏ qua nhà cung cấp chưa cấu hình và hiển thị trạng thái thực tế trong **Cài đặt → Trạng thái dịch vụ**.

| Biến môi trường | Mô tả |
| --- | --- |
| `TRACAU_KEY` | Khóa API Tra Câu (`api.tracau.vn`) để bật tra cứu Anh – Việt từ Tra Câu (dự phòng bằng Wiktionary tiếng Việt). |
| `GEMINI_API_KEY` | Khóa API Google Gemini cho AI gia sư và **Dịch nâng cao**. |
| `GROQ_API_KEY` | Khóa API Groq trong chuỗi dự phòng AI. |
| `OPENROUTER_API_KEY` | Khóa API OpenRouter trong chuỗi dự phòng AI. |
| `APP_URL` | URL ứng dụng được triển khai (tự động cấp bởi nền tảng). |

> **Dịch văn bản**: Nút **Dịch** (dịch thường) dùng nguồn mở **MyMemory** miễn phí và không cần khóa API; nút **Dịch nâng cao** sử dụng chuỗi AI (`Gemini` → `Groq` → `OpenRouter`).

---

## 4. Hướng dẫn chỉnh sửa dữ liệu JSON trong `src/data/`

Tất cả nội dung học tập tĩnh được đóng gói sẵn để chạy ngoại tuyến và có thể chỉnh sửa trực tiếp bằng định dạng JSON chuẩn:

- `src/data/grammar/topics.json`: Danh sách 111 chủ điểm (`topics`) và 15 mục `"Mẫu câu"` (`sentencePatterns`).
- `src/data/grammar/core.json`: Nội dung đầy đủ cho các chủ điểm cốt lõi và các mẫu câu `pattern-11`, `pattern-12`, `pattern-13`, `pattern-15`.
- `src/data/irregularVerbs.json`: Bảng 182 động từ bất quy tắc (`v1`, `v2`, `v3`, `meaningVi`).
- `src/data/partsOfSpeech.json`: 10 chuyên mục `"Từ loại"` (gồm danh từ, động từ, tính từ, trạng từ, giới từ, trọng âm, phát âm s/es, ed, vị trí thành phần câu).
- `src/data/pronunciation.json`: Quy tắc trọng âm, phát âm `s/es`, `ed` và bảng IPA nguyên âm / phụ âm.
- `src/data/quotes.json`: 60+ danh ngôn phạm vi công cộng kèm 5–8 từ vựng phân tích (`vocab`) và nghĩa tiếng Việt.
- `src/data/proverbs.json`: 30 châm ngôn song ngữ (`en`, `vi`, `meaning`, `example`).
- `src/data/idioms.json`: 50+ thành ngữ tiếng Anh (`en`) và 50+ tục ngữ/ca dao tiếng Việt (`vi`).
- `src/data/stories/stories.json`: Bộ truyện song ngữ theo các thể loại.
- `public/data/wordlist.json`: Danh sách từ vựng tiếng Anh sắp xếp theo tần suất phục vụ gợi ý gõ nhanh.

---

## 5. Thứ tự ưu tiên nhà cung cấp AI

Người dùng có thể thay đổi thứ tự ưu tiên giữa `Google Gemini`, `Groq` và `OpenRouter` ngay trong **Cài đặt → Thứ tự ưu tiên AI**. Khi một nhà cung cấp bận hoặc chưa có khóa API, hệ thống tự động chuyển sang nhà cung cấp tiếp theo.

---

## 6. Kiểm tra chế độ Offline trên Chrome

1. Mở ứng dụng bằng Google Chrome ở bản production (`npm run build && npm run preview`) hoặc khi Service Worker đã đăng ký.
2. Mở **Chrome DevTools** (`F12` hoặc `Ctrl+Shift+I`).
3. Chuyển sang thẻ **Application → Service Workers**, đảm bảo Service Worker đã ở trạng thái **activated and running**.
4. Tích chọn ô **Offline** (hoặc chuyển ở thẻ Network).
5. Tải lại trang và kiểm tra:
   - App shell, Ngữ pháp (Chủ đề & Mẫu câu), Từ vựng (Bất quy tắc, Từ loại, Phát âm, Danh sách), Ôn tập SM-2, Truyện song ngữ, Danh ngôn & Châm ngôn, Thành ngữ & Tục ngữ, Yêu thích, Lịch sử và Cài đặt vẫn hoạt động bình thường.
   - Các từ đã tra trước đó hiển thị từ IndexedDB; các nút gọi AI / Dịch văn bản hiển thị thông báo cần kết nối mạng rõ ràng.

---

## 7. Danh sách kiểm tra nghiệm thu (Acceptance Checklist)

- [x] **Ngữ pháp — Tab "Mẫu câu"**: Có thanh chuyển `"Chủ đề"` (111 mục) và `"Mẫu câu"` (đúng 15 mục theo thứ tự quy định; các mục liên kết hiển thị bài gốc; các mục 11, 12, 13, 15 có nội dung đầy đủ trong `core.json` gồm >= 3 phần, ví dụ song ngữ, lỗi thường gặp; mục 14 dẫn tới Thành ngữ & Tục ngữ).
- [x] **Từ vựng — Tab "Từ loại"**: Có đủ 10 mục theo đúng thứ tự, mục 1 liên kết Bảng động từ bất quy tắc, mỗi mục có giải thích tiếng Việt, 3 ví dụ song ngữ, nút phát âm, mục 7 có >= 10 quy tắc trọng âm và mục 10 trình bày đầy đủ vị trí thành phần câu.
- [x] **Dịch văn bản**: Truy cập được từ nút `"Dịch đoạn văn"` dưới ô tìm kiếm ở Tra từ và từ menu `Khác`; chuyển chiều `"Anh → Việt"` / `"Việt → Anh"`; ô nhập giới hạn 2000 ký tự kèm bộ đếm; gọi `POST /api/ai` task `translate`; từ tiếng Anh bấm tra trực tiếp; sao chép từng cặp & `"Copy tất cả"`; lưu vào lịch sử (`type: "translate"`) và mở lại được; vô hiệu hóa kèm thông báo `"Dịch cần kết nối mạng"` khi offline.
- [x] **Danh ngôn & Châm ngôn hay**: Có >= 60 câu nói trong `quotes.json`; phân trang `"Trang x/y"`, trước/sau và ô nhập số trang; thứ tự thẻ: câu tiếng Anh (in đậm từ khóa) → tác giả → `"Từ vựng trong câu"` (5–8 mục kèm IPA, từ loại, nghĩa, nút phát âm; có dự phòng `/api/ai` `quote_vocab` lưu Dexie) → nút bật/tắt `"Dịch"` → sao chép, yêu thích, đọc to; nút AI `"Tạo thêm câu nói"` gắn nhãn `"Câu do AI tạo, không phải câu nói gốc"` và không gán tên người thật; thẻ `"Châm ngôn hay"` riêng có 30 mục kèm giải nghĩa và ví dụ.
- [x] **Truyện song ngữ**: Đúng 7 thể loại (`Truyện ngắn`, `Truyện cổ tích`, `Truyện cười`, `Truyện ngụ ngôn`, `Bài luận mẫu`, `Báo song ngữ`, `Châm ngôn hay` dẫn tới thẻ Châm ngôn hay); đếm số bài thực tế; >= 2 bài có sẵn cho mỗi thể loại truyện; tạo thêm bằng AI; trình đọc `"Cả hai / Chỉ Anh / Chỉ Việt"`, bấm từ để tra nhanh, lưu tiến độ và cỡ chữ.
- [x] **Thành ngữ & Tục ngữ**: Trang riêng có ô tìm kiếm, 2 thẻ `"Tiếng Anh"` (>= 50 mục) và `"Tiếng Việt"` (>= 50 mục) từ `src/data/idioms.json`, nút `"Giải thích thêm bằng AI"` và `"Thêm vào ôn tập"`.
- [x] **Menu "Khác" & Góp ý**: Đúng thứ tự mục (`Truyện song ngữ`, `Danh ngôn`, `Thành ngữ & Tục ngữ`, `Dịch văn bản`, `Hỏi AI`, `Yêu thích`, `Lịch sử`, `Góp ý`, `Cài đặt`, `Giới thiệu & nguồn`); trang Góp ý lưu vào Dexie `feedback`, hiện toast `"Cảm ơn bạn"` và có nút `"Sao chép nội dung"`.
- [x] **Offline & Sao lưu**: Dữ liệu tĩnh được Workbox precache; Dexie lưu đủ bảng (`translations`, `feedback`, `quoteVocabCache`, `aiQuotes`, `grammarRead`...); xuất/nhập JSON ở Cài đặt bao gồm toàn bộ dữ liệu.
