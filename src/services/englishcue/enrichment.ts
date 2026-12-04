import collocationsRaw from '../../data/englishcue/collocationsByHeadword.json';
import confusedRaw from '../../data/englishcue/confusedWords.json';
import idiomsRaw from '../../data/englishcue/idioms.json';
import phrasalVerbsRaw from '../../data/englishcue/phrasalVerbs.json';
import topicPhrasesRaw from '../../data/englishcue/topicPhrases.json';
import verbFormsRaw from '../../data/englishcue/verbForms.json';
import type {
  EnglishCueConfusedWordGroup,
  EnglishCueHeadwordCollocations,
  EnglishCueLexicalEnrichment,
  EnglishCueVerbFormsInfo,
  StoryLevel,
} from '../../types';

export interface EnglishCuePhrasalSenseRaw {
  id: string;
  level: string;
  type: 'separable' | 'inseparable' | 'intransitive';
  meaning: string;
  synonyms: string[];
  example: string;
}

export interface EnglishCuePhrasalVerbEntry {
  phrasalVerb: string;
  normalizedPhrasalVerb: string;
  baseVerb: string;
  url: string;
  senses: EnglishCuePhrasalSenseRaw[];
}

export interface EnglishCueIdiomSenseRaw {
  id: string;
  level: string;
  register: string;
  topic: string;
  meaning: string;
  example: string;
  similar: string[];
}

export interface EnglishCueIdiomEntry {
  idiom: string;
  normalizedIdiom: string;
  url: string;
  senses: EnglishCueIdiomSenseRaw[];
}

export interface EnglishCueCollocationPhraseEntry {
  collocation: string;
  normalizedCollocation: string;
  headword: string;
  kind: string;
  url: string;
  senses: Array<{
    id: string;
    level: string;
    group: string;
    meaning: string;
    example: string;
  }>;
}

export interface EnglishCueTopicPhraseEntry {
  phrase: string;
  normalizedPhrase: string;
  partOfSpeech: string;
  url: string;
  senses: Array<{
    id: string;
    topic: string;
    level: string;
    partOfSpeech: string;
    meaning: string;
    example: string;
  }>;
}

const PHRASAL_ENTRIES = phrasalVerbsRaw as EnglishCuePhrasalVerbEntry[];
const IDIOM_ENTRIES = idiomsRaw as EnglishCueIdiomEntry[];
const COLLOCATIONS_DATA = collocationsRaw as {
  byHeadword: Record<string, EnglishCueHeadwordCollocations>;
  phrases: EnglishCueCollocationPhraseEntry[];
};
const CONFUSED_DATA = confusedRaw as {
  groups: EnglishCueConfusedWordGroup[];
  wordToGroups: Record<string, string[]>;
};
const VERB_FORMS_MAP = verbFormsRaw as Record<string, EnglishCueVerbFormsInfo>;
const TOPIC_PHRASES = topicPhrasesRaw as EnglishCueTopicPhraseEntry[];

const PHRASAL_BY_NORM = new Map<string, EnglishCuePhrasalVerbEntry>();
for (const pv of PHRASAL_ENTRIES) {
  PHRASAL_BY_NORM.set(pv.normalizedPhrasalVerb, pv);
}

const IDIOM_BY_NORM = new Map<string, EnglishCueIdiomEntry>();
for (const item of IDIOM_ENTRIES) {
  IDIOM_BY_NORM.set(item.normalizedIdiom, item);
}

const COLLOCATION_PHRASE_BY_NORM = new Map<string, EnglishCueCollocationPhraseEntry>();
for (const col of COLLOCATIONS_DATA.phrases) {
  COLLOCATION_PHRASE_BY_NORM.set(col.normalizedCollocation, col);
}

const TOPIC_PHRASE_BY_NORM = new Map<string, EnglishCueTopicPhraseEntry>();
for (const tp of TOPIC_PHRASES) {
  TOPIC_PHRASE_BY_NORM.set(tp.normalizedPhrase, tp);
}

const CONFUSED_GROUP_BY_PAIR = new Map<string, EnglishCueConfusedWordGroup>();
for (const grp of CONFUSED_DATA.groups) {
  CONFUSED_GROUP_BY_PAIR.set(grp.pair, grp);
}

const INFLECTED_TO_VERB_MAP = new Map<string, string>();
for (const [lemma, info] of Object.entries(VERB_FORMS_MAP)) {
  INFLECTED_TO_VERB_MAP.set(lemma, lemma);
  const fields = [info.thirdPerson, info.pastSimple, info.pastParticiple, info.ingForm];
  for (const field of fields) {
    for (const part of field.split(/[/,;]/)) {
      const norm = part.trim().toLowerCase();
      if (norm && !INFLECTED_TO_VERB_MAP.has(norm)) {
        INFLECTED_TO_VERB_MAP.set(norm, lemma);
      }
    }
  }
}

export function normalizeEnglishCueTerm(raw: string): string {
  return (raw || '')
    .normalize('NFC')
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeEnglishCueCefrLevel(level?: string): StoryLevel | undefined {
  const up = (level || '').trim().toUpperCase();
  if (up === 'A2' || up === 'B1' || up === 'B2' || up === 'C1') return up;
  if (up === 'A1') return 'A2';
  return undefined;
}

export function getEnglishCuePhrasalVerbs(): readonly EnglishCuePhrasalVerbEntry[] {
  return PHRASAL_ENTRIES;
}

export function getEnglishCueIdioms(): readonly EnglishCueIdiomEntry[] {
  return IDIOM_ENTRIES;
}

export function getEnglishCueCollocationPhrases(): readonly EnglishCueCollocationPhraseEntry[] {
  return COLLOCATIONS_DATA.phrases;
}

export function getEnglishCueTopicPhrases(): readonly EnglishCueTopicPhraseEntry[] {
  return TOPIC_PHRASES;
}

export function getEnglishCueVerbForms(verbOrInflection: string): EnglishCueVerbFormsInfo | null {
  const norm = normalizeEnglishCueTerm(verbOrInflection);
  if (!norm) return null;
  if (VERB_FORMS_MAP[norm]) return VERB_FORMS_MAP[norm];
  const mappedLemma = INFLECTED_TO_VERB_MAP.get(norm);
  return mappedLemma ? VERB_FORMS_MAP[mappedLemma] ?? null : null;
}

export function getEnglishCueVerbFormArray(verb: string): string[] {
  const info = getEnglishCueVerbForms(verb);
  if (!info) return [];
  const out = new Set<string>([info.verb.toLowerCase()]);
  for (const field of [info.thirdPerson, info.pastSimple, info.pastParticiple, info.ingForm]) {
    for (const part of field.split(/[/,;]/)) {
      const clean = part.trim().toLowerCase();
      if (clean && clean !== '-') out.add(clean);
    }
  }
  return Array.from(out);
}

export function getEnglishCueCollocationsForHeadword(
  word: string
): EnglishCueHeadwordCollocations | null {
  const norm = normalizeEnglishCueTerm(word);
  if (!norm) return null;
  if (COLLOCATIONS_DATA.byHeadword[norm]) {
    return COLLOCATIONS_DATA.byHeadword[norm];
  }
  const lemma = INFLECTED_TO_VERB_MAP.get(norm);
  if (lemma && COLLOCATIONS_DATA.byHeadword[lemma]) {
    return COLLOCATIONS_DATA.byHeadword[lemma];
  }
  return null;
}

export function getEnglishCueConfusedWordsForTerm(word: string): EnglishCueConfusedWordGroup[] {
  const norm = normalizeEnglishCueTerm(word);
  if (!norm) return [];
  const pairs = CONFUSED_DATA.wordToGroups[norm] || [];
  const out: EnglishCueConfusedWordGroup[] = [];
  for (const pair of pairs) {
    const grp = CONFUSED_GROUP_BY_PAIR.get(pair);
    if (grp) out.push(grp);
  }
  return out;
}

export function getEnglishCueSuggestionTerms(): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (term: string) => {
    const norm = normalizeEnglishCueTerm(term);
    if (!norm || seen.has(norm)) return;
    seen.add(norm);
    out.push(norm);
  };
  for (const pv of PHRASAL_ENTRIES) push(pv.phrasalVerb);
  for (const idm of IDIOM_ENTRIES) push(idm.idiom);
  for (const col of COLLOCATIONS_DATA.phrases) push(col.collocation);
  for (const tp of TOPIC_PHRASES) push(tp.phrase);
  return out;
}

export function formatSeparabilityLabelVi(
  type: 'separable' | 'inseparable' | 'intransitive'
): string {
  if (type === 'separable') return 'Tách được (separable)';
  if (type === 'inseparable') return 'Không tách (inseparable)';
  return 'Nội động từ (intransitive)';
}

export function formatRegisterLabelVi(register: string): string {
  const norm = (register || '').trim().toLowerCase();
  if (norm === 'very informal') return 'Rất thân mật';
  if (norm === 'informal') return 'Thân mật / Khẩu ngữ';
  if (norm === 'formal') return 'Trang trọng';
  return 'Trung tính';
}

export function getEnglishCueLexicalEnrichment(
  term: string,
  lemmaHint?: string | null
): EnglishCueLexicalEnrichment | null {
  const norm = normalizeEnglishCueTerm(term);
  const normHint = lemmaHint ? normalizeEnglishCueTerm(lemmaHint) : '';
  if (!norm && !normHint) return null;

  const lookupKey = norm || normHint;
  const pvEntry = PHRASAL_BY_NORM.get(lookupKey);
  const idiomEntry = IDIOM_BY_NORM.get(lookupKey);
  const colPhrase = COLLOCATION_PHRASE_BY_NORM.get(lookupKey);
  const topicPhrase = TOPIC_PHRASE_BY_NORM.get(lookupKey);

  const collocations =
    getEnglishCueCollocationsForHeadword(lookupKey) ??
    (normHint ? getEnglishCueCollocationsForHeadword(normHint) : null);

  const confusedWordGroups = getEnglishCueConfusedWordsForTerm(lookupKey);
  if (confusedWordGroups.length === 0 && normHint) {
    confusedWordGroups.push(...getEnglishCueConfusedWordsForTerm(normHint));
  }

  const verbForms =
    (!lookupKey.includes(' ') ? getEnglishCueVerbForms(lookupKey) : null) ??
    (normHint && !normHint.includes(' ') ? getEnglishCueVerbForms(normHint) : null);

  const separabilityTypes = pvEntry
    ? Array.from(new Set(pvEntry.senses.map((s) => s.type)))
    : undefined;

  const registerLabels = idiomEntry
    ? Array.from(new Set(idiomEntry.senses.map((s) => s.register).filter(Boolean)))
    : undefined;

  const similarExpressions = idiomEntry
    ? Array.from(new Set(idiomEntry.senses.flatMap((s) => s.similar || [])))
    : undefined;

  const topicTags = topicPhrase
    ? topicPhrase.senses.map((s) => ({ topic: s.topic, level: s.level }))
    : idiomEntry
    ? idiomEntry.senses.filter((s) => s.topic).map((s) => ({ topic: s.topic, level: s.level }))
    : undefined;

  const baseVerb =
    pvEntry?.baseVerb ||
    (colPhrase ? normalizeEnglishCueTerm(colPhrase.headword) : undefined);

  const cefrLevel =
    pvEntry?.senses[0]?.level ||
    idiomEntry?.senses[0]?.level ||
    colPhrase?.senses[0]?.level ||
    topicPhrase?.senses[0]?.level ||
    confusedWordGroups[0]?.level ||
    verbForms?.level ||
    undefined;

  const hasAny = Boolean(
    baseVerb ||
      (separabilityTypes && separabilityTypes.length > 0) ||
      (registerLabels && registerLabels.length > 0) ||
      (similarExpressions && similarExpressions.length > 0) ||
      collocations ||
      confusedWordGroups.length > 0 ||
      verbForms ||
      (topicTags && topicTags.length > 0)
  );

  if (!hasAny) return null;

  return {
    ...(baseVerb ? { baseVerb } : {}),
    ...(separabilityTypes?.length ? { separabilityTypes } : {}),
    ...(registerLabels?.length ? { registerLabels } : {}),
    ...(similarExpressions?.length ? { similarExpressions } : {}),
    ...(cefrLevel ? { cefrLevel } : {}),
    ...(collocations ? { collocations } : {}),
    ...(confusedWordGroups.length > 0 ? { confusedWordGroups } : {}),
    ...(verbForms ? { verbForms } : {}),
    ...(topicTags?.length ? { topicTags } : {}),
  };
}
