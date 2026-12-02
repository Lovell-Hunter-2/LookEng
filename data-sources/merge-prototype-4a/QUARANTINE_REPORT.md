# Phase 4A Quarantine Report — LookEng Merge Prototype

Every quarantined record or inflection form is preserved verbatim in `quarantined-records.jsonl` (never silently dropped).

## 1. Quarantine Totals by Rule Code

| Rule Code | Scope | Count | Description |
|---|---|---:|---|
| `KOR-03_BRAILLE_VARIANT_EXCLUDED` | `inflection` | `2` | Braille Unicode characters (`U+2800–U+28FF`, e.g. `⠠⠝`, `⠰⠎`) excluded from lexical inflections |
| `SKY-03_EMPTY_OR_CORRUPTED_MEANING` | `record` | `3` | Corrupted OCR/wiki markup (`[[oành[stu:p]]]`, `[[thộng[...]]]`) or empty cross-ref after stripping markup (`Xem [[|]]`) |
| `THI-03_ADV_INFLECTION_LEAK` | `inflection` | `605` | `LemmInflect` / `.syn` comparative `-er`/`-est` emitted on non-gradable adverbs (`ad->adder`, `aft->after`, `by->bier`, `fore->forest`, `ad->ader/adest`) |

## 2. Representative Quarantined Samples

### `KOR-03_BRAILLE_VARIANT_EXCLUDED` (`2` total)
  - `koreader-en-vi` `koreader-en-vi:ation:suffix:01` (`-ation`, `suffix`): `⠠⠝` — Braille Unicode variant excluded from lookup inflections
  - `koreader-en-vi` `koreader-en-vi:ness:suffix:01` (`-ness`, `suffix`): `⠰⠎` — Braille Unicode variant excluded from lookup inflections
### `SKY-03_EMPTY_OR_CORRUPTED_MEANING` (`3` total)
  - `skypediacode-en-vi` `skypedia-en-vi:story-teller:noun:03` (`story-teller`, `noun`): `Ghuậy ngốc [[oành[stu:p]]].` — Corrupted wiki/OCR markup or empty cross-reference after markup stripping
  - `skypediacode-en-vi` `skypedia-en-vi:understrapper:noun:01` (`understrapper`, `noun`): `Kuồm [[thộng['ʌndə'strɑ:təm]]].` — Corrupted wiki/OCR markup or empty cross-reference after markup stripping
  - `skypediacode-en-vi` `skypedia-en-vi:vide:verb:01` (`vide`, `verb`): `Xem [[|]]` — Corrupted wiki/OCR markup or empty cross-reference after markup stripping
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
