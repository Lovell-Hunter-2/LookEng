# LOOKENG — BÁO CÁO KẾT QUẢ QUICK MEMORY CHECK & PHASE 6D.4 (BILINGUAL EN–VI ENRICHMENT)

> **Phạm vi dữ liệu:** `data-sources/domain-bilingual-6d4/` (tách biệt hoàn toàn với Core 6A–6C, Pilot 6D.2, Staging 6D.3, `public/dict-pack/` và `src/`).  
> **Ngày hoàn tất kiểm toán:** 2026-12-05T16:01:28Z (`bilingual_6d4_manifest.json`).

---

## A. KẾT QUẢ QUICK MEMORY CHECK & AN TOÀN DỮ LIỆU

1. **Tài nguyên hệ thống tại thời điểm chạy:**
   - RAM vật lý: `12,288 MB` tổng, `~9,680 MB` khả dụng (peak RAM của pipeline SQLite + streaming JSONL duy trì dưới `150 MB`).
   - Dung lượng ổ đĩa trống: `754 GB`. Swap: `0 MB`.
   - Biến môi trường API ngoài (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`): không cấu hình; không tạo file `.env`.
2. **Toàn vẹn dữ liệu đầu vào trước & sau Phase 6D.4 (SHA-256 Verified):**
   - `data-sources/domain-pilot-tech/staging/canonical_entries.jsonl`: `4,878` dòng | `sha256: 76d82537136cc2fa8cceb42d9aed52defb11846c89277e5dd5a124a9b22eb2c2` (**PASS**)
   - `data-sources/domain-pilot-tech/staging/canonical_inflections.jsonl`: `1,908` dòng | `sha256: b7c990bf2d07f3ce8f325d411180c53d44ad734f5e92cc53e5d7073a9aed6b89` (**PASS**)
   - `data-sources/domain-multidomain-6d3/staging/canonical_entries.jsonl`: `15,212` dòng | `sha256: e222ae9c431881f73e15a48de7a4c14139d20745ab5cba3000e5203753129d3a` (**PASS**)
   - `data-sources/domain-multidomain-6d3/staging/canonical_inflections.jsonl`: `15,706` dòng | `sha256: 828b71850559e9e094f3f445cf5b74b410a28c8479e84b89e2f3f8e203759e72` (**PASS**)
3. **Biện pháp chống sập OOM & mất dữ liệu:**
   - Tách input thành 10 luồng JSONL theo domain (`cache/domain_inputs/<domain>.jsonl`).
   - Tra cứu công khai lưu trên SQLite (`cache/bilingual_sources.sqlite`, `8.11 MB`) thay vì nạp toàn bộ Core 6C (`260,150` entries) vào RAM.
   - Xử lý theo batch `150` senses, ghi nguyên tử qua `.tmp`/`.part` + `os.replace`, xuất checkpoint sau mỗi batch (`checkpoints/<domain>_checkpoint.json`) và `global_checkpoint.json`.

---

## B. TỔNG HỢP TRẠNG THÁI SONG NGỮ TOÀN CỤC (26,319 SENSES / 21,961 PER-DOMAIN ENTRIES)

| Chỉ số | Số lượng | Tỷ lệ |
| --- | ---: | ---: |
| Tổng domain entries (theo domain shard) | `21,961` | `100.00%` |
| Tổng domain senses (6D.2 `5,292` + 6D.3 `21,027`) | `26,319` | `100.00%` |
| **`SOURCE_VERIFIED`** | **`4,131`** | **`15.70%`** |
| **`MODEL_TRANSLATED`** | **`3,322`** | **`12.62%`** |
| **`HUMAN_REVIEW_REQUIRED`** | **`251`** | **`0.95%`** |
| **Tổng đã có nghĩa tiếng Việt (Non-Pending)** | **`7,704`** | **`29.27%`** |
| **`PENDING`** (còn lại trong hàng đợi) | **`18,615`** | **`70.73%`** |

> So với baseline đầu Phase 6D.4 (~`2,331` senses có nghĩa tiếng Việt, ~`8.86%`), Phase 6D.4 đã bổ sung ròng **`+5,373` senses** có nghĩa tiếng Việt chuyên ngành (trong đó đợt resume từ checkpoint đã giải quyết `+1,517` senses từ `PENDING` thông qua xử lý hàng đợi kiểm duyệt, hoàn tất `100%` `science_edu`, và bổ sung `batch_002.tsv` cho 9 domain còn lại = `1,350` senses), giữ nguyên độ chính xác, không làm phồng số liệu lên 100% khi vẫn còn `18,615` senses `PENDING` và `251` senses `HUMAN_REVIEW_REQUIRED`.

### Phân bổ theo `sourceType` (`bilingual_6d4_manifest.json`)

| `sourceType` | Số senses | Trạng thái cho phép |
| --- | ---: | --- |
| `llm_context_translation` (`lookeng-6d4-context-llm`) | `3,201` | `MODEL_TRANSLATED` / `HUMAN_REVIEW_REQUIRED` |
| `upstream_6d2_6d3` | `2,133` | `SOURCE_VERIFIED` |
| `wikipedia_wikidata_verified` | `1,094` | `SOURCE_VERIFIED` |
| `kaikki_vi_multiword_pos` | `406` | `SOURCE_VERIFIED` |
| `core_definition_aligned_llm` (`thichhoc-dict:llm`) | `372` | `MODEL_TRANSLATED` / `HUMAN_REVIEW_REQUIRED` |
| `core_definition_aligned_curated` | `195` | `SOURCE_VERIFIED` |
| `kaikki_vi_domain_marker` | `151` | `SOURCE_VERIFIED` |
| `skypedia_multiword_pos` | `108` | `SOURCE_VERIFIED` |
| `official_glossary_vi` (CNCF VI + Kubernetes VI) | `44` | `SOURCE_VERIFIED` |
| `pending_translation` | `18,615` | `PENDING` |

---

## C. THỐNG KÊ CHI TIẾT THEO 10 DOMAINS

| Domain | Tổng senses | `SOURCE_VERIFIED` | `MODEL_TRANSLATED` | `HUMAN_REVIEW_REQUIRED` | `PENDING` | Tỷ lệ Non-Pending | Batch còn lại |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `tech_it` | `4,792` | `586` | `315` | `5` | `3,886` | `18.91%` | `26` |
| `science_edu` | `500` | `102` | `394` | `4` | `0` | **`100.00%`** | **`0`** |
| `business_econ` | `2,525` | `578` | `189` | `125` | `1,633` | `35.33%` | `11` |
| `finance_banking` | `3,459` | `552` | `332` | `12` | `2,563` | `25.90%` | `18` |
| `marketing_ecom` | `1,207` | `95` | `298` | `9` | `805` | `33.31%` | `6` |
| `law` | `2,212` | `368` | `363` | `10` | `1,471` | `33.50%` | `10` |
| `literature` | `2,018` | `271` | `322` | `22` | `1,403` | `30.48%` | `10` |
| `journalism_media` | `3,671` | `662` | `308` | `41` | `2,660` | `27.54%` | `18` |
| `linguistics` | `3,323` | `619` | `344` | `6` | `2,354` | `29.16%` | `16` |
| `academic_english` | `2,612` | `298` | `457` | `17` | `1,840` | `29.56%` | `13` |
| **TỔNG** | **`26,319`** | **`4,131`** | **`3,322`** | **`251`** | **`18,615`** | **`29.27%`** | **`128`** |

---

## D. NGUỒN DỮ LIỆU ĐÃ THU THẬP & CACHE HÓA (`raw_and_cache_manifest.json`)

- `core_aligned` (trích từ Core 6C khớp headword): `21,338` dòng.
- `kaikki_vi` (Vietnamese Wiktionary `kaikki-vi-full.jsonl.gz`): `22,022` dòng.
- `cncf_vi` (CNCF Cloud Native Glossary VI): `33` thuật ngữ.
- `k8s_vi` (Kubernetes Documentation Glossary VI): `155` thuật ngữ.
- `skypedia_mw` (cụm từ ghép Core 6C): `547` dòng.
- `wiki_vi` (Wikipedia EN→VI + Wikidata CC0 theo ngữ cảnh domain): `17,560` headwords đã kiểm tra, `5,507` bản ghi có liên kết tiếng Việt.
- **Zero `CONDITIONAL`/`HOLD` leakage:** Các nguồn `microsoft-terminology`, `sil-glossary`, `silva-rhetoricae`, `news-manual`, `wipo-pearl`, `fasb-ifrs`, `oecd-glossary` bị chặn tuyệt đối ở cả lớp lookup, pipeline và test kiểm chứng.

---

## E. KIỂM CHỨNG ĐA NGHĨA CHUYÊN NGÀNH (20 TỪ POLYSEMY WATCH — `0` PENDING)

Tất cả 20 từ trong `POLYSEMY_TEST_WORDS_6D4` (`equity`, `consideration`, `conversion`, `margin`, `bond`, `option`, `trust`, `default`, `corpus`, `syntax`, `irony`, `meter`, `instrument`, `remedy`, `appeal`, `model`, `token`, `kernel`, `class`, `thread`) đã được kiểm toán riêng trong `audit/polysemy_verification_6d4.json` (**`0` `PENDING`**, `kernel` không có sense trong 6D.2/6D.3):

- **`equity`**: `finance_banking` (*vốn chủ sở hữu tài khoản ký quỹ*) tách biệt với `law` (*quyền sở hữu cổ phần* / *giá trị tài sản ròng sau trừ nợ*).
- **`bond`**: `science_edu` (*nối đẳng thế / tiếp địa an toàn*) tách biệt hoàn toàn với `finance_banking` (*trái phiếu*) và `law` (*chứng thư nợ dài hạn*).
- **`instrument`**: Đã phát hiện và ghi đè lỗi nguồn upstream `kaikki-en-*` gán nhầm *"nhạc cụ"* sang đúng nghĩa chuyên ngành (*dụng cụ / công cụ kỹ thuật* ở `business_econ`, *công cụ tài chính* ở `finance_banking`, *văn kiện pháp lý / chứng thư pháp lý* ở `law`).
- **`model`**: Đã phát hiện và ghi đè lỗi upstream `kaikki-en-academic` gán nhầm *"người mẫu"* sang đúng nghĩa logic (*mô hình diễn giải logic / mô hình của tập công thức* ở `academic_english`), *tầng dữ liệu Model (MVC)* và *mô hình học máy* ở `tech_it`, *mã dòng sản phẩm* ở `marketing_ecom`.
- **`token`**: Tách bạch 13 sense xuyên `tech_it` (AI token / auth token / token ring), `business_econ`, `finance_banking` (blockchain token), `journalism_media` (đơn vị 250 tờ in), `linguistics` (từ tố / biểu hiện ngữ liệu).
- **`science_edu` audit sâu:** Phát hiện và sửa 8 lỗi nghĩa upstream (`aerobic` bị nguồn cũ dịch ngược thành *"Đói không khí"* → sửa thành *"hiếu khí"*, `person` ở thủy tức học bị dịch thành *"người"* → sửa thành *"chồi non / cá thể polyp"*, `capitulate` tính từ thực vật bị dịch thành *"Đầu hàng"*, `quantum` → *"lượng tử"*, `rattle` → *"đoạn vòng sừng đuôi rắn chuông"*, `chive` → *"chỉ nhị hoa"*, `alternant` → *"hệ liên hợp xen kẽ"*, `advection` → *"bình lưu"*).

---

## F. DANH SÁCH LỖI NGUỒN THƯỢNG NGUỒN ĐƯỢC GẮN CỜ `HUMAN_REVIEW_REQUIRED` (251 SENSES)

> Trong đợt rà soát `model_batches/_shared/human_review_resolution.tsv`, `86` mục hợp lệ từ hàng đợi `187` ban đầu đã được xác minh và nâng lên `MODEL_TRANSLATED`, `101` mục lỗi nguồn/nhiễu domain được giữ nguyên `HUMAN_REVIEW_REQUIRED`, đồng thời phát hiện & cách ly thêm `150` mục nhiễu mới trong các đợt dịch tiếp theo (tổng hàng đợi hiện tại: **`251` senses** trong `audit/review_and_low_confidence_queue.json`, `lowConfidenceCount = 594`).

- **NIST CSRC (`tech_it`, `5` senses):** `2FA` (`6d2_sense:b82ba45f702de8f2`, gắn nhầm định nghĩa *Abstraction*), `Air Traffic Organization` (`6d2_sense:f87854500cc4a6fa`, gắn nhầm định nghĩa *Authorization to Operate*), `Allan deviation` (placeholder `[See source document...]`).
- **SEC EDGAR (`finance_banking`, `12` senses):** Các mục tiếng Tây Ban Nha (*Anexos 13D y 13G*, *Bonos rescatables o redimibles*, *Bonos: venta antes de su vencimiento*), `account rendered`, `auditing` (chỉ dẫn xem mục khác).
- **Schema.org / Wiktionary noise (`marketing_ecom`, `9` senses):** Thực thể y tế (*Anatomical System*, *Audiology*, *available Test*, *Diagnostic Lab*, *Drug Cost*), bất động sản (*EIK*), và *black hat* (nhân vật phim Viễn Tây lọt vào subdomain `seo`).
- **`business_econ` (`business_administration`, `125` senses):** Nhiễu chuyên ngành từ Wiktionary (khai mỏ, hàng không, dệt, nông nghiệp, xây dựng, điện tử) được dịch sát `definitionEn` và gắn cờ `HUMAN_REVIEW_REQUIRED` để rà soát phân loại domain.
- **`academic_english` (`academic_vocabulary`, `17` senses):** Các sense WordNet nghĩa đời thường gán nhầm vào AWL (`appendix`, `alter`, `analyse`/`analyze`, `assume`, `assist`, `challenge`, `channel`, `clarify`), cùng định nghĩa toán học bị cắt cụt (`Bonferroni`, `Cauchy distribution`, `Chebyshev's inequality`).
- **`journalism_media` (`41` senses) & `literature` (`22` senses) & `law` (`10` senses) & `linguistics` (`6` senses) & `science_edu` (`4` senses):** Các mục định nghĩa bị cắt cụt, từ nhạy cảm/thô tục hoặc nhiễu khoa học viễn tưởng ngoài domain tiếp tục được giữ ở `HUMAN_REVIEW_REQUIRED`.

---

## G. KIỂM TRA BẢO TOÀN, TRÙNG LẶP & AUTOMATED TESTS

- `audit/preservation_and_duplicate_audit.json`:
  - `expectedInputSenses`: `26,319` | `outputSenses`: `26,319` | `outputEntries`: `21,961`
  - `phase6d4IntroducedDuplicates`: **`0`**
  - `missingInputSensesCount`: **`0`**
  - `preservationViolationsCount`: **`0`**
  - `upstreamInputSenseIdCollisions`: `8` (xuất phát nguyên trạng từ hash `definitionEn[:60]` trong 6D.3, được bảo toàn đúng số lượng xuất hiện mà không sinh thêm trùng lặp).
  - Trạng thái: **`PASS`**
- Automated Test Suites: `scripts/domain-bilingual-6d4/bilingual6d4Verification.test.ts` (`AT1–AT9`) kiểm tra streaming toàn bộ `26,319` senses, checksum SHA-256, tách bạch `SOURCE_VERIFIED` vs LLM, không rò rỉ nguồn `CONDITIONAL`/`HOLD`, `science_edu` `100%`, 20 từ polysemy và bất biến của Core 6C / Pilot 6D.2 / Staging 6D.3 / `public/dict-pack/`.

---

## H. HƯỚNG DẪN TIẾP TỤC PHỦ ĐẦY `18,615` SENSES `PENDING` CÒN LẠI

Toàn bộ `18,615` senses còn lại đã được xuất sẵn thành `128` batch nhỏ (`150` senses/batch) tại `data-sources/domain-bilingual-6d4/cache/pending_batches/<domain>/batch_XXX.jsonl`. Để dịch nối tiếp từng đợt mà không chạy lại từ đầu:

1. Viết kết quả dịch dạng TSV 4 cột (`sense_id\tmeaningVi\ttranslationStatus\tnote`) vào `data-sources/domain-bilingual-6d4/model_batches/<domain>/batch_XXX.tsv`.
2. Chạy lệnh hợp nhất + cập nhật checkpoint & pending queue:
   ```bash
   python3 scripts/domain-bilingual-6d4/run_6d4_pipeline.py --export-pending-batches
   ```
3. Chạy kiểm định lại toàn bộ:
   ```bash
   ./node_modules/.bin/tsx --test scripts/domain-bilingual-6d4/bilingual6d4Verification.test.ts
   ```
