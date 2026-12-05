#!/usr/bin/env python3
"""
LookEng Phase 6D.4 — Memory-Safe Streaming SQLite Bilingual Cache Builder
=========================================================================
Streams Core 6C shards, KOReader EN-VI, Kaikki-VI, CNCF Glossary VI, and
checkpointed Wikipedia EN->VI + Wikidata CC0 labels ONLY for the ~17.6k
target headwords in Phase 6D.2 + 6D.3. Peak RAM remains < 150 MB.
"""

from __future__ import annotations

import argparse
import glob
import gzip
import json
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

from common_6d4 import (
    CACHE_DIR,
    CORE_6C_PKG_DIR,
    KAIKKI_VI_PATH,
    KOREADER_PATH,
    MULTIDOMAIN_DIR,
    PILOT_DIR,
    SQLITE_CACHE_PATH,
    UA,
    atomic_write_json,
    clean_text,
    iter_jsonl,
    load_target_headwords,
    utc_now,
)


def init_db(conn: sqlite3.Connection) -> None:
    cur = conn.cursor()
    cur.executescript(
        """
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=NORMAL;

        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS core_aligned (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nh TEXT NOT NULL,
            pos TEXT NOT NULL,
            definition_en TEXT NOT NULL,
            meaning_vi TEXT NOT NULL,
            source_repo TEXT NOT NULL,
            source_record_id TEXT NOT NULL,
            source_method TEXT NOT NULL,
            llm_confidence TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_core_nh ON core_aligned(nh);

        CREATE TABLE IF NOT EXISTS kaikki_vi (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nh TEXT NOT NULL,
            pos TEXT NOT NULL,
            gloss_vi TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_kaikki_vi_nh ON kaikki_vi(nh);

        CREATE TABLE IF NOT EXISTS cncf_vi (
            nh TEXT PRIMARY KEY,
            title_vi TEXT NOT NULL,
            summary_vi TEXT NOT NULL,
            url TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS k8s_vi (
            nh TEXT PRIMARY KEY,
            title_vi TEXT NOT NULL,
            url TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS skypedia_mw (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nh TEXT NOT NULL,
            pos TEXT NOT NULL,
            meaning_vi TEXT NOT NULL,
            source_record_id TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_skypedia_mw_nh ON skypedia_mw(nh);

        CREATE TABLE IF NOT EXISTS wiki_vi (
            nh TEXT PRIMARY KEY,
            enwiki_title TEXT,
            viwiki_title TEXT,
            qid TEXT,
            en_desc TEXT,
            vi_label TEXT,
            vi_desc TEXT,
            categories_json TEXT,
            status TEXT NOT NULL
        );
        """
    )
    conn.commit()


def populate_core_and_kaikki(conn: sqlite3.Connection, target_hws: set[str], force: bool = False) -> dict[str, int]:
    cur = conn.cursor()
    done_core = cur.execute("SELECT value FROM meta WHERE key='core_indexed'").fetchone()
    done_sky = cur.execute("SELECT value FROM meta WHERE key='skypedia_mw_indexed'").fetchone()
    stats: dict[str, int] = {}

    if not done_core or not done_sky or force:
        cur.execute("DELETE FROM core_aligned")
        cur.execute("DELETE FROM skypedia_mw")
        # 1. Stream Core 6C one gzipped shard at a time
        shard_files = sorted(glob.glob(str(CORE_6C_PKG_DIR / "entries" / "*.jsonl.gz")))
        batch: list[tuple[Any, ...]] = []
        sky_batch: list[tuple[Any, ...]] = []
        core_rows = 0
        sky_rows = 0
        for fp in shard_files:
            with gzip.open(fp, "rt", encoding="utf-8") as f:
                for line in f:
                    s = line.strip()
                    if not s:
                        continue
                    o = json.loads(s)
                    if o.get("recordType") == "attribution_meta":
                        continue
                    nh = o.get("normalizedHeadword") or ""
                    if nh not in target_hws:
                        continue
                    pos = o.get("partOfSpeech") or "noun"
                    is_mw = (" " in nh or "-" in nh) and len(nh) >= 5
                    for cs in o.get("senses", []):
                        d_en = clean_text(cs.get("definitionEn") or "")
                        vms = cs.get("vietnameseMeanings") or []
                        if not vms:
                            continue
                        cps = cs.get("confidenceProvenance") or []
                        is_llm = any(cp.get("sourceMethod") == "llm" for cp in cps)
                        llm_conf = next((cp.get("llmConfidence") for cp in cps if cp.get("llmConfidence")), None)
                        for vm in vms[:2]:
                            txt = clean_text(vm.get("text") or "")
                            repo = vm.get("sourceRepo") or "unknown"
                            if not txt:
                                continue
                            if repo == "skypediacode-en-vi" and is_mw:
                                sky_batch.append((nh, pos, txt, str(vm.get("sourceRecordId") or cs.get("id") or "")))
                                sky_rows += 1
                            if not d_en:
                                continue
                            method = "llm" if (repo == "thichhoc-dict" and is_llm) else (
                                "wiktionary" if repo in {"koreader-en-vi", "thichhoc-dict"} else "legacy_db"
                            )
                            batch.append((
                                nh,
                                pos,
                                d_en,
                                txt,
                                repo,
                                str(vm.get("sourceRecordId") or cs.get("id") or ""),
                                method,
                                llm_conf,
                            ))
                            core_rows += 1
                    if len(batch) >= 2000:
                        cur.executemany(
                            "INSERT INTO core_aligned(nh,pos,definition_en,meaning_vi,source_repo,source_record_id,source_method,llm_confidence) VALUES (?,?,?,?,?,?,?,?)",
                            batch,
                        )
                        conn.commit()
                        batch.clear()
                    if len(sky_batch) >= 2000:
                        cur.executemany(
                            "INSERT INTO skypedia_mw(nh,pos,meaning_vi,source_record_id) VALUES (?,?,?,?)",
                            sky_batch,
                        )
                        conn.commit()
                        sky_batch.clear()
        # 2. Stream KOReader EN-VI directly as additional curated reference
        if KOREADER_PATH.exists():
            for o in iter_jsonl(KOREADER_PATH):
                nh = o.get("normalizedHeadword") or ""
                if nh not in target_hws:
                    continue
                d_en = clean_text(o.get("definitionEn") or "")
                m_vi = clean_text(o.get("meaningVi") or "")
                if d_en and m_vi:
                    batch.append((
                        nh,
                        o.get("partOfSpeech") or "noun",
                        d_en,
                        m_vi,
                        "koreader-en-vi",
                        str(o.get("id") or ""),
                        "wiktionary",
                        None,
                    ))
                    core_rows += 1
        if batch:
            cur.executemany(
                "INSERT INTO core_aligned(nh,pos,definition_en,meaning_vi,source_repo,source_record_id,source_method,llm_confidence) VALUES (?,?,?,?,?,?,?,?)",
                batch,
            )
            batch.clear()
        if sky_batch:
            cur.executemany(
                "INSERT INTO skypedia_mw(nh,pos,meaning_vi,source_record_id) VALUES (?,?,?,?)",
                sky_batch,
            )
            sky_batch.clear()
        cur.execute("INSERT OR REPLACE INTO meta(key,value) VALUES ('core_indexed', '1')")
        cur.execute("INSERT OR REPLACE INTO meta(key,value) VALUES ('skypedia_mw_indexed', '1')")
        conn.commit()
        stats["core_aligned_rows"] = core_rows
        stats["skypedia_mw_rows"] = sky_rows
    else:
        stats["core_aligned_rows"] = cur.execute("SELECT COUNT(*) FROM core_aligned").fetchone()[0]
        stats["skypedia_mw_rows"] = cur.execute("SELECT COUNT(*) FROM skypedia_mw").fetchone()[0]

    done_kv = cur.execute("SELECT value FROM meta WHERE key='kaikki_vi_indexed'").fetchone()
    if not done_kv or force:
        cur.execute("DELETE FROM kaikki_vi")
        kv_batch: list[tuple[str, str, str]] = []
        kv_rows = 0
        if KAIKKI_VI_PATH.exists():
            with gzip.open(KAIKKI_VI_PATH, "rt", encoding="utf-8") as f:
                for line in f:
                    o = json.loads(line)
                    nh = o.get("w") or ""
                    if nh not in target_hws:
                        continue
                    pos = o.get("p") or "noun"
                    for g in o.get("g") or []:
                        gc = clean_text(g)
                        if gc:
                            kv_batch.append((nh, pos, gc))
                            kv_rows += 1
                    if len(kv_batch) >= 2000:
                        cur.executemany("INSERT INTO kaikki_vi(nh,pos,gloss_vi) VALUES (?,?,?)", kv_batch)
                        conn.commit()
                        kv_batch.clear()
        if kv_batch:
            cur.executemany("INSERT INTO kaikki_vi(nh,pos,gloss_vi) VALUES (?,?,?)", kv_batch)
            kv_batch.clear()
        cur.execute("INSERT OR REPLACE INTO meta(key,value) VALUES ('kaikki_vi_indexed', '1')")
        conn.commit()
        stats["kaikki_vi_rows"] = kv_rows
    else:
        stats["kaikki_vi_rows"] = cur.execute("SELECT COUNT(*) FROM kaikki_vi").fetchone()[0]

    return stats


def populate_cncf_vi(conn: sqlite3.Connection, force: bool = False) -> int:
    cur = conn.cursor()
    done = cur.execute("SELECT value FROM meta WHERE key='cncf_vi_indexed'").fetchone()
    if done and not force:
        return cur.execute("SELECT COUNT(*) FROM cncf_vi").fetchone()[0]

    idx_path = CACHE_DIR / "cncf_vi_list.json"
    if not idx_path.exists():
        return 0
    items = [x for x in json.loads(idx_path.read_text(encoding="utf-8")) if x["name"].endswith(".md") and not x["name"].startswith("_")]
    cur.execute("DELETE FROM cncf_vi")

    def fetch_one(item: dict[str, Any]) -> tuple[str, str, str, str] | None:
        slug = item["name"][:-3].replace("-", " ").lower()
        req = urllib.request.Request(item["download_url"], headers={"User-Agent": UA})
        try:
            raw = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", "ignore")
            m = re.match(r"^---\s*\n(.*?)\n---\s*\n(.*)$", raw, flags=re.S)
            if not m:
                return None
            fm, body = m.group(1), m.group(2)
            tm = re.search(r"^title:\s*(.+)$", fm, flags=re.M)
            if not tm:
                return None
            title = clean_text(tm.group(1).strip('"\''))
            first_para = clean_text(re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", body.strip().split("\n\n")[0]))
            return (slug, title, first_para[:260], item["html_url"])
        except Exception:
            return None

    rows = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(fetch_one, items):
            if res:
                cur.execute("INSERT OR REPLACE INTO cncf_vi(nh,title_vi,summary_vi,url) VALUES (?,?,?,?)", res)
                rows += 1
    cur.execute("INSERT OR REPLACE INTO meta(key,value) VALUES ('cncf_vi_indexed', '1')")
    conn.commit()
    return rows


def http_get_json(url: str, retries: int = 4) -> dict[str, Any]:
    last_err: Exception | None = None
    for att in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=25) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as err:
            last_err = err
            if err.code == 429:
                ra = err.headers.get("Retry-After")
                wait = float(ra) if ra and ra.isdigit() else 2.0 * (att + 1)
                time.sleep(min(wait, 12.0))
            else:
                time.sleep(0.8 * (att + 1))
        except Exception as err:
            last_err = err
            time.sleep(0.8 * (att + 1))
    raise RuntimeError(f"GET failed {url[:120]}: {last_err}")


def fetch_wiki_batch(titles: list[str]) -> dict[str, dict[str, Any]]:
    params = urllib.parse.urlencode({
        "action": "query",
        "titles": "|".join(titles),
        "prop": "langlinks|pageprops|categories",
        "lllang": "vi",
        "ppprop": "wikibase_item",
        "cllimit": "20",
        "clshow": "!hidden",
        "redirects": "1",
        "format": "json",
    })
    time.sleep(0.2)
    data = http_get_json(f"https://en.wikipedia.org/w/api.php?{params}")
    q = data.get("query", {})
    norm_map = {n["from"]: n["to"] for n in q.get("normalized", [])}
    redir_map = {r["from"]: r["to"] for r in q.get("redirects", [])}
    pages_by_title: dict[str, dict[str, Any]] = {}
    for p in q.get("pages", {}).values():
        if "missing" in p:
            continue
        t = p.get("title", "")
        pages_by_title[t] = p

    out: dict[str, dict[str, Any]] = {}
    for orig in titles:
        cur_t = norm_map.get(orig, orig)
        cur_t = redir_map.get(cur_t, cur_t)
        p = pages_by_title.get(cur_t)
        if not p:
            out[orig.lower()] = {"status": "missing"}
            continue
        ll = p.get("langlinks") or []
        vi_title = ll[0].get("*") if ll else None
        qid = (p.get("pageprops") or {}).get("wikibase_item")
        cats = [c.get("title", "").replace("Category:", "") for c in (p.get("categories") or [])]
        out[orig.lower()] = {
            "enwiki_title": p.get("title"),
            "viwiki_title": vi_title,
            "qid": qid,
            "categories": cats[:15],
            "status": "ok" if (vi_title or qid) else "no_vi_or_qid",
        }
    return out


def fetch_wikidata_batch(qids: list[str]) -> dict[str, dict[str, str]]:
    params = urllib.parse.urlencode({
        "action": "wbgetentities",
        "ids": "|".join(qids),
        "props": "labels|descriptions",
        "languages": "en|vi",
        "format": "json",
    })
    time.sleep(0.25)
    data = http_get_json(f"https://www.wikidata.org/w/api.php?{params}")
    out: dict[str, dict[str, str]] = {}
    for qid, ent in (data.get("entities") or {}).items():
        labels = ent.get("labels") or {}
        descs = ent.get("descriptions") or {}
        out[qid] = {
            "vi_label": clean_text((labels.get("vi") or {}).get("value", "")),
            "vi_desc": clean_text((descs.get("vi") or {}).get("value", "")),
            "en_desc": clean_text((descs.get("en") or {}).get("value", "")),
        }
    return out


def populate_wiki_and_wikidata(conn: sqlite3.Connection, pending_hws: list[str]) -> dict[str, int]:
    cur = conn.cursor()
    existing = {row[0] for row in cur.execute("SELECT nh FROM wiki_vi").fetchall()}
    todo = [h for h in pending_hws if h not in existing]
    print(f"[wiki] total_pending_hws={len(pending_hws)}, already_cached={len(existing)}, todo={len(todo)}")

    # Chunk into batches of 45 titles (safe URL length)
    chunks = [todo[i : i + 45] for i in range(0, len(todo), 45)]
    processed_chunks = 0
    with ThreadPoolExecutor(max_workers=2) as ex:
        for i in range(0, len(chunks), 12):
            wave_chunks = chunks[i : i + 12]
            futs = {ex.submit(fetch_wiki_batch, ch): ch for ch in wave_chunks}
            rows_to_insert: list[tuple[Any, ...]] = []
            qids_needed: set[str] = set()
            temp_records: dict[str, dict[str, Any]] = {}
            for fut in as_completed(futs):
                ch = futs[fut]
                try:
                    res = fut.result()
                except Exception as err:
                    print(f"[wiki warn] batch error: {err}")
                    continue
                for hw in ch:
                    info = res.get(hw.lower(), {"status": "error"})
                    temp_records[hw] = info
                    if info.get("qid"):
                        qids_needed.add(info["qid"])

            wd_map: dict[str, dict[str, str]] = {}
            qid_list = sorted(qids_needed)
            qid_chunks = [qid_list[j : j + 50] for j in range(0, len(qid_list), 50)]
            wd_futs = [ex.submit(fetch_wikidata_batch, qc) for qc in qid_chunks]
            for wf in as_completed(wd_futs):
                try:
                    wd_map.update(wf.result())
                except Exception as err:
                    print(f"[wikidata warn] batch error: {err}")

            for hw, info in temp_records.items():
                qid = info.get("qid")
                wd = wd_map.get(qid, {}) if qid else {}
                rows_to_insert.append((
                    hw,
                    info.get("enwiki_title"),
                    info.get("viwiki_title"),
                    qid,
                    wd.get("en_desc", ""),
                    wd.get("vi_label", ""),
                    wd.get("vi_desc", ""),
                    json.dumps(info.get("categories") or [], ensure_ascii=False),
                    info.get("status", "missing"),
                ))

            cur.executemany(
                "INSERT OR REPLACE INTO wiki_vi(nh,enwiki_title,viwiki_title,qid,en_desc,vi_label,vi_desc,categories_json,status) VALUES (?,?,?,?,?,?,?,?,?)",
                rows_to_insert,
            )
            conn.commit()
            processed_chunks += len(wave_chunks)
            if processed_chunks % 20 == 0 or i + 12 >= len(chunks):
                print(f"[wiki] progress {processed_chunks}/{len(chunks)} batches cached")

    # Fill any Wikidata QIDs that previously had 429 (en_desc='' and vi_label='' despite qid)
    missing_q = cur.execute(
        "SELECT nh, qid FROM wiki_vi WHERE qid IS NOT NULL AND qid != '' AND en_desc = '' AND vi_label = ''"
    ).fetchall()
    if missing_q:
        qids_unique = sorted({q for _, q in missing_q})
        print(f"[wikidata] backfilling {len(qids_unique)} Q-IDs...")
        wd_map: dict[str, dict[str, str]] = {}
        for j in range(0, len(qids_unique), 50):
            qc = qids_unique[j : j + 50]
            try:
                wd_map.update(fetch_wikidata_batch(qc))
            except Exception as err:
                print(f"[wikidata backfill warn] {err}")
        updates = []
        for nh, qid in missing_q:
            wd = wd_map.get(qid)
            if wd:
                updates.append((wd.get("en_desc", ""), wd.get("vi_label", ""), wd.get("vi_desc", ""), nh))
        if updates:
            cur.executemany("UPDATE wiki_vi SET en_desc=?, vi_label=?, vi_desc=? WHERE nh=?", updates)
            conn.commit()

    total = cur.execute("SELECT COUNT(*) FROM wiki_vi").fetchone()[0]
    with_vi = cur.execute(
        "SELECT COUNT(*) FROM wiki_vi WHERE (viwiki_title IS NOT NULL AND viwiki_title != '') OR (vi_label IS NOT NULL AND vi_label != '')"
    ).fetchone()[0]
    return {"wiki_cached_total": total, "wiki_with_vi": with_vi}


def populate_k8s_vi(conn: sqlite3.Connection, force: bool = False) -> int:
    cur = conn.cursor()
    done = cur.execute("SELECT value FROM meta WHERE key='k8s_vi_indexed'").fetchone()
    if done and not force:
        return cur.execute("SELECT COUNT(*) FROM k8s_vi").fetchone()[0]

    list_url = "https://api.github.com/repos/kubernetes/website/contents/content/vi/docs/reference/glossary"
    try:
        items = [
            x
            for x in http_get_json(list_url)
            if x["name"].endswith(".md") and not x["name"].startswith("_")
        ]
    except Exception as err:
        print(f"[k8s warn] failed listing: {err}")
        return 0

    cur.execute("DELETE FROM k8s_vi")

    def fetch_one(item: dict[str, Any]) -> tuple[str, str, str] | None:
        slug = item["name"][:-3].replace("-", " ").lower()
        req = urllib.request.Request(item["download_url"], headers={"User-Agent": UA})
        try:
            raw = urllib.request.urlopen(req, timeout=15).read().decode("utf-8", "ignore")
            m = re.match(r"^---\s*\n(.*?)\n---\s*\n", raw, flags=re.S)
            if not m:
                return None
            fm = m.group(1)
            tm = re.search(r"^title:\s*(.+)$", fm, flags=re.M)
            if not tm:
                return None
            title = clean_text(tm.group(1).strip('"\''))
            return (slug, title, item["html_url"])
        except Exception:
            return None

    rows = 0
    with ThreadPoolExecutor(max_workers=6) as ex:
        for res in ex.map(fetch_one, items):
            if res:
                cur.execute("INSERT OR REPLACE INTO k8s_vi(nh,title_vi,url) VALUES (?,?,?)", res)
                rows += 1
    cur.execute("INSERT OR REPLACE INTO meta(key,value) VALUES ('k8s_vi_indexed', '1')")
    conn.commit()
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--force-local", action="store_true")
    parser.add_argument("--skip-wiki", action="store_true")
    args = parser.parse_args()

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    target_hws = load_target_headwords()
    print(f"[init] unique target headwords across 6D.2 + 6D.3: {len(target_hws)}")

    # Collect pending headwords specifically (streamed)
    pending_hws_set: set[str] = set()
    for fp in [PILOT_DIR / "staging" / "canonical_entries.jsonl", MULTIDOMAIN_DIR / "staging" / "canonical_entries.jsonl"]:
        for e in iter_jsonl(fp):
            if any(s.get("isPendingTranslation", True) for s in e["senses"]):
                pending_hws_set.add(e["normalizedHeadword"])
    pending_hws = sorted(pending_hws_set)

    conn = sqlite3.connect(SQLITE_CACHE_PATH)
    init_db(conn)
    local_stats = populate_core_and_kaikki(conn, target_hws, force=args.force_local)
    cncf_count = populate_cncf_vi(conn, force=args.force_local)
    k8s_count = populate_k8s_vi(conn, force=args.force_local)
    wiki_stats = {
        "wiki_cached_total": conn.execute("SELECT COUNT(*) FROM wiki_vi").fetchone()[0],
        "wiki_with_vi": conn.execute(
            "SELECT COUNT(*) FROM wiki_vi WHERE (viwiki_title IS NOT NULL AND viwiki_title != '') OR (vi_label IS NOT NULL AND vi_label != '')"
        ).fetchone()[0],
    }
    if not args.skip_wiki:
        wiki_stats = populate_wiki_and_wikidata(conn, pending_hws)
    conn.close()

    summary = {
        "generatedAt": utc_now(),
        "sqlitePath": str(SQLITE_CACHE_PATH.relative_to(PILOT_DIR.parent.parent)),
        "sqliteBytes": SQLITE_CACHE_PATH.stat().st_size,
        "targetHeadwords": len(target_hws),
        "pendingHeadwords": len(pending_hws),
        "cncfViTerms": cncf_count,
        "k8sViTerms": k8s_count,
        **local_stats,
        **wiki_stats,
    }
    atomic_write_json(CACHE_DIR / "cache_summary.json", summary)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
