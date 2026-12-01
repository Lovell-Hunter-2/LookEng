import { create } from 'zustand';
import {
  DEFAULT_SETTINGS,
  db,
  ensureSettings,
  type AppSettingsRecord,
} from '../services/db';
import { fetchHealth } from '../services/api';
import type {
  AiProvider,
  DictTab,
  FontSizeMode,
  ServerHealth,
  ThemeMode,
  ToastMessage,
} from '../types';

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
  lookupModalWord: string | null;
  init: () => Promise<void>;
  refreshHealth: () => Promise<void>;
  setOnline: (online: boolean) => void;
  setLastDictTab: (tab: DictTab) => Promise<void>;
  updateSettings: (partial: Partial<Omit<AppSettingsRecord, 'key'>>) => Promise<void>;
  pushToast: (text: string, tone?: ToastMessage['tone']) => void;
  removeToast: (id: string) => void;
  openLookupModal: (word: string | null) => void;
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
  lookupModalWord: null,

  init: async () => {
    const settings = await ensureSettings();
    applyThemeToDom(settings.theme, settings.fontSize, settings.reduceMotion);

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

  openLookupModal: (word) => {
    set({ lookupModalWord: word });
  },
}));
