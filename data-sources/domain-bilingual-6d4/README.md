# LookEng Phase 6D.4 — Bilingual EN–VI Staging Workspace

Isolated bilingual enrichment staging for all **10 specialized domains (80 subdomains)** combining Phase 6D.2 Pilot (`5,292` senses) and Phase 6D.3 Multi-Domain (`21,027` senses) = **`26,319` total domain senses** (`21,961` per-domain entry records).

Production Core (`offline-dictionary-personal-6c`, `public/dict-pack/`, `src/`) and upstream staging (`domain-pilot-tech/`, `domain-multidomain-6d3/`) remain **100% unmodified**.

## Directory Structure

```
data-sources/domain-bilingual-6d4/
├── ATTRIBUTION.md
├── README.md
├── audit/
│   ├── polysemy_verification_6d4.json
│   ├── preservation_and_duplicate_audit.json
│   └── review_and_low_confidence_queue.json
├── cache/
│   ├── bilingual_sources.sqlite        # Streamed lookup DB (~8.1 MB)
│   ├── cache_summary.json
│   ├── cncf_vi_list.json
│   ├── domain_inputs/<domain>.jsonl    # Streamed per-domain staging splits
│   ├── google_ml_glossary_vi.html
│   ├── kaikki-vi-full.jsonl.gz
│   └── pending_batches/<domain>/batch_XXX.jsonl
├── checkpoints/
│   ├── <domain>_checkpoint.json
│   └── global_checkpoint.json
├── manifests/
│   ├── bilingual_6d4_manifest.json
│   └── raw_and_cache_manifest.json
├── model_batches/
│   ├── _shared/polysemy_watch.tsv      # 100% of pending/overridden polysemy watch senses
│   └── <domain>/batch_XXX.tsv          # Context-translated batches (4-column TSV)
├── reports/
│   ├── <domain>_progress.json
│   └── PHASE_6D4_FINAL_REPORT.md
└── translated/
    └── <domain>.jsonl                  # Preserved 6D.2+6D.3 records with EN-VI metadata
```

## Status Semantics

- `SOURCE_VERIFIED`: Verified from official glossaries (`cncf-glossary-vi`, `kubernetes-glossary-vi`), definition-aligned curated dictionaries, domain/POS-filtered Wiktionary (`kaikki-vi-wiktionary`, `kaikki-en-*`), or category-verified Wikidata/Wikipedia EN–VI.
- `MODEL_TRANSLATED`: Context-aware bilingual translation (`lookeng-6d4-context-llm`) or definition-aligned upstream LLM baseline (`core_definition_aligned_llm`) passing quality checks.
- `HUMAN_REVIEW_REQUIRED`: Flagged for domain drift, upstream definition mismatch, incomplete upstream gloss, NSFW/sensitive review, or medium/low confidence in high-risk domains (`law`, `finance_banking`, `science_edu`, `linguistics`).
- `PENDING`: Not yet translated without compromising domain/sense accuracy (`isPendingTranslation: true`, exported into 150-sense batches under `cache/pending_batches/`).

## Memory-Safe Resumable Commands

Rebuild SQLite cache (streaming, < 150 MB RAM):
```bash
python3 scripts/domain-bilingual-6d4/build_bilingual_cache.py
```

Re-run bilingual enrichment, update checkpoints/audits, and refresh remaining pending batches:
```bash
python3 scripts/domain-bilingual-6d4/run_6d4_pipeline.py --export-pending-batches
```

Run automated TypeScript verification suite (10 domains, streaming JSONL):
```bash
./node_modules/.bin/tsx --test scripts/domain-bilingual-6d4/bilingual6d4Verification.test.ts
```
