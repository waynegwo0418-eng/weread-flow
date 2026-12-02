import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { THEMES } from '../../shared/themes';
import { loadSentenceProgress, saveSentenceProgress } from '../../shared/storage';
import type {
  BookReviewNote,
  ChapterCatalogItem,
  ChapterCompanionData,
  ExtractedChapter,
  MarginNoteItem,
  PopularHighlight,
  ProcessedSentence,
  ReadingMode,
  ReflowMode,
  ThemeId,
  UnderlineStyle,
  UserBookmark,
  UserSettings,
  WeReadBookMeta,
} from '../../shared/types';
import { computeSafeCascadeMaxChars } from '../nlp/breath-cascade';
import { matchGlossaryInText } from '../nlp/glossary-matcher';
import { processBlocksToSentences } from '../nlp/sentence-splitter';
import { findOverlapRangeInSentence } from '../weread/notes-bridge';
import {
  getFontDisplayLabel,
  loadAndRegisterImportedFonts,
  resolveFontFamily,
  type ImportedFontRecord,
} from './font-manager';
import { CatalogDrawer } from './CatalogDrawer';
import { ChapterMapCard } from './ChapterMapCard';
import {
  IconArrowLeft,
  IconBookList,
  IconClose,
  IconNote,
  IconPause,
  IconPlay,
  IconRefresh,
  IconSliders,
  IconSparkle,
  IconStop,
  IconVolume,
  IconZen,
  IconZenExit,
} from './Icons';
import { NotesDrawer } from './NotesDrawer';
import {
  computeCruiseDurationMs,
  computeGoldenBandScrollDelta,
  findSentenceAtGoldenLine,
  getWarmRippleOpacity,
} from './reading-focus';
import { renderCleanSentenceSpans, SentenceBlock } from './SentenceBlock';
import { SettingsDrawer, type DrawerTab } from './SettingsDrawer';

interface ReaderOverlayProps {
  chapter: ExtractedChapter;
  bookMeta: WeReadBookMeta;
  chapters: ChapterCatalogItem[];
  settings: UserSettings;
  bookmarks: UserBookmark[];
  popularHighlights: PopularHighlight[];
  reviews: BookReviewNote[];
  onSettingsChange: (next: UserSettings) => void;
  onRefresh: () => void;
  onRefreshNotes: () => void;
  onAddBookmark: (text: string, style: UnderlineStyle) => Promise<{ synced: boolean }>;
  onDeleteBookmark: (id: string) => Promise<void>;
  onAddReview: (abstractText: string, content: string) => Promise<{ synced: boolean }>;
  onLocateInNative: (ratio: number, selectedText?: string) => void;
  onJumpChapter: (item: ChapterCatalogItem) => { ok: boolean; hint: string };
  onNavigate: (dir: 'prev' | 'next') => { ok: boolean; hint: string };
  onClose: () => void;
}

interface SelectionPopoverState {
  text: string;
  x: number;
  y: number;
  sentenceIdx: number;
}

const MODE_EXPLAINS: Record<ReadingMode, string> = {
  spotlight: '已切至「柔光聚光灯」：当前句 100% 清晰，已读上文温润可读，未读下文柔和退后；滑滚轮或按空格都能丝滑追焦',
  paged: '已切至「静态分页」：每页画面绝对静止不滚动，鼠标滑过自动柔光伴读，按 ← / → 翻页',
  trio: '已切至「三句专注窗」：屏幕正中安静呈现 3 段话，按空格原地柔和淡换，彻底零滚动',
  free: '已切至「自由阅读」：全页 100% 清晰可见，无拘束上下滑动，纯享精装点评本体验',
};

export function ReaderOverlay({
  chapter,
  bookMeta,
  chapters,
  settings,
  bookmarks,
  popularHighlights,
  reviews,
  onSettingsChange,
  onRefresh,
  onRefreshNotes,
  onAddBookmark,
  onDeleteBookmark,
  onAddReview,
  onLocateInNative,
  onJumpChapter,
  onNavigate,
  onClose,
}: ReaderOverlayProps) {
  const theme = THEMES[settings.theme];
  const [activeIdx, setActiveIdx] = useState(0);
  const [pageIdx, setPageIdx] = useState(0);
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('reading');
  const [catalogOpen, setCatalogOpen] = useState(false);
  const [notesOpen, setNotesOpen] = useState(false);
  const [chromeDimmed, setChromeDimmed] = useState(false);
  const [zenPeekTop, setZenPeekTop] = useState(false);
  const [zenPeekBottom, setZenPeekBottom] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const [toast, setToast] = useState('');

  // v4.0 AI 伴读点评本状态（方案 1 书边眉批 + 方案 2 15 秒导读地图 + 方案 3 人物/概念词典）
  const [companionData, setCompanionData] = useState<ChapterCompanionData | null>(null);
  const [companionLoading, setCompanionLoading] = useState(false);
  const [companionError, setCompanionError] = useState<string | null>(null);
  const [companionStatus, setCompanionStatus] = useState('');

  const [inlineExplains, setInlineExplains] = useState<
    Record<number, { loading?: boolean; text?: string }>
  >({});
  const [speaking, setSpeaking] = useState(false);
  const [cruising, setCruising] = useState(false);
  const [importedFonts, setImportedFonts] = useState<ImportedFontRecord[]>([]);
  const [selectionMenu, setSelectionMenu] = useState<SelectionPopoverState | null>(null);
  const [thoughtDraft, setThoughtDraft] = useState<{ abstractText: string; content: string } | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);
  const idleTimerRef = useRef<number | null>(null);
  const zenTopTimerRef = useRef<number | null>(null);
  const zenBottomTimerRef = useRef<number | null>(null);
  const programmaticScrollUntilRef = useRef<number>(0);
  const scrollRafRef = useRef<number | null>(null);
  const saveProgressTimerRef = useRef<number | null>(null);
  const activeIdxRef = useRef<number>(0);
  const chapterKeyRef = useRef<string>(chapter.chapterKey);
  const lastCompanionReqRef = useRef<string>('');
  const companionReqSeqRef = useRef<number>(0);
  const speakingRef = useRef<boolean>(false);

  activeIdxRef.current = activeIdx;
  chapterKeyRef.current = chapter.chapterKey;

  const openDrawer = (tab: DrawerTab = 'reading') => {
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const showExplainToast = (msg: string, duration = 2900) => {
    setToast(msg);
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(''), duration);
  };

  const applySettings = (next: UserSettings, explainToast?: string) => {
    onSettingsChange(next);
    if (explainToast) showExplainToast(explainToast);
  };

  useEffect(() => {
    loadAndRegisterImportedFonts().then(setImportedFonts);
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resolvedFont = useMemo(
    () => resolveFontFamily(settings.fonts.bodyFont, settings.fonts.customBodyFontName, bookMeta.activeWeReadFont),
    [settings.fonts.bodyFont, settings.fonts.customBodyFontName, bookMeta.activeWeReadFont]
  );

  const fontDisplayLabel = useMemo(
    () =>
      getFontDisplayLabel(
        settings.fonts.bodyFont,
        settings.fonts.customBodyFontName,
        bookMeta.activeWeReadFont,
        importedFonts
      ),
    [settings.fonts.bodyFont, settings.fonts.customBodyFontName, bookMeta.activeWeReadFont, importedFonts]
  );

  // 动态计算当前字号+行宽下意群行的安全字数上限（杜绝大字号/窄行宽二次硬折行）
  const cascadeMaxChars = useMemo(
    () =>
      computeSafeCascadeMaxChars(
        settings.contentWidth,
        settings.fontSize,
        settings.cascadeIndent
      ),
    [settings.contentWidth, settings.fontSize, settings.cascadeIndent]
  );

  // 编辑级/意群呼吸重排（正文 100% 纯净无乱色）
  const baseSentences = useMemo<ProcessedSentence[]>(() => {
    return processBlocksToSentences(chapter.blocks, {
      reflowMode: settings.reflowMode,
      splitOnSemicolon: settings.splitOnSemicolon,
      cascadeMaxChars,
    });
  }, [chapter.blocks, settings.reflowMode, settings.splitOnSemicolon, cascadeMaxChars]);

  // 合并：方案 1 书边眉批（锚点跨重排复用 + 相邻防重叠）+ 方案 3 人物/概念词典 + 划线 + 想法
  const sentences = useMemo<ProcessedSentence[]>(() => {
    const resolvedMarginByIndex = new Map<number, MarginNoteItem>();
    if (companionData?.marginNotes && companionData.marginNotes.length > 0) {
      let lastNoteIdx = -99;
      let lastNoteTextLen = 0;

      for (const mn of companionData.marginNotes) {
        let targetIdx = -1;
        // 优先用原文句首锚点匹配，切换重排模式（意群/编辑/原段）也能精准贴回原位
        if (mn.anchor && mn.anchor.length >= 4) {
          targetIdx = baseSentences.findIndex(
            (s) => s.type === 'sentence' && s.text.includes(mn.anchor!)
          );
        }
        if (targetIdx === -1) {
          targetIdx = baseSentences.findIndex((s) => s.type === 'sentence' && s.id === mn.unitId);
        }
        if (targetIdx === -1 || resolvedMarginByIndex.has(targetIdx)) continue;

        // 相邻防碰撞：如果前一条眉批所在句较短，强制至少间隔 2 句，杜绝右侧悬浮文字叠压
        const minSpacing = lastNoteTextLen >= 60 ? 1 : 2;
        if (targetIdx - lastNoteIdx < minSpacing) continue;

        resolvedMarginByIndex.set(targetIdx, mn);
        lastNoteIdx = targetIdx;
        lastNoteTextLen = baseSentences[targetIdx].text.length;
      }
    }
    const glossaryList = companionData?.glossary ?? [];

    return baseSentences.map((s, idx) => {
      if (s.type !== 'sentence') return s;

      const popRanges: Array<{ start: number; end: number }> = [];
      for (const pop of popularHighlights) {
        const range = findOverlapRangeInSentence(s.text, pop.text);
        if (range) popRanges.push(range);
      }

      const userBms: ProcessedSentence['userBookmarks'] = [];
      for (const bm of bookmarks) {
        const range = findOverlapRangeInSentence(s.text, bm.text);
        if (range) userBms.push({ id: bm.id, start: range.start, end: range.end, style: bm.style });
      }

      const matchedNotes = reviews.filter(
        (r) => r.abstract && findOverlapRangeInSentence(s.text, r.abstract) !== null
      );

      const glossarySpans =
        glossaryList.length > 0 ? matchGlossaryInText(s.text, glossaryList) : [];

      return {
        ...s,
        marginNote: resolvedMarginByIndex.get(idx),
        glossarySpans,
        popularRanges: popRanges,
        userBookmarks: userBms,
        notes: matchedNotes,
      };
    });
  }, [baseSentences, bookmarks, popularHighlights, reviews, companionData]);

  const totalCount = sentences.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / settings.pagedSize));

  // 章节变化时恢复进度并重置 AI 伴读状态
  const prevChapterKeyRef = useRef<string>(chapter.chapterKey);
  useEffect(() => {
    const changed = prevChapterKeyRef.current !== chapter.chapterKey;
    prevChapterKeyRef.current = chapter.chapterKey;

    stopSpeech();
    setCruising(false);
    setCompanionData(null);
    setCompanionError(null);
    setCompanionLoading(false);
    setCompanionStatus('');
    setInlineExplains({});
    lastCompanionReqRef.current = '';
    setSelectionMenu(null);

    if (changed && chapter.chapterTitle) {
      showExplainToast(`已切换至：${chapter.chapterTitle}`, 2000);
    }

    loadSentenceProgress(chapter.chapterKey).then((savedIdx) => {
      const clamped = Math.max(0, Math.min(savedIdx, Math.max(0, baseSentences.length - 1)));
      setActiveIdx(clamped);
      setPageIdx(Math.floor(clamped / settings.pagedSize));
      programmaticScrollUntilRef.current = performance.now() + 750;

      if (clamped > 0) {
        // #1 真·断点续读：等两帧 DOM 渲染完成，精准将上次读到的那一句锚定在屏幕上 1/3 黄金视线处
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => {
            const root = scrollRef.current;
            const el = root?.querySelector<HTMLElement>(`[data-wf-idx="${clamped}"]`);
            if (root && el) {
              const rootRect = root.getBoundingClientRect();
              const elRect = el.getBoundingClientRect();
              const targetTop = Math.max(
                0,
                root.scrollTop + (elRect.top - rootRect.top) - rootRect.height * 0.34
              );
              root.scrollTo({ top: targetTop, behavior: 'instant' as ScrollBehavior });
              if (!changed && clamped > 2) {
                showExplainToast('已自动回到上次读到的位置', 1800);
              }
            }
          });
        });
      } else {
        scrollRef.current?.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
      }
    });
  }, [chapter.chapterKey]);

  // #2 防抖写盘（800ms）：滚轮高速追焦时零磁盘 IO 卡顿，停下后稳稳保存断点
  useEffect(() => {
    if (!chapter.chapterKey || totalCount === 0) return;
    if (saveProgressTimerRef.current !== null) {
      window.clearTimeout(saveProgressTimerRef.current);
    }
    const key = chapter.chapterKey;
    const idxToSave = activeIdx;
    saveProgressTimerRef.current = window.setTimeout(() => {
      saveProgressTimerRef.current = null;
      saveSentenceProgress(key, idxToSave);
    }, 800);

    return () => {
      if (saveProgressTimerRef.current !== null) {
        window.clearTimeout(saveProgressTimerRef.current);
        saveProgressTimerRef.current = null;
      }
    };
  }, [chapter.chapterKey, activeIdx, totalCount]);

  // #6：真·无框纯净阅读边缘呼吸唤出（移近屏幕最顶/最底边浮现，离开自动隐去）
  useEffect(() => {
    if (!settings.zenMode) {
      setZenPeekTop(false);
      setZenPeekBottom(false);
      return;
    }

    const modalLocked = Boolean(drawerOpen || catalogOpen || notesOpen || thoughtDraft);
    if (modalLocked) {
      setZenPeekTop(true);
      return;
    }

    const onMove = (e: PointerEvent) => {
      if (e.clientY <= 46) {
        if (zenTopTimerRef.current !== null) window.clearTimeout(zenTopTimerRef.current);
        setZenPeekTop(true);
      } else if (e.clientY > 82) {
        if (zenTopTimerRef.current !== null) window.clearTimeout(zenTopTimerRef.current);
        zenTopTimerRef.current = window.setTimeout(() => setZenPeekTop(false), 850);
      }

      if (e.clientY >= window.innerHeight - 66) {
        if (zenBottomTimerRef.current !== null) window.clearTimeout(zenBottomTimerRef.current);
        setZenPeekBottom(true);
      } else if (e.clientY < window.innerHeight - 96) {
        if (zenBottomTimerRef.current !== null) window.clearTimeout(zenBottomTimerRef.current);
        zenBottomTimerRef.current = window.setTimeout(() => setZenPeekBottom(false), 850);
      }
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (zenTopTimerRef.current !== null) window.clearTimeout(zenTopTimerRef.current);
      if (zenBottomTimerRef.current !== null) window.clearTimeout(zenBottomTimerRef.current);
    };
  }, [settings.zenMode, drawerOpen, catalogOpen, notesOpen, thoughtDraft]);

  // 沉浸 2.5s 自动淡隐顶底栏（非纯净无框模式下可选）
  useEffect(() => {
    if (!settings.autoHideChrome || settings.zenMode) {
      setChromeDimmed(false);
      return;
    }
    const wake = () => {
      setChromeDimmed(false);
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
      if (drawerOpen || catalogOpen || notesOpen || selectionMenu || thoughtDraft) return;
      idleTimerRef.current = window.setTimeout(() => setChromeDimmed(true), 2500);
    };
    wake();
    const onMove = (e: PointerEvent) => {
      if (e.clientY < 80 || e.clientY > window.innerHeight - 90) wake();
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (idleTimerRef.current !== null) window.clearTimeout(idleTimerRef.current);
    };
  }, [settings.autoHideChrome, drawerOpen, catalogOpen, notesOpen, selectionMenu, thoughtDraft]);

  useEffect(() => {
    return () => {
      stopSpeech();
      if (scrollRafRef.current !== null) window.cancelAnimationFrame(scrollRafRef.current);
      if (saveProgressTimerRef.current !== null) {
        window.clearTimeout(saveProgressTimerRef.current);
        saveProgressTimerRef.current = null;
      }
      if (chapterKeyRef.current) {
        saveSentenceProgress(chapterKeyRef.current, activeIdxRef.current);
      }
    };
  }, []);

  const hasAICredentials =
    settings.ai.provider === 'gemini'
      ? Boolean(settings.ai.apiKey.trim())
      : Boolean(settings.ai.apiKey.trim()) ||
        settings.ai.baseUrl.includes('localhost') ||
        settings.ai.baseUrl.includes('127.0.0.1');

  const anyCompanionFeatureEnabled =
    settings.companion.showMarginNotes ||
    settings.companion.showChapterMap ||
    settings.companion.showGlossaryHover;

  // 单次轻量结构化请求：同步生成方案 1 书边眉批 + 方案 2 15 秒导读地图 + 方案 3 人物/概念词典
  const fetchChapterCompanion = async (forceRefresh = false) => {
    const units = baseSentences
      .filter((s) => s.type === 'sentence' && s.text.length >= 6)
      .map((s) => ({ id: s.id, text: s.text }));
    if (units.length === 0) return;

    if (!hasAICredentials) {
      setCompanionStatus('尚未配置 AI 接口（点「设置 → AI 接口配置」填写即可启用伴读点评本）');
      return;
    }

    // #7 按章节本身缓存（不绑定 reflowMode），切换意群呼吸/编辑微段/原书段落时零延迟秒复用缓存
    const reqKey = `${chapter.chapterKey}::${settings.companion.genre}::${settings.ai.provider}::${settings.ai.model}`;
    if (!forceRefresh && lastCompanionReqRef.current === reqKey) return;

    lastCompanionReqRef.current = reqKey;
    const seq = ++companionReqSeqRef.current;
    setCompanionLoading(true);
    setCompanionError(null);
    setCompanionStatus('正在生成本章 15 秒导读地图、右侧书边眉批与人物/概念词典…');

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'WEREAD_FLOW_AI_COMPANION',
        chapterKey: chapter.chapterKey,
        bookTitle: chapter.bookTitle,
        chapterTitle: chapter.chapterTitle,
        genre: settings.companion.genre,
        units,
        ai: settings.ai,
        forceRefresh,
      })) as {
        ok: boolean;
        data?: ChapterCompanionData;
        fromCache?: boolean;
        error?: string;
      };

      if (seq !== companionReqSeqRef.current) return;

      if (res?.ok && res.data) {
        setCompanionData(res.data);
        setCompanionError(null);
        setCompanionStatus(
          res.fromCache
            ? `伴读点评已秒开（来自本地缓存 · ${res.data.marginNotes.length} 条眉批 · ${res.data.glossary.length} 个词条）`
            : `伴读点评已生成并缓存（${res.data.marginNotes.length} 条眉批 · ${res.data.glossary.length} 个词条）`
        );
        if (forceRefresh) {
          showExplainToast(
            `已重新提炼本章伴读：${res.data.landmarks.length} 个章节路标、${res.data.marginNotes.length} 条书边眉批、${res.data.glossary.length} 个悬停词条`
          );
        }
      } else {
        const errMsg = res?.error || '请检查 AI 接口配置';
        setCompanionError(errMsg);
        setCompanionStatus(`伴读生成失败：${errMsg}`);
      }
    } catch (err) {
      if (seq !== companionReqSeqRef.current) return;
      const errMsg = err instanceof Error ? err.message : String(err);
      setCompanionError(errMsg);
      setCompanionStatus(`伴读请求异常：${errMsg}`);
    } finally {
      if (seq === companionReqSeqRef.current) setCompanionLoading(false);
    }
  };

  useEffect(() => {
    if (hasAICredentials && anyCompanionFeatureEnabled && baseSentences.length > 0) {
      fetchChapterCompanion(false);
    }
  }, [
    hasAICredentials,
    anyCompanionFeatureEnabled,
    chapter.chapterKey,
    settings.companion.genre,
    settings.ai.provider,
    settings.ai.model,
    baseSentences.length > 0,
  ]);

  const jumpToUnitId = (unitId: number, anchor?: string) => {
    if (totalCount === 0) return;
    let idx = -1;
    if (anchor && anchor.length >= 4) {
      idx = sentences.findIndex((s) => s.type === 'sentence' && s.text.includes(anchor));
    }
    if (idx === -1) {
      idx = sentences.findIndex((s) => s.id === unitId);
    }
    if (idx === -1) {
      // 兜底：找最接近的单元 id
      let bestDist = Infinity;
      sentences.forEach((s, i) => {
        const d = Math.abs(s.id - unitId);
        if (d < bestDist) {
          bestDist = d;
          idx = i;
        }
      });
    }
    if (idx === -1) return;

    setActiveIdx(idx);
    setPageIdx(Math.floor(idx / settings.pagedSize));
    programmaticScrollUntilRef.current = performance.now() + 650;
    window.setTimeout(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>(`[data-wf-idx="${idx}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 50);
  };

  const requestOnDemandExplain = async (sentenceIdx: number, customPhrase?: string) => {
    const target = sentences[sentenceIdx];
    const queryText = (customPhrase || target?.text || '').trim();
    if (!queryText) return;

    if (!hasAICredentials) {
      showExplainToast('使用「AI 讲人话」需要先在「设置 → AI 接口配置」填写 API Key 或连接本地 Ollama');
      openDrawer('ai');
      return;
    }

    setInlineExplains((prev) => ({ ...prev, [sentenceIdx]: { loading: true } }));
    const context = [sentences[sentenceIdx - 1]?.text, target?.text, sentences[sentenceIdx + 1]?.text]
      .filter(Boolean)
      .join(' ');

    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'WEREAD_FLOW_AI_EXPLAIN',
        text: queryText,
        context,
        ai: settings.ai,
      })) as { ok: boolean; explanation?: string; error?: string };

      setInlineExplains((prev) => ({
        ...prev,
        [sentenceIdx]: { text: res?.ok ? res.explanation : `解读失败：${res?.error || '请检查接口'}` },
      }));
    } catch (err) {
      setInlineExplains((prev) => ({
        ...prev,
        [sentenceIdx]: { text: `请求异常：${err instanceof Error ? err.message : String(err)}` },
      }));
    }
  };

  // 稳定回调引用：配合 memo(SentenceBlock) 让滚轮追焦只重绘相邻几句，长章全程 60fps
  const requestExplainRef = useRef(requestOnDemandExplain);
  requestExplainRef.current = requestOnDemandExplain;
  const handleSelectSentence = useCallback((i: number) => setActiveIdx(i), []);
  const handleHoverSentence = useCallback((i: number) => setHoveredIdx(i), []);
  const handleOpenNotesDrawer = useCallback(() => setNotesOpen(true), []);
  const handleRequestExplainCb = useCallback((i: number) => {
    requestExplainRef.current(i);
  }, []);
  const handleDismissExplainCb = useCallback((i: number) => {
    setInlineExplains((prev) => {
      const next = { ...prev };
      delete next[i];
      return next;
    });
  }, []);

  // #9：黄金上 1/3 视线带平稳托举（仅键盘推进/语音跟读触发；鼠标点击绝不乱滚）
  const keepActiveInGoldenBand = (idx: number) => {
    const root = scrollRef.current;
    if (!root) return;
    const el = root.querySelector<HTMLElement>(`[data-wf-idx="${idx}"]`);
    if (!el) return;
    const rootRect = root.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();

    if (settings.goldenAnchorScroll) {
      const delta = computeGoldenBandScrollDelta({
        viewportTop: rootRect.top,
        viewportHeight: rootRect.height,
        elTop: elRect.top,
        elBottom: elRect.bottom,
      });
      if (Math.abs(delta) >= 12) {
        programmaticScrollUntilRef.current = performance.now() + 560;
        root.scrollBy({ top: delta, behavior: 'smooth' });
      }
      return;
    }

    // 若用户关闭黄金带托举，仅在快掉出屏幕边缘时克制微挪
    if (elRect.bottom > rootRect.bottom - 110) {
      programmaticScrollUntilRef.current = performance.now() + 560;
      root.scrollBy({ top: rootRect.height * 0.42, behavior: 'smooth' });
    } else if (elRect.top < rootRect.top + 64) {
      programmaticScrollUntilRef.current = performance.now() + 560;
      root.scrollBy({ top: -rootRect.height * 0.42, behavior: 'smooth' });
    }
  };

  const activeCruiseMs = useMemo(() => {
    if (!cruising || totalCount === 0) return undefined;
    const cur = sentences[activeIdx];
    if (!cur) return undefined;
    const next = sentences[activeIdx + 1];
    return computeCruiseDurationMs({
      text: cur.text,
      type: cur.type,
      cruiseWpm: settings.cruiseWpm,
      isDialogue: cur.isDialogue,
      hasMarginNote: Boolean(settings.companion.showMarginNotes && cur.marginNote),
      nextIsNewParagraph: Boolean(next?.isNewParagraph),
    });
  }, [
    cruising,
    activeIdx,
    sentences,
    totalCount,
    settings.cruiseWpm,
    settings.companion.showMarginNotes,
  ]);

  // 智能呼吸巡航慢读主循环：动态停留 + 黄金视线托举 + 切后台/弹窗/划词自动礼让暂停
  useEffect(() => {
    if (!cruising) return;
    if (drawerOpen || catalogOpen || notesOpen || selectionMenu || thoughtDraft) {
      setCruising(false);
      return;
    }
    if (totalCount === 0 || !activeCruiseMs) return;

    const timer = window.setTimeout(() => {
      if (activeIdx < totalCount - 1) {
        const next = activeIdx + 1;
        setActiveIdx(next);
        setPageIdx(Math.floor(next / settings.pagedSize));
        if (settings.readingMode === 'spotlight' || settings.readingMode === 'free') {
          keepActiveInGoldenBand(next);
        }
      } else {
        setCruising(false);
        showExplainToast('本章巡航已到末尾，按 → 可进入下一章');
      }
    }, activeCruiseMs);

    return () => window.clearTimeout(timer);
  }, [
    cruising,
    activeIdx,
    activeCruiseMs,
    totalCount,
    settings.pagedSize,
    settings.readingMode,
    drawerOpen,
    catalogOpen,
    notesOpen,
    selectionMenu,
    thoughtDraft,
  ]);

  // 切换到其他标签页或软件时自动暂停巡航，防止离开时文字自己跑完
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) setCruising(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  const toggleCruise = () => {
    if (totalCount === 0) return;
    setCruising((prev) => {
      const next = !prev;
      if (next) {
        stopSpeech();
        if (settings.zenMode) {
          setZenPeekTop(false);
          setZenPeekBottom(false);
        }
        showExplainToast(
          `已开启「智能呼吸巡航」（${settings.cruiseWpm} 字/分）：按 [ / ] 随时调速，动滚轮或按 P 暂停`,
          3200
        );
      } else {
        showExplainToast('已暂停智能呼吸巡航（按 P 可继续）', 1800);
      }
      return next;
    });
  };

  const stopSpeech = () => {
    speakingRef.current = false;
    setSpeaking(false);
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  };

  // 舒缓语音伴读（按当前微段顺滑朗读，跟读焦点同步推进）
  const toggleSpeech = () => {
    if (!('speechSynthesis' in window)) {
      showExplainToast('当前浏览器不支持语音朗读');
      return;
    }
    if (speakingRef.current) {
      stopSpeech();
      showExplainToast('已停止语音伴读');
      return;
    }

    setCruising(false);
    speakingRef.current = true;
    setSpeaking(true);
    showExplainToast('已开启「舒缓语音伴读」：边听边看，焦点自动跟随当前微段推进');

    const speakAt = (i: number) => {
      if (!speakingRef.current || i >= sentences.length) {
        stopSpeech();
        return;
      }
      const cur = sentences[i];
      if (!cur || !cur.text) {
        speakAt(i + 1);
        return;
      }
      setActiveIdx(i);
      setPageIdx(Math.floor(i / settings.pagedSize));
      if (settings.readingMode === 'spotlight') keepActiveInGoldenBand(i);

      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(cur.text);
      utter.lang = 'zh-CN';
      utter.rate = 1.02;
      utter.onend = () => {
        if (!speakingRef.current) return;
        window.setTimeout(() => speakAt(i + 1), 220);
      };
      utter.onerror = () => stopSpeech();
      window.speechSynthesis.speak(utter);
    };

    speakAt(activeIdx);
  };

  const locatePhraseInOverlay = (phrase: string) => {
    const idx = sentences.findIndex(
      (s) => s.type === 'sentence' && findOverlapRangeInSentence(s.text, phrase) !== null
    );
    if (idx !== -1) {
      setActiveIdx(idx);
      setPageIdx(Math.floor(idx / settings.pagedSize));
      programmaticScrollUntilRef.current = performance.now() + 650;
      window.setTimeout(() => {
        const el = scrollRef.current?.querySelector<HTMLElement>(`[data-wf-idx="${idx}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
    } else {
      showExplainToast('该条划线位于其他章节');
    }
  };

  const handleContentMouseUp = (e: MouseEvent) => {
    const rootNode = (e.currentTarget as HTMLElement).getRootNode() as ShadowRoot | Document;
    const sel =
      typeof (rootNode as ShadowRoot & { getSelection?: () => Selection | null }).getSelection === 'function'
        ? (rootNode as ShadowRoot & { getSelection: () => Selection | null }).getSelection()
        : window.getSelection();

    const text = sel?.toString().replace(/\s+/g, '').trim() || '';
    if (!sel || text.length < 2 || sel.rangeCount === 0) {
      setSelectionMenu(null);
      return;
    }

    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setSelectionMenu(null);
      return;
    }

    const anchorEl =
      (sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement)?.closest<HTMLElement>(
        '[data-wf-idx]'
      );
    const sentenceIdx = anchorEl?.dataset.wfIdx ? Number(anchorEl.dataset.wfIdx) : activeIdx;

    setSelectionMenu({
      text: sel.toString().trim(),
      x: Math.max(165, Math.min(window.innerWidth - 165, rect.left + rect.width / 2)),
      y: Math.max(66, rect.top - 10),
      sentenceIdx,
    });
  };

  const handleCreateBookmark = async (style: UnderlineStyle) => {
    if (!selectionMenu) return;
    const targetText = selectionMenu.text;
    setSelectionMenu(null);
    window.getSelection()?.removeAllRanges();
    const res = await onAddBookmark(targetText, style);
    showExplainToast(res.synced ? '已添加划线并同步至你的微信读书账号' : '已添加划线并持久保存在本地');
  };

  const handleSubmitThought = async () => {
    if (!thoughtDraft || !thoughtDraft.content.trim()) return;
    const { abstractText, content } = thoughtDraft;
    setThoughtDraft(null);
    const res = await onAddReview(abstractText, content.trim());
    showExplainToast(res.synced ? '想法已发布并同步至微信读书' : '想法已保存至本地笔记');
  };

  // 键盘交互：静态分页 ←/→ 翻页，三句窗/聚光灯空格步进
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // 绝不拦截由 adapter 派发给微信读书原页的合成翻页键事件
      if (!e.isTrusted) return;

      const composedTarget = e.composedPath()[0] as HTMLElement | undefined;
      if (composedTarget && ['INPUT', 'TEXTAREA', 'SELECT'].includes(composedTarget.tagName)) {
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (thoughtDraft) setThoughtDraft(null);
        else if (selectionMenu) setSelectionMenu(null);
        else if (drawerOpen) setDrawerOpen(false);
        else if (catalogOpen) setCatalogOpen(false);
        else if (notesOpen) setNotesOpen(false);
        else onClose();
        return;
      }

      if (drawerOpen || catalogOpen || notesOpen || thoughtDraft) return;

      // #6：快捷键 F 一键切换真·无框纯净阅读（绝不拦截 Ctrl+F / Cmd+F 浏览器查找）
      if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const nextZen = !settings.zenMode;
        setZenPeekTop(false);
        setZenPeekBottom(false);
        applySettings(
          { ...settings, zenMode: nextZen },
          nextZen
            ? '已进入无框纯净阅读 · 鼠标移近顶/底边唤出工具栏 · 再按 F 恢复'
            : '已恢复常驻工具栏（随时按 F 一键隐身）'
        );
        return;
      }

      // 智能呼吸巡航慢读：P 启停，[ 减慢 / ] 加快
      if ((e.key === 'p' || e.key === 'P') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        toggleCruise();
        return;
      }

      if ((e.key === '[' || e.key === ']') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        const delta = e.key === ']' ? 40 : -40;
        const nextWpm = Math.max(200, Math.min(600, settings.cruiseWpm + delta));
        applySettings(
          { ...settings, cruiseWpm: nextWpm },
          `智能呼吸巡航语速已调至 ${nextWpm} 字/分${e.key === ']' ? '（稍快）' : '（稍慢）'}`
        );
        return;
      }

      if (settings.readingMode === 'paged') {
        if (e.key === 'ArrowRight' || e.code === 'Space') {
          e.preventDefault();
          e.stopPropagation();
          if (settings.zenMode) {
            setZenPeekTop(false);
            setZenPeekBottom(false);
          }
          if (pageIdx < totalPages - 1) {
            const nextP = pageIdx + 1;
            setPageIdx(nextP);
            setActiveIdx(nextP * settings.pagedSize);
          } else {
            const res = onNavigate('next');
            showExplainToast(res.hint);
          }
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          e.stopPropagation();
          if (settings.zenMode) {
            setZenPeekTop(false);
            setZenPeekBottom(false);
          }
          if (pageIdx > 0) {
            const prevP = pageIdx - 1;
            setPageIdx(prevP);
            setActiveIdx(prevP * settings.pagedSize);
          } else {
            const res = onNavigate('prev');
            showExplainToast(res.hint);
          }
        }
        return;
      }

      if (settings.readingMode === 'spotlight' || settings.readingMode === 'trio') {
        if (e.code === 'Space' || e.key === 'ArrowDown' || e.key === 'j' || e.key === 'J') {
          e.preventDefault();
          e.stopPropagation();
          if (settings.zenMode) {
            setZenPeekTop(false);
            setZenPeekBottom(false);
          }
          if (activeIdx < totalCount - 1) {
            const next = activeIdx + 1;
            setActiveIdx(next);
            if (settings.readingMode === 'spotlight') keepActiveInGoldenBand(next);
          } else {
            const res = onNavigate('next');
            showExplainToast(res.hint);
          }
        } else if (e.key === 'ArrowUp' || e.key === 'k' || e.key === 'K') {
          e.preventDefault();
          e.stopPropagation();
          if (settings.zenMode) {
            setZenPeekTop(false);
            setZenPeekBottom(false);
          }
          if (activeIdx > 0) {
            const prev = activeIdx - 1;
            setActiveIdx(prev);
            if (settings.readingMode === 'spotlight') keepActiveInGoldenBand(prev);
          } else {
            const res = onNavigate('prev');
            showExplainToast(res.hint);
          }
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          const res = onNavigate('next');
          showExplainToast(res.hint);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const res = onNavigate('prev');
          showExplainToast(res.hint);
        }
      } else {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          const res = onNavigate('next');
          showExplainToast(res.hint);
        } else if (e.key === 'ArrowLeft') {
          e.preventDefault();
          const res = onNavigate('prev');
          showExplainToast(res.hint);
        }
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    settings,
    drawerOpen,
    catalogOpen,
    notesOpen,
    selectionMenu,
    thoughtDraft,
    activeIdx,
    pageIdx,
    totalCount,
    totalPages,
  ]);

  const progressRatio =
    totalCount > 0
      ? settings.readingMode === 'paged'
        ? Math.min(100, Math.round(((pageIdx + 1) / totalPages) * 100))
        : Math.min(100, Math.round(((activeIdx + 1) / totalCount) * 100))
      : 0;

  const navNextLabel = chapter.layoutMode === 'horizontal' ? '下一页' : '下一章';
  const navPrevLabel = chapter.layoutMode === 'horizontal' ? '上一页' : '上一章';

  const cycleReflowMode = () => {
    const order: ReflowMode[] = ['cascade', 'editorial', 'strict', 'original'];
    const next = order[(order.indexOf(settings.reflowMode) + 1) % order.length];
    const explainMap: Record<ReflowMode, string> = {
      cascade:
        '已切至「意群呼吸断行」：按人眼一次注视（8~18 字）的自然语意气口顺流排句，分词保护绝不劈词，目光垂直滑读最省力',
      editorial:
        '已切至「编辑级语义微段」：按逻辑转折、对话、时空转换与话题链回指切分，均衡每段为 2~3 行',
      strict: '已切至「纯净一句一段」：完整按句拆分，仅超 80 字复句在强语法处同块换行',
      original: '已切至「原书自然段」：保持原书原始段落，方便随时对照重排效果',
    };
    applySettings({ ...settings, reflowMode: next }, explainMap[next]);
  };

  const reflowShortLabel: Record<ReflowMode, string> = {
    cascade: '意群呼吸',
    editorial: '编辑微段',
    strict: '一句一段',
    original: '原书段落',
  };

  const toggleCompanionFlag = (
    key: 'showChapterMap' | 'showMarginNotes' | 'showGlossaryHover',
    onMsg: string,
    offMsg: string
  ) => {
    const nextVal = !settings.companion[key];
    applySettings(
      {
        ...settings,
        companion: { ...settings.companion, [key]: nextVal },
      },
      nextVal ? onMsg : offMsg
    );
  };

  const chapterMapElement = settings.companion.showChapterMap ? (
    <ChapterMapCard
      data={companionData}
      loading={companionLoading}
      error={companionError}
      hasApiKey={hasAICredentials}
      theme={theme}
      showGlossary={settings.companion.showGlossaryHover}
      onJumpToUnit={jumpToUnitId}
      onRefresh={() => fetchChapterCompanion(true)}
      onOpenAISettings={() => openDrawer('ai')}
    />
  ) : null;

  const paperGrainOpacity =
    settings.theme === 'snow' ? '0.024' : settings.theme === 'ivory' ? '0.032' : '0.028';
  const vignetteEdge =
    settings.theme === 'snow'
      ? 'rgba(42, 36, 28, 0.032)'
      : settings.theme === 'ivory'
        ? 'rgba(72, 54, 30, 0.052)'
        : 'rgba(0, 0, 0, 0.24)';

  // #4 动态检测右侧留白是否足以完整放下 220px 书边眉批（28px 间距 + 220px 宽 + 16px 边距 = 264px）
  const hasWideMarginSpace = (viewportWidth - settings.contentWidth) / 2 >= 264;

  const overlayClasses = [
    'wf-overlay',
    settings.paperTexture ? 'wf-paper-texture' : '',
    settings.zenMode ? 'wf-zen-active' : '',
    zenPeekTop ? 'wf-zen-peek-top' : '',
    zenPeekBottom ? 'wf-zen-peek-bottom' : '',
    !hasWideMarginSpace ? 'wf-margin-inline' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      class={overlayClasses}
      style={{
        backgroundColor: theme.bg,
        color: theme.text,
        ['--wf-body-font' as string]: resolvedFont,
        ['--wf-surface' as string]: theme.surface,
        ['--wf-border' as string]: theme.border,
        ['--wf-text' as string]: theme.text,
        ['--wf-muted' as string]: theme.muted,
        ['--wf-accent' as string]: theme.accent,
        ['--wf-accent-soft' as string]: theme.accentSoft,
        ['--wf-margin-text' as string]: theme.marginNoteText,
        ['--wf-margin-line' as string]: theme.marginNoteLine,
        ['--wf-glossary-line' as string]: theme.glossaryUnderline,
        ['--wf-popular-line' as string]: theme.popularUnderline,
        ['--wf-paper-grain' as string]: paperGrainOpacity,
        ['--wf-vignette-edge' as string]: vignetteEdge,
        ['--wf-cruise-bar' as string]: theme.spotlightBar,
      }}
    >
      {/* 极细 2px 去焦虑顶线 */}
      <div class="wf-progress-track">
        <div
          class="wf-progress-fill"
          style={{ width: `${progressRatio}%`, backgroundColor: theme.accent }}
        />
      </div>

      {/* 清爽极简顶栏 */}
      <header
        class={`wf-header ${chromeDimmed ? 'wf-chrome-dimmed' : ''}`}
        style={{ backgroundColor: theme.chrome, borderColor: theme.border }}
      >
        <div class="wf-header-left">
          <button
            class="wf-btn"
            style={{ borderColor: theme.border }}
            onClick={onClose}
            title="退出重排模式，返回微信读书原版（Esc）"
          >
            <IconArrowLeft size={14} />
            <span>原版</span>
          </button>
          <button
            class="wf-icon-btn"
            style={{ borderColor: theme.border }}
            onClick={() => setCatalogOpen(true)}
            title="打开全书目录直接跳转章节"
          >
            <IconBookList size={15} />
          </button>
          <span class="wf-title-text">
            {chapter.bookTitle} · {chapter.chapterTitle}
          </span>
        </div>

        {/* 正中：四大阅读模式一键切换（每次切换给出清晰说明） */}
        <div class="wf-header-center">
          <div class="wf-segmented" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
            {(
              [
                ['spotlight', '柔光聚光灯'],
                ['paged', '静态分页'],
                ['trio', '三句专注窗'],
                ['free', '自由阅读'],
              ] as Array<[ReadingMode, string]>
            ).map(([mode, label]) => {
              const active = settings.readingMode === mode;
              return (
                <button
                  key={mode}
                  class="wf-seg-btn"
                  style={{
                    backgroundColor: active ? theme.activeBg : 'transparent',
                    color: active ? theme.text : theme.muted,
                    fontWeight: active ? 600 : 400,
                  }}
                  title={MODE_EXPLAINS[mode]}
                  onClick={() => applySettings({ ...settings, readingMode: mode }, MODE_EXPLAINS[mode])}
                >
                  {label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 右侧：3 套经典纸色圆点 + 笔记 + 刷新 + 设置 */}
        <div class="wf-header-right">
          <div class="wf-swatch-group" title="切换经典纸色">
            {(
              [
                ['snow', '#FCFBF8', '#D8D3C8'],
                ['ivory', '#F5EFE2', '#D4C8B2'],
                ['ink', '#1C1C1E', '#48484C'],
              ] as Array<[ThemeId, string, string]>
            ).map(([tid, bg, bd]) => {
              const active = settings.theme === tid;
              return (
                <button
                  key={tid}
                  class="wf-swatch-dot"
                  style={{
                    backgroundColor: bg,
                    border: `1px solid ${bd}`,
                    boxShadow: active ? `0 0 0 2px ${theme.bg}, 0 0 0 3.5px ${theme.accent}` : 'none',
                  }}
                  title={`${THEMES[tid].name}：${THEMES[tid].desc}`}
                  onClick={() =>
                    applySettings(
                      { ...settings, theme: tid },
                      `已切至「${THEMES[tid].name}」：${THEMES[tid].desc}`
                    )
                  }
                />
              );
            })}
          </div>

          <button
            class="wf-btn"
            style={{ borderColor: theme.border }}
            onClick={() => setNotesOpen(true)}
            title="查看你的个人划线、想法及书友热门划线"
          >
            <IconNote size={14} />
            <span>笔记{bookmarks.length + reviews.length > 0 ? ` (${bookmarks.length + reviews.length})` : ''}</span>
          </button>

          <button
            class="wf-icon-btn"
            style={{ borderColor: theme.border }}
            onClick={() => {
              onRefresh();
              onRefreshNotes();
              showExplainToast('已重新同步当前页面文字与划线笔记');
            }}
            title="重新抓取当前章节文字与划线"
          >
            <IconRefresh size={14} />
          </button>

          <button
            class="wf-icon-btn"
            style={{
              borderColor: settings.zenMode ? theme.accent : theme.border,
              backgroundColor: settings.zenMode ? theme.activeBg : 'transparent',
              color: settings.zenMode ? theme.accent : theme.text,
            }}
            onClick={() => {
              const nextZen = !settings.zenMode;
              setZenPeekTop(false);
              setZenPeekBottom(false);
              applySettings(
                { ...settings, zenMode: nextZen },
                nextZen
                  ? '已进入无框纯净阅读 · 鼠标移近顶/底边唤出工具栏 · 再按 F 恢复'
                  : '已恢复常驻工具栏（随时按 F 一键隐身）'
              );
            }}
            title={
              settings.zenMode
                ? '退出无框纯净模式（快捷键 F）'
                : '进入真·无框纯净阅读（快捷键 F）：完全隐去顶底栏，鼠标移至屏幕顶/底边缘呼出'
            }
          >
            {settings.zenMode ? <IconZenExit size={14} /> : <IconZen size={14} />}
          </button>

          <button
            class="wf-btn"
            style={{ borderColor: theme.border, backgroundColor: theme.surface }}
            onClick={() => openDrawer('reading')}
            title="打开详细设置面板（含每一项功能的中文说明、字体与 AI 伴读配置）"
          >
            <IconSliders size={14} />
            <span>设置</span>
          </button>
        </div>
      </header>

      {/* 清晰操作说明提示条 */}
      {toast && (
        <div
          class="wf-toast-explain"
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.text,
          }}
        >
          {toast}
        </div>
      )}

      {/* 划词浮窗 */}
      {selectionMenu && (
        <div
          class="wf-selection-menu"
          style={{
            left: `${selectionMenu.x}px`,
            top: `${selectionMenu.y}px`,
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.text,
          }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button class="wf-btn" onClick={() => handleCreateBookmark('marker')}>
            马克笔
          </button>
          <button class="wf-btn" onClick={() => handleCreateBookmark('wave')}>
            波浪线
          </button>
          <button class="wf-btn" onClick={() => handleCreateBookmark('line')}>
            直线
          </button>
          <span class="wf-divider-v" />
          <button
            class="wf-btn"
            style={{ fontWeight: 600, color: theme.accent }}
            onClick={() => {
              setThoughtDraft({ abstractText: selectionMenu.text, content: '' });
              setSelectionMenu(null);
            }}
          >
            写想法
          </button>
          {settings.companion.enableOnDemandExplain && (
            <button
              class="wf-btn"
              style={{ color: theme.accent }}
              onClick={() => {
                const { sentenceIdx, text } = selectionMenu;
                setSelectionMenu(null);
                window.getSelection()?.removeAllRanges();
                requestOnDemandExplain(sentenceIdx, text);
              }}
            >
              <IconSparkle size={12} />
              <span>讲人话</span>
            </button>
          )}
          <button
            class="wf-btn"
            onClick={() => {
              const ratio = totalCount > 1 ? selectionMenu.sentenceIdx / (totalCount - 1) : 0;
              const txt = selectionMenu.text;
              setSelectionMenu(null);
              onLocateInNative(ratio, txt);
            }}
          >
            原版定位
          </button>
          <button
            class="wf-btn"
            onClick={() => {
              navigator.clipboard?.writeText(selectionMenu.text).catch(() => {});
              setSelectionMenu(null);
              showExplainToast('已复制选中的文字');
            }}
          >
            复制
          </button>
        </div>
      )}

      {/* 写想法弹窗 */}
      {thoughtDraft && (
        <div class="wf-modal-backdrop" onClick={() => setThoughtDraft(null)}>
          <div
            class="wf-modal-card"
            style={{ backgroundColor: theme.surface, borderColor: theme.border, color: theme.text }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>记录想法</strong>
              <button class="wf-icon-btn" onClick={() => setThoughtDraft(null)}>
                <IconClose size={14} />
              </button>
            </div>
            <div
              style={{
                fontSize: '12px',
                color: theme.muted,
                borderLeft: `2px solid ${theme.spotlightBar}`,
                paddingLeft: '10px',
                lineHeight: 1.6,
              }}
            >
              “{thoughtDraft.abstractText}”
            </div>
            <textarea
              class="wf-textarea"
              style={{ borderColor: theme.border, backgroundColor: theme.bg }}
              placeholder="写下你的思考、灵感或批注…"
              value={thoughtDraft.content}
              autoFocus
              onInput={(e) =>
                setThoughtDraft({
                  ...thoughtDraft,
                  content: (e.target as HTMLTextAreaElement).value,
                })
              }
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
              <button class="wf-btn" style={{ borderColor: theme.border }} onClick={() => setThoughtDraft(null)}>
                取消
              </button>
              <button
                class="wf-btn"
                style={{
                  borderColor: theme.accent,
                  backgroundColor: theme.activeBg,
                  color: theme.accent,
                  fontWeight: 600,
                }}
                onClick={handleSubmitThought}
              >
                保存并同步
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 主书页阅读舞台 */}
      <div
        class="wf-scroll-area"
        ref={scrollRef}
        onMouseUp={handleContentMouseUp}
        onWheel={() => {
          if (cruising) {
            setCruising(false);
            showExplainToast('已检测手动滚动，自动暂停巡航（按 P 继续）', 2000);
          }
        }}
        onScroll={() => {
          if (selectionMenu) setSelectionMenu(null);

          const isUserScroll = performance.now() >= programmaticScrollUntilRef.current;

          // #6 无框纯净模式下，用户主动滑动滚轮立即收起边缘浮出的工具栏，画面更利落
          if (settings.zenMode && isUserScroll && (zenPeekTop || zenPeekBottom)) {
            setZenPeekTop(false);
            setZenPeekBottom(false);
          }

          // 滚轮自动追焦：仅在柔光聚光灯 + 用户主动滚动（非键盘/跳转程序滚动）时触发
          if (
            settings.readingMode !== 'spotlight' ||
            !settings.scrollAutoFocus ||
            !isUserScroll
          ) {
            return;
          }

          if (scrollRafRef.current !== null) return;
          scrollRafRef.current = window.requestAnimationFrame(() => {
            scrollRafRef.current = null;
            const root = scrollRef.current;
            if (!root || performance.now() < programmaticScrollUntilRef.current) return;

            const rootRect = root.getBoundingClientRect();
            const nodes = root.querySelectorAll<HTMLElement>('[data-wf-idx]');
            const items: Array<{ idx: number; top: number; bottom: number }> = [];
            for (const el of nodes) {
              const r = el.getBoundingClientRect();
              if (r.bottom < rootRect.top - 80 || r.top > rootRect.bottom + 80) continue;
              const idx = Number(el.dataset.wfIdx);
              if (!Number.isNaN(idx)) items.push({ idx, top: r.top, bottom: r.bottom });
            }

            const targetIdx = findSentenceAtGoldenLine({
              viewportTop: rootRect.top,
              viewportHeight: rootRect.height,
              scrollTop: root.scrollTop,
              currentIdx: activeIdxRef.current,
              items,
            });
            if (targetIdx !== null && targetIdx !== activeIdxRef.current) {
              setActiveIdx(targetIdx);
            }
          });
        }}
      >
        {totalCount === 0 ? (
          <div class="wf-empty-box" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
            <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '8px' }}>
              暂未捕获到本页正文文字
            </div>
            <p style={{ fontSize: '13px', color: theme.muted, margin: '0 0 16px' }}>
              若刚更新完插件前页面已经打开，请先刷新一次微信读书网页，让抓取模块从头介入即可。
            </p>
            <div style={{ display: 'flex', justifyContent: 'center', gap: '10px' }}>
              <button
                class="wf-btn"
                style={{ borderColor: theme.accent, backgroundColor: theme.activeBg, color: theme.accent }}
                onClick={onRefresh}
              >
                重新抓取
              </button>
              <button class="wf-btn" style={{ borderColor: theme.border }} onClick={() => window.location.reload()}>
                刷新页面
              </button>
            </div>
          </div>
        ) : settings.readingMode === 'trio' ? (
          /* ===== 视图 3：中央三句专注窗（0px 滚动，原地柔和淡换） ===== */
          (() => {
            const cur = sentences[activeIdx] || sentences[0];
            const prev = activeIdx > 0 ? sentences[activeIdx - 1] : null;
            const next = activeIdx < totalCount - 1 ? sentences[activeIdx + 1] : null;

            return (
              <div
                class="wf-trio-stage"
                style={{ maxWidth: `${settings.contentWidth}px`, fontFamily: resolvedFont }}
              >
                <div
                  style={{
                    minHeight: '72px',
                    display: 'flex',
                    alignItems: 'flex-end',
                    paddingBottom: '16px',
                    fontSize: `${Math.max(15, settings.fontSize - 2)}px`,
                    lineHeight: 1.9,
                    opacity: 0.34,
                    cursor: prev ? 'pointer' : 'default',
                  }}
                  onClick={() => prev && setActiveIdx(activeIdx - 1)}
                >
                  {prev?.text}
                </div>

                <div
                  key={`trio-${cur.id}`}
                  data-wf-idx={activeIdx}
                  class="wf-trio-active wf-sentence wf-is-active"
                  style={{
                    padding: '22px 20px',
                    margin: '6px 0',
                    borderRadius: '12px',
                    borderTop: `1px solid ${theme.border}`,
                    borderBottom: `1px solid ${theme.border}`,
                    fontSize: `${settings.fontSize + 1.5}px`,
                    lineHeight: 2.04,
                    color: theme.text,
                  }}
                >
                  {renderCleanSentenceSpans(
                    cur,
                    settings.companion.showGlossaryHover,
                    settings.showPopularHighlights,
                    settings.showUserBookmarks,
                    settings.cascadeIndent
                  )}
                  {settings.companion.showMarginNotes && cur.marginNote && (
                    <aside class="wf-margin-note" aria-label="AI 书边眉批">
                      <span class="wf-margin-tag">{cur.marginNote.tag}</span>
                      <span>{cur.marginNote.note}</span>
                    </aside>
                  )}
                  {cruising && activeCruiseMs && (
                    <span
                      key={`trio-cf-${cur.id}-${activeCruiseMs}`}
                      class="wf-cruise-filament"
                      style={{ animationDuration: `${activeCruiseMs}ms` }}
                      aria-hidden="true"
                    />
                  )}
                </div>

                <div
                  style={{
                    minHeight: '72px',
                    display: 'flex',
                    alignItems: 'flex-start',
                    paddingTop: '16px',
                    fontSize: `${Math.max(15, settings.fontSize - 2)}px`,
                    lineHeight: 1.9,
                    opacity: 0.42,
                    cursor: next ? 'pointer' : 'default',
                  }}
                  onClick={() => next && setActiveIdx(activeIdx + 1)}
                >
                  {next?.text}
                </div>

                <div
                  class="wf-chapter-footer"
                  style={{ borderColor: theme.border, color: theme.muted, marginTop: '36px' }}
                >
                  <button
                    class="wf-btn"
                    style={{ borderColor: theme.border }}
                    onClick={() => {
                      if (activeIdx > 0) setActiveIdx(activeIdx - 1);
                      else showExplainToast(onNavigate('prev').hint);
                    }}
                  >
                    ↑ 上一段
                  </button>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                    {activeIdx + 1} / {totalCount}
                  </span>
                  <button
                    class="wf-btn"
                    style={{ borderColor: theme.accent, color: theme.accent, fontWeight: 600 }}
                    onClick={() => {
                      if (activeIdx < totalCount - 1) setActiveIdx(activeIdx + 1);
                      else showExplainToast(onNavigate('next').hint);
                    }}
                  >
                    下一段 (空格) ↓
                  </button>
                </div>
              </div>
            );
          })()
        ) : settings.readingMode === 'paged' ? (
          /* ===== 视图 2：静态纸书分页（整页绝对静止 + 鼠标柔光） ===== */
          (() => {
            const safePage = Math.min(pageIdx, totalPages - 1);
            const start = safePage * settings.pagedSize;
            const slice = sentences.slice(start, start + settings.pagedSize);
            return (
              <div
                class={`wf-content-column ${
                  settings.hoverSoftFocusInPaged ? 'wf-hover-focus' : ''
                } ${hoveredIdx !== null ? 'wf-is-hovering' : ''}`}
                style={{
                  maxWidth: `${settings.contentWidth}px`,
                  fontSize: `${settings.fontSize}px`,
                }}
                onMouseLeave={() => setHoveredIdx(null)}
              >
                {safePage === 0 && chapterMapElement}

                {slice.map((s, localIdx) => {
                  const globalIdx = start + localIdx;
                  const isCascade = settings.reflowMode === 'cascade';
                  return (
                    <div key={`${chapter.chapterKey}-${s.id}`}>
                      {localIdx > 0 &&
                        s.isNewParagraph &&
                        !isCascade &&
                        settings.reflowMode !== 'original' &&
                        s.type === 'sentence' && (
                          <div class="wf-para-divider" style={{ color: theme.muted }} aria-hidden="true">
                            · · ·
                          </div>
                        )}
                      <SentenceBlock
                        sentence={s}
                        index={globalIdx}
                        isActive={globalIdx === activeIdx}
                        isHovered={hoveredIdx === globalIdx}
                        theme={theme}
                        showMarginNotes={settings.companion.showMarginNotes}
                        showGlossaryHover={settings.companion.showGlossaryHover}
                        showUserBookmarks={settings.showUserBookmarks}
                        showPopularHighlights={settings.showPopularHighlights}
                        isSpotlightMode={false}
                        isCascadeMode={isCascade}
                        cascadeIndent={settings.cascadeIndent}
                        isFirstInPage={localIdx === 0}
                        sentenceGap={settings.sentenceGap}
                        cruiseDurationMs={globalIdx === activeIdx ? activeCruiseMs : undefined}
                        enableOnDemandExplain={settings.companion.enableOnDemandExplain}
                        inlineExplanation={inlineExplains[globalIdx]}
                        onSelect={handleSelectSentence}
                        onMouseEnter={handleHoverSentence}
                        onOpenNotes={handleOpenNotesDrawer}
                        onRequestExplain={handleRequestExplainCb}
                        onDismissExplain={handleDismissExplainCb}
                      />
                    </div>
                  );
                })}

                <div class="wf-chapter-footer" style={{ borderColor: theme.border, color: theme.muted }}>
                  <button
                    class="wf-btn"
                    style={{ borderColor: theme.border }}
                    onClick={() => {
                      if (safePage > 0) {
                        setPageIdx(safePage - 1);
                        setActiveIdx((safePage - 1) * settings.pagedSize);
                      } else {
                        showExplainToast(onNavigate('prev').hint);
                      }
                    }}
                  >
                    ← {safePage > 0 ? '上一页' : navPrevLabel}
                  </button>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                    第 {safePage + 1} / {totalPages} 页 · 画面静止不滚动
                  </span>
                  <button
                    class="wf-btn"
                    style={{ borderColor: theme.accent, color: theme.accent, fontWeight: 600 }}
                    onClick={() => {
                      if (safePage < totalPages - 1) {
                        setPageIdx(safePage + 1);
                        setActiveIdx((safePage + 1) * settings.pagedSize);
                      } else {
                        showExplainToast(onNavigate('next').hint);
                      }
                    }}
                  >
                    {safePage < totalPages - 1 ? '下一页' : navNextLabel} →
                  </button>
                </div>
              </div>
            );
          })()
        ) : (
          /* ===== 视图 1（柔光聚光灯） & 视图 4（自由阅读） ===== */
          <div
            class="wf-content-column"
            style={{
              maxWidth: `${settings.contentWidth}px`,
              fontSize: `${settings.fontSize}px`,
            }}
          >
            {chapterMapElement}

            {sentences.map((s, idx) => {
              const isCascade = settings.reflowMode === 'cascade';
              return (
                <div key={`${chapter.chapterKey}-${s.id}`}>
                  {idx > 0 &&
                    s.isNewParagraph &&
                    !isCascade &&
                    settings.reflowMode !== 'original' &&
                    s.type === 'sentence' && (
                      <div class="wf-para-divider" style={{ color: theme.muted }} aria-hidden="true">
                        · · ·
                      </div>
                    )}
                  <SentenceBlock
                    sentence={s}
                    index={idx}
                    isActive={idx === activeIdx}
                    haloOpacity={
                      settings.readingMode === 'spotlight' ? getWarmRippleOpacity(idx, activeIdx) : undefined
                    }
                    theme={theme}
                    showMarginNotes={settings.companion.showMarginNotes}
                    showGlossaryHover={settings.companion.showGlossaryHover}
                    showUserBookmarks={settings.showUserBookmarks}
                    showPopularHighlights={settings.showPopularHighlights}
                    isSpotlightMode={settings.readingMode === 'spotlight'}
                    isCascadeMode={isCascade}
                    cascadeIndent={settings.cascadeIndent}
                    isFirstInPage={idx === 0}
                    sentenceGap={settings.sentenceGap}
                    cruiseDurationMs={idx === activeIdx ? activeCruiseMs : undefined}
                    enableOnDemandExplain={settings.companion.enableOnDemandExplain}
                    inlineExplanation={inlineExplains[idx]}
                    onSelect={handleSelectSentence}
                    onOpenNotes={handleOpenNotesDrawer}
                    onRequestExplain={handleRequestExplainCb}
                    onDismissExplain={handleDismissExplainCb}
                  />
                </div>
              );
            })}

            {/* 底部翻页导航 */}
            <div class="wf-chapter-footer" style={{ borderColor: theme.border, color: theme.muted }}>
              <button
                class="wf-btn"
                style={{ borderColor: theme.border }}
                onClick={() => showExplainToast(onNavigate('prev').hint)}
              >
                ← {navPrevLabel}
              </button>
              <span style={{ fontSize: '11.5px' }}>
                {companionData
                  ? `精装伴读 · ${companionData.marginNotes.length} 条书边眉批 · ${companionData.glossary.length} 个悬停词条`
                  : '纯净纸书排版'}
              </span>
              <button
                class="wf-btn"
                style={{ borderColor: theme.accent, color: theme.accent, fontWeight: 600 }}
                onClick={() => showExplainToast(onNavigate('next').hint)}
              >
                {navNextLabel} →
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 极简底部胶囊条（每个按钮点击均给出清晰说明） */}
      <div
        class={`wf-floating-bar ${chromeDimmed ? 'wf-chrome-dimmed' : ''}`}
        style={{ backgroundColor: theme.chrome, borderColor: theme.border }}
      >
        <button
          class="wf-btn"
          style={{
            color: settings.reflowMode !== 'original' ? theme.accent : theme.muted,
            backgroundColor: settings.reflowMode !== 'original' ? theme.activeBg : 'transparent',
            fontWeight: 600,
          }}
          title="切换段落重排方式：意群呼吸断行 / 编辑微段 / 一句一段 / 原书段落"
          onClick={cycleReflowMode}
        >
          <span>重排：{reflowShortLabel[settings.reflowMode]}</span>
        </button>

        {settings.reflowMode === 'cascade' && (
          <button
            class="wf-btn"
            style={{
              color: settings.cascadeIndent ? theme.accent : theme.muted,
              backgroundColor: settings.cascadeIndent ? theme.activeBg : 'transparent',
            }}
            title="切换意群断行样式：轻阶梯缩进（层次分明）或 齐左诗行（整齐顺读）"
            onClick={() => {
              const next = !settings.cascadeIndent;
              applySettings(
                { ...settings, cascadeIndent: next },
                next
                  ? '已切至「意群阶梯缩进」：句首齐左领起，后续意群轻退半步，层级一目了然'
                  : '已切至「意群齐左诗行」：所有呼吸短行整齐左对齐，垂直滑读更利落'
              );
            }}
          >
            <span>{settings.cascadeIndent ? '阶梯缩进' : '齐左诗行'}</span>
          </button>
        )}

        <span class="wf-divider-v" />

        {hasAICredentials ? (
          <>
            <button
              class="wf-btn"
              style={{
                color: settings.companion.showChapterMap ? theme.accent : theme.muted,
                backgroundColor: settings.companion.showChapterMap ? theme.activeBg : 'transparent',
              }}
              title="开关章首 15 秒导读地图与路标跳转"
              onClick={() =>
                toggleCompanionFlag(
                  'showChapterMap',
                  '已开启「15 秒导读地图」：章首显示全章一句话概览与可点击路标',
                  '已收起「15 秒导读地图」'
                )
              }
            >
              <span>导读图</span>
            </button>

            <button
              class="wf-btn"
              style={{
                color: settings.companion.showMarginNotes ? theme.accent : theme.muted,
                backgroundColor: settings.companion.showMarginNotes ? theme.activeBg : 'transparent',
              }}
              title="开关右侧空白处的铅笔眉批"
              onClick={() =>
                toggleCompanionFlag(
                  'showMarginNotes',
                  '已开启「书边铅笔眉批」：关键段落右侧留白处展示极简点评，不打扰正文',
                  '已隐藏「书边铅笔眉批」'
                )
              }
            >
              <IconSparkle size={12} />
              <span>书边眉批</span>
            </button>

            <button
              class="wf-btn"
              style={{
                color: settings.companion.showGlossaryHover ? theme.accent : theme.muted,
                backgroundColor: settings.companion.showGlossaryHover ? theme.activeBg : 'transparent',
              }}
              title="开关人物与概念悬停小词典（淡点虚线，悬停即看）"
              onClick={() =>
                toggleCompanionFlag(
                  'showGlossaryHover',
                  '已开启「人物/概念小词典」：鼠标轻悬正文中的淡点虚线词即可查看解释卡片',
                  '已关闭正文人物/概念悬停提示'
                )
              }
            >
              <span>人名词典</span>
            </button>
          </>
        ) : (
          <button
            class="wf-btn"
            style={{ color: theme.muted }}
            title="接入 AI 接口后可启用 15 秒导读地图、书边眉批与人物小词典"
            onClick={() => {
              openDrawer('ai');
              showExplainToast('填写任意大模型接口即可启用伴读地图、书边眉批与人物小词典');
            }}
          >
            <IconSparkle size={12} />
            <span>AI 伴读</span>
          </button>
        )}

        <span class="wf-divider-v" />

        <button
          class="wf-btn"
          style={{
            color: cruising ? theme.accent : theme.text,
            backgroundColor: cruising ? theme.activeBg : 'transparent',
            fontWeight: cruising ? 600 : 500,
          }}
          title="智能呼吸巡航慢读（快捷键 P，[ / ] 调速）：按句长与文言/眉批密度自动推进"
          onClick={toggleCruise}
        >
          {cruising ? <IconPause size={12} /> : <IconPlay size={12} />}
          <span>{cruising ? '暂停巡航' : '巡航'}</span>
        </button>

        <button
          class="wf-btn"
          style={{
            color: speaking ? theme.accent : theme.text,
            backgroundColor: speaking ? theme.activeBg : 'transparent',
          }}
          title="舒缓语音伴读：边听边看，焦点跟随当前微段推进"
          onClick={toggleSpeech}
        >
          {speaking ? <IconStop size={13} /> : <IconVolume size={13} />}
          <span>{speaking ? '停止朗读' : '朗读'}</span>
        </button>

        <button
          class="wf-btn"
          style={{ color: theme.text }}
          title="点击直接打开字体选择或导入本地字体"
          onClick={() => openDrawer('fonts')}
        >
          <span>字体：{fontDisplayLabel}</span>
        </button>
      </div>

      {/* 目录抽屉 */}
      <CatalogDrawer
        open={catalogOpen}
        chapters={chapters}
        currentChapterTitle={chapter.chapterTitle}
        theme={theme}
        onJump={(ch) => showExplainToast(onJumpChapter(ch).hint)}
        onClose={() => setCatalogOpen(false)}
      />

      {/* 笔记与划线抽屉 */}
      <NotesDrawer
        open={notesOpen}
        theme={theme}
        bookmarks={bookmarks}
        reviews={reviews}
        popularHighlights={popularHighlights}
        onLocateText={locatePhraseInOverlay}
        onDeleteBookmark={async (id) => {
          await onDeleteBookmark(id);
          showExplainToast('已移除该条划线');
        }}
        onRefreshNotes={() => {
          onRefreshNotes();
          showExplainToast('正在同步微信读书划线与书友热门标注…');
        }}
        onClose={() => setNotesOpen(false)}
      />

      {/* 清晰分组设置抽屉 */}
      <SettingsDrawer
        open={drawerOpen}
        initialTab={drawerTab}
        settings={settings}
        theme={theme}
        bookMeta={bookMeta}
        importedFonts={importedFonts}
        companionStatus={companionStatus}
        onChange={applySettings}
        onImportedFontsChange={setImportedFonts}
        onTriggerCompanion={(force) => fetchChapterCompanion(force)}
        onClose={() => setDrawerOpen(false)}
      />
    </div>
  );
}
