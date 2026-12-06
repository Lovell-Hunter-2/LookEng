#!/usr/bin/env python3
"""
LookEng Phase 6D.6 — Public Offline Pack Rebuild & License Eligibility Gate
============================================================================
Streams the verified Phase 6D.5 integrated core dataset
(`data-sources/offline-dictionary-personal-6d5/packages/`) through a strict
public-redistribution license gate, cleanly separates held / unverified
records (`skypediacode-en-vi` personal-override and `leipzig-glossing-rules`
without verified public redistribution license), and rebuilds:
  - Prefix-sharded `entries/` & `inflections/` + `shard-manifest.json`
  - 5-pack disjoint bundles under `packs/` + `packs-manifest.json`
  - Full license eligibility, integrity SHA-256, and polysemy/domain audits

Staging Output:
  data-sources/offline-dictionary-public-6d6/

Strict Guarantees:
  - Never modifies `public/dict-pack/`, `data-sources/offline-dictionary-personal-6d5/`,
    `data-sources/backups/public-dict-pack-6c/`, `LookEngOfflineDictDB`, or `TraTuDB`.
  - Enforces public-redistribution license verification before writing any pack.
  - Zero `skypediacode-en-vi`, zero `leipzig-glossing-rules`, and zero prohibited
    HOLD/CONDITIONAL records in any output shard or manifest.
  - Streaming + atomic checkpoints with `--resume` support.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import math
import os
import re
import shutil
import sys
import tempfile
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_offline_packs as bop  # noqa: E402
import merge_prototype as mp  # noqa: E402
import promote_skypedia_personal as psp  # noqa: E402

ROOT = mp.ROOT
DATA_SOURCES = mp.DATA_SOURCES
SRC_6D5_PKG_DIR = DATA_SOURCES / "offline-dictionary-personal-6d5" / "packages"

OUT_ROOT = DATA_SOURCES / "offline-dictionary-public-6d6"
OUT_PKG_DIR = OUT_ROOT / "packages"
OUT_PACKS_DIR = OUT_PKG_DIR / "packs"
OUT_HELD_DIR = OUT_ROOT / "held-back"
OUT_AUDIT_DIR = OUT_ROOT / "audit"
OUT_CHECKPOINTS_DIR = OUT_ROOT / "checkpoints"

DATASET_VERSION = "6D6.1.0-public-domain-integrated"
PACK_VERSION = "6D6.1.0"
SHARD_SCHEMA_VERSION = "lookeng-offline-pack-4b0.v1"
PACKS_SCHEMA_VERSION = "lookeng-offline-packs-4b3b.v1"
IDB_HEADROOM_MULTIPLIER = 1.5

HELD_REPOS = frozenset({"skypediacode-en-vi", "leipzig-glossing-rules"})
PROHIBITED_SOURCE_RE = re.compile(
    r"(?:microsoft|sil-glossary|silva-rhetoricae|news-manual|wipo-pearl|fasb-ifrs|oecd-glossary)",
    re.IGNORECASE,
)

EXCLUDED_SOURCES_MANIFEST = [
    "skypediacode-en-vi",
    "leipzig-glossing-rules",
    "microsoft",
    "microsoft-terminology",
    "microsoft-terminology-pilot-ref",
    "sil-glossary",
    "silva-rhetoricae",
    "news-manual",
    "wipo-pearl",
    "fasb-ifrs-taxonomy",
    "oecd-glossary",
]

# Verified public-redistribution-compatible source metadata (matches src/services/offlineDictionary/multiSourceMerge.ts & lookupAdapter.ts)
PUBLIC_SOURCE_ATTRIBUTION: dict[str, dict[str, str]] = {
    "thichhoc-dict": {
        "name": "Thichhoc Dictionary",
        "repo": "thichhoc-dict",
        "url": "https://github.com/thichhoc-org/thichhoc-dict",
        "license": "CC BY-SA 4.0",
    },
    "koreader-en-vi": {
        "name": "KOReader English–Vietnamese",
        "repo": "koreader-en-vi",
        "url": "https://github.com/DanielGregorini/koreader-dicts",
        "license": "CC BY-SA 4.0",
    },
    "englishcue": {
        "name": "EnglishCue Datasets (CC BY 4.0)",
        "repo": "englishcue",
        "url": "https://englishcue.app/datasets",
        "license": "CC BY 4.0",
    },
    "open-english-wordnet": {
        "name": "Open English WordNet 2025+ (CC BY 4.0)",
        "repo": "open-english-wordnet",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "slanglane": {
        "name": "SlangLane Summary Dataset (CC BY 4.0)",
        "repo": "slanglane",
        "url": "https://slanglane.com/data",
        "license": "CC BY 4.0",
    },
    "cftc-glossary": {
        "name": "CFTC Glossary",
        "repo": "cftc-glossary",
        "url": "https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm",
        "license": "US Government Public Domain",
    },
    "cncf-glossary": {
        "name": "CNCF Cloud Native Glossary",
        "repo": "cncf-glossary",
        "url": "https://glossary.cncf.io/",
        "license": "CC BY 4.0",
    },
    "cncf-glossary-vi": {
        "name": "CNCF Glossary (Vietnamese)",
        "repo": "cncf-glossary-vi",
        "url": "https://glossary.cncf.io/vi/",
        "license": "CC BY 4.0",
    },
    "codata-casrai-rdm": {
        "name": "CODATA CASRAI RDM Terminology",
        "repo": "codata-casrai-rdm",
        "url": "https://codata.org",
        "license": "CC BY 4.0 / CC0 1.0",
    },
    "eurovoc-econ-biz-fin": {
        "name": "EuroVoc (Economics & Finance)",
        "repo": "eurovoc-econ-biz-fin",
        "url": "http://eurovoc.europa.eu",
        "license": "CC BY 4.0",
    },
    "eurovoc-media-academic": {
        "name": "EuroVoc (Media & Academic)",
        "repo": "eurovoc-media-academic",
        "url": "http://eurovoc.europa.eu",
        "license": "CC BY 4.0",
    },
    "eurovoc-mkt-law": {
        "name": "EuroVoc (Marketing & Law)",
        "repo": "eurovoc-mkt-law",
        "url": "http://eurovoc.europa.eu",
        "license": "CC BY 4.0",
    },
    "google-ml-glossary": {
        "name": "Google Machine Learning Glossary",
        "repo": "google-ml-glossary",
        "url": "https://developers.google.com/machine-learning/glossary",
        "license": "CC BY 4.0",
    },
    "iupac-goldbook-skos": {
        "name": "IUPAC Gold Book",
        "repo": "iupac-goldbook-skos",
        "url": "https://goldbook.iupac.org/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-academic": {
        "name": "Wiktionary / Kaikki (Academic)",
        "repo": "kaikki-en-academic",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-business-econ": {
        "name": "Wiktionary / Kaikki (Business & Econ)",
        "repo": "kaikki-en-business-econ",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-finance-banking": {
        "name": "Wiktionary / Kaikki (Finance & Banking)",
        "repo": "kaikki-en-finance-banking",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-journalism-media": {
        "name": "Wiktionary / Kaikki (Journalism & Media)",
        "repo": "kaikki-en-journalism-media",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-law": {
        "name": "Wiktionary / Kaikki (Law)",
        "repo": "kaikki-en-law",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-linguistics": {
        "name": "Wiktionary / Kaikki (Linguistics)",
        "repo": "kaikki-en-linguistics",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-literature": {
        "name": "Wiktionary / Kaikki (Literature)",
        "repo": "kaikki-en-literature",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-marketing-ecom": {
        "name": "Wiktionary / Kaikki (Marketing & E-commerce)",
        "repo": "kaikki-en-marketing-ecom",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-science-edu": {
        "name": "Wiktionary / Kaikki (Science & Education)",
        "repo": "kaikki-en-science-edu",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-en-tech-it": {
        "name": "Wiktionary / Kaikki (Tech & IT)",
        "repo": "kaikki-en-tech-it",
        "url": "https://kaikki.org/dictionary/English/",
        "license": "CC BY-SA 4.0",
    },
    "kaikki-vi-wiktionary": {
        "name": "Wiktionary / Kaikki (Vietnamese)",
        "repo": "kaikki-vi-wiktionary",
        "url": "https://kaikki.org/dictionary/Vietnamese/",
        "license": "CC BY-SA 4.0",
    },
    "kubernetes-glossary-vi": {
        "name": "Kubernetes Glossary (Vietnamese)",
        "repo": "kubernetes-glossary-vi",
        "url": "https://kubernetes.io/vi/docs/reference/glossary/",
        "license": "CC BY 4.0",
    },
    "lookeng-6d4-context-llm": {
        "name": "LookEng Domain EN–VI (Phase 6D.4)",
        "repo": "lookeng-6d4-context-llm",
        "url": "https://lookeng.local/domain-bilingual-6d4",
        "license": "CC BY-SA 4.0",
    },
    "mdn-web-docs-glossary": {
        "name": "MDN Web Docs Glossary",
        "repo": "mdn-web-docs-glossary",
        "url": "https://developer.mozilla.org/en-US/docs/Glossary",
        "license": "CC BY-SA 2.5",
    },
    "nist-csrc-glossary": {
        "name": "NIST CSRC Glossary",
        "repo": "nist-csrc-glossary",
        "url": "https://csrc.nist.gov/glossary",
        "license": "Public Domain (U.S. Government / NIST)",
    },
    "oewn-2025-domain-filtered": {
        "name": "OEWN 2025 Domain Subset",
        "repo": "oewn-2025-domain-filtered",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "oewn-2025-journalism-media": {
        "name": "OEWN 2025 Journalism & Media",
        "repo": "oewn-2025-journalism-media",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "oewn-2025-linguistics": {
        "name": "OEWN 2025 Linguistics",
        "repo": "oewn-2025-linguistics",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "oewn-2025-literary-terms": {
        "name": "OEWN 2025 Literary Terms",
        "repo": "oewn-2025-literary-terms",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "oewn-2025-literary-vocab": {
        "name": "OEWN 2025 Literary Vocabulary",
        "repo": "oewn-2025-literary-vocab",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "oewn-academic-awl-filtered": {
        "name": "OEWN 2025 Academic Word List Subset",
        "repo": "oewn-academic-awl-filtered",
        "url": "https://en-word.net",
        "license": "CC BY 4.0",
    },
    "schema-org-marketing": {
        "name": "Schema.org (Marketing)",
        "repo": "schema-org-marketing",
        "url": "https://schema.org",
        "license": "CC BY-SA 3.0",
    },
    "schema-org-media": {
        "name": "Schema.org (Media)",
        "repo": "schema-org-media",
        "url": "https://schema.org",
        "license": "CC BY-SA 3.0",
    },
    "sec-investor-glossary": {
        "name": "SEC Investor.gov Glossary",
        "repo": "sec-investor-glossary",
        "url": "https://www.investor.gov/introduction-investing/investing-basics/glossary",
        "license": "US Government Public Domain",
    },
    "uscourts-glossary": {
        "name": "U.S. Courts Legal Glossary",
        "repo": "uscourts-glossary",
        "url": "https://www.uscourts.gov/glossary",
        "license": "US Government Public Domain",
    },
    "wikipedia-wikidata-en-vi": {
        "name": "Wikipedia / Wikidata EN–VI",
        "repo": "wikipedia-wikidata-en-vi",
        "url": "https://www.wikidata.org",
        "license": "CC0 1.0 / CC BY-SA 4.0",
    },
    "wiktionary-wikipedia-business": {
        "name": "Wiktionary / Wikipedia (Business)",
        "repo": "wiktionary-wikipedia-business",
        "url": "https://en.wiktionary.org",
        "license": "CC BY-SA 4.0",
    },
    "wiktionary-wikipedia-ling-lit": {
        "name": "Wiktionary / Wikipedia (Linguistics & Literature)",
        "repo": "wiktionary-wikipedia-ling-lit",
        "url": "https://en.wiktionary.org",
        "license": "CC BY-SA 4.0",
    },
    "wiktionary-wikipedia-marketing": {
        "name": "Wiktionary / Wikipedia (Marketing)",
        "repo": "wiktionary-wikipedia-marketing",
        "url": "https://en.wiktionary.org",
        "license": "CC BY-SA 4.0",
    },
    "wiktionary-wikipedia-media-acad": {
        "name": "Wiktionary / Wikipedia (Media & Academic)",
        "repo": "wiktionary-wikipedia-media-acad",
        "url": "https://en.wiktionary.org",
        "license": "CC BY-SA 4.0",
    },
}

POLYSEMY_WATCH_WORDS = [
    "equity",
    "bond",
    "token",
    "model",
    "instrument",
    "container",
    "algorithm",
    "syntax",
    "margin",
    "class",
    "thread",
]


def nfc(text: str) -> str:
    return unicodedata.normalize("NFC", text)


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(dir=str(path.parent), prefix=f".tmp_{path.name}_")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp_name, path)
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def atomic_write_json(path: Path, payload: Any) -> None:
    atomic_write_bytes(path, (json.dumps(payload, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))


def fmt_vi_num(n: int) -> str:
    return f"{n:,}".replace(",", ".")


def check_repo_not_prohibited(repo: Any, context: str) -> None:
    if isinstance(repo, str) and PROHIBITED_SOURCE_RE.search(repo):
        raise RuntimeError(f"Prohibited CONDITIONAL/HOLD source {repo!r} detected in {context}")


def is_repo_public_eligible(repo: Any) -> bool:
    return isinstance(repo, str) and repo in PUBLIC_SOURCE_ATTRIBUTION


def assert_entry_strictly_public(entry: dict[str, Any]) -> None:
    if entry.get("ownerPrivateUseOverride") is not None:
        raise RuntimeError(f"ownerPrivateUseOverride leaked on public entry {entry.get('id')}")
    if entry.get("containsUnresolvedProvenance") is True:
        raise RuntimeError(f"containsUnresolvedProvenance leaked on public entry {entry.get('id')}")
    for st in entry.get("legalHoldStatuses", []):
        if st != "cc_by_sa_4_0_compatible":
            raise RuntimeError(f"Non-public legalHoldStatus {st!r} leaked on {entry.get('id')}")
    for r in entry.get("sourceRefs", []):
        repo = r.get("sourceRepo")
        check_repo_not_prohibited(repo, entry["id"])
        if repo in HELD_REPOS or r.get("legalHoldStatus") == "hold_unresolved_license":
            raise RuntimeError(f"Held entry sourceRef {repo!r} leaked on {entry.get('id')}")
        if not is_repo_public_eligible(repo):
            raise RuntimeError(f"Unrecognized sourceRef repo {repo!r} on {entry.get('id')}")
    for p in entry.get("pronunciations", []):
        for sr in p.get("sourceRepos", []):
            if sr in HELD_REPOS:
                raise RuntimeError(f"Held pronunciation sourceRepo {sr!r} leaked on {entry.get('id')}")
    for s in entry.get("senses", []):
        for r in s.get("sourceRefs", []):
            repo = r.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or r.get("legalHoldStatus") == "hold_unresolved_license":
                raise RuntimeError(f"Held sense sourceRef {repo!r} leaked on {s.get('id')}")
            if not is_repo_public_eligible(repo):
                raise RuntimeError(f"Unrecognized sense sourceRef repo {repo!r} on {s.get('id')}")
        for vm in s.get("vietnameseMeanings", []):
            repo = vm.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or not is_repo_public_eligible(repo):
                raise RuntimeError(f"Held/unrecognized vm sourceRepo {repo!r} leaked on {s.get('id')}")
        for ed in s.get("englishDefinitions", []):
            repo = ed.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or not is_repo_public_eligible(repo):
                raise RuntimeError(f"Held/unrecognized ed sourceRepo {repo!r} leaked on {s.get('id')}")
        for cp in s.get("confidenceProvenance", []):
            repo = cp.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or not is_repo_public_eligible(repo):
                raise RuntimeError(f"Held/unrecognized cp sourceRepo {repo!r} leaked on {s.get('id')}")
        for ex in s.get("examples", []):
            repo = ex.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or not is_repo_public_eligible(repo):
                raise RuntimeError(f"Held/unrecognized example sourceRepo {repo!r} leaked on {s.get('id')}")
        tp = s.get("translationProvenance")
        if isinstance(tp, dict) and tp.get("sourceRepo"):
            repo = tp.get("sourceRepo")
            check_repo_not_prohibited(repo, s["id"])
            if repo in HELD_REPOS or not is_repo_public_eligible(repo):
                raise RuntimeError(f"Held/unrecognized translationProvenance repo {repo!r} leaked on {s.get('id')}")


def sanitize_sense_for_public(
    sense: dict[str, Any], counters: Counter[str]
) -> dict[str, Any] | None:
    s = dict(sense)
    orig_refs = list(s.get("sourceRefs", []))
    for r in orig_refs:
        check_repo_not_prohibited(r.get("sourceRepo"), s.get("id", "sense"))

    held_refs = [
        r for r in orig_refs if r.get("sourceRepo") in HELD_REPOS or r.get("legalHoldStatus") == "hold_unresolved_license"
    ]
    kept_refs = [
        r for r in orig_refs if r.get("sourceRepo") not in HELD_REPOS and r.get("legalHoldStatus") != "hold_unresolved_license"
    ]

    if not kept_refs:
        # Purely held sense (Core skypediacode-en-vi or leipzig-glossing-rules)
        held_repos = {r.get("sourceRepo") for r in held_refs}
        if "skypediacode-en-vi" in held_repos:
            counters["quarantined_senses_skypedia_core"] += 1
        elif "leipzig-glossing-rules" in held_repos:
            counters["quarantined_senses_leipzig"] += 1
        else:
            counters["quarantined_senses_other_hold"] += 1
        return None

    # Check if translationProvenance relied on skypediacode-en-vi (e.g., skypedia_multiword_pos)
    tp = s.get("translationProvenance")
    had_skypedia_tp = isinstance(tp, dict) and (
        tp.get("sourceRepo") in HELD_REPOS or tp.get("sourceType") == "skypedia_multiword_pos"
    )
    if had_skypedia_tp:
        counters["stripped_skypedia_multiword_pos_glosses"] += 1
    elif held_refs:
        counters["cleaned_shared_core_skypedia_senses"] += 1

    # Filter nested provenance / gloss / example lists
    kept_vms = [
        vm
        for vm in s.get("vietnameseMeanings", [])
        if vm.get("sourceRepo") not in HELD_REPOS and is_repo_public_eligible(vm.get("sourceRepo"))
    ]
    if had_skypedia_tp:
        kept_vms = [vm for vm in kept_vms if vm.get("sourceRepo") != "skypediacode-en-vi"]

    kept_eds = [
        ed
        for ed in s.get("englishDefinitions", [])
        if ed.get("sourceRepo") not in HELD_REPOS and is_repo_public_eligible(ed.get("sourceRepo"))
    ]
    kept_cps = [
        cp
        for cp in s.get("confidenceProvenance", [])
        if cp.get("sourceRepo") not in HELD_REPOS and is_repo_public_eligible(cp.get("sourceRepo"))
    ]
    kept_exs = [
        ex
        for ex in s.get("examples", [])
        if ex.get("sourceRepo") not in HELD_REPOS and is_repo_public_eligible(ex.get("sourceRepo"))
    ]

    s["sourceRefs"] = [
        {**r, "legalHoldStatus": "cc_by_sa_4_0_compatible"} for r in kept_refs
    ]
    s["vietnameseMeanings"] = kept_vms
    s["englishDefinitions"] = kept_eds
    s["confidenceProvenance"] = kept_cps
    s["examples"] = kept_exs
    s["agreementCount"] = max(1, len({r["sourceRepo"] for r in kept_refs}))

    if had_skypedia_tp:
        s.pop("translationProvenance", None)
        s["vietnameseMeanings"] = []
        s["meaningVi"] = ""
        s["isPendingTranslation"] = True
        s["translationStatus"] = "PENDING"
    elif held_refs or len(kept_vms) != len(sense.get("vietnameseMeanings", [])):
        if kept_vms:
            primary_vm = next((vm for vm in kept_vms if vm.get("isPrimary")), kept_vms[0])
            s["meaningVi"] = primary_vm.get("text") or s.get("meaningVi") or ""
        else:
            s["meaningVi"] = ""
            if s.get("definitionEn"):
                s["isPendingTranslation"] = True
                if s.get("translationStatus"):
                    s["translationStatus"] = "PENDING"

    def_en = (s.get("definitionEn") or "").strip()
    meaning_vi = (s.get("meaningVi") or "").strip()
    if not def_en and not meaning_vi:
        counters["quarantined_empty_after_strip"] += 1
        return None

    return s


def sanitize_pronunciations_for_public(
    prons: list[dict[str, Any]], counters: Counter[str]
) -> list[dict[str, Any]]:
    cleaned: list[dict[str, Any]] = []
    for p in prons:
        repos = p.get("sourceRepos", [])
        if not any(r in HELD_REPOS for r in repos):
            cleaned.append(p)
            continue
        rem_repos = [r for r in repos if r not in HELD_REPOS]
        if not rem_repos:
            counters["stripped_held_pronunciations"] += 1
            continue
        p_copy = dict(p)
        p_copy["sourceRepos"] = rem_repos
        p_copy["sourceRecordIds"] = [
            rid for rid in p.get("sourceRecordIds", []) if not str(rid).startswith("skypedia-")
        ]
        cleaned.append(p_copy)
        counters["cleaned_shared_pronunciations"] += 1
    return cleaned


def sanitize_entry_for_public(
    entry: dict[str, Any], counters: Counter[str]
) -> tuple[dict[str, Any] | None, str | None]:
    # Check prohibited sources before any modification
    for r in entry.get("sourceRefs", []):
        check_repo_not_prohibited(r.get("sourceRepo"), entry["id"])

    orig_entry_repos = {r.get("sourceRepo") for r in entry.get("sourceRefs", [])}

    clean_senses: list[dict[str, Any]] = []
    for s in entry.get("senses", []):
        cs = sanitize_sense_for_public(s, counters)
        if cs is not None:
            clean_senses.append(cs)

    if not clean_senses:
        if "skypediacode-en-vi" in orig_entry_repos:
            counters["quarantined_entries_skypedia_only"] += 1
            return None, "skypediacode-en-vi"
        if "leipzig-glossing-rules" in orig_entry_repos:
            counters["quarantined_entries_leipzig_only"] += 1
            return None, "leipzig-glossing-rules"
        counters["quarantined_entries_other_hold"] += 1
        return None, "unresolved_hold"

    e = dict(entry)
    had_held = bool(orig_entry_repos & HELD_REPOS) or bool(e.get("ownerPrivateUseOverride")) or bool(e.get("containsUnresolvedProvenance"))

    clean_entry_refs = [
        {**r, "legalHoldStatus": "cc_by_sa_4_0_compatible"}
        for r in e.get("sourceRefs", [])
        if r.get("sourceRepo") not in HELD_REPOS and r.get("legalHoldStatus") != "hold_unresolved_license"
    ]
    if not clean_entry_refs:
        # Rebuild from kept sense sourceRefs cleanly
        seen_rk: set[tuple[str, str]] = set()
        for cs in clean_senses:
            for r in cs.get("sourceRefs", []):
                rk = (r.get("sourceRepo", ""), r.get("sourceRecordId", ""))
                if rk not in seen_rk:
                    seen_rk.add(rk)
                    clean_entry_refs.append(r)

    e["senses"] = clean_senses
    e["sourceRefs"] = clean_entry_refs
    e["pronunciations"] = sanitize_pronunciations_for_public(e.get("pronunciations", []), counters)
    e.pop("ownerPrivateUseOverride", None)
    e["containsUnresolvedProvenance"] = False
    e["legalHoldStatuses"] = ["cc_by_sa_4_0_compatible"]

    if had_held:
        counters["cleaned_mixed_entries_kept"] += 1
    else:
        counters["unchanged_public_entries_kept"] += 1

    assert_entry_strictly_public(e)
    return e, None


def run_stage1_license_filter(resume: bool = False) -> dict[str, Any]:
    state_path = OUT_CHECKPOINTS_DIR / "stage1_filtered_state.json"
    filt_entries_path = OUT_CHECKPOINTS_DIR / "filtered_entries.jsonl.gz"
    filt_infls_path = OUT_CHECKPOINTS_DIR / "filtered_inflections.jsonl.gz"
    held_entries_path = OUT_HELD_DIR / "held_entries.jsonl.gz"
    held_infls_path = OUT_HELD_DIR / "held_inflections.jsonl.gz"

    if (
        resume
        and state_path.exists()
        and filt_entries_path.exists()
        and filt_infls_path.exists()
        and held_entries_path.exists()
        and held_infls_path.exists()
    ):
        state = json.loads(state_path.read_text(encoding="utf-8"))
        if state.get("completed"):
            print("Phase 6D.6 Stage 1: Resuming verified license-filtered checkpoint...")
            return state

    print("Phase 6D.6 Stage 1: Verifying 6D.5 input shards and running Public License Eligibility Gate...")
    src_manifest_path = SRC_6D5_PKG_DIR / "shard-manifest.json"
    if not src_manifest_path.exists():
        raise FileNotFoundError(f"Missing Phase 6D.5 shard-manifest.json: {src_manifest_path}")
    src_manifest = json.loads(src_manifest_path.read_text(encoding="utf-8"))
    if src_manifest.get("datasetVersion") != "6D5.1.0-personal-domain-integrated":
        raise RuntimeError(f"Unexpected 6D.5 datasetVersion: {src_manifest.get('datasetVersion')}")

    OUT_CHECKPOINTS_DIR.mkdir(parents=True, exist_ok=True)
    OUT_HELD_DIR.mkdir(parents=True, exist_ok=True)

    counters: Counter[str] = Counter()
    kept_entry_ids: set[str] = set()
    kept_sense_count = 0
    kept_domain_senses = 0
    kept_domain_status_counts: Counter[str] = Counter()
    kept_domain_per_domain: Counter[str] = Counter()
    kept_repos: Counter[str] = Counter()
    held_repos_summary: Counter[str] = Counter()
    input_entries_total = 0
    input_senses_total = 0
    input_inflections_total = 0

    tmp_filt_e = OUT_CHECKPOINTS_DIR / ".tmp_filtered_entries.jsonl.gz"
    tmp_held_e = OUT_HELD_DIR / ".tmp_held_entries.jsonl.gz"

    with (
        gzip.open(tmp_filt_e, "wt", encoding="utf-8", compresslevel=6) as fe_out,
        gzip.open(tmp_held_e, "wt", encoding="utf-8", compresslevel=6) as he_out,
    ):
        for sh in src_manifest["entryShards"]:
            sh_path = SRC_6D5_PKG_DIR / sh["relativePath"]
            gz_bytes = sh_path.read_bytes()
            if len(gz_bytes) != sh["gzipBytes"] or sha256_bytes(gz_bytes) != sh["gzipSha256"]:
                raise RuntimeError(f"6D.5 input entry shard checksum mismatch: {sh['shardId']}")
            raw_bytes = gzip.decompress(gz_bytes)
            if len(raw_bytes) != sh["uncompressedBytes"] or sha256_bytes(raw_bytes) != sh["uncompressedSha256"]:
                raise RuntimeError(f"6D.5 input entry shard uncompressed mismatch: {sh['shardId']}")

            for line in raw_bytes.decode("utf-8").splitlines():
                if not line.strip():
                    continue
                input_entries_total += 1
                obj = json.loads(line)
                input_senses_total += len(obj.get("senses", []))
                clean_entry, held_reason = sanitize_entry_for_public(obj, counters)
                if clean_entry is None:
                    held_repos_summary[held_reason or "unknown"] += 1
                    he_out.write(json.dumps({"heldReason": held_reason, "entry": obj}, ensure_ascii=False) + "\n")
                    continue

                eid = clean_entry["id"]
                if eid in kept_entry_ids:
                    raise RuntimeError(f"Duplicate kept entry id: {eid}")
                kept_entry_ids.add(eid)
                for r in clean_entry.get("sourceRefs", []):
                    kept_repos[r["sourceRepo"]] += 1
                for cs in clean_entry.get("senses", []):
                    kept_sense_count += 1
                    for sr in cs.get("sourceRefs", []):
                        kept_repos[sr["sourceRepo"]] += 1
                    dm = cs.get("domainMeta")
                    if isinstance(dm, dict) and dm.get("domainId"):
                        kept_domain_senses += 1
                        kept_domain_per_domain[str(dm["domainId"])] += 1
                        kept_domain_status_counts[str(cs.get("translationStatus") or "PENDING")] += 1

                fe_out.write(json.dumps(clean_entry, ensure_ascii=False) + "\n")

    os.replace(tmp_filt_e, filt_entries_path)
    os.replace(tmp_held_e, held_entries_path)

    kept_infl_count = 0
    held_infl_count = 0
    tmp_filt_i = OUT_CHECKPOINTS_DIR / ".tmp_filtered_inflections.jsonl.gz"
    tmp_held_i = OUT_HELD_DIR / ".tmp_held_inflections.jsonl.gz"

    with (
        gzip.open(tmp_filt_i, "wt", encoding="utf-8", compresslevel=6) as fi_out,
        gzip.open(tmp_held_i, "wt", encoding="utf-8", compresslevel=6) as hi_out,
    ):
        for sh in src_manifest["inflectionShards"]:
            sh_path = SRC_6D5_PKG_DIR / sh["relativePath"]
            gz_bytes = sh_path.read_bytes()
            if len(gz_bytes) != sh["gzipBytes"] or sha256_bytes(gz_bytes) != sh["gzipSha256"]:
                raise RuntimeError(f"6D.5 input inflection shard checksum mismatch: {sh['shardId']}")
            raw_bytes = gzip.decompress(gz_bytes)
            if len(raw_bytes) != sh["uncompressedBytes"] or sha256_bytes(raw_bytes) != sh["uncompressedSha256"]:
                raise RuntimeError(f"6D.5 input inflection shard uncompressed mismatch: {sh['shardId']}")

            for line in raw_bytes.decode("utf-8").splitlines():
                if not line.strip():
                    continue
                input_inflections_total += 1
                inf = json.loads(line)
                repo = inf.get("sourceRepo")
                check_repo_not_prohibited(repo, inf.get("id", "infl"))
                if repo in HELD_REPOS or inf.get("legalHoldStatus") == "hold_unresolved_license":
                    counters["quarantined_inflections_held_source"] += 1
                    held_infl_count += 1
                    hi_out.write(json.dumps({"heldReason": f"held_source:{repo}", "inflection": inf}, ensure_ascii=False) + "\n")
                    continue
                if inf["canonicalEntryId"] not in kept_entry_ids:
                    counters["quarantined_inflections_for_held_entry"] += 1
                    held_infl_count += 1
                    hi_out.write(json.dumps({"heldReason": "target_entry_quarantined", "inflection": inf}, ensure_ascii=False) + "\n")
                    continue
                if not is_repo_public_eligible(repo):
                    raise RuntimeError(f"Unrecognized inflection sourceRepo {repo!r} on {inf.get('id')}")
                kept_repos[repo] += 1
                kept_infl_count += 1
                fi_out.write(json.dumps(inf, ensure_ascii=False) + "\n")

    os.replace(tmp_filt_i, filt_infls_path)
    os.replace(tmp_held_i, held_infls_path)

    state = {
        "completed": True,
        "inputDatasetVersion": src_manifest["datasetVersion"],
        "inputTotals": {
            "entries": input_entries_total,
            "senses": input_senses_total,
            "inflections": input_inflections_total,
        },
        "keptTotals": {
            "entries": len(kept_entry_ids),
            "senses": kept_sense_count,
            "inflections": kept_infl_count,
            "domainSenses": kept_domain_senses,
            "domainStatusCounts": dict(kept_domain_status_counts),
            "domainPerDomainCounts": dict(sorted(kept_domain_per_domain.items())),
        },
        "heldBackCounts": {
            "entriesTotal": sum(held_repos_summary.values()),
            "entriesByReason": dict(held_repos_summary),
            "inflectionsTotal": held_infl_count,
            "counters": dict(counters),
        },
        "keptEligibleRepos": sorted(kept_repos.keys()),
    }
    atomic_write_json(state_path, state)
    print(
        f"  Stage 1 complete: kept {len(kept_entry_ids):,}/{input_entries_total:,} entries, "
        f"{kept_sense_count:,}/{input_senses_total:,} senses, "
        f"{kept_infl_count:,}/{input_inflections_total:,} inflections. "
        f"Held back {sum(held_repos_summary.values()):,} entries & {held_infl_count:,} inflections."
    )
    return state


def build_public_packs_and_shards(stage1_state: dict[str, Any]) -> dict[str, Any]:
    print("Phase 6D.6 Stage 2: Loading sanitized public entries & inflections for deterministic sharding...")
    filt_entries_path = OUT_CHECKPOINTS_DIR / "filtered_entries.jsonl.gz"
    filt_infls_path = OUT_CHECKPOINTS_DIR / "filtered_inflections.jsonl.gz"

    entries: list[dict[str, Any]] = []
    polysemy_watch_data: dict[str, list[dict[str, Any]]] = defaultdict(list)
    with gzip.open(filt_entries_path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            e = json.loads(line)
            entries.append(e)
            if e["normalizedHeadword"] in POLYSEMY_WATCH_WORDS:
                polysemy_watch_data[e["normalizedHeadword"]].append(e)

    inflections: list[dict[str, Any]] = []
    kept_entry_ids = {e["id"] for e in entries}
    with gzip.open(filt_infls_path, "rt", encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            inf = json.loads(line)
            if inf["canonicalEntryId"] not in kept_entry_ids:
                raise RuntimeError(f"Orphan inflection detected during Stage 2: {inf['id']}")
            inflections.append(inf)

    entries.sort(
        key=lambda e: (
            e["normalizedHeadword"],
            1 if e.get("partOfSpeech") == "proper_noun" else 0,
            e["headword"],
            e.get("partOfSpeech") or "",
            e["id"],
        )
    )
    inflections.sort(
        key=lambda x: (x["normalizedVariant"], x["canonicalEntryId"], x["sourceRepo"], x["id"])
    )

    total_entries = len(entries)
    total_senses = sum(len(e.get("senses", [])) for e in entries)
    total_inflections = len(inflections)

    for sub in ("entries", "inflections", "packs"):
        sub_dir = OUT_PKG_DIR / sub
        if sub_dir.exists():
            shutil.rmtree(sub_dir)
    OUT_PKG_DIR.mkdir(parents=True, exist_ok=True)
    OUT_AUDIT_DIR.mkdir(parents=True, exist_ok=True)

    entry_items = [(e["normalizedHeadword"], json.dumps(e, ensure_ascii=False) + "\n") for e in entries]
    infl_items = [(inf["normalizedVariant"], json.dumps(inf, ensure_ascii=False) + "\n") for inf in inflections]

    print("Phase 6D.6 Stage 2b: Building adaptive prefix shards (entries & inflections)...")
    entry_shards = psp.build_adaptive_shards_to_dir(
        entry_items,
        OUT_PKG_DIR / "entries",
        "entries",
        "",
        "entries",
        target_max_records=1600,
        allow_cross_letter_merge=False,
    )
    infl_shards = psp.build_adaptive_shards_to_dir(
        infl_items,
        OUT_PKG_DIR / "inflections",
        "inflections",
        "",
        "inflections",
        target_max_records=2200,
        allow_cross_letter_merge=False,
    )

    shard_manifest = {
        "schemaVersion": SHARD_SCHEMA_VERSION,
        "datasetVersion": DATASET_VERSION,
        "license": "CC BY-SA 4.0",
        "shardingStrategy": {
            "algorithm": "adaptive-lexicographic-prefix-bucketing",
            "entryTargetMaxRecords": 1600,
            "inflectionTargetMaxRecords": 2200,
            "compression": "gzip-level-9",
            "workboxPrecache": False,
        },
        "benchmarkSummary": {
            "entries": {
                "shardCount": len(entry_shards),
                "totalRecords": total_entries,
                "totalUncompressedBytes": sum(s["uncompressedBytes"] for s in entry_shards),
                "totalGzipBytes": sum(s["gzipBytes"] for s in entry_shards),
            },
            "inflections": {
                "shardCount": len(infl_shards),
                "totalRecords": total_inflections,
                "totalUncompressedBytes": sum(s["uncompressedBytes"] for s in infl_shards),
                "totalGzipBytes": sum(s["gzipBytes"] for s in infl_shards),
            },
        },
        "entryShards": entry_shards,
        "inflectionShards": infl_shards,
    }
    atomic_write_json(OUT_PKG_DIR / "shard-manifest.json", shard_manifest)

    print("Phase 6D.6 Stage 3: Building 5 disjoint content-type packs & packs-manifest.json...")
    seg_entries: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_infls: dict[str, list[tuple[str, str]]] = defaultdict(list)
    seg_senses: Counter[str] = Counter()
    seg_repos: dict[str, set[str]] = defaultdict(set)
    entry_to_seg: dict[str, str] = {}

    for e, (_, raw_line) in zip(entries, entry_items):
        eid = e["id"]
        norm = e["normalizedHeadword"]
        pos = e.get("partOfSpeech")
        tokens = [t for t in re.split(r"\s+", norm) if t]
        wc = len(tokens)

        if e.get("recordType") == "attribution_meta":
            seg = "core-single-word"
        elif pos == "phrase":
            seg = "expressions-koreader"
        elif wc == 1:
            seg = "core-single-word"
        elif (
            pos == "verb"
            and wc in (2, 3)
            and (tokens[-1] in bop.PARTICLES_BROAD or (wc == 3 and tokens[1] in bop.PARTICLES_BROAD))
        ):
            seg = "phrasal-verbs-open"
        else:
            seg = "extended-multiword"

        entry_to_seg[eid] = seg
        seg_entries[seg].append((norm, raw_line))
        seg_senses[seg] += len(e.get("senses", []))
        for ref in e.get("sourceRefs", []):
            repo = ref.get("sourceRepo")
            if repo in PUBLIC_SOURCE_ATTRIBUTION:
                seg_repos[seg].add(repo)
        for s in e.get("senses", []):
            for ref in s.get("sourceRefs", []):
                repo = ref.get("sourceRepo")
                if repo in PUBLIC_SOURCE_ATTRIBUTION:
                    seg_repos[seg].add(repo)
            for vm in s.get("vietnameseMeanings", []):
                repo = vm.get("sourceRepo")
                if repo in PUBLIC_SOURCE_ATTRIBUTION:
                    seg_repos[seg].add(repo)

    for inf, (_, raw_line) in zip(inflections, infl_items):
        seg = entry_to_seg[inf["canonicalEntryId"]]
        seg_infls[seg].append((inf["normalizedVariant"], raw_line))
        repo = inf.get("sourceRepo")
        if repo in PUBLIC_SOURCE_ATTRIBUTION:
            seg_repos[seg].add(repo)

    pack_configs = [
        {
            "packId": "core-single-word",
            "displayName": "Từ điển cốt lõi Anh–Việt (Từ đơn)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['core-single-word']))} mục từ đơn tiếng Anh "
                f"({fmt_vi_num(seg_senses['core-single-word'])} nghĩa, {fmt_vi_num(len(seg_infls['core-single-word']))} biến thể chia thì/số nhiều/viết tắt) "
                "tổng hợp từ nguồn mở CC BY-SA 4.0 / CC BY 4.0 (Thichhoc, KOReader EN–VI, EnglishCue, Open English WordNet 2025+, SlangLane) và nghĩa chuyên ngành."
            ),
            "classificationRule": "recordType === 'attribution_meta' || (wordCount === 1 && partOfSpeech !== 'phrase')",
            "classificationConfidence": "high",
            "recommendedDefault": True,
            "mergeSmall": False,
        },
        {
            "packId": "phrasal-verbs-open",
            "displayName": "Cụm động từ mở rộng (Phân loại quy tắc & EnglishCue)",
            "description": (
                f"{fmt_vi_num(len(seg_entries['phrasal-verbs-open']))} cụm động từ ứng viên "
                f"({fmt_vi_num(seg_senses['phrasal-verbs-open'])} nghĩa, {fmt_vi_num(len(seg_infls['phrasal-verbs-open']))} biến thể) "
                "tổng hợp từ nguồn mở CC BY-SA 4.0 / CC BY 4.0, EnglishCue và Open English WordNet 2025+."
            ),
            "classificationRule": "partOfSpeech === 'verb' && wordCount in [2,3] && hasBroadParticle(tokens)",
            "classificationConfidence": "heuristic_medium",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "expressions-koreader",
            "displayName": "Cụm giao tiếp, Tục ngữ, Tiếng lóng & Cụm theo chủ đề",
            "description": (
                f"{fmt_vi_num(len(seg_entries['expressions-koreader']))} mục từ gắn nhãn phrase "
                f"({fmt_vi_num(seg_senses['expressions-koreader'])} nghĩa) từ KOReader EN–VI (CC BY-SA 4.0), EnglishCue (CC BY 4.0), SlangLane (CC BY 4.0) và thuật ngữ mở."
            ),
            "classificationRule": "partOfSpeech === 'phrase'",
            "classificationConfidence": "native_pos_heterogeneous",
            "recommendedDefault": False,
            "mergeSmall": True,
        },
        {
            "packId": "extended-multiword",
            "displayName": "Từ ghép, Thành ngữ, Collocations & Chuyên ngành đa từ",
            "description": (
                f"{fmt_vi_num(len(seg_entries['extended-multiword']))} mục đa từ "
                f"({fmt_vi_num(seg_senses['extended-multiword'])} nghĩa, {fmt_vi_num(len(seg_infls['extended-multiword']))} biến thể) gồm danh từ ghép, thành ngữ, collocations EnglishCue, mạng nghĩa Open English WordNet 2025+, tiếng lóng SlangLane và thuật ngữ 10 lĩnh vực chuyên ngành."
            ),
            "classificationRule": "wordCount >= 2 && partOfSpeech !== 'phrase' && !in(phrasal-verbs-open)",
            "classificationConfidence": "high_mixed_domain",
            "recommendedDefault": False,
            "mergeSmall": False,
        },
    ]

    packs_out: list[dict[str, Any]] = []
    all_shard_ids_seen: set[str] = set()
    all_repos: set[str] = set()

    for cfg in pack_configs:
        pid = cfg["packId"]
        e_shards = psp.build_adaptive_shards_to_dir(
            seg_entries[pid],
            OUT_PACKS_DIR / pid / "entries",
            f"packs/{pid}/entries",
            f"{pid}:",
            "entries",
            target_max_records=1600,
            allow_cross_letter_merge=cfg["mergeSmall"],
            pack_id=pid,
        )
        i_shards = (
            psp.build_adaptive_shards_to_dir(
                seg_infls[pid],
                OUT_PACKS_DIR / pid / "inflections",
                f"packs/{pid}/inflections",
                f"{pid}:",
                "inflections",
                target_max_records=2200,
                allow_cross_letter_merge=cfg["mergeSmall"],
                pack_id=pid,
            )
            if seg_infls[pid]
            else []
        )
        shards = e_shards + i_shards
        for sh in shards:
            if sh["shardId"] in all_shard_ids_seen:
                raise RuntimeError(f"Duplicate pack shardId {sh['shardId']}")
            all_shard_ids_seen.add(sh["shardId"])

        raw_bytes_total = sum(sh["uncompressedBytes"] for sh in shards)
        gz_bytes_total = sum(sh["gzipBytes"] for sh in shards)
        idb_est = math.ceil(raw_bytes_total * IDB_HEADROOM_MULTIPLIER)
        repos = sorted(seg_repos[pid])
        all_repos.update(repos)

        pack_attribution = {
            "license": "CC BY-SA 4.0",
            "excludedSources": EXCLUDED_SOURCES_MANIFEST,
            "attributionNotice": (
                "Public redistribution-compatible build combining verified open-license sources "
                "(CC BY-SA 4.0 / CC BY 4.0 / CC BY-SA 3.0 / CC BY-SA 2.5 / CC0 1.0 / U.S. Gov Public Domain). "
                "Excludes skypediacode-en-vi (unresolved license hold), leipzig-glossing-rules (unverified redistribution license), "
                "and all CONDITIONAL/HOLD third-party terminology sets."
            ),
            "sources": [PUBLIC_SOURCE_ATTRIBUTION[r] for r in repos],
        }

        packs_out.append(
            {
                "packId": pid,
                "displayName": cfg["displayName"],
                "description": cfg["description"],
                "packKind": "base_segment",
                "classificationRule": cfg["classificationRule"],
                "classificationConfidence": cfg["classificationConfidence"],
                "recommendedDefault": cfg["recommendedDefault"],
                "datasetVersion": DATASET_VERSION,
                "packVersion": PACK_VERSION,
                "license": "CC BY-SA 4.0",
                "entryCount": len(seg_entries[pid]),
                "senseCount": seg_senses[pid],
                "inflectionCount": len(seg_infls[pid]),
                "requiredShardIds": [sh["shardId"] for sh in shards],
                "dependencies": [],
                "compressedSizeBytes": gz_bytes_total,
                "uncompressedSizeBytes": raw_bytes_total,
                "estimatedStorageSizeBytes": idb_est,
                "shardCount": len(shards),
                "sha256": sha256_bytes(json.dumps(shards, sort_keys=True).encode("utf-8")),
                "attribution": pack_attribution,
                "shards": shards,
            }
        )

    full_required_shards: list[str] = []
    for p in packs_out:
        full_required_shards.extend(p["requiredShardIds"])
    full_entry_count = sum(p["entryCount"] for p in packs_out)
    full_sense_count = sum(p["senseCount"] for p in packs_out)
    full_infl_count = sum(p["inflectionCount"] for p in packs_out)

    full_attribution = {
        "license": "CC BY-SA 4.0",
        "excludedSources": EXCLUDED_SOURCES_MANIFEST,
        "attributionNotice": (
            "Public redistribution-compatible build (Phase 6D.6) combining Clean Core "
            "(thichhoc-dict & koreader-en-vi, CC BY-SA 4.0), EnglishCue Datasets (CC BY 4.0, https://englishcue.app/datasets), "
            "Open English WordNet 2025+ (CC BY 4.0, https://en-word.net; derived from Princeton WordNet), "
            "SlangLane Summary Dataset (CC BY 4.0, https://slanglane.com/data), and 10 specialized domain dictionaries "
            "(Wiktionary/Kaikki CC BY-SA 4.0, IUPAC Gold Book CC BY-SA 4.0, CNCF/Kubernetes/EuroVoc/Google ML/CODATA CC BY 4.0, "
            "MDN CC BY-SA 2.5, Schema.org CC BY-SA 3.0, Wikipedia/Wikidata CC0/CC BY-SA 4.0, NIST/SEC/CFTC/USCourts Public Domain). "
            "Strictly excludes skypediacode-en-vi (private_personal_use_only / hold_unresolved_license), "
            "leipzig-glossing-rules (no explicit public redistribution license), and all prohibited HOLD/CONDITIONAL sources."
        ),
        "sources": [PUBLIC_SOURCE_ATTRIBUTION[r] for r in sorted(all_repos)],
    }

    full_pack = {
        "packId": "full-offline-dictionary",
        "displayName": "Toàn bộ từ điển offline Anh–Việt",
        "description": (
            f"Gói gộp toàn bộ {fmt_vi_num(full_entry_count)} mục từ, {fmt_vi_num(full_sense_count)} nghĩa "
            f"và {fmt_vi_num(full_infl_count)} biến thể từ bộ từ điển mở phổ thông và 10 lĩnh vực chuyên ngành "
            "(đã kiểm định giấy phép phân phối công khai, không lưu trùng lặp)."
        ),
        "packKind": "composite_bundle",
        "classificationRule": "union(core-single-word, phrasal-verbs-open, expressions-koreader, extended-multiword)",
        "classificationConfidence": "exact_clean_core_union",
        "recommendedDefault": False,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "license": "CC BY-SA 4.0",
        "entryCount": full_entry_count,
        "senseCount": full_sense_count,
        "inflectionCount": full_infl_count,
        "requiredShardIds": full_required_shards,
        "dependencies": [p["packId"] for p in packs_out],
        "compressedSizeBytes": sum(p["compressedSizeBytes"] for p in packs_out),
        "uncompressedSizeBytes": sum(p["uncompressedSizeBytes"] for p in packs_out),
        "estimatedStorageSizeBytes": sum(p["estimatedStorageSizeBytes"] for p in packs_out),
        "shardCount": len(full_required_shards),
        "sha256": sha256_bytes(json.dumps([p["sha256"] for p in packs_out], sort_keys=True).encode("utf-8")),
        "attribution": full_attribution,
        "shards": [],
    }
    packs_out.append(full_pack)

    final_packs_manifest = {
        "schemaVersion": PACKS_SCHEMA_VERSION,
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "license": "CC BY-SA 4.0",
        "activePayloadFormat": "canonical_entry_jsonl_gz",
        "attribution": full_attribution,
        "sizeEstimationMethodology": {
            "compressedSizeBytes": "Exact byte sum of generated gzip (level=9, mtime=0) shard files in packages/packs/",
            "uncompressedSizeBytes": "Exact UTF-8 JSONL uncompressed byte sum verified against uncompressedSha256",
            "estimatedStorageSizeBytes": "Math.ceil(uncompressedSizeBytes * 1.5) matching IMPORT_HEADROOM_MULTIPLIER in src/services/offlineDictionary/engine.ts",
        },
        "packs": packs_out,
        "deferredCategories": [
            {
                "categoryId": "idioms",
                "proposedName": "Idioms (Thành ngữ)",
                "status": "enriched_in_extended_multiword_and_bundle",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'idiom'; thành ngữ mở và 255 thành ngữ EnglishCue (CC BY 4.0) đã được gộp vào gói mở rộng đa từ và lớp tra cứu thông minh của app.",
                "futureRequirement": "Giữ cấu trúc 5 gói ổn định; có thể tách gói thành ngữ riêng nếu chuẩn hóa toàn bộ POS.",
            },
            {
                "categoryId": "collocations",
                "proposedName": "Collocations (Cụm từ cố định)",
                "status": "enriched_in_extended_multiword_and_bundle",
                "cleanCoreTaggedCount": 0,
                "reason": "Clean-core không có nhãn POS 'collocation'; 429 collocations EnglishCue (CC BY 4.0) đã được tích hợp vào gói mở rộng đa từ và tra cứu collocation theo từ gốc trong app.",
                "futureRequirement": "Giữ cấu trúc 5 gói ổn định để không phá vỡ nâng cấp/cập nhật trên thiết bị người dùng.",
            },
        ],
    }
    atomic_write_json(OUT_PKG_DIR / "packs-manifest.json", final_packs_manifest)

    print("Phase 6D.6 Stage 4: Verifying every written shard file on disk (SHA-256, recordCount, zero holds/orphans)...")
    verified_entry_ids: set[str] = set()
    verified_entries_count = 0
    verified_senses_count = 0
    for sh in shard_manifest["entryShards"]:
        p = OUT_PKG_DIR / sh["relativePath"]
        gz = p.read_bytes()
        assert len(gz) == sh["gzipBytes"] and sha256_bytes(gz) == sh["gzipSha256"], f"Shard gz mismatch {sh['shardId']}"
        raw = gzip.decompress(gz)
        assert len(raw) == sh["uncompressedBytes"] and sha256_bytes(raw) == sh["uncompressedSha256"], f"Shard raw mismatch {sh['shardId']}"
        lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
        assert len(lines) == sh["recordCount"] and len(lines) > 0, f"Shard recordCount mismatch {sh['shardId']}"
        for ln in lines:
            rec = json.loads(ln)
            assert_entry_strictly_public(rec)
            verified_entry_ids.add(rec["id"])
            verified_entries_count += 1
            verified_senses_count += len(rec.get("senses", []))

    verified_infl_count = 0
    orphan_infl_count = 0
    for sh in shard_manifest["inflectionShards"]:
        p = OUT_PKG_DIR / sh["relativePath"]
        gz = p.read_bytes()
        assert len(gz) == sh["gzipBytes"] and sha256_bytes(gz) == sh["gzipSha256"], f"Infl shard gz mismatch {sh['shardId']}"
        raw = gzip.decompress(gz)
        assert len(raw) == sh["uncompressedBytes"] and sha256_bytes(raw) == sh["uncompressedSha256"], f"Infl shard raw mismatch {sh['shardId']}"
        lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
        assert len(lines) == sh["recordCount"] and len(lines) > 0, f"Infl shard recordCount mismatch {sh['shardId']}"
        for ln in lines:
            inf = json.loads(ln)
            if inf["sourceRepo"] in HELD_REPOS or not is_repo_public_eligible(inf["sourceRepo"]):
                raise RuntimeError(f"Non-public inflection sourceRepo leaked: {inf['sourceRepo']}")
            if inf["canonicalEntryId"] not in verified_entry_ids:
                orphan_infl_count += 1
            verified_infl_count += 1

    if orphan_infl_count != 0:
        raise RuntimeError(f"Orphan inflections in output shards: {orphan_infl_count}")

    pack_shard_files_verified = 0
    for p in packs_out:
        if p["packKind"] == "composite_bundle":
            continue
        for sh in p["shards"]:
            fp = OUT_PKG_DIR / sh["relativePath"]
            gz = fp.read_bytes()
            assert len(gz) == sh["gzipBytes"] and sha256_bytes(gz) == sh["gzipSha256"], f"Pack shard gz mismatch {sh['shardId']}"
            raw = gzip.decompress(gz)
            assert len(raw) == sh["uncompressedBytes"] and sha256_bytes(raw) == sh["uncompressedSha256"], f"Pack shard raw mismatch {sh['shardId']}"
            lines = [ln for ln in raw.decode("utf-8").splitlines() if ln.strip()]
            assert len(lines) == sh["recordCount"] and len(lines) > 0
            pack_shard_files_verified += 1

    polysemy_summary: dict[str, Any] = {}
    for w in POLYSEMY_WATCH_WORDS:
        ents = polysemy_watch_data.get(w, [])
        all_s = [s for e in ents for s in e.get("senses", [])]
        polysemy_summary[w] = {
            "entriesCount": len(ents),
            "sensesCount": len(all_s),
            "corePrimarySenses": sum(1 for s in all_s if not s.get("domainMeta")),
            "domainSenses": sum(1 for s in all_s if s.get("domainMeta")),
            "firstEntryFirstSenseIsNonDomainCore": bool(ents and ents[0]["senses"] and not ents[0]["senses"][0].get("domainMeta")),
        }

    license_audit = {
        "phase": "6D.6",
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "publicRedistributionApproved": True,
        "scope": "public_redistribution",
        "excludedSources": EXCLUDED_SOURCES_MANIFEST,
        "heldSourcesSeparated": ["skypediacode-en-vi", "leipzig-glossing-rules"],
        "inputDataset": stage1_state["inputTotals"],
        "publicOutput": stage1_state["keptTotals"],
        "heldBackSummary": stage1_state["heldBackCounts"],
        "verifiedEligibleRepos": stage1_state["keptEligibleRepos"],
        "leakedHeldOrProhibitedCount": 0,
    }
    atomic_write_json(OUT_AUDIT_DIR / "license_eligibility_audit_6d6.json", license_audit)

    integrity_audit = {
        "phase": "6D.6",
        "datasetVersion": DATASET_VERSION,
        "packVersion": PACK_VERSION,
        "shardManifestSha256": sha256_file(OUT_PKG_DIR / "shard-manifest.json"),
        "packsManifestSha256": sha256_file(OUT_PKG_DIR / "packs-manifest.json"),
        "entryShardsCount": len(entry_shards),
        "inflectionShardsCount": len(infl_shards),
        "prefixShardsTotal": len(entry_shards) + len(infl_shards),
        "packShardsTotal": len(all_shard_ids_seen),
        "packShardFilesVerified": pack_shard_files_verified,
        "entriesTotal": verified_entries_count,
        "sensesTotal": verified_senses_count,
        "inflectionsTotal": verified_infl_count,
        "orphanInflectionsCount": orphan_infl_count,
        "prefixEntriesGzipBytes": shard_manifest["benchmarkSummary"]["entries"]["totalGzipBytes"],
        "prefixInflectionsGzipBytes": shard_manifest["benchmarkSummary"]["inflections"]["totalGzipBytes"],
        "fullPackCompressedSizeBytes": full_pack["compressedSizeBytes"],
        "fullPackUncompressedSizeBytes": full_pack["uncompressedSizeBytes"],
        "fullPackEstimatedStorageSizeBytes": full_pack["estimatedStorageSizeBytes"],
        "packsSummary": [
            {
                "packId": p["packId"],
                "entryCount": p["entryCount"],
                "senseCount": p["senseCount"],
                "inflectionCount": p["inflectionCount"],
                "shardCount": p["shardCount"],
                "compressedSizeBytes": p["compressedSizeBytes"],
                "uncompressedSizeBytes": p["uncompressedSizeBytes"],
                "estimatedStorageSizeBytes": p["estimatedStorageSizeBytes"],
                "sha256": p["sha256"],
            }
            for p in packs_out
        ],
    }
    atomic_write_json(OUT_AUDIT_DIR / "rebuild_integrity_audit_6d6.json", integrity_audit)
    atomic_write_json(OUT_AUDIT_DIR / "polysemy_and_domain_qa_6d6.json", polysemy_summary)

    print(
        f"Phase 6D.6 Rebuild Complete! Version={DATASET_VERSION}\n"
        f"  Entries={verified_entries_count:,}, Senses={verified_senses_count:,}, Inflections={verified_infl_count:,}\n"
        f"  Prefix Shards: {len(entry_shards)} entries + {len(infl_shards)} inflections = {len(entry_shards) + len(infl_shards)}\n"
        f"  Pack Shards: {len(all_shard_ids_seen)} across 4 base packs + 1 composite bundle\n"
        f"  Full Pack Size: {full_pack['compressedSizeBytes']:,} gz bytes / {full_pack['uncompressedSizeBytes']:,} raw bytes"
    )
    return {
        "licenseAudit": license_audit,
        "integrityAudit": integrity_audit,
        "polysemySummary": polysemy_summary,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="LookEng Phase 6D.6 Public Offline Pack Rebuild & License Gate")
    parser.add_argument("--resume", action="store_true", help="Resume from verified Stage 1 checkpoint if present.")
    args = parser.parse_args()
    stage1 = run_stage1_license_filter(resume=args.resume)
    build_public_packs_and_shards(stage1)


if __name__ == "__main__":
    main()
