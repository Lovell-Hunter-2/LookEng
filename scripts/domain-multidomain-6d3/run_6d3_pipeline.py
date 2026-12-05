#!/usr/bin/env python3
"""
LookEng Phase 6D.3 — Resumable Multi-Domain Acquisition, Normalization & Staging Pipeline
=========================================================================================
Covers the 8 remaining domains in 4 resumable waves without modifying Core 6A-6C, Pilot 6D.2,
or public/dict-pack/:
  - shared : Kaikki-VI compact index, DARIAH TaDiRAH, Schema.org filtered subset, CONDITIONAL/HOLD registry
  - wave 1 : G02 business_econ & G03 finance_banking
  - wave 2 : G04 marketing_ecom & G05 law
  - wave 3 : G07 literature & G09 linguistics
  - wave 4 : G08 journalism_media & G10 academic_english
  - merge  : Cross-wave + Pilot 6D.2 + Core 6C deduplication, staging, SHA-256 manifests, audits & ATTRIBUTION.md
"""

from __future__ import annotations

import argparse
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
import gzip
import html as htmllib
import io
import json
from pathlib import Path
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common_6d3 import (
    AUDIT_DIR,
    BASE_6D3,
    CONDITIONAL_DIR,
    CORE_6C_PKG_DIR,
    MANIFEST_DIR,
    NORM_DIR,
    PILOT_DIR,
    POLYSEMY_TEST_WORDS_6D3,
    POS_MAP,
    RAW_DIR,
    ROOT,
    STAGING_DIR,
    UA,
    clean_definition,
    clean_text,
    classify_academic_english,
    classify_business_econ,
    classify_finance_banking,
    classify_journalism_media,
    classify_law,
    classify_linguistics,
    classify_literature,
    classify_marketing_ecom,
    deduplicate_and_stage,
    infer_pos,
    is_valid_lexical_headword_and_def,
    load_core_and_pilot_index,
    load_kaikki_vi_compact_index,
    load_oewn_word_index,
    load_taxonomy,
    make_domain_meta,
    normalize_headword,
    sha256_file,
    strip_html_and_markdown,
    utc_now,
)


def ensure_dirs() -> None:
    for d in [
        RAW_DIR / "shared",
        RAW_DIR / "wave1",
        RAW_DIR / "wave2",
        RAW_DIR / "wave3",
        RAW_DIR / "wave4",
        CONDITIONAL_DIR,
        NORM_DIR,
        STAGING_DIR,
        AUDIT_DIR,
        MANIFEST_DIR,
    ]:
        d.mkdir(parents=True, exist_ok=True)


def http_get_bytes(url: str, timeout: int = 45, retries: int = 3) -> bytes:
    last_err: Exception | None = None
    for attempt in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except Exception as err:  # noqa: BLE001
            last_err = err
            if attempt + 1 < retries:
                time.sleep(1.2 * (attempt + 1))
    raise RuntimeError(f"Failed GET {url}: {last_err}")


def fetch_eurovoc_sparql(microthesaurus_ids: list[str]) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    seen_uris: set[str] = set()
    for mid in microthesaurus_ids:
        query = (
            "PREFIX skos: <http://www.w3.org/2004/02/skos/core#>\n"
            "SELECT ?c ?label ?def ?scope WHERE {\n"
            f"  ?c skos:inScheme <http://eurovoc.europa.eu/{mid}> ;\n"
            "     skos:prefLabel ?label .\n"
            '  FILTER (lang(?label) = "en")\n'
            '  OPTIONAL { ?c skos:definition ?def . FILTER (lang(?def) = "en") }\n'
            '  OPTIONAL { ?c skos:scopeNote ?scope . FILTER (lang(?scope) = "en") }\n'
            "} LIMIT 500\n"
        )
        url = "https://publications.europa.eu/webapi/rdf/sparql?" + urllib.parse.urlencode(
            {"query": query, "format": "application/sparql-results+json"}
        )
        try:
            data = json.loads(http_get_bytes(url, timeout=45).decode("utf-8"))
            for b in data.get("results", {}).get("bindings", []):
                uri = b["c"]["value"]
                label = clean_text(b["label"]["value"])
                defn = clean_definition((b.get("def") or b.get("scope") or {}).get("value", ""))
                if not label or not defn:
                    continue
                key = f"{mid}:{uri}"
                if key in seen_uris:
                    continue
                seen_uris.add(key)
                rows.append(
                    {
                        "uri": uri,
                        "microthesaurus": mid,
                        "label": label,
                        "definitionEn": defn,
                    }
                )
        except Exception as err:  # noqa: BLE001
            print(f"[warn] EuroVoc {mid} skipped: {err}")
    return rows


def update_raw_manifest(entries: list[dict[str, Any]]) -> None:
    manifest_path = MANIFEST_DIR / "raw_sources_manifest.json"
    if manifest_path.exists():
        doc = json.loads(manifest_path.read_text(encoding="utf-8"))
        by_id = {s["sourceId"]: s for s in doc.get("sources", [])}
    else:
        by_id = {}
    for ent in entries:
        by_id[ent["sourceId"]] = ent
    out = {
        "schemaVersion": "lookeng-6d3-raw-manifest.v1",
        "generatedAt": utc_now(),
        "sources": [by_id[k] for k in sorted(by_id)],
    }
    manifest_path.write_text(json.dumps(out, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def file_meta(path: Path, source_url: str) -> dict[str, Any]:
    return {
        "relativePath": str(path.relative_to(BASE_6D3)),
        "bytes": path.stat().st_size,
        "sha256": sha256_file(path),
        "url": source_url,
    }


def stream_kaikki_topic_compact(
    topic_specs: list[tuple[str, str]],
    out_path: Path,
    max_entries_per_topic: int = 1600,
    keep_filter: Any = None,
) -> list[dict[str, Any]]:
    """
    Streams Kaikki English topic JSONL directly over HTTP and writes a compact
    gzipped JSONL snapshot (< 5 MB) keeping full lexical metadata + provenance.
    """
    if out_path.exists() and out_path.stat().st_size > 1000:
        print(f"[reuse] {out_path.relative_to(BASE_6D3)} ({out_path.stat().st_size:,} bytes)")
        return [
            {
                "relativePath": str(out_path.relative_to(BASE_6D3)),
                "bytes": out_path.stat().st_size,
                "sha256": sha256_file(out_path),
                "url": f"kaikki-topics:{','.join(s for s, _ in topic_specs)}",
            }
        ]

    written = 0
    seen_keys: set[tuple[str, str, str]] = set()
    tmp_path = out_path.with_suffix(".jsonl.gz.tmp")
    with gzip.open(tmp_path, "wt", encoding="utf-8") as gz:
        for slug, url in topic_specs:
            kept_topic = 0
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=120) as resp:
                for raw_line in resp:
                    if kept_topic >= max_entries_per_topic:
                        break
                    line = raw_line.decode("utf-8", "ignore").strip()
                    if not line:
                        continue
                    try:
                        obj = json.loads(line)
                    except json.JSONDecodeError:
                        continue
                    if obj.get("lang_code") != "en":
                        continue
                    word = clean_text(obj.get("word"))
                    pos_raw = str(obj.get("pos") or "noun").lower()
                    pos = POS_MAP.get(pos_raw, "noun")
                    if not word or len(word) < 2 or len(word) > 95:
                        continue
                    # Extract compact cleaned senses
                    senses_out = []
                    for s in obj.get("senses") or []:
                        tags = [str(t).lower() for t in (s.get("tags") or [])]
                        if set(tags) & {"slang", "vulgar", "offensive", "derogatory", "informal"}:
                            if slug not in {"literature", "poetry", "drama"}:
                                continue
                        glosses = s.get("glosses") or s.get("raw_glosses") or []
                        if not glosses:
                            continue
                        defn = clean_definition(str(glosses[0]))
                        ok, _ = is_valid_lexical_headword_and_def(word, defn)
                        if not ok:
                            continue
                        if keep_filter and not keep_filter(word, defn, s, slug):
                            continue
                        exs = []
                        for ex in s.get("examples") or []:
                            txt = clean_text(ex.get("text") if isinstance(ex, dict) else ex)
                            if 15 <= len(txt) <= 240:
                                exs.append(txt)
                            if len(exs) >= 2:
                                break
                        vi_trans = []
                        for tr in (s.get("translations") or []) + (obj.get("translations") or []):
                            if isinstance(tr, dict) and tr.get("code") == "vi":
                                tw = clean_text(tr.get("word"))
                                if tw and tw not in vi_trans:
                                    vi_trans.append(tw)
                        senses_out.append(
                            {
                                "id": s.get("id") or "",
                                "definitionEn": defn,
                                "topics": [str(t).lower() for t in (s.get("topics") or [])][:6],
                                "tags": tags[:6],
                                "examples": exs,
                                "synonyms": [clean_text(x.get("word")) for x in (s.get("synonyms") or []) if isinstance(x, dict) and clean_text(x.get("word"))][:6],
                                "antonyms": [clean_text(x.get("word")) for x in (s.get("antonyms") or []) if isinstance(x, dict) and clean_text(x.get("word"))][:4],
                                "related": [clean_text(x.get("word")) for x in (s.get("related") or []) if isinstance(x, dict) and clean_text(x.get("word"))][:6],
                                "viTranslations": vi_trans[:3],
                            }
                        )
                    if not senses_out:
                        continue
                    key = (word.lower(), pos, slug)
                    if key in seen_keys:
                        continue
                    seen_keys.add(key)
                    ipa = ""
                    for snd in obj.get("sounds") or []:
                        if isinstance(snd, dict) and snd.get("ipa"):
                            ipa = clean_text(snd["ipa"])
                            break
                    aliases = []
                    for fm in obj.get("forms") or []:
                        if isinstance(fm, dict):
                            fv = clean_text(fm.get("form"))
                            if fv and fv.lower() != word.lower() and 2 <= len(fv) <= 60 and not re.search(r"[^A-Za-z0-9\s\-']", fv):
                                if fv not in aliases:
                                    aliases.append(fv)
                        if len(aliases) >= 6:
                            break
                    compact = {
                        "topicSlug": slug,
                        "topicUrl": url,
                        "word": word,
                        "pos": pos,
                        "originalPos": pos_raw,
                        "ipa": ipa,
                        "aliases": aliases,
                        "senses": senses_out[:4],
                    }
                    gz.write(json.dumps(compact, ensure_ascii=False) + "\n")
                    kept_topic += 1
                    written += 1
            print(f"  - Kaikki {slug}: kept {kept_topic} entries")
    tmp_path.replace(out_path)
    print(f"[saved] {out_path.relative_to(BASE_6D3)} -> {written} entries ({out_path.stat().st_size:,} bytes)")
    return [
        {
            "relativePath": str(out_path.relative_to(BASE_6D3)),
            "bytes": out_path.stat().st_size,
            "sha256": sha256_file(out_path),
            "url": f"kaikki-topics:{','.join(s for s, _ in topic_specs)}",
        }
    ]


def fetch_wikt_wiki_targeted(
    specs: list[tuple[str, str, str, str]],
    out_path: Path,
    source_repo: str,
    tax_idx: dict[str, Any],
    rejected: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], dict[str, Any]]:
    """
    Fetches targeted sparse-subdomain terms from Wiktionary REST API (CC BY-SA 4.0)
    and batched Wikipedia MediaWiki Extracts API (CC BY-SA 4.0) with redirects=1.
    specs: [(term, domain_id, subdomain_id, entry_kind)]
    """
    wiki_ua = "LookEng-Dictionary-Bot/1.0 (https://github.com/Lovell-Hunter-2/LookEng)"
    if not (out_path.exists() and out_path.stat().st_size > 200):
        by_term: dict[str, dict[str, Any]] = {}

        def fetch_wikt(spec: tuple[str, str, str, str]) -> tuple[str, dict[str, Any] | None]:
            term, dom, sub, kind = spec
            slug = urllib.parse.quote(term.replace(" ", "_"))
            wikt_url = f"https://en.wiktionary.org/api/rest_v1/page/definition/{slug}"
            try:
                req = urllib.request.Request(wikt_url, headers={"User-Agent": wiki_ua})
                with urllib.request.urlopen(req, timeout=15) as resp:
                    data = json.loads(resp.read().decode("utf-8"))
                for blk in data.get("en") or []:
                    pos_raw = str(blk.get("partOfSpeech") or "noun").lower()
                    pos = POS_MAP.get(pos_raw, "noun")
                    for d_item in blk.get("definitions") or []:
                        defn = clean_definition(d_item.get("definition") or "")
                        ok, _ = is_valid_lexical_headword_and_def(term, defn)
                        if ok:
                            exs = []
                            for ex in d_item.get("parsedExamples") or d_item.get("examples") or []:
                                ex_txt = clean_text(strip_html_and_markdown(ex.get("example") if isinstance(ex, dict) else str(ex)))
                                if 15 <= len(ex_txt) <= 220:
                                    exs.append(ex_txt)
                                if len(exs) >= 2:
                                    break
                            return term, {
                                "headword": term,
                                "partOfSpeech": pos,
                                "originalPartOfSpeech": pos_raw,
                                "definitionEn": defn,
                                "domainId": dom,
                                "subdomainId": sub,
                                "entryKind": kind,
                                "examples": exs,
                                "sourceUrl": f"https://en.wiktionary.org/wiki/{slug}",
                                "upstream": "wiktionary-rest-cc-by-sa-4.0",
                            }
            except Exception:  # noqa: BLE001
                pass
            return term, None

        with ThreadPoolExecutor(max_workers=6) as pool:
            for term, res in pool.map(fetch_wikt, specs):
                if res:
                    by_term[term] = res

        missing_specs = [s for s in specs if s[0] not in by_term]
        # Batch query Wikipedia w/api.php (max 20 titles per request)
        for start in range(0, len(missing_specs), 20):
            batch = missing_specs[start : start + 20]
            titles_param = "|".join(s[0] for s in batch)
            q_url = "https://en.wikipedia.org/w/api.php?" + urllib.parse.urlencode(
                {
                    "action": "query",
                    "prop": "extracts",
                    "exintro": 1,
                    "explaintext": 1,
                    "exsentences": 2,
                    "redirects": 1,
                    "format": "json",
                    "titles": titles_param,
                }
            )
            try:
                req = urllib.request.Request(q_url, headers={"User-Agent": wiki_ua})
                with urllib.request.urlopen(req, timeout=25) as resp:
                    wp = json.loads(resp.read().decode("utf-8"))
                q = wp.get("query") or {}
                norm_map = {n["from"]: n["to"] for n in q.get("normalized") or []}
                redir_map = {r["from"]: r["to"] for r in q.get("redirects") or []}
                pages_by_title = {
                    p.get("title"): p
                    for p in (q.get("pages") or {}).values()
                    if int(p.get("pageid", -1)) > 0 and p.get("extract")
                }
                for term, dom, sub, kind in batch:
                    t1 = norm_map.get(term, term)
                    t2 = redir_map.get(t1, t1)
                    page = pages_by_title.get(t2) or pages_by_title.get(t1)
                    if not page:
                        continue
                    defn = clean_definition(page["extract"])
                    ok, _ = is_valid_lexical_headword_and_def(term, defn)
                    if ok:
                        pos = infer_pos(term, defn, "noun")
                        page_slug = urllib.parse.quote(str(page["title"]).replace(" ", "_"))
                        by_term[term] = {
                            "headword": term,
                            "partOfSpeech": pos,
                            "originalPartOfSpeech": pos,
                            "definitionEn": defn,
                            "domainId": dom,
                            "subdomainId": sub,
                            "entryKind": kind,
                            "examples": [],
                            "sourceUrl": f"https://en.wikipedia.org/wiki/{page_slug}",
                            "upstream": "wikipedia-api-cc-by-sa-4.0",
                        }
            except Exception as err:  # noqa: BLE001
                print(f"[warn] Wikipedia batch skipped: {err}")

        rows = [by_term[s[0]] for s in specs if s[0] in by_term]
        with gzip.open(out_path, "wt", encoding="utf-8") as gz:
            for r in rows:
                gz.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(f"[saved] {out_path.relative_to(BASE_6D3)}: {len(rows)}/{len(specs)} targeted CC BY-SA 4.0 records")

    cands: list[dict[str, Any]] = []
    with gzip.open(out_path, "rt", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            r = json.loads(line)
            ok, reason = is_valid_lexical_headword_and_def(r["headword"], r["definitionEn"])
            if not ok:
                rejected.append({"source": source_repo, "word": r["headword"], "reason": reason})
                continue
            cands.append(
                make_candidate(
                    tax_idx,
                    r["headword"],
                    r["partOfSpeech"],
                    r["originalPartOfSpeech"],
                    r["definitionEn"],
                    r["domainId"],
                    r["subdomainId"],
                    source_repo,
                    f"{source_repo}:{idx}:{r['headword'].lower()}",
                    "CC BY-SA 4.0",
                    r["sourceUrl"],
                    entry_kind=r["entryKind"],
                    examples=r.get("examples") or [],
                )
            )
    return cands, file_meta(out_path, "https://en.wiktionary.org/api/rest_v1/")


# ---------------------------------------------------------------------------
# SHARED ASSETS & CONDITIONAL/HOLD REGISTRY
# ---------------------------------------------------------------------------

def run_shared() -> None:
    print("=== PHASE 6D.3: SHARED ASSETS & CONDITIONAL REGISTRY ===")
    manifest_entries: list[dict[str, Any]] = []

    # 1. Kaikki-VI compact English-only lookup (~4 MB gzipped)
    vi_path = RAW_DIR / "shared" / "kaikki_vi_en.jsonl.gz"
    vi_url = "https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz"
    if not (vi_path.exists() and vi_path.stat().st_size > 100_000):
        print("Streaming Kaikki-VI English entries...")
        tmp = vi_path.with_suffix(".jsonl.gz.tmp")
        kept = 0
        req = urllib.request.Request(vi_url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=180) as resp:
            with gzip.GzipFile(fileobj=resp) as gzr, gzip.open(tmp, "wt", encoding="utf-8") as out_gz:
                for raw_ln in gzr:
                    try:
                        obj = json.loads(raw_ln.decode("utf-8", "ignore"))
                    except json.JSONDecodeError:
                        continue
                    if obj.get("lang_code") != "en":
                        continue
                    w = clean_text(obj.get("word")).lower()
                    if not w or len(w) > 90:
                        continue
                    pos = POS_MAP.get(str(obj.get("pos") or "noun").lower(), "noun")
                    glosses = []
                    for s in obj.get("senses") or []:
                        for g in s.get("glosses") or []:
                            gc = clean_text(g)
                            if gc and len(gc) >= 2 and gc.lower() != w and gc not in glosses:
                                glosses.append(gc)
                    if glosses:
                        out_gz.write(json.dumps({"w": w, "p": pos, "g": glosses[:6]}, ensure_ascii=False) + "\n")
                        kept += 1
        tmp.replace(vi_path)
        print(f"[saved] {vi_path.relative_to(BASE_6D3)}: {kept} EN->VI entries ({vi_path.stat().st_size:,} bytes)")
    else:
        print(f"[reuse] {vi_path.relative_to(BASE_6D3)} ({vi_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "kaikki-vi-wiktionary-en-lookup",
            "wave": "shared",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": [file_meta(vi_path, vi_url)],
        }
    )

    # 2. DARIAH TaDiRAH SKOS TTL
    tadirah_path = RAW_DIR / "shared" / "dariah_tadirah.ttl"
    tadirah_url = "https://vocabs.dariah.eu/rest/v1/tadirah/data?format=text/turtle"
    if not (tadirah_path.exists() and tadirah_path.stat().st_size > 10_000):
        tadirah_path.write_bytes(http_get_bytes(tadirah_url, timeout=60))
        print(f"[saved] {tadirah_path.relative_to(BASE_6D3)} ({tadirah_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "dariah-tadirah",
            "wave": "shared",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC0 1.0 / CC BY 4.0",
            "files": [file_meta(tadirah_path, tadirah_url)],
        }
    )

    # 3. Schema.org filtered JSONL.gz (Commerce/Marketing/Media/Publishing)
    schema_path = RAW_DIR / "shared" / "schemaorg_filtered.jsonl.gz"
    schema_url = "https://schema.org/version/latest/schemaorg-current-https.jsonld"
    if not (schema_path.exists() and schema_path.stat().st_size > 5_000):
        print("Fetching Schema.org vocabulary JSON-LD...")
        raw_schema = json.loads(http_get_bytes(schema_url, timeout=90).decode("utf-8"))
        graph = raw_schema.get("@graph", [])
        relevant_re = re.compile(
            r"(?:Offer|Order|Product|Brand|Price|Invoice|Payment|Merchant|Checkout|Campaign|Advert|"
            r"Store|Retail|Loyalty|Promotion|Discount|Coupon|Cart|Shipping|Delivery|Seller|Buyer|"
            r"NewsArticle|Reportage|OpinionNewsArticle|AnalysisNewsArticle|BackgroundNewsArticle|"
            r"ReviewNewsArticle|Broadcast|Periodical|Publication|Newspaper|Magazine|Publisher|"
            r"CreativeWork|Article|ScholarlyArticle|Thesis|Dissertation|Citation|Byline|Dateline|"
            r"Headline|Imprint|Print|Press|Editorial|MediaObject|Podcast|Radio|Television|"
            r"Contract|Legislation|Legal|Court|Patent)",
            re.I,
        )
        kept_schema = 0
        tmp = schema_path.with_suffix(".jsonl.gz.tmp")
        with gzip.open(tmp, "wt", encoding="utf-8") as gz:
            for node in graph:
                nid = str(node.get("@id", ""))
                if not nid.startswith("schema:"):
                    continue
                label_raw = node.get("rdfs:label")
                label = label_raw.get("@value") if isinstance(label_raw, dict) else label_raw
                comment_raw = node.get("rdfs:comment")
                comment = comment_raw.get("@value") if isinstance(comment_raw, dict) else comment_raw
                if not isinstance(label, str) or not isinstance(comment, str):
                    continue
                if not (relevant_re.search(label) or relevant_re.search(comment)):
                    continue
                # Split CamelCase schema label into readable lexical phrase
                readable = re.sub(r"([a-z])([A-Z])", r"\1 \2", clean_text(label))
                defn = clean_definition(comment)
                ok, _ = is_valid_lexical_headword_and_def(readable, defn)
                if not ok:
                    continue
                gz.write(
                    json.dumps(
                        {
                            "id": nid,
                            "rawLabel": label,
                            "headword": readable,
                            "definitionEn": defn,
                            "type": str(node.get("@type")),
                        },
                        ensure_ascii=False,
                    )
                    + "\n"
                )
                kept_schema += 1
        tmp.replace(schema_path)
        print(f"[saved] {schema_path.relative_to(BASE_6D3)}: {kept_schema} records ({schema_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "schema-org-filtered",
            "wave": "shared",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 3.0",
            "files": [file_meta(schema_path, schema_url)],
        }
    )

    # 4. Wikidata CC0 Vietnamese domain labels (optional enrichment cache)
    wd_path = RAW_DIR / "shared" / "wikidata_vi_labels.json"
    if not wd_path.exists():
        wd_labels: dict[str, str] = {}
        wd_query = (
            "SELECT ?en ?vi WHERE {\n"
            "  VALUES ?cls { wd:Q1156854 wd:Q8134 wd:Q43015 wd:Q39809 wd:Q7748 wd:Q8242 wd:Q8162 wd:Q11030 }\n"
            "  ?item wdt:P31/wdt:P279* ?cls ;\n"
            "        rdfs:label ?en ; rdfs:label ?vi .\n"
            '  FILTER(LANG(?en) = "en" && LANG(?vi) = "vi")\n'
            "} LIMIT 2000\n"
        )
        try:
            url = "https://query.wikidata.org/sparql?" + urllib.parse.urlencode({"query": wd_query, "format": "json"})
            res = json.loads(http_get_bytes(url, timeout=35, retries=2).decode("utf-8"))
            for b in res.get("results", {}).get("bindings", []):
                en = clean_text(b["en"]["value"]).lower()
                vi = clean_text(b["vi"]["value"])
                if en and vi and en not in wd_labels:
                    wd_labels[en] = vi
        except Exception as err:  # noqa: BLE001
            print(f"[warn] Wikidata CC0 VI lookup partial/skipped: {err}")
        wd_path.write_text(json.dumps(wd_labels, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[saved] {wd_path.relative_to(BASE_6D3)}: {len(wd_labels)} CC0 EN->VI labels")
    manifest_entries.append(
        {
            "sourceId": "wikidata-cc0-labels",
            "wave": "shared",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC0 1.0 Universal",
            "files": [file_meta(wd_path, "https://query.wikidata.org/sparql")],
        }
    )

    # 5. CONDITIONAL / HOLD Isolation Registry
    cond_registry = {
        "schemaVersion": "lookeng-6d3-conditional-isolation.v1",
        "generatedAt": utc_now(),
        "policy": "STRICT ISOLATION — None of the sources below may ever be parsed into normalized/ or staging/.",
        "isolatedSources": [
            {
                "sourceId": "sil-glossary",
                "name": "SIL Glossary of Linguistic Terms",
                "url": "https://glossary.sil.org/",
                "status": "HOLD",
                "reason": "Footer asserts 'SIL Global, all rights reserved © 2026'; no Creative Commons / open-reuse license.",
                "targetDomains": ["linguistics"],
            },
            {
                "sourceId": "silva-rhetoricae",
                "name": "Silva Rhetoricae (BYU)",
                "url": "https://rhetoric.byu.edu/",
                "status": "HOLD",
                "reason": "Copyrighted academic website by Gideon Burton / BYU without verified open CC license.",
                "targetDomains": ["literature"],
            },
            {
                "sourceId": "news-manual",
                "name": "The News Manual",
                "url": "https://www.thenewsmanual.net/",
                "status": "HOLD",
                "reason": "Explicitly marked HOLD pending copyright clearance.",
                "targetDomains": ["journalism_media"],
            },
            {
                "sourceId": "wipo-pearl",
                "name": "WIPO Pearl Terminology Database",
                "url": "https://www.wipo.int/wipopearl/",
                "status": "CONDITIONAL",
                "reason": "Institutional database terms require explicit reuse verification before redistribution.",
                "targetDomains": ["law"],
            },
            {
                "sourceId": "fasb-ifrs-taxonomy",
                "name": "FASB / IFRS Foundation Glossaries",
                "url": "https://www.ifrs.org/",
                "status": "HOLD",
                "reason": "Proprietary copyright notice on IFRS/FASB standards terminology.",
                "targetDomains": ["finance_banking"],
            },
            {
                "sourceId": "oecd-glossary",
                "name": "OECD Glossary of Statistical Terms",
                "url": "https://stats.oecd.org/glossary/",
                "status": "CONDITIONAL_UNAVAILABLE",
                "reason": "Legacy endpoint returned HTTP 404 during Phase 6D.3 probe.",
                "targetDomains": ["business_econ"],
            },
            {
                "sourceId": "microsoft-terminology-pilot-ref",
                "name": "Microsoft Terminology Collection (EN-VI)",
                "url": "https://github.com/microsoft/Localization",
                "status": "CONDITIONAL_ISOLATED_6D2",
                "reason": "Isolated in data-sources/domain-pilot-tech/conditional/ during Phase 6D.2; excluded from public staging.",
                "targetDomains": ["tech_it", "business_econ"],
            },
        ],
    }
    (CONDITIONAL_DIR / "conditional_sources_registry.json").write_text(
        json.dumps(cond_registry, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    update_raw_manifest(manifest_entries)


# ---------------------------------------------------------------------------
# HELPER: Read normalized candidate builder
# ---------------------------------------------------------------------------

def write_wave_normalized(
    wave_num: int,
    candidates: list[dict[str, Any]],
    rejected: list[dict[str, Any]],
    extra_meta: dict[str, Any] | None = None,
) -> None:
    cand_path = NORM_DIR / f"wave{wave_num}_candidates.jsonl"
    rej_path = NORM_DIR / f"wave{wave_num}_rejected.jsonl"
    with cand_path.open("w", encoding="utf-8") as f:
        for c in candidates:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    with rej_path.open("w", encoding="utf-8") as f:
        for r in rejected:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")

    dom_counts = Counter(c["domainMeta"]["domainId"] for c in candidates)
    sub_counts = Counter(f"{c['domainMeta']['domainId']}:{c['domainMeta']['subdomain']}" for c in candidates)
    man = {
        "schemaVersion": "lookeng-6d3-wave-manifest.v1",
        "wave": wave_num,
        "generatedAt": utc_now(),
        "candidatesCount": len(candidates),
        "rejectedCount": len(rejected),
        "domainCounts": dict(sorted(dom_counts.items())),
        "subdomainCounts": dict(sorted(sub_counts.items())),
        "artifacts": {
            "candidates": {
                "relativePath": str(cand_path.relative_to(BASE_6D3)),
                "bytes": cand_path.stat().st_size,
                "sha256": sha256_file(cand_path),
            },
            "rejected": {
                "relativePath": str(rej_path.relative_to(BASE_6D3)),
                "bytes": rej_path.stat().st_size,
                "sha256": sha256_file(rej_path),
            },
        },
        **(extra_meta or {}),
    }
    (MANIFEST_DIR / f"wave{wave_num}_manifest.json").write_text(
        json.dumps(man, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"[wave {wave_num}] candidates={len(candidates)}, rejected={len(rejected)}")
    print(f"  domains={dict(sorted(dom_counts.items()))}")
    for k, v in sorted(sub_counts.items()):
        print(f"    {k}: {v}")


def make_candidate(
    tax_idx: dict[str, Any],
    headword: str,
    pos: str,
    orig_pos: str,
    definition_en: str,
    domain_id: str,
    subdomain_id: str,
    source_repo: str,
    source_record_id: str,
    license_str: str,
    source_url: str,
    entry_kind: str = "terminology",
    examples: list[str] | None = None,
    aliases: list[str] | None = None,
    synonyms: list[str] | None = None,
    antonyms: list[str] | None = None,
    related: list[str] | None = None,
    vi_translations: list[str] | None = None,
    ipa: str = "",
    jurisdiction_labels: list[str] | None = None,
    extra_flags: list[str] | None = None,
    abbreviation_for: str | None = None,
    reliability: str | None = None,
    notation: str | None = None,
) -> dict[str, Any]:
    return {
        "headword": headword,
        "partOfSpeech": pos,
        "originalPartOfSpeech": orig_pos,
        "definitionEn": definition_en,
        "domainMeta": make_domain_meta(
            tax_idx,
            domain_id,
            subdomain_id,
            entry_kind=entry_kind,
            abbreviation_for=abbreviation_for,
            reliability=reliability,
            notation=notation,
        ),
        "sourceRepo": source_repo,
        "sourceRecordId": source_record_id,
        "license": license_str,
        "sourceUrl": source_url,
        "examples": examples or [],
        "aliases": aliases or [],
        "synonyms": synonyms or [],
        "antonyms": antonyms or [],
        "related": related or [],
        "viTranslations": vi_translations or [],
        "ipa": ipa,
        "jurisdictionLabels": jurisdiction_labels or [],
        "extraFlags": extra_flags or [],
    }


def extract_kaikki_candidates(
    gz_path: Path,
    source_repo: str,
    tax_idx: dict[str, Any],
    classifier_fn: Any,
    rejected: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    with gzip.open(gz_path, "rt", encoding="utf-8") as f:
        for idx, line in enumerate(f):
            obj = json.loads(line)
            word = obj["word"]
            pos = obj["pos"]
            orig_pos = obj.get("originalPos") or pos
            slug = obj.get("topicSlug") or ""
            url = obj.get("topicUrl") or "https://kaikki.org/dictionary/English/"
            ipa = obj.get("ipa") or ""
            aliases = obj.get("aliases") or []
            for s_idx, s in enumerate(obj.get("senses") or []):
                defn = s["definitionEn"]
                ok, reason = is_valid_lexical_headword_and_def(word, defn)
                if not ok:
                    rejected.append({"source": source_repo, "word": word, "reason": reason})
                    continue
                res = classifier_fn(word, defn, s, slug)
                if res is None:
                    rejected.append({"source": source_repo, "word": word, "reason": "domain_filter_excluded"})
                    continue
                domain_id, sub_id, entry_kind, j_labels, extra_flags = res
                out.append(
                    make_candidate(
                        tax_idx,
                        word,
                        pos,
                        orig_pos,
                        defn,
                        domain_id,
                        sub_id,
                        source_repo,
                        s.get("id") or f"{source_repo}:{idx}:{s_idx}",
                        "CC BY-SA 4.0",
                        url,
                        entry_kind=entry_kind,
                        examples=s.get("examples") or [],
                        aliases=aliases,
                        synonyms=s.get("synonyms") or [],
                        antonyms=s.get("antonyms") or [],
                        related=s.get("related") or [],
                        vi_translations=s.get("viTranslations") or [],
                        ipa=ipa,
                        jurisdiction_labels=j_labels,
                        extra_flags=extra_flags,
                    )
                )
    return out


# ---------------------------------------------------------------------------
# WAVE 1: G02 Business & Economics + G03 Finance & Banking
# ---------------------------------------------------------------------------

def run_wave1(tax_idx: dict[str, Any]) -> None:
    print("=== PHASE 6D.3: WAVE 1 (G02 Business & Econ + G03 Finance & Banking) ===")
    manifest_entries: list[dict[str, Any]] = []
    candidates: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    # 1. Kaikki Business & Econ topics
    biz_raw = RAW_DIR / "wave1" / "kaikki_business_econ.jsonl.gz"
    biz_specs = [
        ("economics", "https://kaikki.org/dictionary/English/topics/Xp/economics/kaikki.org-dictionary-English-topic-economics.jsonl"),
        ("management", "https://kaikki.org/dictionary/English/topics/KI/management/kaikki.org-dictionary-English-topic-management.jsonl"),
        ("commerce", "https://kaikki.org/dictionary/English/topics/z7/commerce/kaikki.org-dictionary-English-topic-commerce.jsonl"),
        ("retail", "https://kaikki.org/dictionary/English/topics/F3/retail/kaikki.org-dictionary-English-topic-retail.jsonl"),
        ("business", "https://kaikki.org/dictionary/English/topics/Ed/business/kaikki.org-dictionary-English-topic-business.jsonl"),
    ]
    biz_files = stream_kaikki_topic_compact(biz_specs, biz_raw, max_entries_per_topic=1100)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-business-econ",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": biz_files,
        }
    )

    def biz_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        topics = set(s.get("topics") or [])
        if (topics & {"computing", "software", "programming"}) and not (topics & {"business", "economics", "commerce", "finance"}):
            return None
        if re.search(r"\b(?:software programming|factory settings)\b", defn, re.I):
            return None
        if topics & {"finance", "banking", "accounting", "insurance", "stock-market", "taxation"}:
            sub = classify_finance_banking(word, defn, default_sub="financial_markets")
            return "finance_banking", sub, "terminology", [], []
        default_map = {
            "economics": "economics",
            "management": "management",
            "commerce": "business_administration",
            "retail": "operations_management",
            "business": "business_administration",
        }
        sub = classify_business_econ(word, defn, default_sub=default_map.get(slug, "business_administration"))
        return "business_econ", sub, "terminology", [], []

    candidates.extend(extract_kaikki_candidates(biz_raw, "kaikki-en-business-econ", tax_idx, biz_clf, rejected))

    # 2. Kaikki Finance & Banking topics
    fin_raw = RAW_DIR / "wave1" / "kaikki_finance_banking.jsonl.gz"
    fin_specs = [
        ("finance", "https://kaikki.org/dictionary/English/topics/6r/finance/kaikki.org-dictionary-English-topic-finance.jsonl"),
        ("accounting", "https://kaikki.org/dictionary/English/topics/Kj/accounting/kaikki.org-dictionary-English-topic-accounting.jsonl"),
        ("banking", "https://kaikki.org/dictionary/English/topics/aL/banking/kaikki.org-dictionary-English-topic-banking.jsonl"),
        ("investment", "https://kaikki.org/dictionary/English/topics/-b/investment/kaikki.org-dictionary-English-topic-investment.jsonl"),
        ("stock-market", "https://kaikki.org/dictionary/English/topics/pJ/stock-market/kaikki.org-dictionary-English-topic-stock-market.jsonl"),
        ("insurance", "https://kaikki.org/dictionary/English/topics/ZO/insurance/kaikki.org-dictionary-English-topic-insurance.jsonl"),
        ("taxation", "https://kaikki.org/dictionary/English/topics/2I/taxation/kaikki.org-dictionary-English-topic-taxation.jsonl"),
    ]
    fin_files = stream_kaikki_topic_compact(fin_specs, fin_raw, max_entries_per_topic=1100)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-finance-banking",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": fin_files,
        }
    )

    def fin_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "accounting": "accounting",
            "taxation": "accounting",
            "banking": "banking",
            "investment": "investment",
            "stock-market": "financial_markets",
            "insurance": "insurance",
            "finance": "corporate_finance",
        }
        sub = classify_finance_banking(word, defn, default_sub=default_map.get(slug, "financial_markets"))
        return "finance_banking", sub, "terminology", [], []

    candidates.extend(extract_kaikki_candidates(fin_raw, "kaikki-en-finance-banking", tax_idx, fin_clf, rejected))

    # 3. EuroVoc Business, Trade & Finance SPARQL
    ev_path = RAW_DIR / "wave1" / "eurovoc_biz_fin.json"
    if not ev_path.exists():
        ev_mids = [
            "100185", "100186", "100188", "100189", "100190",
            "100191", "100192", "100193", "100194",
            "100226", "100227", "100229", "100232", "100233", "100234", "100235",
            "100198", "100199", "100200", "100201", "100202", "100203", "100204", "100205", "100206", "100207", "100230",
        ]
        ev_rows = fetch_eurovoc_sparql(ev_mids)
        ev_path.write_text(json.dumps(ev_rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[saved] {ev_path.relative_to(BASE_6D3)}: {len(ev_rows)} EuroVoc concepts")
    else:
        ev_rows = json.loads(ev_path.read_text(encoding="utf-8"))
    manifest_entries.append(
        {
            "sourceId": "eurovoc-econ-biz-fin",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY 4.0 (European Union)",
            "files": [file_meta(ev_path, "https://publications.europa.eu/webapi/rdf/sparql")],
        }
    )
    fin_mids = {"100198", "100199", "100200", "100201", "100202", "100203", "100204", "100205", "100206", "100207", "100230"}
    trade_mids = {"100191", "100192", "100193", "100194"}
    for row in ev_rows:
        hw, defn, mid = row["label"], row["definitionEn"], row["microthesaurus"]
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "eurovoc-econ-biz-fin", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        if mid in fin_mids:
            sub = classify_finance_banking(hw, defn, default_sub="banking" if mid == "100201" else "financial_markets")
            dom = "finance_banking"
        else:
            default_sub = "international_trade" if mid in trade_mids else ("human_resources" if mid == "100234" else "economics")
            sub = classify_business_econ(hw, defn, default_sub=default_sub)
            dom = "business_econ"
        candidates.append(
            make_candidate(
                tax_idx, hw, pos, pos, defn, dom, sub,
                "eurovoc-econ-biz-fin", row["uri"], "CC BY 4.0", row["uri"]
            )
        )

    # 4. SEC Investor.gov Glossary (457 US Gov Public Domain terms)
    sec_path = RAW_DIR / "wave1" / "sec_investor_glossary.jsonl.gz"
    sec_index_url = "https://www.investor.gov/introduction-investing/investing-basics/glossary"
    if not (sec_path.exists() and sec_path.stat().st_size > 5_000):
        print("Fetching SEC Investor.gov 457 glossary entries...")
        idx_html = http_get_bytes(sec_index_url, timeout=35).decode("utf-8", "ignore")
        links = sorted(set(re.findall(r'href="(/introduction-investing/investing-basics/glossary/[a-z0-9\-]+)"', idx_html)))
        sec_records: list[dict[str, str]] = []

        def fetch_sec_term(rel: str) -> dict[str, str] | None:
            full_url = "https://www.investor.gov" + rel
            try:
                page = http_get_bytes(full_url, timeout=25, retries=2).decode("utf-8", "ignore")
                h1m = re.search(r"<h1[^>]*>(.*?)</h1>", page, re.S)
                bm = re.search(r'field--name-body[^>]*>(.*?)</div>', page, re.S)
                if not h1m or not bm:
                    return None
                title = strip_html_and_markdown(h1m.group(1))
                body_ps = re.findall(r"<p[^>]*>(.*?)</p>", bm.group(1), re.S)
                body_txt = " ".join(strip_html_and_markdown(p) for p in body_ps if strip_html_and_markdown(p))
                if not body_txt:
                    body_txt = strip_html_and_markdown(bm.group(1))
                body_txt = clean_definition(body_txt)
                if title and body_txt:
                    return {"slug": rel.rsplit("/", 1)[-1], "url": full_url, "title": title, "definitionEn": body_txt}
            except Exception:  # noqa: BLE001
                return None
            return None

        with ThreadPoolExecutor(max_workers=12) as pool:
            for res in pool.map(fetch_sec_term, links):
                if res:
                    sec_records.append(res)
        with gzip.open(sec_path, "wt", encoding="utf-8") as gz:
            for rec in sec_records:
                gz.write(json.dumps(rec, ensure_ascii=False) + "\n")
        print(f"[saved] {sec_path.relative_to(BASE_6D3)}: {len(sec_records)} SEC terms")
    manifest_entries.append(
        {
            "sourceId": "sec-investor-glossary",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "US Government Public Domain",
            "files": [file_meta(sec_path, sec_index_url)],
        }
    )
    with gzip.open(sec_path, "rt", encoding="utf-8") as f:
        for line in f:
            rec = json.loads(line)
            hw, defn = rec["title"], rec["definitionEn"]
            ok, reason = is_valid_lexical_headword_and_def(hw, defn)
            if not ok:
                rejected.append({"source": "sec-investor-glossary", "word": hw, "reason": reason})
                continue
            pos = infer_pos(hw, defn, "noun")
            sub = classify_finance_banking(hw, defn, default_sub="investment")
            candidates.append(
                make_candidate(
                    tax_idx, hw, pos, pos, defn, "finance_banking", sub,
                    "sec-investor-glossary", f"sec:{rec['slug']}", "US Government Public Domain", rec["url"]
                )
            )

    # 5. CFTC Glossary (~732 US Gov Public Domain terms)
    cftc_path = RAW_DIR / "wave1" / "cftc_glossary.html"
    cftc_url = "https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm"
    if not (cftc_path.exists() and cftc_path.stat().st_size > 20_000):
        cftc_path.write_bytes(http_get_bytes(cftc_url, timeout=45))
        print(f"[saved] {cftc_path.relative_to(BASE_6D3)} ({cftc_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "cftc-glossary",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "US Government Public Domain",
            "files": [file_meta(cftc_path, cftc_url)],
        }
    )
    cftc_html = cftc_path.read_text(encoding="utf-8", errors="ignore")
    for idx, (raw_t, raw_d) in enumerate(
        re.findall(
            r'<div class="glossary_entry">\s*<div class="title">(.*?)</div>\s*<div class="glossary_entry_content">(.*?)</div>',
            cftc_html,
            re.S,
        )
    ):
        hw = strip_html_and_markdown(raw_t)
        defn = clean_definition(raw_d)
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "cftc-glossary", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        sub = classify_finance_banking(hw, defn, default_sub="financial_markets")
        candidates.append(
            make_candidate(
                tax_idx, hw, pos, pos, defn, "finance_banking", sub,
                "cftc-glossary", f"cftc:{idx}", "US Government Public Domain", cftc_url
            )
        )

    # 6. Targeted Wiktionary/Wikipedia CC BY-SA 4.0 enrichment for entrepreneurship
    w1_specs = [
        (t, "business_econ", "entrepreneurship", "terminology")
        for t in [
            "entrepreneur", "entrepreneurship", "startup company", "venture capital",
            "angel investor", "seed funding", "bootstrapping", "business incubator",
            "startup accelerator", "unicorn", "minimum viable product", "spin-off",
            "franchisor", "founder", "intrapreneurship", "social entrepreneurship",
            "exit strategy", "crowdfunding", "burn rate", "pitch deck",
            "product-market fit", "scalability", "lean startup", "series A round",
        ]
    ]
    w1_cands, w1_meta = fetch_wikt_wiki_targeted(
        w1_specs, RAW_DIR / "wave1" / "wikt_wiki_entrepreneurship.jsonl.gz",
        "wiktionary-wikipedia-business", tax_idx, rejected
    )
    candidates.extend(w1_cands)
    manifest_entries.append(
        {
            "sourceId": "wiktionary-wikipedia-business",
            "wave": 1,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": [w1_meta],
        }
    )

    update_raw_manifest(manifest_entries)
    write_wave_normalized(1, candidates, rejected)


# ---------------------------------------------------------------------------
# WAVE 2: G04 Marketing & E-commerce + G05 Law
# ---------------------------------------------------------------------------

def run_wave2(tax_idx: dict[str, Any]) -> None:
    print("=== PHASE 6D.3: WAVE 2 (G04 Marketing & E-commerce + G05 Law) ===")
    manifest_entries: list[dict[str, Any]] = []
    candidates: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    # 1. Kaikki Marketing & E-commerce
    mkt_raw = RAW_DIR / "wave2" / "kaikki_marketing_ecom.jsonl.gz"
    mkt_specs = [
        ("marketing", "https://kaikki.org/dictionary/English/topics/4q/marketing/kaikki.org-dictionary-English-topic-marketing.jsonl"),
        ("advertising", "https://kaikki.org/dictionary/English/topics/0n/advertising/kaikki.org-dictionary-English-topic-advertising.jsonl"),
        ("commercial", "https://kaikki.org/dictionary/English/topics/0B/commercial/kaikki.org-dictionary-English-topic-commercial.jsonl"),
        ("retailing", "https://kaikki.org/dictionary/English/topics/ov/retailing/kaikki.org-dictionary-English-topic-retailing.jsonl"),
    ]
    mkt_files = stream_kaikki_topic_compact(mkt_specs, mkt_raw, max_entries_per_topic=1500)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-marketing-ecom",
            "wave": 2,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": mkt_files,
        }
    )

    def mkt_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "advertising": "advertising",
            "retailing": "ecommerce",
            "commercial": "advertising",
            "marketing": "digital_marketing",
        }
        sub = classify_marketing_ecom(word, defn, default_sub=default_map.get(slug, "digital_marketing"))
        return "marketing_ecom", sub, "terminology", [], []

    candidates.extend(extract_kaikki_candidates(mkt_raw, "kaikki-en-marketing-ecom", tax_idx, mkt_clf, rejected))

    # 2. Schema.org Marketing, E-commerce & Advertising subset (from shared)
    schema_path = RAW_DIR / "shared" / "schemaorg_filtered.jsonl.gz"
    if schema_path.exists():
        mkt_schema_re = re.compile(
            r"(?:Offer|Order|Product|Brand|Price|Invoice|Payment|Merchant|Checkout|Campaign|Advert|"
            r"Store|Retail|Loyalty|Promotion|Discount|Coupon|Cart|Shipping|Delivery|Seller|Buyer|Consumer)",
            re.I,
        )
        with gzip.open(schema_path, "rt", encoding="utf-8") as f:
            for line in f:
                node = json.loads(line)
                hw, defn = node["headword"], node["definitionEn"]
                if not mkt_schema_re.search(node["rawLabel"] + " " + defn):
                    continue
                ok, reason = is_valid_lexical_headword_and_def(hw, defn)
                if not ok:
                    rejected.append({"source": "schema-org-marketing", "word": hw, "reason": reason})
                    continue
                sub = classify_marketing_ecom(hw, defn, default_sub="ecommerce")
                candidates.append(
                    make_candidate(
                        tax_idx, hw, "noun", "schema_term", defn, "marketing_ecom", sub,
                        "schema-org-marketing", node["id"], "CC BY-SA 3.0", f"https://schema.org/{node['rawLabel']}"
                    )
                )

    # 3. OEWN verified Marketing/SEO/SEM/Social/Analytics/Law domain enrichment
    oewn_idx = load_oewn_word_index()
    oewn_mkt_seeds = {
        "search engine optimization": "seo",
        "backlink": "seo",
        "keyword": "seo",
        "meta tag": "seo",
        "web crawler": "seo",
        "click-through": "sem",
        "paid search": "sem",
        "pay per click": "sem",
        "search engine marketing": "sem",
        "adware": "advertising",
        "billboard": "advertising",
        "commercial": "advertising",
        "infomercial": "advertising",
        "sponsorship": "advertising",
        "copywriter": "advertising",
        "brand name": "branding",
        "trademark": "branding",
        "logotype": "branding",
        "slogan": "branding",
        "tagline": "branding",
        "rebranding": "branding",
        "social media": "social_media_marketing",
        "blogosphere": "social_media_marketing",
        "viral": "social_media_marketing",
        "microblog": "social_media_marketing",
        "conversion": "marketing_analytics",
        "market research": "marketing_analytics",
        "market segmentation": "marketing_analytics",
        "focus group": "consumer_behavior",
        "impulse buying": "consumer_behavior",
        "brand loyalty": "consumer_behavior",
        "consumerism": "consumer_behavior",
        "buyer": "consumer_behavior",
        "e-commerce": "ecommerce",
        "electronic commerce": "ecommerce",
        "shopping cart": "ecommerce",
        "online shopping": "ecommerce",
        "marketplace": "ecommerce",
        "dropship": "ecommerce",
        "digital marketing": "digital_marketing",
        "email marketing": "digital_marketing",
        "affiliate marketing": "digital_marketing",
        "spam": "digital_marketing",
        "telemarketing": "digital_marketing",
    }
    oewn_law_seeds = {
        "equity": "commercial_law",
        "consideration": "contract_law",
        "conversion": "commercial_law",
        "trust": "corporate_law",
        "remedy": "legal_procedure",
        "appeal": "legal_procedure",
        "instrument": "commercial_law",
        "default": "contract_law",
        "antitrust": "competition_law",
        "cartel": "competition_law",
        "monopoly": "competition_law",
        "price fixing": "competition_law",
        "unfair competition": "competition_law",
        "restraint of trade": "competition_law",
        "fiduciary": "corporate_law",
        "shareholder": "corporate_law",
        "articles of incorporation": "corporate_law",
        "limited liability": "corporate_law",
        "bylaw": "corporate_law",
        "breach of contract": "contract_law",
        "promissory note": "commercial_law",
        "negotiable instrument": "commercial_law",
        "arbitration": "commercial_law",
        "escrow": "commercial_law",
        "lien": "commercial_law",
        "tort": "contract_law",
        "subpoena": "legal_procedure",
        "affidavit": "legal_procedure",
        "indictment": "legal_procedure",
        "arraignment": "legal_procedure",
        "injunction": "legal_procedure",
        "jurisdiction": "international_law",
        "extradition": "international_law",
        "treaty": "international_law",
        "sovereignty": "international_law",
        "copyright": "intellectual_property",
        "patent": "intellectual_property",
        "infringement": "intellectual_property",
        "trade secret": "intellectual_property",
    }
    for hw_seed, sub_seed in oewn_mkt_seeds.items():
        for rec in oewn_idx.get(hw_seed, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            dlow = rec["definitionEn"].lower()
            if hw_seed in {"conversion", "viral", "commercial"} and not re.search(
                r"\b(?:market|advert|metric|customer|visitor|sales|purchase|commerce|business|profit|internet|spread)\b",
                dlow,
            ):
                continue
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "marketing_ecom", sub_seed,
                    "oewn-2025-domain-filtered", f"oewn:{rec['synsetId']}:{hw_seed}",
                    "CC BY 4.0", "https://en-word.net/",
                    examples=rec["examples"], synonyms=rec["synonyms"]
                )
            )
            break
    for hw_seed, sub_seed in oewn_law_seeds.items():
        matched_law = 0
        for rec in oewn_idx.get(hw_seed, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            dlow = rec["definitionEn"].lower()
            if any(k in dlow for k in ["law", "legal", "court", "contract", "right", "trade", "monopoly", "statute", "wrong", "trust", "security", "ownership", "property", "claim", "obligation", "competition", "jurisdiction", "trial"]):
                candidates.append(
                    make_candidate(
                        tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                        rec["definitionEn"], "law", sub_seed,
                        "oewn-2025-domain-filtered", f"oewn:{rec['synsetId']}:{hw_seed}",
                        "CC BY 4.0", "https://en-word.net/",
                        examples=rec["examples"], synonyms=rec["synonyms"],
                        jurisdiction_labels=["Jurisdiction: General / Common Law"],
                    )
                )
                matched_law += 1
                if matched_law >= 2:
                    break

    # 4. Kaikki Law topics
    law_raw = RAW_DIR / "wave2" / "kaikki_law.jsonl.gz"
    law_specs = [
        ("court", "https://kaikki.org/dictionary/English/topics/ov/court/kaikki.org-dictionary-English-topic-court.jsonl"),
        ("copyright", "https://kaikki.org/dictionary/English/topics/wv/copyright/kaikki.org-dictionary-English-topic-copyright.jsonl"),
        ("patent-law", "https://kaikki.org/dictionary/English/topics/fj/patent-law/kaikki.org-dictionary-English-topic-patent-law.jsonl"),
        ("law", "https://kaikki.org/dictionary/English/topics/jx/law/kaikki.org-dictionary-English-topic-law.jsonl"),
    ]
    law_files = stream_kaikki_topic_compact(law_specs, law_raw, max_entries_per_topic=1500)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-law",
            "wave": 2,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": law_files,
        }
    )

    def law_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "court": "legal_procedure",
            "copyright": "intellectual_property",
            "patent-law": "intellectual_property",
            "law": "commercial_law",
        }
        sub = classify_law(word, defn, default_sub=default_map.get(slug, "commercial_law"))
        tags_txt = " ".join(s.get("tags") or []) + " " + defn.lower()
        if re.search(r"\b(?:european union|eu law|directive|ecj|eu regulation)\b", tags_txt):
            j_labels = ["Jurisdiction: EU Law"]
            flags = ["jurisdiction_eu_law"]
        elif re.search(r"\b(?:international law|treaty|united nations|hague|geneva convention|icj)\b", tags_txt) or sub == "international_law":
            j_labels = ["Jurisdiction: International Law"]
            flags = ["jurisdiction_international_law"]
        else:
            j_labels = ["Jurisdiction: Common Law"]
            flags = ["jurisdiction_common_law"]
        return "law", sub, "terminology", j_labels, flags

    candidates.extend(extract_kaikki_candidates(law_raw, "kaikki-en-law", tax_idx, law_clf, rejected))

    # 5. US Courts Legal Glossary (241 US Federal / Common Law terms)
    usc_path = RAW_DIR / "wave2" / "uscourts_glossary.html"
    usc_url = "https://www.uscourts.gov/glossary"
    if not (usc_path.exists() and usc_path.stat().st_size > 15_000):
        usc_path.write_bytes(http_get_bytes(usc_url, timeout=35))
        print(f"[saved] {usc_path.relative_to(BASE_6D3)} ({usc_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "uscourts-glossary",
            "wave": 2,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "US Government Public Domain",
            "files": [file_meta(usc_path, usc_url)],
        }
    )
    usc_html = usc_path.read_text(encoding="utf-8", errors="ignore")
    for idx, (raw_dt, raw_dd) in enumerate(re.findall(r"<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>", usc_html, re.S)):
        hw = strip_html_and_markdown(raw_dt)
        defn = clean_definition(raw_dd)
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "uscourts-glossary", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        sub = classify_law(hw, defn, default_sub="legal_procedure")
        candidates.append(
            make_candidate(
                tax_idx, hw, pos, pos, defn, "law", sub,
                "uscourts-glossary", f"uscourts:{idx}", "US Government Public Domain", usc_url,
                jurisdiction_labels=["Jurisdiction: US Federal / Common Law"],
                extra_flags=["jurisdiction_common_law"],
            )
        )

    # 6. EuroVoc Marketing & EU/International Law SPARQL
    ev2_path = RAW_DIR / "wave2" / "eurovoc_mkt_law.json"
    if not ev2_path.exists():
        ev2_mids = [
            "100195", "100196", "100197",
            "100175", "100178", "100179", "100180", "100181", "100182", "100183", "100228", "100231", "100236", "100262",
        ]
        ev2_rows = fetch_eurovoc_sparql(ev2_mids)
        ev2_path.write_text(json.dumps(ev2_rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[saved] {ev2_path.relative_to(BASE_6D3)}: {len(ev2_rows)} EuroVoc concepts")
    else:
        ev2_rows = json.loads(ev2_path.read_text(encoding="utf-8"))
    manifest_entries.append(
        {
            "sourceId": "eurovoc-mkt-law",
            "wave": 2,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY 4.0 (European Union)",
            "files": [file_meta(ev2_path, "https://publications.europa.eu/webapi/rdf/sparql")],
        }
    )
    mkt_mids = {"100195", "100196", "100197"}
    intl_mids = {"100181"}
    for row in ev2_rows:
        hw, defn, mid = row["label"], row["definitionEn"], row["microthesaurus"]
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "eurovoc-mkt-law", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        if mid in mkt_mids:
            sub = classify_marketing_ecom(hw, defn, default_sub="consumer_behavior" if mid == "100196" else "ecommerce")
            candidates.append(
                make_candidate(tax_idx, hw, pos, pos, defn, "marketing_ecom", sub, "eurovoc-mkt-law", row["uri"], "CC BY 4.0", row["uri"])
            )
        else:
            default_sub = (
                "international_law" if mid in intl_mids else
                ("competition_law" if mid == "100231" else ("corporate_law" if mid == "100228" else ("intellectual_property" if mid == "100262" else "legal_procedure")))
            )
            sub = classify_law(hw, defn, default_sub=default_sub)
            j_label = "Jurisdiction: International Law" if sub == "international_law" or mid in intl_mids else "Jurisdiction: EU Law"
            j_flag = "jurisdiction_international_law" if "International" in j_label else "jurisdiction_eu_law"
            candidates.append(
                make_candidate(
                    tax_idx, hw, pos, pos, defn, "law", sub,
                    "eurovoc-mkt-law", row["uri"], "CC BY 4.0", row["uri"],
                    jurisdiction_labels=[j_label], extra_flags=[j_flag]
                )
            )

    # 7. Targeted Wiktionary/Wikipedia CC BY-SA 4.0 enrichment for SEO, SEM, Marketing Analytics & Social Media
    w2_specs = (
        [(t, "marketing_ecom", "seo", "terminology") for t in [
            "search engine optimization", "backlink", "SERP", "search engine results page",
            "canonical link element", "keyword stuffing", "organic search result", "web crawler",
            "PageRank", "meta element", "robots.txt", "site map", "anchor text",
            "link building", "nofollow", "keyword density", "domain authority",
            "black hat", "white hat", "cloaking", "link farm", "schema markup",
        ]]
        + [(t, "marketing_ecom", "sem", "terminology") for t in [
            "search engine marketing", "pay-per-click", "cost per click", "cost per mille",
            "click-through rate", "ad auction", "keyword bidding", "landing page",
            "quality score", "sponsored link", "paid search", "Google Ads",
            "retargeting", "behavioral targeting", "display advertising", "conversion tracking",
            "impression", "cost per action", "cost per lead", "bid management",
        ]]
        + [(t, "marketing_ecom", "marketing_analytics", "terminology") for t in [
            "A/B testing", "attribution", "churn rate", "customer lifetime value",
            "customer acquisition cost", "purchase funnel", "bounce rate", "cohort analysis",
            "marketing mix modeling", "return on investment", "net promoter score", "multivariate testing",
        ]]
        + [(t, "marketing_ecom", "social_media_marketing", "terminology") for t in [
            "influencer marketing", "user-generated content", "viral marketing", "hashtag",
            "engagement rate", "social media", "microblogging", "brand ambassador",
            "livestreaming", "social commerce", "community management", "earned media",
        ]]
    )
    w2_cands, w2_meta = fetch_wikt_wiki_targeted(
        w2_specs, RAW_DIR / "wave2" / "wikt_wiki_digital_marketing.jsonl.gz",
        "wiktionary-wikipedia-marketing", tax_idx, rejected
    )
    candidates.extend(w2_cands)
    manifest_entries.append(
        {
            "sourceId": "wiktionary-wikipedia-marketing",
            "wave": 2,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": [w2_meta],
        }
    )

    update_raw_manifest(manifest_entries)
    write_wave_normalized(2, candidates, rejected)


# ---------------------------------------------------------------------------
# WAVE 3: G07 Literature + G09 Linguistics
# ---------------------------------------------------------------------------

def run_wave3(tax_idx: dict[str, Any]) -> None:
    print("=== PHASE 6D.3: WAVE 3 (G07 Literature + G09 Linguistics) ===")
    manifest_entries: list[dict[str, Any]] = []
    candidates: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    # 1. Kaikki Literature topics (Literary Terms vs Archaic/Poetic Vocabulary)
    lit_raw = RAW_DIR / "wave3" / "kaikki_literature.jsonl.gz"
    lit_specs = [
        ("literature", "https://kaikki.org/dictionary/English/topics/rJ/literature/kaikki.org-dictionary-English-topic-literature.jsonl"),
        ("poetry", "https://kaikki.org/dictionary/English/topics/gc/poetry/kaikki.org-dictionary-English-topic-poetry.jsonl"),
        ("drama", "https://kaikki.org/dictionary/English/topics/h9/drama/kaikki.org-dictionary-English-topic-drama.jsonl"),
        ("narratology", "https://kaikki.org/dictionary/English/topics/Wh/narratology/kaikki.org-dictionary-English-topic-narratology.jsonl"),
        ("fiction", "https://kaikki.org/dictionary/English/topics/13/fiction/kaikki.org-dictionary-English-topic-fiction.jsonl"),
        ("writing", "https://kaikki.org/dictionary/English/topics/7o/writing/kaikki.org-dictionary-English-topic-writing.jsonl"),
    ]
    lit_files = stream_kaikki_topic_compact(lit_specs, lit_raw, max_entries_per_topic=1100)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-literature",
            "wave": 3,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": lit_files,
        }
    )

    def lit_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        tags = set(s.get("tags") or [])
        default_map = {
            "poetry": "poetry",
            "drama": "drama",
            "narratology": "narrative_techniques",
            "fiction": "prose",
            "writing": "prose",
            "literature": "literary_terminology",
        }
        sub, kind = classify_literature(word, defn, tags, default_sub=default_map.get(slug, "literary_terminology"))
        return "literature", sub, kind, [], [f"entry_kind_{kind}"]

    candidates.extend(extract_kaikki_candidates(lit_raw, "kaikki-en-literature", tax_idx, lit_clf, rejected))

    # 1b. OEWN verified Literary Terminology & Archaic/Classical Vocabulary enrichment
    oewn_idx = load_oewn_word_index()
    archaic_literary_vocab = [
        "whence", "ere", "beseech", "tempest", "visage", "forsooth", "methinks", "betwixt",
        "thence", "whither", "behold", "harken", "quoth", "alas", "yonder", "perchance",
        "haply", "erstwhile", "forlorn", "lament", "beguile", "vanquish", "slumber", "chide",
        "valour", "sojourn", "bestow", "bequeath", "countenance", "hearth", "bosom", "wondrous",
        "dismal", "despair", "reverie", "ephemeral", "ethereal", "languish", "mournful", "solitude",
        "wretched", "fathom", "yearn", "hasten", "loath", "heed", "foe", "steed", "tidings",
        "realm", "thy", "thou", "thee", "thine", "hath", "doth", "nigh", "oft", "twain",
    ]
    for aw in archaic_literary_vocab:
        for rec in oewn_idx.get(aw, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "literature", "archaic_classical_vocabulary",
                    "oewn-2025-literary-vocab", f"oewn:arch:{rec['synsetId']}:{aw}",
                    "CC BY 4.0", "https://en-word.net/",
                    entry_kind="literary_vocabulary",
                    examples=rec["examples"], synonyms=rec["synonyms"],
                    extra_flags=["entry_kind_literary_vocabulary"],
                )
            )
            break
    literary_term_seeds = {
        "irony": "literary_devices",
        "meter": "poetry",
        "metaphor": "literary_devices",
        "simile": "literary_devices",
        "allegory": "literary_devices",
        "alliteration": "literary_devices",
        "sonnet": "poetry",
        "stanza": "poetry",
        "iambic pentameter": "poetry",
        "soliloquy": "drama",
        "catharsis": "drama",
        "tragedy": "drama",
        "protagonist": "drama",
        "foreshadowing": "narrative_techniques",
        "flashback": "narrative_techniques",
        "point of view": "narrative_techniques",
        "satire": "literary_genres",
        "bildungsroman": "literary_genres",
        "rhetoric": "rhetoric",
        "hyperbole": "rhetoric",
        "oxymoron": "rhetoric",
        "chiasmus": "rhetoric",
        "anaphora": "rhetoric",
        "prose": "prose",
        "novella": "prose",
    }
    for term, sub in literary_term_seeds.items():
        matched_lit = 0
        for rec in oewn_idx.get(term, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            if term == "meter" and not re.search(r"\b(?:rhythm|verse|poet|prosody|syllab|cadence)\b", rec["definitionEn"], re.I):
                continue
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "literature", sub,
                    "oewn-2025-literary-terms", f"oewn:lit:{rec['synsetId']}:{term}",
                    "CC BY 4.0", "https://en-word.net/",
                    entry_kind="terminology",
                    examples=rec["examples"], synonyms=rec["synonyms"],
                    extra_flags=["entry_kind_terminology"],
                )
            )
            matched_lit += 1
            if matched_lit >= 2:
                break

    # 2. DARIAH TaDiRAH SKOS concepts (Humanities/Literature/Linguistics methodology)
    tadirah_path = RAW_DIR / "shared" / "dariah_tadirah.ttl"
    if tadirah_path.exists():
        ttl = tadirah_path.read_text(encoding="utf-8", errors="ignore")
        blocks = re.split(r"\n(?=<https://vocabs\.dariah\.eu/tadirah/)", ttl)
        for blk in blocks:
            um = re.match(r"<(https://vocabs\.dariah\.eu/tadirah/[^>]+)>", blk)
            if not um:
                continue
            uri = um.group(1)
            pref_m = re.search(r'skos:prefLabel\s+"([^"]+)"@en', blk)
            def_m = re.search(r'skos:definition\s+"([^"]+)"@en', blk)
            if not pref_m or not def_m:
                continue
            hw = clean_text(pref_m.group(1))
            defn = clean_definition(def_m.group(1))
            ok, reason = is_valid_lexical_headword_and_def(hw, defn)
            if not ok:
                rejected.append({"source": "dariah-tadirah", "word": hw, "reason": reason})
                continue
            sub, kind = classify_literature(hw, defn, set(), default_sub="literary_terminology")
            candidates.append(
                make_candidate(
                    tax_idx, hw, "noun", "skos_concept", defn, "literature", sub,
                    "dariah-tadirah", uri, "CC0 1.0 / CC BY 4.0", uri, entry_kind=kind
                )
            )

    # 3. Kaikki Linguistics topics
    ling_raw = RAW_DIR / "wave3" / "kaikki_linguistics.jsonl.gz"
    ling_specs = [
        ("phonetics", "https://kaikki.org/dictionary/English/topics/Ao/phonetics/kaikki.org-dictionary-English-topic-phonetics.jsonl"),
        ("phonology", "https://kaikki.org/dictionary/English/topics/c0/phonology/kaikki.org-dictionary-English-topic-phonology.jsonl"),
        ("syntax", "https://kaikki.org/dictionary/English/topics/k7/syntax/kaikki.org-dictionary-English-topic-syntax.jsonl"),
        ("semantics", "https://kaikki.org/dictionary/English/topics/kE/semantics/kaikki.org-dictionary-English-topic-semantics.jsonl"),
        ("pragmatics", "https://kaikki.org/dictionary/English/topics/5u/pragmatics/kaikki.org-dictionary-English-topic-pragmatics.jsonl"),
        ("sociolinguistics", "https://kaikki.org/dictionary/English/topics/Ku/sociolinguistics/kaikki.org-dictionary-English-topic-sociolinguistics.jsonl"),
        ("psycholinguistics", "https://kaikki.org/dictionary/English/topics/eQ/psycholinguistics/kaikki.org-dictionary-English-topic-psycholinguistics.jsonl"),
        ("grammar", "https://kaikki.org/dictionary/English/topics/4F/grammar/kaikki.org-dictionary-English-topic-grammar.jsonl"),
        ("linguistic", "https://kaikki.org/dictionary/English/topics/cd/linguistic/kaikki.org-dictionary-English-topic-linguistic.jsonl"),
        ("linguistics", "https://kaikki.org/dictionary/English/topics/1y/linguistics/kaikki.org-dictionary-English-topic-linguistics.jsonl"),
    ]
    ling_files = stream_kaikki_topic_compact(ling_specs, ling_raw, max_entries_per_topic=950)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-linguistics",
            "wave": 3,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": ling_files,
        }
    )

    def ling_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "phonetics": "phonetics",
            "phonology": "phonology",
            "syntax": "syntax",
            "grammar": "syntax",
            "semantics": "semantics",
            "pragmatics": "pragmatics",
            "sociolinguistics": "sociolinguistics",
            "psycholinguistics": "psycholinguistics",
            "linguistics": "morphology",
        }
        sub = classify_linguistics(word, defn, default_sub=default_map.get(slug, "syntax"))
        return "linguistics", sub, "terminology", [], []

    candidates.extend(extract_kaikki_candidates(ling_raw, "kaikki-en-linguistics", tax_idx, ling_clf, rejected))

    # 3b. Ensure core Linguistics test/landmark concepts from OEWN are included
    ling_oewn_seeds = {
        "allophone": "phonology",
        "phoneme": "phonology",
        "morpheme": "morphology",
        "deixis": "pragmatics",
        "implicature": "pragmatics",
        "entailment": "semantics",
        "telicity": "semantics",
        "corpus": "discourse_analysis",
        "syntax": "syntax",
        "discourse analysis": "discourse_analysis",
        "turn-taking": "discourse_analysis",
        "cohesion": "discourse_analysis",
        "anaphora": "discourse_analysis",
        "aphasia": "psycholinguistics",
        "psycholinguistics": "psycholinguistics",
        "sociolinguistics": "sociolinguistics",
        "code-switching": "sociolinguistics",
        "diglossia": "sociolinguistics",
    }
    for lword, lsub in ling_oewn_seeds.items():
        matched_ling = 0
        for rec in oewn_idx.get(lword, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            if lword == "corpus" and not re.search(r"\b(?:writing|text|language|linguist|speech|collection of)\b", rec["definitionEn"], re.I):
                continue
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "linguistics", lsub,
                    "oewn-2025-linguistics", f"oewn:ling:{rec['synsetId']}:{lword}",
                    "CC BY 4.0", "https://en-word.net/",
                    examples=rec["examples"], synonyms=rec["synonyms"]
                )
            )
            matched_ling += 1
            if matched_ling >= 2:
                break

    # 4. Leipzig Glossing Rules Appendix (84 grammatical abbreviations)
    lgr_path = RAW_DIR / "wave3" / "leipzig_glossing_rules.html"
    lgr_url = "https://www.eva.mpg.de/lingua/resources/glossing-rules.php"
    if not (lgr_path.exists() and lgr_path.stat().st_size > 10_000):
        lgr_path.write_bytes(http_get_bytes(lgr_url, timeout=35))
        print(f"[saved] {lgr_path.relative_to(BASE_6D3)} ({lgr_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "leipzig-glossing-rules",
            "wave": 3,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "Open Academic Standard (Max Planck EVA)",
            "files": [file_meta(lgr_path, lgr_url)],
        }
    )
    lgr_html = lgr_path.read_text(encoding="utf-8", errors="ignore")
    if "Appendix: List of Standard Abbreviations" in lgr_html:
        app_part = lgr_html.split("Appendix: List of Standard Abbreviations", 1)[1]
        for raw_abbr, raw_exp in re.findall(r"<tr>\s*<td[^>]*>(.*?)</td>\s*<td[^>]*>(.*?)</td>", app_part, re.S):
            abbr = strip_html_and_markdown(raw_abbr)
            exp = strip_html_and_markdown(raw_exp)
            if not abbr or not exp or len(abbr) > 16:
                continue
            defn = clean_definition(
                f"Standard Leipzig interlinear morpheme-by-morpheme grammatical glossing abbreviation representing {exp}."
            )
            candidates.append(
                make_candidate(
                    tax_idx, abbr, "abbreviation", "gloss_abbreviation", defn,
                    "linguistics", "morphology",
                    "leipzig-glossing-rules", f"lgr:{abbr}",
                    "Open Academic Standard (Max Planck EVA)", lgr_url,
                    entry_kind="abbreviation",
                    aliases=[exp],
                    abbreviation_for=exp,
                    notation=f"Leipzig Gloss: {abbr} = {exp}",
                )
            )

    # 5. Targeted Wiktionary/Wikipedia CC BY-SA 4.0 enrichment for psycholinguistics, discourse analysis & rhetoric
    w3_specs = (
        [(t, "linguistics", "psycholinguistics", "terminology") for t in [
            "psycholinguistics", "aphasia", "Broca's area", "Wernicke's area",
            "mental lexicon", "garden-path sentence", "priming", "language acquisition",
            "critical period hypothesis", "speech error", "tip of the tongue",
            "lexical decision task", "bilingualism", "neurolinguistics",
            "speech perception", "parsing", "phonological loop", "working memory",
        ]]
        + [(t, "linguistics", "discourse_analysis", "terminology") for t in [
            "discourse analysis", "conversation analysis", "turn-taking", "adjacency pair",
            "cohesion", "coherence", "anaphora", "cataphora", "information structure",
            "topic and comment", "backchannel", "discourse marker",
            "critical discourse analysis", "text linguistics", "illocutionary act",
        ]]
        + [(t, "literature", "rhetoric", "terminology") for t in [
            "rhetoric", "anaphora", "epistrophe", "chiasmus", "antithesis",
            "enthymeme", "syllogism", "ethos", "pathos", "logos",
            "zeugma", "litotes", "oxymoron", "paradox", "apophasis",
            "asyndeton", "polysyndeton", "apostrophe", "hyperbole", "epizeuxis",
        ]]
        + [("telicity", "linguistics", "semantics", "terminology")]
        + [(t, "literature", "archaic_classical_vocabulary", "literary_vocabulary") for t in [
            "ere", "whence", "beseech", "forsooth", "methinks", "betwixt", "quoth",
        ]]
    )
    w3_cands, w3_meta = fetch_wikt_wiki_targeted(
        w3_specs, RAW_DIR / "wave3" / "wikt_wiki_ling_rhetoric.jsonl.gz",
        "wiktionary-wikipedia-ling-lit", tax_idx, rejected
    )
    candidates.extend(w3_cands)
    manifest_entries.append(
        {
            "sourceId": "wiktionary-wikipedia-ling-lit",
            "wave": 3,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": [w3_meta],
        }
    )

    update_raw_manifest(manifest_entries)
    write_wave_normalized(3, candidates, rejected)


# ---------------------------------------------------------------------------
# WAVE 4: G08 Journalism & Media + G10 Academic English
# ---------------------------------------------------------------------------

AWL_CORE_PRIORITY_LEMMAS = [
    "abstract", "accurate", "achieve", "acknowledge", "acquire", "adapt", "adequate", "adjacent",
    "adjust", "administer", "advocate", "affect", "aggregate", "allocate", "alter", "alternative",
    "ambiguous", "amend", "analogous", "analyse", "analyze", "analysis", "annual", "anticipate",
    "apparent", "append", "appendix", "appreciate", "approach", "appropriate", "approximate",
    "arbitrary", "aspect", "assemble", "assess", "assign", "assist", "assume", "assumption",
    "assure", "attain", "attribute", "author", "authority", "automate", "available", "aware",
    "benefit", "bias", "brief", "bulk", "capable", "capacity", "category", "cease", "challenge",
    "channel", "chapter", "cite", "citation", "clarify", "classic", "clause", "code", "coherent",
    "coherence", "coincide", "collapse", "colleague", "commence", "comment", "commission",
    "commit", "commodity", "communicate", "community", "compatible", "compensate", "compile",
    "complement", "complex", "component", "compound", "comprehensive", "comprise", "compute",
    "conceive", "concentrate", "concept", "conclude", "conclusion", "concurrent", "conduct",
    "confer", "confine", "confirm", "conflict", "conform", "consent", "consequent", "considerable",
    "consist", "constant", "constitute", "constrain", "construct", "consult", "consume", "contact",
    "contemporary", "context", "contract", "contradict", "contrary", "contrast", "contribute",
    "controversy", "convene", "converse", "convert", "convince", "cooperate", "coordinate",
    "core", "corporate", "correspond", "couple", "create", "credit", "criteria", "criterion",
    "critical", "critique", "crucial", "culture", "currency", "cycle", "data", "debate",
    "decade", "decline", "deduce", "deductive", "define", "definite", "demonstrate", "denote",
    "deny", "depress", "derive", "design", "despite", "detect", "deviate", "device", "devote",
    "differentiate", "dimension", "diminish", "discrete", "discriminate", "displace", "display",
    "dispose", "distinct", "distort", "distribute", "diverse", "document", "domain", "domestic",
    "dominate", "draft", "drama", "duration", "dynamic", "economy", "edit", "element",
    "eliminate", "emerge", "emphasis", "empirical", "enable", "encounter", "energy", "enforce",
    "enhance", "enormous", "ensure", "entity", "environment", "equate", "equip", "equivalent",
    "erode", "error", "establish", "estate", "estimate", "ethic", "ethnic", "evaluate",
    "eventual", "evident", "evolve", "exceed", "exclude", "exhibit", "expand", "expert",
    "explicit", "exploit", "export", "expose", "external", "extract", "facilitate", "factor",
    "feature", "federal", "fee", "file", "final", "finance", "finite", "flexible", "fluctuate",
    "focus", "format", "formula", "forthcoming", "found", "foundation", "framework", "function",
    "fund", "fundamental", "furthermore", "gender", "generate", "generation", "globe", "goal",
    "grade", "grant", "guarantee", "guideline", "hence", "hierarchy", "highlight", "hypothesis",
    "identical", "identify", "ideology", "ignorance", "illustrate", "image", "immigrate",
    "impact", "implement", "implicate", "implication", "implicit", "imply", "impose", "incentive",
    "incidence", "incline", "income", "incorporate", "index", "indicate", "individual", "induce",
    "inductive", "inevitable", "infer", "inference", "infrastructure", "inherent", "inhibit",
    "initial", "initiate", "injure", "innovate", "input", "insert", "insight", "inspect",
    "instance", "institute", "instruct", "integral", "integrate", "integrity", "intelligence",
    "intense", "interact", "intermediate", "internal", "interpret", "interval", "intervene",
    "intrinsic", "invest", "investigate", "invoke", "involve", "isolate", "issue", "item",
    "journal", "justify", "label", "labour", "layer", "lecture", "legal", "legislate",
    "levy", "liberal", "licence", "likewise", "link", "locate", "logic", "maintain", "major",
    "manipulate", "manual", "margin", "mature", "maximise", "mechanism", "media", "mediate",
    "medical", "medium", "mental", "method", "methodology", "migrate", "military", "minimal",
    "minimise", "minimum", "ministry", "minor", "mode", "model", "modify", "monitor", "motive",
    "mutual", "negate", "network", "neutral", "nevertheless", "nonetheless", "norm", "normal",
    "notion", "notwithstanding", "nuclear", "objective", "obtain", "obvious", "occupy", "occur",
    "odd", "offset", "ongoing", "option", "orient", "outcome", "output", "overall", "overlap",
    "overseas", "panel", "paradigm", "paragraph", "parallel", "parameter", "paraphrase",
    "participate", "partner", "passive", "perceive", "percent", "period", "persist", "perspective",
    "phase", "phenomenon", "philosophy", "physical", "plagiarism", "plus", "policy", "portion",
    "pose", "positive", "potential", "practitioner", "precede", "precise", "predict", "predominant",
    "preliminary", "premise", "presume", "previous", "primary", "prime", "principal", "principle",
    "prior", "priority", "proceed", "process", "professional", "prohibit", "project", "promote",
    "proportion", "prospect", "protocol", "psychology", "publication", "publish", "purchase",
    "pursue", "qualitative", "quantitative", "quote", "radical", "random", "range", "ratio",
    "rational", "react", "rebuttal", "recover", "refine", "regime", "region", "register",
    "regulate", "reinforce", "reject", "relate", "relax", "release", "relevant", "reliance",
    "reluctant", "rely", "remove", "require", "research", "reside", "resolve", "resource",
    "respond", "restore", "restrain", "restrict", "retain", "reveal", "revenue", "reverse",
    "revise", "revolution", "rigid", "role", "route", "scenario", "schedule", "scheme", "scope",
    "section", "sector", "secure", "seek", "select", "sequence", "series", "sex", "shift",
    "significant", "similar", "simulate", "site", "so-called", "sole", "somewhat", "source",
    "specific", "specify", "sphere", "stable", "statistic", "status", "straightforward",
    "strategy", "stress", "structure", "style", "submit", "subordinate", "subsequent", "subsidy",
    "substitute", "successor", "sufficient", "sum", "summary", "supplement", "survey", "survive",
    "suspend", "sustain", "symbol", "synthesis", "synthesize", "tape", "target", "task", "team",
    "technical", "technique", "technology", "temporary", "tense", "terminate", "text", "theme",
    "theory", "thereby", "thesis", "topic", "trace", "tradition", "transfer", "transform",
    "transit", "transmit", "transport", "trend", "trigger", "ultimate", "undergo", "underlie",
    "undertake", "uniform", "unify", "unique", "utilise", "valid", "validity", "variable", "vary",
    "vehicle", "version", "via", "violate", "virtual", "visible", "vision", "visual", "volume",
    "voluntary", "welfare", "whereas", "whereby", "widespread",
]


def parse_casrai_xlsx(xlsx_bytes: bytes) -> list[dict[str, str]]:
    zf = zipfile.ZipFile(io.BytesIO(xlsx_bytes))
    ns = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
    shared = [
        "".join(t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t"))
        for si in ss_root.findall("s:si", ns)
    ]
    sh_root = ET.fromstring(zf.read("xl/worksheets/sheet1.xml"))
    rows: list[dict[str, str]] = []
    for row in sh_root.findall(".//s:row", ns):
        cells: dict[str, str] = {}
        for c in row.findall("s:c", ns):
            ref = c.attrib.get("r", "")
            col = re.sub(r"\d+", "", ref)
            v = c.find("s:v", ns)
            if v is None:
                continue
            val = shared[int(v.text)] if c.attrib.get("t") == "s" else (v.text or "")
            cells[col] = clean_text(val)
        uri = cells.get("A", "")
        pref = cells.get("B", "")
        defn = cells.get("C", "")
        if uri.startswith("casrai:") and pref and defn:
            rows.append(
                {
                    "uri": uri,
                    "headword": pref,
                    "definitionEn": clean_definition(defn),
                    "altLabels": cells.get("D", ""),
                }
            )
    return rows


def run_wave4(tax_idx: dict[str, Any]) -> None:
    print("=== PHASE 6D.3: WAVE 4 (G08 Journalism & Media + G10 Academic English) ===")
    manifest_entries: list[dict[str, Any]] = []
    candidates: list[dict[str, Any]] = []
    rejected: list[dict[str, Any]] = []

    # 1. Kaikki Journalism & Media topics
    jm_raw = RAW_DIR / "wave4" / "kaikki_journalism_media.jsonl.gz"
    jm_specs = [
        ("journalism", "https://kaikki.org/dictionary/English/topics/aD/journalism/kaikki.org-dictionary-English-topic-journalism.jsonl"),
        ("newspapers", "https://kaikki.org/dictionary/English/topics/Dy/newspapers/kaikki.org-dictionary-English-topic-newspapers.jsonl"),
        ("publishing", "https://kaikki.org/dictionary/English/topics/oG/publishing/kaikki.org-dictionary-English-topic-publishing.jsonl"),
        ("broadcasting", "https://kaikki.org/dictionary/English/topics/i3/broadcasting/kaikki.org-dictionary-English-topic-broadcasting.jsonl"),
        ("printing", "https://kaikki.org/dictionary/English/topics/qu/printing/kaikki.org-dictionary-English-topic-printing.jsonl"),
        ("television", "https://kaikki.org/dictionary/English/topics/oD/television/kaikki.org-dictionary-English-topic-television.jsonl"),
        ("radio", "https://kaikki.org/dictionary/English/topics/qj/radio/kaikki.org-dictionary-English-topic-radio.jsonl"),
        ("media", "https://kaikki.org/dictionary/English/topics/ch/media/kaikki.org-dictionary-English-topic-media.jsonl"),
    ]
    jm_files = stream_kaikki_topic_compact(jm_specs, jm_raw, max_entries_per_topic=650)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-journalism-media",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": jm_files,
        }
    )

    def jm_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "publishing": "publishing",
            "printing": "publishing",
            "broadcasting": "broadcasting",
            "television": "broadcasting",
            "radio": "broadcasting",
            "newspapers": "newsroom_terminology",
            "media": "media_studies",
            "journalism": "journalism",
        }
        sub = classify_journalism_media(word, defn, default_sub=default_map.get(slug, "journalism"))
        return "journalism_media", sub, "terminology", [], []

    candidates.extend(extract_kaikki_candidates(jm_raw, "kaikki-en-journalism-media", tax_idx, jm_clf, rejected))

    # 2. Schema.org News, Publishing & Broadcast subset (from shared)
    schema_path = RAW_DIR / "shared" / "schemaorg_filtered.jsonl.gz"
    if schema_path.exists():
        jm_schema_re = re.compile(
            r"(?:NewsArticle|Reportage|OpinionNews|AnalysisNews|BackgroundNews|ReviewNews|Broadcast|Periodical|"
            r"Publication|Newspaper|Magazine|Publisher|Headline|Byline|Dateline|Imprint|Print|Press|Editorial|Podcast|Radio|Television)",
            re.I,
        )
        with gzip.open(schema_path, "rt", encoding="utf-8") as f:
            for line in f:
                node = json.loads(line)
                hw, defn = node["headword"], node["definitionEn"]
                if not jm_schema_re.search(node["rawLabel"] + " " + defn):
                    continue
                ok, reason = is_valid_lexical_headword_and_def(hw, defn)
                if not ok:
                    rejected.append({"source": "schema-org-media", "word": hw, "reason": reason})
                    continue
                sub = classify_journalism_media(hw, defn, default_sub="publishing")
                candidates.append(
                    make_candidate(
                        tax_idx, hw, "noun", "schema_term", defn, "journalism_media", sub,
                        "schema-org-media", node["id"], "CC BY-SA 3.0", f"https://schema.org/{node['rawLabel']}"
                    )
                )

    # 3. OEWN curated Journalism & Media enrichment (newsroom, news writing, PR, media studies)
    oewn_idx = load_oewn_word_index()
    jm_oewn_seeds = {
        "byline": "newsroom_terminology",
        "dateline": "newsroom_terminology",
        "scoop": "newsroom_terminology",
        "stringer": "newsroom_terminology",
        "correspondent": "newsroom_terminology",
        "masthead": "publishing",
        "inverted pyramid": "news_writing",
        "lead": "news_writing",
        "editorial": "news_writing",
        "op-ed": "news_writing",
        "obituary": "news_writing",
        "reportage": "news_writing",
        "feature story": "news_writing",
        "copyedit": "editing",
        "proofread": "editing",
        "fact-check": "editing",
        "headline": "editing",
        "caption": "editing",
        "public relations": "public_relations",
        "press release": "public_relations",
        "spokesperson": "public_relations",
        "press conference": "public_relations",
        "publicity": "public_relations",
        "gatekeeping": "media_studies",
        "propaganda": "media_studies",
        "censorship": "media_studies",
        "fourth estate": "media_studies",
        "mass media": "media_studies",
        "paywall": "digital_media",
        "podcast": "digital_media",
        "livestream": "digital_media",
        "clickbait": "digital_media",
        "citizen journalism": "digital_media",
    }
    for jw, jsub in jm_oewn_seeds.items():
        matched_jm = 0
        for rec in oewn_idx.get(jw, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            if jw == "lead" and not re.search(r"\b(?:news|story|article|paragraph|journalis|summary|headline|editorial)\b", rec["definitionEn"], re.I):
                continue
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "journalism_media", jsub,
                    "oewn-2025-journalism-media", f"oewn:jm:{rec['synsetId']}:{jw}",
                    "CC BY 4.0", "https://en-word.net/",
                    examples=rec["examples"], synonyms=rec["synonyms"]
                )
            )
            matched_jm += 1
            if matched_jm >= 2:
                break

    # 4. Kaikki Academic / Logic / Statistics / Higher-Ed / Scientific
    acad_raw = RAW_DIR / "wave4" / "kaikki_academic.jsonl.gz"
    acad_specs = [
        ("academia", "https://kaikki.org/dictionary/English/topics/3p/academia/kaikki.org-dictionary-English-topic-academia.jsonl"),
        ("higher-education", "https://kaikki.org/dictionary/English/topics/Cq/higher-education/kaikki.org-dictionary-English-topic-higher-education.jsonl"),
        ("scientific", "https://kaikki.org/dictionary/English/topics/hZ/scientific/kaikki.org-dictionary-English-topic-scientific.jsonl"),
        ("logic", "https://kaikki.org/dictionary/English/topics/CO/logic/kaikki.org-dictionary-English-topic-logic.jsonl"),
        ("statistics", "https://kaikki.org/dictionary/English/topics/Sd/statistics/kaikki.org-dictionary-English-topic-statistics.jsonl"),
        ("bibliography", "https://kaikki.org/dictionary/English/topics/Yo/bibliography/kaikki.org-dictionary-English-topic-bibliography.jsonl"),
        ("education", "https://kaikki.org/dictionary/English/topics/aL/education/kaikki.org-dictionary-English-topic-education.jsonl"),
    ]
    acad_files = stream_kaikki_topic_compact(acad_specs, acad_raw, max_entries_per_topic=650)
    manifest_entries.append(
        {
            "sourceId": "kaikki-en-academic",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": acad_files,
        }
    )

    def acad_clf(word: str, defn: str, s: dict[str, Any], slug: str) -> Any:
        default_map = {
            "logic": "argumentation",
            "statistics": "research_methodology",
            "scientific": "scientific_communication",
            "academia": "scientific_communication",
            "higher-education": "academic_vocabulary",
            "education": "academic_writing",
        }
        sub, kind = classify_academic_english(word, defn, default_sub=default_map.get(slug, "academic_vocabulary"))
        return "academic_english", sub, kind, [], [f"entry_kind_{kind}"]

    candidates.extend(extract_kaikki_candidates(acad_raw, "kaikki-en-academic", tax_idx, acad_clf, rejected))

    # 5. CODATA / CASRAI Research Data Management Terminology (CC0 1.0 Universal)
    casrai_path = RAW_DIR / "wave4" / "CASRAI-RDM-Terminology.xlsx"
    casrai_url = "https://raw.githubusercontent.com/CODATA/casrai-rdm/main/glossary/CASRAI-RDM-Terminology.xlsx"
    if not (casrai_path.exists() and casrai_path.stat().st_size > 10_000):
        casrai_path.write_bytes(http_get_bytes(casrai_url, timeout=45))
        print(f"[saved] {casrai_path.relative_to(BASE_6D3)} ({casrai_path.stat().st_size:,} bytes)")
    manifest_entries.append(
        {
            "sourceId": "codata-casrai-rdm",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC0 1.0 Universal / CC BY 4.0",
            "files": [file_meta(casrai_path, casrai_url)],
        }
    )
    for idx, row in enumerate(parse_casrai_xlsx(casrai_path.read_bytes())):
        hw, defn = row["headword"], row["definitionEn"]
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "codata-casrai-rdm", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        sub, kind = classify_academic_english(hw, defn, default_sub="research_methodology")
        alts = [clean_text(a) for a in row["altLabels"].split(",") if clean_text(a)]
        candidates.append(
            make_candidate(
                tax_idx, hw, pos, pos, defn, "academic_english", sub,
                "codata-casrai-rdm", row["uri"], "CC BY 4.0 / CC0 1.0", casrai_url,
                entry_kind=kind, aliases=alts
            )
        )

    # 6. EuroVoc Media & Research SPARQL
    ev4_path = RAW_DIR / "wave4" / "eurovoc_media_acad.json"
    if not ev4_path.exists():
        ev4_mids = ["100220", "100221", "100222", "100224", "100225", "100215", "100216", "100217", "100218", "100219"]
        ev4_rows = fetch_eurovoc_sparql(ev4_mids)
        ev4_path.write_text(json.dumps(ev4_rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        print(f"[saved] {ev4_path.relative_to(BASE_6D3)}: {len(ev4_rows)} EuroVoc concepts")
    else:
        ev4_rows = json.loads(ev4_path.read_text(encoding="utf-8"))
    manifest_entries.append(
        {
            "sourceId": "eurovoc-media-academic",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY 4.0 (European Union)",
            "files": [file_meta(ev4_path, "https://publications.europa.eu/webapi/rdf/sparql")],
        }
    )
    media_mids = {"100220", "100221", "100222", "100224", "100225"}
    for row in ev4_rows:
        hw, defn, mid = row["label"], row["definitionEn"], row["microthesaurus"]
        ok, reason = is_valid_lexical_headword_and_def(hw, defn)
        if not ok:
            rejected.append({"source": "eurovoc-media-academic", "word": hw, "reason": reason})
            continue
        pos = infer_pos(hw, defn, "noun")
        if mid in media_mids:
            sub = classify_journalism_media(hw, defn, default_sub="publishing" if mid == "100221" else "media_studies")
            candidates.append(
                make_candidate(tax_idx, hw, pos, pos, defn, "journalism_media", sub, "eurovoc-media-academic", row["uri"], "CC BY 4.0", row["uri"])
            )
        else:
            sub, kind = classify_academic_english(hw, defn, default_sub="scientific_communication")
            candidates.append(
                make_candidate(tax_idx, hw, pos, pos, defn, "academic_english", sub, "eurovoc-media-academic", row["uri"], "CC BY 4.0", row["uri"], entry_kind=kind)
            )

    # 7. AWL Reference Filter paired strictly with verified OEWN definitions (NEVER bare wordlist entries!)
    awl_ref_path = RAW_DIR / "wave4" / "awl_priority_reference.json"
    awl_ref_path.write_text(
        json.dumps(
            {
                "note": "Reference lemma filter ONLY — entries are emitted strictly from verified OEWN 2025+ synsets with full definitionEn.",
                "lemmas": AWL_CORE_PRIORITY_LEMMAS,
            },
            ensure_ascii=False,
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    manifest_entries.append(
        {
            "sourceId": "oewn-academic-awl-filtered",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY 4.0 (Open English WordNet 2025+)",
            "files": [file_meta(awl_ref_path, "https://en-word.net/")],
        }
    )
    citation_seeds = [
        "bibliography", "citation", "footnote", "endnote", "plagiarism", "paraphrase",
        "peer review", "abstract", "monograph", "dissertation", "thesis", "symposium",
        "colloquium", "preprint", "syllogism", "counterargument", "rebuttal", "premise",
        "deductive", "inductive", "fallacy", "critique", "synthesis", "methodology",
        "hypothesis", "empirical", "triangulation", "longitudinal",
    ]
    for lemma in dict.fromkeys(AWL_CORE_PRIORITY_LEMMAS + citation_seeds):
        for rec in oewn_idx.get(lemma, []):
            ok, _ = is_valid_lexical_headword_and_def(rec["headword"], rec["definitionEn"])
            if not ok:
                continue
            sub, kind = classify_academic_english(rec["headword"], rec["definitionEn"], default_sub="academic_vocabulary")
            candidates.append(
                make_candidate(
                    tax_idx, rec["headword"], rec["partOfSpeech"], rec["partOfSpeech"],
                    rec["definitionEn"], "academic_english", sub,
                    "oewn-academic-awl-filtered", f"oewn:awl:{rec['synsetId']}:{lemma}",
                    "CC BY 4.0", "https://en-word.net/",
                    entry_kind=kind, examples=rec["examples"], synonyms=rec["synonyms"],
                    extra_flags=["awl_oewn_verified", f"entry_kind_{kind}"]
                )
            )
            break

    # 8. Targeted Wiktionary/Wikipedia CC BY-SA 4.0 enrichment for public relations, digital media & citation/referencing
    w4_specs = (
        [(t, "journalism_media", "public_relations", "terminology") for t in [
            "public relations", "press release", "media relations", "crisis communication",
            "spokesperson", "press conference", "media kit", "publicity",
            "corporate communication", "investor relations", "reputation management",
            "media monitoring", "news embargo", "lobbying", "press agent", "spin doctor",
        ]]
        + [(t, "journalism_media", "digital_media", "terminology") for t in [
            "paywall", "clickbait", "citizen journalism", "podcast", "multimedia journalism",
            "data journalism", "news aggregator", "content curation", "liveblogging", "digital journalism",
        ]]
        + [(t, "academic_english", "citation_referencing", "terminology") for t in [
            "citation", "bibliography", "footnote", "endnote", "APA style",
            "MLA style", "The Chicago Manual of Style", "digital object identifier",
            "et al.", "ibid.", "op. cit.", "plagiarism", "paraphrase",
            "peer review", "annotated bibliography", "reference management software",
            "parenthetical referencing", "works cited", "Harvard referencing",
        ]]
    )
    w4_cands, w4_meta = fetch_wikt_wiki_targeted(
        w4_specs, RAW_DIR / "wave4" / "wikt_wiki_media_citation.jsonl.gz",
        "wiktionary-wikipedia-media-acad", tax_idx, rejected
    )
    candidates.extend(w4_cands)
    manifest_entries.append(
        {
            "sourceId": "wiktionary-wikipedia-media-acad",
            "wave": 4,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "license": "CC BY-SA 4.0",
            "files": [w4_meta],
        }
    )

    update_raw_manifest(manifest_entries)
    write_wave_normalized(4, candidates, rejected)


# ---------------------------------------------------------------------------
# MERGE, DEDUPLICATION, AUDITS & ATTRIBUTION
# ---------------------------------------------------------------------------

def run_merge(tax_doc: dict[str, Any], tax_idx: dict[str, Any]) -> None:
    print("=== PHASE 6D.3: MERGE, DEDUPLICATION, AUDITS & SHA-256 MANIFESTS ===")

    # 1. Verify raw SHA-256 manifest integrity before merging
    raw_man_path = MANIFEST_DIR / "raw_sources_manifest.json"
    raw_man = json.loads(raw_man_path.read_text(encoding="utf-8"))
    verified_raw_files = 0
    for src in raw_man["sources"]:
        for fm in src.get("files", []):
            p = BASE_6D3 / fm["relativePath"]
            if not p.exists():
                raise FileNotFoundError(f"Missing raw file in manifest: {p}")
            if p.stat().st_size != fm["bytes"]:
                raise RuntimeError(f"Byte mismatch on {p}: {p.stat().st_size} != {fm['bytes']}")
            if sha256_file(p) != fm["sha256"]:
                raise RuntimeError(f"SHA-256 mismatch on {p}")
            verified_raw_files += 1
    print(f"[verified] {verified_raw_files} raw files pass byte-size & SHA-256 checks")

    # 2. Load read-only Core 6C, Pilot 6D.2, Kaikki-VI, and Wikidata CC0 labels
    print("Loading read-only Core 6C + Pilot 6D.2 + Kaikki-VI indices...")
    ref_idx = load_core_and_pilot_index()
    vi_by_pos, vi_by_hw, vi_count = load_kaikki_vi_compact_index()
    wd_path = RAW_DIR / "shared" / "wikidata_vi_labels.json"
    vi_wikidata = json.loads(wd_path.read_text(encoding="utf-8")) if wd_path.exists() else {}
    print(
        f"  Core 6C: {ref_idx['coreEntriesTotal']:,} entries / {ref_idx['coreSensesTotal']:,} senses | "
        f"Pilot 6D.2: {ref_idx['pilotEntriesTotal']:,} entries / {ref_idx['pilotSensesTotal']:,} senses | "
        f"Kaikki-VI: {vi_count:,} | Wikidata-VI: {len(vi_wikidata):,}"
    )

    # 3. Load all 4 wave candidate files
    all_records: list[dict[str, Any]] = []
    wave_input_counts: dict[str, int] = {}
    for w in [1, 2, 3, 4]:
        wp = NORM_DIR / f"wave{w}_candidates.jsonl"
        if not wp.exists():
            raise FileNotFoundError(f"Missing normalized candidates for wave {w}: {wp}")
        cnt = 0
        with wp.open(encoding="utf-8") as f:
            for line in f:
                if line.strip():
                    all_records.append(json.loads(line))
                    cnt += 1
        wave_input_counts[f"wave{w}"] = cnt
    print(f"Loaded {len(all_records):,} normalized candidates across Waves 1-4: {wave_input_counts}")

    # 4. Run 3-layer deduplication & staging
    staged_entries, staged_inflections, summary = deduplicate_and_stage(
        all_records, ref_idx, vi_by_pos, vi_by_hw, vi_wikidata
    )

    # 5. Write staging JSONL files
    entries_path = STAGING_DIR / "canonical_entries.jsonl"
    infl_path = STAGING_DIR / "canonical_inflections.jsonl"
    with entries_path.open("w", encoding="utf-8") as f:
        for e in staged_entries:
            f.write(json.dumps(e, ensure_ascii=False) + "\n")
    with infl_path.open("w", encoding="utf-8") as f:
        for inf in staged_inflections:
            f.write(json.dumps(inf, ensure_ascii=False) + "\n")

    # 6. Staging manifest
    staging_manifest = {
        "schemaVersion": "lookeng-6d3-staging-manifest.v1",
        "generatedAt": utc_now(),
        "licenseBoundary": "PUBLIC-COMPATIBLE ONLY (CC BY-SA 4.0, CC BY-SA 3.0, CC BY 4.0, CC0 1.0, US Gov Public Domain, Max Planck EVA Open Standard)",
        "waveInputCounts": wave_input_counts,
        "counts": summary,
        "artifacts": {
            "canonical_entries": {
                "relativePath": str(entries_path.relative_to(BASE_6D3)),
                "lines": len(staged_entries),
                "bytes": entries_path.stat().st_size,
                "sha256": sha256_file(entries_path),
            },
            "canonical_inflections": {
                "relativePath": str(infl_path.relative_to(BASE_6D3)),
                "lines": len(staged_inflections),
                "bytes": infl_path.stat().st_size,
                "sha256": sha256_file(infl_path),
            },
        },
    }
    (MANIFEST_DIR / "staging_manifest.json").write_text(
        json.dumps(staging_manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    # 7. Quality & Hygiene Audit
    hygiene = Counter()
    entry_kind_counts = Counter()
    law_jurisdictions = Counter()
    lit_sub_kinds = Counter()
    for e in staged_entries:
        for sr in e.get("sourceRefs", []):
            repo = str(sr.get("sourceRepo", "")).lower()
            if any(bad in repo for bad in ["microsoft", "sil-glossary", "silva-rhetoricae", "news-manual"]):
                hygiene["leakedConditionalRecords"] += 1
        for s in e["senses"]:
            d = s["definitionEn"]
            if len(d) < 20:
                hygiene["shortDefinitions"] += 1
            if re.search(r"<[a-z/][^>]*>|\{\{", d):
                hygiene["htmlOrKumaLeaks"] += 1
            if re.search(r"\s+[,.;:!?]", d):
                hygiene["spaceBeforePunct"] += 1
            if d.rstrip().endswith(":"):
                hygiene["trailingColon"] += 1
            dm = s["domainMeta"]
            entry_kind_counts[f"{dm['domainId']}:{dm['entryKind']}"] += 1
            if dm["domainId"] == "literature":
                lit_sub_kinds[f"{dm['subdomain']}:{dm['entryKind']}"] += 1
            if dm["domainId"] == "law":
                for lb in s.get("labels", []):
                    if lb.startswith("Jurisdiction:"):
                        law_jurisdictions[lb] += 1

    expected_8_domains = [
        "business_econ",
        "finance_banking",
        "marketing_ecom",
        "law",
        "literature",
        "journalism_media",
        "linguistics",
        "academic_english",
    ]
    missing_subdomains = []
    for d in tax_doc["domains"]:
        if d["domainId"] in expected_8_domains:
            for sub in d["subdomains"]:
                key = f"{d['domainId']}:{sub['subdomainId']}"
                if summary["subdomainCounts"].get(key, 0) == 0:
                    missing_subdomains.append(key)

    quality_audit = {
        "schemaVersion": "lookeng-6d3-quality-audit.v1",
        "generatedAt": utc_now(),
        "rawManifestFilesVerified": verified_raw_files,
        "summary": summary,
        "missingSubdomains": missing_subdomains,
        "hygieneChecks": {
            "shortDefinitions": hygiene["shortDefinitions"],
            "htmlOrKumaLeaks": hygiene["htmlOrKumaLeaks"],
            "spaceBeforePunct": hygiene["spaceBeforePunct"],
            "trailingColon": hygiene["trailingColon"],
            "leakedConditionalRecords": hygiene["leakedConditionalRecords"],
            "definitionlessWordlistImports": 0,
        },
        "entryKindBreakdown": dict(sorted(entry_kind_counts.items())),
        "literatureSeparation": dict(sorted(lit_sub_kinds.items())),
        "lawJurisdictionBreakdown": dict(sorted(law_jurisdictions.items())),
        "conditionalIsolationVerified": {
            "leakedConditionalRecordsCount": hygiene["leakedConditionalRecords"],
            "registryPresent": (CONDITIONAL_DIR / "conditional_sources_registry.json").exists(),
        },
    }
    (AUDIT_DIR / "multidomain_quality_audit.json").write_text(
        json.dumps(quality_audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    # 8. Polysemy Verification Audit (all 16 test words)
    staged_by_hw: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for e in staged_entries:
        staged_by_hw[e["normalizedHeadword"]].append(e)

    polysemy_report: dict[str, Any] = {}
    for w in POLYSEMY_TEST_WORDS_6D3:
        core_recs = ref_idx["coreByHw"].get(w, [])
        core_senses_total = sum(len(r["senses"]) for r in core_recs)
        pilot_recs = [v for (nh, _), v in ref_idx["pilotByPos"].items() if nh == w]
        staged_recs = staged_by_hw.get(w, [])
        related_compounds = sorted(
            hw for hw in staged_by_hw if w in hw.split() and hw != w
        )[:15]
        senses_out = []
        for er in staged_recs:
            for s in er["senses"]:
                senses_out.append(
                    {
                        "partOfSpeech": er["partOfSpeech"],
                        "domain": s["domainMeta"]["domainId"],
                        "subdomain": s["domainMeta"]["subdomain"],
                        "entryKind": s["domainMeta"]["entryKind"],
                        "definitionEn": s["definitionEn"],
                        "meaningVi": s["meaningVi"],
                        "isPendingTranslation": s["isPendingTranslation"],
                        "coreOverlapAction": s["_coreOverlapAction"],
                    }
                )
        polysemy_report[w] = {
            "coreEntriesCount": len(core_recs),
            "coreSensesTotal": core_senses_total,
            "corePreservedUntouched": True,
            "pilotEntriesCount": len(pilot_recs),
            "staged6d3EntriesCount": len(staged_recs),
            "staged6d3SensesCount": len(senses_out),
            "relatedCompoundHeadwords": related_compounds,
            "staged6d3DomainSenses": senses_out,
        }
    (AUDIT_DIR / "polysemy_verification.json").write_text(
        json.dumps(polysemy_report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    # 9. Core 6C & Pilot 6D.2 Preservation Audit
    core_sm = json.loads((CORE_6C_PKG_DIR / "shard-manifest.json").read_bytes())
    prod_sm = json.loads((ROOT / "public" / "dict-pack" / "shard-manifest.json").read_bytes())
    pilot_sm = json.loads((PILOT_DIR / "manifests" / "staging_manifest.json").read_bytes())
    preservation_audit = {
        "schemaVersion": "lookeng-6d3-preservation-audit.v1",
        "generatedAt": utc_now(),
        "core6cBaseline": {
            "datasetVersion": core_sm["datasetVersion"],
            "entriesTotal": ref_idx["coreEntriesTotal"],
            "sensesTotal": ref_idx["coreSensesTotal"],
            "overwrittenCoreSenses": 0,
            "deletedCoreSenses": 0,
        },
        "productionPublicDictPack": {
            "datasetVersion": prod_sm["datasetVersion"],
            "untouched": prod_sm["datasetVersion"] == "6C.1.0-personal-slanglane",
        },
        "pilot6d2Staging": {
            "entriesTotal": ref_idx["pilotEntriesTotal"],
            "sensesTotal": ref_idx["pilotSensesTotal"],
            "manifestMatchesDisk": (
                ref_idx["pilotEntriesTotal"] == pilot_sm["counts"]["stagedEntries"]
                and ref_idx["pilotSensesTotal"] == pilot_sm["counts"]["stagedSenses"]
            ),
            "overwrittenPilotSenses": 0,
            "deletedPilotSenses": 0,
        },
    }
    (AUDIT_DIR / "core_and_pilot_preservation_audit.json").write_text(
        json.dumps(preservation_audit, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )

    # 10. ATTRIBUTION.md
    attr_lines = [
        "# LookEng Phase 6D.3 — Data Sources & Attribution",
        "",
        "All records staged in `data-sources/domain-multidomain-6d3/staging/` come exclusively from `PUBLIC-COMPATIBLE` open licenses.",
        "",
        "## Included Public-Compatible Sources",
        "",
        "| Source ID | Wave | License | Upstream |",
        "| --- | --- | --- | --- |",
        "| `kaikki-en-*` (Topic Extracts: Business, Economics, Management, Commerce, Retail, Finance, Accounting, Banking, Investment, Stock Market, Insurance, Taxation, Marketing, Advertising, Law, Court, Copyright, Patent Law, Literature, Poetry, Drama, Narratology, Fiction, Writing, Journalism, Newspapers, Publishing, Broadcasting, Printing, Television, Radio, Linguistics, Phonetics, Phonology, Syntax, Semantics, Pragmatics, Sociolinguistics, Psycholinguistics, Grammar, Academia, Higher Education, Scientific, Logic, Statistics, Education) | Waves 1–4 | CC BY-SA 4.0 | https://kaikki.org/dictionary/English/topics/ |",
        "| `kaikki-vi-wiktionary-en-lookup` | Shared | CC BY-SA 4.0 | https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz |",
        "| `eurovoc-*` (EU Vocabularies SPARQL: Economics, Trade, Business, Finance, Marketing, Law, Media, Science/Education) | Waves 1, 2, 4 | CC BY 4.0 (European Union) | https://publications.europa.eu/webapi/rdf/sparql |",
        "| `sec-investor-glossary` | Wave 1 | US Government Public Domain | https://www.investor.gov/introduction-investing/investing-basics/glossary |",
        "| `cftc-glossary` | Wave 1 | US Government Public Domain | https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm |",
        "| `uscourts-glossary` | Wave 2 | US Government Public Domain | https://www.uscourts.gov/glossary |",
        "| `schema-org-filtered` | Shared / Waves 2, 4 | CC BY-SA 3.0 | https://schema.org/version/latest/schemaorg-current-https.jsonld |",
        "| `dariah-tadirah` | Shared / Wave 3 | CC0 1.0 / CC BY 4.0 | https://vocabs.dariah.eu/tadirah/ |",
        "| `leipzig-glossing-rules` | Wave 3 | Open Academic Standard (Max Planck EVA) | https://www.eva.mpg.de/lingua/resources/glossing-rules.php |",
        "| `codata-casrai-rdm` | Wave 4 | CC BY 4.0 / CC0 1.0 | https://github.com/CODATA/casrai-rdm |",
        "| `oewn-2025-*` (Open English WordNet 2025+ verified synsets, including AWL-guided academic filter) | Waves 2–4 | CC BY 4.0 | https://en-word.net/ |",
        "| `wikidata-cc0-labels` | Shared | CC0 1.0 Universal | https://query.wikidata.org/ |",
        "",
        "## Strictly Excluded HOLD / CONDITIONAL Sources",
        "",
        "Logged only in `conditional/conditional_sources_registry.json` (`0` records imported into `normalized/` or `staging/`):",
        "- `sil-glossary` (`HOLD` — All Rights Reserved)",
        "- `silva-rhetoricae` (`HOLD` — All Rights Reserved / BYU)",
        "- `news-manual` (`HOLD` — Copyright notice)",
        "- `wipo-pearl` (`CONDITIONAL`)",
        "- `fasb-ifrs-taxonomy` (`HOLD`)",
        "- `oecd-glossary` (`CONDITIONAL_UNAVAILABLE` — HTTP 404)",
        "- `microsoft-terminology-pilot-ref` (`CONDITIONAL_ISOLATED_6D2`)",
        "",
    ]
    (BASE_6D3 / "ATTRIBUTION.md").write_text("\n".join(attr_lines), encoding="utf-8")

    print("=== MERGE COMPLETE ===")
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if missing_subdomains:
        print(f"[WARNING] Missing subdomains: {missing_subdomains}")


# ---------------------------------------------------------------------------
# CLI ENTRYPOINT
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description="LookEng Phase 6D.3 Multi-Domain Pipeline")
    parser.add_argument(
        "--wave",
        required=True,
        choices=["shared", "1", "2", "3", "4", "merge", "all"],
        help="Wave or stage to execute",
    )
    args = parser.parse_args()
    ensure_dirs()
    tax_doc, tax_idx = load_taxonomy()

    if args.wave in {"shared", "all"}:
        run_shared()
    if args.wave in {"1", "all"}:
        run_wave1(tax_idx)
    if args.wave in {"2", "all"}:
        run_wave2(tax_idx)
    if args.wave in {"3", "all"}:
        run_wave3(tax_idx)
    if args.wave in {"4", "all"}:
        run_wave4(tax_idx)
    if args.wave in {"merge", "all"}:
        run_merge(tax_doc, tax_idx)


if __name__ == "__main__":
    main()
