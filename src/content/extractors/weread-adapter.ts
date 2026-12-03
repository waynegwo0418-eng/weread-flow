import type {
  BookReviewNote,
  CanvasGlyphRecord,
  ChapterCatalogItem,
  ExtractedBlock,
  ExtractedChapter,
  PopularHighlight,
  UnderlineStyle,
  UserBookmark,
  WeReadBookMeta,
  WeReadLayoutMode,
} from '../../shared/types';
import { rebuildBlocksFromCanvases } from './canvas-rebuilder';
import { extractCatalogFromDom, findMatchingCatalogDomItem } from './catalog-extractor';
import { extractBlocksFromDom } from './dom-extractor';
import {
  loadLocalBookmarks,
  loadLocalReviews,
  parseWeReadBestBookmarks,
  parseWeReadBookmarks,
  parseWeReadReviews,
  removeLocalBookmark,
  saveLocalBookmark,
  saveLocalReview,
} from '../weread/notes-bridge';

/**
 * 微信读书网页版统一适配层 v2：
 * 1. DOM + Canvas 双引擎正文提取
 * 2. 滚动模式 + 翻页模式双导航同步 + 目录跳章
 * 3. 官方字体与书籍元数据捕获
 * 4. 方案 A（同源微信读书划线/热门划线/想法同步 + 本地持久化）+ 方案 B（原版定位兜底）
 */
export class WeReadAdapter {
  private canvasStore = new Map<string, CanvasGlyphRecord[]>();
  /** 竖向滚动模式下按文档纵坐标归档当前章全部 Canvas 切片，防止懒渲染/虚拟卸载丢内容 */
  private scrollCanvasSlices: Array<{
    docTop: number;
    docLeft: number;
    canvasId: string;
    glyphs: CanvasGlyphRecord[];
  }> = [];
  private scrollArchiveScope = '';
  private hydratedScopes = new Set<string>();
  private hydrationToken = 0;
  private hydrating = false;
  private awaitingChapterNav = false;
  private observerTimer: number | null = null;
  private changeListeners = new Set<() => void>();
  private metaListeners = new Set<(meta: WeReadBookMeta) => void>();
  private notesListeners = new Set<() => void>();
  private hydrationListeners = new Set<(hydrating: boolean) => void>();
  private notifyTimer: number | null = null;
  private observer: MutationObserver | null = null;
  private lastSignature = '';
  private rpcSeq = 1;
  private pendingRpcs = new Map<number, (resp: { ok: boolean; data?: any; error?: string }) => void>();

  private bookMeta: WeReadBookMeta = {
    bookId: '',
    chapterUid: null,
    title: '',
    chapters: [],
    officialFonts: [],
    activeWeReadFont: '',
  };

  private remoteBookmarks: UserBookmark[] = [];
  private popularHighlights: PopularHighlight[] = [];
  private remoteReviews: BookReviewNote[] = [];

  constructor() {
    window.addEventListener('message', this.handleWindowMessage);
    this.startDomObserver();
    this.requestMetaFromMain();
  }

  public destroy() {
    this.cancelHydration();
    window.removeEventListener('message', this.handleWindowMessage);
    this.observer?.disconnect();
    if (this.observerTimer !== null) {
      window.clearTimeout(this.observerTimer);
      this.observerTimer = null;
    }
    if (this.notifyTimer !== null) {
      window.clearTimeout(this.notifyTimer);
    }
    this.clearNavPolls();
  }

  private setHydratingState(next: boolean) {
    if (this.hydrating === next) return;
    this.hydrating = next;
    this.hydrationListeners.forEach((cb) => cb(next));
  }

  public onHydrationChange(cb: (hydrating: boolean) => void): () => void {
    this.hydrationListeners.add(cb);
    return () => this.hydrationListeners.delete(cb);
  }

  private getCurrentChapterScope(): string {
    return `${location.pathname}::${this.getChapterTitle()}`;
  }

  private ensureScrollArchiveScope(): string {
    const scope = this.getCurrentChapterScope();
    if (this.scrollArchiveScope !== scope) {
      this.scrollArchiveScope = scope;
      this.scrollCanvasSlices = [];
      // 切章时自动清理已卸载的旧画布字形缓存，长时间连续阅读内存始终平稳
      this.pruneDetachedCanvases();
    }
    return scope;
  }

  private upsertScrollCanvasSlice(canvasId: string, glyphs: CanvasGlyphRecord[]) {
    if (glyphs.length === 0) return;
    if (this.detectLayoutMode() !== 'scroll') return;
    this.ensureScrollArchiveScope();

    const sample = glyphs[0];
    let docTop = typeof sample.canvasDocTop === 'number' ? sample.canvasDocTop : NaN;
    let docLeft = typeof sample.canvasDocLeft === 'number' ? sample.canvasDocLeft : 0;
    if (!Number.isFinite(docTop)) {
      const el = document.querySelector<HTMLCanvasElement>(`canvas[data-wf-cid="${canvasId}"]`);
      if (el) {
        const r = el.getBoundingClientRect();
        docTop = Math.round(r.top + window.scrollY);
        docLeft = Math.round(r.left + window.scrollX);
      } else {
        docTop = this.scrollCanvasSlices.length * 1000;
      }
    }

    // 同一文档纵坐标区域（±60px）内的重绘直接覆盖，绝不重复叠加；不同纵坐标切片按位置持久化保留
    const existingIdx = this.scrollCanvasSlices.findIndex(
      (s) => Math.abs(s.docTop - docTop) <= 60 && Math.abs(s.docLeft - docLeft) <= 60
    );
    const snapshot = [...glyphs];
    if (existingIdx !== -1) {
      this.scrollCanvasSlices[existingIdx] = {
        docTop,
        docLeft,
        canvasId,
        glyphs: snapshot,
      };
    } else {
      this.scrollCanvasSlices.push({
        docTop,
        docLeft,
        canvasId,
        glyphs: snapshot,
      });
    }
  }

  public cancelHydration() {
    this.hydrationToken++;
    this.setHydratingState(false);
  }

  public resetChapterCanvasCache() {
    this.cancelHydration();
    this.scrollCanvasSlices = [];
    this.scrollArchiveScope = '';
    this.hydratedScopes.clear();
  }

  /**
   * 上下滚动 Canvas 章节自动补全：
   * 微信读书在竖向滚动模式下往往只绘制当前视口附近 1~2 屏 Canvas，
   * 进入沉浸浮层后在遮罩背后轻步预滚当前章（绝不越过章节底栏触发自动跳章），
   * 让本章所有懒渲染画布一次绘全，彻底解决「静态分页翻 2~3 页就提示下一章」的问题。
   */
  public async hydrateCurrentScrollChapter(force = false): Promise<void> {
    if (this.detectLayoutMode() !== 'scroll') return;
    // DOM 渲染书籍已直接包含整章节点，无需预滚
    const domBlocks = extractBlocksFromDom(document);
    if (domBlocks && domBlocks.length > 0) return;

    const scope = this.ensureScrollArchiveScope();
    if (!force && (this.hydratedScopes.has(scope) || this.hydrating)) return;

    const scrollEl = document.scrollingElement || document.documentElement;
    const viewportH = window.innerHeight || 800;
    const maxScroll = Math.max(0, scrollEl.scrollHeight - viewportH);
    if (maxScroll < 140) {
      this.hydratedScopes.add(scope);
      return;
    }

    const token = ++this.hydrationToken;
    this.setHydratingState(true);
    const savedY = window.scrollY;

    // 计算安全停驻底线：停在 .readerFooter 之前，绝不意外触发原生触底自动跳章
    const footerEl = document.querySelector<HTMLElement>('.readerFooter, .readerFooter_button');
    let stopY = Math.max(0, maxScroll - 140);
    if (footerEl) {
      const footerDocTop = Math.round(footerEl.getBoundingClientRect().top + window.scrollY);
      stopY = Math.min(stopY, Math.max(0, footerDocTop - Math.round(viewportH * 0.45)));
    }

    const step = Math.max(460, Math.round(viewportH * 0.88));
    const maxSteps = 30;

    const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

    try {
      // 先让新章第 1 页立刻渲染给用户阅读，160ms 后再在后台静默补全后续画布，切章零等待感
      if (!force) {
        await sleep(160);
        if (token !== this.hydrationToken) return;
        if (this.getCurrentChapterScope() !== scope) return;
      }

      // 先确保顶部区域已归档（若用户刚从中部打开，也补抓章首）
      const startPositions: number[] = [];
      if (savedY > step) {
        for (let y = 0; y < savedY && startPositions.length < 12; y += step) {
          startPositions.push(y);
        }
      }
      for (
        let y = Math.max(savedY + step, step);
        y <= stopY && startPositions.length < maxSteps;
        y += step
      ) {
        startPositions.push(y);
      }
      if (stopY > savedY && (startPositions.length === 0 || startPositions[startPositions.length - 1] < stopY - 80)) {
        startPositions.push(stopY);
      }

      for (const y of startPositions) {
        if (token !== this.hydrationToken) return;
        if (this.getCurrentChapterScope() !== scope) return;

        window.scrollTo({ top: y, behavior: 'instant' as ScrollBehavior });
        await sleep(90);

        // 动态追踪页面增高（部分章节在滚动中才撑开总高度）
        const nextMax = Math.max(0, (document.scrollingElement || document.documentElement).scrollHeight - viewportH);
        if (nextMax > maxScroll + step && startPositions.length < maxSteps) {
          const extraStop = Math.max(0, nextMax - 140);
          const lastQueued = startPositions[startPositions.length - 1] ?? y;
          if (extraStop > lastQueued + step * 0.5) {
            startPositions.push(Math.min(extraStop, lastQueued + step));
          }
        }
      }

      if (token !== this.hydrationToken) return;
      if (this.getCurrentChapterScope() !== scope) return;

      // 等待最后一批 35ms glyph batch 落袋，然后静默恢复原版滚动位置
      await sleep(80);
      if (token !== this.hydrationToken) return;

      window.scrollTo({ top: savedY, behavior: 'instant' as ScrollBehavior });
      this.hydratedScopes.add(scope);
      this.scheduleNotify(40, true);
    } finally {
      if (token === this.hydrationToken) {
        this.setHydratingState(false);
      }
    }
  }

  public onContentUpdated(cb: () => void): () => void {
    this.changeListeners.add(cb);
    return () => this.changeListeners.delete(cb);
  }

  public onMetaUpdated(cb: (meta: WeReadBookMeta) => void): () => void {
    this.metaListeners.add(cb);
    return () => this.metaListeners.delete(cb);
  }

  public onNotesUpdated(cb: () => void): () => void {
    this.notesListeners.add(cb);
    return () => this.notesListeners.delete(cb);
  }

  public getBookMeta(): WeReadBookMeta {
    return this.bookMeta;
  }

  public requestMetaFromMain() {
    window.postMessage({ source: 'WEREAD_FLOW_CONTENT', type: 'GET_META' }, '*');
  }

  private callMainRpc(type: string, payload?: Record<string, unknown>): Promise<{ ok: boolean; data?: any; error?: string }> {
    return new Promise((resolve) => {
      const requestId = this.rpcSeq++;
      const timer = window.setTimeout(() => {
        this.pendingRpcs.delete(requestId);
        resolve({ ok: false, error: '请求超时' });
      }, 6000);

      this.pendingRpcs.set(requestId, (resp) => {
        window.clearTimeout(timer);
        resolve(resp);
      });

      window.postMessage({ source: 'WEREAD_FLOW_CONTENT', type, requestId, payload }, '*');
    });
  }

  private scheduleNotify(delay = 140, forceReset = false) {
    // 后台补全画布期间采用节流（不反复取消已排队的定时器），彻底杜绝 90ms 步进饿死 220ms 防抖
    if (this.hydrating && !forceReset && this.notifyTimer !== null) {
      return;
    }
    const effectiveDelay = this.awaitingChapterNav ? Math.min(delay, 45) : delay;
    if (this.notifyTimer !== null) {
      window.clearTimeout(this.notifyTimer);
    }
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = null;
      this.changeListeners.forEach((cb) => cb());
    }, effectiveDelay);
  }

  private handleWindowMessage = (event: MessageEvent) => {
    if (event.source !== window || !event.data || event.data.source !== 'WEREAD_FLOW_MAIN') {
      return;
    }

    const msg = event.data;

    if (msg.type === 'RPC_RESULT' && typeof msg.requestId === 'number') {
      const resolver = this.pendingRpcs.get(msg.requestId);
      if (resolver) {
        this.pendingRpcs.delete(msg.requestId);
        resolver({ ok: Boolean(msg.ok), data: msg.data, error: msg.error });
      }
      return;
    }

    if (msg.type === 'BOOK_META' && msg.meta) {
      this.bookMeta = {
        ...this.bookMeta,
        ...msg.meta,
        chapters: msg.meta.chapters?.length > 0 ? msg.meta.chapters : this.bookMeta.chapters,
      };
      this.metaListeners.forEach((cb) => cb(this.bookMeta));
      return;
    }

    if (msg.type === 'WEREAD_API_SNIFF' && msg.url && msg.data) {
      this.ingestSniffedApi(msg.url, msg.data);
      return;
    }

    if (msg.type === 'CANVAS_CLEAR') {
      const cid = msg.canvasId as string;
      this.canvasStore.delete(cid);
      return;
    }

    if (msg.type === 'GLYPHS_BATCH' && Array.isArray(msg.glyphs)) {
      const glyphs = msg.glyphs as CanvasGlyphRecord[];
      const touchedIds = new Set<string>();
      for (const g of glyphs) {
        let list = this.canvasStore.get(g.canvasId);
        if (!list) {
          list = [];
          this.canvasStore.set(g.canvasId, list);
        }
        list.push(g);
        touchedIds.add(g.canvasId);
      }
      for (const cid of touchedIds) {
        const list = this.canvasStore.get(cid);
        if (list && list.length > 0) {
          this.upsertScrollCanvasSlice(cid, list);
        }
      }
      this.scheduleNotify(this.hydrating ? 240 : 120);
    }
  };

  private ingestSniffedApi(url: string, data: any) {
    const scopeKey = this.getBookScopeKey();
    let changed = false;

    if (url.includes('/bookmarklist')) {
      const parsed = parseWeReadBookmarks(data, this.bookMeta.bookId, scopeKey);
      if (parsed.length > 0) {
        this.remoteBookmarks = parsed;
        changed = true;
      }
    } else if (url.includes('/bestbookmarks')) {
      const parsed = parseWeReadBestBookmarks(data);
      if (parsed.length > 0) {
        this.popularHighlights = parsed;
        changed = true;
      }
    } else if (url.includes('/review/list')) {
      const parsed = parseWeReadReviews(data, this.bookMeta.bookId, scopeKey);
      if (parsed.length > 0) {
        this.remoteReviews = parsed;
        changed = true;
      }
    } else if (url.includes('/chapterInfos')) {
      const rawChapters = data?.data?.[0]?.updated || data?.updated || [];
      if (Array.isArray(rawChapters) && rawChapters.length > 0) {
        this.bookMeta = {
          ...this.bookMeta,
          chapters: rawChapters.map((c: any) => ({
            chapterUid: Number(c.chapterUid ?? 0),
            chapterIdx: Number(c.chapterIdx ?? 0),
            title: String(c.title || ''),
            level: Number(c.level ?? 1),
          })),
        };
        this.metaListeners.forEach((cb) => cb(this.bookMeta));
      }
    }

    if (changed) {
      this.notesListeners.forEach((cb) => cb());
    }
  }

  private startDomObserver() {
    const target = document.body;
    if (!target) return;
    this.observer = new MutationObserver((mutations) => {
      // 跳过完全发生在自身 Shadow Host 节点上的变动
      const hasExternalMutation = mutations.some((m) => {
        const node = m.target;
        return !(node instanceof Element && node.id === 'weread-flow-shadow-host');
      });
      if (!hasExternalMutation) return;

      // 节流合并高频 DOM 变动，避免每次细微重绘都同步扫整页 DOM
      if (this.observerTimer !== null) return;
      this.observerTimer = window.setTimeout(() => {
        this.observerTimer = null;
        const contentSample = (
          document.querySelector('.renderTargetContent, .readerChapterContent, .wr_readerText')?.textContent || ''
        )
          .replace(/\s+/g, '')
          .slice(0, 48);
        const canvasIds = Array.from(document.querySelectorAll('canvas[data-wf-cid]'))
          .map((c) => c.getAttribute('data-wf-cid'))
          .join(',');
        const sig = `${location.href}|${document.title}|${this.getChapterTitle()}|${canvasIds}|${contentSample}`;
        if (sig !== this.lastSignature) {
          this.lastSignature = sig;
          this.requestMetaFromMain();
          this.scheduleNotify(180);
        }
      }, 120);
    });
    this.observer.observe(target, { childList: true, subtree: true, characterData: true });
  }

  public getBookScopeKey(): string {
    return this.bookMeta.bookId || location.pathname;
  }

  public detectLayoutMode(): WeReadLayoutMode {
    const hasHorizontalClass =
      document.querySelector(
        '.wr_horizontalReader, .readerHorizontal, .renderTarget_pager_button_right, .renderTarget_pager_button_left, [class*="horizontalReader"], [class*="pager_button"]'
      ) !== null;
    if (hasHorizontalClass) return 'horizontal';

    const hasScrollFooter =
      document.querySelector('.readerFooter_button, .readerFooter, .app_content') !== null;
    if (hasScrollFooter) return 'scroll';

    return 'unknown';
  }

  public getBookTitle(): string {
    const el = document.querySelector(
      '.readerTopBar_title_link, .readerHeader_title, .bookInfo_title, [class*="TopBar_title"]'
    );
    const fromDom = el?.textContent?.trim();
    if (fromDom) return fromDom;
    if (this.bookMeta.title) return this.bookMeta.title;
    return document.title.replace(/[-–—]?\s*微信读书.*$/, '').trim() || '微信读书';
  }

  public getChapterTitle(): string {
    const el = document.querySelector(
      '.readerTopBar_title_chapter, .chapterTitle, [class*="title_chapter"], .readerChapterContent h1, .readerChapterContent h2'
    );
    return el?.textContent?.trim() || '当前阅读章节';
  }

  public getCatalogChapters(): ChapterCatalogItem[] {
    if (this.bookMeta.chapters.length > 0) {
      return this.bookMeta.chapters;
    }
    // 兜底：若用户打开过微信读书原生目录 DOM，精准提取顶层目录条目（防父子嵌套重复并保留缩进层级）
    return extractCatalogFromDom(document);
  }

  private extractFromActiveCanvases(): ExtractedBlock[] {
    const layoutMode = this.detectLayoutMode();
    const canvases = Array.from(document.querySelectorAll<HTMLCanvasElement>('canvas[data-wf-cid]'));
    const activeCanvases = canvases
      .map((el) => ({
        el,
        cid: el.getAttribute('data-wf-cid') || '',
        rect: el.getBoundingClientRect(),
      }))
      .filter((item) => item.cid && item.rect.width >= 200 && item.rect.height >= 120)
      .sort((a, b) => {
        if (Math.abs(a.rect.top - b.rect.top) > 30) {
          return a.rect.top - b.rect.top;
        }
        return a.rect.left - b.rect.left;
      });

    // 竖向滚动模式：合并活跃画布并从当前章纵坐标归档按从上到下还原完整章节
    if (layoutMode === 'scroll') {
      this.ensureScrollArchiveScope();
      for (const item of activeCanvases) {
        const glyphs = this.canvasStore.get(item.cid);
        if (glyphs && glyphs.length > 0) {
          const docTop = Math.round(item.rect.top + window.scrollY);
          const docLeft = Math.round(item.rect.left + window.scrollX);
          const patched = glyphs.map((g) =>
            typeof g.canvasDocTop === 'number' ? g : { ...g, canvasDocTop: docTop, canvasDocLeft: docLeft }
          );
          this.upsertScrollCanvasSlice(item.cid, patched);
        }
      }

      if (this.scrollCanvasSlices.length > 0) {
        const sortedSlices = [...this.scrollCanvasSlices].sort((a, b) => {
          if (Math.abs(a.docTop - b.docTop) > 30) return a.docTop - b.docTop;
          return a.docLeft - b.docLeft;
        });
        return rebuildBlocksFromCanvases(sortedSlices.map((s) => s.glyphs));
      }
    }

    const orderedGlyphGroups: CanvasGlyphRecord[][] = [];
    for (const item of activeCanvases) {
      const glyphs = this.canvasStore.get(item.cid);
      if (glyphs && glyphs.length > 0) {
        orderedGlyphGroups.push(glyphs);
      }
    }

    if (orderedGlyphGroups.length === 0 && this.canvasStore.size > 0) {
      for (const glyphs of this.canvasStore.values()) {
        if (glyphs.length > 0) orderedGlyphGroups.push(glyphs);
      }
    }

    return rebuildBlocksFromCanvases(orderedGlyphGroups);
  }

  public extractCurrentChapter(): ExtractedChapter {
    const layoutMode = this.detectLayoutMode();
    const bookTitle = this.getBookTitle();
    const chapterTitle = this.getChapterTitle();

    const domBlocks = extractBlocksFromDom(document);
    if (domBlocks && domBlocks.length > 0) {
      const sample = domBlocks[0].text?.slice(0, 24) || '';
      return {
        bookId: this.bookMeta.bookId,
        chapterUid: this.bookMeta.chapterUid,
        bookTitle,
        chapterTitle,
        chapterKey: `${location.pathname}::${chapterTitle}::${sample}`,
        source: 'dom',
        layoutMode,
        blocks: domBlocks,
      };
    }

    const canvasBlocks = this.extractFromActiveCanvases();
    const sample = canvasBlocks[0]?.text?.slice(0, 24) || 'empty';
    return {
      bookId: this.bookMeta.bookId,
      chapterUid: this.bookMeta.chapterUid,
      bookTitle,
      chapterTitle,
      chapterKey: `${location.pathname}::${chapterTitle}::${sample}`,
      source: 'canvas',
      layoutMode,
      blocks: canvasBlocks,
    };
  }

  /**
   * 主动同步当前书籍的个人划线、书友热门划线与想法（结合本地离线保存）
   */
  public async syncNotesData(): Promise<{
    bookmarks: UserBookmark[];
    popularHighlights: PopularHighlight[];
    reviews: BookReviewNote[];
  }> {
    const scopeKey = this.getBookScopeKey();
    if (this.bookMeta.bookId) {
      const res = await this.callMainRpc('FETCH_WEREAD_NOTES', { bookId: this.bookMeta.bookId });
      if (res.ok && res.data) {
        const bms = parseWeReadBookmarks(res.data.bookmarks, this.bookMeta.bookId, scopeKey);
        const pops = parseWeReadBestBookmarks(res.data.bestBookmarks);
        const revs = parseWeReadReviews(res.data.reviews, this.bookMeta.bookId, scopeKey);
        if (bms.length > 0) this.remoteBookmarks = bms;
        if (pops.length > 0) this.popularHighlights = pops;
        if (revs.length > 0) this.remoteReviews = revs;
      }
    }

    const [localBms, localRevs] = await Promise.all([
      loadLocalBookmarks(scopeKey),
      loadLocalReviews(scopeKey),
    ]);

    // 合并远程与本地，去重保留最新
    const bmMap = new Map<string, UserBookmark>();
    for (const b of this.remoteBookmarks) bmMap.set(b.text, b);
    for (const b of localBms) {
      if (!bmMap.has(b.text)) bmMap.set(b.text, b);
    }

    const revMap = new Map<string, BookReviewNote>();
    for (const r of this.remoteReviews) revMap.set(`${r.abstract}|${r.content}`, r);
    for (const r of localRevs) {
      const k = `${r.abstract}|${r.content}`;
      if (!revMap.has(k)) revMap.set(k, r);
    }

    return {
      bookmarks: Array.from(bmMap.values()),
      popularHighlights: this.popularHighlights,
      reviews: Array.from(revMap.values()),
    };
  }

  public async addBookmark(
    chapterKey: string,
    markText: string,
    style: UnderlineStyle
  ): Promise<{ bookmark: UserBookmark; synced: boolean }> {
    const scopeKey = this.getBookScopeKey();
    let synced = false;

    if (this.bookMeta.bookId && this.bookMeta.chapterUid) {
      const res = await this.callMainRpc('SYNC_ADD_BOOKMARK', {
        bookId: this.bookMeta.bookId,
        chapterUid: this.bookMeta.chapterUid,
        markText,
        style,
      });
      synced = res.ok;
    }

    const bookmark: UserBookmark = {
      id: `wf-bm-${Date.now()}`,
      bookId: this.bookMeta.bookId || scopeKey,
      chapterUid: this.bookMeta.chapterUid,
      chapterKey,
      text: markText,
      style,
      createdAt: Date.now(),
      syncedToWeRead: synced,
      source: synced ? 'weread' : 'local',
    };

    await saveLocalBookmark(scopeKey, bookmark);
    return { bookmark, synced };
  }

  public async deleteBookmark(bookmarkId: string): Promise<void> {
    const scopeKey = this.getBookScopeKey();
    this.remoteBookmarks = this.remoteBookmarks.filter((b) => b.id !== bookmarkId);
    await removeLocalBookmark(scopeKey, bookmarkId);
  }

  public async addReviewNote(
    chapterKey: string,
    abstractText: string,
    content: string
  ): Promise<{ note: BookReviewNote; synced: boolean }> {
    const scopeKey = this.getBookScopeKey();
    let synced = false;

    if (this.bookMeta.bookId && this.bookMeta.chapterUid) {
      const res = await this.callMainRpc('SYNC_ADD_REVIEW', {
        bookId: this.bookMeta.bookId,
        chapterUid: this.bookMeta.chapterUid,
        abstractText,
        content,
      });
      synced = res.ok;
    }

    const note: BookReviewNote = {
      id: `wf-rev-${Date.now()}`,
      bookId: this.bookMeta.bookId || scopeKey,
      chapterUid: this.bookMeta.chapterUid,
      chapterKey,
      abstract: abstractText,
      content,
      authorName: '我的想法',
      isMine: true,
      createdAt: Date.now(),
      syncedToWeRead: synced,
    };

    await saveLocalReview(scopeKey, note);
    return { note, synced };
  }

  /**
   * 方案 B 优雅兜底：按比例或文本定位回到微信读书原版对应位置，方便使用原版划线/想法
   */
  public locateInNativeReader(sentenceRatio: number, selectedText?: string): void {
    // 1. 尝试用浏览器原生 window.find 精准高亮定位（对 DOM 书籍有效）
    const winAny = window as unknown as { find?: (s: string) => boolean };
    if (selectedText && selectedText.length >= 4 && typeof winAny.find === 'function') {
      const probe = selectedText.slice(0, 14);
      if (winAny.find(probe)) {
        return;
      }
    }

    // 2. 通用比例滚动定位（对 Canvas 书籍同样有效）
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const targetY = Math.round(maxScroll * Math.max(0, Math.min(1, sentenceRatio)));
    window.scrollTo({ top: targetY, behavior: 'smooth' });
  }

  /**
   * 在浮层中直接跳转微信读书目录章节（三级稳健管线：Vue 实例直调 -> 精准展开原生目录+虚拟列表寻章+完整事件链）
   */
  public jumpToChapter(item: ChapterCatalogItem): { ok: boolean; hint: string } {
    const beforeKey = this.extractCurrentChapter().chapterKey;
    const beforeTitle = this.getChapterTitle();
    this.cancelHydration();
    this.awaitingChapterNav = true;

    void this.performRobustChapterJump(item, beforeKey, beforeTitle);
    return { ok: true, hint: `正在跳转：${item.title}` };
  }

  private findNativeCatalogToggleButton(): HTMLElement | null {
    const isExternal = (el: Element) => el.closest('#weread-flow-shadow-host') === null;
    const strictSelectors = [
      'button.readerControls_item.catalog',
      '.readerControls_item.catalog',
      'button[title="目录"]',
      'button[aria-label="目录"]',
      '.readerControls button[title*="目录"]',
      '.readerControls [class*="catalog"]',
    ];
    for (const sel of strictSelectors) {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(isExternal);
      const hit = nodes.find((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      if (hit) return hit;
    }
    return null;
  }

  private isNativeCatalogPanelOpen(): boolean {
    const panel = document.querySelector<HTMLElement>('.readerCatalog');
    if (!panel || panel.closest('#weread-flow-shadow-host')) return false;
    const style = window.getComputedStyle(panel);
    const rect = panel.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 40 && rect.height > 40;
  }

  private closeNativeCatalogIfOpen() {
    if (!this.isNativeCatalogPanelOpen()) return;
    const mask = document.querySelector<HTMLElement>(
      '.readerCatalog_mask, .wr_mask, .readerControls_mask'
    );
    if (mask && !mask.closest('#weread-flow-shadow-host')) {
      mask.click();
      return;
    }
    const btn = this.findNativeCatalogToggleButton();
    if (btn) btn.click();
  }

  private async performRobustChapterJump(
    item: ChapterCatalogItem,
    beforeKey: string,
    beforeTitle: string
  ): Promise<void> {
    const sleep = (ms: number) => new Promise<void>((r) => window.setTimeout(r, ms));

    const tryClickMatch = async (): Promise<boolean> => {
      const match = findMatchingCatalogDomItem(document, item);
      if (!match) return false;
      const inner =
        match.querySelector<HTMLElement>(
          '.readerCatalog_list_item_inner, .readerCatalog_list_item_link, a, button'
        ) || match;
      this.dispatchWeReadClick(inner);
      if (inner !== match) {
        await sleep(60);
        if (this.getChapterTitle() === beforeTitle) {
          this.dispatchWeReadClick(match);
        }
      }
      this.scheduleChapterChangePolls(beforeKey, beforeTitle, 'next', false);
      window.setTimeout(() => this.closeNativeCatalogIfOpen(), 240);
      return true;
    };

    // 第 1 级：通过 MAIN world 尝试直接调用微信读书 Vue 切章方法（最快且无需展开原版目录）
    try {
      const rpc = await this.callMainRpc('JUMP_CHAPTER', {
        chapterUid: item.chapterUid,
        chapterIdx: item.chapterIdx,
        title: item.title,
      });
      if (rpc.ok) {
        this.scheduleChapterChangePolls(beforeKey, beforeTitle, 'next', false);
        await sleep(320);
        if (this.getChapterTitle() !== beforeTitle) {
          return;
        }
      }
    } catch {
      // fall through to Tier 2 DOM click
    }

    // 第 2 级：确保原版目录面板处于真实展开态（避免对 display:none 隐藏节点点击被框架吞掉）
    const wasOpen = this.isNativeCatalogPanelOpen();
    if (!wasOpen) {
      const catalogBtn = this.findNativeCatalogToggleButton();
      if (catalogBtn) {
        this.dispatchWeReadClick(catalogBtn);
      }
    }

    // 轮询等待目录面板渲染出条目（最多 700ms）
    for (let i = 0; i < 10; i++) {
      await sleep(70);
      if (await tryClickMatch()) return;
    }

    // 第 3 级：针对上百章虚拟滚动长目录，自动滚动原生目录容器寻找到目标章再点击
    const listContainer = document.querySelector<HTMLElement>(
      '.readerCatalog_list, .readerCatalog [class*="list"], .readerCatalog'
    );
    if (listContainer && !listContainer.closest('#weread-flow-shadow-host')) {
      const maxScroll = Math.max(0, listContainer.scrollHeight - listContainer.clientHeight);
      if (maxScroll > 60) {
        const step = Math.max(240, Math.round(listContainer.clientHeight * 0.8));
        for (let y = 0; y <= maxScroll + step; y += step) {
          listContainer.scrollTop = Math.min(y, maxScroll);
          await sleep(55);
          if (await tryClickMatch()) return;
          if (y >= maxScroll) break;
        }
      }
    }

    this.closeNativeCatalogIfOpen();
    this.awaitingChapterNav = false;
  }

  private navPollTimers: number[] = [];

  private clearNavPolls() {
    for (const t of this.navPollTimers) window.clearTimeout(t);
    this.navPollTimers = [];
  }

  private pruneDetachedCanvases() {
    const mountedIds = new Set(
      Array.from(document.querySelectorAll('canvas[data-wf-cid]')).map((c) => c.getAttribute('data-wf-cid') || '')
    );
    for (const cid of Array.from(this.canvasStore.keys())) {
      if (!mountedIds.has(cid)) {
        this.canvasStore.delete(cid);
      }
    }
  }

  private dispatchWeReadClick(el: HTMLElement) {
    try {
      el.scrollIntoView({ behavior: 'instant' as ScrollBehavior, block: 'center' });
    } catch {
      // ignore
    }
    const opts: MouseEventInit = { bubbles: true, cancelable: true, view: window };
    el.dispatchEvent(new MouseEvent('pointerdown', opts));
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('pointerup', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  private dispatchNativeArrow(direction: 'next' | 'prev') {
    const key = direction === 'next' ? 'ArrowRight' : 'ArrowLeft';
    const keyCode = direction === 'next' ? 39 : 37;
    const evInit: KeyboardEventInit = {
      key,
      code: key,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    };
    document.dispatchEvent(new KeyboardEvent('keydown', evInit));
    window.dispatchEvent(new KeyboardEvent('keydown', evInit));
    document.dispatchEvent(new KeyboardEvent('keyup', evInit));
  }

  private scheduleChapterChangePolls(
    beforeKey: string,
    beforeTitle: string,
    direction: 'next' | 'prev',
    allowFallbackKey: boolean
  ) {
    this.clearNavPolls();
    const checkpoints = [120, 260, 460, 720, 1050, 1500, 2200, 3200];
    let settled = false;
    let fallbackSent = false;

    for (const delay of checkpoints) {
      const tid = window.setTimeout(() => {
        if (settled) return;
        this.pruneDetachedCanvases();
        this.requestMetaFromMain();
        const after = this.extractCurrentChapter();
        if (after.chapterKey !== beforeKey && after.blocks.length > 0) {
          settled = true;
          this.awaitingChapterNav = false;
          this.clearNavPolls();
          this.changeListeners.forEach((cb) => cb());
          return;
        }
        // 仅当 1050ms 后原版章节标题仍完全未变时再补发原生翻页键，避免网络加载中误触发连跳两章
        if (delay === 1050 && allowFallbackKey && !fallbackSent && this.getChapterTitle() === beforeTitle) {
          fallbackSent = true;
          this.dispatchNativeArrow(direction);
        }
        if (delay === checkpoints[checkpoints.length - 1]) {
          this.awaitingChapterNav = false;
          this.changeListeners.forEach((cb) => cb());
        }
      }, delay);
      this.navPollTimers.push(tid);
    }
  }

  /**
   * 兼容「上下滚动模式」与「左右翻页/双栏模式」的统一翻页/切章方法
   */
  public navigate(direction: 'next' | 'prev'): { ok: boolean; hint: string } {
    const beforeKey = this.extractCurrentChapter().chapterKey;
    const beforeTitle = this.getChapterTitle();
    const layoutMode = this.detectLayoutMode();
    // 仅停止当前后台预滚，保留旧章内容直到新章真正到达，避免等待期间画面内容突然缩水
    this.cancelHydration();
    this.awaitingChapterNav = true;
    const isInsideOurOverlay = (el: Element) => el.closest('#weread-flow-shadow-host') !== null;

    if (layoutMode === 'horizontal') {
      const selectors =
        direction === 'next'
          ? [
              '.renderTarget_pager_button_right',
              '.wr_horizontalReader_pager_btn_right',
              'button[title*="下一页"]',
              'button[aria-label*="下一页"]',
              '[class*="pager_button_right"]',
            ]
          : [
              '.renderTarget_pager_button_left',
              '.wr_horizontalReader_pager_btn_left',
              'button[title*="上一页"]',
              'button[aria-label*="上一页"]',
              '[class*="pager_button_left"]',
            ];

      for (const sel of selectors) {
        const btn = document.querySelector<HTMLElement>(sel);
        if (btn && !isInsideOurOverlay(btn)) {
          this.dispatchWeReadClick(btn);
          this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, true);
          return { ok: true, hint: direction === 'next' ? '正在翻至下一页…' : '正在返回上一页…' };
        }
      }

      this.dispatchNativeArrow(direction);
      this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, false);
      return { ok: true, hint: direction === 'next' ? '正在翻至下一页…' : '正在返回上一页…' };
    }

    // 上下滚动模式：
    // 1. 优先滚到底部并精准点击微信读书原生底部「下一章 / 上一章」按钮
    const targetText = direction === 'next' ? '下一章' : '上一章';
    if (direction === 'next') {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' as ScrollBehavior });
    }

    const footerSelectors = [
      '.readerFooter_button',
      '.readerFooter_button_next',
      '.readerFooter button',
      'button[class*="Footer"]',
      'a[class*="Footer"]',
    ];
    for (const sel of footerSelectors) {
      const nodes = Array.from(document.querySelectorAll<HTMLElement>(sel));
      const hit = nodes.find((el) => {
        if (isInsideOurOverlay(el)) return false;
        const t = (el.textContent || '').trim();
        return t === targetText || t.includes(targetText);
      });
      if (hit) {
        this.dispatchWeReadClick(hit);
        this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, true);
        return { ok: true, hint: direction === 'next' ? '正在加载下一章…' : '正在返回上一章…' };
      }
    }

    // 2. 次选：利用全书目录精准跳转至相邻章节
    const catalog = this.getCatalogChapters();
    const curTitle = this.getChapterTitle().trim();
    if (catalog.length > 0 && curTitle) {
      const curIdx = catalog.findIndex(
        (c) =>
          c.title.trim() === curTitle ||
          (this.bookMeta.chapterUid !== null && c.chapterUid === this.bookMeta.chapterUid)
      );
      const targetIdx = direction === 'next' ? curIdx + 1 : curIdx - 1;
      if (curIdx !== -1 && targetIdx >= 0 && targetIdx < catalog.length) {
        const res = this.jumpToChapter(catalog[targetIdx]);
        if (res.ok) {
          this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, true);
          return res;
        }
      }
    }

    // 3. 通用精确文本按钮扫描
    const buttons = Array.from(document.querySelectorAll<HTMLElement>('button, a, [role="button"]'));
    const matched = buttons.find((el) => {
      if (isInsideOurOverlay(el)) return false;
      const t = (el.textContent || '').trim();
      return t === targetText;
    });
    if (matched) {
      this.dispatchWeReadClick(matched);
      this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, true);
      return { ok: true, hint: direction === 'next' ? '正在加载下一章…' : '正在返回上一章…' };
    }

    // 4. 终极兜底：派发原生方向键（不再被自身浮层拦截）
    this.dispatchNativeArrow(direction);
    this.scheduleChapterChangePolls(beforeKey, beforeTitle, direction, false);
    return { ok: true, hint: direction === 'next' ? '正在加载下一章…' : '正在返回上一章…' };
  }
}
