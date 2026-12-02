# LookEng — Phase 4B-3A: Offline Dictionary Pack Audit & Architecture Report

> **Trạng thái phase:** Audit & Thiết kế Kiến trúc (`KHÔNG sửa mã nguồn runtime`).  
> **Phạm vi dữ liệu:** `CC BY-SA 4.0` Clean Core (`4B0.1.0-clean-core`: `thichhoc-dict` + `koreader-en-vi`; loại trừ hoàn toàn `skypediacode-en-vi`).  
> **Cam kết toàn vẹn:** `src/`, `public/`, `vite.config.ts`, `TraTuDB` và các dữ liệu hiện có trong `data-sources/offline-dictionary-core/` được giữ nguyên 100%.

---

## Tóm tắt kiểm tra hiện trạng kho mã (Repository Handoff Check)

- **Đã hoàn tất từ các phase trước (4B-0 / 4B-1 / 4B-2):**
  - Bộ dữ liệu đóng gói Clean Core gồm `133` shard mục từ + `129` shard biến thể (`262` shard `.jsonl.gz`) và `shard-manifest.json` tại `data-sources/offline-dictionary-core/packages/`.
  - `vite.config.ts` đã loại trừ `**/dict-pack/**` khỏi Workbox precache (`workbox.globIgnores`).
  - `LookEngOfflineDictDB` (Dexie v1, tách biệt hoàn toàn khỏi `TraTuDB`) + `OfflineDictionaryEngine` (`lookupHeadword`, `lookupInflection`, `ensureShardInstalled`, LRU eviction, staging/rollback) + `lookupDictionaryWithOfflineFallback` (`src/services/offlineDictionary/`) + `OfflineDictionarySettingsSection` (gắn trong `SettingsPage.tsx`) đã được triển khai cho chế độ **tải lười theo prefix shard**.
- **Đang hoàn tất một phần / Phát hiện lệch thực tế (Drift & Gaps):**
  - `public/dict-pack/` đang bị **lệch đồng bộ** so với `data-sources/offline-dictionary-core/packages/`: thiếu hoàn toàn `public/dict-pack/shard-manifest.json` và thiếu `53/129` shard biến thể (`i-ng-nx.jsonl.gz` → `i-z.jsonl.gz`, chỉ có `76/129` file).
  - `OFFLINE_PACKAGING_PROPOSAL.md` và `package_clean_core.py` đã thử nghiệm `compact_entry_projection` (nhẹ hơn ~39% gzip, ~73% raw), nhưng file đóng gói thực tế vẫn ghi schema canonical đầy đủ và `src/services/offlineDictionary/codec.ts` hiện chỉ validate schema đầy đủ (`headword`, `normalizedHeadword`, `senses`, `sourceRefs`).
- **Chưa triển khai (mục tiêu từ Phase 4B-3B trở đi):**
  - Chưa có hệ thống **Gói tải theo loại nội dung (Content-Type Packs)**, chưa có pack manifest, chưa có trình tải/gỡ/theo dõi tiến độ theo gói trong `OfflineDictionarySettingsSection.tsx`, và chưa có điểm khám phá gói trên giao diện `Tra từ`.

---

## 1. Audit phân loại dữ liệu thực tế (`Dataset Classification Audit`)

Kiểm tra trực tiếp toàn bộ `160,234` bản ghi trong `133` entry shards và `212,543` bản ghi trong `129` inflection shards của Clean Core `4B0.1.0-clean-core`:

### 1.1 Tổng quan Clean Core & Nguồn gốc

| Chỉ số | Giá trị thực tế | Ghi chú |
|---|---:|---|
| Tổng bản ghi entry | `160,234` | `160,233` mục từ vựng + `1` bản ghi metadata (`le4a:meta:thichhoc`) |
| Tổng `senses` (nghĩa) | `189,091` | `189,090` nghĩa từ vựng + `1` meta |
| `normalizedHeadword` duy nhất | `151,262` | Không có entry nào bị nhân đôi giữa nhiều shard |
| Tổng bản ghi biến thể (`inflections`) | `212,543` | `183,173` `normalizedVariant` duy nhất (`0` liên kết gãy tới entry) |
| Chỉ từ `thichhoc-dict` | `142,574` | Nguồn gốc WordNet EN–VI (`4` POS: `noun`, `adjective`, `verb`, `adverb`) |
| Chỉ từ `koreader-en-vi` | `5,013` | `15` POS + `1` `null` (`gold`) |
| Giao nhau cả 2 nguồn | `12,646` | Hợp nhất đa nguồn giữ nguyên `sourceRefs[]` |
| Có phiên âm IPA | `92,962` (`58.0%`) | Chủ yếu ở từ đơn phổ thông |
| Có định nghĩa tiếng Anh (`definitionEn`) | `152,095` (`94.9%`) | — |
| Có ví dụ (`examples[]`) | **`0` (`0.0%`)** | Toàn bộ `171,350` ví dụ trước đây đến từ `skypediacode-en-vi` đã bị loại bỏ |

### 1.2 Phân bố `partOfSpeech` chính xác (Canonical & Nguồn gốc)

Trong Clean Core, **`phrasal_verb = 0`**, **`idiom = 0`**, **`collocation = 0`** (mặc dù union type `OfflineCanonicalPos` trong `src/services/offlineDictionary/types.ts` có khai báo `'phrasal_verb' | 'idiom'`).

| `partOfSpeech` | Tổng mục | Từ đơn (1 từ) | Đa từ (2+ từ) | Tổng senses | Thực chất phân loại trong dữ liệu |
|---|---:|---:|---:|---:|---|
| `noun` | `119,363` | `57,923` | **`61,440`** | `135,104` | Danh từ đơn + danh từ ghép (`ice cream`, `high school`) + `5,476` mục phân loại sinh học (`genus ...`, `family ...`) + mục bách khoa WordNet (`1 chronicles`, `1st baron beaverbrook`) + cả thành ngữ bị gắn nhãn `noun` (`piece of cake`) |
| `adjective` | `21,477` | `20,932` | `545` | `26,792` | Tính từ đơn + tính từ ghép (`.22 caliber`, `a capella`) |
| `verb` | `11,799` | `8,798` | **`3,001`** | `17,996` | Động từ đơn + `2,138` cụm `verb + particle/prep` ứng viên + thành ngữ động từ (`add fuel to the fire`) + collocation (`act involuntarily`) + thậm chí `cell phone` bị gắn nhãn `verb` |
| `adverb` | `4,526` | `3,794` | `732` | `5,377` | Trạng từ đơn + cụm trạng từ (`by the way`, `in fact`, `above all`) |
| `proper_noun` | `2,312` | `1,477` | `835` | `3,022` | Danh từ riêng |
| `phrase` | **`318`** | `4` | `314` | `324` | **100% từ `koreader-en-vi`** — pha trộn giữa tục ngữ (`a bad workman always blames his tools`), thành ngữ (`an eye for an eye`), cụm giới từ (`about to`), câu hỏi (`are you married`), viết tắt (`etc.`, `I'm`, `I've`, `Q.E.D.`) |
| `interjection` | `130` | `87` | `43` | `142` | Thán từ |
| `preposition` | `74` | `48` | `26` | `90` | Giới từ / cụm giới từ |
| `numeral` | `59` | `50` | `9` | `60` | Số từ |
| `prefix` | `44` | `44` | `0` | `44` | Tiền tố |
| `pronoun` | `38` | `29` | `9` | `40` | Đại từ |
| `conjunction` | `34` | `21` | `13` | `39` | Liên từ |
| `determiner` | `29` | `27` | `2` | `30` | Từ hạn định |
| `suffix` | `24` | `24` | `0` | `24` | Hậu tố |
| `particle` | `5` | `5` | `0` | `5` | Tiểu từ |
| `null` | `1` | `1` | `0` | `1` | Mục `gold` từ `koreader-en-vi` |
| **Tổng từ vựng** | **`160,233`** | **`93,264`** | **`66,969`** | **`189,090`** | + `1` `attribution_meta` = **`160,234`** |

### 1.3 Audit các dấu hiệu suy luận (Heuristics & Text Markers)

1. **Dấu hiệu trong văn bản tiếng Việt (`meaningVi`):** Trong toàn bộ `189,090` senses chỉ có `1` mục có tag `(thành ngữ)`, `12` chuỗi chứa `"thành ngữ"`, `2` chuỗi chứa `"cụm động từ"`, `1` chuỗi chứa `"collocation"`. **Hoàn toàn không thể dùng để trích xuất tự động.**
2. **Kiểm tra mẫu các cụm phổ biến trong Clean Core:**
   - `piece of cake` → gắn nhãn `noun` (`"việc dễ như trở bàn tay; chuyện nhỏ"`).
   - `by the way` → tồn tại dưới cả 2 mục: `adverb` (`thichhoc`) và `phrase` (`koreader`).
   - `cell phone` → chỉ tồn tại với nhãn **`verb`** (`"gọi điện thoại di động"`), thiếu nghĩa danh từ thông dụng.
   - `look after` → trong `thichhoc-dict` dịch là `"theo dõi, dõi theo"` (sai sắc thái phổ thông *"chăm sóc"* như trong bộ curated LookEng).
   - `make a decision` → **không tồn tại** trong Clean Core.
3. **Đối chiếu độ phủ với dữ liệu chuẩn hóa sẵn có trong app (`src/data/` — Tier 0 Offline):**

| Bộ dữ liệu sẵn có trong `src/data/` | Số mục | Có trong Clean Core | Tỷ lệ phủ | POS trong Clean Core nếu khớp |
|---|---:|---:|---:|---|
| `src/data/phrasalVerbs.json` (cũ) | `40` | `35` | `87.5%` | `verb: 35`, `adjective: 1` |
| `src/data/phrases/phrasalVerbs.json` | `100` | `85` | `85.0%` | `verb: 85`, `adjective: 1` |
| `src/data/idioms.json` (`type === 'en'`) | `50` | `19` | `38.0%` | `verb: 13`, `adjective: 3`, `adverb: 2`, `phrase: 3` |
| `src/data/phrases/collocations.json` | `100` | `16` | `16.0%` | `verb: 11`, `noun: 5` |
| `src/data/phrases/expressions.json` | `100` | `56` | `56.0%` | `adverb: 42`, `phrase: 12`, `adjective: 5`, `verb: 4`, `preposition: 2` |
| `src/data/proverbs.json` | `30` | `0` | `0.0%` | — |

> **Kết luận mấu chốt:** LookEng đã đóng gói sẵn offline (trong JS bundle, Tier 0 `local_expressions`) các bộ học liệu sư phạm cho **Phrasal Verbs (`100+40`), Idioms (`50` EN), Proverbs (`30`), Collocations (`100`) và Expressions (`100`)**. Ngược lại, tập Clean Core 160k mục không có siêu dữ liệu sư phạm để tự tách riêng *Idioms* hay *Collocations* một cách tin cậy.

---

## 2. Thống kê chính xác theo phân vùng loại nội dung (`Exact Statistics`)

Để thiết kế gói tải mà **không trùng dữ liệu**, toàn bộ `160,234` entries và `212,543` inflections được phân hoạch **rời nhau 100% (disjoint partition)** thành 4 phân đoạn cơ sở dưới đây. Số byte nén được đo thực nghiệm bằng **chạy thuật toán chia shard thực tế (`gzip` level 9, `mtime=0`)** trên toàn bộ dữ liệu:

| Phân đoạn cơ sở (`packId`) | Entries | Senses | Inflections | Shards (E + I) | Raw UTF-8 (Canonical) | Gzip Nén (Canonical) | Dự kiến IndexedDB (1.5x Raw) | Tham chiếu Compact Gzip* |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **`core-single-word`** | `93,261` | `119,429` | `132,838` | `167` (`81 + 86`) | `316,570,960 B` (`301.9 MiB`) | **`22,622,625 B` (`21.57 MiB`)** | `474,856,440 B` (`452.9 MiB`) | `15,215,729 B` (`14.51 MiB`) |
| **`phrasal-verbs-open`** | `2,138` | `3,039` | `7,204` | `6` (`2 + 4`) | `9,609,858 B` (`9.16 MiB`) | **`632,686 B` (`617.9 KiB`)** | `14,414,787 B` (`13.75 MiB`) | `463,261 B` (`452.4 KiB`) |
| **`expressions-koreader`** | `318` | `324` | `353` | `2` (`1 + 1`) | `966,882 B` (`0.92 MiB`) | **`72,046 B` (`70.4 KiB`)** | `1,450,323 B` (`1.38 MiB`) | `56,721 B` (`55.4 KiB`) |
| **`extended-multiword`** | `64,517` | `66,299` | `72,148` | `112` (`59 + 53`) | `187,258,847 B` (`178.6 MiB`) | **`14,968,998 B` (`14.28 MiB`)** | `280,888,270 B` (`267.9 MiB`) | `10,999,580 B` (`10.49 MiB`) |
| **Gộp `full-offline-dictionary`** (không trùng lặp) | **`160,234`** | **`189,091`** | **`212,543`** | **`287` (`143 + 144`)** | **`514,406,547 B` (`490.6 MiB`)** | **`38,296,355 B` (`36.52 MiB`)** | **`771,609,820 B` (`735.9 MiB`)** | **`26,735,291 B` (`25.50 MiB`)** |

*\*Ghi chú về Compact Format:* Áp dụng `compact_entry_projection` (loại bỏ các trường audit nội bộ dài trên entries, giữ nguyên `inflections` ở `8.08 MiB` gzip) giúp giảm dung lượng IndexedDB ước tính của toàn bộ `full-offline-dictionary` từ **`735.9 MiB`** xuống **`~330.6 MiB`** (và `core-single-word` từ **`452.9 MiB`** xuống **`~189.5 MiB`**). Chi tiết tương thích xem Mục 3.3.

---

## 3. Audit kiến trúc Shard & Index hiện tại

### 3.1 Vì sao `133 e-*` + `129 i-*` shard hiện tại KHÔNG thể dùng trực tiếp cho Content-Type Packs?

1. **Trộn lẫn hoàn toàn theo bảng chữ cái:** Mọi shard hiện tại (`e-a-ac`, `e-m-man`, `e-stj-sua`,...) đều gom chung từ đơn cốt lõi, cụm động từ, danh từ ghép đa từ và cụm từ `phrase` theo `normalizedHeadword`.
2. **Hệ quả băng thông:** Nếu chỉ ánh xạ `Phrasal Verbs` (`2,138` mục, `404.7 KiB` gzip) vào danh sách các prefix shard chứa chúng, người dùng sẽ phải tải gần như toàn bộ `115+/133` entry shards (`~25+ MiB`) thay vì `~0.6 MiB`.
3. **Phân mảnh ngược khi chia shard quá nhỏ:** Khi thử chạy nguyên hàm `build_adaptive_prefix_shards()` hiện tại (ép tách mỗi khi đổi chữ cái đầu) lên tập nhỏ như `expressions-koreader` (`318` mục), hệ thống sinh ra `24` file nhỏ `~2.9 KiB` (gây lãng phí `24` HTTP requests). Với các phân đoạn nhỏ (`<= 1,600`–`2,200` bản ghi), cần cho phép gom xuyên chữ cái thành **1–2 shard** (`allow_cross_letter_merge=True`).

### 3.2 Lệch đồng bộ nghiêm trọng tại `public/dict-pack/` (Cần xử lý ở Phase 4B-3B)

Audit thư mục thực tế phát hiện:
- `data-sources/offline-dictionary-core/packages/` có đủ `shard-manifest.json` + `133` entry shards + `129` inflection shards.
- Tuy nhiên tại `public/dict-pack/`:
  - `public/dict-pack/shard-manifest.json`: **KHÔNG TỒN TẠI**.
  - `public/dict-pack/entries/`: đủ `133/133` file.
  - `public/dict-pack/inflections/`: chỉ có `76/129` file (**thiếu `53` shard từ `i-ng-nx.jsonl.gz` đến `i-z.jsonl.gz`**).
- Nguyên nhân: bộ dữ liệu runtime `public/dict-pack/` chưa được đồng bộ đầy đủ bằng `scripts/dictionary-merge/sync_dict_pack.py`. Hiện tại nếu chạy tra cứu offline trên dev/prod, `loadManifest()` sẽ gặp HTTP 404 với `shard-manifest.json`.

### 3.3 Khoảng trống tương thích `compact_entry_projection` vs `codec.ts`

- `OFFLINE_PACKAGING_PROPOSAL.md` dùng các con số `17.23 MiB` entries / `25.31 MiB` full dựa trên hàm `compact_entry_projection()` (viết tắt tên key: `w`, `n`, `p`, `s`, `sr`, `ipa`...).
- Trong khi đó `package_clean_core.py` thực tế ghi **schema canonical đầy đủ** (`36.41 MiB` gzip tổng, `490.58 MiB` uncompressed) và `src/services/offlineDictionary/codec.ts` (`assertCleanCoreEntry`) kiểm tra các key đầy đủ (`headword`, `normalizedHeadword`, `senses`, `sourceRefs`).
- **Quyết định kiến trúc đề xuất cho Phase 4B-3B:** Hỗ trợ giải mã (hydrate) `compact_entry_projection` ngay trong `codec.ts` (hoặc giữ key canonical rút gọn các trường kiểm toán thừa như `vietnameseMeanings` / `confidenceProvenance` / `unalignedDefinitionsEn` khi không dùng trên UI), nhằm giảm dung lượng lưu trữ IndexedDB trên điện thoại xuống **gần một nửa** (`~189 MiB` cho Core, `~330 MiB` cho Full thay vì `736 MiB` vượt quota trình duyệt mobile).

### 3.4 Tính sẵn sàng của `LookEngOfflineDictDB` & Workbox

- `LookEngOfflineDictDB` tách biệt hoàn toàn khỏi `TraTuDB` (`src/services/db.ts`), đảm bảo không ảnh hưởng backup/restore JSON, thẻ ôn tập, lịch sử hay từ yêu thích.
- `vite.config.ts` dòng 61 đã cấu hình `globIgnores: ['**/dict-pack/**']` nên gói dữ liệu lớn không bị Workbox precache khi khởi động.

---

## 4. Đề xuất Taxonomy Gói tải (`Recommended Pack Taxonomy`)

Dựa trên thực tế kiểm chứng của dữ liệu Clean Core và những gì LookEng đã có sẵn ở Tier 0:

### A. Các gói ĐỀ XUẤT đưa vào hệ thống tải (Base Packs & Composite Bundle)

| Mã gói (`packId`) | Tên hiển thị đề xuất | Loại | Nội dung thực tế & Ghi chú minh bạch | Kích thước tải (Canonical / Compact) |
|---|---|---|---|---:|
| **`core-single-word`** *(Mặc định khuyên dùng)* | **Từ điển cốt lõi (Từ đơn)** | Base Segment | `93,261` từ đơn tiếng Anh + `132,838` biến thể chia thì/số nhiều (`run → running, ran`), IPA và nghĩa Việt/Anh. Bao phủ hầu hết nhu cầu tra từ vựng khi đọc sách/học tập. | `21.57 MiB` / **`14.51 MiB`** |
| **`phrasal-verbs-open`** *(Tùy chọn, gắn nhãn minh bạch)* | **Cụm động từ mở rộng** | Base Segment | `2,138` động từ đa từ ghép tiểu từ/giới từ (`give up`, `wake up`, `account for`) + `7,204` biến thể (`gave up`, `giving up`). *Ghi nhãn rõ: trích xuất theo quy tắc từ nguồn mở, bổ sung cho 100+ cụm chuẩn sẵn có trong app.* | `618 KiB` / **`452 KiB`** |
| **`expressions-koreader`** *(Tùy chọn gọn nhẹ hoặc gộp)* | **Cụm giao tiếp & Tục ngữ (KOReader)** | Base Segment | `318` mục `phrase` gốc từ KOReader (`by the way`, `about to`, tục ngữ, viết tắt `I'm`, `etc.`). Kích thước siêu nhỏ (`2` shards). Có thể giữ là gói riêng nhỏ hoặc gộp vào gói mở rộng tùy UX. | `70 KiB` / **`55 KiB`** |
| **`extended-multiword`** | **Từ ghép & Thuật ngữ đa từ** | Base Segment | `64,517` mục đa từ gồm từ ghép thông dụng (`ice cream`, `high school`, `credit card`, `living room`), danh từ riêng và thuật ngữ khoa học/sinh học WordNet (`5,476` mục `genus/family`). | `14.28 MiB` / **`10.49 MiB`** |
| **`full-offline-dictionary`** | **Toàn bộ từ điển offline** | Composite Meta-Pack | Gộp toàn bộ `4` gói trên (`160,234` mục từ, `212,543` biến thể). Chỉ tải các gói thành phần còn thiếu. | `36.52 MiB` / **`25.50 MiB`** |

> **Lưu ý UX về `core-single-word` vs danh từ ghép 2 từ thông dụng:** Nếu người dùng cần tra cụm phổ thông như `ice cream` hay `high school` khi offline hoàn toàn, `extended-multiword` (hoặc mục *"Tải thêm từ ghép & thuật ngữ"*) sẽ cung cấp nhóm này; trong khi `core-single-word` giúp người dùng di động bộ nhớ nhỏ chỉ tải `~14.5 MiB` (Compact) mà vẫn tra được 100% từ đơn + biến thể.

### B. Các loại ĐỀ XUẤT CHƯA ĐƯA VÀO PACK TẢI RIÊNG (`Deferred Categories`)

1. **`Idioms` (Thành ngữ) — KHÔNG tách pack riêng từ Clean Core hiện tại:**
   - **Lý do thực chứng:** Có `0` mục gắn nhãn `idiom`; các thành ngữ nằm rải rác không thể lọc tự động trong `noun` (`piece of cake`), `verb` (`add fuel to the fire`), `phrase`, `adverb`; chỉ `19/50` thành ngữ chuẩn của LookEng tồn tại trong Clean Core.
   - **Hiện trạng thay thế:** LookEng đã tích hợp sẵn offline **`50` thành ngữ tiếng Anh** (`src/data/idioms.json`) + **`30` tục ngữ** (`src/data/proverbs.json`) qua Tier 0.
2. **`Collocations` (Cụm từ cố định) — KHÔNG tách pack riêng từ Clean Core hiện tại:**
   - **Lý do thực chứng:** Có `0` mục gắn nhãn `collocation`; chỉ `16/100` collocation sư phạm của LookEng có mặt trong Clean Core (`make a decision` không có); `61,440` danh từ đa từ chủ yếu là danh từ ghép WordNet và `5,476` tên chi/họ sinh học, không phải collocation học thuật/giao tiếp.
   - **Hiện trạng thay thế:** LookEng đã tích hợp sẵn offline **`100` collocations** (`src/data/phrases/collocations.json`) qua Tier 0.

---

## 5. Schema Pack Manifest (`pack-manifest.schema.json`)

Schema chuẩn tại `data-sources/offline-dictionary-packs/pack-manifest.schema.json` và bản dữ liệu thực tế tại `proposed-packs-manifest.json` định nghĩa đầy đủ các trường bắt buộc:

- Cấp root: `schemaVersion` (`lookeng-offline-packs-4b3a.v1`), `datasetVersion`, `license` (`CC BY-SA 4.0`), `activePayloadFormat`, `sizeEstimationMethodology`, `packs[]`, `deferredCategories[]`.
- Mỗi phần tử trong `packs[]`:
  - `packId`, `displayName`, `description`
  - `packKind`: `'base_segment'` | `'composite_bundle'`
  - `classificationRule`, `classificationConfidence`, `recommendedDefault`
  - `dependencies[]`: mảng `packId` phụ thuộc (`composite_bundle` trỏ tới danh sách `base_segment` mà không chứa shard riêng)
  - `entryCount`, `senseCount`, `inflectionCount`
  - `compressedSizeBytes`, `uncompressedSizeBytes`, `estimatedStorageSizeBytes` (cùng `compactReferenceBytes` nếu dùng compact mode)
  - `shardCount`, `shards[]` (mỗi shard gồm `shardId`, `packId`, `kind`, `relativePath`, `prefixStart`, `prefixEnd`, `minKey`, `maxKey`, `recordCount`, `uncompressedBytes`, `gzipBytes`, `uncompressedSha256`, `gzipSha256`)
  - `datasetVersion`, `license`, `sha256` (hash định danh cấu trúc toàn gói)

---

## 6. Chiến lược chống trùng lặp giữa các gói (`Deduplication Strategy`)

1. **Nguyên tắc phân hoạch đơn sở hữu (Single-Owner Partition Invariant):**
   - Mỗi `canonicalEntry.id` thuộc về **duy nhất 1** `base_segment` (không một mục từ nào xuất hiện ở 2 file shard khác nhau trên server/CDN).
   - Mỗi `canonicalInflection.id` đi theo đúng `base_segment` sở hữu `canonicalEntryId` đích của nó.
2. **Gói tổng hợp (`composite_bundle`) là gói ảo (Zero-Duplicate Bundle):**
   - `full-offline-dictionary` có `shards: []` và `dependencies: ['core-single-word', 'phrasal-verbs-open', 'expressions-koreader', 'extended-multiword']`.
   - Khi người dùng bấm tải `full-offline-dictionary`, installer mở rộng `dependencies[]`, kiểm tra các shard đã cài trong `LookEngOfflineDictDB.shards`, **chỉ tải và ghi những shard chưa cài** (ví dụ nếu đã cài `phrasal-verbs-open`, tiết kiệm `6` shard / `618 KiB` và không nhân đôi dòng trong `entries`).
3. **Khóa chính & Truy vấn dùng chung trong `LookEngOfflineDictDB`:**
   - Bảng `entries` giữ nguyên khóa chính `&pk = ${datasetVersion}:${id}` và index `[datasetVersion+normalizedHeadword]`.
   - Khi tra offline (`!isOnline`), `Engine` chỉ cần **1 truy vấn duy nhất** trên bảng `entries` của `LookEngOfflineDictDB` mà không cần duyệt từng gói — tất cả các gói đã tải tự động hợp thành một từ điển thống nhất, không trùng lặp.
   - Bảng `shards` bổ sung trường `packId` (và `pinned: true` cho shard cài theo gói) để gỡ 1 gói bất kỳ chỉ cần xóa các shard có `shard.packId === targetPackId` mà không đụng tới gói khác và không ảnh hưởng dữ liệu người dùng ở `TraTuDB`.
4. **Hài hòa giữa Lazy Cache và Pack Installer:**
   - Nếu người dùng đang bật chế độ tải lười (`autoDownloadWhenOnline`), khi nâng cấp lên tải trọn gói, các shard trùng `shardId` + `checksumSha256` đã có từ trước sẽ được tái sử dụng (`pinned = true`) thay vì tải lại.

---

## 7. Phương pháp tính dung lượng thực nghiệm (`Empirical Size Calculation`)

**Không sử dụng số ước lượng cứng (hardcoded estimates).** Mọi dung lượng hiển thị cho người dùng trong manifest đều được script đóng gói tính toán trực tiếp từ tệp thực tế:

1. **`compressedSizeBytes` (Dung lượng tải qua mạng):**
   - Nén từng shard bằng `gzip` deterministic (`compresslevel=9`, `mtime=0`) và cộng tổng chính xác `stat().st_size` của tất cả shard thuộc `packId` (với `composite_bundle`, cộng trên tập hợp **union duy nhất** các `base_segment` phụ thuộc).
2. **`uncompressedSizeBytes` (Dung lượng JSONL giải nén):**
   - Cộng tổng kích thước byte UTF-8 chính xác của toàn bộ các dòng JSONL trước khi nén (được kiểm chứng bằng `uncompressedSha256` trong `codec.ts`).
3. **`estimatedStorageSizeBytes` (Dung lượng ước tính trên thiết bị / IndexedDB):**
   - Tính nhất quán theo hằng số preflight đã có trong `src/services/offlineDictionary/engine.ts` (`IMPORT_HEADROOM_MULTIPLIER = 1.5`):
     $$\text{estimatedStorageSizeBytes} = \lceil \text{uncompressedSizeBytes} \times 1.5 \rceil$$
   - Trước khi cài một gói, UI đối chiếu trực tiếp với `navigator.storage.estimate()` (`availableBytes >= packRemainingStorageBytes`). Nếu thiết bị còn ít bộ nhớ trống hơn mức yêu cầu của `Full` (~736 MiB canonical / ~331 MiB compact), UI gợi ý chỉ cài `Core` hoặc chọn chế độ compact/lazy.

---

## 8. Giới hạn dữ liệu & Phần cần chuẩn hóa ở phase sau (`Limitations & Future Curation`)

| Hạng mục giới hạn | Mức độ ảnh hưởng thực tế | Hướng xử lý ở phase sau (Phase 4B-4) |
|---|---|---|
| **Thiếu ví dụ (`0 / 189,090` senses)** | Người học không thấy câu ví dụ khi tra từ hoàn toàn offline (trừ 450+ cụm Tier 0). | Bổ sung ví dụ sạch từ Wiktionary/Tatoeba (`CC BY`) hoặc dự án ví dụ mở. |
| **Thiếu tag `idiom` & `collocation`** | Không thể tách gói *Idioms* / *Collocations* tin cậy từ Clean Core. | Hợp nhất dữ liệu Wiktionary (`wiktextract`/Kaikki POS `idiom`/`proverb`) và mở rộng thư viện `src/data/phrases/`. |
| **Phân loại `phrasal-verbs-open` bằng rule** | `2,138` mục có lẫn động từ + giới từ thường (`ally with`, `abound in`), và một số nghĩa LLM từ `thichhoc-dict` kém tự nhiên (vd: `look after` -> *"theo dõi"*). | Đối soát chéo với Wiktionary phrasal-verb list và ưu tiên nghĩa chuẩn hóa từ `src/data/phrases/phrasalVerbs.json`. |
| **Nhiễu thuật ngữ sinh học trong `extended-multiword`** | Có `5,476` mục `genus/family/order/...` WordNet trộn chung với danh từ ghép thông dụng (`ice cream`, `high school`). | Tách `taxonomic/encyclopedic` thành phân đoạn tùy chọn hoặc ưu tiên đưa danh từ ghép A1–B2 phổ thông vào gói `Core` mở rộng. |
| **Chất lượng nghĩa LLM (`thichhoc-dict`)** | `31,645` entry mang cờ `THI-02_LLM_LOW_CONFIDENCE`, `34,804` `MEDIUM`, `639` nghĩa tiếng Việt thiếu dấu (`THI-05`), `13,037` lệch căn chỉnh `EN–VI` (`THI-01`). | Hiển thị chỉ báo độ tin cậy hoặc ưu tiên nghĩa `koreader-en-vi` / `trustTier` cao trước ở `lookupAdapter.ts`. |
| **Dung lượng IndexedDB ở định dạng Canonical** | Bản Canonical tốn `~736 MiB` IndexedDB headroom cho Full Pack, dễ chạm quota trên iOS Safari / thiết bị cũ. | Áp dụng **Compact Runtime Schema** (tiết kiệm ~55% IDB footprint, còn `~331 MiB` cho Full và `~189 MiB` cho Core) trong Phase 4B-3B. |

---

## 9. Lộ trình triển khai & Đề xuất UI/UX (`Roadmap & UI Proposal`)

### 9.1 Lộ trình triển khai theo phase nhỏ

- **Phase 4B-3B — Đồng bộ, Compact Schema & Pack Packaging Pipeline:**
  1. Sửa ngay lệch đồng bộ `public/dict-pack/` hiện tại (đảm bảo `sync_dict_pack.py` chạy sạch).
  2. Nâng cấp `codec.ts` hỗ trợ giải mã định dạng Compact Runtime (hoặc rút gọn trường thừa an toàn), giảm ~55% dung lượng IndexedDB.
  3. Viết script build `packs-manifest.json` + các shard rời nhau trong `packages/packs/<packId>/` và cập nhật `sync_dict_pack.py` để đồng bộ cả `packs/`.
  4. Bổ sung unit test đóng gói & kiểm chứng không trùng `entry.id` giữa các pack.
- **Phase 4B-3C — Core Engine & Deduplicated Pack Manager:**
  1. Mở rộng `types.ts`, `database.ts` (`LookEngOfflineDictDB` v2 giữ nguyên bảng `entries`/`inflections`, thêm `packId` vào `shards` và bảng `packs` nhẹ lưu trạng thái cài từng gói).
  2. Bổ sung vào `OfflineDictionaryEngine`: `loadPacksManifest()`, `installOfflinePack(packId, { onProgress, signal })` (hỗ trợ tải tuần tự/concurrent 3 luồng, Pause/Cancel, preflight `navigator.storage.estimate()`, bỏ qua shard đã có), `removeOfflinePack(packId)` (xóa theo `packId` có kiểm tra dependency).
  3. Cập nhật `lookupHeadword` / `lookupInflection` hỗ trợ tra cứu xuyên qua các gói đã cài và phân định rõ lý do thiếu gói khi offline.
- **Phase 4B-3D — Giao diện Cài đặt & Điểm khám phá trên Trang Tra từ:**
  1. Nâng cấp `OfflineDictionarySettingsSection.tsx` thành trung tâm quản lý gói tải theo loại nội dung.
  2. Thêm điểm khám phá/thông báo gọn nhẹ trên `HomePage.tsx` và trạng thái thiếu offline trong `DictionaryResult.tsx`.
  3. Chạy `node:test`, `compile_applet`, `lint_applet` và kiểm thử trình duyệt (desktop + mobile 375px).
- **Phase 4B-4 — Làm giàu dữ liệu & Curated Packs (Tương lai):**
  - Tích hợp nguồn CC BY-SA sạch cho *Idioms*, *Collocations*, ví dụ song ngữ, và tách mục sinh học/chuyên ngành khỏi từ ghép phổ thông.

### 9.2 Đề xuất UI/UX (Tuân thủ thiết kế Kem da & Pastel của LookEng)

1. **Màn hình quản lý chính: `Cài đặt → Từ điển offline` (`OfflineDictionarySettingsSection.tsx`)**
   - **Thẻ tóm tắt dung lượng:** Hiển thị tổng dung lượng đã dùng trong `LookEngOfflineDictDB`, dung lượng trình duyệt còn trống (`navigator.storage.estimate()`), và nút chuyển chế độ *"Tự động tải theo từ đang tra"* (giữ nguyên cho người không muốn tải gói lớn).
   - **Danh sách gói nội dung (Card bo góc `16px`, nền `--surface`, viền `--border`):**
     - `core-single-word` *(gắn nhãn khuyên dùng `--matcha`)*: hiển thị số mục từ, kích thước tải (`~14.5 MB`), dung lượng lưu trữ (`~190 MB`), nút `Tải gói` / thanh tiến độ `% + MB + nút Hủy` / trạng thái `Đã cài` + nút `Gỡ gói`.
     - `phrasal-verbs-open` *(nhãn thông tin `--lavender`)*: kèm mô tả ngắn trung thực *"Trích xuất quy tắc từ từ điển mở; bổ sung cho 100+ cụm sẵn có"*.
     - `expressions-koreader` *(nhãn `--sky`)* & `extended-multiword` *(nhãn `--butter`)*.
     - `full-offline-dictionary` *(nút gộp nổi bật `--peach`)*: hiển thị **"Cần tải thêm X MB"** (tự trừ đi dung lượng các gói người dùng đã tải sẵn!).
   - **Mục thông tin minh bạch nhỏ (collapsible):** Giải thích vì sao *Idioms* và *Collocations* đang dùng bộ chuẩn hóa sẵn có trong app (`100` collocations + `50` thành ngữ + `30` tục ngữ offline) thay vì tách gói lớn từ từ điển mở.
2. **Điểm khám phá gọn nhẹ trên trang `Tra từ` (`HomePage.tsx` & `DictionaryResult.tsx`)**
   - **Không** thêm thẻ lớn mới vào lưới 4 thẻ trang chủ (`Tra gần đây`, `Câu nói hôm nay`, `Ôn tập hôm nay`, `Từ yêu thích`) để giữ nguyên bố cục dịu mắt.
   - Chỉ đặt **1 dòng link/badge nhỏ gọn** ngay dưới thanh chuyển chế độ `Anh–Anh / Anh–Việt` hoặc trong hộp trạng thái khi đang offline (`DictionaryResult.tsx` dòng 395):
     - Khi chưa tải gói nào và đang tra lúc offline (`unavailable_offline`): hiện nút pill **`Tải từ điển offline`** dẫn thẳng tới `/settings#offline-dictionary` (bên cạnh nút `Dịch từng từ (offline)` hiện có).
     - Khi đã cài `Core` nhưng chưa cài gói mở rộng và tra một cụm đa từ không có offline: nhắc nhẹ *"Từ/cụm này chưa có trong gói Core; bạn có thể tải thêm gói Mở rộng đa từ hoặc Cụm động từ trong Cài đặt"*.

### 9.3 Danh sách tệp dự kiến thay đổi ở các phase triển khai sau

*(Không sửa bất kỳ tệp nào dưới đây trong Phase 4B-3A)*

- `scripts/dictionary-merge/package_clean_core.py` (tách phân đoạn pack & sinh `packs-manifest.json`)
- `scripts/dictionary-merge/sync_dict_pack.py` (sửa lệch đồng bộ `public/dict-pack/` và đồng bộ `packs/`)
- `scripts/dictionary-merge/cleanCorePackaging.ts` & `cleanCorePackaging.test.ts`
- `src/services/offlineDictionary/types.ts` (thêm `PackManifest`, `OfflineDictPackRecord`, tiến độ tải gói)
- `src/services/offlineDictionary/codec.ts` (hỗ trợ hydrate Compact Runtime Schema nếu kích hoạt)
- `src/services/offlineDictionary/database.ts` (nâng version `LookEngOfflineDictDB` an toàn, thêm bảng `packs` + `packId` trên `shards`)
- `src/services/offlineDictionary/normalization.ts` (parse `packs-manifest.json` & route theo pack/prefix)
- `src/services/offlineDictionary/engine.ts` (thêm `installOfflinePack`, `removeOfflinePack`, `getPackInstallStatus`, chống trùng shard)
- `src/services/offlineDictionary/lookupAdapter.ts` (phân biệt thiếu gói Core vs thiếu gói Extended khi báo lỗi offline)
- `src/services/offlineDictionary/offlineDictionary.test.ts` & `lookupAdapter.test.ts`
- `src/components/OfflineDictionarySettingsSection.tsx` (UI tải/gỡ/theo dõi tiến độ từng gói)
- `src/components/DictionaryResult.tsx` & `src/pages/HomePage.tsx` (điểm dẫn gọn nhẹ tới cài đặt gói offline)
