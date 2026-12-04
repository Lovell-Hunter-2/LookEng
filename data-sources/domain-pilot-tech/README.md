# LookEng Phase 6D.2 — Pilot Data Acquisition & Normalization Staging

Thư mục này chứa dữ liệu thử nghiệm (staging) cho từ điển chuyên ngành tiếng Anh của LookEng, tách biệt hoàn toàn khỏi `public/dict-pack/` và dữ liệu Phase 6A–6C.

## Phạm vi Pilot
- **Nhóm chính:** `tech_it` (Group 01 – Technology & IT: 8 subdomains).
- **Nhóm thử nghiệm phụ:** `science_edu` (Group 06 – Science & Education: subset nhỏ từ IUPAC Gold Book, ERIC Thesaurus và Kaikki/Wiktionary để kiểm chứng mở rộng đa lĩnh vực).

## Cấu trúc thư mục
- `raw/`: Dữ liệu gốc bất biến từ các nguồn `PUBLIC-COMPATIBLE`, kèm `manifests/raw_sources_manifest.json` và SHA-256 checksums.
- `conditional/`: Dữ liệu thuộc nhóm `CONDITIONAL` hoặc `HOLD` (ví dụ Microsoft Terminology Collection EN–VI), cô lập hoàn toàn khỏi `staging/canonical_entries.jsonl`.
- `normalized/`: Bản ghi trung gian đã parse/chuẩn hóa theo từng nguồn và danh sách bản ghi bị loại kèm lý do.
- `staging/`: Đầu ra chuẩn hóa khớp schema `OfflineCanonicalEntry` / `OfflineCanonicalSense` của LookEng (`canonical_entries.jsonl`, `canonical_inflections.jsonl`), sẵn sàng cho Phase 6D.3.
- `audit/`: Báo cáo kiểm toán chất lượng, đối soát trùng lặp với Phase 6C Core, và kết quả kiểm thử đa nghĩa.
- `manifests/`: Taxonomy chuẩn 10 lĩnh vực, manifest nguồn raw và manifest staging.

## Quy tắc bất biến
- Không sửa đổi hoặc ghi đè Phase 6A (`englishcue`), Phase 6B (`open-english-wordnet`), Phase 6C (`slanglane`), `offline-dictionary-personal-6c/`, hay `public/dict-pack/`.
- Không trộn dữ liệu `CONDITIONAL` / `HOLD` vào `staging/`.
