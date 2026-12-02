import { DEFAULT_SETTINGS, type SavedQuote, type UserSettings } from './types';

const STORAGE_KEY = 'weread_flow_settings_v4_1';
const LEGACY_KEYS = [
  'weread_flow_settings_v4',
  'weread_flow_settings_v3',
  'weread_flow_settings_v2',
  'weread_flow_settings_v1',
];
const PROGRESS_KEY = 'weread_flow_progress_v1';
const QUOTES_KEY = 'weread_flow_quotes_v1';

function mergeSettings(saved?: Partial<UserSettings>): UserSettings {
  if (!saved) {
    return {
      ...DEFAULT_SETTINGS,
      optical: { ...DEFAULT_SETTINGS.optical },
      fonts: { ...DEFAULT_SETTINGS.fonts },
      companion: { ...DEFAULT_SETTINGS.companion },
      ai: { ...DEFAULT_SETTINGS.ai },
    };
  }
  const validTheme =
    saved.theme === 'snow' ||
    saved.theme === 'ivory' ||
    saved.theme === 'parchment' ||
    saved.theme === 'bamboo' ||
    saved.theme === 'linen' ||
    saved.theme === 'ink'
      ? saved.theme
      : DEFAULT_SETTINGS.theme;
  const validMode =
    saved.readingMode === 'spotlight' ||
    saved.readingMode === 'paged' ||
    saved.readingMode === 'trio' ||
    saved.readingMode === 'free'
      ? saved.readingMode
      : DEFAULT_SETTINGS.readingMode;
  const validReflow =
    saved.reflowMode === 'cascade' ||
    saved.reflowMode === 'editorial' ||
    saved.reflowMode === 'strict' ||
    saved.reflowMode === 'original'
      ? saved.reflowMode
      : DEFAULT_SETTINGS.reflowMode;

  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    theme: validTheme,
    readingMode: validMode,
    reflowMode: validReflow,
    optical: {
      ...DEFAULT_SETTINGS.optical,
      ...(saved.optical ?? {}),
    },
    fonts: {
      ...DEFAULT_SETTINGS.fonts,
      ...(saved.fonts ?? {}),
    },
    companion: {
      ...DEFAULT_SETTINGS.companion,
      ...(saved.companion ?? {}),
    },
    ai: {
      ...DEFAULT_SETTINGS.ai,
      ...(saved.ai ?? {}),
    },
  };
}

export async function loadSettings(): Promise<UserSettings> {
  try {
    const result = await chrome.storage.local.get([STORAGE_KEY, ...LEGACY_KEYS]);
    const current = result[STORAGE_KEY] as Partial<UserSettings> | undefined;
    if (current) return mergeSettings(current);

    // 升级至 v4.1 时自动保留用户之前配置的 AI 接口、伴读开关与字体偏好，同时直接启用「意群呼吸断行」
    for (const k of LEGACY_KEYS) {
      const legacy = result[k] as Partial<UserSettings> | undefined;
      if (legacy) {
        return mergeSettings({
          ai: legacy.ai,
          fonts: legacy.fonts,
          theme: legacy.theme,
          readingMode: legacy.readingMode,
          companion: legacy.companion,
          reflowMode: 'cascade',
        });
      }
    }
    return mergeSettings();
  } catch {
    return mergeSettings();
  }
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  try {
    await chrome.storage.local.set({ [STORAGE_KEY]: settings });
  } catch {
    // ignore
  }
}

export function subscribeSettings(cb: (settings: UserSettings) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === 'local' && changes[STORAGE_KEY]?.newValue) {
      cb(mergeSettings(changes[STORAGE_KEY].newValue as Partial<UserSettings>));
    }
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

export async function loadSentenceProgress(chapterKey: string): Promise<number> {
  try {
    const result = await chrome.storage.local.get(PROGRESS_KEY);
    const map = (result[PROGRESS_KEY] as Record<string, number> | undefined) ?? {};
    return map[chapterKey] ?? 0;
  } catch {
    return 0;
  }
}

export async function saveSentenceProgress(chapterKey: string, sentenceIdx: number): Promise<void> {
  try {
    const result = await chrome.storage.local.get(PROGRESS_KEY);
    const map = (result[PROGRESS_KEY] as Record<string, number> | undefined) ?? {};
    map[chapterKey] = sentenceIdx;
    const keys = Object.keys(map);
    if (keys.length > 120) {
      delete map[keys[0]];
    }
    await chrome.storage.local.set({ [PROGRESS_KEY]: map });
  } catch {
    // ignore
  }
}

export async function loadBookQuotes(bookId: string): Promise<SavedQuote[]> {
  if (!bookId) return [];
  try {
    const result = await chrome.storage.local.get(QUOTES_KEY);
    const map = (result[QUOTES_KEY] as Record<string, SavedQuote[]> | undefined) ?? {};
    return Array.isArray(map[bookId]) ? map[bookId] : [];
  } catch {
    return [];
  }
}

export async function toggleBookQuote(params: {
  bookId: string;
  chapterKey: string;
  chapterTitle: string;
  text: string;
}): Promise<{ quotes: SavedQuote[]; added: boolean }> {
  const { bookId, chapterKey, chapterTitle, text } = params;
  const cleanText = text.trim();
  if (!bookId || !cleanText) return { quotes: [], added: false };
  try {
    const result = await chrome.storage.local.get(QUOTES_KEY);
    const map = (result[QUOTES_KEY] as Record<string, SavedQuote[]> | undefined) ?? {};
    const list = Array.isArray(map[bookId]) ? [...map[bookId]] : [];
    const existingIdx = list.findIndex((q) => q.text === cleanText);
    let added = false;
    if (existingIdx !== -1) {
      list.splice(existingIdx, 1);
    } else {
      list.unshift({
        id: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        bookId,
        chapterKey,
        chapterTitle,
        text: cleanText,
        createdAt: Date.now(),
      });
      added = true;
    }
    map[bookId] = list.slice(0, 300);
    await chrome.storage.local.set({ [QUOTES_KEY]: map });
    return { quotes: map[bookId], added };
  } catch {
    return { quotes: [], added: false };
  }
}

export async function removeBookQuote(bookId: string, quoteId: string): Promise<SavedQuote[]> {
  if (!bookId) return [];
  try {
    const result = await chrome.storage.local.get(QUOTES_KEY);
    const map = (result[QUOTES_KEY] as Record<string, SavedQuote[]> | undefined) ?? {};
    const list = (Array.isArray(map[bookId]) ? map[bookId] : []).filter((q) => q.id !== quoteId);
    map[bookId] = list;
    await chrome.storage.local.set({ [QUOTES_KEY]: map });
    return list;
  } catch {
    return [];
  }
}
