#!/usr/bin/env python3
"""
LookEng Phase 6D.2 — Immutable Raw Source Acquisition & Checksum Manifest Builder
================================================================================
Downloads public-compatible raw snapshots into `data-sources/domain-pilot-tech/raw/`
and conditional/hold snapshots into `data-sources/domain-pilot-tech/conditional/`.

- Streams large HTTP files directly to disk (low RAM footprint).
- Handles individual source failures gracefully without halting the acquisition run.
- Records URL, HTTP headers (ETag / Last-Modified), timestamp, license tier,
  record estimates, and SHA-256 checksums in:
    data-sources/domain-pilot-tech/manifests/raw_sources_manifest.json
"""

from __future__ import annotations

import hashlib
import json
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
BASE_DIR = ROOT / "data-sources" / "domain-pilot-tech"
RAW_DIR = BASE_DIR / "raw"
CONDITIONAL_DIR = BASE_DIR / "conditional"
MANIFEST_DIR = BASE_DIR / "manifests"

UA = "Mozilla/5.0 (compatible; LookEng-Phase6D2-Research/1.0)"

KAIKKI_TECH_TOPICS = [
    ("Ld", "computing"),
    ("Vi", "computer-sciences"),
    ("Gg", "computer-software"),
    ("Dt", "computer-hardware"),
    ("ZT", "computer-languages"),
    ("2q", "computing-theory"),
    ("2d", "computational"),
    ("qy", "programming"),
    ("NT", "software"),
    ("HU", "databases"),
    ("4G", "cryptography"),
    ("v4", "encryption"),
    ("cX", "telecommunications"),
    ("xR", "web-design"),
    ("jY", "information-theory"),
    ("SC", "Linux"),
    ("d5", "robotics"),
]

KAIKKI_SCI_EDU_TOPICS = [
    ("aL", "education", None),
    ("eQ", "science", None),
    ("dC", "physics", 300),
    ("r4", "biology", 300),
]


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def stream_download(url: str, dest: Path, timeout: int = 60, max_lines: int | None = None) -> dict[str, Any]:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0:
        return {
            "status": 200,
            "bytes": dest.stat().st_size,
            "sha256": sha256_file(dest),
            "reusedExistingSnapshot": True,
        }
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    h = hashlib.sha256()
    total = 0
    tmp = dest.with_suffix(dest.suffix + ".part")
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        status = getattr(resp, "status", 200)
        etag = resp.headers.get("ETag")
        last_mod = resp.headers.get("Last-Modified")
        ct = resp.headers.get("Content-Type")
        with tmp.open("wb") as out:
            if max_lines is not None:
                lines_read = 0
                while lines_read < max_lines:
                    line = resp.readline()
                    if not line:
                        break
                    out.write(line)
                    h.update(line)
                    total += len(line)
                    lines_read += 1
            else:
                while True:
                    chunk = resp.read(256 * 1024)
                    if not chunk:
                        break
                    out.write(chunk)
                    h.update(chunk)
                    total += len(chunk)
    tmp.replace(dest)
    return {
        "status": status,
        "bytes": total,
        "sha256": h.hexdigest(),
        "etag": etag,
        "lastModified": last_mod,
        "contentType": ct,
        "streamedLineCap": max_lines,
    }


def fetch_text(url: str, timeout: int = 25) -> tuple[int, str]:
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return getattr(resp, "status", 200), resp.read().decode("utf-8", "ignore")


def acquire_nist_csrc() -> dict[str, Any]:
    out_dir = RAW_DIR / "nist-csrc"
    meta_path = out_dir / "glossary-export.meta"
    zip_path = out_dir / "glossary-export.zip"
    meta_url = "https://csrc.nist.gov/csrc/media/glossary/glossary-export.meta"
    zip_url = "https://csrc.nist.gov/csrc/media/glossary/glossary-export.zip"
    try:
        m_info = stream_download(meta_url, meta_path)
        z_info = stream_download(zip_url, zip_path)
        meta_text = meta_path.read_text(encoding="utf-8-sig", errors="ignore")
        declared_sha_m = re.search(r"sha256:\s*([A-Fa-f0-9]{64})", meta_text)
        sha_matches_meta = (
            declared_sha_m is not None
            and declared_sha_m.group(1).lower() == z_info["sha256"].lower()
        )
        return {
            "sourceId": "nist-csrc-glossary",
            "name": "NIST CSRC Cybersecurity & Privacy Glossary",
            "domainScope": ["tech_it"],
            "url": "https://csrc.nist.gov/glossary",
            "downloadUrl": zip_url,
            "license": "U.S. Government Public Domain (NIST SP/FIPS/IR citation required)",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "sha256MatchesUpstreamMeta": sha_matches_meta,
            "files": [
                {"relativePath": str(meta_path.relative_to(BASE_DIR)), **m_info},
                {"relativePath": str(zip_path.relative_to(BASE_DIR)), **z_info},
            ],
        }
    except Exception as exc:
        return {
            "sourceId": "nist-csrc-glossary",
            "url": zip_url,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_cncf_glossary() -> dict[str, Any]:
    out_dir = RAW_DIR / "cncf-glossary"
    tar_path = out_dir / "cncf-glossary-main.tar.gz"
    url = "https://codeload.github.com/cncf/glossary/tar.gz/refs/heads/main"
    try:
        info = stream_download(url, tar_path)
        return {
            "sourceId": "cncf-glossary",
            "name": "CNCF Cloud Native Glossary",
            "domainScope": ["tech_it"],
            "url": "https://github.com/cncf/glossary",
            "downloadUrl": url,
            "license": "CC BY 4.0 (content) / Apache-2.0 (code)",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "files": [{"relativePath": str(tar_path.relative_to(BASE_DIR)), **info}],
        }
    except Exception as exc:
        return {
            "sourceId": "cncf-glossary",
            "url": url,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_mdn_glossary() -> dict[str, Any]:
    out_dir = RAW_DIR / "mdn-glossary"
    repo_dir = out_dir / "mdn-content-sparse"
    archive_path = out_dir / "mdn-glossary-en-us.tar.gz"
    if archive_path.exists() and archive_path.stat().st_size > 0:
        return {
            "sourceId": "mdn-web-docs-glossary",
            "name": "MDN Web Docs Glossary (en-us)",
            "domainScope": ["tech_it"],
            "url": "https://github.com/mdn/content/tree/main/files/en-us/glossary",
            "downloadUrl": "https://github.com/mdn/content.git",
            "license": "CC BY-SA 2.5 (MDN contributors; see LICENSE.md in snapshot)",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "reusedExistingSnapshot": True,
            "acquiredAt": utc_now(),
            "files": [
                {
                    "relativePath": str(archive_path.relative_to(BASE_DIR)),
                    "bytes": archive_path.stat().st_size,
                    "sha256": sha256_file(archive_path),
                }
            ],
        }
    try:
        out_dir.mkdir(parents=True, exist_ok=True)
        if repo_dir.exists():
            shutil.rmtree(repo_dir)
        subprocess.run(
            [
                "git",
                "clone",
                "--depth",
                "1",
                "--filter=blob:none",
                "--sparse",
                "https://github.com/mdn/content.git",
                str(repo_dir),
            ],
            check=True,
            capture_output=True,
            text=True,
        )
        subprocess.run(
            ["git", "-C", str(repo_dir), "sparse-checkout", "set", "files/en-us/glossary", "LICENSE.md"],
            check=True,
            capture_output=True,
            text=True,
        )
        commit_sha = subprocess.check_output(
            ["git", "-C", str(repo_dir), "rev-parse", "HEAD"], text=True
        ).strip()
        # Package deterministic tar.gz without .git directory so snapshot is immutable & compact
        subprocess.run(
            [
                "tar",
                "--sort=name",
                "--mtime=UTC 2026-12-04",
                "--owner=0",
                "--group=0",
                "--numeric-owner",
                "-czf",
                str(archive_path),
                "-C",
                str(repo_dir),
                "files/en-us/glossary",
                "LICENSE.md",
            ],
            check=True,
        )
        shutil.rmtree(repo_dir)
        return {
            "sourceId": "mdn-web-docs-glossary",
            "name": "MDN Web Docs Glossary (en-us)",
            "domainScope": ["tech_it"],
            "url": "https://github.com/mdn/content/tree/main/files/en-us/glossary",
            "downloadUrl": "https://github.com/mdn/content.git",
            "upstreamCommit": commit_sha,
            "license": "CC BY-SA 2.5 (MDN contributors; see LICENSE.md in snapshot)",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "files": [
                {
                    "relativePath": str(archive_path.relative_to(BASE_DIR)),
                    "bytes": archive_path.stat().st_size,
                    "sha256": sha256_file(archive_path),
                }
            ],
        }
    except Exception as exc:
        if repo_dir.exists():
            shutil.rmtree(repo_dir, ignore_errors=True)
        return {
            "sourceId": "mdn-web-docs-glossary",
            "url": "https://github.com/mdn/content.git",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_google_ml_glossary() -> dict[str, Any]:
    out_dir = RAW_DIR / "google-ml-glossary"
    html_path = out_dir / "glossary.html"
    url = "https://developers.google.com/machine-learning/glossary"
    try:
        info = stream_download(url, html_path)
        return {
            "sourceId": "google-ml-glossary",
            "name": "Google Machine Learning Glossary",
            "domainScope": ["tech_it"],
            "url": url,
            "downloadUrl": url,
            "license": "CC BY 4.0 (Google Developers Site Policies)",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "files": [{"relativePath": str(html_path.relative_to(BASE_DIR)), **info}],
        }
    except Exception as exc:
        return {
            "sourceId": "google-ml-glossary",
            "url": url,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_kaikki_topics(
    source_id: str,
    name: str,
    domain_scope: list[str],
    subdir: str,
    topics: list[tuple[Any, ...]],
) -> dict[str, Any]:
    out_dir = RAW_DIR / subdir
    files_meta: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    for item in topics:
        code, slug = item[0], item[1]
        max_lines = item[2] if len(item) > 2 else None
        url = (
            f"https://kaikki.org/dictionary/English/topics/{code}/{slug}/"
            f"kaikki.org-dictionary-English-topic-{slug}.jsonl"
        )
        dest = out_dir / f"{slug}.jsonl"
        try:
            info = stream_download(url, dest, timeout=60, max_lines=max_lines)
            files_meta.append(
                {
                    "topic": slug,
                    "url": url,
                    "relativePath": str(dest.relative_to(BASE_DIR)),
                    **info,
                }
            )
        except Exception as exc:
            failed.append({"topic": slug, "url": url, "error": str(exc)})
    status = "acquired" if files_meta and not failed else ("partial" if files_meta else "failed")
    return {
        "sourceId": source_id,
        "name": name,
        "domainScope": domain_scope,
        "url": "https://kaikki.org/dictionary/English/topics/index.html",
        "license": "CC BY-SA 4.0 / GFDL (Wiktionary via Wiktextract / Kaikki.org)",
        "licenseTier": "PUBLIC-COMPATIBLE",
        "status": status,
        "acquiredAt": utc_now(),
        "filesCount": len(files_meta),
        "failedTopics": failed,
        "files": files_meta,
    }


def acquire_kaikki_vi() -> dict[str, Any]:
    out_dir = RAW_DIR / "kaikki-vi"
    gz_path = out_dir / "vi-extract.jsonl.gz"
    url = "https://kaikki.org/dictionary/downloads/vi/vi-extract.jsonl.gz"
    try:
        info = stream_download(url, gz_path, timeout=90)
        return {
            "sourceId": "kaikki-vi-wiktionary",
            "name": "Kaikki.org Vietnamese Wiktionary Extract (Bilingual Enrichment)",
            "domainScope": ["bilingual_vi"],
            "url": "https://kaikki.org/dictionary/rawdata.html",
            "downloadUrl": url,
            "license": "CC BY-SA 4.0 / GFDL",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "files": [{"relativePath": str(gz_path.relative_to(BASE_DIR)), **info}],
        }
    except Exception as exc:
        return {
            "sourceId": "kaikki-vi-wiktionary",
            "url": url,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_iupac_goldbook() -> dict[str, Any]:
    out_dir = RAW_DIR / "iupac-goldbook"
    tar_path = out_dir / "goldbook-skos-main.tar.gz"
    direct_api = "https://goldbook.iupac.org/terms/index/all/json"
    fallback_gh = "https://codeload.github.com/nfdi4cat/goldbook-skos/tar.gz/refs/heads/main"
    direct_status = None
    try:
        req = urllib.request.Request(direct_api, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=15) as resp:
            direct_status = resp.status
    except Exception as exc:
        direct_status = str(exc)

    try:
        info = stream_download(fallback_gh, tar_path, timeout=60)
        return {
            "sourceId": "iupac-goldbook-skos",
            "name": "IUPAC Gold Book Chemical Terminology (nfdi4cat/goldbook-skos)",
            "domainScope": ["science_edu"],
            "url": "https://goldbook.iupac.org/",
            "downloadUrl": fallback_gh,
            "directEndpointNote": f"{direct_api} -> {direct_status}",
            "license": "CC BY-SA 4.0",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired",
            "acquiredAt": utc_now(),
            "files": [{"relativePath": str(tar_path.relative_to(BASE_DIR)), **info}],
        }
    except Exception as exc:
        return {
            "sourceId": "iupac-goldbook-skos",
            "url": fallback_gh,
            "directEndpointNote": f"{direct_api} -> {direct_status}",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_eric_thesaurus_subset() -> dict[str, Any]:
    """Fetch a clean subset of ERIC Thesaurus descriptors with Scope Notes from eric.ed.gov."""
    out_dir = RAW_DIR / "eric-thesaurus"
    out_dir.mkdir(parents=True, exist_ok=True)
    raw_jsonl = out_dir / "eric_thesaurus_subset.jsonl"
    try:
        # Harvest descriptors from letters A, E, R (Academic, Education, Research)
        candidate_links: list[tuple[str, str]] = []
        seen_terms: set[str] = set()
        for letter in ("A", "E", "R"):
            _, html = fetch_text(f"https://eric.ed.gov/?ti={letter}")
            for href, label in re.findall(r'<a href="(\?ti=[^"]+)">([^<]+)</a>', html):
                term = re.sub(r"\s+", " ", label).strip()
                if len(term) < 3 or term in {"A", "B", "C"} or "(" in term:
                    continue
                if term.lower() in seen_terms:
                    continue
                # Prioritize education / academic / research terms
                if letter == "A" and not term.lower().startswith(("academic", "achievement", "adult", "assessment", "ability")):
                    continue
                if letter == "E" and not term.lower().startswith(("educat", "e-learning", "elect", "empir", "evaluat")):
                    continue
                if letter == "R" and not term.lower().startswith(("research", "reading", "reliab", "rubric")):
                    continue
                seen_terms.add(term.lower())
                candidate_links.append((term, "https://eric.ed.gov/" + href))

        def fetch_one(term: str, turl: str) -> dict[str, Any] | None:
            _, thtml = fetch_text(turl, timeout=5)
            m_scope = re.search(
                r"Scope Note:\s*</[^>]+>\s*(?:<[^>]+>\s*)*([^<]{10,800})",
                thtml,
                flags=re.I | re.S,
            )
            if not m_scope:
                m_scope = re.search(
                    r"Scope Note:?\s*([^\n<]{15,800})",
                    re.sub(r"<[^>]+>", "\n", thtml),
                    flags=re.I,
                )
            scope_note = re.sub(r"\s+", " ", m_scope.group(1)).strip() if m_scope else ""
            if not scope_note:
                return None
            return {"term": term, "url": turl, "scopeNote": scope_note}

        records: list[dict[str, Any]] = []
        with ThreadPoolExecutor(max_workers=6) as pool:
            futs = [pool.submit(fetch_one, term, turl) for term, turl in candidate_links[:20]]
            for fut in as_completed(futs):
                try:
                    res = fut.result()
                    if res:
                        records.append(res)
                except Exception:
                    continue
        records.sort(key=lambda x: x["term"].lower())

        with raw_jsonl.open("w", encoding="utf-8") as f:
            for r in records:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")

        return {
            "sourceId": "eric-thesaurus-subset",
            "name": "ERIC Thesaurus Subset (Institute of Education Sciences)",
            "domainScope": ["science_edu"],
            "url": "https://eric.ed.gov/?ti=all",
            "downloadUrl": "https://eric.ed.gov/?ti=<letter>",
            "license": "U.S. Federal Public Domain / IES ERIC Policy",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "acquired" if records else "partial",
            "acquiredAt": utc_now(),
            "recordCount": len(records),
            "files": [
                {
                    "relativePath": str(raw_jsonl.relative_to(BASE_DIR)),
                    "bytes": raw_jsonl.stat().st_size,
                    "sha256": sha256_file(raw_jsonl),
                }
            ],
        }
    except Exception as exc:
        return {
            "sourceId": "eric-thesaurus-subset",
            "url": "https://eric.ed.gov/?ti=all",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def probe_unesco_thesaurus() -> dict[str, Any]:
    url = "https://vocabularies.unesco.org/browser/rest/v1/thesaurus/data?format=text/turtle"
    try:
        st, body = fetch_text(url, timeout=15)
        is_waf = "<html" in body[:500].lower() and "no-cache" in body[:500].lower()
        return {
            "sourceId": "unesco-thesaurus",
            "name": "UNESCO Thesaurus",
            "domainScope": ["science_edu"],
            "url": "https://vocabularies.unesco.org/browser/thesaurus/en/",
            "downloadUrl": url,
            "license": "CC BY-SA 3.0 IGO",
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "blocked_by_waf" if is_waf else "probed_unexpected",
            "httpStatus": st,
            "error": "Automated download blocked by upstream Imperva/WAF HTML challenge page; skipped cleanly without halting pipeline." if is_waf else "Unexpected payload",
            "acquiredAt": utc_now(),
            "files": [],
        }
    except Exception as exc:
        return {
            "sourceId": "unesco-thesaurus",
            "url": url,
            "licenseTier": "PUBLIC-COMPATIBLE",
            "status": "failed",
            "error": str(exc),
        }


def acquire_microsoft_terminology_conditional() -> dict[str, Any]:
    out_dir = CONDITIONAL_DIR / "microsoft-terminology"
    zip_path = out_dir / "MicrosoftTermCollection.zip"
    url = "https://download.microsoft.com/download/b/2/d/b2db7a7c-8d33-47f3-b2c1-ee5e6445cf45/MicrosoftTermCollection.zip"
    try:
        info = stream_download(url, zip_path, timeout=120)
        vi_member = None
        vi_tbx_path = None
        vi_header_preview = ""
        vi_term_entries = 0
        with zipfile.ZipFile(zip_path, "r") as zf:
            members = zf.namelist()
            for m in members:
                if Path(m).name.lower() in {"vietnamese.tbx", "microsofttermcollection_vi-vn.tbx"} or "vi-vn" in m.lower():
                    vi_member = m
                    break
            if vi_member:
                vi_tbx_path = out_dir / Path(vi_member).name
                if not vi_tbx_path.exists() or vi_tbx_path.stat().st_size == 0:
                    with zf.open(vi_member) as src, vi_tbx_path.open("wb") as dst:
                        shutil.copyfileobj(src, dst)
                txt = vi_tbx_path.read_text(encoding="utf-8", errors="ignore")
                vi_header_preview = txt[:1500]
                vi_term_entries = txt.count("<termEntry")
        return {
            "sourceId": "microsoft-terminology-en-vi",
            "name": "Microsoft Terminology Collection (en-US / vi-VN)",
            "domainScope": ["tech_it", "conditional_bilingual_vi"],
            "url": "https://github.com/MicrosoftDocs/globalization/blob/main/globalization/reference/microsoft-terminology.md",
            "downloadUrl": url,
            "license": "Microsoft Terminology Collection License (free to download/reference for localization; public pack redistribution NOT verified -> ISOLATED IN CONDITIONAL)",
            "licenseTier": "CONDITIONAL",
            "isolatedFromPublicStaging": True,
            "status": "acquired_conditional_isolated",
            "acquiredAt": utc_now(),
            "viMemberName": vi_member,
            "viTermEntriesCount": vi_term_entries,
            "headerPreview": vi_header_preview[:600],
            "files": [
                {"relativePath": str(zip_path.relative_to(BASE_DIR)), **info},
                *(
                    [
                        {
                            "relativePath": str(vi_tbx_path.relative_to(BASE_DIR)),
                            "bytes": vi_tbx_path.stat().st_size,
                            "sha256": sha256_file(vi_tbx_path),
                        }
                    ]
                    if vi_tbx_path and vi_tbx_path.exists()
                    else []
                ),
            ],
        }
    except Exception as exc:
        return {
            "sourceId": "microsoft-terminology-en-vi",
            "url": url,
            "licenseTier": "CONDITIONAL",
            "isolatedFromPublicStaging": True,
            "status": "failed",
            "error": str(exc),
        }


def main() -> None:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    CONDITIONAL_DIR.mkdir(parents=True, exist_ok=True)
    MANIFEST_DIR.mkdir(parents=True, exist_ok=True)

    sources: list[dict[str, Any]] = []
    print("[1/8] Acquiring NIST CSRC Glossary...")
    sources.append(acquire_nist_csrc())

    print("[2/8] Acquiring CNCF Cloud Native Glossary...")
    sources.append(acquire_cncf_glossary())

    print("[3/8] Acquiring MDN Web Docs Glossary (sparse checkout)...")
    sources.append(acquire_mdn_glossary())

    print("[4/8] Acquiring Google Machine Learning Glossary...")
    sources.append(acquire_google_ml_glossary())

    print("[5/8] Acquiring Kaikki English Tech/IT topics...")
    sources.append(
        acquire_kaikki_topics(
            "kaikki-en-tech-it",
            "Kaikki.org English Wiktionary Tech & IT Topic Extracts",
            ["tech_it"],
            "kaikki-en-tech",
            KAIKKI_TECH_TOPICS,
        )
    )

    print("[6/8] Acquiring Kaikki Vietnamese Wiktionary extract...")
    sources.append(acquire_kaikki_vi())

    print("[7/8] Acquiring Group 06 subset (IUPAC Gold Book SKOS, ERIC subset, Kaikki Sci/Edu, UNESCO probe)...")
    sources.append(acquire_iupac_goldbook())
    sources.append(acquire_eric_thesaurus_subset())
    sources.append(
        acquire_kaikki_topics(
            "kaikki-en-science-edu",
            "Kaikki.org English Wiktionary Science & Education Subset",
            ["science_edu"],
            "kaikki-en-science-edu",
            KAIKKI_SCI_EDU_TOPICS,
        )
    )
    sources.append(probe_unesco_thesaurus())

    print("[8/8] Acquiring Microsoft Terminology EN-VI into isolated CONDITIONAL staging...")
    sources.append(acquire_microsoft_terminology_conditional())

    manifest = {
        "schemaVersion": "lookeng-phase6d2-raw-manifest.v1",
        "generatedAt": utc_now(),
        "stagingRoot": str(BASE_DIR.relative_to(ROOT)),
        "sources": sources,
    }
    manifest_path = MANIFEST_DIR / "raw_sources_manifest.json"
    manifest_path.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    print("\n=== ACQUISITION SUMMARY ===")
    for s in sources:
        print(f"- {s['sourceId']}: status={s['status']} | tier={s['licenseTier']}")
    print(f"Manifest saved to: {manifest_path.relative_to(ROOT)}")


if __name__ == "__main__":
    main()
