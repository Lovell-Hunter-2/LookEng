# LookEng Phase 6D.2 — Pilot Data Attribution & License Compliance Registry

This registry documents all external lexical, terminology, and bilingual datasets evaluated or acquired during **Phase 6D.2 (Pilot Data Acquisition & Normalization)** inside `data-sources/domain-pilot-tech/`.

All datasets included in `normalized/` and `staging/` strictly belong to the **`PUBLIC-COMPATIBLE`** license tier. Any dataset classified as **`CONDITIONAL`** or **`HOLD`** is physically isolated in `conditional/` and is **never** merged into public staging artifacts or production dictionary packs.

---

## 1. PUBLIC-COMPATIBLE Sources (Included in `staging/`)

| Source ID | Dataset / Upstream Project | Domain Scope | License | Upstream URL / Snapshot Reference | Attribution Notice |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `nist-csrc-glossary` | NIST CSRC Cybersecurity & Privacy Glossary | `tech_it` (`cybersecurity`, `computer_networks`, `cloud_computing`, `software_engineering`) | **U.S. Government Public Domain** | `https://csrc.nist.gov/csrc/media/glossary/glossary-export.zip` (`Last-Modified: Thu, 03 Dec 2026 23:25:07 GMT`) | Source: National Institute of Standards and Technology (NIST), Computer Security Resource Center (CSRC) Glossary. Individual definitions retain source NIST SP/FIPS/IR citations in `sourceReliability`. |
| `cncf-glossary` | CNCF Cloud Native Glossary (English) | `tech_it` (`cloud_computing`, `devops`, `software_engineering`) | **CC BY 4.0** (content) / Apache-2.0 (repo code) | `https://github.com/cncf/glossary` (`refs/heads/main`, tar.gz snapshot) | Cloud Native Computing Foundation (CNCF) Cloud Native Glossary contributors (`https://glossary.cncf.io/`), licensed under CC BY 4.0. |
| `mdn-web-docs-glossary` | MDN Web Docs Glossary (`en-us`) | `tech_it` (`programming`, `computer_networks`, `cybersecurity`, `software_engineering`) | **CC BY-SA 2.5** | `https://github.com/mdn/content` (commit `85ffac2213eec89f9f45c66a1669902465a25441`) | MDN Web Docs contributors (`https://developer.mozilla.org/en-US/docs/Glossary`), licensed under CC BY-SA 2.5. |
| `google-ml-glossary` | Google Machine Learning Glossary | `tech_it` (`ai_ml`, `data_science`) | **CC BY 4.0** | `https://developers.google.com/machine-learning/glossary` (`Last-Modified: Fri, 06 Nov 2026 01:16:53 GMT`) | Google Machine Learning Glossary (`https://developers.google.com/machine-learning/glossary`), licensed under CC BY 4.0. |
| `kaikki-en-tech-it` | Kaikki.org / Wiktextract English Wiktionary Tech Topic Extracts (17 topic files) | `tech_it` (all 8 subdomains) | **CC BY-SA 4.0 / GFDL** | `https://kaikki.org/dictionary/English/topics/index.html` (snapshot `Sat, 31 Oct 2026`) | Wiktionary contributors via Wiktextract / Kaikki.org (`https://kaikki.org/`), licensed under CC BY-SA 4.0. |
| `kaikki-vi-wiktionary` | Kaikki.org Vietnamese Wiktionary Extract (`vi-extract.jsonl.gz`) | Bilingual EN→VI enrichment | **CC BY-SA 4.0 / GFDL** | `https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz` (`Fri, 30 Oct 2026 20:51:15 GMT`) | Vietnamese Wiktionary contributors via Wiktextract / Kaikki.org, licensed under CC BY-SA 4.0. Used only for domain-tagged or unambiguous EN→VI matching. |
| `iupac-goldbook-skos` | IUPAC Gold Book Chemical Terminology (`nfdi4cat/goldbook-skos`) | `science_edu` (`chemistry`, subset) | **CC BY-SA 4.0** | `https://github.com/nfdi4cat/goldbook-skos` (`refs/heads/main`, mirroring `https://goldbook.iupac.org/`) | International Union of Pure and Applied Chemistry (IUPAC) Compendium of Chemical Terminology ("Gold Book") via `nfdi4cat/goldbook-skos`, CC BY-SA 4.0. |
| `kaikki-en-science-edu` | Kaikki.org English Wiktionary Science & Education Extracts | `science_edu` (`biology`, `physics`, `educational_terminology`, `academic_research`) | **CC BY-SA 4.0 / GFDL** | `https://kaikki.org/dictionary/English/topics/index.html` (`education`, `science`, `physics`, `biology`, `chemistry`, `mathematics`) | Wiktionary contributors via Wiktextract / Kaikki.org, licensed under CC BY-SA 4.0. |

---

## 2. CONDITIONAL / ISOLATED Sources (Excluded from `normalized/` and `staging/`)

| Source ID | Dataset | Storage Location | License Classification | Enforcement Rule |
| :--- | :--- | :--- | :--- | :--- |
| `microsoft-terminology-en-vi` | Microsoft Terminology Collection (`MicrosoftTermCollection.zip`, `VIETNAMESE.tbx`) | `data-sources/domain-pilot-tech/conditional/microsoft-terminology/` | **CONDITIONAL / HOLD** | Free for download and localization reference, but public open-source dictionary pack redistribution is not cleared. Strictly isolated from `normalized/`, `staging/`, and `public/dict-pack/`. Used exclusively for read-only aggregate coverage benchmarking (`pilot_quality_audit.json`). |

---

## 3. Failed / Blocked Upstream Probes (Not Acquired)

| Source / Endpoint | Outcome | Observed Failure | Fallback / Mitigation |
| :--- | :--- | :--- | :--- |
| `eric-thesaurus-subset` (`https://eric.ed.gov/?ti=<letter>`) | `partial` (0 records) | TLS/SSL handshake timeout (`_ssl.c:975: The handshake operation timed out`) | Covered Group 06 `educational_terminology` subset via `kaikki-en-science-edu` (`education.jsonl`). |
| `unesco-thesaurus` (`https://vocabularies.unesco.org/...`) | `failed` | Imperva bot/WAF interstitial on Skosmos HTML and `HTTP 404` on `/browser/rest/v1/thesaurus/data` | Covered Group 06 `science_edu` subset via `iupac-goldbook-skos` and `kaikki-en-science-edu`. |
| `goldbook.iupac.org/terms/index/all/json` | `HTTP 403` | Direct API forbidden to automated client | Acquired official CC BY-SA 4.0 SKOS repository `nfdi4cat/goldbook-skos`. |
| `wikdict` (`https://download.wikdict.com/dictionaries/`) | Not applicable (`no_en_vi_package`) | No `eng-vie` dictionary package exists in WikDict SQLite or TEI releases | Used `kaikki-vi-wiktionary` + `kaikki-en` sense translations; kept unverified entries as `isPendingTranslation: true`. |
