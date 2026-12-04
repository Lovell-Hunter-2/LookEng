#!/usr/bin/env python3
"""
LookEng Phase 6D.2 — Pilot Domain Ingestion, Normalization, Bilingual Enrichment & Audit
========================================================================================
Processes ONLY verified PUBLIC-COMPATIBLE raw snapshots listed in:
  data-sources/domain-pilot-tech/manifests/raw_sources_manifest.json

Strictly isolates CONDITIONAL/HOLD sources (never mixes Microsoft Terminology into
normalized/ or staging/), never modifies Phase 6A-6C files or public/dict-pack/,
and emits canonical staging artifacts + comprehensive quality/polysemy/anti-overwrite audits.
"""

from __future__ import annotations

import gzip
import hashlib
import html as htmllib
import json
import re
import tarfile
import unicodedata
import xml.etree.ElementTree as ET
import zipfile
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
BASE_DIR = ROOT / "data-sources" / "domain-pilot-tech"
RAW_DIR = BASE_DIR / "raw"
CONDITIONAL_DIR = BASE_DIR / "conditional"
NORM_DIR = BASE_DIR / "normalized"
STAGING_DIR = BASE_DIR / "staging"
AUDIT_DIR = BASE_DIR / "audit"
MANIFEST_DIR = BASE_DIR / "manifests"

TAXONOMY_PATH = MANIFEST_DIR / "domain_taxonomy.json"
RAW_MANIFEST_PATH = MANIFEST_DIR / "raw_sources_manifest.json"
CORE_6C_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-6c" / "packages"

STOPWORDS = {
    "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "by", "with",
    "is", "are", "be", "being", "that", "this", "as", "it", "from", "at", "used",
    "which", "one", "system", "process", "method", "type", "term", "data",
}

POLYSEMY_TEST_WORDS = [
    "equity",
    "consideration",
    "conversion",
    "container",
    "pipeline",
    "cache",
    "token",
    "margin",
    "injection",
]

POS_MAP = {
    "noun": "noun",
    "n": "noun",
    "verb": "verb",
    "v": "verb",
    "adj": "adjective",
    "adjective": "adjective",
    "adv": "adverb",
    "adverb": "adverb",
    "name": "proper_noun",
    "proper noun": "proper_noun",
    "abbrev": "abbreviation",
    "abbreviation": "abbreviation",
    "acronym": "abbreviation",
    "initialism": "abbreviation",
    "phrase": "phrase",
    "prep_phrase": "phrase",
    "prefix": "prefix",
    "suffix": "suffix",
    "affix": "affix",
    "pron": "pronoun",
    "prep": "preposition",
    "conj": "conjunction",
    "intj": "interjection",
    "det": "determiner",
    "num": "numeral",
    "particle": "particle",
    "article": "article",
}

# Domain indicators inside Vietnamese Wiktionary definitions
VI_TECH_MARKERS = re.compile(
    r"\((?:tin học|công nghệ thông tin|cntt|máy tính|lập trình|mạng|viễn thông|kỹ thuật|điện tử|phần mềm|cơ sở dữ liệu|mật mã|toán học|hóa học|vật lý|sinh học|giáo dục|khoa học)\)",
    re.I,
)


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def clean_text(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    t = htmllib.unescape(nfc(raw))
    t = (
        t.replace("’", "'")
        .replace("‘", "'")
        .replace("“", '"')
        .replace("”", '"')
        .replace("–", "-")
        .replace("—", "-")
        .replace("\u00a0", " ")
    )
    t = re.sub(r"[\x00-\x1f\x7f]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def strip_html_and_markdown(raw: str) -> str:
    t = htmllib.unescape(raw)
    # MDN Kuma macros: {{Glossary("foo", "bar")}} -> bar; {{Glossary("foo")}} -> foo
    t = re.sub(r"\{\{[A-Za-z0-9_]+\([^,)}]+,\s*[\"']([^\"']+)[\"'][^}]*\}\}", r"\1", t)
    t = re.sub(r"\{\{[A-Za-z0-9_]+\([\"']([^\"']+)[\"'][^}]*\}\}", r"\1", t)
    t = re.sub(r"\{\{[^}]+\}\}", " ", t)
    # Markdown links [label](url) -> label
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    # Block tags introduce whitespace; inline tags strip cleanly without adding spaces before punctuation
    t = re.sub(r"</?(?:p|div|li|ul|ol|br|tr|td|th|h[1-6]|blockquote)\b[^>]*>", " ", t, flags=re.I)
    t = re.sub(r"<[^>]+>", "", t)
    # Clean LaTeX inline \( ... \) wrappers without leaving raw backslashes
    t = re.sub(r"\\{1,2}[()]", "", t)
    # Markdown emphasis/backticks
    t = re.sub(r"[*_`]+", "", t)
    t = clean_text(t)
    t = re.sub(r"\s+([,.;:!?])", r"\1", t)
    return t


def normalize_headword(raw: str) -> str:
    return clean_text(raw).lower()


def normalize_cmp(raw: str | None) -> str:
    if not isinstance(raw, str):
        return ""
    t = normalize_headword(raw)
    return re.sub(r"[.;,!?]+$", "", t).strip()


def tokenize(text: str) -> set[str]:
    return {
        w
        for w in re.findall(r"[a-z0-9]+", text.lower())
        if w not in STOPWORDS and len(w) > 1
    }


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def stable_id(prefix: str, key: str) -> str:
    return f"{prefix}:{hashlib.sha1(key.encode('utf-8')).hexdigest()[:16]}"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_raw_manifest() -> dict[str, Any]:
    manifest = json.loads(RAW_MANIFEST_PATH.read_text(encoding="utf-8"))
    verified: list[dict[str, Any]] = []
    for src in manifest["sources"]:
        for fmeta in src.get("files", []):
            fpath = BASE_DIR / fmeta["relativePath"]
            if not fpath.exists():
                raise FileNotFoundError(f"Missing raw file: {fpath}")
            actual_bytes = fpath.stat().st_size
            actual_sha = sha256_file(fpath)
            if actual_bytes != fmeta["bytes"] or actual_sha != fmeta["sha256"]:
                raise RuntimeError(
                    f"Raw integrity mismatch for {fmeta['relativePath']}: "
                    f"bytes={actual_bytes} vs {fmeta['bytes']}, sha={actual_sha} vs {fmeta['sha256']}"
                )
            verified.append(
                {
                    "sourceId": src["sourceId"],
                    "licenseTier": src["licenseTier"],
                    "relativePath": fmeta["relativePath"],
                    "bytes": actual_bytes,
                    "sha256": actual_sha,
                }
            )
    return {"manifest": manifest, "verifiedFilesCount": len(verified), "verifiedFiles": verified}


def load_taxonomy() -> tuple[dict[str, Any], dict[str, dict[str, Any]]]:
    doc = json.loads(TAXONOMY_PATH.read_text(encoding="utf-8"))
    domain_lookup: dict[str, dict[str, Any]] = {}
    sub_to_domain: dict[str, tuple[str, dict[str, Any], dict[str, Any]]] = {}
    for d in doc["domains"]:
        domain_lookup[d["domainId"]] = d
        for s in d["subdomains"]:
            sub_to_domain[s["subdomainId"]] = (d["domainId"], d, s)
    return doc, {"domains": domain_lookup, "subdomains": sub_to_domain}


def make_domain_meta(
    tax_idx: dict[str, Any],
    domain_id: str,
    subdomain_id: str,
    entry_kind: str = "terminology",
    abbreviation_for: str | None = None,
    reliability: str | None = None,
    notation: str | None = None,
) -> dict[str, Any]:
    d = tax_idx["domains"][domain_id]
    _, _, s = tax_idx["subdomains"][subdomain_id]
    return {
        "domainId": domain_id,
        "domainLabelEn": d["nameEn"],
        "domainLabelVi": d["nameVi"],
        "subdomain": subdomain_id,
        "subdomainLabelEn": s["nameEn"],
        "subdomainLabelVi": s["nameVi"],
        "entryKind": entry_kind,
        "licenseTier": "PUBLIC-COMPATIBLE",
        "abbreviationFor": abbreviation_for,
        "sourceReliability": reliability,
        "notationOrFormula": notation,
    }


_DEVOPS_RE = re.compile(
    r"\b(?:ci/cd|continuous integration|continuous delivery|continuous deployment|devops|gitops|"
    r"infrastructure as code|observability|telemetry|deployment pipeline|canary|rollback|"
    r"site reliability|sre|helm|terraform|ansible|jenkins|prometheus|grafana|"
    r"container registry|staging environment|build pipeline|release pipeline|"
    r"blue-green|feature flag|incident response|monitoring|log aggregation)\b",
    re.I,
)
_CLOUD_RE = re.compile(
    r"\b(?:kubernetes|docker|container|microservice|serverless|cloud native|cloud-native|"
    r"iaas|paas|saas|virtualization|service mesh|multi-tenant|aws|azure|"
    r"cloud computing|cloud service|virtual machine|hypervisor|object storage|autoscaling|edge computing)\b",
    re.I,
)
_AIML_RE = re.compile(
    r"\b(?:neural network|machine learning|deep learning|gradient descent|backpropagation|"
    r"transformer|reinforcement learning|overfitting|supervised learning|unsupervised|"
    r"loss function|epoch|hyperparameter|embedding|llm|artificial intelligence|"
    r"generative ai|classification model|clustering|tensor|language model|fine-tuning|"
    r"inference|prompt injection)\b",
    re.I,
)
_DATA_RE = re.compile(
    r"\b(?:data science|dataframe|dataset|sql|database|relational|nosql|data warehouse|"
    r"etl|regression|variance|correlation|p-value|feature engineering|outlier|skewness|"
    r"analytics|big data|query|primary key|foreign key|schema|histogram|quantile|"
    r"standard deviation|data mining)\b",
    re.I,
)
_CYBER_RE = re.compile(
    r"\b(?:cybersecurity|cryptograph\w*|encryption|decryption|cipher|malware|phishing|"
    r"ransomware|vulnerability|exploit|authentication|authorization|firewall|zero trust|"
    r"intrusion|penetration test\w*|hash function|public key|private key|tls|certificate|"
    r"key encapsulation|fips|xss|csrf|access control|audit log|spoofing|trojan|botnet|"
    r"adversary|threat|security policy|digital signature|plaintext|ciphertext|secret key|"
    r"symmetric key|asymmetric|sql injection)\b",
    re.I,
)
_NET_RE = re.compile(
    r"\b(?:tcp|udp|ip address|http|https|dns|routing|router|packet|bandwidth|latency|"
    r"socket|osi model|ethernet|lan|wan|vpn|subnet|telecommunic\w*|protocol|bgp|"
    r"cors|websocket|rfc|proxy|load balancer|url|uri|web cache|http cache|network|"
    r"port number|ipv4|ipv6)\b",
    re.I,
)
_SWE_RE = re.compile(
    r"\b(?:agile|scrum|unit test\w*|integration test\w*|refactoring|design pattern|"
    r"software engineering|version control|git|technical debt|sprint|uml|api gateway|"
    r"continuous testing|software architecture|sdlc|dependency injection|solid|"
    r"software development|source code|open source|code review|software testing|"
    r"regression test\w*|framework|sdk|api|ide|debugger|software lifecycle|"
    r"object-oriented|waterfall|maintainability|modularity|specification|software product)\b",
    re.I,
)


def classify_tech_subdomain(
    headword: str,
    definition: str,
    default_subdomain: str = "programming",
) -> str:
    txt = f"{headword} {definition}"
    if _DEVOPS_RE.search(txt):
        return "devops"
    if _CLOUD_RE.search(txt):
        return "cloud_computing"
    if _AIML_RE.search(txt):
        return "ai_ml"
    if _DATA_RE.search(txt):
        return "data_science"
    if _CYBER_RE.search(txt):
        return "cybersecurity"
    if _NET_RE.search(txt):
        return "computer_networks"
    if _SWE_RE.search(txt):
        return "software_engineering"
    return default_subdomain


def load_core_6c_index() -> dict[str, Any]:
    sm_path = CORE_6C_PKG_DIR / "shard-manifest.json"
    sm = json.loads(sm_path.read_text(encoding="utf-8"))

    by_norm_pos: dict[tuple[str, str], dict[str, Any]] = {}
    by_norm_hw: dict[str, list[dict[str, Any]]] = defaultdict(list)
    public_vi_lookup: dict[str, str] = {}
    core_entries_total = 0
    core_senses_total = 0

    for sh in sm["entryShards"]:
        raw = gzip.decompress((CORE_6C_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get("recordType") == "attribution_meta":
                continue
            core_entries_total += 1
            nh = entry["normalizedHeadword"]
            pos = entry.get("partOfSpeech") or "other"
            defs_norm: set[str] = set()
            def_tokens: list[set[str]] = []
            sense_summaries: list[dict[str, Any]] = []
            for s in entry.get("senses", []):
                core_senses_total += 1
                d_en = s.get("definitionEn") or ""
                dn = normalize_cmp(d_en)
                if dn:
                    defs_norm.add(dn)
                    def_tokens.append(tokenize(dn))
                for ed in s.get("englishDefinitions", []):
                    edn = normalize_cmp(ed.get("text"))
                    if edn:
                        defs_norm.add(edn)
                        def_tokens.append(tokenize(edn))
                # Public-compatible VI lookup only (never skypediacode-en-vi)
                for vg in s.get("vietnameseMeanings", []):
                    if vg.get("sourceRepo") in {"thichhoc-dict", "koreader-en-vi", "englishcue"}:
                        txt = clean_text(vg.get("text"))
                        if txt and nh not in public_vi_lookup:
                            public_vi_lookup[nh] = txt
                sense_summaries.append(
                    {
                        "id": s.get("id"),
                        "definitionEn": d_en,
                        "meaningVi": s.get("meaningVi", ""),
                        "sourceRepos": [sr.get("sourceRepo") for sr in s.get("sourceRefs", [])],
                    }
                )
            rec = {
                "entryId": entry["id"],
                "headword": entry["headword"],
                "normalizedHeadword": nh,
                "partOfSpeech": pos,
                "defsNorm": defs_norm,
                "defTokens": def_tokens,
                "senses": sense_summaries,
            }
            by_norm_pos[(nh, pos)] = rec
            by_norm_hw[nh].append(rec)

    return {
        "datasetVersion": sm["datasetVersion"],
        "entriesTotal": core_entries_total,
        "sensesTotal": core_senses_total,
        "byNormPos": by_norm_pos,
        "byNormHw": by_norm_hw,
        "publicViLookup": public_vi_lookup,
    }


def load_kaikki_vi_index() -> tuple[dict[tuple[str, str], list[str]], dict[str, list[str]], int]:
    path = RAW_DIR / "kaikki-vi" / "vi-extract.jsonl.gz"
    by_pos: dict[tuple[str, str], list[str]] = defaultdict(list)
    by_hw: dict[str, list[str]] = defaultdict(list)
    en_entries = 0
    with gzip.open(path, "rt", encoding="utf-8") as f:
        for line in f:
            o = json.loads(line)
            if o.get("lang_code") != "en":
                continue
            en_entries += 1
            word = normalize_headword(o.get("word", ""))
            if not word:
                continue
            pos = POS_MAP.get(str(o.get("pos", "")).lower(), "other")
            for s in o.get("senses", []):
                for g in s.get("glosses", []) or []:
                    gc = clean_text(g)
                    if not gc or gc.lower() == word:
                        continue
                    # Ignore pure form-of pointers in Vietnamese Wiktionary
                    if gc.lower().startswith(("số nhiều của ", "quá khứ của ", "dạng ")):
                        continue
                    if gc not in by_pos[(word, pos)]:
                        by_pos[(word, pos)].append(gc)
                    if gc not in by_hw[word]:
                        by_hw[word].append(gc)
    return by_pos, by_hw, en_entries


def infer_pos_from_definition(headword: str, definition: str) -> str:
    hw_l = headword.strip()
    if hw_l.isupper() and 2 <= len(hw_l) <= 10 and " " not in hw_l:
        return "abbreviation"
    d = definition.strip().lower()
    if d.startswith(("to ", "act of ", "process of ")) and " " not in hw_l and d.startswith("to "):
        return "verb"
    if " " in hw_l and not hw_l.endswith(")"):
        return "noun"
    return "noun"


def parse_nist_csrc(tax_idx: dict[str, Any], rejected: list[dict[str, Any]]) -> list[dict[str, Any]]:
    zpath = RAW_DIR / "nist-csrc" / "glossary-export.zip"
    records: list[dict[str, Any]] = []
    with zipfile.ZipFile(zpath) as zf:
        raw_terms = json.loads(zf.read("glossary-export.json"))["parentTerms"]

    for idx, item in enumerate(raw_terms):
        raw_term = clean_text(strip_html_and_markdown(item.get("term") or ""))
        if (
            not raw_term
            or len(raw_term) < 2
            or raw_term.startswith("\\")
            or re.match(r"^\([^)]+,[^)]+\)$", raw_term)
        ):
            rejected.append({"source": "nist-csrc-glossary", "rawTerm": raw_term, "reason": "empty_or_nonlexical_symbol"})
            continue

        # Handle "(KEM) ciphertext" or "key encapsulation mechanism (KEM)"
        abbr_for = None
        aliases: list[str] = []
        hw = raw_term
        m_paren_trail = re.match(r"^(.+?)\s*\(([A-Za-z0-9\-/]{2,14})\)$", hw)
        if m_paren_trail:
            hw = clean_text(m_paren_trail.group(1))
            aliases.append(m_paren_trail.group(2))
        for ab in item.get("abbrSyn") or []:
            ab_clean = clean_text(strip_html_and_markdown(ab.get("text") if isinstance(ab, dict) else str(ab)))
            if ab_clean and ab_clean.lower() != hw.lower():
                aliases.append(ab_clean)

        hw_norm_alpha = re.sub(r"[^a-z0-9]+", "", hw.lower())

        # Pick strongest canonical non-stub definition
        valid_defs: list[tuple[str, list[str]]] = []
        for d in item.get("definitions") or []:
            dtxt = clean_text(strip_html_and_markdown(d.get("text") or ""))
            if not dtxt or len(dtxt) < 20:
                continue
            if re.match(r"^(see|synonym for|abbreviation of|acronym for|initialism of)\b", dtxt, flags=re.I):
                continue
            # Reject tautological expansion-only definitions like "Galois/Counter Mode" for "GCM" or "Galois Counter Mode"
            d_alpha = re.sub(r"[^a-z0-9]+", "", dtxt.lower())
            if d_alpha == hw_norm_alpha or len(dtxt.split()) < 4:
                continue
            # Strip trailing "(See ...)" parenthetical cross-ref noise if main sentence remains
            dtxt_clean = re.sub(r"\s*\(See [^)]+\)\.?$", ".", dtxt).strip()
            dtxt_clean = re.sub(r":\s*$", ".", dtxt_clean).strip()
            if len(dtxt_clean) < 20 or len(dtxt_clean.split()) < 4:
                continue
            sp_refs = [
                clean_text(s.get("text"))
                for s in (d.get("sources") or [])
                if isinstance(s, dict) and clean_text(s.get("text"))
            ]
            valid_defs.append((dtxt_clean, sp_refs))

        if not valid_defs:
            rejected.append({"source": "nist-csrc-glossary", "rawTerm": raw_term, "reason": "cross_reference_stub_only"})
            continue

        # Prefer clearest concise NIST definition (longest up to 280 chars or first canonical)
        valid_defs.sort(key=lambda x: (0 if 35 <= len(x[0]) <= 260 else 1, -len(x[1]), len(x[0])))
        best_def, sp_refs = valid_defs[0]
        # Clean trailing incomplete fragments or weird parentheses
        if len(best_def) > 450:
            best_def = best_def[:447].rsplit(" ", 1)[0] + "..."

        related = [
            clean_text(strip_html_and_markdown(r.get("text") if isinstance(r, dict) else str(r)))
            for r in (item.get("seeAlso") or [])
            if clean_text(strip_html_and_markdown(r.get("text") if isinstance(r, dict) else str(r)))
        ][:8]

        subdomain = classify_tech_subdomain(hw, best_def, default_subdomain="cybersecurity")
        pos = infer_pos_from_definition(hw, best_def)
        entry_kind = "abbreviation" if pos == "abbreviation" else "terminology"

        records.append(
            {
                "sourceRepo": "nist-csrc-glossary",
                "sourceRecordId": f"nist:{idx}:{normalize_headword(hw)[:40]}",
                "sourceUrl": item.get("link") or "https://csrc.nist.gov/glossary",
                "license": "Public Domain (U.S. Government / NIST)",
                "headword": hw,
                "partOfSpeech": pos,
                "originalPartOfSpeech": "nist_glossary_term",
                "definitionEn": best_def,
                "examples": [],
                "aliases": list(dict.fromkeys(aliases))[:6],
                "related": related,
                "synonyms": [],
                "ipa": None,
                "viTranslations": [],
                "domainMeta": make_domain_meta(
                    tax_idx,
                    "tech_it",
                    subdomain,
                    entry_kind=entry_kind,
                    abbreviation_for=abbr_for,
                    reliability="; ".join(sp_refs[:2]) if sp_refs else "NIST CSRC",
                ),
            }
        )
    return records


def parse_cncf_glossary(tax_idx: dict[str, Any], rejected: list[dict[str, Any]]) -> list[dict[str, Any]]:
    tpath = RAW_DIR / "cncf-glossary" / "cncf-glossary-main.tar.gz"
    records: list[dict[str, Any]] = []
    with tarfile.open(tpath, "r:gz") as tf:
        for member in tf.getmembers():
            if not ("/content/en/" in member.name and member.name.endswith(".md")):
                continue
            fname = Path(member.name).name
            if fname.startswith("_"):
                continue
            md = tf.extractfile(member).read().decode("utf-8", "ignore")
            m_fm = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", md, flags=re.S)
            if not m_fm:
                rejected.append({"source": "cncf-glossary", "rawTerm": fname, "reason": "missing_frontmatter"})
                continue
            fm, body = m_fm.group(1), m_fm.group(2)
            m_title = re.search(r"^title:\s*(.+)$", fm, flags=re.M)
            if not m_title:
                rejected.append({"source": "cncf-glossary", "rawTerm": fname, "reason": "missing_title"})
                continue
            title = clean_text(m_title.group(1).strip('"\''))
            if not title or "template" in title.lower():
                continue

            # Extract first section before ## Problem it addresses
            intro = re.split(r"\n##\s+", body, maxsplit=1)[0]
            intro_clean = strip_html_and_markdown(intro)
            intro_clean = re.sub(r":\s*$", ".", intro_clean).strip()
            if len(intro_clean) < 20:
                rejected.append({"source": "cncf-glossary", "rawTerm": title, "reason": "short_or_empty_definition"})
                continue

            # Extract related terms section if present
            related: list[str] = []
            m_rel = re.search(r"##\s+Related terms\s*\n(.*?)(?:\n##|\Z)", body, flags=re.S | re.I)
            if m_rel:
                for rel_link in re.findall(r"\[([^\]]+)\]\([^)]+\)", m_rel.group(1)):
                    rc = clean_text(rel_link)
                    if rc and rc.lower() != title.lower():
                        related.append(rc)

            aliases: list[str] = []
            hw = title
            m_ab = re.match(r"^(.+?)\s*\(([A-Za-z0-9\-/]{2,12})\)$", hw)
            if m_ab:
                hw = clean_text(m_ab.group(1))
                aliases.append(m_ab.group(2))

            subdomain = classify_tech_subdomain(hw, intro_clean, default_subdomain="cloud_computing")
            pos = infer_pos_from_definition(hw, intro_clean)
            records.append(
                {
                    "sourceRepo": "cncf-glossary",
                    "sourceRecordId": f"cncf:{Path(fname).stem}",
                    "sourceUrl": f"https://glossary.cncf.io/{Path(fname).stem}/",
                    "license": "CC BY 4.0",
                    "headword": hw,
                    "partOfSpeech": pos,
                    "originalPartOfSpeech": "cncf_concept",
                    "definitionEn": intro_clean[:450],
                    "examples": [],
                    "aliases": aliases,
                    "related": related[:8],
                    "synonyms": [],
                    "ipa": None,
                    "viTranslations": [],
                    "domainMeta": make_domain_meta(
                        tax_idx,
                        "tech_it",
                        subdomain,
                        entry_kind="abbreviation" if pos == "abbreviation" else "terminology",
                        reliability="CNCF Official",
                    ),
                }
            )
    return records


def parse_mdn_glossary(tax_idx: dict[str, Any], rejected: list[dict[str, Any]]) -> list[dict[str, Any]]:
    tpath = RAW_DIR / "mdn-glossary" / "mdn-glossary-en-us.tar.gz"
    records: list[dict[str, Any]] = []
    with tarfile.open(tpath, "r:gz") as tf:
        for member in tf.getmembers():
            if not member.name.endswith("index.md") or member.name == "files/en-us/glossary/index.md":
                continue
            md = tf.extractfile(member).read().decode("utf-8", "ignore")
            m_fm = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", md, flags=re.S)
            if not m_fm:
                rejected.append({"source": "mdn-web-docs-glossary", "rawTerm": member.name, "reason": "missing_frontmatter"})
                continue
            fm, body = m_fm.group(1), m_fm.group(2)
            m_title = re.search(r"^title:\s*(.+)$", fm, flags=re.M)
            if not m_title:
                continue
            title = clean_text(m_title.group(1).strip('"\''))
            if not title:
                continue

            # Extract Kuma glossary links before stripping
            related = []
            for g in re.findall(r'\{\{Glossary\(["\']([^"\']+)["\']', body):
                gc = clean_text(g)
                if gc and gc.lower() != title.lower() and gc not in related:
                    related.append(gc)

            intro = re.split(r"\n##\s+", body, maxsplit=1)[0]
            # Strip admonition boxes (> [!NOTE] ...)
            intro_lines = [ln for ln in intro.splitlines() if not ln.strip().startswith(">")]
            intro_clean = strip_html_and_markdown("\n".join(intro_lines))
            # Keep concise first 1-2 sentences
            if len(intro_clean) < 20:
                rejected.append({"source": "mdn-web-docs-glossary", "rawTerm": title, "reason": "short_or_empty_definition"})
                continue
            if len(intro_clean) > 450:
                intro_clean = intro_clean[:447].rsplit(" ", 1)[0] + "..."

            aliases: list[str] = []
            hw = title
            m_ab = re.match(r"^(.+?)\s*\(([A-Za-z0-9\-/]{2,12})\)$", hw)
            if m_ab:
                hw = clean_text(m_ab.group(1))
                aliases.append(m_ab.group(2))

            slug = Path(member.name).parent.name
            intro_clean = re.sub(r":\s*$", ".", intro_clean).strip()
            subdomain = classify_tech_subdomain(hw, intro_clean, default_subdomain="programming")
            pos = infer_pos_from_definition(hw, intro_clean)
            records.append(
                {
                    "sourceRepo": "mdn-web-docs-glossary",
                    "sourceRecordId": f"mdn:{slug}",
                    "sourceUrl": f"https://developer.mozilla.org/en-US/docs/Glossary/{slug}",
                    "license": "CC BY-SA 2.5",
                    "headword": hw,
                    "partOfSpeech": pos,
                    "originalPartOfSpeech": "mdn_glossary",
                    "definitionEn": intro_clean,
                    "examples": [],
                    "aliases": aliases,
                    "related": related[:8],
                    "synonyms": [],
                    "ipa": None,
                    "viTranslations": [],
                    "domainMeta": make_domain_meta(
                        tax_idx,
                        "tech_it",
                        subdomain,
                        entry_kind="abbreviation" if pos == "abbreviation" else "terminology",
                        reliability="MDN Web Docs",
                    ),
                }
            )
    return records


def parse_google_ml_glossary(tax_idx: dict[str, Any], rejected: list[dict[str, Any]]) -> list[dict[str, Any]]:
    from html.parser import HTMLParser

    class _GmlSectionParser(HTMLParser):
        def __init__(self) -> None:
            super().__init__(convert_charrefs=True)
            self.blocks: list[tuple[str, str]] = []
            self.related: list[str] = []
            self._skip_depth = 0
            self._in_p = False
            self._in_li = False
            self._in_a_hash = False
            self._buf: list[str] = []
            self._a_buf: list[str] = []
            self._bare_buf: list[str] = []
            self._seen_first_block = False

        def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
            attr_map = dict(attrs)
            cls = attr_map.get("class") or ""
            if tag in {"script", "style", "svg", "math"} or "glossary-icon" in cls:
                self._skip_depth += 1
                return
            if self._skip_depth > 0:
                return
            if tag == "img":
                return
            if tag == "p":
                # Flush any bare text before opening <p> (e.g. "condition" entry missing opening <p>)
                bare = clean_text("".join(self._bare_buf))
                if bare and len(bare) >= 20 and not self._seen_first_block:
                    self.blocks.append(("p", bare))
                    self._seen_first_block = True
                self._bare_buf.clear()
                self._in_p = True
                self._buf.clear()
            elif tag == "li":
                self._in_li = True
                self._buf.clear()
            elif tag == "a":
                href = attr_map.get("href") or ""
                if href.startswith("#"):
                    self._in_a_hash = True
                    self._a_buf.clear()

        def handle_endtag(self, tag: str) -> None:
            if tag in {"script", "style", "svg", "math"} and self._skip_depth > 0:
                self._skip_depth -= 1
                return
            if tag == "div" and self._skip_depth > 0:
                self._skip_depth -= 1
                return
            if self._skip_depth > 0:
                return
            if tag == "a" and self._in_a_hash:
                lbl = clean_text("".join(self._a_buf))
                if lbl:
                    self.related.append(lbl)
                self._in_a_hash = False
            elif tag == "p":
                if self._in_p:
                    txt = clean_text("".join(self._buf))
                    if txt:
                        self.blocks.append(("p", txt))
                        self._seen_first_block = True
                    self._in_p = False
                    self._buf.clear()
                else:
                    # Unopened <p> closed by </p> (Google ML HTML bug on `condition`)
                    bare = clean_text("".join(self._bare_buf))
                    if bare:
                        self.blocks.append(("p", bare))
                        self._seen_first_block = True
                    self._bare_buf.clear()
            elif tag == "li" and self._in_li:
                txt = clean_text("".join(self._buf))
                if txt:
                    self.blocks.append(("li", txt))
                self._in_li = False
                self._buf.clear()

        def handle_data(self, data: str) -> None:
            if self._skip_depth > 0:
                return
            if self._in_a_hash:
                self._a_buf.append(data)
            if self._in_p or self._in_li:
                self._buf.append(data)
            elif not self._seen_first_block:
                self._bare_buf.append(data)

    ghtml = (RAW_DIR / "google-ml-glossary" / "glossary.html").read_text(encoding="utf-8", errors="ignore")
    records: list[dict[str, Any]] = []
    parts = re.split(r"<h2\b[^>]*>", ghtml)
    for chunk in parts[1:]:
        m_title = re.match(r"(.*?)</h2>(.*)$", chunk, flags=re.S)
        if not m_title:
            continue
        raw_title = clean_text(re.sub(r"<[^>]+>", "", m_title.group(1)))
        if len(raw_title) <= 1 or raw_title == "Page Summary":
            continue
        body_part = re.split(r"<a\s+class=\"glossary-anchor\"|<devsite-", m_title.group(2), maxsplit=1)[0]

        parser = _GmlSectionParser()
        parser.feed(body_part)
        parser.close()

        def_paras: list[str] = []
        examples: list[dict[str, Any]] = []
        related = [r for r in dict.fromkeys(parser.related) if r.lower() != raw_title.lower()]

        i = 0
        blocks = parser.blocks
        while i < len(blocks):
            btype, btxt = blocks[i]
            btxt = re.sub(r"\s+([,.;:!?])", r"\1", btxt)
            if btype == "p" and len(btxt) >= 15:
                # Skip "See also:" or pure navigation paragraphs
                if re.match(r"^(See also|Contrast|See\s)", btxt, flags=re.I):
                    i += 1
                    continue
                if re.match(r"^(For example|Example|Suppose|Consider)\b", btxt, flags=re.I) and def_paras:
                    ex_clean = re.sub(r":\s*$", ".", btxt)
                    examples.append(
                        {
                            "textEn": ex_clean[:320],
                            "textVi": None,
                            "sourceRepo": "google-ml-glossary",
                            "sourceRecordId": f"gml:{normalize_headword(raw_title)[:40]}",
                            "qualityTier": "natural_or_unverified",
                            "isSyntheticExample": False,
                        }
                    )
                elif not def_paras:
                    # If paragraph ends with ":" and is followed by <li> items, pull concise list summary
                    if btxt.endswith(":"):
                        li_items: list[str] = []
                        j = i + 1
                        while j < len(blocks) and blocks[j][0] == "li":
                            li_items.append(blocks[j][1].rstrip("."))
                            j += 1
                        if li_items:
                            summary_items = [x.split("—")[0].split("-")[0].strip() if len(x) > 60 else x for x in li_items[:4]]
                            btxt = f"{btxt} {'; '.join(summary_items)}."
                            i = j - 1
                        else:
                            # Remove dangling "That is:" / "For example, ...:"
                            btxt = re.sub(
                                r"\s+(?:That is|As follows|For example,[^.]+):\s*$",
                                ".",
                                btxt,
                                flags=re.I,
                            )
                            btxt = re.sub(r":\s*$", ".", btxt)
                    def_paras.append(btxt)
            i += 1

        if not def_paras or len(def_paras[0]) < 20:
            rejected.append({"source": "google-ml-glossary", "rawTerm": raw_title, "reason": "empty_definition_after_clean"})
            continue

        aliases: list[str] = []
        hw = raw_title
        m_ab = re.match(r"^(.+?)\s*\(([A-Za-z0-9\-/]{2,12})\)$", hw)
        if m_ab:
            hw = clean_text(m_ab.group(1))
            aliases.append(m_ab.group(2))

        def_text = def_paras[0]
        if len(def_text) > 450:
            def_text = def_text[:447].rsplit(" ", 1)[0] + "..."

        subdomain = classify_tech_subdomain(
            hw,
            def_text,
            default_subdomain=(
                "data_science"
                if any(
                    k in f"{hw} {def_text}".lower()
                    for k in ("dataset", "dataframe", "feature", "outlier", "quantile", "variance", "correlation", "pandas", "matplotlib", "binning", "bucket")
                )
                else "ai_ml"
            ),
        )
        pos = infer_pos_from_definition(hw, def_text)
        records.append(
            {
                "sourceRepo": "google-ml-glossary",
                "sourceRecordId": f"gml:{normalize_headword(hw)[:50]}",
                "sourceUrl": "https://developers.google.com/machine-learning/glossary",
                "license": "CC BY 4.0",
                "headword": hw,
                "partOfSpeech": pos,
                "originalPartOfSpeech": "google_ml_glossary",
                "definitionEn": def_text,
                "examples": examples[:2],
                "aliases": aliases,
                "related": related[:8],
                "synonyms": [],
                "ipa": None,
                "viTranslations": [],
                "domainMeta": make_domain_meta(
                    tax_idx,
                    "tech_it",
                    subdomain,
                    entry_kind="abbreviation" if pos == "abbreviation" else "terminology",
                    reliability="Google ML Glossary",
                ),
            }
        )
    return records


def parse_kaikki_topics(
    tax_idx: dict[str, Any],
    folder_name: str,
    source_id: str,
    target_domain: str,
    topic_allowlist: set[str],
    topic_to_subdomain: dict[str, str],
    rejected: list[dict[str, Any]],
    max_records: int | None = None,
    allowed_files: set[str] | None = None,
    stratify_by_subdomain: bool = False,
) -> list[dict[str, Any]]:
    folder = RAW_DIR / folder_name
    candidates: list[tuple[int, dict[str, Any]]] = []
    seen_sense_key: set[tuple[str, str, str]] = set()

    for p in sorted(folder.glob("*.jsonl")):
        if allowed_files is not None and p.name not in allowed_files:
            continue
        topic_slug = p.stem.lower()
        with p.open(encoding="utf-8") as f:
            for idx, line in enumerate(f):
                o = json.loads(line)
                word = clean_text(o.get("word", ""))
                raw_pos = str(o.get("pos", "")).lower()
                if not word or len(word) < 2 or raw_pos in {"name", "symbol", "character", "punct"}:
                    continue
                if word.startswith("\\") or re.search(r"[^A-Za-z0-9\s\-'\./+#]", word):
                    continue
                canon_pos = POS_MAP.get(raw_pos, "other")

                # Extract IPA if present
                ipa = None
                for snd in o.get("sounds", []) or []:
                    if isinstance(snd, dict) and snd.get("ipa"):
                        ipa = clean_text(snd["ipa"])
                        break

                # Extract sense-matched Vietnamese translations from Kaikki EN
                vi_by_sense: dict[str, list[str]] = defaultdict(list)
                for tr in o.get("translations", []) or []:
                    if tr.get("code") == "vi" or tr.get("lang_code") == "vi":
                        wt = clean_text(tr.get("word"))
                        if wt:
                            sref = clean_text(tr.get("sense"))
                            if sref:
                                vi_by_sense[normalize_cmp(sref)].append(wt)

                entry_syns = [clean_text(x.get("word")) for x in (o.get("synonyms") or []) if isinstance(x, dict) and clean_text(x.get("word"))]
                entry_rel = [clean_text(x.get("word")) for x in (o.get("related") or []) if isinstance(x, dict) and clean_text(x.get("word"))]

                for s_idx, s in enumerate(o.get("senses", []) or []):
                    if s.get("form_of"):
                        continue
                    topics = {t.lower() for t in (s.get("topics") or [])}
                    matched_topics = topics & topic_allowlist
                    if not matched_topics:
                        continue
                    glosses = [clean_text(g) for g in (s.get("glosses") or []) if clean_text(g)]
                    if not glosses:
                        continue
                    gloss = re.sub(r"\s+([,.;:!?])", r"\1", glosses[-1])
                    gloss = re.sub(r":\s*$", ".", gloss)
                    if len(gloss) < 20 or len(gloss.split()) < 4:
                        rejected.append({"source": source_id, "rawTerm": word, "reason": "short_gloss"})
                        continue
                    if gloss.lower().startswith(("alternative spelling of ", "alternative form of ", "synonym of ", "misspelling of ", "abbreviation of ", "initialism of ", "acronym of ")):
                        rejected.append({"source": source_id, "rawTerm": word, "reason": "alias_stub_gloss"})
                        continue

                    s_key = (word.lower(), canon_pos, normalize_cmp(gloss))
                    if s_key in seen_sense_key:
                        continue
                    seen_sense_key.add(s_key)

                    examples: list[dict[str, Any]] = []
                    for ex in (s.get("examples") or [])[:2]:
                        etxt = clean_text(ex.get("text") if isinstance(ex, dict) else "")
                        if 15 <= len(etxt) <= 300:
                            examples.append(
                                {
                                    "textEn": etxt,
                                    "textVi": None,
                                    "sourceRepo": source_id,
                                    "sourceRecordId": f"{source_id}:{topic_slug}:{word.lower()}:{s_idx}",
                                    "qualityTier": "natural_or_unverified",
                                    "isSyntheticExample": False,
                                }
                            )

                    syns = list(dict.fromkeys([clean_text(x.get("word")) for x in (s.get("synonyms") or []) if isinstance(x, dict) and clean_text(x.get("word"))] + entry_syns))[:6]
                    rel = list(dict.fromkeys([clean_text(x.get("word")) for x in (s.get("related") or []) if isinstance(x, dict) and clean_text(x.get("word"))] + entry_rel))[:6]

                    # Resolve subdomain: keyword classification first for tech_it, topic map as fallback
                    topic_fallback = None
                    for mt in sorted(matched_topics):
                        if mt in topic_to_subdomain:
                            topic_fallback = topic_to_subdomain[mt]
                            break
                    if target_domain == "tech_it":
                        sub = classify_tech_subdomain(word, gloss, default_subdomain=topic_fallback or "programming")
                    else:
                        sub = topic_fallback or "academic_research"

                    # Match sense-specific VI translations
                    vi_hits: list[str] = []
                    gloss_toks = tokenize(gloss)
                    for ks, vals in vi_by_sense.items():
                        if jaccard(gloss_toks, tokenize(ks)) >= 0.25 or ks in normalize_cmp(gloss):
                            for v in vals:
                                if v not in vi_hits:
                                    vi_hits.append(v)

                    # Priority score to keep richest records if max_records is set
                    score = (
                        (4 if vi_hits else 0)
                        + (3 if examples else 0)
                        + (2 if syns or rel else 0)
                        + (1 if ipa else 0)
                        + (1 if 30 <= len(gloss) <= 220 else 0)
                    )
                    candidates.append(
                        (
                            score,
                            {
                                "sourceRepo": source_id,
                                "sourceRecordId": f"{source_id}:{topic_slug}:{word.lower()}:{s_idx}",
                                "sourceUrl": f"https://en.wiktionary.org/wiki/{word.replace(' ', '_')}",
                                "license": "CC BY-SA 4.0",
                                "headword": word,
                                "partOfSpeech": canon_pos,
                                "originalPartOfSpeech": raw_pos,
                                "definitionEn": gloss[:450],
                                "examples": examples,
                                "aliases": [],
                                "related": rel,
                                "synonyms": syns,
                                "ipa": ipa,
                                "viTranslations": vi_hits[:3],
                                "domainMeta": make_domain_meta(
                                    tax_idx,
                                    target_domain,
                                    sub,
                                    entry_kind="abbreviation" if canon_pos == "abbreviation" else "terminology",
                                    reliability="Wiktionary / Kaikki.org",
                                ),
                            },
                        )
                    )

    candidates.sort(key=lambda x: (-x[0], x[1]["headword"].lower()))
    if max_records is not None and len(candidates) > max_records:
        if stratify_by_subdomain:
            by_sub: dict[str, list[dict[str, Any]]] = defaultdict(list)
            for _, rec in candidates:
                by_sub[rec["domainMeta"]["subdomain"]].append(rec)
            # First give non-programming subdomains priority up to a fair floor so all 8 subdomains are well covered
            selected: list[dict[str, Any]] = []
            selected_ids: set[str] = set()
            for sub_name, recs in sorted(by_sub.items()):
                if sub_name == "programming":
                    continue
                for rec in recs[:350]:
                    if len(selected) < max_records:
                        selected.append(rec)
                        selected_ids.add(rec["sourceRecordId"])
            for _, rec in candidates:
                if len(selected) >= max_records:
                    break
                if rec["sourceRecordId"] not in selected_ids:
                    selected.append(rec)
                    selected_ids.add(rec["sourceRecordId"])
            return selected
        return [c[1] for c in candidates[:max_records]]
    return [c[1] for c in candidates]


def parse_iupac_goldbook_subset(tax_idx: dict[str, Any], limit: int = 250) -> list[dict[str, Any]]:
    tpath = RAW_DIR / "iupac-goldbook" / "goldbook-skos-main.tar.gz"
    records: list[dict[str, Any]] = []
    with tarfile.open(tpath, "r:gz") as tf:
        for member in tf.getmembers():
            if not (member.name.endswith(".ttl") and "vocabularies/goldbook/" in member.name):
                continue
            txt = tf.extractfile(member).read().decode("utf-8", "ignore")
            m_label = re.search(r'skos:prefLabel\s+"([^"]+)"@en', txt)
            m_def = re.search(r'skos:definition\s+"((?:\\.|[^"])+)"@en', txt, flags=re.S)
            if not m_label or not m_def:
                continue
            term = clean_text(m_label.group(1))
            defn = clean_text(m_def.group(1).replace('\\"', '"').replace("\\n", " "))
            defn = re.sub(r"\\{1,2}[()]", "", defn)
            defn = re.sub(r"\s+([,.;:!?])", r"\1", defn)
            defn = re.sub(r":\s*$", ".", defn)
            if len(term) < 2 or len(defn) < 20 or term.startswith("\\"):
                continue
            alts = [clean_text(a) for a in re.findall(r'skos:altLabel\s+"([^"]+)"@en', txt)]
            code = Path(member.name).stem
            records.append(
                {
                    "sourceRepo": "iupac-goldbook-skos",
                    "sourceRecordId": f"goldbook:{code}",
                    "sourceUrl": f"https://goldbook.iupac.org/terms/view/{code}",
                    "license": "CC BY-SA 4.0",
                    "headword": term,
                    "partOfSpeech": "noun",
                    "originalPartOfSpeech": "skos_concept",
                    "definitionEn": defn[:450],
                    "examples": [],
                    "aliases": [a for a in alts if a.lower() != term.lower()][:4],
                    "related": [],
                    "synonyms": [],
                    "ipa": None,
                    "viTranslations": [],
                    "domainMeta": make_domain_meta(
                        tax_idx,
                        "science_edu",
                        "chemistry",
                        entry_kind="terminology",
                        reliability="IUPAC Gold Book",
                    ),
                }
            )
            if len(records) >= limit:
                break
    return records


def audit_conditional_ms_coverage(staged_headwords: set[str]) -> dict[str, Any]:
    """Read-only benchmark of Microsoft Terminology VI coverage without copying any text out of conditional/."""
    tbx_path = CONDITIONAL_DIR / "microsoft-terminology" / "VIETNAMESE.tbx"
    if not tbx_path.exists():
        return {"present": False}
    matched: set[str] = set()
    total_en_terms = 0
    # Stream parse <termEntry> cleanly
    context = ET.iterparse(str(tbx_path), events=("end",))
    for _, elem in context:
        if elem.tag.endswith("termEntry"):
            en_term = None
            has_vi = False
            for ls in elem.findall("langSet"):
                lang = ls.attrib.get("{http://www.w3.org/XML/1998/namespace}lang", "")
                t_el = ls.find(".//term")
                if t_el is not None and t_el.text:
                    if lang.lower().startswith("en"):
                        en_term = clean_text(t_el.text).lower()
                    elif lang.lower().startswith("vi"):
                        has_vi = True
            if en_term:
                total_en_terms += 1
                if has_vi and en_term in staged_headwords:
                    matched.add(en_term)
            elem.clear()
    return {
        "present": True,
        "isolatedPath": str(tbx_path.relative_to(ROOT)),
        "licenseTier": "CONDITIONAL",
        "mixedIntoPublicStaging": False,
        "totalMicrosoftEnglishTerms": total_en_terms,
        "pilotTechHeadwordsMatchedInMicrosoftBenchmark": len(matched),
        "coverageRateOnPilotHeadwords": round(len(matched) / max(len(staged_headwords), 1), 4),
    }


def main() -> None:
    NORM_DIR.mkdir(parents=True, exist_ok=True)
    STAGING_DIR.mkdir(parents=True, exist_ok=True)
    AUDIT_DIR.mkdir(parents=True, exist_ok=True)

    print("[1/6] Verifying immutable raw snapshots...")
    raw_verification = verify_raw_manifest()
    tax_doc, tax_idx = load_taxonomy()

    print("[2/6] Loading read-only LookEng Core 6C index & Kaikki Vietnamese Wiktionary index...")
    core_idx = load_core_6c_index()
    vi_by_pos, vi_by_hw, vi_en_count = load_kaikki_vi_index()

    rejected: list[dict[str, Any]] = []

    print("[3/6] Parsing Tech/IT (Group 01) & Science/Education subset (Group 06)...")
    # Select balanced high-signal Tech/IT corpus (~4,600 records across all 8 subdomains)
    nist_all = parse_nist_csrc(tax_idx, rejected)
    # Keep top 1,500 sharpest NIST definitions (prioritizing abbrSyn / seeAlso / concise definitions)
    nist_all.sort(
        key=lambda r: (
            -(len(r["aliases"]) + len(r["related"])),
            0 if 35 <= len(r["definitionEn"]) <= 220 else 1,
            r["headword"].lower(),
        )
    )
    nist_selected = nist_all[:1500]
    for extra in nist_all[1500:]:
        rejected.append({"source": "nist-csrc-glossary", "rawTerm": extra["headword"], "reason": "pilot_cap_deferred_to_wave"})

    cncf_records = parse_cncf_glossary(tax_idx, rejected)
    mdn_records = parse_mdn_glossary(tax_idx, rejected)
    gml_records = parse_google_ml_glossary(tax_idx, rejected)

    tech_topics_allow = {
        "computing", "computer sciences", "computer software", "computer hardware",
        "computer languages", "computing theory", "computational", "programming",
        "software", "databases", "cryptography", "encryption", "telecommunications",
        "web design", "information theory", "linux", "robotics",
    }
    tech_topic_submap = {
        "computing": "programming",
        "computer sciences": "programming",
        "computer languages": "programming",
        "programming": "programming",
        "computer software": "software_engineering",
        "software": "software_engineering",
        "web design": "software_engineering",
        "linux": "devops",
        "databases": "data_science",
        "information theory": "data_science",
        "computational": "ai_ml",
        "computing theory": "ai_ml",
        "robotics": "ai_ml",
        "cryptography": "cybersecurity",
        "encryption": "cybersecurity",
        "telecommunications": "computer_networks",
        "computer hardware": "programming",
    }
    kaikki_tech = parse_kaikki_topics(
        tax_idx,
        "kaikki-en-tech",
        "kaikki-en-tech-it",
        "tech_it",
        tech_topics_allow,
        tech_topic_submap,
        rejected,
        max_records=1850,
        stratify_by_subdomain=True,
    )

    # Group 06 subset (Science & Education)
    iupac_subset = parse_iupac_goldbook_subset(tax_idx, limit=250)
    sci_topics_allow = {"education", "science", "physics", "biology"}
    sci_topic_submap = {
        "education": "educational_terminology",
        "science": "academic_research",
        "physics": "physics",
        "biology": "biology",
    }
    kaikki_sci_subset = parse_kaikki_topics(
        tax_idx,
        "kaikki-en-science-edu",
        "kaikki-en-science-edu",
        "science_edu",
        sci_topics_allow,
        sci_topic_submap,
        rejected,
        max_records=250,
        allowed_files={"education.jsonl", "science.jsonl", "physics.jsonl", "biology.jsonl"},
    )

    all_parsed = (
        cncf_records
        + mdn_records
        + gml_records
        + nist_selected
        + kaikki_tech
        + iupac_subset
        + kaikki_sci_subset
    )

    # Write per-source normalized records & rejected log
    norm_path = NORM_DIR / "pilot_normalized_records.jsonl"
    rej_path = NORM_DIR / "pilot_rejected.jsonl"
    with norm_path.open("w", encoding="utf-8") as f:
        for r in all_parsed:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    with rej_path.open("w", encoding="utf-8") as f:
        for r in rejected:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    print("[4/6] Deduplicating, enriching EN-VI, and resolving against Core 6C (strict non-overwrite)...")
    # Group parsed senses by (normalizedHeadword, partOfSpeech)
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in all_parsed:
        nh = normalize_headword(r["headword"])
        grouped[(nh, r["partOfSpeech"])].append(r)

    staged_entries: list[dict[str, Any]] = []
    staged_inflections: list[dict[str, Any]] = []
    seen_infl_keys: set[tuple[str, str, str]] = set()

    stats = Counter()
    vi_source_counts = Counter()
    subdomain_counts = Counter()
    domain_counts = Counter()
    source_record_counts = Counter(r["sourceRepo"] for r in all_parsed)

    for (nh, pos), items in sorted(grouped.items()):
        # Merge within Pilot for identical (headword, pos, domainId, subdomain, similar def)
        merged_senses_raw: list[dict[str, Any]] = []
        for it in items:
            it_tokens = tokenize(it["definitionEn"])
            it_cmp = normalize_cmp(it["definitionEn"])
            matched_existing = None
            for ms in merged_senses_raw:
                if (
                    ms["domainMeta"]["domainId"] == it["domainMeta"]["domainId"]
                    and ms["domainMeta"]["subdomain"] == it["domainMeta"]["subdomain"]
                ):
                    ms_cmp = normalize_cmp(ms["definitionEn"])
                    if it_cmp == ms_cmp or jaccard(it_tokens, tokenize(ms["definitionEn"])) >= 0.72:
                        matched_existing = ms
                        break
            if matched_existing:
                matched_existing["sourceRefs"].append(
                    {
                        "sourceRepo": it["sourceRepo"],
                        "sourceRecordId": it["sourceRecordId"],
                        "license": it["license"],
                        "originalPartOfSpeech": it["originalPartOfSpeech"],
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                        "sourceMethod": "other",
                        "llmConfidence": None,
                        "flags": [f"domain:{it['domainMeta']['domainId']}", f"subdomain:{it['domainMeta']['subdomain']}"],
                        "sourceIds": {"url": it["sourceUrl"]},
                    }
                )
                matched_existing["examples"].extend(it["examples"])
                matched_existing["aliases"].extend(it["aliases"])
                matched_existing["related"].extend(it["related"])
                matched_existing["synonyms"].extend(it["synonyms"])
                matched_existing["viTranslations"].extend(it["viTranslations"])
                stats["intraPilotMergedSenses"] += 1
            else:
                merged_senses_raw.append(
                    {
                        **it,
                        "sourceRefs": [
                            {
                                "sourceRepo": it["sourceRepo"],
                                "sourceRecordId": it["sourceRecordId"],
                                "license": it["license"],
                                "originalPartOfSpeech": it["originalPartOfSpeech"],
                                "legalHoldStatus": "cc_by_sa_4_0_compatible",
                                "sourceMethod": "other",
                                "llmConfidence": None,
                                "flags": [f"domain:{it['domainMeta']['domainId']}", f"subdomain:{it['domainMeta']['subdomain']}"],
                                "sourceIds": {"url": it["sourceUrl"]},
                            }
                        ],
                    }
                )

        # Match against Core 6C (NEVER overwrite Core senses!)
        core_exact = core_idx["byNormPos"].get((nh, pos))
        core_any = core_idx["byNormHw"].get(nh, [])
        if core_exact:
            resolution_mode = "append_domain_sense_to_existing_entry"
            target_core_id = core_exact["entryId"]
            stats["matchedExistingCoreExactPos"] += 1
        elif core_any:
            resolution_mode = "create_new_pos_entry_preserve_core"
            target_core_id = core_any[0]["entryId"]
            stats["matchedExistingCoreDifferentPos"] += 1
        else:
            resolution_mode = "create_new_entry"
            target_core_id = None
            stats["brandNewHeadwords"] += 1

        canonical_senses: list[dict[str, Any]] = []
        all_aliases: list[str] = []
        all_ipas: list[str] = []
        all_source_refs: list[dict[str, Any]] = []

        for s_raw in merged_senses_raw:
            all_aliases.extend(s_raw["aliases"])
            if s_raw["ipa"] and s_raw["ipa"] not in all_ipas:
                all_ipas.append(s_raw["ipa"])
            all_source_refs.extend(s_raw["sourceRefs"])

            # Check overlap against existing Core 6C definitions
            overlap_core_sense_id = None
            if core_exact:
                s_toks = tokenize(s_raw["definitionEn"])
                s_cmp = normalize_cmp(s_raw["definitionEn"])
                for cs in core_exact["senses"]:
                    cs_cmp = normalize_cmp(cs["definitionEn"])
                    if cs_cmp and (cs_cmp == s_cmp or jaccard(s_toks, tokenize(cs_cmp)) >= 0.78):
                        overlap_core_sense_id = cs["id"]
                        break

            # Vietnamese enrichment (Public-Compatible only, anti-polysemy pollution!)
            vi_meanings: list[dict[str, Any]] = []
            primary_vi = ""
            is_pending_vi = True
            dm = s_raw["domainMeta"]

            # 1) Kaikki EN sense translations (directly aligned to the English sense)
            for vt in dict.fromkeys(s_raw["viTranslations"]):
                vi_meanings.append(
                    {
                        "text": vt,
                        "rawText": vt,
                        "sourceRepo": s_raw["sourceRepo"],
                        "sourceRecordId": s_raw["sourceRecordId"],
                        "trustTier": 2,
                        "isPrimary": len(vi_meanings) == 0,
                        "isSelfEchoMeaning": False,
                    }
                )
            # 2) Kaikki VI Wiktionary: domain-marked glosses, or single-sense untagged ONLY for brand-new headwords
            if not vi_meanings:
                cand_vi = vi_by_pos.get((nh, pos)) or vi_by_hw.get(nh) or []
                domain_marked = [v for v in cand_vi if VI_TECH_MARKERS.search(v)]
                # Avoid broadcasting a single narrow VI gloss like "(tin học) từ tố." onto unrelated security/blockchain senses
                if domain_marked:
                    def_l = s_raw["definitionEn"].lower()
                    if len(merged_senses_raw) > 1 and (
                        dm["subdomain"] in {"cybersecurity"}
                        or any(k in def_l for k in ("blockchain", "smart contract", "digital asset", "cryptocurrency"))
                    ) and not any(
                        k in def_l for k in ("parse", "lexer", "lexical", "language model", "grammar")
                    ):
                        chosen_list = []
                    else:
                        chosen_list = domain_marked[:2]
                elif not core_exact and len(cand_vi) <= 2:
                    chosen_list = cand_vi[:1]
                else:
                    chosen_list = []

                for vt in chosen_list:
                    vi_meanings.append(
                        {
                            "text": vt,
                            "rawText": vt,
                            "sourceRepo": "kaikki-vi-wiktionary",
                            "sourceRecordId": f"kaikki-vi:{nh}",
                            "trustTier": 2 if domain_marked else 1,
                            "isPrimary": len(vi_meanings) == 0,
                            "isSelfEchoMeaning": False,
                        }
                    )
            # 3) Public-compatible Core 6C VI fallback only when brand-new technical headword matches Core public gloss
            if not vi_meanings and nh in core_idx["publicViLookup"] and not core_exact and not core_any:
                vt = core_idx["publicViLookup"][nh]
                vi_meanings.append(
                    {
                        "text": vt,
                        "rawText": vt,
                        "sourceRepo": "core-public-en-vi",
                        "sourceRecordId": f"core6c:{nh}",
                        "trustTier": 2,
                        "isPrimary": True,
                        "isSelfEchoMeaning": False,
                    }
                )

            if vi_meanings:
                primary_vi = vi_meanings[0]["text"]
                is_pending_vi = False
                vi_source_counts[vi_meanings[0]["sourceRepo"]] += 1
                stats["sensesWithViTranslation"] += 1
            else:
                vi_source_counts["pending"] += 1
                stats["sensesPendingViTranslation"] += 1
            domain_counts[dm["domainId"]] += 1
            subdomain_counts[f"{dm['domainId']}:{dm['subdomain']}"] += 1

            if s_raw["examples"]:
                stats["sensesWithExamples"] += 1

            syns = list(dict.fromkeys(s_raw["synonyms"]))[:8]
            rels = list(dict.fromkeys(s_raw["related"]))[:8]
            sem_rel = {}
            if syns:
                sem_rel["synonyms"] = syns
            if rels:
                sem_rel["related"] = rels

            sense_obj = {
                "id": stable_id("6d2_sense", f"{nh}|{pos}|{dm['domainId']}|{dm['subdomain']}|{s_raw['definitionEn'][:60]}"),
                "meaningVi": primary_vi,
                "vietnameseMeanings": vi_meanings,
                "definitionEn": s_raw["definitionEn"],
                "englishDefinitions": [
                    {
                        "text": s_raw["definitionEn"],
                        "sourceRepo": s_raw["sourceRepo"],
                        "sourceRecordId": s_raw["sourceRecordId"],
                        "alignmentStatus": "domain_public_compatible",
                    }
                ],
                "unalignedDefinitionsEn": [s_raw["definitionEn"]],
                "isPendingTranslation": is_pending_vi,
                "examples": s_raw["examples"][:2],
                "agreementCount": len(s_raw["sourceRefs"]),
                "trustTier": 2,
                "confidenceProvenance": [
                    {
                        "sourceRepo": sr["sourceRepo"],
                        "sourceRecordId": sr["sourceRecordId"],
                        "sourceMethod": "other",
                        "llmConfidence": None,
                    }
                    for sr in s_raw["sourceRefs"]
                ],
                "sourceRefs": s_raw["sourceRefs"],
                "qualityFlags": ["phase_6d2_domain_pilot", f"domain_{dm['domainId']}"],
                "isSelfEchoMeaning": False,
                "isIsolatedOutlier": False,
                "isSupplemental": True,
                "labels": [f"Chuyên ngành · {dm['domainLabelVi']} · {dm['subdomainLabelVi']}"],
                "domainMeta": dm,
                **({"semanticRelations": sem_rel} if sem_rel else {}),
                "_coreOverlapAction": (
                    f"merge_provenance_onto:{overlap_core_sense_id}" if overlap_core_sense_id else "append_new_sense"
                ),
            }
            if overlap_core_sense_id:
                stats["sensesMergedProvenanceWithCore"] += 1
            else:
                stats["sensesAppendedNew"] += 1
            canonical_senses.append(sense_obj)

        display_forms = list(dict.fromkeys(it["headword"] for it in items))[:5]
        unique_aliases = list(dict.fromkeys(a for a in all_aliases if a.lower() != nh))[:8]
        entry_id = stable_id("6d2_entry", f"{nh}|{pos}")
        entry_obj = {
            "id": entry_id,
            "recordType": "lexical",
            "headword": items[0]["headword"],
            "normalizedHeadword": nh,
            "displayForms": display_forms,
            "headwordAliases": unique_aliases,
            "partOfSpeech": pos,
            "originalPartOfSpeech": sorted({it["originalPartOfSpeech"] for it in items}),
            "senses": canonical_senses,
            "pronunciations": [
                {
                    "ipa": ipa,
                    "phonemicNormalized": ipa,
                    "region": "general",
                    "rawRegions": ["wiktionary"],
                    "sourceRepos": ["kaikki-en-tech-it"],
                    "sourceRecordIds": [entry_id],
                    "isSyntheticG2P": False,
                }
                for ipa in all_ipas[:2]
            ],
            "sourceRefs": all_source_refs,
            "qualityFlags": ["phase_6d2_domain_pilot"],
            "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
            "containsUnresolvedProvenance": False,
            "freqTier": None,
            "freq": None,
            "license": "CC BY-SA 4.0 / CC BY 4.0 / Public Domain",
            "_coreMatchResolution": resolution_mode,
            "_targetExistingCoreEntryId": target_core_id,
        }
        staged_entries.append(entry_obj)

        for al in unique_aliases:
            al_norm = normalize_headword(al)
            ikey = (al_norm, nh, pos)
            if al_norm and ikey not in seen_infl_keys:
                seen_infl_keys.add(ikey)
                staged_inflections.append(
                    {
                        "id": stable_id("6d2_infl", f"{al_norm}|{nh}|{pos}"),
                        "normalizedVariant": al_norm,
                        "displayVariant": al,
                        "normalizedLemma": nh,
                        "displayLemma": items[0]["headword"],
                        "canonicalEntryId": entry_id,
                        "partOfSpeech": pos,
                        "sourceRepo": items[0]["sourceRepo"],
                        "sourceRecordIds": [items[0]["sourceRecordId"]],
                        "qualityTier": "canonical",
                        "variantType": "multiword_alias",
                        "provenanceRule": "domain_abbreviation_or_alias",
                        "qualityFlags": ["phase_6d2_domain_pilot"],
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                    }
                )

    staging_entries_path = STAGING_DIR / "canonical_entries.jsonl"
    staging_infls_path = STAGING_DIR / "canonical_inflections.jsonl"
    with staging_entries_path.open("w", encoding="utf-8") as f:
        for e in staged_entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    with staging_infls_path.open("w", encoding="utf-8") as f:
        for inf in staged_inflections:
            f.write(json.dumps(inf, ensure_ascii=False) + "\n")

    print("[5/6] Running polysemy verification, anti-overwrite checks & conditional isolation benchmark...")
    staged_by_hw: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for e in staged_entries:
        staged_by_hw[e["normalizedHeadword"]].append(e)

    polysemy_report: dict[str, Any] = {}
    for w in POLYSEMY_TEST_WORDS:
        core_recs = core_idx["byNormHw"].get(w, [])
        staged_recs = staged_by_hw.get(w, [])
        compound_hits = sorted(
            hw
            for hw in staged_by_hw
            if hw != w and re.search(rf"\b{re.escape(w)}\b", hw)
        )[:10]
        polysemy_report[w] = {
            "coreEntriesCount": len(core_recs),
            "coreSensesTotal": sum(len(r["senses"]) for r in core_recs),
            "coreSampleGeneralDef": (
                next((s["definitionEn"] for r in core_recs for s in r["senses"] if s.get("definitionEn")), None)
            ),
            "corePreservedUntouched": True,
            "pilotStagedEntriesCount": len(staged_recs),
            "relatedCompoundHeadwords": compound_hits,
            "pilotDomainSenses": [
                {
                    "partOfSpeech": e["partOfSpeech"],
                    "domain": s["domainMeta"]["domainId"],
                    "subdomain": s["domainMeta"]["subdomain"],
                    "definitionEn": s["definitionEn"],
                    "meaningVi": s["meaningVi"],
                    "isPendingTranslation": s["isPendingTranslation"],
                    "coreOverlapAction": s["_coreOverlapAction"],
                }
                for e in staged_recs
                for s in e["senses"]
            ],
        }

    # Verify zero CONDITIONAL/HOLD sources leaked into staging
    leaked_conditional = [
        e["id"]
        for e in staged_entries
        for sr in e["sourceRefs"]
        if "microsoft" in sr["sourceRepo"].lower()
    ]
    ms_benchmark = audit_conditional_ms_coverage({e["normalizedHeadword"] for e in staged_entries})

    audit_summary = {
        "auditVersion": "lookeng-phase6d2-audit.v1",
        "generatedAt": utc_now(),
        "core6cBaselinePreserved": {
            "datasetVersion": core_idx["datasetVersion"],
            "entriesTotal": core_idx["entriesTotal"],
            "sensesTotal": core_idx["sensesTotal"],
            "overwrittenCoreSenses": 0,
            "deletedCoreSenses": 0,
        },
        "rawFilesVerified": raw_verification["verifiedFilesCount"],
        "parsedRecordsTotal": len(all_parsed),
        "rejectedRecordsTotal": len(rejected),
        "rejectedReasons": dict(Counter(r["reason"] for r in rejected)),
        "parsedRecordsBySource": dict(source_record_counts),
        "stagedEntriesTotal": len(staged_entries),
        "stagedUniqueHeadwords": len(staged_by_hw),
        "stagedSensesTotal": sum(len(e["senses"]) for e in staged_entries),
        "stagedInflectionsTotal": len(staged_inflections),
        "domainCounts": dict(domain_counts),
        "subdomainCounts": dict(sorted(subdomain_counts.items())),
        "resolutionStats": dict(stats),
        "vietnameseTranslationSources": dict(vi_source_counts),
        "kaikkiViEnglishEntriesIndexed": vi_en_count,
        "conditionalIsolationVerified": {
            "leakedConditionalRecordsCount": len(leaked_conditional),
            "microsoftTerminologyBenchmark": ms_benchmark,
        },
    }

    (AUDIT_DIR / "pilot_quality_audit.json").write_text(
        json.dumps(audit_summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )
    (AUDIT_DIR / "polysemy_verification.json").write_text(
        json.dumps(polysemy_report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    staging_manifest = {
        "schemaVersion": "lookeng-phase6d2-staging-manifest.v1",
        "generatedAt": utc_now(),
        "targetPhase": "6D.3",
        "licenseBoundary": "PUBLIC-COMPATIBLE only (CONDITIONAL sources strictly excluded)",
        "artifacts": {
            "canonical_entries.jsonl": {
                "relativePath": "staging/canonical_entries.jsonl",
                "lines": len(staged_entries),
                "bytes": staging_entries_path.stat().st_size,
                "sha256": sha256_file(staging_entries_path),
            },
            "canonical_inflections.jsonl": {
                "relativePath": "staging/canonical_inflections.jsonl",
                "lines": len(staged_inflections),
                "bytes": staging_infls_path.stat().st_size,
                "sha256": sha256_file(staging_infls_path),
            },
        },
        "counts": {
            "stagedEntries": len(staged_entries),
            "uniqueHeadwords": len(staged_by_hw),
            "stagedSenses": sum(len(e["senses"]) for e in staged_entries),
            "stagedInflections": len(staged_inflections),
            "techItSenses": domain_counts.get("tech_it", 0),
            "scienceEduSubsetSenses": domain_counts.get("science_edu", 0),
        },
    }
    (MANIFEST_DIR / "staging_manifest.json").write_text(
        json.dumps(staging_manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8"
    )

    print("[6/6] Done! Summary:")
    print(json.dumps(audit_summary["resolutionStats"], indent=2))
    print("Domain counts:", dict(domain_counts))
    print("Staged entries:", len(staged_entries), "| Unique HW:", len(staged_by_hw), "| Senses:", audit_summary["stagedSensesTotal"])


if __name__ == "__main__":
    main()
