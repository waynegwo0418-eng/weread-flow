import { render } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { loadSettings, saveSettings, subscribeSettings } from '../shared/storage';
import {
  DEFAULT_SETTINGS,
  PRESET_CONFIGS,
  type BookReviewNote,
  type ExtractedChapter,
  type PopularHighlight,
  type RuntimeMessage,
  type UnderlineStyle,
  type UserBookmark,
  type UserSettings,
  type WeReadBookMeta,
} from '../shared/types';
import { WeReadAdapter } from './extractors/weread-adapter';
import { ReaderOverlay } from './ui/ReaderOverlay';
import overlayCss from './ui/overlay.css';

const ROOT_ID = 'weread-flow-shadow-host';

function App({ adapter }: { adapter: WeReadAdapter }) {
  const [open, setOpen] = useState(false);
  const openRef = useRef(false);
  openRef.current = open;
  const [hydrating, setHydrating] = useState(false);
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [chapter, setChapter] = useState<ExtractedChapter>(() => adapter.extractCurrentChapter());
  const [bookMeta, setBookMeta] = useState<WeReadBookMeta>(() => adapter.getBookMeta());
  const [bookmarks, setBookmarks] = useState<UserBookmark[]>([]);
  const [popularHighlights, setPopularHighlights] = useState<PopularHighlight[]>([]);
  const [reviews, setReviews] = useState<BookReviewNote[]>([]);

  const refreshChapter = (forceHydrate = false) => {
    adapter.requestMetaFromMain();
    setChapter(adapter.extractCurrentChapter());
    if (forceHydrate) {
      adapter.hydrateCurrentScrollChapter(true);
    }
  };

  const refreshNotes = async () => {
    const data = await adapter.syncNotesData();
    setBookmarks(data.bookmarks);
    setPopularHighlights(data.popularHighlights);
    setReviews(data.reviews);
  };

  useEffect(() => {
    loadSettings().then(setSettings);
    const unsubStorage = subscribeSettings(setSettings);
    const unsubContent = adapter.onContentUpdated(() => {
      setChapter(adapter.extractCurrentChapter());
    });
    const unsubMeta = adapter.onMetaUpdated((meta) => {
      setBookMeta(meta);
    });
    const unsubNotes = adapter.onNotesUpdated(() => {
      refreshNotes();
    });
    const unsubHydration = adapter.onHydrationChange((state) => {
      setHydrating(state);
    });

    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'r' || e.key === 'R')) {
        e.preventDefault();
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            refreshChapter();
            refreshNotes();
          }
          return next;
        });
      }
    };
    window.addEventListener('keydown', onGlobalKey, true);

    const onMessage = (
      msg: RuntimeMessage,
      _sender: chrome.runtime.MessageSender,
      sendResponse: (resp: unknown) => void
    ) => {
      if (msg.type === 'WEREAD_FLOW_TOGGLE') {
        setOpen((prev) => {
          const next = !prev;
          if (next) {
            refreshChapter();
            refreshNotes();
          }
          return next;
        });
        sendResponse({ ok: true });
        return false;
      }
      if (msg.type === 'WEREAD_FLOW_GET_STATUS') {
        const cur = adapter.extractCurrentChapter();
        sendResponse({
          ok: true,
          open: openRef.current,
          bookTitle: cur.bookTitle,
          chapterTitle: cur.chapterTitle,
          source: cur.source,
          layoutMode: cur.layoutMode,
          blockCount: cur.blocks.length,
        });
        return false;
      }
      if (msg.type === 'WEREAD_FLOW_APPLY_PRESET') {
        setSettings((prev) => {
          const next = { ...prev, ...PRESET_CONFIGS[msg.preset] };
          saveSettings(next);
          return next;
        });
        setOpen(true);
        refreshChapter();
        refreshNotes();
        sendResponse({ ok: true });
        return false;
      }
      return false;
    };
    chrome.runtime.onMessage.addListener(onMessage);

    return () => {
      unsubStorage();
      unsubContent();
      unsubMeta();
      unsubNotes();
      unsubHydration();
      window.removeEventListener('keydown', onGlobalKey, true);
      chrome.runtime.onMessage.removeListener(onMessage);
    };
  }, [adapter]);

  useEffect(() => {
    if (open) {
      refreshNotes();
      adapter.hydrateCurrentScrollChapter(false);
    } else {
      adapter.cancelHydration();
    }
  }, [open, chapter.chapterTitle, chapter.chapterKey, bookMeta.bookId]);

  const handleSettingsChange = (next: UserSettings) => {
    setSettings(next);
    saveSettings(next);
  };

  if (!open) {
    return (
      <button
        class="wf-fab"
        onClick={() => {
          refreshChapter();
          refreshNotes();
          setOpen(true);
        }}
        title="开启阅息沉浸阅读模式 (Alt + R)"
      >
        <span class="wf-fab-dot" />
        <span>阅息 · 沉浸阅读</span>
      </button>
    );
  }

  return (
    <ReaderOverlay
      chapter={chapter}
      bookMeta={bookMeta}
      chapters={adapter.getCatalogChapters()}
      hydrating={hydrating}
      settings={settings}
      bookmarks={bookmarks}
      popularHighlights={popularHighlights}
      reviews={reviews}
      onSettingsChange={handleSettingsChange}
      onRefresh={() => refreshChapter(true)}
      onRefreshNotes={refreshNotes}
      onAddBookmark={async (text: string, style: UnderlineStyle) => {
        const res = await adapter.addBookmark(chapter.chapterKey, text, style);
        await refreshNotes();
        return { synced: res.synced };
      }}
      onDeleteBookmark={async (id: string) => {
        await adapter.deleteBookmark(id);
        await refreshNotes();
      }}
      onAddReview={async (abstractText: string, content: string) => {
        const res = await adapter.addReviewNote(chapter.chapterKey, abstractText, content);
        await refreshNotes();
        return { synced: res.synced };
      }}
      onLocateInNative={(ratio, selectedText) => {
        setOpen(false);
        window.setTimeout(() => {
          adapter.locateInNativeReader(ratio, selectedText);
        }, 120);
      }}
      onJumpChapter={(item) => adapter.jumpToChapter(item)}
      onNavigate={(dir) => adapter.navigate(dir)}
      onClose={() => setOpen(false)}
    />
  );
}

function mount() {
  if (document.getElementById(ROOT_ID)) return;
  const host = document.createElement('div');
  host.id = ROOT_ID;
  document.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  const styleEl = document.createElement('style');
  styleEl.textContent = overlayCss;
  shadow.appendChild(styleEl);

  const container = document.createElement('div');
  shadow.appendChild(container);

  const adapter = new WeReadAdapter();
  render(<App adapter={adapter} />, container);
}

mount();
