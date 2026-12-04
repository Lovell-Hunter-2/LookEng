# Open English WordNet 2025+ — Phase 6B Quality Audit Report

- **Edition**: 2025+ (JSON)
- **Resolved URL**: https://en-word.net/downloads/english-wordnet-2025-plus-json.zip
- **Archive**: `data-sources/open-english-wordnet/raw/english-wordnet-2025-plus-json.zip` (11,298,794 bytes, SHA-256 `8832b8fa26a14c0ba8c99bb1ef8db6f9e122a6d9193b65ca9e0ef572580fee7e`)
- **License**: CC BY 4.0 (derived from Princeton WordNet under the WordNet License)

## 14 Audit Metrics

1. **Raw WordNet entry count**: 161,875 (incl. 108 homograph entries)
2. **Raw WordNet synset count**: 120,564
3. **Raw WordNet sense count**: 212,659
4. **Normalized valid entries count**: 162,171 (212,659 valid senses)
5. **Rejected / malformed records count**: 0 (`{}`)
6. **Headwords already in 6A baseline (Clean Core / SkyPedia / EnglishCue)**: 147,319
7. **Net-new headwords added**: 5,140
8. **Existing (headword, POS) entries enriched**: 122,729 (new entries created: 39,442)
9. **Existing senses enriched (examples / semantic relations / provenance)**: 75,694
10. **Exact duplicate senses merged / skipped**: 75,694
11. **Similar-but-distinct senses retained**: 34,401
12. **Semantic relation coverage**: 211,877 senses across 152,237 unique headwords
    - Senses by type: `{'synonyms': 147048, 'hypernyms': 176700, 'holonyms': 40028, 'hyponyms': 41857, 'related': 61348, 'meronyms': 19532, 'antonyms': 7774}`
    - Total relation edges: `{'synonyms': 319106, 'hypernyms': 182917, 'holonyms': 43327, 'hyponyms': 132139, 'related': 86142, 'meronyms': 38008, 'antonyms': 7967}`
13. **Estimated storage impact (pre-pack build)**: delta raw ~422,040,134 bytes, est. gzip ~28,072,914 bytes
14. **Overlaps with 6A sources & curated modules**: `{'with6A_thichhoc': 146927, 'with6A_koreader': 12754, 'with6A_skypedia': 50192, 'with6A_englishcue': 2718, 'withCurated_phrases': 143, 'withCurated_idioms': 14, 'withCurated_phrasalVerbs': 35, 'withCurated_irregularVerbs': 331, 'withCurated_proverbs': 0}`

## Inflections & Forms
- Extracted valid `form` variants: 4,451
- Net-new inflections staged: 3 (skipped already in 6A: 4,448)
