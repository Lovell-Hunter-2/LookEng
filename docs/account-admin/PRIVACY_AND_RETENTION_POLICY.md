# Chính Sách Riêng Tư & Lưu Giữ Dữ Liệu 7 Ngày — LookEng

## 1. Dữ liệu KHÔNG BAO GIỜ thu thập trong Tracking & Admin
- Không thu thập từ đã tra (`searchedWord`), lịch sử tìm kiếm, nội dung người dùng gõ dịch/hỏi AI, tên truyện hay câu đã đọc vào `activitySessions` hoặc Admin Dashboard.
- `firestore.rules` chặn tuyệt đối quyền `get`/`list` của Admin trên `/users/{uid}/history`, `/users/{uid}/vocab`, `/users/{uid}/favorites`.

## 2. Dữ liệu được phép thu thập
- `uid`, trạng thái `online` / `offline`, `sessionId`, ngày (`day`), nền tảng (`web | pwa | mobile_web`), thời lượng hoạt động (`activeSeconds`), mốc hết hạn (`expiresAtMs`).

## 3. Chính sách xóa sau 7 ngày (7-Day Retention)
- Mọi bản ghi `activitySessions` và `syncErrors` gắn `expiresAtMs = now + 7 ngày` (được ép trần bởi `firestore.rules`).
- Trường `lastSeenBucket` quá 7 ngày được xóa rỗng (`""`) khi chạy dọn dẹp (`POST /api/admin/retention/cleanup` hoặc nút chạy dọn trong tab H Admin Dashboard, hoặc Cloud Function tham khảo `functions/src/index.ts`).
- Thống kê DAU / WAU / MAU sử dụng số liệu tổng hợp tại `dailyMetrics/{day}` để giữ xu hướng theo ngày/tháng mà không lưu vết hoạt động chi tiết của từng người dùng quá 7 ngày.
