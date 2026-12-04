# SlangLane Dataset Attribution (Phase 6C)

- **Source:** SlangLane — *Internet English, decoded.*
- **Official Dataset Page:** https://slanglane.com/data
- **Homepage:** https://slanglane.com
- **Release ID:** `daily-2026-12-04` (`checked_at`: `2026-12-04T06:10:25.667Z`)
- **Downloaded At:** `2026-12-04T09:55:37Z`
- **License:** Creative Commons Attribution 4.0 International (**CC BY 4.0**)
- **Suggested Attribution:** *"SlangLane — Internet English, decoded. Summary dataset, release daily-2026-12-04. CC BY 4.0. slanglane.com."*

## Scope & Modifications in LookEng

1. LookEng ingests **only** SlangLane's CC BY 4.0 summary dataset (`/api/dataset.jsonl`, verified against `/api/dataset.csv` and `/api/search-index`), without fetching or republishing external article bodies, external links, images, or animated media.
2. Modifications applied during normalization for LookEng:
   - Stripped redundant leading prefixes (`"<term>:"` and `"In plain English, “<term>”:"`) into clean English explanations while preserving source release ID, checked dates, canonical entry URLs, categories, registers, regions, maturity flags, and aliases.
   - Classified entries into LookEng content-safety tiers (`sfw`, `informal`, `vulgar`, `offensive`, `mature`) and excluded severe self-harm/CSAM/extremist/pure-numeric-leetspeak entries from production lookup (documented in `normalized/slanglane_rejected.jsonl` and `audit/slanglane_quality_audit.json`).
   - Added bilingual UI labels and additive multi-source provenance without deleting or overwriting existing Clean Core, SkyPedia, EnglishCue, or Open English WordNet senses.
