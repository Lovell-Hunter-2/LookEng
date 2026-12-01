import a2Scripts from './a2.json';
import a2PlusScripts from './a2plus.json';
import b1Scripts from './b1.json';
import b2Scripts from './b2.json';
import c1Scripts from './c1.json';

export type ShadowingScriptLevel = 'A2' | 'A2+' | 'B1' | 'B2' | 'C1';

export type ShadowingCategory =
  | 'Everyday English'
  | 'Work & Study'
  | 'Travel & Situations'
  | 'Stories & Narration'
  | 'Opinions & Speaking';

export type ShadowingAccent = 'us' | 'uk';

export interface ShadowingSegment {
  id: string;
  en: string;
  vi: string;
  enUk?: string;
  focusNote?: string;
}

export interface ShadowingKeyVocab {
  word: string;
  ipa: string;
  pos: string;
  vi: string;
}

export interface ShadowingAudioAssets {
  uk: string | null;
  us: string | null;
}

export interface ShadowingScript {
  id: string;
  level: ShadowingScriptLevel;
  category: ShadowingCategory;
  topic: string;
  title: string;
  titleVi: string;
  summary: string;
  purpose: string;
  durationSec: number;
  durationLabel: string;
  audio: ShadowingAudioAssets;
  segments: ShadowingSegment[];
  keyVocab: ShadowingKeyVocab[];
}

export const SHADOWING_SCRIPT_LEVELS: ShadowingScriptLevel[] = [
  'A2',
  'A2+',
  'B1',
  'B2',
  'C1',
];

export const SHADOWING_CATEGORIES: ShadowingCategory[] = [
  'Everyday English',
  'Work & Study',
  'Travel & Situations',
  'Stories & Narration',
  'Opinions & Speaking',
];

export const SHADOWING_CATEGORY_VI_MAP: Record<ShadowingCategory, string> = {
  'Everyday English': 'Giao tiếp đời thường',
  'Work & Study': 'Công việc & học tập',
  'Travel & Situations': 'Du lịch & tình huống',
  'Stories & Narration': 'Kể chuyện & tường thuật',
  'Opinions & Speaking': 'Quan điểm & trình bày',
};

export const SHADOWING_SCRIPTS: ShadowingScript[] = [
  ...(a2Scripts as ShadowingScript[]),
  ...(a2PlusScripts as ShadowingScript[]),
  ...(b1Scripts as ShadowingScript[]),
  ...(b2Scripts as ShadowingScript[]),
  ...(c1Scripts as ShadowingScript[]),
];

export interface ShadowingLibraryStats {
  totalScripts: number;
  byLevel: Record<ShadowingScriptLevel, number>;
  byCategory: Record<ShadowingCategory, number>;
  staticAudioCount: {
    uk: number;
    us: number;
  };
}

export function getShadowingLibraryStats(): ShadowingLibraryStats {
  const byLevel: Record<ShadowingScriptLevel, number> = {
    A2: 0,
    'A2+': 0,
    B1: 0,
    B2: 0,
    C1: 0,
  };
  const byCategory: Record<ShadowingCategory, number> = {
    'Everyday English': 0,
    'Work & Study': 0,
    'Travel & Situations': 0,
    'Stories & Narration': 0,
    'Opinions & Speaking': 0,
  };

  let ukAudioCount = 0;
  let usAudioCount = 0;

  for (const script of SHADOWING_SCRIPTS) {
    byLevel[script.level] += 1;
    byCategory[script.category] += 1;
    if (script.audio.uk) ukAudioCount += 1;
    if (script.audio.us) usAudioCount += 1;
  }

  return {
    totalScripts: SHADOWING_SCRIPTS.length,
    byLevel,
    byCategory,
    staticAudioCount: {
      uk: ukAudioCount,
      us: usAudioCount,
    },
  };
}
