import irregularVerbsJson from '../irregularVerbs.json';
import partsOfSpeechJson from '../partsOfSpeech.json';
import pronunciationJson from '../pronunciation.json';
import type {
  IrregularVerb,
  IrregularVerbPattern,
  PronunciationLibraryData,
  ReferenceItem,
} from '../../types';

export const IRREGULAR_VERBS: IrregularVerb[] = [...(irregularVerbsJson as IrregularVerb[])].sort(
  (a, b) => a.v1.localeCompare(b.v1)
);

export const PARTS_OF_SPEECH: ReferenceItem[] = [...(partsOfSpeechJson as ReferenceItem[])].sort(
  (a, b) => a.order - b.order
);

export const PRONUNCIATION_DATA: PronunciationLibraryData =
  pronunciationJson as PronunciationLibraryData;

export function getVocabLibraryStats() {
  const verbPatterns: Record<IrregularVerbPattern, number> = {
    all_same: 0,
    v2_v3_same: 0,
    v1_v3_same: 0,
    all_different: 0,
    variants: 0,
  };
  for (const v of IRREGULAR_VERBS) {
    if (v.patternGroup) {
      verbPatterns[v.patternGroup] += 1;
    }
  }
  return {
    irregularVerbsTotal: IRREGULAR_VERBS.length,
    verbPatterns,
    partsOfSpeechTotal: PARTS_OF_SPEECH.length,
    stressRulesTotal: PRONUNCIATION_DATA.stressRules.length,
    sEsRulesTotal: PRONUNCIATION_DATA.sEsRules.length,
    edRulesTotal: PRONUNCIATION_DATA.edRules.length,
    ipaVowelsTotal: PRONUNCIATION_DATA.ipaChart.vowels.length,
    ipaConsonantsTotal: PRONUNCIATION_DATA.ipaChart.consonants.length,
  };
}
