import { create } from 'zustand';
import {
  DEFAULT_SETTINGS,
  db,
  ensureSettings,
  type AppSettingsRecord,
} from '../services/db';
import { fetchHealth } from '../services/api';
import {
  migrateLegacyVocabularyToUnified,
  type VocabSourceRefInput,
} from '../services/vocabFlow';
import {
  ACTIVITY_UPDATED_EVENT,
  backfillLegacyLearningActivities,
} from '../services/learningActivity';
import type {
  AiProvider,
  DictTab,
  FontSizeMode,
  LocalWordTranslation,
  ServerHealth,
  ThemeMode,
  ToastMessage,
} from '../types';

export interface LookupModalOptions {
  localTranslation?: LocalWordTranslation | null;
  sourceLabel?: string | null;
  sourceRef?: VocabSourceRefInput | null;
}

interface AppState {
  initialized: boolean;
  theme: ThemeMode;
  lastDictTab: DictTab;
  defaultDictTab: DictTab;
  fontSize: FontSizeMode;
  reduceMotion: boolean;
  aiOrder: AiProvider[];
  isOnline: boolean;
  healthOk: boolean;
  health: ServerHealth | null;
  toasts: ToastMessage[];
  activityVersion: number;
  bumpActivityVersion: () => void;
  lookupModalWord: string | null;
  lookupAnchorEl: HTMLElement | null;
  lookupLocalTranslation: LocalWordTranslation | null;
  lookupSourceLabel: string | null;
  lookupSourceRef: VocabSourceRefInput | null;
  dictInputDraft: string;
  translateDraft: string;
  translateDirection: 'en-vi' | 'vi-en';
  pendingTranslateHandoff: {
    text: string;
    direction: 'en-vi' | 'vi-en';
    autoRun: boolean;
  } | null;
  init: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  setOnline: (online: boolean) => void;
  setLastDictTab: (tab: DictTab) => Promise<void>;
  setDictInputDraft: (value: string) => void;
  setTranslateDraft: (value: string) => void;
  setTranslateDirection: (dir: 'en-vi' | 'vi-en') => void;
  handoffToTranslate: (text: string, direction: 'en-vi' | 'vi-en', autoRun?: boolean) => void;
  clearTranslateHandoff: () => void;
  updateSettings: (partial: Partial<Omit<AppSettingsRecord, 'key'>>) => Promise<void>;
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  removeToast: (id: string) => void;
  openLookupModal: (
    word: string | null,
    anchorEl?: HTMLElement | null,
    options?: LookupModalOptions
  ) => void;
}

function applyThemeToDom(_theme: ThemeMode, fontSize: FontSizeMode, reduceMotion: boolean) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove('dark');
  root.style.colorScheme = 'light';

  const fontSizePx = fontSize === 'S' ? '14px' : fontSize === 'L' ? '18px' : '16px';
  root.style.setProperty('--app-font-size', fontSizePx);
  root.classList.toggle('reduce-motion', reduceMotion);
}

export const useApp = create<AppState>((set, get) => ({
  initialized: false,
  theme: DEFAULT_SETTINGS.theme,
  lastDictTab: DEFAULT_SETTINGS.lastDictTab,
  defaultDictTab: DEFAULT_SETTINGS.defaultDictTab,
  fontSize: DEFAULT_SETTINGS.fontSize,
  reduceMotion: DEFAULT_SETTINGS.reduceMotion,
  aiOrder: DEFAULT_SETTINGS.aiOrder,
  isOnline: typeof navigator !== 'undefined' ? navigator.onLine : true,
  healthOk: true,
  health: null,
  toasts: [],
  activityVersion: 0,
  bumpActivityVersion: () => set((state) => ({ activityVersion: state.activityVersion + 1 })),
  lookupModalWord: null,
  lookupAnchorEl: null,
  lookupLocalTranslation: null,
  lookupSourceLabel: null,
  lookupSourceRef: null,
  dictInputDraft: '',
  translateDraft: '',
  translateDirection: 'en-vi',
  pendingTranslateHandoff: null,

  init: async () => {
    const settings = await ensureSettings();
    applyThemeToDom(settings.theme, settings.fontSize, settings.reduceMotion);
    void migrateLegacyVocabularyToUnified().then(() => backfillLegacyLearningActivities());

    set({
      initialized: true,
      theme: settings.theme,
      lastDictTab: settings.lastDictTab || settings.defaultDictTab,
      defaultDictTab: settings.defaultDictTab,
      fontSize: settings.fontSize,
      reduceMotion: settings.reduceMotion,
      aiOrder: settings.aiOrder,
    });

    await get().refreshHealth();
  },

  refreshHealth: async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      set({ isOnline: false, healthOk: false });
      return;
    }
    const res = await fetchHealth();
    if (res.ok) {
      set({ isOnline: true, healthOk: true, health: res.data });
    } else {
      set({ healthOk: false });
    }
  },

  setOnline: (online: boolean) => {
    set({ isOnline: online });
    if (online) {
      void get().refreshHealth();
    } else {
      set({ healthOk: false });
    }
  },

  setLastDictTab: async (tab: DictTab) => {
    set({ lastDictTab: tab });
    const current = await ensureSettings();
    await db.settings.put({ ...current, lastDictTab: tab });
  },

  setDictInputDraft: (value: string) => {
    set({ dictInputDraft: value });
  },

  setTranslateDraft: (value: string) => {
    set({ translateDraft: value });
  },

  setTranslateDirection: (dir: 'en-vi' | 'vi-en') => {
    set({ translateDirection: dir });
  },

  handoffToTranslate: (text: string, direction: 'en-vi' | 'vi-en', autoRun = true) => {
    set({
      dictInputDraft: text,
      translateDraft: text,
      translateDirection: direction,
      pendingTranslateHandoff: {
        text,
        direction,
        autoRun,
      },
    });
  },

  clearTranslateHandoff: () => {
    set({ pendingTranslateHandoff: null });
  },

  updateSettings: async (partial) => {
    const current = await ensureSettings();
    const updated: AppSettingsRecord = { ...current, ...partial };
    await db.settings.put(updated);
    applyThemeToDom(updated.theme, updated.fontSize, updated.reduceMotion);
    set({
      theme: updated.theme,
      lastDictTab: updated.lastDictTab,
      defaultDictTab: updated.defaultDictTab,
      fontSize: updated.fontSize,
      reduceMotion: updated.reduceMotion,
      aiOrder: updated.aiOrder,
    });
  },

  pushToast: (text, tone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ toasts: [...state.toasts, { id, text, tone }] }));
    setTimeout(() => {
      get().removeToast(id);
    }, 3200);
  },

  removeToast: (id) => {
    set((state) => ({ toasts: state.toasts.filter((t) => t.id !== id) }));
  },

  openLookupModal: (word, anchorEl, options) => {
    if (!word) {
      set({
        lookupModalWord: null,
        lookupAnchorEl: null,
        lookupLocalTranslation: null,
        lookupSourceLabel: null,
        lookupSourceRef: null,
      });
      return;
    }
    set((state) => ({
      lookupModalWord: word,
      lookupAnchorEl: anchorEl !== undefined ? anchorEl : state.lookupAnchorEl,
      lookupLocalTranslation:
        options && 'localTranslation' in options
          ? (options.localTranslation ?? null)
          : anchorEl !== undefined
            ? null
            : state.lookupLocalTranslation,
      lookupSourceLabel:
        options && 'sourceLabel' in options
          ? (options.sourceLabel ?? null)
          : anchorEl !== undefined
            ? null
            : state.lookupSourceLabel,
      lookupSourceRef:
        options && 'sourceRef' in options
          ? (options.sourceRef ?? null)
          : anchorEl !== undefined
            ? null
            : state.lookupSourceRef,
    }));
  },
}));

if (typeof window !== 'undefined') {
  window.addEventListener(ACTIVITY_UPDATED_EVENT, () => {
    useApp.getState().bumpActivityVersion();
  });
}
