#!/usr/bin/env python3
"""
LookEng Phase 6D.4 — Memory-Safe Bilingual Enrichment Shared Utilities
======================================================================
Provides streaming JSONL I/O, atomic file writes, domain/risk classification,
strict context-aligned EN-VI matching rules, and polysemy/preservation helpers.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterator

ROOT = Path(__file__).resolve().parents[2]
PILOT_DIR = ROOT / "data-sources" / "domain-pilot-tech"
MULTIDOMAIN_DIR = ROOT / "data-sources" / "domain-multidomain-6d3"
CORE_6C_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-6c" / "packages"
KOREADER_PATH = ROOT / "data-sources" / "koreader-en-vi" / "entries.jsonl"
KAIKKI_VI_PATH = MULTIDOMAIN_DIR / "raw" / "shared" / "kaikki_vi_en.jsonl.gz"
TAXONOMY_PATH = PILOT_DIR / "manifests" / "domain_taxonomy.json"

BASE_6D4 = ROOT / "data-sources" / "domain-bilingual-6d4"
CACHE_DIR = BASE_6D4 / "cache"
TRANSLATED_DIR = BASE_6D4 / "translated"
AUDIT_DIR = BASE_6D4 / "audit"
MANIFEST_DIR = BASE_6D4 / "manifests"
CHECKPOINT_DIR = BASE_6D4 / "checkpoints"
REPORT_DIR = BASE_6D4 / "reports"
MODEL_BATCHES_DIR = BASE_6D4 / "model_batches"

SQLITE_CACHE_PATH = CACHE_DIR / "bilingual_sources.sqlite"

UA = "LookEng-Phase6D4-Lexicographer/1.0 (https://github.com/Lovell-Hunter-2/LookEng)"

PROHIBITED_SOURCE_RE = re.compile(
    r"(?:microsoft|sil-glossary|silva-rhetoricae|news-manual|wipo-pearl|fasb-ifrs|oecd-glossary)",
    re.I,
)

HIGH_RISK_DOMAINS = {
    "law",
    "finance_banking",
    "science_edu",
    "linguistics",
}

POLYSEMY_TEST_WORDS_6D4 = [
    "equity",
    "consideration",
    "conversion",
    "margin",
    "bond",
    "option",
    "trust",
    "default",
    "corpus",
    "syntax",
    "irony",
    "meter",
    "instrument",
    "remedy",
    "appeal",
    "model",
    "token",
    "kernel",
    "class",
    "thread",
]

DOMAIN_ORDER = [
    "tech_it",
    "science_edu",
    "business_econ",
    "finance_banking",
    "marketing_ecom",
    "law",
    "literature",
    "journalism_media",
    "linguistics",
    "academic_english",
]

STOPWORDS = {
    "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "by", "with",
    "is", "are", "be", "being", "that", "this", "as", "it", "from", "at", "used",
    "which", "one", "system", "process", "method", "type", "term", "person", "act",
    "also", "into", "such", "may", "can", "an", "any", "other", "more", "than",
}

# Domain-specific Vietnamese marker hints inside Kaikki-VI glosses
VI_MARKERS_BY_DOMAIN: dict[str, re.Pattern[str]] = {
    "tech_it": re.compile(
        r"\((?:[^)]*(?:tin học|vi tính|máy tính|điện toán|công nghệ|mạng|internet|phần mềm|kỹ thuật|điện tử|toán học)[^)]*)\)",
        re.I,
    ),
    "science_edu": re.compile(
        r"\((?:[^)]*(?:sinh học|sinh vật|hóa học|vật lý|toán học|thiên văn|địa chất|môi trường|y học|giải phẫu|thực vật|động vật|giáo dục|khoa học)[^)]*)\)",
        re.I,
    ),
    "business_econ": re.compile(
        r"\((?:[^)]*(?:kinh tế|thương mại|quản trị|kinh doanh|lao động|công nghiệp|sản xuất|ngoại thương)[^)]*)\)",
        re.I,
    ),
    "finance_banking": re.compile(
        r"\((?:[^)]*(?:tài chính|ngân hàng|kế toán|chứng khoán|bảo hiểm|kinh tế|thương mại|thuế)[^)]*)\)",
        re.I,
    ),
    "marketing_ecom": re.compile(
        r"\((?:[^)]*(?:tiếp thị|quảng cáo|thương mại|bán lẻ|kinh doanh|kinh tế)[^)]*)\)",
        re.I,
    ),
    "law": re.compile(
        r"\((?:[^)]*(?:luật|pháp lý|pháp luật|tòa án|tư pháp|hình sự|dân sự)[^)]*)\)",
        re.I,
    ),
    "literature": re.compile(
        r"\((?:[^)]*(?:văn học|văn chương|thơ ca|thơ|kịch|tu từ|từ cổ|nghĩa cổ|văn)[^)]*)\)",
        re.I,
    ),
    "journalism_media": re.compile(
        r"\((?:[^)]*(?:báo chí|xuất bản|in ấn|phát thanh|truyền hình|truyền thông|nhiếp ảnh|điện ảnh|sách)[^)]*)\)",
        re.I,
    ),
    "linguistics": re.compile(
        r"\((?:[^)]*(?:ngôn ngữ|ngữ âm|âm vị|hình thái|cú pháp|ngữ nghĩa|ngữ pháp|văn phạm|từ vựng|ngữ dụng)[^)]*)\)",
        re.I,
    ),
    "academic_english": re.compile(
        r"\((?:[^)]*(?:triết học|logic|lôgic|toán học|thống kê|khoa học|học thuật|nghiên cứu)[^)]*)\)",
        re.I,
    ),
}

# Negative markers in Kaikki-VI that indicate non-target colloquial/slang/unrelated domain glosses
VI_OFF_DOMAIN_NEGATIVE_RE = re.compile(
    r"\((?:[^)]*(?:từ lóng|thông tục|đùa cợt|thô tục|quân sự|hàng hải|săn bắn|nấu ăn|ẩm thực|thể thao|bài bạc|cờ bạc|tôn giáo|thần học|âm nhạc|hội họa)[^)]*)\)",
    re.I,
)

# English domain keywords used to verify Wikidata descriptions & Wikipedia categories
EN_DOMAIN_CONTEXT_WORDS: dict[str, set[str]] = {
    "tech_it": {
        "software", "computer", "computing", "algorithm", "network", "protocol", "cryptography",
        "security", "cipher", "data", "programming", "code", "compiler", "database", "cloud",
        "container", "kubernetes", "server", "web", "html", "css", "javascript", "http", "api",
        "machine", "learning", "neural", "ai", "internet", "cyber", "encryption", "authentication",
        "operating", "memory", "processor", "hardware", "syntax", "type", "function", "variable",
    },
    "science_edu": {
        "chemistry", "chemical", "molecule", "atom", "reaction", "compound", "element", "acid",
        "physics", "quantum", "particle", "energy", "force", "wave", "thermodynamics", "optics",
        "biology", "cell", "gene", "dna", "protein", "organism", "evolution", "ecology", "species",
        "mathematics", "theorem", "equation", "algebra", "geometry", "calculus", "education",
        "curriculum", "pedagogy", "teaching", "school", "research", "university", "environment",
    },
    "business_econ": {
        "economics", "economic", "economy", "business", "management", "company", "enterprise",
        "trade", "market", "supply", "demand", "gdp", "inflation", "monopoly", "oligopoly",
        "labor", "human", "resources", "operations", "logistics", "organization", "firm",
        "entrepreneur", "startup", "commerce", "industry", "macroeconomics", "microeconomics",
    },
    "finance_banking": {
        "finance", "financial", "bank", "banking", "accounting", "audit", "balance", "asset",
        "liability", "equity", "stock", "bond", "share", "dividend", "derivative", "option",
        "futures", "margin", "credit", "loan", "mortgage", "insurance", "risk", "portfolio",
        "investment", "fund", "capital", "interest", "rate", "currency", "exchange", "tax",
    },
    "marketing_ecom": {
        "marketing", "advertising", "advertisement", "brand", "branding", "consumer", "customer",
        "ecommerce", "e-commerce", "retail", "seo", "search", "sem", "social", "campaign",
        "conversion", "analytics", "promotion", "merchandise", "sales", "pricing", "segmentation",
    },
    "law": {
        "law", "legal", "court", "judge", "statute", "contract", "tort", "crime", "criminal",
        "civil", "jurisdiction", "plaintiff", "defendant", "litigation", "trial", "appeal",
        "patent", "copyright", "trademark", "intellectual", "property", "antitrust", "competition",
        "treaty", "international", "corporate", "liability", "remedy", "equity", "trust", "evidence",
    },
    "literature": {
        "literature", "literary", "poetry", "poem", "verse", "meter", "stanza", "rhyme", "sonnet",
        "prose", "novel", "fiction", "narrative", "drama", "play", "theatre", "theater", "tragedy",
        "comedy", "rhetoric", "metaphor", "irony", "allegory", "genre", "author", "archaic",
    },
    "journalism_media": {
        "journalism", "journalist", "news", "newspaper", "media", "broadcast", "broadcasting",
        "television", "radio", "publishing", "publisher", "edition", "editorial", "editing",
        "press", "headline", "article", "reporter", "magazine", "public", "relations", "digital",
    },
    "linguistics": {
        "linguistics", "linguistic", "language", "phonetics", "phonology", "phoneme", "vowel",
        "consonant", "morphology", "morpheme", "syntax", "grammar", "grammatical", "semantics",
        "meaning", "pragmatics", "discourse", "sociolinguistics", "psycholinguistics", "dialect",
        "verb", "noun", "tense", "aspect", "case", "syllable", "lexicon", "corpus",
    },
    "academic_english": {
        "academic", "research", "methodology", "hypothesis", "theory", "argument", "logic",
        "fallacy", "syllogism", "citation", "bibliography", "reference", "thesis", "dissertation",
        "peer", "review", "empirical", "qualitative", "quantitative", "statistics", "analysis",
        "philosophy", "epistemology", "science", "scholarly",
    },
}


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def nfc(s: str) -> str:
    return unicodedata.normalize("NFC", s)


def clean_text(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    t = nfc(raw)
    t = t.replace("\u00a0", " ")
    t = re.sub(r"[\x00-\x1f\x7f]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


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
        for w in re.findall(r"[a-z0-9]+", (text or "").lower())
        if w not in STOPWORDS and len(w) > 1
    }


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    return len(a & b) / len(a | b)


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def atomic_write_text(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(content, encoding="utf-8")
    os.replace(tmp, path)


def atomic_write_json(path: Path, data: Any) -> None:
    atomic_write_text(path, json.dumps(data, ensure_ascii=False, indent=2) + "\n")


def iter_jsonl(path: Path) -> Iterator[dict[str, Any]]:
    with path.open("r", encoding="utf-8") as f:
        for line in f:
            s = line.strip()
            if s:
                yield json.loads(s)


def has_vietnamese_diacritics(text: str) -> bool:
    return bool(re.search(r"[ăâđêôơưáàảãạấầẩẫậắằẳẵặéèẻẽẹếềểễệíìỉĩịóòỏõọốồổỗộớờởỡợúùủũụứừửữựýỳỷỹỵ]", text, re.I))


def is_valid_vi_translation(text: str, headword: str) -> bool:
    t = clean_text(text)
    if not t or len(t) < 2:
        return False
    if t.startswith((";", ",", ":", "-")):
        return False
    if t.lower() == headword.lower():
        return False
    if re.search(r"<[a-z/][^>]*>|\{\{", t):
        return False
    if re.match(
        r"^(?:xem\b|như\b|viết tắt của\b|dạng (?:khác|số nhiều|quá khứ|phân từ)|"
        r"động từ chia ở\b|tính từ của\b|danh từ của\b|trạng từ của\b|như trên\b)",
        t,
        re.I,
    ):
        return False
    return True


def strip_leading_vi_marker(text: str) -> str:
    # Keep short domain/POS qualifier if informative, or clean leading redundant period
    t = clean_text(text)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def load_target_headwords() -> set[str]:
    hws: set[str] = set()
    for fp in [
        PILOT_DIR / "staging" / "canonical_entries.jsonl",
        MULTIDOMAIN_DIR / "staging" / "canonical_entries.jsonl",
    ]:
        for e in iter_jsonl(fp):
            hws.add(e["normalizedHeadword"])
    return hws
