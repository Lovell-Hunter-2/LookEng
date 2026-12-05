# LookEng Phase 6D.3 — Data Sources & Attribution

All records staged in `data-sources/domain-multidomain-6d3/staging/` come exclusively from `PUBLIC-COMPATIBLE` open licenses.

## Included Public-Compatible Sources

| Source ID | Wave | License | Upstream |
| --- | --- | --- | --- |
| `kaikki-en-*` (Topic Extracts: Business, Economics, Management, Commerce, Retail, Finance, Accounting, Banking, Investment, Stock Market, Insurance, Taxation, Marketing, Advertising, Law, Court, Copyright, Patent Law, Literature, Poetry, Drama, Narratology, Fiction, Writing, Journalism, Newspapers, Publishing, Broadcasting, Printing, Television, Radio, Linguistics, Phonetics, Phonology, Syntax, Semantics, Pragmatics, Sociolinguistics, Psycholinguistics, Grammar, Academia, Higher Education, Scientific, Logic, Statistics, Education) | Waves 1–4 | CC BY-SA 4.0 | https://kaikki.org/dictionary/English/topics/ |
| `kaikki-vi-wiktionary-en-lookup` | Shared | CC BY-SA 4.0 | https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz |
| `eurovoc-*` (EU Vocabularies SPARQL: Economics, Trade, Business, Finance, Marketing, Law, Media, Science/Education) | Waves 1, 2, 4 | CC BY 4.0 (European Union) | https://publications.europa.eu/webapi/rdf/sparql |
| `sec-investor-glossary` | Wave 1 | US Government Public Domain | https://www.investor.gov/introduction-investing/investing-basics/glossary |
| `cftc-glossary` | Wave 1 | US Government Public Domain | https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm |
| `uscourts-glossary` | Wave 2 | US Government Public Domain | https://www.uscourts.gov/glossary |
| `schema-org-filtered` | Shared / Waves 2, 4 | CC BY-SA 3.0 | https://schema.org/version/latest/schemaorg-current-https.jsonld |
| `dariah-tadirah` | Shared / Wave 3 | CC0 1.0 / CC BY 4.0 | https://vocabs.dariah.eu/tadirah/ |
| `leipzig-glossing-rules` | Wave 3 | Open Academic Standard (Max Planck EVA) | https://www.eva.mpg.de/lingua/resources/glossing-rules.php |
| `codata-casrai-rdm` | Wave 4 | CC BY 4.0 / CC0 1.0 | https://github.com/CODATA/casrai-rdm |
| `oewn-2025-*` (Open English WordNet 2025+ verified synsets, including AWL-guided academic filter) | Waves 2–4 | CC BY 4.0 | https://en-word.net/ |
| `wikidata-cc0-labels` | Shared | CC0 1.0 Universal | https://query.wikidata.org/ |

## Strictly Excluded HOLD / CONDITIONAL Sources

Logged only in `conditional/conditional_sources_registry.json` (`0` records imported into `normalized/` or `staging/`):
- `sil-glossary` (`HOLD` — All Rights Reserved)
- `silva-rhetoricae` (`HOLD` — All Rights Reserved / BYU)
- `news-manual` (`HOLD` — Copyright notice)
- `wipo-pearl` (`CONDITIONAL`)
- `fasb-ifrs-taxonomy` (`HOLD`)
- `oecd-glossary` (`CONDITIONAL_UNAVAILABLE` — HTTP 404)
- `microsoft-terminology-pilot-ref` (`CONDITIONAL_ISOLATED_6D2`)
