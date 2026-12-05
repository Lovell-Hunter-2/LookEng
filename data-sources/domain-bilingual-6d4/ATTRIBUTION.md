# LookEng Phase 6D.4 — Bilingual EN–VI Enrichment Attribution & Licensing

Phase 6D.4 strictly restricts all English–Vietnamese translation enrichment to **PUBLIC-COMPATIBLE** sources and explicitly attributed LookEng contextual translations. Zero `CONDITIONAL` or `HOLD` sources were ingested into `translated/`, `cache/`, or `manifests/`.

## 1. Public-Compatible External & Upstream Sources (`SOURCE_VERIFIED` Eligible)

| Source ID | License | Scope & Role in Phase 6D.4 | URL / Origin |
| --- | --- | --- | --- |
| `kaikki-vi-wiktionary` | CC BY-SA 4.0 | Vietnamese Wiktionary (`kaikki-vi-full.jsonl.gz`) domain-marked and multiword POS-verified glosses | `https://kaikki.org/dictionary/Vietnamese/` |
| `kaikki-en-*` (upstream 6D.2/6D.3) | CC BY-SA 4.0 | Pre-existing English Wiktionary EN–VI sense translations verified/preserved from 6D.2 & 6D.3 (re-audited for polysemy) | `https://kaikki.org/dictionary/English/` |
| `cncf-glossary-vi` | CC BY 4.0 | Official CNCF Cloud Native Glossary Vietnamese localization (`cncf_vi_list.json`, 33 terms) | `https://glossary.cncf.io/vi/` |
| `kubernetes-glossary-vi` | CC BY 4.0 | Official Kubernetes Documentation Vietnamese glossary (`k8s_vi`, 155 terms) | `https://kubernetes.io/vi/docs/reference/glossary/` |
| `wikipedia-wikidata-en-vi` | CC0 1.0 / CC BY-SA 4.0 | Interwiki EN–VI Wikipedia titles and Wikidata CC0 labels filtered by title parity and domain category/description match (5,507 linked entries cached) | `https://www.wikidata.org/` & `https://vi.wikipedia.org/` |
| `koreader-en-vi` / `thichhoc-dict:wiktionary` (Core 6C curated) | CC BY-SA 4.0 / Public | Definition-aligned curated translations from Core 6C (`core_definition_aligned_curated`, Jaccard/exact definition verified) | Internal LookEng Phase 6C staging |
| `skypediacode-en-vi` (Core 6C curated) | CC BY-SA 4.0 | Multiword curated EN–VI mappings aligned by POS and negative-marker filtering (`skypedia_multiword_pos`) | Internal LookEng Phase 6C staging |

## 2. Contextual / Model-Generated Sources (Strictly Non-`SOURCE_VERIFIED`)

| Source ID | Allowed Statuses | Role | Provenance Guarantee |
| --- | --- | --- | --- |
| `lookeng-6d4-context-llm` | `MODEL_TRANSLATED`, `HUMAN_REVIEW_REQUIRED` | Context-aware bilingual translation & polysemy disambiguation (`model_batches/_shared/polysemy_watch.tsv` and `model_batches/<domain>/*.tsv`) | Never labeled `SOURCE_VERIFIED`; stores `batchFile` and `reviewReasons` |
| `thichhoc-dict:llm` (Core 6C LLM) | `MODEL_TRANSLATED`, `HUMAN_REVIEW_REQUIRED` | Definition-aligned LLM baseline inherited from Core 6C (`core_definition_aligned_llm`) | Strictly tagged `MODEL_TRANSLATED` or `HUMAN_REVIEW_REQUIRED`; downgraded to `HUMAN_REVIEW_REQUIRED` in high-risk domains when confidence != `high` |

## 3. Excluded `CONDITIONAL` / `HOLD` Sources (Zero Ingestion Verified)

The following external resources remain **strictly excluded** from Phase 6D.4 automated caches, manifests, and translated JSONL outputs:
- `microsoft-terminology` (Microsoft Terminology Collection)
- `sil-glossary` (SIL Glossary of Linguistic Terms)
- `silva-rhetoricae` (Silva Rhetoricae)
- `news-manual` (The News Manual)
- `wipo-pearl` (WIPO Pearl)
- `fasb-ifrs` (FASB / IFRS Glossaries)
- `oecd-glossary` (OECD Glossary of Statistical Terms)
