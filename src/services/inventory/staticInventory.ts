import { getKnowledgeLibraryOverview } from '../../data';
import type { KnowledgeLibraryOverview } from '../../types';

export interface DictionaryPackInventoryItem {
  packId: string;
  displayName: string;
  packKind: string;
  license: string;
  entryCount: number;
  senseCount: number;
  inflectionCount: number;
  shardCount: number;
  compressedSizeBytes: number;
  uncompressedSizeBytes: number;
  sha256: string;
}

export interface DictionaryDomainInventoryItem {
  domainId: string;
  labelVi: string;
  senseCount: number;
}

export interface DictionarySourceInventoryItem {
  name: string;
  repo: string;
  url: string;
  license: string;
}

export interface DictionaryInventorySnapshot {
  datasetVersion: string;
  packVersion: string;
  license: string;
  shardManifestSha256: string;
  packsManifestSha256: string;
  publicEntries: number;
  publicSenses: number;
  publicInflections: number;
  entryShardsCount: number;
  inflectionShardsCount: number;
  prefixShardsTotal: number;
  packShardsTotal: number;
  totalCompressedBytes: number;
  totalUncompressedBytes: number;
  integratedCoreInput: {
    entries: number;
    senses: number;
    inflections: number;
    domainSenses: number;
  };
  heldBackSummary: {
    totalEntriesExcluded: number;
    totalInflectionsExcluded: number;
    leakedHeldOrProhibitedCount: number;
    reasons: Array<{ source: string; entries: number; reason: string }>;
    otherExcludedSources: string[];
  };
  publicDomainSensesTotal: number;
  translationStatusCounts: {
    SOURCE_VERIFIED: number;
    MODEL_TRANSLATED: number;
    HUMAN_REVIEW_REQUIRED: number;
    PENDING: number;
  };
  domains: DictionaryDomainInventoryItem[];
  packs: DictionaryPackInventoryItem[];
  sources: DictionarySourceInventoryItem[];
}

export const DICTIONARY_INVENTORY_SNAPSHOT: DictionaryInventorySnapshot = {
  datasetVersion: '6D6.1.0-public-domain-integrated',
  packVersion: '6D6.1.0',
  license: 'CC BY-SA 4.0',
  shardManifestSha256: '0ea3af60963982aa942fc1c23cd1850aac82a3be86771e74bca3832c708c98cd',
  packsManifestSha256: '7425e545e778ee4ff02648ca64dbd69b5363b583ed0e9835de57e16e9b5029fe',
  publicEntries: 214730,
  publicSenses: 358074,
  publicInflections: 223795,
  entryShardsCount: 169,
  inflectionShardsCount: 134,
  prefixShardsTotal: 303,
  packShardsTotal: 333,
  totalCompressedBytes: 79772243,
  totalUncompressedBytes: 994840064,
  integratedCoreInput: {
    entries: 272134,
    senses: 525286,
    inflections: 223879,
    domainSenses: 26319,
  },
  heldBackSummary: {
    totalEntriesExcluded: 57404,
    totalInflectionsExcluded: 84,
    leakedHeldOrProhibitedCount: 0,
    reasons: [
      {
        source: 'skypediacode-en-vi',
        entries: 57321,
        reason: 'Tách riêng (private_personal_use_only / hold_unresolved_license) — không phân phối công khai.',
      },
      {
        source: 'leipzig-glossing-rules',
        entries: 83,
        reason: 'Chưa xác minh quyền tái phân phối công khai — giữ lại nội bộ.',
      },
    ],
    otherExcludedSources: [
      'microsoft',
      'microsoft-terminology',
      'microsoft-terminology-pilot-ref',
      'sil-glossary',
      'silva-rhetoricae',
      'news-manual',
      'wipo-pearl',
      'fasb-ifrs-taxonomy',
      'oecd-glossary',
    ],
  },
  publicDomainSensesTotal: 26235,
  translationStatusCounts: {
    SOURCE_VERIFIED: 4022,
    MODEL_TRANSLATED: 20709,
    HUMAN_REVIEW_REQUIRED: 1396,
    PENDING: 108,
  },
  domains: [
    { domainId: 'tech_it', labelVi: 'Công nghệ & IT', senseCount: 4792 },
    { domainId: 'journalism_media', labelVi: 'Báo chí & Truyền thông', senseCount: 3671 },
    { domainId: 'finance_banking', labelVi: 'Tài chính & Ngân hàng', senseCount: 3459 },
    { domainId: 'linguistics', labelVi: 'Ngôn ngữ học', senseCount: 3239 },
    { domainId: 'academic_english', labelVi: 'Tiếng Anh học thuật', senseCount: 2612 },
    { domainId: 'business_econ', labelVi: 'Kinh doanh & Kinh tế', senseCount: 2525 },
    { domainId: 'law', labelVi: 'Luật pháp', senseCount: 2212 },
    { domainId: 'literature', labelVi: 'Văn học', senseCount: 2018 },
    { domainId: 'marketing_ecom', labelVi: 'Marketing & Thương mại ĐT', senseCount: 1207 },
    { domainId: 'science_edu', labelVi: 'Khoa học & Giáo dục', senseCount: 500 },
  ],
  packs: [
    {
      packId: 'core-single-word',
      displayName: 'Từ điển cốt lõi Anh–Việt (Từ đơn)',
      packKind: 'base_segment',
      license: 'CC BY-SA 4.0',
      entryCount: 116908,
      senseCount: 237663,
      inflectionCount: 140153,
      shardCount: 190,
      compressedSizeBytes: 50737629,
      uncompressedSizeBytes: 636171020,
      sha256: '63ae4a5f792717d104a4305109757a714b600da5c6c6b2acd415181f068bc0e8',
    },
    {
      packId: 'phrasal-verbs-open',
      displayName: 'Cụm động từ mở rộng (EnglishCue & Quy tắc)',
      packKind: 'base_segment',
      license: 'CC BY 4.0 / CC BY-SA 4.0',
      entryCount: 2234,
      senseCount: 5947,
      inflectionCount: 7316,
      shardCount: 6,
      compressedSizeBytes: 1240056,
      uncompressedSizeBytes: 16941822,
      sha256: '4fbcd3050b9596ea8230105445bc0197c19714b486556d8a2b7a86e6e4233179',
    },
    {
      packId: 'expressions-koreader',
      displayName: 'Cụm giao tiếp, Tục ngữ, Tiếng lóng & Chủ đề',
      packKind: 'base_segment',
      license: 'CC BY-SA 4.0',
      entryCount: 1182,
      senseCount: 1230,
      inflectionCount: 403,
      shardCount: 2,
      compressedSizeBytes: 243465,
      uncompressedSizeBytes: 3098765,
      sha256: '660a5058993801fb24f567ad0f06dcb77f0add42ee421b5d2d77072b09511225',
    },
    {
      packId: 'extended-multiword',
      displayName: 'Từ ghép, Thành ngữ, Collocations & Chuyên ngành đa từ',
      packKind: 'base_segment',
      license: 'CC BY-SA 4.0',
      entryCount: 94406,
      senseCount: 113234,
      inflectionCount: 75923,
      shardCount: 135,
      compressedSizeBytes: 27551093,
      uncompressedSizeBytes: 338628457,
      sha256: '5e636a324f502bea2869834ab00b20a27a93d339d744332d16892a830652f139',
    },
    {
      packId: 'full-offline-dictionary',
      displayName: 'Toàn bộ từ điển offline Anh–Việt',
      packKind: 'full_bundle',
      license: 'CC BY-SA 4.0',
      entryCount: 214730,
      senseCount: 358074,
      inflectionCount: 223795,
      shardCount: 333,
      compressedSizeBytes: 79772243,
      uncompressedSizeBytes: 994840064,
      sha256: 'fc3d5f3137502d0b2bbeef34ce01de42fe77a3e262d2a4935033e49beea038a1',
    },
  ],
  sources: [
    { name: 'Thichhoc Dictionary', repo: 'thichhoc-dict', url: 'https://github.com/thichhoc-org/thichhoc-dict', license: 'CC BY-SA 4.0' },
    { name: 'KOReader English–Vietnamese', repo: 'koreader-en-vi', url: 'https://github.com/DanielGregorini/koreader-dicts', license: 'CC BY-SA 4.0' },
    { name: 'EnglishCue Datasets (CC BY 4.0)', repo: 'englishcue', url: 'https://englishcue.app/datasets', license: 'CC BY 4.0' },
    { name: 'Open English WordNet 2025+', repo: 'open-english-wordnet', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'SlangLane Summary Dataset', repo: 'slanglane', url: 'https://slanglane.com/data', license: 'CC BY 4.0' },
    { name: 'CFTC Glossary', repo: 'cftc-glossary', url: 'https://www.cftc.gov/LearnAndProtect/AdvisoriesAndArticles/CFTCGlossary/index.htm', license: 'US Government Public Domain' },
    { name: 'CNCF Cloud Native Glossary', repo: 'cncf-glossary', url: 'https://glossary.cncf.io/', license: 'CC BY 4.0' },
    { name: 'CNCF Glossary (Vietnamese)', repo: 'cncf-glossary-vi', url: 'https://glossary.cncf.io/vi/', license: 'CC BY 4.0' },
    { name: 'CODATA CASRAI RDM Terminology', repo: 'codata-casrai-rdm', url: 'https://codata.org', license: 'CC BY 4.0 / CC0 1.0' },
    { name: 'EuroVoc (Economics & Finance)', repo: 'eurovoc-econ-biz-fin', url: 'http://eurovoc.europa.eu', license: 'CC BY 4.0' },
    { name: 'EuroVoc (Media & Academic)', repo: 'eurovoc-media-academic', url: 'http://eurovoc.europa.eu', license: 'CC BY 4.0' },
    { name: 'EuroVoc (Marketing & Law)', repo: 'eurovoc-mkt-law', url: 'http://eurovoc.europa.eu', license: 'CC BY 4.0' },
    { name: 'Google Machine Learning Glossary', repo: 'google-ml-glossary', url: 'https://developers.google.com/machine-learning/glossary', license: 'CC BY 4.0' },
    { name: 'IUPAC Gold Book', repo: 'iupac-goldbook-skos', url: 'https://goldbook.iupac.org/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Academic)', repo: 'kaikki-en-academic', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Business & Econ)', repo: 'kaikki-en-business-econ', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Finance & Banking)', repo: 'kaikki-en-finance-banking', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Journalism & Media)', repo: 'kaikki-en-journalism-media', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Law)', repo: 'kaikki-en-law', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Linguistics)', repo: 'kaikki-en-linguistics', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Literature)', repo: 'kaikki-en-literature', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Marketing & E-commerce)', repo: 'kaikki-en-marketing-ecom', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Science & Education)', repo: 'kaikki-en-science-edu', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Tech & IT)', repo: 'kaikki-en-tech-it', url: 'https://kaikki.org/dictionary/English/', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Kaikki (Vietnamese)', repo: 'kaikki-vi-wiktionary', url: 'https://kaikki.org/dictionary/Vietnamese/', license: 'CC BY-SA 4.0' },
    { name: 'Kubernetes Glossary (Vietnamese)', repo: 'kubernetes-glossary-vi', url: 'https://kubernetes.io/vi/docs/reference/glossary/', license: 'CC BY 4.0' },
    { name: 'LookEng Domain EN–VI (Phase 6D.4)', repo: 'lookeng-6d4-context-llm', url: 'https://lookeng.local/domain-bilingual-6d4', license: 'CC BY-SA 4.0' },
    { name: 'MDN Web Docs Glossary', repo: 'mdn-web-docs-glossary', url: 'https://developer.mozilla.org/en-US/docs/Glossary', license: 'CC BY-SA 2.5' },
    { name: 'NIST CSRC Glossary', repo: 'nist-csrc-glossary', url: 'https://csrc.nist.gov/glossary', license: 'Public Domain (U.S. Government / NIST)' },
    { name: 'OEWN 2025 Domain Subset', repo: 'oewn-2025-domain-filtered', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'OEWN 2025 Journalism & Media', repo: 'oewn-2025-journalism-media', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'OEWN 2025 Linguistics', repo: 'oewn-2025-linguistics', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'OEWN 2025 Literary Terms', repo: 'oewn-2025-literary-terms', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'OEWN 2025 Literary Vocabulary', repo: 'oewn-2025-literary-vocab', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'OEWN 2025 Academic Word List Subset', repo: 'oewn-academic-awl-filtered', url: 'https://en-word.net', license: 'CC BY 4.0' },
    { name: 'Schema.org (Marketing)', repo: 'schema-org-marketing', url: 'https://schema.org', license: 'CC BY-SA 3.0' },
    { name: 'Schema.org (Media)', repo: 'schema-org-media', url: 'https://schema.org', license: 'CC BY-SA 3.0' },
    { name: 'SEC Investor.gov Glossary', repo: 'sec-investor-glossary', url: 'https://www.investor.gov/introduction-investing/investing-basics/glossary', license: 'US Government Public Domain' },
    { name: 'U.S. Courts Legal Glossary', repo: 'uscourts-glossary', url: 'https://www.uscourts.gov/glossary', license: 'US Government Public Domain' },
    { name: 'Wikipedia / Wikidata EN–VI', repo: 'wikipedia-wikidata-en-vi', url: 'https://www.wikidata.org', license: 'CC0 1.0 / CC BY-SA 4.0' },
    { name: 'Wiktionary / Wikipedia (Business)', repo: 'wiktionary-wikipedia-business', url: 'https://en.wiktionary.org', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Wikipedia (Linguistics & Literature)', repo: 'wiktionary-wikipedia-ling-lit', url: 'https://en.wiktionary.org', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Wikipedia (Marketing)', repo: 'wiktionary-wikipedia-marketing', url: 'https://en.wiktionary.org', license: 'CC BY-SA 4.0' },
    { name: 'Wiktionary / Wikipedia (Media & Academic)', repo: 'wiktionary-wikipedia-media-acad', url: 'https://en.wiktionary.org', license: 'CC BY-SA 4.0' },
  ],
};

export function getLearningContentInventory(): KnowledgeLibraryOverview & {
  totalItemsAllModules: number;
  totalReadyAllModules: number;
} {
  const overview = getKnowledgeLibraryOverview();
  const totalItemsAllModules = overview.modules.reduce((acc, m) => acc + m.totalItems, 0);
  const totalReadyAllModules = overview.modules.reduce((acc, m) => acc + m.readyItems, 0);
  return {
    ...overview,
    totalItemsAllModules,
    totalReadyAllModules,
  };
}
