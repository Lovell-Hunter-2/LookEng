#!/usr/bin/env python3
"""
LookEng Phase 6D.3 — Shared Utilities, Indices, Classifiers & Canonical Builders
================================================================================
Provides deterministic text hygiene, taxonomy loading, read-only Core 6C + Pilot 6D.2
+ OEWN + Kaikki-VI indices, 8-domain subdomain classifiers, and 3-layer deduplication.
"""

from __future__ import annotations

import gzip
import hashlib
import html as htmllib
import json
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
PILOT_DIR = ROOT / "data-sources" / "domain-pilot-tech"
BASE_6D3 = ROOT / "data-sources" / "domain-multidomain-6d3"
RAW_DIR = BASE_6D3 / "raw"
CONDITIONAL_DIR = BASE_6D3 / "conditional"
NORM_DIR = BASE_6D3 / "normalized"
STAGING_DIR = BASE_6D3 / "staging"
AUDIT_DIR = BASE_6D3 / "audit"
MANIFEST_DIR = BASE_6D3 / "manifests"

TAXONOMY_PATH = PILOT_DIR / "manifests" / "domain_taxonomy.json"
PILOT_STAGING_ENTRIES = PILOT_DIR / "staging" / "canonical_entries.jsonl"
CORE_6C_PKG_DIR = ROOT / "data-sources" / "offline-dictionary-personal-6c" / "packages"
OEWN_SYNSETS_PATH = ROOT / "data-sources" / "open-english-wordnet" / "normalized" / "oewn_synsets.jsonl"

UA = "Mozilla/5.0 (compatible; LookEng-Phase6D3-Engineer/1.0)"

STOPWORDS = {
    "a", "an", "the", "of", "to", "in", "on", "for", "and", "or", "by", "with",
    "is", "are", "be", "being", "that", "this", "as", "it", "from", "at", "used",
    "which", "one", "system", "process", "method", "type", "term", "person", "act",
}

POLYSEMY_TEST_WORDS_6D3 = [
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
]

POS_MAP = {
    "noun": "noun",
    "n": "noun",
    "verb": "verb",
    "v": "verb",
    "adj": "adjective",
    "adjective": "adjective",
    "s": "adjective",
    "a": "adjective",
    "adv": "adverb",
    "adverb": "adverb",
    "r": "adverb",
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

PROHIBITED_SOURCE_RE = re.compile(r"(?:microsoft|sil-glossary|silva-rhetoricae|news-manual)", re.I)

VI_DOMAIN_MARKER_RE = re.compile(
    r"\((?:kinh tế|tài chính|ngân hàng|kế toán|thương mại|tiếp thị|quảng cáo|luật|pháp lý|"
    r"văn học|tu từ|thơ|báo chí|xuất bản|truyền thông|ngôn ngữ học|ngữ âm|cú pháp|ngữ nghĩa|"
    r"học thuật|triết học|logic|toán học|tin học|khoa học)\)",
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
    t = re.sub(r"\{\{[A-Za-z0-9_]+\([^,)}]+,\s*[\"']([^\"']+)[\"'][^}]*\}\}", r"\1", t)
    t = re.sub(r"\{\{[A-Za-z0-9_]+\([\"']([^\"']+)[\"'][^}]*\}\}", r"\1", t)
    t = re.sub(r"\{\{[^}]+\}\}", " ", t)
    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
    t = re.sub(r"</?(?:p|div|li|ul|ol|br|tr|td|th|h[1-6]|blockquote)\b[^>]*>", " ", t, flags=re.I)
    t = re.sub(r"<[^>]+>", "", t)
    t = re.sub(r"\\{1,2}[()]", "", t)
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


def infer_pos(headword: str, definition: str, fallback: str = "noun") -> str:
    hw = headword.strip()
    if hw.isupper() and 2 <= len(hw) <= 10 and " " not in hw:
        return "abbreviation"
    d = definition.strip().lower()
    if d.startswith("to ") and " " not in hw:
        return "verb"
    return fallback


def is_valid_lexical_headword_and_def(hw: str, defn: str) -> tuple[bool, str]:
    if not hw or len(hw) < 2 or len(hw) > 110:
        return False, "headword_length_invalid"
    if hw.startswith("\\") or re.match(r"^\([^)]+,[^)]+\)$", hw):
        return False, "nonlexical_symbol_headword"
    if re.search(r"[^A-Za-z0-9\s\-'\./+&(),:]", hw):
        return False, "unsupported_headword_chars"
    if not defn or len(defn) < 20 or len(defn.split()) < 4:
        return False, "short_or_empty_definition"
    if re.match(
        r"^(?:see|synonym of|synonym for|abbreviation of|acronym for|initialism of|"
        r"alternative spelling of|alternative form of|misspelling of|plural of|"
        r"past tense of|simple past of|present participle of|comparative of|superlative of|"
        r"various (?:related )?senses)\b",
        defn,
        flags=re.I,
    ):
        return False, "cross_reference_or_form_stub"
    hw_alpha = re.sub(r"[^a-z0-9]+", "", hw.lower())
    def_alpha = re.sub(r"[^a-z0-9]+", "", defn.lower())
    if hw_alpha and def_alpha == hw_alpha:
        return False, "tautological_definition"
    return True, "ok"


def clean_definition(raw: str) -> str:
    d = strip_html_and_markdown(raw)
    d = re.sub(r"\s*\(See [^)]+\)\.?$", ".", d).strip()
    d = re.sub(r":\s*$", ".", d).strip()
    if len(d) > 450:
        d = d[:447].rsplit(" ", 1)[0] + "..."
    return d


def load_taxonomy() -> tuple[dict[str, Any], dict[str, Any]]:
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
    dom_for_sub, _, s = tax_idx["subdomains"][subdomain_id]
    if dom_for_sub != domain_id:
        raise ValueError(f"Subdomain {subdomain_id} belongs to {dom_for_sub}, not {domain_id}")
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


# ---------------------------------------------------------------------------
# Subdomain classifiers for all 8 Phase 6D.3 domains (exact 80 taxonomy IDs)
# ---------------------------------------------------------------------------

def classify_business_econ(hw: str, defn: str, default_sub: str = "economics") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:tariff|customs|export|import|wto|trade deficit|balance of trade|free trade|trade agreement|embargo|quota|foreign trade|international trade|dumping|bilateral trade|multilateral)\b", txt, re.I):
        return "international_trade"
    if re.search(r"\b(?:human resource|hr|recruitment|hiring|employee|payroll|remuneration|compensation|onboarding|workforce|layoff|labor|labour|staffing|performance appraisal|talent management|collective bargaining)\b", txt, re.I):
        return "human_resources"
    if re.search(r"\b(?:entrepreneur|startup|start-up|venture|founder|seed funding|angel investor|bootstrapping|incubator|accelerator|pitch deck|spin-off|business model)\b", txt, re.I):
        return "entrepreneurship"
    if re.search(r"\b(?:supply chain|logistics|inventory|procurement|lean|six sigma|kaizen|just-in-time|throughput|bottleneck|quality control|operations management|warehousing|fulfillment|capacity planning)\b", txt, re.I):
        return "operations_management"
    if re.search(r"\b(?:leadership|manager|delegation|supervision|organizational|strategic|swot|kpi|okr|governance|stakeholder|board of directors|benchmarking|business strategy|competitive advantage|merger|acquisition)\b", txt, re.I):
        return "management"
    if re.search(r"\b(?:corporation|enterprise|company|subsidiary|franchise|sole proprietorship|partnership|business administration|corporate|agenda|memo|business plan|commerce)\b", txt, re.I):
        return "business_administration"
    if re.search(r"\b(?:gdp|inflation|deflation|microeconomic|macroeconomic|elasticity|monopoly|oligopoly|utility|marginal|gdp|fiscal|monetary|recession|keynesian|opportunity cost|scarcity|supply and demand|equilibrium)\b", txt, re.I):
        return "economics"
    return default_sub


def classify_finance_banking(hw: str, defn: str, default_sub: str = "financial_markets") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:balance sheet|income statement|cash flow statement|earnings report|10-k|10-q|annual report|retained earnings|ebitda|eps|gross profit|operating income|net income|financial statement)\b", txt, re.I):
        return "financial_statements"
    if re.search(r"\b(?:accounting|bookkeeping|ledger|depreciation|amortization|accrual|gaap|audit|auditor|receivable|payable|journal entry|trial balance|double-entry|taxation|tax credit|taxable|deductible)\b", txt, re.I):
        return "accounting"
    if re.search(r"\b(?:insurance|policyholder|premium|underwriting|actuary|actuarial|claim|deductible|reinsurance|co-insurance|annuity|indemnity|coverage|beneficiary)\b", txt, re.I):
        return "insurance"
    if re.search(r"\b(?:risk management|var|value at risk|hedging|hedge|volatility|counterparty risk|credit risk|default risk|liquidity risk|stress test|collateral|margin call|solvency)\b", txt, re.I):
        return "risk_management"
    if re.search(r"\b(?:bank|banking|deposit|checking account|savings account|mortgage|loan|lender|borrower|central bank|fed|interest rate|wire transfer|clearinghouse|overdraft|swift|iban|atm)\b", txt, re.I):
        return "banking"
    if re.search(r"\b(?:wacc|cost of capital|capital structure|dividend|ipo|buyback|leverage|debt-to-equity|valuation|dcf|discounted cash flow|m&a|capital budgeting|corporate finance|issuance)\b", txt, re.I):
        return "corporate_finance"
    if re.search(r"\b(?:portfolio|mutual fund|etf|asset allocation|diversification|alpha|beta|sharpe|roi|yield|capital gain|investor|brokerage|401\(k\)|ira|roth|wealth management|investment)\b", txt, re.I):
        return "investment"
    if re.search(r"\b(?:stock|equity|bond|option|swap|futures|derivative|commodity|forex|exchange|nasdaq|nyse|securities|sec|cftc|short selling|bull|bear|clearing|bid|ask|spread|ticker|cryptocurrenc)\b", txt, re.I):
        return "financial_markets"
    return default_sub


def classify_marketing_ecom(hw: str, defn: str, default_sub: str = "digital_marketing") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:seo|search engine optimization|backlink|serp|keyword density|canonical url|meta tag|crawl|organic search|page rank|sitemap)\b", txt, re.I):
        return "seo"
    if re.search(r"\b(?:sem|search engine marketing|ppc|pay-per-click|cpc|cost per click|adwords|paid search|bid strategy|ad rank|quality score|sponsored search)\b", txt, re.I):
        return "sem"
    if re.search(r"\b(?:social media|influencer|hashtag|viral|follower|engagement rate|feed|livestream|user-generated content|community management|creator)\b", txt, re.I):
        return "social_media_marketing"
    if re.search(r"\b(?:brand|branding|trademark|logo|tagline|slogan|brand equity|brand awareness|positioning|rebranding|identity|brand loyalty)\b", txt, re.I):
        return "branding"
    if re.search(r"\b(?:advertis|commercial|billboard|copywriting|campaign|impression|cpm|banner|ad spend|media buy|sponsorship|endorsement|promotional)\b", txt, re.I):
        return "advertising"
    if re.search(r"\b(?:analytics|conversion rate|a/b test|funnel|attribution|churn|ltv|cac|cohort|kpi|click-through|ctr|bounce rate|roi|segmentation|metric)\b", txt, re.I):
        return "marketing_analytics"
    if re.search(r"\b(?:e-commerce|ecommerce|online store|shopping cart|checkout|dropshipping|marketplace|fulfillment|sku|merchant|payment gateway|retail|retailing|cart abandonment|order)\b", txt, re.I):
        return "ecommerce"
    if re.search(r"\b(?:consumer|buyer|purchasing|customer journey|impulse buying|willingness to pay|satisfaction|preference|demand|shopper|retention|loyalty)\b", txt, re.I):
        return "consumer_behavior"
    return default_sub


def classify_law(hw: str, defn: str, default_sub: str = "commercial_law") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:patent|copyright|trademark|intellectual property|trade secret|fair use|infringement|royalty|licensing|moral rights|plagiarism|piracy|ip law)\b", txt, re.I):
        return "intellectual_property"
    if re.search(r"\b(?:antitrust|monopoly|cartel|price fixing|merger control|competition law|unfair competition|dominant position|predatory pricing|anti-competitive)\b", txt, re.I):
        return "competition_law"
    if re.search(r"\b(?:treaty|convention|united nations|sovereign|diplomatic|extradition|asylum|icj|international court|jurisdiction|humanitarian law|customary international|eu law|directive|regulation)\b", txt, re.I):
        return "international_law"
    if re.search(r"\b(?:contract|consideration|breach|offer and acceptance|covenant|indemnity|promissory|estoppel|rescission|voidable|enforceable|warranty|clause|signatory|deed|tort|damages|remedy)\b", txt, re.I):
        return "contract_law"
    if re.search(r"\b(?:court|judge|jury|verdict|acquittal|indictment|subpoena|affidavit|deposition|appeal|appellate|plaintiff|defendant|litigation|pleading|trial|docket|bail|testimony|evidence|arraignment|felony|misdemeanor|habeas)\b", txt, re.I):
        return "legal_procedure"
    if re.search(r"\b(?:corporate|fiduciary|shareholder|bylaws|articles of incorporation|limited liability|llc|board of directors|proxy|insolvency|bankruptcy|trustee|trust)\b", txt, re.I):
        return "corporate_law"
    if re.search(r"\b(?:commercial|ucc|sale of goods|negotiable instrument|promissory note|bill of exchange|escrow|lien|arbitration|uniform commercial|merchant|bailment)\b", txt, re.I):
        return "commercial_law"
    return default_sub


def classify_literature(hw: str, defn: str, tags: set[str], default_sub: str = "literary_terminology") -> tuple[str, str]:
    """Returns (subdomainId, entryKind) enforcing strict separation between literary terms and archaic/literary vocab."""
    txt = f"{hw} {defn}"
    if (tags & {"archaic", "poetic", "obsolete", "dated"}) and not re.search(
        r"\b(?:figure of speech|rhetorical|stanza|meter|metre|sonnet|genre|narrative|trope|poetic form|literary device)\b",
        txt,
        re.I,
    ):
        return "archaic_classical_vocabulary", "literary_vocabulary"
    if re.search(r"\b(?:rhetoric|anaphora|epistrophe|chiasmus|antithesis|syllogism|ethos|pathos|logos|apostrophe|zeugma|litotes|hyperbole|oxymoron|paradox|enthymeme|oratory)\b", txt, re.I):
        return "rhetoric", "terminology"
    if re.search(r"\b(?:metaphor|simile|personification|alliteration|assonance|consonance|onomatopoeia|metonymy|synecdoche|irony|allegory|symbolism|imagery|allusion|foreshadowing|motif|juxtaposition)\b", txt, re.I):
        return "literary_devices", "terminology"
    if re.search(r"\b(?:poetry|poem|stanza|sonnet|haiku|iamb|trochee|meter|metre|rhyme|enjambment|caesura|couplet|verse|ballad|elegy|ode|epic|prosody|scansion)\b", txt, re.I):
        return "poetry", "terminology"
    if re.search(r"\b(?:drama|tragedy|comedy|soliloquy|monologue|dialogue|catharsis|hamartia|protagonist|antagonist|stage|act|scene|farce|melodrama|playwright|chorus|dramaturgy)\b", txt, re.I):
        return "drama", "terminology"
    if re.search(r"\b(?:narrat|point of view|omniscient|unreliable narrator|flashback|in medias res|stream of consciousness|framing|plot|climax|denouement|epiphany|exposition)\b", txt, re.I):
        return "narrative_techniques", "terminology"
    if re.search(r"\b(?:genre|bildungsroman|gothic|picaresque|satire|pastoral|dystopia|utopia|noir|science fiction|fantasy|tragicomedy|epistolary)\b", txt, re.I):
        return "literary_genres", "terminology"
    if re.search(r"\b(?:prose|novel|novella|short story|essay|memoir|biography|fiction|nonfiction|chapter|paragraph|vignette)\b", txt, re.I):
        return "prose", "terminology"
    return default_sub, "terminology"


def classify_journalism_media(hw: str, defn: str, default_sub: str = "journalism") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:broadcast|television|radio|anchor|teleprompter|simulcast|airtime|podcast|live stream|syndication|network affiliate|transmitter)\b", txt, re.I):
        return "broadcasting"
    if re.search(r"\b(?:publish|imprint|isbn|issn|periodical|hardcover|paperback|galley|proof|manuscript|typeset|royalties|edition|masthead|circulation|printing press)\b", txt, re.I):
        return "publishing"
    if re.search(r"\b(?:edit|copyedit|proofread|redaction|subeditor|fact-check|erratum|corrigendum|stylebook|ap style|cutline|caption|headline)\b", txt, re.I):
        return "editing"
    if re.search(r"\b(?:public relations|pr\b|press release|spokesperson|crisis communication|spin|media kit|press conference|lobbying|publicity|media relations)\b", txt, re.I):
        return "public_relations"
    if re.search(r"\b(?:newsroom|beat|byline|dateline|embargo|scoop|exclusive|off the record|on the record|stringer|correspondent|desk editor|morgue|kill fee|slug)\b", txt, re.I):
        return "newsroom_terminology"
    if re.search(r"\b(?:lead|lede|inverted pyramid|nut graf|op-ed|editorial|feature story|obituary|hard news|soft news|news article|reportage)\b", txt, re.I):
        return "news_writing"
    if re.search(r"\b(?:digital media|multimedia|interactive|paywall|clickbait|podcasting|streaming|blog|vlog|social feed|online news|citizen journalism)\b", txt, re.I):
        return "digital_media"
    if re.search(r"\b(?:media studies|gatekeeping|agenda-setting|framing|echo chamber|propaganda|fourth estate|censorship|media literacy|mass communication)\b", txt, re.I):
        return "media_studies"
    return default_sub


def classify_linguistics(hw: str, defn: str, default_sub: str = "syntax") -> str:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:phonetic|articulation|consonant|vowel|fricative|plosive|nasal|voicing|aspirat|ipa|glottal|labial|alveolar|velar|spectrogram|formant|acoustic)\b", txt, re.I):
        return "phonetics"
    if re.search(r"\b(?:phonolog|phoneme|allophone|syllable|stress|tone|intonation|prosody|phonotactic|minimal pair|assimilation|epenthesis|lenition|umlaut)\b", txt, re.I):
        return "phonology"
    if re.search(r"\b(?:morpholog|morpheme|allomorph|affix|prefix|suffix|infix|circumfix|clitic|inflection|derivation|lemma|lexeme|ablative|accusative|ergative|absolutive|plural|glossing|stem|root)\b", txt, re.I):
        return "morphology"
    if re.search(r"\b(?:pragmatic|deixis|implicature|presupposition|speech act|illocutionary|perlocutionary|politeness|grice|maxim|felicity|performative|context-dependent)\b", txt, re.I):
        return "pragmatics"
    if re.search(r"\b(?:semantic|telicity|entailment|polysemy|homonymy|hyponymy|meronymy|truth condition|compositional|thematic role|quantifier|reference|sense|denotation|connotation)\b", txt, re.I):
        return "semantics"
    if re.search(r"\b(?:sociolinguistic|dialect|idiolect|sociolect|register|diglossia|code-switching|creole|pidgin|prestige|vernacular|slang|language contact|isogloss)\b", txt, re.I):
        return "sociolinguistics"
    if re.search(r"\b(?:discourse|conversation analysis|turn-taking|cohesion|coherence|anaphora|cataphora|topic-comment|information structure|narrative discourse|text linguistics)\b", txt, re.I):
        return "discourse_analysis"
    if re.search(r"\b(?:psycholinguistic|language acquisition|aphasia|mental lexicon|priming|garden-path|parsing|speech production|bilingualism|neurolinguistics|broca|wernicke)\b", txt, re.I):
        return "psycholinguistics"
    if re.search(r"\b(?:syntax|syntactic|phrase structure|constituent|clause|sentence|grammar|case|agreement|binding|movement|c-command|head-initial|valence|transitivity|subjunctive)\b", txt, re.I):
        return "syntax"
    return default_sub


def classify_academic_english(hw: str, defn: str, default_sub: str = "academic_vocabulary") -> tuple[str, str]:
    txt = f"{hw} {defn}"
    if re.search(r"\b(?:citation|bibliography|footnote|endnote|apa|mla|chicago style|doi|et al|ibid|op cit|plagiarism|paraphrase|reference list|referencing|peer review)\b", txt, re.I):
        return "citation_referencing", "terminology"
    if re.search(r"\b(?:research data|metadata|dataset|hypothesis|methodology|empirical|qualitative|quantitative|longitudinal|cohort|sampling|control group|p-value|reproducib|falsifiab|triangulation|ethnograph|case study|casrai|rdm)\b", txt, re.I):
        return "research_methodology", "terminology"
    if re.search(r"\b(?:abstract|preprint|poster|conference|symposium|colloquium|monograph|journal|manuscript|dissertation|thesis|scientific communication|publication)\b", txt, re.I):
        return "scientific_communication", "terminology"
    if re.search(r"\b(?:argument|premise|syllogism|fallacy|deductive|inductive|counterargument|rebuttal|claim|warrant|rhetorical|persuasion|logic)\b", txt, re.I):
        return "argumentation", "academic_vocabulary"
    if re.search(r"\b(?:critical|critique|evaluate|synthesis|interpret|assumption|bias|inference|implication|scrutiny|analytical)\b", txt, re.I):
        return "critical_analysis", "academic_vocabulary"
    if re.search(r"\b(?:essay|prose|coherence|transition|thesis statement|topic sentence|paraphrasing|summarizing|academic writing|hedging)\b", txt, re.I):
        return "academic_writing", "academic_vocabulary"
    return default_sub, "academic_vocabulary"


# ---------------------------------------------------------------------------
# Read-only reference loaders (Core 6C, Pilot 6D.2, OEWN, Kaikki-VI)
# ---------------------------------------------------------------------------

def load_core_and_pilot_index() -> dict[str, Any]:
    sm_path = CORE_6C_PKG_DIR / "shard-manifest.json"
    sm = json.loads(sm_path.read_text(encoding="utf-8"))

    core_by_pos: dict[tuple[str, str], dict[str, Any]] = {}
    core_by_hw: dict[str, list[dict[str, Any]]] = defaultdict(list)
    public_vi_lookup: dict[str, str] = {}
    core_entries = 0
    core_senses = 0

    for sh in sm["entryShards"]:
        raw = gzip.decompress((CORE_6C_PKG_DIR / sh["relativePath"]).read_bytes()).decode("utf-8")
        for line in raw.splitlines():
            if not line.strip():
                continue
            entry = json.loads(line)
            if entry.get("recordType") == "attribution_meta":
                continue
            core_entries += 1
            nh = entry["normalizedHeadword"]
            pos = entry.get("partOfSpeech") or "other"
            senses_summary = []
            for s in entry.get("senses", []):
                core_senses += 1
                d_en = s.get("definitionEn") or ""
                senses_summary.append({"id": s.get("id"), "definitionEn": d_en})
                for vg in s.get("vietnameseMeanings", []):
                    if vg.get("sourceRepo") in {"thichhoc-dict", "koreader-en-vi", "englishcue"}:
                        txt = clean_text(vg.get("text"))
                        if txt and nh not in public_vi_lookup:
                            public_vi_lookup[nh] = txt
            rec = {
                "entryId": entry["id"],
                "normalizedHeadword": nh,
                "partOfSpeech": pos,
                "senses": senses_summary,
            }
            core_by_pos[(nh, pos)] = rec
            core_by_hw[nh].append(rec)

    pilot_by_pos: dict[tuple[str, str], dict[str, Any]] = {}
    pilot_entries = 0
    pilot_senses = 0
    if PILOT_STAGING_ENTRIES.exists():
        with PILOT_STAGING_ENTRIES.open(encoding="utf-8") as f:
            for line in f:
                if not line.strip():
                    continue
                e = json.loads(line)
                pilot_entries += 1
                pilot_senses += len(e.get("senses", []))
                nh = e["normalizedHeadword"]
                pos = e.get("partOfSpeech") or "other"
                pilot_by_pos[(nh, pos)] = {
                    "entryId": e["id"],
                    "senses": [
                        {
                            "id": s["id"],
                            "domainId": s["domainMeta"]["domainId"],
                            "subdomain": s["domainMeta"]["subdomain"],
                            "definitionEn": s["definitionEn"],
                        }
                        for s in e.get("senses", [])
                    ],
                }

    return {
        "coreDatasetVersion": sm["datasetVersion"],
        "coreEntriesTotal": core_entries,
        "coreSensesTotal": core_senses,
        "coreByPos": core_by_pos,
        "coreByHw": core_by_hw,
        "publicViLookup": public_vi_lookup,
        "pilotEntriesTotal": pilot_entries,
        "pilotSensesTotal": pilot_senses,
        "pilotByPos": pilot_by_pos,
    }


def load_kaikki_vi_compact_index() -> tuple[dict[tuple[str, str], list[str]], dict[str, list[str]], int]:
    idx_path = RAW_DIR / "shared" / "kaikki_vi_en.jsonl.gz"
    by_pos: dict[tuple[str, str], list[str]] = defaultdict(list)
    by_hw: dict[str, list[str]] = defaultdict(list)
    count = 0
    if not idx_path.exists():
        return by_pos, by_hw, 0
    with gzip.open(idx_path, "rt", encoding="utf-8") as f:
        for line in f:
            o = json.loads(line)
            count += 1
            nh = o["w"]
            pos = o["p"]
            for g in o["g"]:
                if g not in by_pos[(nh, pos)]:
                    by_pos[(nh, pos)].append(g)
                if g not in by_hw[nh]:
                    by_hw[nh].append(g)
    return by_pos, by_hw, count


def load_oewn_word_index() -> dict[str, list[dict[str, Any]]]:
    by_word: dict[str, list[dict[str, Any]]] = defaultdict(list)
    if not OEWN_SYNSETS_PATH.exists():
        return by_word
    with OEWN_SYNSETS_PATH.open(encoding="utf-8") as f:
        for line in f:
            if not line.strip():
                continue
            o = json.loads(line)
            pos = POS_MAP.get(str(o.get("partOfSpeech", "")).lower(), "noun")
            defs = [clean_definition(d) for d in (o.get("definitions") or []) if clean_definition(d)]
            if not defs:
                continue
            exs = [clean_text(e) for e in (o.get("examples") or []) if isinstance(e, str) and 15 <= len(clean_text(e)) <= 260]
            members = o.get("members") or []
            for m in members:
                mc = clean_text(m)
                if not mc:
                    continue
                syns = [clean_text(x) for x in members if clean_text(x).lower() != mc.lower()][:6]
                by_word[mc.lower()].append(
                    {
                        "synsetId": o.get("synsetId"),
                        "headword": mc,
                        "partOfSpeech": pos,
                        "definitionEn": defs[0],
                        "examples": exs[:2],
                        "synonyms": syns,
                    }
                )
    return by_word


# ---------------------------------------------------------------------------
# Deduplication, Bilingual EN-VI & Staging Emission
# ---------------------------------------------------------------------------

def deduplicate_and_stage(
    parsed_records: list[dict[str, Any]],
    ref_idx: dict[str, Any],
    vi_by_pos: dict[tuple[str, str], list[str]],
    vi_by_hw: dict[str, list[str]],
    vi_wikidata: dict[str, str],
    existing_crosswave_senses: dict[tuple[str, str], list[dict[str, Any]]] | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], dict[str, Any]]:
    grouped: dict[tuple[str, str], list[dict[str, Any]]] = defaultdict(list)
    for r in parsed_records:
        for sr in r.get("sourceRefsPre", [{"sourceRepo": r["sourceRepo"]}]):
            if PROHIBITED_SOURCE_RE.search(str(sr.get("sourceRepo", ""))):
                raise RuntimeError(f"Prohibited CONDITIONAL/HOLD source leaked into staging: {sr}")
        nh = normalize_headword(r["headword"])
        grouped[(nh, r["partOfSpeech"])].append(r)

    staged_entries: list[dict[str, Any]] = []
    staged_inflections: list[dict[str, Any]] = []
    seen_infl_keys: set[tuple[str, str, str]] = set()
    stats: Counter[str] = Counter()
    domain_counts: Counter[str] = Counter()
    subdomain_counts: Counter[str] = Counter()
    vi_sources: Counter[str] = Counter()

    for (nh, pos), items in sorted(grouped.items()):
        merged_senses_raw: list[dict[str, Any]] = []
        for it in items:
            it_tokens = tokenize(it["definitionEn"])
            it_cmp = normalize_cmp(it["definitionEn"])
            matched = None
            for ms in merged_senses_raw:
                if (
                    ms["domainMeta"]["domainId"] == it["domainMeta"]["domainId"]
                    and ms["domainMeta"]["subdomain"] == it["domainMeta"]["subdomain"]
                ):
                    ms_cmp = normalize_cmp(ms["definitionEn"])
                    if it_cmp == ms_cmp or jaccard(it_tokens, tokenize(ms["definitionEn"])) >= 0.72:
                        matched = ms
                        break
            sr_obj = {
                "sourceRepo": it["sourceRepo"],
                "sourceRecordId": it["sourceRecordId"],
                "license": it["license"],
                "originalPartOfSpeech": it["originalPartOfSpeech"],
                "legalHoldStatus": "cc_by_sa_4_0_compatible",
                "sourceMethod": "wiktionary" if "kaikki" in it["sourceRepo"] else "other",
                "llmConfidence": None,
                "flags": [
                    f"domain:{it['domainMeta']['domainId']}",
                    f"subdomain:{it['domainMeta']['subdomain']}",
                    *(it.get("extraFlags") or []),
                ],
                "sourceIds": {"url": it["sourceUrl"]},
            }
            if matched:
                matched["sourceRefs"].append(sr_obj)
                matched["examples"].extend(it.get("examples", []))
                matched["aliases"].extend(it.get("aliases", []))
                matched["related"].extend(it.get("related", []))
                matched["synonyms"].extend(it.get("synonyms", []))
                matched["antonyms"].extend(it.get("antonyms", []))
                matched["viTranslations"].extend(it.get("viTranslations", []))
                stats["intraWaveMergedSenses"] += 1
            else:
                merged_senses_raw.append(
                    {
                        **it,
                        "examples": list(it.get("examples", [])),
                        "aliases": list(it.get("aliases", [])),
                        "related": list(it.get("related", [])),
                        "synonyms": list(it.get("synonyms", [])),
                        "antonyms": list(it.get("antonyms", [])),
                        "viTranslations": list(it.get("viTranslations", [])),
                        "sourceRefs": [sr_obj],
                    }
                )

        # Layer 1 & 2 resolution against Core 6C and Pilot 6D.2
        core_exact = ref_idx["coreByPos"].get((nh, pos))
        core_any = ref_idx["coreByHw"].get(nh, [])
        pilot_exact = ref_idx["pilotByPos"].get((nh, pos))

        if core_exact and pilot_exact:
            res_mode = "append_domain_sense_preserving_core_and_pilot"
            target_core_id = core_exact["entryId"]
            stats["matchedCoreAndPilotExactPos"] += 1
        elif core_exact:
            res_mode = "append_domain_sense_to_existing_core"
            target_core_id = core_exact["entryId"]
            stats["matchedExistingCoreExactPos"] += 1
        elif core_any:
            res_mode = "create_new_pos_entry_preserve_core"
            target_core_id = core_any[0]["entryId"]
            stats["matchedExistingCoreDifferentPos"] += 1
        elif pilot_exact:
            res_mode = "append_domain_sense_preserving_pilot"
            target_core_id = None
            stats["matchedPilotExactPosOnly"] += 1
        else:
            res_mode = "create_new_entry"
            target_core_id = None
            stats["brandNewHeadwords"] += 1

        canonical_senses: list[dict[str, Any]] = []
        all_aliases: list[str] = []
        all_ipas: list[str] = []
        all_source_refs: list[dict[str, Any]] = []

        for s_raw in merged_senses_raw:
            all_aliases.extend(s_raw["aliases"])
            if s_raw.get("ipa") and s_raw["ipa"] not in all_ipas:
                all_ipas.append(s_raw["ipa"])
            all_source_refs.extend(s_raw["sourceRefs"])

            dm = s_raw["domainMeta"]
            # Layer 3 sense-level overlap vs Core 6C, Pilot 6D.2, and earlier Waves
            overlap_action = "append_new_sense"
            s_toks = tokenize(s_raw["definitionEn"])
            s_cmp = normalize_cmp(s_raw["definitionEn"])

            if existing_crosswave_senses and (nh, pos) in existing_crosswave_senses:
                for prev in existing_crosswave_senses[(nh, pos)]:
                    if prev["domainId"] == dm["domainId"] and prev["subdomain"] == dm["subdomain"]:
                        pcmp = normalize_cmp(prev["definitionEn"])
                        if pcmp == s_cmp or jaccard(s_toks, tokenize(pcmp)) >= 0.72:
                            overlap_action = f"merge_provenance_onto_6d3:{prev['id']}"
                            stats["crossWaveDuplicateMerged"] += 1
                            break

            if overlap_action == "append_new_sense" and pilot_exact:
                for ps in pilot_exact["senses"]:
                    if ps["domainId"] == dm["domainId"]:
                        pcmp = normalize_cmp(ps["definitionEn"])
                        if pcmp == s_cmp or jaccard(s_toks, tokenize(pcmp)) >= 0.72:
                            overlap_action = f"merge_provenance_onto_pilot:{ps['id']}"
                            stats["sensesMergedWithPilot"] += 1
                            break

            if overlap_action == "append_new_sense" and core_exact:
                for cs in core_exact["senses"]:
                    ccmp = normalize_cmp(cs["definitionEn"])
                    if ccmp and (ccmp == s_cmp or jaccard(s_toks, tokenize(ccmp)) >= 0.78):
                        overlap_action = f"merge_provenance_onto_core:{cs['id']}"
                        stats["sensesMergedProvenanceWithCore"] += 1
                        break

            if overlap_action == "append_new_sense":
                stats["sensesAppendedNew"] += 1

            # Bilingual EN->VI enrichment (Public-Compatible, zero generic pollution on polysemous words)
            vi_meanings: list[dict[str, Any]] = []
            # 1) Direct Kaikki-EN sense translation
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
            # 2) Wikidata CC0 Vietnamese label if domain-matched
            if not vi_meanings and nh in vi_wikidata:
                vt = vi_wikidata[nh]
                vi_meanings.append(
                    {
                        "text": vt,
                        "rawText": vt,
                        "sourceRepo": "wikidata-cc0-labels",
                        "sourceRecordId": f"wikidata:{nh}",
                        "trustTier": 2,
                        "isPrimary": True,
                        "isSelfEchoMeaning": False,
                    }
                )
            # 3) Kaikki-VI domain-marked glosses, or single-gloss for brand-new headwords only
            if not vi_meanings:
                cand_vi = vi_by_pos.get((nh, pos)) or vi_by_hw.get(nh) or []
                domain_marked = [v for v in cand_vi if VI_DOMAIN_MARKER_RE.search(v)]
                chosen = domain_marked[:2] if domain_marked else (cand_vi[:1] if (not core_exact and len(cand_vi) <= 2) else [])
                for vt in chosen:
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
            # 4) Public Core 6C VI fallback ONLY for brand-new domain headwords not in Core at all
            if not vi_meanings and nh in ref_idx["publicViLookup"] and not core_exact and not core_any:
                vt = ref_idx["publicViLookup"][nh]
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
                vi_sources[vi_meanings[0]["sourceRepo"]] += 1
                stats["sensesWithViTranslation"] += 1
            else:
                primary_vi = ""
                is_pending_vi = True
                vi_sources["pending"] += 1
                stats["sensesPendingViTranslation"] += 1

            if s_raw["examples"]:
                stats["sensesWithExamples"] += 1

            sem_rel: dict[str, list[str]] = {}
            syns = list(dict.fromkeys(s_raw["synonyms"]))[:8]
            ants = list(dict.fromkeys(s_raw["antonyms"]))[:6]
            rels = list(dict.fromkeys(s_raw["related"]))[:8]
            if syns:
                sem_rel["synonyms"] = syns
            if ants:
                sem_rel["antonyms"] = ants
            if rels:
                sem_rel["related"] = rels
            if sem_rel:
                stats["sensesWithSemanticRelations"] += 1

            domain_counts[dm["domainId"]] += 1
            subdomain_counts[f"{dm['domainId']}:{dm['subdomain']}"] += 1

            labels = [f"Chuyên ngành · {dm['domainLabelVi']} · {dm['subdomainLabelVi']}"]
            for jl in s_raw.get("jurisdictionLabels") or []:
                if jl not in labels:
                    labels.append(jl)

            sense_id = stable_id("6d3_sense", f"{nh}|{pos}|{dm['domainId']}|{dm['subdomain']}|{s_raw['definitionEn'][:60]}")
            canonical_senses.append(
                {
                    "id": sense_id,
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
                            "sourceMethod": sr["sourceMethod"],
                            "llmConfidence": None,
                        }
                        for sr in s_raw["sourceRefs"]
                    ],
                    "sourceRefs": s_raw["sourceRefs"],
                    "qualityFlags": ["phase_6d3_multidomain", f"domain_{dm['domainId']}", *(s_raw.get("extraFlags") or [])],
                    "isSelfEchoMeaning": False,
                    "isIsolatedOutlier": False,
                    "isSupplemental": True,
                    "labels": labels,
                    "domainMeta": dm,
                    **({"semanticRelations": sem_rel} if sem_rel else {}),
                    "_coreOverlapAction": overlap_action,
                }
            )

        display_forms = list(dict.fromkeys(it["headword"] for it in items))[:6]
        unique_aliases = list(dict.fromkeys(a for a in all_aliases if a and a.lower() != nh and len(a) >= 2))[:10]
        entry_id = stable_id("6d3_entry", f"{nh}|{pos}")
        staged_entries.append(
            {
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
                        "sourceRepos": [items[0]["sourceRepo"]],
                        "sourceRecordIds": [entry_id],
                        "isSyntheticG2P": False,
                    }
                    for ipa in all_ipas[:2]
                ],
                "sourceRefs": all_source_refs,
                "qualityFlags": ["phase_6d3_multidomain"],
                "legalHoldStatuses": ["cc_by_sa_4_0_compatible"],
                "containsUnresolvedProvenance": False,
                "freqTier": None,
                "freq": None,
                "license": "CC BY-SA 4.0 / CC BY 4.0 / CC0 1.0 / Public Domain",
                "_coreMatchResolution": res_mode,
                "_targetExistingCoreEntryId": target_core_id,
            }
        )

        for al in unique_aliases:
            al_norm = normalize_headword(al)
            ikey = (al_norm, nh, pos)
            if al_norm and ikey not in seen_infl_keys:
                seen_infl_keys.add(ikey)
                staged_inflections.append(
                    {
                        "id": stable_id("6d3_infl", f"{al_norm}|{nh}|{pos}"),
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
                        "qualityFlags": ["phase_6d3_multidomain"],
                        "legalHoldStatus": "cc_by_sa_4_0_compatible",
                    }
                )

    summary = {
        "stagedEntries": len(staged_entries),
        "uniqueHeadwords": len({e["normalizedHeadword"] for e in staged_entries}),
        "stagedSenses": sum(len(e["senses"]) for e in staged_entries),
        "stagedInflections": len(staged_inflections),
        "domainCounts": dict(sorted(domain_counts.items())),
        "subdomainCounts": dict(sorted(subdomain_counts.items())),
        "resolutionStats": dict(stats),
        "vietnameseTranslationSources": dict(vi_sources),
    }
    return staged_entries, staged_inflections, summary
