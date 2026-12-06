# LOOKENG — BÁO CÁO HOÀN TẤT PHASE 6D.4 (BILINGUAL EN–VI ENRICHMENT)

> **Phạm vi dữ liệu:** `data-sources/domain-bilingual-6d4/` (tách biệt hoàn toàn với Core 6A–6C, Pilot 6D.2, Staging 6D.3, `public/dict-pack/` và `src/`).  
> **Trạng thái hoàn tất:** **100.00% Non-Pending (`PENDING = 0`) trên toàn bộ `10/10` chuyên ngành (`26,319 / 26,319` senses).**  
> **Ngày hoàn tất kiểm toán cuối:** `2026-12-06T10:01:19Z` (`bilingual_6d4_manifest.json`).

---

## A. KẾT QUẢ QUICK MEMORY CHECK & AN TOÀN DỮ LIỆU

1. **Tài nguyên hệ thống tại thời điểm hoàn tất (`free -m`):**
   - RAM vật lý: `12,288 MB` tổng, `744 MB` đang dùng, `9,590 MB` khả dụng (peak RAM của pipeline SQLite + streaming JSONL duy trì dưới `150 MB`).
   - Swap: `0 MB`. Không cấu hình khóa API ngoài và không phát sinh tệp `.env` hay artifact 0-byte.
2. **Toàn vẹn dữ liệu đầu vào trước & sau Phase 6D.4 (SHA-256 Verified):**
   - `data-sources/domain-pilot-tech/staging/canonical_entries.jsonl`: `4,878` dòng | `sha256: 76d82537136cc2fa8cceb42d9aed52defb11846c89277e5dd5a124a9b22eb2c2` (**`verified: true`**)
   - `data-sources/domain-pilot-tech/staging/canonical_inflections.jsonl`: `1,908` dòng | `sha256: b7c990bf2d07f3ce8f325d411180c53d44ad734f5e92cc53e5d7073a9aed6b89` (**`verified: true`**)
   - `data-sources/domain-multidomain-6d3/staging/canonical_entries.jsonl`: `15,212` dòng (`21,027` senses) | `sha256: e222ae9c431881f73e15a48de7a4c14139d20745ab5cba3000e5203753129d3a` — **`snapshotOmitted: true`, `verifiedViaCache: true`** (tệp snapshot gốc được xác minh gián tiếp qua `cache/domain_inputs/` đã niêm phong hash, đạt `verifiedEntries: 15,212`, `verifiedSenses: 21,027`, giữ nguyên không thay đổi).
   - `data-sources/domain-multidomain-6d3/staging/canonical_inflections.jsonl`: `15,706` dòng | `sha256: 828b71850559e9e094f3f445cf5b74b410a28c8479e84b89e2f3f8e203759e72` (**`verified: true`**)
3. **Biện pháp chống sập OOM & bảo toàn checkpoint:**
   - Tách input thành 10 luồng JSONL theo domain (`cache/domain_inputs/<domain>.jsonl`) và tra cứu SQLite (`cache/bilingual_sources.sqlite`).
   - Đợt **`BATCH_005`** vận hành ở quy mô **`BATCH_SIZE = 450` senses/batch**, xử lý tuần tự tuyệt đối qua **3 sub-batches nội bộ (`150 → 150 → 150`)** (các batch đuôi giữ nguyên số lượng thực, không đệm giả), hợp nhất qua `scripts/domain-bilingual-6d4/batch_helper.py` với ghi nguyên tử `.tmp`/`.part` + `os.replace`, lưu `checkpoints/batch_005/<domain>_batch_005_XX.json` và kiểm định theo từng Wave 3 batches.

---

## B. TỔNG HỢP TRẠNG THÁI SONG NGỮ TOÀN CỤC (`26,319` SENSES / `21,961` PER-DOMAIN ENTRIES)

| Chỉ số | Số lượng | Tỷ lệ |
| --- | ---: | ---: |
| Tổng domain entries (theo 10 domain shards) | `21,961` | `100.00%` |
| Tổng domain senses (6D.2 `5,292` + 6D.3 `21,027`) | `26,319` | `100.00%` |
| **`SOURCE_VERIFIED`** | **`4,130`** | **`15.69%`** |
| **`MODEL_TRANSLATED`** | **`20,792`** | **`79.00%`** |
| **`HUMAN_REVIEW_REQUIRED`** | **`1,397`** | **`5.31%`** |
| **Tổng đã xử lý (Non-Pending)** | **`26,319`** | **`100.00%`** |
| **`PENDING`** (hàng đợi còn lại) | **`0`** | **`0.00%`** |

### Phân bổ theo `sourceType` (`bilingual_6d4_manifest.json`)

| `sourceType` | Số senses | Trạng thái áp dụng |
| --- | ---: | --- |
| `llm_context_translation` (`lookeng-6d4-context-llm`) | `21,817` | `MODEL_TRANSLATED` / `HUMAN_REVIEW_REQUIRED` |
| `upstream_6d2_6d3` | `2,133` | `SOURCE_VERIFIED` |
| `wikipedia_wikidata_verified` | `1,093` | `SOURCE_VERIFIED` |
| `kaikki_vi_multiword_pos` | `406` | `SOURCE_VERIFIED` |
| `core_definition_aligned_llm` (`thichhoc-dict:llm`) | `372` | `MODEL_TRANSLATED` / `HUMAN_REVIEW_REQUIRED` |
| `core_definition_aligned_curated` | `195` | `SOURCE_VERIFIED` |
| `kaikki_vi_domain_marker` | `151` | `SOURCE_VERIFIED` |
| `skypedia_multiword_pos` | `108` | `SOURCE_VERIFIED` |
| `official_glossary_vi` (CNCF VI + Kubernetes VI) | `44` | `SOURCE_VERIFIED` |

---

## C. THỐNG KÊ CHI TIẾT THEO 10 DOMAINS (`10/10` ĐẠT `100.00%` COVERAGE)

| Domain | Entries | Tổng senses | `SOURCE_VERIFIED` | `MODEL_TRANSLATED` | `HUMAN_REVIEW_REQUIRED` | `PENDING` | Tỷ lệ Coverage |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `tech_it` | `4,425` | `4,792` | `586` | `4,151` | `55` | `0` | **`100.00%`** |
| `science_edu` | `473` | `500` | `102` | `394` | `4` | `0` | **`100.00%`** |
| `business_econ` | `2,229` | `2,525` | `578` | `1,267` | `680` | `0` | **`100.00%`** |
| `finance_banking` | `2,777` | `3,459` | `552` | `2,808` | `99` | `0` | **`100.00%`** |
| `marketing_ecom` | `1,074` | `1,207` | `95` | `1,076` | `36` | `0` | **`100.00%`** |
| `law` | `1,864` | `2,212` | `368` | `1,813` | `31` | `0` | **`100.00%`** |
| `literature` | `1,575` | `2,018` | `271` | `1,689` | `58` | `0` | **`100.00%`** |
| `journalism_media` | `2,640` | `3,671` | `662` | `2,673` | `336` | `0` | **`100.00%`** |
| `linguistics` | `2,433` | `3,323` | `619` | `2,651` | `53` | `0` | **`100.00%`** |
| `academic_english` | `2,471` | `2,612` | `297` | `2,270` | `45` | `0` | **`100.00%`** |
| **TỔNG** | **`21,961`** | **`26,319`** | **`4,130`** | **`20,792`** | **`1,397`** | **`0`** | **`100.00%`** |

---

## D. LỊCH SỬ XỬ LÝ `BATCH_005` (`33` BATCHES @ `450`/BATCH, WAVES 1–11)

Chiến dịch **`BATCH_005`** đã hoàn thành toàn bộ `13,215` senses `PENDING` tồn đọng từ sau `BATCH_004` thông qua **`33` tệp batch** (`13,212` ID duy nhất trên TSV, bao gồm cả `3` cặp trùng `senseId` thượng nguồn ở `academic_english` và `law`; gồm **`12,406` `MODEL_TRANSLATED`** và **`806` `HUMAN_REVIEW_REQUIRED`**), trải qua `11` đợt kiểm toán Wave Audit liên tiếp với `0` lỗi định dạng và `0` lỗi provenance:

| Domain | Số batches (`batch_005_*`) | Chi tiết kích thước (`MT` / `HRR`) |
| --- | ---: | --- |
| `academic_english` | `3` | `batch_005_01` (`449`: `444`/`5`), `batch_005_02` (`449`: `446`/`3`), `batch_005_03` (`340`: `337`/`3`) |
| `business_econ` | `3` | `batch_005_01` (`450`: `329`/`121`), `batch_005_02` (`450`: `249`/`201`), `batch_005_03` (`133`: `94`/`39`) |
| `finance_banking` | `5` | `batch_005_01` (`450`: `412`/`38`), `batch_005_02` (`450`: `446`/`4`), `batch_005_03` (`450`: `433`/`17`), `batch_005_04` (`450`: `437`/`13`), `batch_005_05` (`163`: `155`/`8`) |
| `journalism_media` | `5` | `batch_005_01` (`450`: `404`/`46`), `batch_005_02` (`450`: `404`/`46`), `batch_005_03` (`450`: `392`/`58`), `batch_005_04` (`450`: `391`/`59`), `batch_005_05` (`260`: `223`/`37`) |
| `law` | `2` | `batch_005_01` (`449`: `443`/`6`), `batch_005_02` (`421`: `419`/`2`) |
| `linguistics` | `4` | `batch_005_01` (`450`: `438`/`12`), `batch_005_02` (`450`: `441`/`9`), `batch_005_03` (`450`: `444`/`6`), `batch_005_04` (`404`: `392`/`12`) |
| `literature` | `2` | `batch_005_01` (`450`: `443`/`7`), `batch_005_02` (`353`: `343`/`10`) |
| `marketing_ecom` | `1` | `batch_005_01` (`205`: `202`/`3`) |
| `tech_it` | `8` | `batch_005_01` (`450`: `443`/`7`), `batch_005_02` (`450`: `447`/`3`), `batch_005_03` (`450`: `441`/`9`), `batch_005_04` (`450`: `447`/`3`), `batch_005_05` (`450`: `444`/`6`), `batch_005_06` (`450`: `443`/`7`), `batch_005_07` (`450`: `447`/`3`), `batch_005_08` (`136`: `133`/`3`) |
| **TỔNG `BATCH_005`** | **`33`** | **`13,212` TSV rows (`12,406` `MODEL_TRANSLATED`, `806` `HUMAN_REVIEW_REQUIRED`, `0` lỗi)** |

---

## E. PHÂN LOẠI `HUMAN_REVIEW_REQUIRED` (`1,397` SENSES) & KIỂM CHỨNG ĐA NGHĨA

1. **Tổng hợp hàng đợi kiểm duyệt (`audit/review_and_low_confidence_queue.json`):**
   - `humanReviewRequiredCount`: **`1,397`** (`lowConfidenceCount`: `1,740`, `pendingSample`: `0`).
   - Không có bất kỳ sense HRR nào bị nâng cấp âm thầm sang `MODEL_TRANSLATED`; toàn bộ `806` mục HRR phát hiện mới trong `BATCH_005` đều mang tiền tố `[Cần rà soát nguồn] ` và phân loại nguyên nhân tường minh.
2. **Các nhóm nguyên nhân chính trên toàn bộ dữ liệu:**
   - **Lệch miền chuyên ngành (off-domain noise từ Wiktionary / Schema.org / WordNet):** Chiếm tỷ trọng lớn nhất tại `business_econ` (`680` HRR: khai khoáng, hàng không, dệt may, nông nghiệp, xây dựng, điện tử, cơ khí bị gán nhầm vào `business_administration`), `journalism_media` (`336` HRR: khoa học viễn tưởng, thuộc tính Schema.org thương mại/năng lượng/y tế, thuật ngữ hóa học/vũ trụ), `marketing_ecom` (`36` HRR: thực thể y tế, bất động sản) và `academic_english` (`45` HRR: nghĩa đời thường WordNet gán vào AWL).
   - **Định nghĩa cụt / stub / lặp vòng hoặc không có định nghĩa độc lập:** Các mục dạng `Ellipsis of ...`, `Clipping of ...`, `Short for ...`, `Alternative letter-case form of ...`, `navigation_stub_boilerplate`, `note_only_no_definition` (`Service`, `SO`), `tautological_expansion_stub` (`Write Once, Read Many`), `mismatched_acronym_definition` (`Software and Systems Division` → định nghĩa nhầm sang SSD), `truncated_headword_table_extraction` (`Specific`), `unresolved_anaphor_such_groups` (`workgroup`), hoặc mã lỗi cắt cụt/HTML từ MDN/NIST/CFTC.
   - **Rò rỉ ngoại ngữ / chính tả nguồn:** Các mục tiếng Tây Ban Nha trong nguồn SEC EDGAR (`finance_banking`: `99` HRR) và câu tham chiếu chéo thuần túy thiếu giải thích.
3. **Kiểm chứng đa nghĩa (`audit/polysemy_verification_6d4.json`):**
   - `wordsChecked`: **`20`** (`equity`, `consideration`, `conversion`, `margin`, `bond`, `option`, `trust`, `default`, `corpus`, `syntax`, `irony`, `meter`, `instrument`, `remedy`, `appeal`, `model`, `token`, `kernel`, `class`, `thread`).
   - Toàn bộ `20/20` từ (trừ `kernel` không có sense trong 6D.2/6D.3) đạt **`0` `PENDING`**, tách bạch rạch ròi sắc thái nghĩa giữa `tech_it`, `science_edu`, `finance_banking`, `law`, `business_econ`, `linguistics`, `literature`, `journalism_media`, `marketing_ecom` và `academic_english`.
4. **Không rò rỉ nguồn cấm (`CONDITIONAL`/`HOLD`):** Các nguồn `microsoft-terminology`, `sil-glossary`, `silva-rhetoricae`, `news-manual`, `wipo-pearl`, `fasb-ifrs`, `oecd-glossary` bị chặn tuyệt đối ở cả lookup, pipeline và test kiểm chứng.

---

## F. KIỂM ĐỊNH BẢO TOÀN, TOÀN VẸN & AUTOMATED TESTS (CUỐI ĐỢT)

- **`audit/preservation_and_duplicate_audit.json` (`PASS`):**
  - `expectedInputSenses`: `26,319` | `outputSenses`: `26,319` | `outputEntries`: `21,961`
  - `phase6d4IntroducedDuplicates`: **`0`**
  - `missingInputSensesCount`: **`0`**
  - `preservationViolationsCount`: **`0`**
  - `upstreamInputSenseIdCollisions`: `8` (từ hash 6D.3 ban đầu, được giữ nguyên toàn vẹn không sinh thêm bản ghi trùng).
- **Kiểm tra toàn cục trên 10 tệp `translated/*.jsonl` & `cache/pending_batches/`:**
  - `missing_vi`: **`0`** | `invalid_all` (`common_6d4.is_valid_vi_translation`): **`0`** | `prov_err_all`: **`0`**
  - Số tệp còn sót trong `cache/pending_batches/`: **`0`** | Số tệp `0-byte` trong `data-sources/domain-bilingual-6d4/`: **`0`**
- **Automated Verification Suite (`./node_modules/.bin/tsx --test scripts/domain-bilingual-6d4/bilingual6d4Verification.test.ts`):**
  - **6/6 subtests PASS (`AT1–AT9`)**, bao gồm kiểm tra byte-size & SHA-256, streaming toàn bộ `26,319` senses, tách biệt trạng thái, cấm nguồn `CONDITIONAL`/`HOLD`, `science_edu` `100%`, 20 từ đa nghĩa, và bảo toàn nguyên trạng Core 6C, Pilot 6D.2, Staging 6D.3 cùng `public/dict-pack/`.
