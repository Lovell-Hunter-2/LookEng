# LookEng Phase 6D.3 — Full Multi-Domain Acquisition & Normalization Staging

This directory is the isolated Phase 6D.3 staging workspace covering the remaining **8 domains** of LookEng's 10-domain dictionary architecture (extending Pilot 6D.2's `tech_it` and `science_edu` without modifying or overwriting Phase 6A–6C Core, Pilot 6D.2, or `public/dict-pack/`).

## Wave Schedule
- **Wave 1**: `business_econ` (Group 02) & `finance_banking` (Group 03)
- **Wave 2**: `marketing_ecom` (Group 04) & `law` (Group 05)
- **Wave 3**: `literature` (Group 07) & `linguistics` (Group 09)
- **Wave 4**: `journalism_media` (Group 08) & `academic_english` (Group 10)

## Directory Layout
- `raw/` — Compact, checksum-verified `PUBLIC-COMPATIBLE` upstream snapshots and domain-filtered raw extracts (`raw/shared/`, `raw/wave1/`..`raw/wave4/`).
- `conditional/` — Isolated metadata/audit logs for `CONDITIONAL` or `HOLD` sources (e.g., SIL Glossary all-rights-reserved, Silva Rhetoricae, WIPO Pearl, OECD/IFRS/The News Manual). **Never merged into `normalized/` or `staging/`.**
- `normalized/` — Per-wave normalized candidate records and transparent rejection logs (`pilot`/`wave` rejected reasons).
- `staging/` — Canonical schema-aligned JSONL files (`canonical_entries.jsonl`, `canonical_inflections.jsonl`) ready for Phase 6D.4 Bilingual Enrichment & future controlled integration.
- `audit/` — Quality, duplicate, polysemy, and Core 6C + Pilot 6D.2 non-overwrite verification reports.
- `manifests/` — Immutable SHA-256 manifests for all raw snapshots, waves, and merged staging artifacts.
