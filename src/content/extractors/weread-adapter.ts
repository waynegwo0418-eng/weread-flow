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
  private changeListeners = new Set<() => void>();
  private metaListeners = new Set<(meta: WeReadBookMeta) => void>();
  private notesListeners = new Set<() => void>();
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
    window.removeEventListener('message', this.handleWindowMessage);
    this.observer?.disconnect();
    if (this.notifyTimer !== null) {
      window.clearTimeout(this.notifyTimer);
    }
    this.clearNavPolls();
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

  private scheduleNotify(delay = 220) {
    if (this.notifyTimer !== null) {
      window.clearTimeout(this.notifyTimer);
    }
    this.notifyTimer = window.setTimeout(() => {
      this.notifyTimer = null;
      this.changeListeners.forEach((cb) => cb());
    }, delay);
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
      for (const g of glyphs) {
        let list = this.canvasStore.get(g.canvasId);
        if (!list) {
          list = [];
          this.canvasStore.set(g.canvasId, list);
        }
        list.push(g);
      }
      this.scheduleNotify(260);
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
    this.observer = new MutationObserver(() => {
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
        this.scheduleNotify(260);
      }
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
    // 兜底：若用户打开过微信读书原生目录 DOM，直接读取目录列表
    const domItems = Array.from(
      document.querySelectorAll<HTMLElement>('.readerCatalog_list_item, .chapterItem, [class*="Catalog_list_item"]')
    );
    return domItems
      .map((el, idx) => ({
        chapterUid: idx + 1,
        chapterIdx: idx + 1,
        title: (el.textContent || '').trim(),
        level: el.className.includes('level_2') ? 2 : 1,
      }))
      .filter((c) => c.title.length > 0);
  }

  private extractFromActiveCanvases(): ExtractedBlock[] {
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
   * 在浮层中直接跳转微信读书目录章节
   */
  public jumpToChapter(item: ChapterCatalogItem): { ok: boolean; hint: string } {
    // 1. 尝试直接点原版目录里对应的章节条目（若目录未展开，先触发目录按钮）
    const clickMatchingDomItem = (): boolean => {
      const nodes = Array.from(
        document.querySelectorAll<HTMLElement>(
          '.readerCatalog_list_item, .chapterItem, [class*="Catalog_list_item"]'
        )
      );
      const match = nodes.find((el) => (el.textContent || '').trim() === item.title.trim());
      if (match) {
        match.click();
        this.scheduleNotify(550);
        return true;
      }
      return false;
    };

    if (clickMatchingDomItem()) {
      return { ok: true, hint: `正在跳转：${item.title}` };
    }

    // 触发原版目录按钮展开 DOM，延迟点击后再自动关掉目录
    const catalogBtn = document.querySelector<HTMLElement>(
      '.readerControls_item.catalog, button[title*="目录"], [class*="catalog"]'
    );
    if (catalogBtn) {
      catalogBtn.click();
      window.setTimeout(() => {
        clickMatchingDomItem();
      }, 280);
      return { ok: true, hint: `正在切换至：${item.title}` };
    }

    return { ok: false, hint: '未检测到原版目录按钮，请返回原版手动切章' };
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

  private scheduleChapterChangePolls(beforeKey: string, direction: 'next' | 'prev', allowFallbackKey: boolean) {
    this.clearNavPolls();
    const checkpoints = [300, 750, 1400, 2300, 3500];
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
          this.clearNavPolls();
          this.changeListeners.forEach((cb) => cb());
          return;
        }
        // 若 750ms 后原版仍未响应点击，自动补发一次原生翻页快捷键作为双保险
        if (delay === 750 && allowFallbackKey && !fallbackSent) {
          fallbackSent = true;
          this.dispatchNativeArrow(direction);
        }
        if (delay === checkpoints[checkpoints.length - 1]) {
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
    const layoutMode = this.detectLayoutMode();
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
          this.scheduleChapterChangePolls(beforeKey, direction, true);
          return { ok: true, hint: direction === 'next' ? '正在翻至下一页…' : '正在返回上一页…' };
        }
      }

      this.dispatchNativeArrow(direction);
      this.scheduleChapterChangePolls(beforeKey, direction, false);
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
        this.scheduleChapterChangePolls(beforeKey, direction, true);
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
          this.scheduleChapterChangePolls(beforeKey, direction, true);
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
      this.scheduleChapterChangePolls(beforeKey, direction, true);
      return { ok: true, hint: direction === 'next' ? '正在加载下一章…' : '正在返回上一章…' };
    }

    // 4. 终极兜底：派发原生方向键（不再被自身浮层拦截）
    this.dispatchNativeArrow(direction);
    this.scheduleChapterChangePolls(beforeKey, direction, false);
    return { ok: true, hint: direction === 'next' ? '正在加载下一章…' : '正在返回上一章…' };
  }
}
