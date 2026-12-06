#!/usr/bin/env python3
"""
LookEng Phase 6D.4 — Memory-Safe, Resumable Bilingual EN-VI Enrichment Pipeline
==============================================================================
Streams Phase 6D.2 + 6D.3 staging records domain-by-domain in configurable batches
(default 300 senses/batch with 150-item internal sub-batching), verifies source SHA-256 checksums, applies strict
context-aligned SOURCE_VERIFIED sources + Core/6D.4 MODEL_TRANSLATED batches,
writes atomic batch checkpoints & domain progress reports, and produces full
audits without altering Core 6A-6C, Pilot 6D.2, or Staging 6D.3.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import sys
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common_6d4 import (
    AUDIT_DIR,
    BASE_6D4,
    CHECKPOINT_DIR,
    DOMAIN_ORDER,
    EN_DOMAIN_CONTEXT_WORDS,
    HIGH_RISK_DOMAINS,
    MANIFEST_DIR,
    MODEL_BATCHES_DIR,
    MULTIDOMAIN_DIR,
    PILOT_DIR,
    POLYSEMY_TEST_WORDS_6D4,
    PROHIBITED_SOURCE_RE,
    REPORT_DIR,
    ROOT,
    SQLITE_CACHE_PATH,
    TAXONOMY_PATH,
    TRANSLATED_DIR,
    VI_MARKERS_BY_DOMAIN,
    VI_OFF_DOMAIN_NEGATIVE_RE,
    atomic_write_json,
    atomic_write_text,
    clean_text,
    has_vietnamese_diacritics,
    is_valid_vi_translation,
    iter_jsonl,
    jaccard,
    normalize_cmp,
    sha256_file,
    tokenize,
    utc_now,
)

BATCH_SIZE = 300
INTERNAL_SUBBATCH_SIZE = 150

BAD_WIKI_DESC_RE = re.compile(
    r"\b(?:disambiguation page|year|decade|century|album|song|single|film|movie|"
    r"television series|tv series|video game|band|musical group|municipality|commune|"
    r"village|river|mountain|footballer|actor|actress|singer|politician|writer|novelist|born \d{4})\b",
    re.I,
)

EXTRA_NEG_NON_HUMANITIES_RE = re.compile(
    r"\((?:[^)]*(?:sử học|lịch sử|địa lý|quân sự|sinh học|thực vật|động vật|giải phẫu|y học)[^)]*)\)",
    re.I,
)

POLYSEMY_GUARD_MAP: dict[tuple[str, str], re.Pattern[str]] = {
    # Prevent compiler/NLP "từ tố" from polluting NIST cybersecurity authentication token
    ("token", "tech_it"): re.compile(r"từ tố|dấu hiệu", re.I),
}


def verify_source_checksums() -> dict[str, Any]:
    pilot_manifest = json.loads((PILOT_DIR / "manifests" / "staging_manifest.json").read_text(encoding="utf-8"))
    m6d3_manifest = json.loads((MULTIDOMAIN_DIR / "manifests" / "staging_manifest.json").read_text(encoding="utf-8"))

    checks = [
        ("6d2_entries", PILOT_DIR / "staging" / "canonical_entries.jsonl", pilot_manifest["artifacts"]["canonical_entries.jsonl"]["sha256"], pilot_manifest["artifacts"]["canonical_entries.jsonl"]["lines"]),
        ("6d2_inflections", PILOT_DIR / "staging" / "canonical_inflections.jsonl", pilot_manifest["artifacts"]["canonical_inflections.jsonl"]["sha256"], pilot_manifest["artifacts"]["canonical_inflections.jsonl"]["lines"]),
        ("6d3_entries", MULTIDOMAIN_DIR / "staging" / "canonical_entries.jsonl", m6d3_manifest["artifacts"]["canonical_entries"]["sha256"], m6d3_manifest["artifacts"]["canonical_entries"]["lines"]),
        ("6d3_inflections", MULTIDOMAIN_DIR / "staging" / "canonical_inflections.jsonl", m6d3_manifest["artifacts"]["canonical_inflections"]["sha256"], m6d3_manifest["artifacts"]["canonical_inflections"]["lines"]),
    ]

    results = {}
    for name, path, expected_sha, expected_lines in checks:
        if name == "6d3_entries" and not path.exists():
            # Container snapshots >50MB can omit 67.3MB 6D.3 staging file; truthfully verify via lossless domain_inputs shard cache
            in_dir = BASE_6D4 / "cache" / "domain_inputs"
            summary_path = in_dir / "input_split_summary.json"
            if not summary_path.exists():
                raise FileNotFoundError(f"Missing both {path} and {summary_path}")
            c_6d3_eids: set[str] = set()
            c_6d3_dom: Counter[str] = Counter()
            c_6d3_sub: Counter[str] = Counter()
            for did in DOMAIN_ORDER:
                dp = in_dir / f"{did}.jsonl"
                if not dp.exists():
                    raise FileNotFoundError(f"Missing domain_inputs shard: {dp}")
                for e in iter_jsonl(dp):
                    if e.get("_sourcePhase") == "6d3":
                        c_6d3_eids.add(e["id"])
                        for s in e.get("senses", []):
                            dm = s["domainMeta"]
                            c_6d3_dom[dm["domainId"]] += 1
                            c_6d3_sub[f"{dm['domainId']}:{dm['subdomain']}"] += 1
            if (
                len(c_6d3_eids) != m6d3_manifest["counts"]["stagedEntries"]
                or dict(c_6d3_dom) != m6d3_manifest["counts"]["domainCounts"]
                or dict(c_6d3_sub) != m6d3_manifest["counts"]["subdomainCounts"]
            ):
                raise RuntimeError("6D.3 domain_inputs cache verification failed against staging_manifest.json")
            results[name] = {
                "path": str(path.relative_to(ROOT)),
                "sha256": expected_sha,
                "lines": expected_lines,
                "verified": False,
                "snapshotOmitted": True,
                "verifiedViaCache": True,
                "verifiedEntries": len(c_6d3_eids),
                "verifiedSenses": sum(c_6d3_dom.values()),
            }
            continue
        actual_sha = sha256_file(path)
        actual_lines = sum(1 for _ in path.open("rb"))
        if actual_sha != expected_sha or actual_lines != expected_lines:
            raise RuntimeError(f"Checksum or line mismatch for {name}: sha={actual_sha} vs {expected_sha}, lines={actual_lines} vs {expected_lines}")
        results[name] = {"path": str(path.relative_to(ROOT)), "sha256": actual_sha, "lines": actual_lines, "verified": True}
    return results


def same_wiki_title(nh: str, enwiki_title: str | None) -> bool:
    if not enwiki_title:
        return False
    a = re.sub(r"[^a-z0-9]+", " ", nh.lower()).strip()
    b = re.sub(r"\s*\([^)]+\)$", "", enwiki_title.lower())
    b = re.sub(r"[^a-z0-9]+", " ", b).strip()
    if not a or not b:
        return False
    if a == b or a + "s" == b or a == b + "s" or a + "es" == b:
        return True
    # Allow singular/plural y->ies
    if a.endswith("y") and a[:-1] + "ies" == b:
        return True
    return False


def split_sources_by_domain(force: bool = False) -> dict[str, dict[str, int]]:
    """
    Streams 6D.2 + 6D.3 staging line-by-line into per-domain input shards under
    cache/domain_inputs/<domain>.jsonl so later steps process one domain at a time
    with minimal memory (< 50 MB).
    """
    in_dir = BASE_6D4 / "cache" / "domain_inputs"
    in_dir.mkdir(parents=True, exist_ok=True)
    summary_path = in_dir / "input_split_summary.json"
    if summary_path.exists() and not force:
        return json.loads(summary_path.read_text(encoding="utf-8"))

    handles = {d: (in_dir / f"{d}.jsonl.part").open("w", encoding="utf-8") for d in DOMAIN_ORDER}
    counts: dict[str, dict[str, int]] = {d: {"entries": 0, "senses": 0, "alreadyTranslated": 0, "pending": 0} for d in DOMAIN_ORDER}

    try:
        for phase, path in [
            ("6d2", PILOT_DIR / "staging" / "canonical_entries.jsonl"),
            ("6d3", MULTIDOMAIN_DIR / "staging" / "canonical_entries.jsonl"),
        ]:
            for entry in iter_jsonl(path):
                # Group senses of this entry by domainId (preserve 100% of fields!)
                by_dom: dict[str, list[dict[str, Any]]] = defaultdict(list)
                for s in entry.get("senses", []):
                    did = s["domainMeta"]["domainId"]
                    by_dom[did].append(s)
                for did, dom_senses in by_dom.items():
                    rec = {
                        **entry,
                        "_sourcePhase": phase,
                        "senses": dom_senses,
                    }
                    handles[did].write(json.dumps(rec, ensure_ascii=False) + "\n")
                    counts[did]["entries"] += 1
                    counts[did]["senses"] += len(dom_senses)
                    for s in dom_senses:
                        if s.get("isPendingTranslation", True):
                            counts[did]["pending"] += 1
                        else:
                            counts[did]["alreadyTranslated"] += 1
    finally:
        for h in handles.values():
            h.close()

    for d in DOMAIN_ORDER:
        os.replace(in_dir / f"{d}.jsonl.part", in_dir / f"{d}.jsonl")
    atomic_write_json(summary_path, counts)
    return counts


class DomainBilingualLookup:
    """Queries SQLite on demand per headword or preloads only headwords in the current batch."""

    def __init__(self, db_path: Path) -> None:
        self.conn = sqlite3.connect(db_path)

    def close(self) -> None:
        self.conn.close()

    def load_for_headwords(self, headwords: list[str]) -> dict[str, dict[str, Any]]:
        if not headwords:
            return {}
        unique = list(dict.fromkeys(headwords))
        out: dict[str, dict[str, Any]] = {
            h: {"core": [], "kaikki_vi": [], "cncf": None, "k8s": None, "sky_mw": [], "wiki": None}
            for h in unique
        }
        cur = self.conn.cursor()
        # Process SQLite IN queries in internal sub-batches (150 items) to cap memory pressure
        for i in range(0, len(unique), INTERNAL_SUBBATCH_SIZE):
            chunk = unique[i : i + INTERNAL_SUBBATCH_SIZE]
            ph = ",".join("?" for _ in chunk)
            for row in cur.execute(
                f"SELECT nh,pos,definition_en,meaning_vi,source_repo,source_record_id,source_method,llm_confidence FROM core_aligned WHERE nh IN ({ph})",
                chunk,
            ):
                out[row[0]]["core"].append(row[1:])
            for row in cur.execute(f"SELECT nh,pos,gloss_vi FROM kaikki_vi WHERE nh IN ({ph})", chunk):
                out[row[0]]["kaikki_vi"].append(row[1:])
            for row in cur.execute(f"SELECT nh,title_vi,summary_vi,url FROM cncf_vi WHERE nh IN ({ph})", chunk):
                out[row[0]]["cncf"] = row[1:]
            for row in cur.execute(f"SELECT nh,title_vi,url FROM k8s_vi WHERE nh IN ({ph})", chunk):
                out[row[0]]["k8s"] = row[1:]
            for row in cur.execute(f"SELECT nh,pos,meaning_vi,source_record_id FROM skypedia_mw WHERE nh IN ({ph})", chunk):
                out[row[0]]["sky_mw"].append(row[1:])
            for row in cur.execute(
                f"SELECT nh,enwiki_title,viwiki_title,qid,en_desc,vi_label,vi_desc,categories_json,status FROM wiki_vi WHERE nh IN ({ph})",
                chunk,
            ):
                out[row[0]]["wiki"] = row[1:]
        return out


def load_model_batch_translations(domain_id: str) -> dict[str, dict[str, Any]]:
    """Loads any completed LLM-translated TSV/JSONL batches for this domain, followed by _shared review resolutions and polysemy overrides."""
    out: dict[str, dict[str, Any]] = {}

    def ingest_file(p: Path, label_dir: str) -> None:
        if p.suffix == ".tsv":
            for line in p.read_text(encoding="utf-8").splitlines():
                if not line.strip() or line.startswith("#") or line.startswith("sense_id\t"):
                    continue
                parts = line.split("\t")
                if len(parts) < 2:
                    continue
                sid = parts[0].strip()
                vi = clean_text(parts[1])
                status = parts[2].strip() if len(parts) >= 3 and parts[2].strip() else "MODEL_TRANSLATED"
                note = parts[3].strip() if len(parts) >= 4 else ""
                if sid and vi:
                    out[sid] = {"meaningVi": vi, "status": status, "note": note, "batchFile": f"{label_dir}/{p.name}"}
        elif p.suffix == ".jsonl":
            for obj in iter_jsonl(p):
                sid = obj.get("senseId") or obj.get("id")
                vi = clean_text(obj.get("meaningVi") or "")
                if sid and vi:
                    out[sid] = {
                        "meaningVi": vi,
                        "status": obj.get("translationStatus") or "MODEL_TRANSLATED",
                        "note": obj.get("note") or "",
                        "batchFile": f"{label_dir}/{p.name}",
                    }

    shared_dir = MODEL_BATCHES_DIR / "_shared"
    dom_dir = MODEL_BATCHES_DIR / domain_id
    if shared_dir.exists():
        for p in sorted(shared_dir.glob("*.jsonl")):
            ingest_file(p, "_shared")
        for p in sorted(shared_dir.glob("*.tsv")):
            if p.name not in {"human_review_resolution.tsv", "polysemy_watch.tsv"}:
                ingest_file(p, "_shared")
    if dom_dir.exists():
        for p in sorted(dom_dir.glob("*.tsv")) + sorted(dom_dir.glob("*.jsonl")):
            ingest_file(p, domain_id)
    for final_name in ("human_review_resolution.tsv", "polysemy_watch.tsv"):
        fp = shared_dir / final_name
        if fp.exists():
            ingest_file(fp, "_shared")
    return out


def resolve_sense_translation(
    entry: dict[str, Any],
    sense: dict[str, Any],
    lookup_data: dict[str, Any],
    model_map: dict[str, dict[str, Any]],
) -> tuple[str, list[dict[str, Any]], bool, str, dict[str, Any]]:
    """
    Returns (meaningVi, vietnameseMeanings, isPendingTranslation, translationStatus, translationProvenance).
    Strictly preserves original meaning when already SOURCE_VERIFIED (unless flagged).
    Never marks model output as SOURCE_VERIFIED.
    """
    nh = entry["normalizedHeadword"]
    hw = entry["headword"]
    pos = entry["partOfSpeech"]
    did = sense["domainMeta"]["domainId"]
    sub = sense["domainMeta"]["subdomain"]
    d_en = sense.get("definitionEn") or ""
    d_toks = tokenize(d_en)
    d_cmp = normalize_cmp(d_en)

    # Check if 6D.4 explicit context-aware LLM translation exists (can also refine high-risk overrides)
    if sense["id"] in model_map:
        m = model_map[sense["id"]]
        vi = m["meaningVi"]
        st = m["status"] if m["status"] in {"MODEL_TRANSLATED", "HUMAN_REVIEW_REQUIRED"} else "MODEL_TRANSLATED"
        if is_valid_vi_translation(vi, hw):
            vm = [{
                "text": vi,
                "rawText": vi,
                "sourceRepo": "lookeng-6d4-context-llm",
                "sourceRecordId": f"6d4-llm:{sense['id']}",
                "trustTier": 2,
                "isPrimary": True,
                "isSelfEchoMeaning": False,
            }]
            prov = {
                "status": st,
                "sourceType": "llm_context_translation",
                "sourceRepo": "lookeng-6d4-context-llm",
                "batchFile": m["batchFile"],
                "qualityScore": 0.90 if st == "MODEL_TRANSLATED" else 0.72,
                "reviewedFromHumanQueue": m["batchFile"].endswith("human_review_resolution.tsv"),
                "reviewReasons": [m["note"]] if m["note"] else (["high_risk_domain_review"] if did in HIGH_RISK_DOMAINS and st == "HUMAN_REVIEW_REQUIRED" else []),
            }
            return vi, vm, False, st, prov

    # 1. Preserve pre-existing SOURCE_VERIFIED from 6D.2 / 6D.3 (with strict quality & polysemy re-audit on kaikki-vi-wiktionary)
    if not sense.get("isPendingTranslation", True) and clean_text(sense.get("meaningVi") or ""):
        existing_vi = clean_text(sense["meaningVi"])
        existing_vms = sense.get("vietnameseMeanings") or []
        src_repo = existing_vms[0].get("sourceRepo", "phase6d_source") if existing_vms else "phase6d_source"
        if PROHIBITED_SOURCE_RE.search(src_repo):
            raise RuntimeError(f"Prohibited sourceRepo in pre-existing translation: {src_repo}")

        keep_upstream = is_valid_vi_translation(existing_vi, hw)
        if keep_upstream and src_repo == "kaikki-vi-wiktionary":
            # Re-audit kaikki-vi-wiktionary against polysemy, abbreviation, and off-domain traps
            is_short_abbr = hw.isupper() and len(hw) <= 4
            dom_re = VI_MARKERS_BY_DOMAIN.get(did)
            if is_short_abbr:
                keep_upstream = False
            elif nh in POLYSEMY_TEST_WORDS_6D4:
                keep_upstream = False
            elif VI_OFF_DOMAIN_NEGATIVE_RE.search(existing_vi):
                keep_upstream = False
            elif did not in {"science_edu", "literature", "academic_english"} and EXTRA_NEG_NON_HUMANITIES_RE.search(existing_vi):
                keep_upstream = False
            elif re.search(r"\([^)]*(?:văn học|âm nhạc|hội họa|ẩm thực)[^)]*\)", existing_vi, re.I) and did not in {"literature", "journalism_media"}:
                keep_upstream = False
            # Reject mismatched POS glosses like noun/adj glosses attached to verbs unless verb marker present
            elif pos == "verb" and not re.search(r"\b(?:động từ|ngoại động từ|nội động từ)\b", existing_vi, re.I) and not (" " in nh):
                # Check if gloss starts like a noun phrase when sense is verb
                if re.match(r"^(?:Lùm cây|Bờ |Cái |Người |Sự |Tính )", existing_vi):
                    keep_upstream = False
            # Check off-domain single-word traps unless domain-marked or multiword
            elif (" " not in nh and "-" not in nh) and not (dom_re and dom_re.search(existing_vi)):
                # Only keep if not obviously general food/person/music
                if re.search(r"\b(?:đậu hũ|nhạc cụ|người mẫu|lùm cây|bờ biển|chữ cái hy lạp)\b", existing_vi, re.I):
                    keep_upstream = False

        if keep_upstream:
            prov = {
                "status": "SOURCE_VERIFIED",
                "sourceType": "upstream_6d2_6d3",
                "sourceRepo": src_repo,
                "sourceRecordId": existing_vms[0].get("sourceRecordId", sense["id"]) if existing_vms else sense["id"],
                "license": "CC BY-SA 4.0 / CC BY 4.0 / CC0",
                "qualityScore": 0.95,
                "reviewReasons": [],
            }
            return existing_vi, existing_vms, False, "SOURCE_VERIFIED", prov

    # 2. CNCF Cloud Native Glossary VI & Kubernetes VI (tech_it only)
    if did == "tech_it":
        cncf = lookup_data.get("cncf")
        if cncf:
            tv, sv, url = cncf
            if has_vietnamese_diacritics(tv) and is_valid_vi_translation(tv, hw):
                vm = [{
                    "text": tv,
                    "rawText": tv,
                    "sourceRepo": "cncf-glossary-vi",
                    "sourceRecordId": f"cncf-vi:{nh}",
                    "trustTier": 2,
                    "isPrimary": True,
                    "isSelfEchoMeaning": False,
                }]
                return tv, vm, False, "SOURCE_VERIFIED", {
                    "status": "SOURCE_VERIFIED",
                    "sourceType": "official_glossary_vi",
                    "sourceRepo": "cncf-glossary-vi",
                    "sourceUrl": url,
                    "license": "CC BY 4.0",
                    "qualityScore": 0.97,
                    "reviewReasons": [],
                }
        k8s = lookup_data.get("k8s")
        if k8s:
            tv, url = k8s
            if has_vietnamese_diacritics(tv) and is_valid_vi_translation(tv, hw):
                vm = [{
                    "text": tv,
                    "rawText": tv,
                    "sourceRepo": "kubernetes-glossary-vi",
                    "sourceRecordId": f"k8s-vi:{nh}",
                    "trustTier": 2,
                    "isPrimary": True,
                    "isSelfEchoMeaning": False,
                }]
                return tv, vm, False, "SOURCE_VERIFIED", {
                    "status": "SOURCE_VERIFIED",
                    "sourceType": "official_glossary_vi",
                    "sourceRepo": "kubernetes-glossary-vi",
                    "sourceUrl": url,
                    "license": "CC BY 4.0",
                    "qualityScore": 0.97,
                    "reviewReasons": [],
                }

    # 3. Core 6C definition-aligned curated (koreader-en-vi, thichhoc-dict:wiktionary)
    best_llm_core = None
    for cpos, cd_en, cm_vi, repo, rid, meth, conf in lookup_data.get("core", []):
        if PROHIBITED_SOURCE_RE.search(repo):
            continue
        if cpos != pos and not ({cpos, pos} <= {"noun", "proper_noun"}):
            continue
        c_toks = tokenize(cd_en)
        sim = 1.0 if normalize_cmp(cd_en) == d_cmp else jaccard(d_toks, c_toks)
        ov = (len(d_toks & c_toks) / len(c_toks)) if len(c_toks) >= 3 else 0.0
        aligned = sim >= 0.45 or (ov >= 0.78 and len(d_toks & c_toks) >= 3)
        if not aligned or not is_valid_vi_translation(cm_vi, hw):
            continue
        eff_sim = max(sim, round(ov, 3))
        if meth == "wiktionary":
            vm = [{
                "text": cm_vi,
                "rawText": cm_vi,
                "sourceRepo": repo,
                "sourceRecordId": rid,
                "trustTier": 2,
                "isPrimary": True,
                "isSelfEchoMeaning": False,
            }]
            return cm_vi, vm, False, "SOURCE_VERIFIED", {
                "status": "SOURCE_VERIFIED",
                "sourceType": "core_definition_aligned_curated",
                "sourceRepo": repo,
                "sourceRecordId": rid,
                "definitionSimilarity": round(eff_sim, 3),
                "license": "CC BY-SA 4.0",
                "qualityScore": 0.94,
                "reviewReasons": [],
            }
        elif meth == "llm" and best_llm_core is None:
            best_llm_core = (eff_sim, cm_vi, repo, rid, conf)

    # 4. Kaikki-VI strict domain-marker OR multiword POS-matched (never blindly apply to polysemy watch words!)
    dom_re = VI_MARKERS_BY_DOMAIN.get(did)
    guard_re = POLYSEMY_GUARD_MAP.get((nh, did))
    kv_cands = lookup_data.get("kaikki_vi", [])
    pos_kv = [g for p, g in kv_cands if p == pos or {p, pos} <= {"noun", "proper_noun", "abbreviation"}]
    if pos_kv and nh not in POLYSEMY_TEST_WORDS_6D4:
        is_short_abbr = hw.isupper() and len(hw) <= 4
        if not is_short_abbr and dom_re:
            for g in pos_kv:
                if VI_OFF_DOMAIN_NEGATIVE_RE.search(g):
                    continue
                if did not in {"science_edu", "literature", "academic_english"} and EXTRA_NEG_NON_HUMANITIES_RE.search(g):
                    continue
                if guard_re and guard_re.search(g):
                    continue
                if dom_re.search(g) and is_valid_vi_translation(g, hw):
                    vm = [{
                        "text": g,
                        "rawText": g,
                        "sourceRepo": "kaikki-vi-wiktionary",
                        "sourceRecordId": f"kaikki-vi:{nh}:{pos}",
                        "trustTier": 2,
                        "isPrimary": True,
                        "isSelfEchoMeaning": False,
                    }]
                    return g, vm, False, "SOURCE_VERIFIED", {
                        "status": "SOURCE_VERIFIED",
                        "sourceType": "kaikki_vi_domain_marker",
                        "sourceRepo": "kaikki-vi-wiktionary",
                        "license": "CC BY-SA 4.0",
                        "qualityScore": 0.91,
                        "reviewReasons": [],
                    }
        if (" " in nh or "-" in nh) and len(nh) >= 8:
            for g in pos_kv:
                if VI_OFF_DOMAIN_NEGATIVE_RE.search(g):
                    continue
                if guard_re and guard_re.search(g):
                    continue
                if has_vietnamese_diacritics(g) and is_valid_vi_translation(g, hw):
                    vm = [{
                        "text": g,
                        "rawText": g,
                        "sourceRepo": "kaikki-vi-wiktionary",
                        "sourceRecordId": f"kaikki-vi:{nh}:{pos}",
                        "trustTier": 2,
                        "isPrimary": True,
                        "isSelfEchoMeaning": False,
                    }]
                    return g, vm, False, "SOURCE_VERIFIED", {
                        "status": "SOURCE_VERIFIED",
                        "sourceType": "kaikki_vi_multiword_pos",
                        "sourceRepo": "kaikki-vi-wiktionary",
                        "license": "CC BY-SA 4.0",
                        "qualityScore": 0.89,
                        "reviewReasons": [],
                    }

    # 5. Skypediacode-EN-VI multiword curated
    if (" " in nh or "-" in nh) and len(nh) >= 7:
        for spos, sm_vi, srid in lookup_data.get("sky_mw", []):
            if spos != pos and not ({spos, pos} <= {"noun", "proper_noun"}):
                continue
            if VI_OFF_DOMAIN_NEGATIVE_RE.search(sm_vi):
                continue
            if has_vietnamese_diacritics(sm_vi) and is_valid_vi_translation(sm_vi, hw):
                vm = [{
                    "text": sm_vi,
                    "rawText": sm_vi,
                    "sourceRepo": "skypediacode-en-vi",
                    "sourceRecordId": srid,
                    "trustTier": 2,
                    "isPrimary": True,
                    "isSelfEchoMeaning": False,
                }]
                return sm_vi, vm, False, "SOURCE_VERIFIED", {
                    "status": "SOURCE_VERIFIED",
                    "sourceType": "skypedia_multiword_pos",
                    "sourceRepo": "skypediacode-en-vi",
                    "sourceRecordId": srid,
                    "license": "CC BY-SA 4.0",
                    "qualityScore": 0.90,
                    "reviewReasons": [],
                }

    # 6. Wikipedia EN->VI + Wikidata CC0 verified (nouns/proper_nouns/abbreviations only, exact title match, domain context verified)
    wiki = lookup_data.get("wiki")
    if wiki and pos in {"noun", "proper_noun", "abbreviation", "phrase"} and nh not in POLYSEMY_TEST_WORDS_6D4:
        et, vt, qid, ed, vl, vd, cj, wstatus = wiki
        if same_wiki_title(nh, et) and not BAD_WIKI_DESC_RE.search(ed or ""):
            cand_vi = vl or (re.sub(r"\s*\([^)]+\)$", "", vt).strip() if vt else "")
            if cand_vi and has_vietnamese_diacritics(cand_vi) and is_valid_vi_translation(cand_vi, hw):
                if not (guard_re and guard_re.search(cand_vi)):
                    cats = json.loads(cj or "[]")
                    ctx_text = " ".join([ed or "", " ".join(cats)]).lower()
                    ctx_toks = set(re.findall(r"[a-z0-9]+", ctx_text))
                    dom_kw = EN_DOMAIN_CONTEXT_WORDS.get(did, set())
                    if (ctx_toks & dom_kw) or len(ctx_toks & d_toks) >= 2:
                        vm = [{
                            "text": cand_vi,
                            "rawText": cand_vi,
                            "sourceRepo": "wikipedia-wikidata-en-vi",
                            "sourceRecordId": f"wikidata:{qid or nh}",
                            "trustTier": 2,
                            "isPrimary": True,
                            "isSelfEchoMeaning": False,
                        }]
                        return cand_vi, vm, False, "SOURCE_VERIFIED", {
                            "status": "SOURCE_VERIFIED",
                            "sourceType": "wikipedia_wikidata_verified",
                            "sourceRepo": "wikipedia-wikidata-en-vi",
                            "wikidataId": qid,
                            "enwikiTitle": et,
                            "license": "CC0 1.0 / CC BY-SA 4.0",
                            "qualityScore": 0.92,
                            "reviewReasons": [],
                        }

    # 7. Core 6C thichhoc-dict LLM definition-aligned (strictly MODEL_TRANSLATED / HUMAN_REVIEW_REQUIRED)
    if best_llm_core is not None and nh not in POLYSEMY_TEST_WORDS_6D4:
        sim, cm_vi, repo, rid, conf = best_llm_core
        review_reasons = []
        if conf == "low":
            review_reasons.append("upstream_llm_low_confidence")
        if did in HIGH_RISK_DOMAINS and conf != "high":
            review_reasons.append("high_risk_domain_medium_or_low_confidence")
        st = "HUMAN_REVIEW_REQUIRED" if review_reasons else "MODEL_TRANSLATED"
        vm = [{
            "text": cm_vi,
            "rawText": cm_vi,
            "sourceRepo": repo,
            "sourceRecordId": rid,
            "trustTier": 1,
            "isPrimary": True,
            "isSelfEchoMeaning": False,
        }]
        return cm_vi, vm, False, st, {
            "status": st,
            "sourceType": "core_definition_aligned_llm",
            "sourceRepo": repo,
            "sourceRecordId": rid,
            "llmConfidence": conf,
            "definitionSimilarity": round(sim, 3),
            "license": "CC BY-SA 4.0",
            "qualityScore": 0.78 if st == "MODEL_TRANSLATED" else 0.60,
            "reviewReasons": review_reasons,
        }

    # 8. Remain PENDING
    return "", [], True, "PENDING", {
        "status": "PENDING",
        "sourceType": "pending_translation",
        "qualityScore": 0.0,
        "reviewReasons": ["awaiting_model_or_human_translation"],
    }


def process_domain(
    domain_id: str,
    lookup: DomainBilingualLookup,
    export_pending_batches: bool = False,
    batch_size: int = BATCH_SIZE,
) -> dict[str, Any]:
    in_path = BASE_6D4 / "cache" / "domain_inputs" / f"{domain_id}.jsonl"
    out_path = TRANSLATED_DIR / f"{domain_id}.jsonl"
    part_path = TRANSLATED_DIR / f"{domain_id}.jsonl.part"
    ckpt_path = CHECKPOINT_DIR / f"{domain_id}_checkpoint.json"
    pending_dir = BASE_6D4 / "cache" / "pending_batches" / domain_id

    model_map = load_model_batch_translations(domain_id)

    entries_buf: list[dict[str, Any]] = []
    batch_num = 0
    senses_in_batch = 0

    status_counts: Counter[str] = Counter()
    source_counts: Counter[str] = Counter()
    sub_stats: dict[str, Counter[str]] = defaultdict(Counter)
    pending_export_buf: list[dict[str, Any]] = []
    pending_batch_idx = 0
    total_entries = 0
    total_senses = 0

    if export_pending_batches:
        pending_dir.mkdir(parents=True, exist_ok=True)
        for old in pending_dir.glob("batch_*.jsonl"):
            old.unlink()

    with part_path.open("w", encoding="utf-8") as out_f:
        def flush_batch() -> None:
            nonlocal batch_num, senses_in_batch, pending_batch_idx
            if not entries_buf:
                return
            batch_num += 1
            hws = [e["normalizedHeadword"] for e in entries_buf]
            db_data = lookup.load_for_headwords(hws)

            for e in entries_buf:
                nh = e["normalizedHeadword"]
                ldata = db_data.get(nh, {})
                new_senses = []
                for s in e["senses"]:
                    m_vi, vms, is_pend, st, prov = resolve_sense_translation(e, s, ldata, model_map)
                    sub = s["domainMeta"]["subdomain"]
                    status_counts[st] += 1
                    source_counts[prov.get("sourceType", "unknown")] += 1
                    sub_stats[sub]["total"] += 1
                    sub_stats[sub][st] += 1

                    # Preserve 100% of original fields; add/update only bilingual fields cleanly
                    ns = {
                        **s,
                        "meaningVi": m_vi,
                        "vietnameseMeanings": vms,
                        "isPendingTranslation": is_pend,
                        "translationStatus": st,
                        "translationProvenance": {
                            **prov,
                            "sourcePhase": e.get("_sourcePhase"),
                            "sourceEntryId": e["id"],
                            "sourceSenseId": s["id"],
                        },
                    }
                    new_senses.append(ns)

                    if export_pending_batches and st == "PENDING":
                        pending_export_buf.append({
                            "senseId": s["id"],
                            "headword": e["headword"],
                            "pos": e["partOfSpeech"],
                            "domain": domain_id,
                            "subdomain": sub,
                            "definitionEn": s["definitionEn"],
                        })
                        if len(pending_export_buf) >= batch_size:
                            pending_batch_idx += 1
                            p_file = pending_dir / f"batch_{pending_batch_idx:03d}.jsonl"
                            atomic_write_text(
                                p_file,
                                "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in pending_export_buf),
                            )
                            pending_export_buf.clear()

                out_entry = {k: v for k, v in e.items() if k != "_sourcePhase"}
                out_entry["sourcePhase"] = e.get("_sourcePhase")
                out_entry["senses"] = new_senses
                out_f.write(json.dumps(out_entry, ensure_ascii=False) + "\n")

            entries_buf.clear()
            senses_in_batch = 0

            # Write checkpoint after every batch
            atomic_write_json(ckpt_path, {
                "domainId": domain_id,
                "updatedAt": utc_now(),
                "batchSize": batch_size,
                "lastBatchCompleted": batch_num,
                "entriesProcessed": total_entries,
                "sensesProcessed": total_senses,
                "statusCounts": dict(status_counts),
                "sourceCounts": dict(source_counts),
                "completed": False,
            })

        for entry in iter_jsonl(in_path):
            total_entries += 1
            sc = len(entry.get("senses", []))
            total_senses += sc
            entries_buf.append(entry)
            senses_in_batch += sc
            if senses_in_batch >= batch_size:
                flush_batch()
        flush_batch()

    if export_pending_batches and pending_export_buf:
        pending_batch_idx += 1
        p_file = pending_dir / f"batch_{pending_batch_idx:03d}.jsonl"
        atomic_write_text(
            p_file,
            "".join(json.dumps(x, ensure_ascii=False) + "\n" for x in pending_export_buf),
        )
        pending_export_buf.clear()

    os.replace(part_path, out_path)
    out_sha = sha256_file(out_path)

    translated_non_pending = status_counts["SOURCE_VERIFIED"] + status_counts["MODEL_TRANSLATED"] + status_counts["HUMAN_REVIEW_REQUIRED"]
    progress = {
        "schemaVersion": "lookeng-6d4-domain-progress.v1",
        "generatedAt": utc_now(),
        "domainId": domain_id,
        "batchSize": batch_size,
        "batchesProcessed": batch_num,
        "entriesTotal": total_entries,
        "sensesTotal": total_senses,
        "translatedTotal": translated_non_pending,
        "translationCoverageRate": round(translated_non_pending / max(total_senses, 1), 4),
        "statusCounts": dict(status_counts),
        "sourceCounts": dict(source_counts),
        "subdomainBreakdown": {k: dict(v) for k, v in sorted(sub_stats.items())},
        "pendingBatchesExported": pending_batch_idx if export_pending_batches else None,
        "outputArtifact": {
            "relativePath": str(out_path.relative_to(ROOT)),
            "bytes": out_path.stat().st_size,
            "sha256": out_sha,
        },
    }

    atomic_write_json(ckpt_path, {
        "domainId": domain_id,
        "updatedAt": utc_now(),
        "batchSize": batch_size,
        "lastBatchCompleted": batch_num,
        "entriesProcessed": total_entries,
        "sensesProcessed": total_senses,
        "statusCounts": dict(status_counts),
        "sourceCounts": dict(source_counts),
        "outputSha256": out_sha,
        "completed": True,
    })
    atomic_write_json(REPORT_DIR / f"{domain_id}_progress.json", progress)
    return progress


def run_audits_and_manifests(source_checksums: dict[str, Any], domain_reports: list[dict[str, Any]]) -> None:
    """Streams translated/<domain>.jsonl to compute polysemy, preservation, duplicate, and low-confidence audits."""
    total_senses = 0
    total_entries = 0
    global_status: Counter[str] = Counter()
    global_sources: Counter[str] = Counter()
    orig_occ_counter: Counter[tuple[str, str, str]] = Counter()
    out_occ_counter: Counter[tuple[str, str, str]] = Counter()
    upstream_id_counts: Counter[str] = Counter()
    preservation_violations: list[str] = []
    low_confidence_items: list[dict[str, Any]] = []
    human_review_items: list[dict[str, Any]] = []
    pending_sample_items: list[dict[str, Any]] = []
    polysemy_records: dict[str, list[dict[str, Any]]] = defaultdict(list)

    # Stream original 6D.2 + 6D.3 by unique occurrence signature (phase, entryId, senseId) -> list of metadata
    orig_index: dict[tuple[str, str, str], list[tuple[str, str, str, str]]] = defaultdict(list)
    expected_input_senses = 0
    m6d3_entries_path = MULTIDOMAIN_DIR / "staging" / "canonical_entries.jsonl"
    orig_sources: list[tuple[str, Path, str | None]] = [("6d2", PILOT_DIR / "staging" / "canonical_entries.jsonl", None)]
    if m6d3_entries_path.exists():
        orig_sources.append(("6d3", m6d3_entries_path, None))
    else:
        for did in DOMAIN_ORDER:
            orig_sources.append(("6d3", BASE_6D4 / "cache" / "domain_inputs" / f"{did}.jsonl", "6d3"))

    for phase, fp, filter_phase in orig_sources:
        for e in iter_jsonl(fp):
            if filter_phase is not None and e.get("_sourcePhase") != filter_phase:
                continue
            for s in e["senses"]:
                expected_input_senses += 1
                upstream_id_counts[s["id"]] += 1
                sig = (phase, e["id"], s["id"])
                orig_occ_counter[sig] += 1
                orig_index[sig].append((
                    e["normalizedHeadword"],
                    e["partOfSpeech"],
                    s["definitionEn"],
                    f"{s['domainMeta']['domainId']}:{s['domainMeta']['subdomain']}",
                ))

    upstream_collisions = [sid for sid, cnt in upstream_id_counts.items() if cnt > 1]

    artifacts_manifest: dict[str, Any] = {}
    for did in DOMAIN_ORDER:
        p = TRANSLATED_DIR / f"{did}.jsonl"
        if not p.exists():
            continue
        lines = 0
        for e in iter_jsonl(p):
            lines += 1
            total_entries += 1
            nh = e["normalizedHeadword"]
            pos = e["partOfSpeech"]
            phase = e.get("sourcePhase") or ("6d2" if str(e["id"]).startswith("6d2_") else "6d3")
            for s in e["senses"]:
                total_senses += 1
                sid = s["id"]
                sig = (phase, e["id"], sid)
                occ_idx = out_occ_counter[sig]
                out_occ_counter[sig] += 1

                orig_list = orig_index.get(sig, [])
                if occ_idx >= len(orig_list):
                    preservation_violations.append(f"Unexpected/duplicated sense occurrence {sig} #{occ_idx}")
                else:
                    onh, opos, odef, osub = orig_list[occ_idx]
                    cur_sub = f"{s['domainMeta']['domainId']}:{s['domainMeta']['subdomain']}"
                    if (nh, pos, s["definitionEn"], cur_sub) != (onh, opos, odef, osub):
                        preservation_violations.append(f"Metadata mutation on {sid}")

                for sr in s.get("sourceRefs", []):
                    if PROHIBITED_SOURCE_RE.search(str(sr.get("sourceRepo", ""))):
                        preservation_violations.append(f"Prohibited sourceRef on {sid}: {sr}")

                st = s.get("translationStatus", "PENDING")
                prov = s.get("translationProvenance") or {}
                global_status[st] += 1
                global_sources[prov.get("sourceType", "unknown")] += 1

                if st == "HUMAN_REVIEW_REQUIRED" or ((prov.get("qualityScore") or 1.0) < 0.80 and st != "PENDING"):
                    item = {
                        "senseId": sid,
                        "headword": e["headword"],
                        "pos": pos,
                        "domain": did,
                        "subdomain": s["domainMeta"]["subdomain"],
                        "meaningVi": s["meaningVi"],
                        "definitionEn": s["definitionEn"][:140],
                        "status": st,
                        "qualityScore": prov.get("qualityScore"),
                        "reviewReasons": prov.get("reviewReasons", []),
                    }
                    if st == "HUMAN_REVIEW_REQUIRED":
                        human_review_items.append(item)
                    if (prov.get("qualityScore") or 1.0) < 0.80:
                        low_confidence_items.append(item)

                if st == "PENDING" and len(pending_sample_items) < 100:
                    pending_sample_items.append({
                        "senseId": sid,
                        "headword": e["headword"],
                        "pos": pos,
                        "domain": did,
                        "subdomain": s["domainMeta"]["subdomain"],
                        "definitionEn": s["definitionEn"][:140],
                    })

                if nh in POLYSEMY_TEST_WORDS_6D4:
                    polysemy_records[nh].append({
                        "senseId": sid,
                        "pos": pos,
                        "domainId": did,
                        "subdomain": s["domainMeta"]["subdomain"],
                        "translationStatus": st,
                        "meaningVi": s["meaningVi"],
                        "sourceType": prov.get("sourceType"),
                        "definitionEn": s["definitionEn"][:120],
                    })

        artifacts_manifest[did] = {
            "relativePath": str(p.relative_to(ROOT)),
            "lines": lines,
            "bytes": p.stat().st_size,
            "sha256": sha256_file(p),
        }

    missing_occ = sum(max(0, orig_occ_counter[k] - out_occ_counter.get(k, 0)) for k in orig_occ_counter)
    extra_occ = sum(max(0, out_occ_counter[k] - orig_occ_counter.get(k, 0)) for k in out_occ_counter)
    if missing_occ or extra_occ:
        preservation_violations.append(f"Occurrence mismatch: missing={missing_occ}, extra={extra_occ}")

    atomic_write_json(AUDIT_DIR / "polysemy_verification_6d4.json", {
        "generatedAt": utc_now(),
        "wordsChecked": len(POLYSEMY_TEST_WORDS_6D4),
        "polysemyResults": {w: polysemy_records.get(w, []) for w in POLYSEMY_TEST_WORDS_6D4},
    })

    atomic_write_json(AUDIT_DIR / "preservation_and_duplicate_audit.json", {
        "generatedAt": utc_now(),
        "inputSourceChecksumsVerified": source_checksums,
        "expectedInputSenses": expected_input_senses,
        "outputSenses": total_senses,
        "outputEntries": total_entries,
        "upstreamInputSenseIdCollisions": len(upstream_collisions),
        "upstreamInputSenseIdCollisionIds": upstream_collisions,
        "phase6d4IntroducedDuplicates": extra_occ,
        "missingInputSensesCount": missing_occ,
        "preservationViolationsCount": len(preservation_violations),
        "preservationViolationsSample": preservation_violations[:20],
        "status": "PASS" if (total_senses == expected_input_senses and missing_occ == 0 and extra_occ == 0 and not preservation_violations) else "FAIL",
    })

    atomic_write_json(AUDIT_DIR / "review_and_low_confidence_queue.json", {
        "generatedAt": utc_now(),
        "humanReviewRequiredCount": len(human_review_items),
        "lowConfidenceCount": len(low_confidence_items),
        "humanReviewItemsSample": human_review_items[:150],
        "lowConfidenceItemsSample": low_confidence_items[:150],
        "pendingSample": pending_sample_items[:100],
    })

    atomic_write_json(MANIFEST_DIR / "bilingual_6d4_manifest.json", {
        "schemaVersion": "lookeng-phase6d4-bilingual-manifest.v1",
        "generatedAt": utc_now(),
        "licenseBoundary": "PUBLIC-COMPATIBLE ONLY (CONDITIONAL/HOLD strictly excluded)",
        "inputChecksums": source_checksums,
        "totals": {
            "entries": total_entries,
            "senses": total_senses,
            "statusCounts": dict(global_status),
            "sourceTypeCounts": dict(global_sources),
        },
        "domainArtifacts": artifacts_manifest,
        "domainSummaries": {
            r["domainId"]: {
                "sensesTotal": r["sensesTotal"],
                "translatedTotal": r["translatedTotal"],
                "coverageRate": r["translationCoverageRate"],
                "statusCounts": r["statusCounts"],
            }
            for r in domain_reports
        },
    })

    atomic_write_json(CHECKPOINT_DIR / "global_checkpoint.json", {
        "schemaVersion": "lookeng-6d4-global-checkpoint.v1",
        "updatedAt": utc_now(),
        "domainsCompleted": [r["domainId"] for r in domain_reports],
        "totalSenses": total_senses,
        "statusCounts": dict(global_status),
        "allDomainsCompleted": len(domain_reports) == len(DOMAIN_ORDER),
    })


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--domains", nargs="*", default=DOMAIN_ORDER)
    parser.add_argument("--export-pending-batches", action="store_true")
    parser.add_argument("--force-split", action="store_true")
    parser.add_argument("--batch-size", type=int, default=BATCH_SIZE)
    args = parser.parse_args()
    batch_size = max(50, args.batch_size)

    for d in [TRANSLATED_DIR, AUDIT_DIR, MANIFEST_DIR, CHECKPOINT_DIR, REPORT_DIR, MODEL_BATCHES_DIR]:
        d.mkdir(parents=True, exist_ok=True)

    print("[1/4] Verifying 6D.2 + 6D.3 source SHA-256 checksums...")
    source_checksums = verify_source_checksums()
    print("[2/4] Preparing per-domain streaming inputs...")
    split_sources_by_domain(force=args.force_split)

    lookup = DomainBilingualLookup(SQLITE_CACHE_PATH)
    reports: list[dict[str, Any]] = []
    try:
        print(f"[3/4] Processing domains sequentially ({len(args.domains)} domains, batch_size={batch_size})...")
        for did in args.domains:
            rep = process_domain(did, lookup, export_pending_batches=args.export_pending_batches, batch_size=batch_size)
            reports.append(rep)
            sc = rep["statusCounts"]
            print(
                f"  - {did:18s}: total={rep['sensesTotal']:5d} | "
                f"SOURCE_VERIFIED={sc.get('SOURCE_VERIFIED',0):4d} | "
                f"MODEL_TRANSLATED={sc.get('MODEL_TRANSLATED',0):4d} | "
                f"HUMAN_REVIEW={sc.get('HUMAN_REVIEW_REQUIRED',0):3d} | "
                f"PENDING={sc.get('PENDING',0):5d}"
            )
    finally:
        lookup.close()

    # Load all domain reports if subset was passed
    all_reports = []
    for did in DOMAIN_ORDER:
        rp = REPORT_DIR / f"{did}_progress.json"
        if rp.exists():
            all_reports.append(json.loads(rp.read_text(encoding="utf-8")))

    print("[4/4] Running preservation, duplicate, polysemy & manifest audits...")
    run_audits_and_manifests(source_checksums, all_reports)
    print("[done] Phase 6D.4 pipeline run complete.")


if __name__ == "__main__":
    main()
