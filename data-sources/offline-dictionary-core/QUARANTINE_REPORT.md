# Clean Core Quarantine Report (Phase 4B-0)

No `thichhoc-dict` or `koreader-en-vi` lexical sense records required quarantine (`0` lexical records dropped). Only invalid inflection/variant forms (`607` total) were excluded and preserved verbatim in `quarantined-records.jsonl`.

## 1. Quarantine Totals

| Rule Code | Scope | Count | Description |
|---|---|---:|---|
| `KOR-03_BRAILLE_VARIANT_EXCLUDED` | `inflection` | `2` | Braille Unicode characters (`U+2800–U+28FF`, e.g. `⠠⠝`, `⠰⠎`) excluded from lexical inflections |
| `THI-03_ADV_INFLECTION_LEAK` | `inflection` | `605` | `LemmInflect` / `.syn` comparative `-er`/`-est` emitted on non-gradable adverbs (`ad->adder`, `aft->after`, `ad->ader/adest`, etc.) |

## 2. Representative Quarantined Inflections

### `KOR-03_BRAILLE_VARIANT_EXCLUDED` (`2` total)
  - `koreader-en-vi` `koreader-en-vi:ation:suffix:01` (`-ation`, `suffix`): `⠠⠝` — Braille Unicode variant excluded from lookup inflections
  - `koreader-en-vi` `koreader-en-vi:ness:suffix:01` (`-ness`, `suffix`): `⠰⠎` — Braille Unicode variant excluded from lookup inflections
### `THI-03_ADV_INFLECTION_LEAK` (`605` total)
  - `koreader-en-vi` `koreader-en-vi:aback:adverb:01` (`aback`, `adverb`): `abacker` — Adverb comparative -er/-est leak excluded for non-gradable adverb "aback"
  - `koreader-en-vi` `koreader-en-vi:aback:adverb:01` (`aback`, `adverb`): `abackest` — Adverb comparative -er/-est leak excluded for non-gradable adverb "aback"
  - `koreader-en-vi` `koreader-en-vi:ably:adverb:01` (`ably`, `adverb`): `ablier` — Adverb comparative -er/-est leak excluded for non-gradable adverb "ably"
  - `koreader-en-vi` `koreader-en-vi:ably:adverb:01` (`ably`, `adverb`): `abliest` — Adverb comparative -er/-est leak excluded for non-gradable adverb "ably"
  - `koreader-en-vi` `koreader-en-vi:about:adverb:01` (`about`, `adverb`): `abouter` — Adverb comparative -er/-est leak excluded for non-gradable adverb "about"
  - `koreader-en-vi` `koreader-en-vi:about:adverb:01` (`about`, `adverb`): `aboutest` — Adverb comparative -er/-est leak excluded for non-gradable adverb "about"
  - `koreader-en-vi` `koreader-en-vi:accidentally:adverb:01` (`accidentally`, `adverb`): `accidentallier` — Adverb comparative -er/-est leak excluded for non-gradable adverb "accidentally"
  - `koreader-en-vi` `koreader-en-vi:accidentally:adverb:01` (`accidentally`, `adverb`): `accidentalliest` — Adverb comparative -er/-est leak excluded for non-gradable adverb "accidentally"
  - `koreader-en-vi` `koreader-en-vi:actually:adverb:01` (`actually`, `adverb`): `actuallier` — Adverb comparative -er/-est leak excluded for non-gradable adverb "actually"
  - `koreader-en-vi` `koreader-en-vi:actually:adverb:01` (`actually`, `adverb`): `actualliest` — Adverb comparative -er/-est leak excluded for non-gradable adverb "actually"
