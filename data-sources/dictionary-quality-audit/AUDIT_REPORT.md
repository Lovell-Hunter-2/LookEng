# BÁO CÁO AUDIT CHẤT LƯỢNG DỮ LIỆU TỪ ĐIỂN OFFLINE LOOKENG — PHASE 4C-1

**Chế độ thực thi:** `AUDIT ONLY` (chỉ đọc, không sửa/ghi đè bất kỳ dữ liệu nguồn, shard `.jsonl.gz`, manifest, schema, runtime engine hay `TraTuDB`).  
**Script tái lập:** `data-sources/dictionary-quality-audit/audit_dictionary_quality.ts`  
**Metrics đầu ra:** `data-sources/dictionary-quality-audit/QUALITY_METRICS.json`  
**Mẫu minh họa:** `data-sources/dictionary-quality-audit/ISSUE_SAMPLES.jsonl` (114 mẫu đại diện, không chứa dữ liệu cá nhân hay `TraTuDB`)

---

## 1. Thông tin Dataset & Phạm vi Kiểm định

| Thuộc tính | Giá trị xác minh thực tế từ `public/dict-pack/` |
|---|---|
| `datasetVersion` | `4B0.1.0-clean-core` |
| `packVersion` (`packs-manifest.json`) | `4B3B.1.0` |
| `packsManifestSchemaVersion` | `lookeng-offline-packs-4b3b.v1` |
| `shardManifestSchemaVersion` | `lookeng-offline-pack-4b0.v1` |
| `packs-manifest.json` SHA-256 | `593e3029fcdc730a040f6a23c4e4c6b8028a7bef23b0cce4cabd17ed74049537` |
| `shard-manifest.json` SHA-256 | `341c4edaaf9f7f4426fdb306c626573aa0fc71955a5cd0627e7949a57977fcc2` |
| Nguồn hợp lệ (`CC BY-SA 4.0`) | `thichhoc-dict`, `koreader-en-vi` (loại trừ hoàn toàn `skypediacode-en-vi`) |
| Thời điểm chạy audit | `2026-12-02T16:42:51.509Z` |

### Quy mô tổng thể (đo trực tiếp từ 287 pack shard `.jsonl.gz` & 262 prefix shard)

| Pack (`base_segment`) | Shards | Entries | Senses | Inflections | Khớp Manifest |
|---|---:|---:|---:|---:|---|
| `core-single-word` | 167 | 93.261 | 119.429 | 132.838 | Khớp 100% |
| `phrasal-verbs-open` | 6 | 2.138 | 3.039 | 7.204 | Khớp 100% |
| `expressions-koreader` | 2 | 318 | 324 | 353 | Khớp 100% |
| `extended-multiword` | 112 | 64.517 | 66.299 | 72.148 | Khớp 100% |
| **Tổng cộng** | **287** | **160.234** | **189.091** | **212.543** | **Khớp 100% với 262 prefix shard** |

- **Phân tách bản ghi Entry:** `160.233` bản ghi `recordType: "lexical"` (`151.262` `normalizedHeadword` duy nhất) + `1` bản ghi `recordType: "attribution_meta"` (`le4a:meta:thichhoc` nằm trong `core-single-word:e-th-tn`).
- **Ví dụ minh họa (`examples[]`):** `0` / `160.233` entries (`0` examples trong toàn bộ dataset).
- **Phiên âm IPA:** `92.962` entries có IPA (`58,02%` lexical entries); `0` bản ghi synthetic G2P.
- **Định nghĩa tiếng Anh (`definitionEn` / `unalignedDefinitionsEn`):** `160.194` / `160.233` lexical entries (`99,98%`) và `189.050` / `189.091` senses có nội dung tiếng Anh; chỉ `39` entries không có `definitionEn`.

---

## 2. Phương pháp Audit Streaming & Giới hạn của Heuristic

1. **Streaming đọc tuần tự (Single-pass `.jsonl.gz` streaming):**
   - Toàn bộ 287 file `.jsonl.gz` của 4 base pack (~514 MB JSONL giải nén) được giải nén theo từng luồng qua `fs.createReadStream` + `zlib.createGunzip()` + `readline`, đồng thời băm SHA-256 cả byte `.gz` lẫn byte giải nén thô để xác minh đối chiếu với `packs-manifest.json` và 262 shard của `shard-manifest.json`.
   - Bộ nhớ RAM chỉ giữ index gọn nhẹ (ID, `normalizedHeadword`, `headword`, `partOfSpeech`, `packId`, `shardId`) cho kiểm tra chéo (cross-entry collision và inflection foreign-key), không nạp toàn bộ JSON payload vào bộ nhớ.
2. **Định nghĩa & giới hạn các heuristic:**
   - **`english_text_in_meaning_vi` (`heuristic_medium`):** Cờ kích hoạt khi `meaningVi` sau khi bỏ tag mở đầu `(...)` không chứa dấu thanh tiếng Việt nào và có ≥ 3 từ ASCII (`>= 2` chữ cái) chiếm `>= 80%` số token. *Giới hạn:* Bị trộn lẫn giữa (a) chuỗi tiếng Anh chưa dịch thật, (b) tiếng Việt mất dấu thanh (`THI-05_UNACCENTED_VIETNAMESE`), và (c) tên riêng/thuật ngữ khoa học quốc tế (`John Quincy Adams`, `ATP, adenosine triphosphate`).
   - **`very_short_meaning_vi` (`heuristic_medium`):** Cờ `meaningVi.length <= 2`. *Giới hạn:* Đa phần là từ vựng tiếng Việt 1–2 ký tự hoàn toàn hợp lệ (`"à"`, `"ờ"`, `"về"`, `"và"`, `"bơ"`, `"cờ"`, `"Áo"`, `"cũ"`), chỉ một số ít là ký tự echo (`"&"`, `"a"`).
   - **`pos_parenthetical_mismatch` (`heuristic_high`):** Kiểm tra prefix dạng `(n)`, `(v)`, `(động từ)` ở đầu `meaningVi` mâu thuẫn với `entry.partOfSpeech`. *Giới hạn:* Có thể khớp nhầm ghi chú ngữ pháp đối tượng áp dụng thay vì từ loại của mục từ.
   - **`broad_lookup_short_variant_noise` (`heuristic_high`):** Kiểm tra `broad_lookup` variant dài `<= 2` ký tự (`normalizedVariant !== normalizedLemma`), có thể gây tra cứu ngược sai nghĩa.

---

## 3. Kết quả Chi tiết theo 6 Nhóm Kiểm tra

### Nhóm A — Toàn vẹn Cấu trúc & Tính nhất quán Manifest
- **Tất cả kiểm tra cấu trúc cốt lõi đều đạt 0 lỗi:**
  - `shardIntegrityFailures = 0`, `jsonParseErrors = 0`, `missingEntryRequiredFields = 0`
  - `duplicateEntryIds = 0`, `duplicateSenseIds = 0`, `duplicateInflectionIds = 0`
  - `normalizedHeadwordMismatches = 0` (100% entries khớp `normalizeDictionaryQuery(headword)`)
  - `zeroSenseLexicalEntries = 0`, `entriesWithBothMeaningAndDefEmpty = 0`
  - `invalidPosValues = 0`, `unresolvedProvenanceEntries = 0`, `invalidLegalHoldEntries = 0`, `invalidLicenseEntries = 0`
  - `prefixManifestMatchesPackTotals = true`, `packManifestStatMismatches = 0`
- **Điểm cần lưu ý (`nullPosEntries = 2`):**
  1. `le4a:meta:thichhoc` (`recordType: "attribution_meta"`, `partOfSpeech: null`): bản ghi metadata ghi công nằm chung trong `core-single-word:e-th-tn`.
  2. `le4a:entry:9b0803d5946ee937` (`headword: "gold"`, `partOfSpeech: null`, flag `KOR-05_UNTAGGED_POS`): bản ghi từ vựng duy nhất thiếu POS (`meaningVi: "vàng, tiền vàng, ..."`).

### Nhóm B — Trùng lặp & Chuẩn hóa (`Duplicates & Normalization`)
- **`normHeadwordWithMultipleEntries = 8.133` nhóm:**
  - `7.458` nhóm khác từ loại hợp lệ (cùng viết thường, khác POS, ví dụ `doctor (noun)` vs `doctor (verb)`).
  - `675` nhóm có **case collision** (`AD/ad`, `Adam/adam`, `Doctor/doctor`, `English/english`, `Gin/gin`), trong đó có **`44` nhóm (`normHeadwordSamePosDuplicateGroups = 44`) cùng `normalizedHeadword` và cùng `partOfSpeech`** nhưng khác chữ hoa/thường (`Apostle/apostle`, `Buddha/buddha`, `Chinese/chinese`, `Doctor/doctor`, `English/english`, `French/french`, `Gin/gin`, `Greek/greek`, ...).
  - **`0` nhóm** trùng lặp cùng exact case + cùng POS (`same_headword_and_pos_duplicate = 0`).
- **`crossPackNormalizedHeadwordOverlaps = 43`:** có 43 `normalizedHeadword` xuất hiện ở nhiều pack khác nhau vì khác POS/dạng viết — ví dụ `"call up"` nằm ở cả `phrasal-verbs-open` (`verb`) và `extended-multiword` (`noun`), `"etc."` ở `core-single-word` và `expressions-koreader`.
- **`routingKeyCollisionGroups = 2.103` (`4.436` terms):** Do `computeShardRoutingKey` loại bỏ ký tự không phải `[a-z]` cho từ bắt đầu bằng `[a-z]`, các cặp như `abc's | abcs` → `abcs`, `about-turn | about turn` → `aboutturn`, `a/c | ac` → `ac`, `a.d. | ad` → `ad` dùng chung shard routing key (không gộp sai headword khi truy vấn IndexedDB theo `normalizedHeadword`, nhưng có ý nghĩa khi thiết kế shard boundary hoặc UI gợi ý).
- **Khoảng trắng & ký tự đặc biệt trong `headword`:**
  - `multiSpaceOrEdgeSpaceHeadwords = 0`, `smartQuoteHeadwords = 0`.
  - `nonAsciiHeadwords = 201` (từ mượn có dấu phụ như `café`, `naïve`...).
  - `punctuationOrSymbolOnlyHeadwords = 8` (`&`, `.22`, `101`, `20/20`, `24/7` ×2, `9-11`, `9/11` — đều hợp lệ về ngữ nghĩa, riêng `24/7` [adverb] có `meaningVi: "24, 7"` hơi sơ sài).

### Nhóm C — Chất lượng Nghĩa (`meaningVi`), POS & Nhiễu Định dạng
- **Không có lỗi rỗng hoàn toàn hoặc nhiễu mã hóa:**
  - `emptyMeaningViSenses = 0`, `emptyMeaningViWithDefEnSenses = 0`, `emptyMeaningViAndDefEnSenses = 0`.
  - `duplicateSensesWithinEntry = 0`.
  - `htmlTagInTextSenses = 0`, `controlCharInTextSenses = 0`, `mojibakeInTextSenses = 0`, `brailleInTextSenses = 0`.
- **Các vấn đề nội dung & gắn nhãn đã phát hiện:**
  1. **`selfEchoMeaningSenses = 786` (Verified Medium):** `meaningVi` lặp lại y hệt hoặc gần y hệt chính `headword` tiếng Anh mà không giải thích bằng tiếng Việt (`"Abdullah"` → `"Abdullah"`, `"Abkhazia"` → `"Abkhazia"`, `"adrenalin"` → `"adrenalin"`, `"aldosterone"` → `"aldosterone"`, `"a"` → `"a"`, `"-pedia"` → `"-pedia"`, `"&"` → `"&"`). Chi tiết flag gốc: `KOR-02_SELF_ECHO_WITH_DEF = 427`, `THI-04_SELF_ECHO_WITH_DEF = 406`, giao nhau `49` sense → `784` sense bật `isSelfEchoMeaning = true` + `2` sense khớp chuẩn hóa. Toàn bộ đều có `definitionEn` tiếng Anh đi kèm.
  2. **`unaccentedViFlagSenses = 649` (`639` entries — Verified Medium):** Flag `THI-05_UNACCENTED_VIETNAMESE` xác nhận hàng trăm nghĩa tiếng Việt bị mất dấu thanh (`"dung nham aa"`, `"chi linh sam"`, `"bao quanh, xung quanh"`, `"chim manh manh"`, `"co the uon cong"`).
  3. **`englishInMeaningViSenses = 272` (Needs review — Heuristic):** Qua rà soát kết hợp xác minh đĩa:
     - **Đã xác minh 1 lỗi chuỗi giữ chỗ (placeholder) tiếng Anh:** mục từ `age` (`verb`, `le4a:entry:a240f25778ecae69`) chứa sense từ `koreader-en-vi` với `meaningVi: "no exact matching verb"`.
     - **Đã xác minh 1 ghi chú tiếng Anh lẫn trong `meaningVi`:** mục từ `my name is` có `meaningVi: "tên tôi là ... (tôi varies according to audience), tôi tên là ..."`.
     - Phần lớn các mẫu còn lại trong `272` là **tiếng Việt không dấu** (trùng tập `THI-05`) hoặc **danh từ riêng / ký hiệu hóa-sinh quốc tế** (`John Quincy Adams`, `ATP, adenosine triphosphate`, `arccosec`).
  4. **`unbalancedParensSenses = 6` (Verified Low):** 6 sense bị mất cân bằng dấu ngoặc do lỗi cắt chuỗi / typo từ dữ liệu nguồn:
     - `Cuba`: `"Cu-ba, Quy Ba)"`
     - `exercise` (`verb`): `"luyện tập; tập)"`
     - `perfume` (`verb`): `"xịt nước thơm (vào"`
     - `North America`: `"Bắc Mỹ 北美)"`
     - `cognate` (`adjective`): `"cùng gốc; đồng nguyên; đồng căn (同根）"` (lẫn ngoặc ASCII `(` và fullwidth `）`)
     - `when in Rome, do as the Romans do`: chuỗi bị cắt cụt ở cuối `"...đi nước Lào "` (khớp mở ngoặc không đóng hoặc tràn độ dài nguồn).
  5. **`ellipsisTruncatedSenses = 6` (Verified — Không phải lỗi cắt cụt):** Cả 6 trường hợp (`-th` → `"thứ ..."`, `faced` → `"có khuôn mặt..."`, `sized` → `"có kích thước…"`, `I'm` → `"tôi là ..."`, `I need ...` → `"tôi cần ..."`, `my name is` → `"tên tôi là ..."`) đều là mẫu điền chỗ trống có chủ đích.
  6. **`posParentheticalMismatchSenses = 1` (Needs review → Đã xác minh là hợp lệ):** `finite` (`partOfSpeech: "adjective"`) có `meaningVi: "(động từ) hữu hạn (có biến đổi theo thì và ngôi)"`. Đây là ghi chú phạm vi áp dụng (`of verbs`), **không phải** sai từ loại.
  7. **`shortMeaningViSenses = 310` (Needs review):** Chủ yếu là từ 1–2 ký tự tiếng Việt đúng (`"về"`, `"và"`, `"bơ"`, `"cờ"`, `"Áo"`, `"ủ"`), trừ các trường hợp self-echo (`"a"`, `"&"`).
  8. **Cảnh báo nguồn / độ tin cậy sẵn có từ Clean Core:**
     - `MRG-01_IPA_DIALECT_OR_VARIANT_CONFLICT = 7.458` entries
     - `MRG-04_CROSS_SOURCE_POS_DISAGREEMENT = 883` entries (`MRG-02_POS_PROMOTED_PROPER_NOUN = 883`)
     - `THI-01_UNALIGNED_GLOSS_EN = 13.037` entries (`21.157` senses)
     - `THI-02_LLM_LOW_CONFIDENCE = 31.645` entries (`32.327` senses)
     - `THI-02_LLM_MEDIUM_CONFIDENCE = 34.804` entries (`40.843` senses)

### Nhóm D — Chất lượng Biến thể / Inflection (`212.543` bản ghi)
- **Tính toàn vẹn khóa ngoại & lemma:**
  - `brokenInflectionEntryRefs = 0`, `mismatchedInflectionLemma = 0`, `mismatchedLemmaNorm = 0`, `selfMappingInflections = 0`.
  - `invalidInflectionLegalHold = 0`, `invalidInflectionRepo = 0`, `brailleInInflectionVariant = 0`.
- **Các vấn đề thực tế đã xác minh:**
  1. **`mismatchedVariantNorm = 1` (Verified High):** Bản ghi `le4a:infl:da586b14329908a5` trong `extended-multiword:i-c-cg` có:
     - `displayVariant`: `'call a spoon a “spoon” and a spade a “spade”'`
     - `normalizedVariant`: `'call a spoon a “spoon” and a spade a “spade”'` (**chưa chuyển smart quotes `“”` sang `"`**).
     - Do `normalizeDictionaryQuery()` tại runtime luôn đổi `“”` → `"` trước khi truy vấn IndexedDB index `normalizedVariant`, **bản ghi inflection này không bao giờ tra được tại runtime**.
  2. **`duplicate_inflection_tuple = 12.985` / `sameVariantSameEntryDuplicates = 13.178` (Verified Medium):**
     - `12.985` bản ghi trùng hoàn toàn bộ 4 `(normalizedVariant, normalizedLemma, canonicalEntryId, partOfSpeech)` — chiếm **`6,11%`** tổng số inflections (`212.543`).
     - Nguyên nhân: cùng 1 biến thể xuất hiện song song từ `thichhoc-dict` (`regular_or_irregular_inflection`) và `koreader-en-vi` (`shared_inflection`), ví dụ `aardvarks → aardvark` (`le4a:infl:82380717af00c633` và `le4a:infl:b471a39a491cfab0`).
  3. **`broadLookupInflections = 46.511` (`21,88%` tổng số inflections — Verified High về rủi ro tra cứu):**
     - Phân bổ `variantType`: `rule_overgenerated = 37.909`, `archaic_or_dialectal = 6.953`, `multiword_alias = 888`, `non_ascii_variant = 761`.
     - Trong `39.779` unique normalized variants thuộc `broad_lookup`:
       - `broadVariantsWithOver5Lemmas = 43`, lớn nhất là **`"a."`** map tới **`39` lemma khác nhau** (`44` rows — ví dụ `absent`, `aviation`, `adjective`, `artery`, `argent`, `annealing`, `atmosphere`, `abbreviation`, `about`, `amateur`, `answer`, `act`...) qua `koreader_uncorroborated_syn_broad_lookup`.
       - `broad_lookup_short_variant_noise = 1.430` bản ghi có độ dài `<= 2` ký tự (`"` → `second`, `%` → `percent`, `&` → `and`, `'d` → `should`, `'m` → `be`, `'n` → `when`/`in`).
       - **Đo lường mức độ lộ ra tại runtime:** Chỉ `3.572` `broad_lookup` variants được "che chắn" bởi một canonical headword cùng tên (`lookupHeadword` khớp trước); có tới **`36.207` `broad_lookup` variants không tồn tại headword trùng tên**, và **`36.035` (`90,6%`) không có cả headword lẫn `canonical` inflection**. Khi người dùng tra các chuỗi này, fallback `lookupInflection` sẽ lấy trực tiếp `broadLookupMatches[0]`.

### Nhóm E — Nguồn & Attribution (`Source Attribution & Provenance`)
- **Tuân thủ bản quyền & loại trừ `skypediacode` đạt 100%:**
  - `skypediacodeLeaks = 0`, `invalidSourceRefRepo = 0`, `missingEntrySourceRefs = 0`, `missingSenseSourceRefs = 0`.
  - `entryVsSenseRepoMismatch = 0`, `pronRepoMismatch = 0`, `emptyConfidenceProvenance = 0`, `packAttributionExcessSources = 0`.
- **Phân bổ nguồn (`160.234` entries):**
  - Chỉ `thichhoc-dict`: `142.575` (`88,98%`)
  - Hợp nhất cả 2 nguồn (`thichhoc-dict` + `koreader-en-vi`): `12.646` (`7,89%`)
  - Chỉ `koreader-en-vi`: `5.013` (`3,13%`)
- **Kiểm tra Attribution từng Pack:** Tất cả 4 base packs (`core-single-word`, `phrasal-verbs-open`, `expressions-koreader`, `extended-multiword`) có `declaredSources` trong `packs-manifest.json` khớp chính xác 100% với tập `sourceRepo` thực tế trong các shard (`expressions-koreader` chỉ ghi `koreader-en-vi`, đúng với dữ liệu shard).

### Nhóm F — Cụm từ & Đa từ (`Multiword Entries`)
- **Tổng quan:** `93.264` single-word entries + `66.969` multiword entries (`41,79%` lexical entries; ngoài ra có `5.625` từ đơn có gạch nối như `add-on`).
- **Phân bổ theo Pack:** `extended-multiword = 64.517`, `phrasal-verbs-open = 2.138`, `expressions-koreader = 314` (+ `4` từ viết tắt 1 token như `I'm`, `etc.` trong tổng `318` entries của `expressions-koreader`).
- **Phân loại cấu trúc:**
  - `noun` đa từ: `61.440` (trong đó **`5.578` mục từ phân loại sinh học taxonomic** dạng `genus ...`, `family ...`, `order ...`; và `25` mục từ đánh số bách khoa dạng `1st ...`, `2nd ...`).
  - `verb` đa từ: `3.001` (`1.948` khớp particle chuẩn cuối từ, `1.053` cụm động từ/thành ngữ động từ khác).
  - `expressions-koreader` (`314` đa từ): `63` viết tắt/contraction, `87` câu giao tiếp/tục ngữ dài, `164` cụm từ thường dụng khác.
  - Độ dài từ 2 đến 24 từ (`2 từ: 56.468`, `3 từ: 8.268`, `4 từ: 1.636`, `>=5 từ: 597`).

---

## 4. Bảng Tổng hợp Phân loại Theo Mức độ & Độ Tin cậy

> **Nguyên tắc phân tách:** Chỉ xếp vào mục *Lỗi đã xác minh* những vấn đề có bằng chứng cứng từ schema, bất biến chuẩn hóa hoặc chuỗi thực tế trên đĩa; tách riêng các mục *Heuristic cần rà soát* và *Cần chuyên gia ngôn ngữ*.

### A. Lỗi đã xác minh bằng dữ liệu/schema (`Verified`)

| Mức độ | Vấn đề | Số lượng | Bằng chứng cụ thể | Tác động |
|---|---|---:|---|---|
| **High** | `broad_lookup` fan-out & variant lộ ra fallback không có canonical | `36.035` variants (`46.511` rows) | `"a."` → 39 lemmas (`absent`, `aviation`...); `"` → `second`; `%` → `percent` | Tra nhầm ký tự/viết tắt giải ra lemma không liên quan mà không cảnh báo tier |
| **High** | Lệch chuẩn `normalizedVariant` (chưa fold smart quotes) | `1` inflection | `le4a:infl:da586b14329908a5` giữ `“spoon”` khiến `normalizeDictionaryQuery` không bao giờ tìm thấy | Dead record, 100% miss khi tra cứu |
| **High** | Chuỗi giữ chỗ tiếng Anh chưa dịch trong `meaningVi` | `1` sense (xác minh trong `english_text_in_meaning_vi`) | `age` (`verb`, `le4a:entry:a240f25778ecae69`): `meaningVi: "no exact matching verb"` | Hiển thị nguyên dòng tiếng Anh `"no exact matching verb"` như nghĩa tiếng Việt |
| **Medium** | Trùng lặp tuple inflection y hệt nhau (`thichhoc` + `koreader`) | `12.985` rows (`6,11%`) | `aardvarks` → `aardvark` (`le4a:entry:bb3f3e95f7d738f7`) lặp 2 bản ghi canonical | Phình dung lượng tải/IndexedDB và trùng item trong `canonicalMatches` |
| **Medium** | Nghĩa `meaningVi` lặp lại chính `headword` (`isSelfEchoMeaning`) | `786` senses | `Abdullah` → `Abdullah`, `aldosterone` → `aldosterone`, `a` → `a` | Tab Anh–Việt chỉ hiển thị lại chính từ tiếng Anh (chưa có nghĩa tiếng Việt) |
| **Medium** | Nghĩa tiếng Việt mất dấu thanh (`THI-05_UNACCENTED_VIETNAMESE`) | `649` senses (`639` entries) | `aa` → `"dung nham aa"`, `ambient` → `"bao quanh, xung quanh"`, `bendable` → `"co the uon cong"` | Trải nghiệm đọc thiếu chuyên nghiệp, khó đọc nghĩa dài |
| **Medium** | Bản ghi từ vựng có `partOfSpeech = null` | `1` lexical entry | `gold` (`le4a:entry:9b0803d5946ee937`) | Tab Anh–Việt để trống nhãn từ loại, Tab Anh–Anh gán `"other"` |
| **Low** | Mất cân bằng ngoặc / cắt cụt chuỗi trong `meaningVi` | `6` senses | `perfume`: `"... (vào"`, `Cuba`: `"Cu-ba, Quy Ba)"`, `when in Rome...`: cắt cụt cuối câu | Lỗi trình bày nhẹ ở 6 mục từ cụ thể |
| **Low** | Trùng `normalizedHeadword + POS` khác viết hoa/thường | `44` nhóm (`88` entries) | `Doctor/doctor`, `English/english`, `Gin/gin`, `Chinese/chinese` | Hiển thị 2 entry card cùng POS trên UI (có trường hợp nghĩa khác, có trường hợp tách chưa cần thiết) |
| **Low** | Bản ghi `attribution_meta` nằm chung luồng lexical entries | `1` entry | `le4a:meta:thichhoc` (`headword: "thichhoc"`, `pos: null`) | Làm tăng `totalEntries` lên `160.234` so với `160.233` từ vựng; tra từ `"thichhoc"` sẽ trả bản ghi metadata nếu không lọc trước |

### B. Cờ Nghi vấn / Cần rà soát (`Needs review` — Heuristic)
- **`english_text_in_meaning_vi` (`272` senses):** Cần phân loại tự động trước để tách (i) ~60–70% là tiếng Việt không dấu (giao với `THI-05`), (ii) tên riêng/công thức quốc tế hợp lệ (`John Quincy Adams`, `ATP`), và (iii) ghi chú tiếng Anh lẫn trong nghĩa Việt (ví dụ `my name is` chứa `"(tôi varies according to audience)"`).
- **`very_short_meaning_vi` (`310` senses):** Kiểm tra nhanh lọc ra các trường hợp không phải từ Việt đơn âm mà là ký tự/số echo (`"&"` → `"&"`, `"24/7"` → `"24, 7"`).
- **`MRG-04_CROSS_SOURCE_POS_DISAGREEMENT` (`883` entries):** Các từ có chữ hoa được nâng cấp lên `proper_noun` nhưng nguồn còn lại giữ `noun` — cần kiểm tra xem nghĩa thường và nghĩa danh từ riêng có bị gộp nhầm hay không.

### C. Hạng mục cần Chuyên gia Ngôn ngữ Xử lý Thủ công
- Dịch và chuẩn hóa `786` sense `self_echo_meaning_vi` (xem mục nào giữ nguyên tên riêng/ký hiệu, mục nào cần dịch nghĩa tiếng Việt như `aldosterone` = "hoóc-môn aldosterone", `adrenalin`, `Abkhazia`).
- Phục hồi dấu tiếng Việt chuẩn cho `649` sense `THI-05_UNACCENTED_VIETNAMESE` (lưu ý tránh sửa máy móc sai ngữ cảnh như `"an bom, an bum"` → `"an-bum"` hay `"co the uon cong"` → `"có thể uốn cong"`).
- Rà soát `44` cặp `case_collision_same_pos` (`Doctor` vs `doctor`, `Gin` vs `gin`, `Buddha` vs `buddha`) để quyết định hợp nhất hay chuyển POS `Doctor`/`Buddha` sang `proper_noun`.
- Rà soát chất lượng nhóm `THI-02_LLM_LOW_CONFIDENCE` (`32.327` senses) và `THI-01_UNALIGNED_GLOSS_EN` (`21.157` senses) bằng kiểm mẫu thống kê (sampling review) vì không thể kiểm chứng đúng/sai ngữ nghĩa thuần bằng regex.

### D. Hạng mục Chưa đủ dữ liệu để Kết luận Tự động
- **Độ chính xác dịch thuật ngữ chuyên ngành & LLM gloss (`32.327` sense `LLM_LOW_CONFIDENCE`):** Không thể kết luận đúng hay sai ngữ nghĩa nếu không đối chiếu song ngữ từng cặp bởi người biên tập hoặc bộ benchmark vàng.
- **Độ phủ & chất lượng ví dụ câu (`examples` = `0`):** Dataset hoàn toàn chưa có câu ví dụ (`0 / 189.091`), đây là khoảng trống nội dung chứ không phải lỗi hỏng dữ liệu.
- **Tính chính xác của `5.578` mục phân loại sinh học (taxonomic nouns):** Đúng về mặt học thuật nhưng có thể dư thừa đối với người học ESL phổ thông (quyết định sản phẩm, không phải lỗi dữ liệu).

---

## 5. Đánh giá Tác động Lên Luồng Tra cứu Thực tế

Kiểm tra trực tiếp `src/services/offlineDictionary/engine.ts` và `src/services/offlineDictionary/lookupAdapter.ts`:

1. **`lookupHeadword()` (`engine.ts:1174–1489`):**
   - Khớp chính xác qua index `normalizedHeadword` nên không bị nhầm bởi `2.103` nhóm `routingKeyCollisionGroups` (`about-turn` vs `about turn` chỉ cùng shard, khác kết quả lookup).
   - Ưu tiên giữ chữ hoa nếu người dùng nhập chữ hoa (`Bush` vs `bush`) và `convertOfflineEntriesToLookupData()` lọc đúng `recordType !== 'attribution_meta'` nên bản ghi `le4a:meta:thichhoc` không lọt vào kết quả tra từ nếu không gọi trực tiếp ở tầng thấp hơn.
2. **`lookupInflection()` & `queryOfflineEngineSafe()` (`engine.ts:1495–1900`, `lookupAdapter.ts:371–410`):**
   - **Điểm nghẽn `broad_lookup`:** `engine.ts` đã tách đúng `canonicalMatches` và `broadLookupMatches`, nhưng ở dòng `1794` vẫn đưa cả `...broadLookupMatches` vào vòng lặp `resolvedEntries`, và `lookupAdapter.ts` (dòng `394–397`) lấy `inflRes.canonicalMatches[0]?.displayLemma || inflRes.broadLookupMatches[0]?.displayLemma` một cách đồng đẳng. Vì có tới `36.035` variant `broad_lookup` không có cả headword lẫn canonical inflection, người dùng tra nhầm từ ngắn/viết tắt/nhiễu (ví dụ `"a."`, `"&"`, `"%"` hoặc biến thể `rule_overgenerated`) sẽ nhận kết quả như thể đó là biến thể ngữ pháp chính xác.
   - **Trùng inflection:** `engine.ts:1793` có `seenEntryIds` chống trùng `resolvedEntries`, nhưng `canonicalMatches` vẫn giữ cả 2 bản ghi trùng cho `12.985` tuple từ 2 nguồn.
   - **Smart quotes bug:** `mismatchedVariantNorm = 1` (`call a spoon a “spoon”...`) chắc chắn miss khi qua `normalizeDictionaryQuery()`.
3. **`convertOfflineEntriesToLookupData()` (`lookupAdapter.ts:175–277`):**
   - Trường hợp `age (verb)` (`"no exact matching verb"`) và `786` sense `self_echo_meaning_vi` có `meaningVi` khác rỗng, nên `isPendingTranslation` vẫn là `false` và UI hiển thị thẳng chuỗi gốc lên tab Anh–Việt.
   - Trường hợp `39` entries thiếu `definitionEn`, tab Anh–Anh fallback sang `meaningVi` (dòng `206`), tức là hiện tiếng Việt tạm trên tab Anh–Anh.

---

## 6. Đề xuất Phương án Xử lý Cho Các Phase Tiếp Theo (Phase 4C-2+)

*Lưu ý: Phase 4C-1 chỉ audit, không chỉnh sửa dữ liệu hay code runtime.*

### Ưu tiên 1 — Chặn/giảm thiểu rủi ro tra cứu tại Runtime (Phase 4C-2)
1. **Không tự động dùng `broadLookupMatches` như kết quả chắc chắn:** Trong `lookupAdapter.ts`, chỉ auto-resolve bằng `canonicalMatches` hoặc gắn cờ `isBroadLookupSuggestion` / hiển thị dưới dạng gợi ý "Có thể bạn muốn tìm" (loại bỏ/hạn chế fan-out quá lớn kiểu `"a."` → `39` lemmas và biến thể `<= 2` ký tự ký hiệu).
2. **Ẩn hoặc gắn trạng thái `isPendingTranslation` cho placeholder/self-echo:** Lọc bỏ `"no exact matching verb"` và kiểm tra nếu `sense.isSelfEchoMeaning === true` (khi không có sense tiếng Việt nào khác tốt hơn) thì ưu tiên hiển thị `definitionEn` kèm nhãn rõ thay vì lặp lại y hệt `headword`.
3. **Bảo vệ ở `engine.ts`:** Không trả về `recordType === 'attribution_meta'` từ `lookupHeadword()`.

### Ưu tiên 2 — Làm sạch & Chuẩn hóa ở Pipeline Đóng gói Dataset `4B0.1.1` / `4C` (Rebuild Pack)
1. **Fix `normalizedVariant` cho `le4a:infl:da586b14329908a5`:** Áp dụng đồng nhất `normalizeDictionaryQuery()` cho mọi `normalizedVariant` trong pipeline build shard (`smart quotes` → ASCII).
2. **Deduplicate `12.985` exact duplicate inflection tuples:** Khi merge `thichhoc-dict` và `koreader-en-vi`, hợp nhất `sourceRecordIds`/`sourceRepo` vào 1 bản ghi canonical duy nhất thay vì phát sinh 2 bản ghi trùng `(normalizedVariant, normalizedLemma, canonicalEntryId, partOfSpeech)` (giảm ~`6,1%` dung lượng bảng inflection).
3. **Tách hoặc hạ tier `rule_overgenerated` có fan-out > 5 / ký tự đơn (`a.`, `"`, `%`):** Rà soát rule `koreader_uncorroborated_syn_broad_lookup` trước khi build bản pack kế tiếp.
4. **Sửa lỗi định dạng nhỏ xác minh chắc chắn:** Sửa 6 lỗi mất cân bằng ngoặc (`Cuba`, `exercise`, `perfume`, `North America`, `cognate`, `when in Rome...`), xóa sense `"no exact matching verb"` trên `age`, và gán POS cho `gold` (`noun`).

### Ưu tiên 3 — Biên tập Ngôn ngữ & Mở rộng Nội dung (Phase 4C-3+)
1. Khôi phục dấu tiếng Việt cho `649` sense `THI-05_UNACCENTED_VIETNAMESE` (ưu tiên nhóm từ tần suất cao trước).
2. Xử lý `786` sense `isSelfEchoMeaning` + kiểm tra mẫu `32.327` sense `THI-02_LLM_LOW_CONFIDENCE`.
3. Bổ sung câu ví dụ song ngữ (`examples[]` hiện đang là `0`) và cân nhắc tách pack phụ trợ cho `5.578` mục phân loại sinh học (`taxonomic nouns`) nhằm tinh gọn pack cốt lõi.
