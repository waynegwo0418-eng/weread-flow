/**
 * Main World Bridge (document_start, world: "MAIN")
 * 1. 拦截微信读书 Canvas 2D 绘制（含画布清空与字形坐标采集）
 * 2. 探测微信读书官方加载的非加密字体（document.fonts + Canvas 活跃字体）
 * 3. 读取 window.__INITIAL_STATE__ 并被动捕获同源划线、热门划线、想法与章节目录数据
 * 4. 响应 Isolated World 的同源划线/想法读写请求（携带用户当前登录态 Cookie）
 */
(function installWeReadFlowMainBridge() {
  const FLAG = '__WEREAD_FLOW_MAIN_BRIDGE_V2__';
  if ((window as unknown as Record<string, unknown>)[FLAG]) return;
  (window as unknown as Record<string, unknown>)[FLAG] = true;

  let canvasSeq = 1;
  const canvasIdMap = new WeakMap<HTMLCanvasElement, string>();
  let latestActiveCanvasFont = '';

  function getCanvasId(canvas: HTMLCanvasElement): string {
    let id = canvasIdMap.get(canvas);
    if (!id) {
      id = `wf-c-${canvasSeq++}`;
      canvasIdMap.set(canvas, id);
      try {
        canvas.setAttribute('data-wf-cid', id);
      } catch {
        // ignore
      }
    }
    return id;
  }

  function parseFontSize(fontStr: string): number {
    const match = /(\d+(?:\.\d+)?)px/i.exec(fontStr || '');
    return match ? parseFloat(match[1]) : 16;
  }

  function extractPrimaryFontFamily(fontStr: string): string {
    if (!fontStr) return '';
    const cleaned = fontStr.replace(/^.*?(\d+(?:\.\d+)?(?:px|pt|rem|em)(?:\/[\d.a-z%]+)?)\s+/i, '').trim();
    const first = cleaned.split(',')[0]?.replace(/^["']|["']$/g, '').trim() || '';
    return first;
  }

  // 过滤明显是混淆子集字体的名称（如纯长哈希、subfont_xxx、wr_obf 等）
  function isLikelySafeFontName(name: string): boolean {
    if (!name || name.length > 48) return false;
    const lower = name.toLowerCase();
    if (
      lower.includes('subset') ||
      lower.includes('obf') ||
      lower.includes('encrypt') ||
      lower.includes('icon') ||
      lower.includes('iconfont') ||
      /^wr_[0-9a-f]{6,}/i.test(name) ||
      /^[0-9a-f]{10,}$/i.test(name) ||
      /^font_[0-9a-f]{6,}/i.test(name)
    ) {
      return false;
    }
    return true;
  }

  function collectOfficialFonts(): { officialFonts: string[]; activeWeReadFont: string } {
    const set = new Set<string>();
    try {
      if (document.fonts) {
        document.fonts.forEach((face) => {
          if (face.status === 'loaded') {
            const family = face.family.replace(/^["']|["']$/g, '').trim();
            if (isLikelySafeFontName(family)) {
              set.add(family);
            }
          }
        });
      }
    } catch {
      // ignore
    }

    // 也读取阅读正文容器的计算字体
    let domFont = '';
    try {
      const target = document.querySelector('.renderTargetContent, .readerChapterContent, .app_content');
      if (target) {
        const ff = window.getComputedStyle(target).fontFamily || '';
        for (const part of ff.split(',')) {
          const clean = part.replace(/^["']|["']$/g, '').trim();
          if (clean && isLikelySafeFontName(clean) && !/^(sans-serif|serif|monospace|system-ui)$/i.test(clean)) {
            if (!domFont) domFont = clean;
            set.add(clean);
          }
        }
      }
    } catch {
      // ignore
    }

    const canvasPrimary = extractPrimaryFontFamily(latestActiveCanvasFont);
    if (canvasPrimary && isLikelySafeFontName(canvasPrimary)) {
      set.add(canvasPrimary);
    }

    const activeWeReadFont =
      (canvasPrimary && isLikelySafeFontName(canvasPrimary) ? canvasPrimary : '') ||
      domFont ||
      Array.from(set)[0] ||
      '';

    return {
      officialFonts: Array.from(set),
      activeWeReadFont,
    };
  }

  // ===== 1. Canvas 拦截 =====
  interface QueuedGlyph {
    canvasId: string;
    text: string;
    x: number;
    y: number;
    fontSize: number;
    font: string;
    canvasWidth: number;
    canvasHeight: number;
    canvasDocTop: number;
    canvasDocLeft: number;
    timestamp: number;
  }

  let batch: QueuedGlyph[] = [];
  let flushTimer: number | null = null;

  function flushBatch() {
    flushTimer = null;
    if (batch.length === 0) return;
    const payload = batch;
    batch = [];
    window.postMessage({ source: 'WEREAD_FLOW_MAIN', type: 'GLYPHS_BATCH', glyphs: payload }, '*');
  }

  function scheduleFlush() {
    if (flushTimer !== null) return;
    flushTimer = window.setTimeout(flushBatch, 35);
  }

  function notifyClear(canvas: HTMLCanvasElement) {
    const canvasId = getCanvasId(canvas);
    batch = batch.filter((g) => g.canvasId !== canvasId);
    window.postMessage({ source: 'WEREAD_FLOW_MAIN', type: 'CANVAS_CLEAR', canvasId }, '*');
  }

  const proto = CanvasRenderingContext2D.prototype;
  const origFillText = proto.fillText;
  const origClearRect = proto.clearRect;

  // 微信读书切章/翻页时常通过重置 canvas.width / height 清空画布（不会触发 clearRect）
  const widthDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width');
  if (widthDesc && widthDesc.set && widthDesc.get) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'width', {
      configurable: true,
      enumerable: widthDesc.enumerable,
      get() {
        return widthDesc.get!.call(this);
      },
      set(val: number) {
        try {
          notifyClear(this as HTMLCanvasElement);
        } catch {
          // ignore
        }
        return widthDesc.set!.call(this, val);
      },
    });
  }

  const heightDesc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height');
  if (heightDesc && heightDesc.set && heightDesc.get) {
    Object.defineProperty(HTMLCanvasElement.prototype, 'height', {
      configurable: true,
      enumerable: heightDesc.enumerable,
      get() {
        return heightDesc.get!.call(this);
      },
      set(val: number) {
        try {
          notifyClear(this as HTMLCanvasElement);
        } catch {
          // ignore
        }
        return heightDesc.set!.call(this, val);
      },
    });
  }

  proto.clearRect = function patchedClearRect(x: number, y: number, w: number, h: number) {
    try {
      const canvas = this.canvas;
      if (canvas && w >= canvas.width * 0.3 && h >= canvas.height * 0.3) {
        notifyClear(canvas);
      }
    } catch {
      // ignore
    }
    return origClearRect.call(this, x, y, w, h);
  };

  proto.fillText = function patchedFillText(text: string, x: number, y: number, maxWidth?: number) {
    try {
      const canvas = this.canvas;
      const cleanedText =
        typeof text === 'string'
          ? text.replace(/[\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF\u00AD\u034F]/g, '')
          : '';
      if (canvas && cleanedText.length > 0 && cleanedText.trim().length > 0) {
        const canvasId = getCanvasId(canvas);
        const font = this.font || '16px sans-serif';
        if (parseFontSize(font) >= 13) {
          latestActiveCanvasFont = font;
        }
        let rx = x;
        let ry = y;
        let scaleY = 1;

        if (typeof this.getTransform === 'function') {
          const m = this.getTransform();
          rx = m.a * x + m.c * y + m.e;
          ry = m.b * x + m.d * y + m.f;
          scaleY = Math.hypot(m.c, m.d) || 1;
        }

        const rect = canvas.getBoundingClientRect();
        const scaleToCssX = rect.width > 0 && canvas.width > 0 ? rect.width / canvas.width : 1;
        const scaleToCssY = rect.height > 0 && canvas.height > 0 ? rect.height / canvas.height : 1;

        batch.push({
          canvasId,
          text: cleanedText,
          x: Math.round(rx * scaleToCssX * 10) / 10,
          y: Math.round(ry * scaleToCssY * 10) / 10,
          fontSize: Math.max(8, Math.round(parseFontSize(font) * scaleY * scaleToCssY * 10) / 10),
          font,
          canvasWidth: Math.round((rect.width || canvas.width) * 10) / 10,
          canvasHeight: Math.round((rect.height || canvas.height) * 10) / 10,
          canvasDocTop: Math.round(rect.top + window.scrollY),
          canvasDocLeft: Math.round(rect.left + window.scrollX),
          timestamp: Date.now(),
        });
        scheduleFlush();
      }
    } catch {
      // ignore
    }

    if (maxWidth !== undefined) {
      return origFillText.call(this, text, x, y, maxWidth);
    }
    return origFillText.call(this, text, x, y);
  };

  // ===== 2. 提取微信读书页面元数据 (__INITIAL_STATE__) =====
  function readBookMetaFromWindow() {
    const state = (window as unknown as Record<string, any>).__INITIAL_STATE__;
    const reader = state?.reader;
    const bookInfo = reader?.bookInfo || state?.bookInfo || {};
    const bookId = String(reader?.bookId || bookInfo?.bookId || '');
    const chapterUidRaw = reader?.currentChapter?.chapterUid ?? reader?.chapterUid ?? null;
    const chapterUid = chapterUidRaw !== null && chapterUidRaw !== undefined ? Number(chapterUidRaw) : null;
    const rawChapters = reader?.chapterInfos || state?.chapterInfos || [];
    const chapters = Array.isArray(rawChapters)
      ? rawChapters.map((c: any) => ({
          chapterUid: Number(c.chapterUid ?? c.uid ?? 0),
          chapterIdx: Number(c.chapterIdx ?? 0),
          title: String(c.title || ''),
          level: Number(c.level ?? 1),
        }))
      : [];

    const fontInfo = collectOfficialFonts();
    return {
      bookId,
      chapterUid,
      title: String(bookInfo?.title || ''),
      chapters,
      ...fontInfo,
    };
  }

  function broadcastMeta() {
    window.postMessage(
      {
        source: 'WEREAD_FLOW_MAIN',
        type: 'BOOK_META',
        meta: readBookMetaFromWindow(),
      },
      '*'
    );
  }

  // ===== 3. 被动监听微信读书原生 fetch 响应（只读克隆，零侵入）=====
  const origFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(input: RequestInfo | URL, init?: RequestInit) {
    const response = await origFetch(input, init);
    try {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (
        url &&
        (url.includes('/bookmarklist') ||
          url.includes('/bestbookmarks') ||
          url.includes('/review/list') ||
          url.includes('/chapterInfos'))
      ) {
        response
          .clone()
          .json()
          .then((data) => {
            window.postMessage(
              {
                source: 'WEREAD_FLOW_MAIN',
                type: 'WEREAD_API_SNIFF',
                url,
                data,
              },
              '*'
            );
          })
          .catch(() => {});
      }
    } catch {
      // ignore
    }
    return response;
  };

  // ===== 4. 响应 Content Script 主动查询与同源划线/想法同步请求 =====
  window.addEventListener('message', async (event: MessageEvent) => {
    if (event.source !== window || !event.data || event.data.source !== 'WEREAD_FLOW_CONTENT') {
      return;
    }

    const { requestId, type, payload } = event.data;

    if (type === 'GET_META') {
      broadcastMeta();
      return;
    }

    if (type === 'JUMP_CHAPTER') {
      try {
        const targetUid = Number(payload?.chapterUid ?? 0);
        const targetTitle = String(payload?.title || '').replace(/\s+/g, ' ').trim();
        const state = (window as unknown as Record<string, any>).__INITIAL_STATE__;
        const rawChapters: any[] = state?.reader?.chapterInfos || state?.chapterInfos || [];
        const matchedChapterObj =
          rawChapters.find((c: any) => targetUid > 0 && Number(c?.chapterUid ?? c?.uid) === targetUid) ||
          rawChapters.find((c: any) => String(c?.title || '').replace(/\s+/g, ' ').trim() === targetTitle) ||
          null;

        const methodNames = [
          'changeChapter',
          'selectChapter',
          'onSelectChapter',
          'jumpToChapter',
          'goToChapter',
          'switchChapter',
          'loadChapter',
          'onChapterClick',
          'handleChapterClick',
        ];

        const roots: any[] = [];
        const probeEls = document.querySelectorAll('.readerCatalog, .readerControls, #routerView, #app');
        probeEls.forEach((el: any) => {
          if (el?.__vue__) roots.push(el.__vue__);
          if (el?.__vueParentComponent) roots.push(el.__vueParentComponent);
          if (el?.__vue_app__?._instance) roots.push(el.__vue_app__._instance);
        });

        const visited = new Set<any>();
        const queue: any[] = [...roots];
        let jumped = false;

        while (queue.length > 0 && visited.size < 180 && !jumped) {
          const inst = queue.shift();
          if (!inst || typeof inst !== 'object' || visited.has(inst)) continue;
          visited.add(inst);

          const targets = [inst, inst.proxy, inst.setupState, inst.ctx, inst.$store].filter(Boolean);
          for (const host of targets) {
            for (const fnName of methodNames) {
              const fn = host[fnName];
              if (typeof fn === 'function') {
                try {
                  if (matchedChapterObj) {
                    fn.call(host, matchedChapterObj);
                  } else if (targetUid > 0) {
                    fn.call(host, targetUid);
                  } else {
                    continue;
                  }
                  jumped = true;
                  break;
                } catch {
                  // try next signature or instance
                }
              }
            }
            if (jumped) break;
          }
          if (jumped) break;

          // Vue 2 children
          if (Array.isArray(inst.$children)) {
            for (const ch of inst.$children) queue.push(ch);
          }
          // Vue 3 subtree traversal
          const st = inst.subTree;
          if (st?.component) queue.push(st.component);
          if (Array.isArray(st?.children)) {
            for (const c of st.children) {
              if (c?.component) queue.push(c.component);
            }
          }
        }

        window.postMessage(
          { source: 'WEREAD_FLOW_MAIN', type: 'RPC_RESULT', requestId, ok: jumped },
          '*'
        );
      } catch (err) {
        window.postMessage(
          {
            source: 'WEREAD_FLOW_MAIN',
            type: 'RPC_RESULT',
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          '*'
        );
      }
      return;
    }

    if (type === 'FETCH_WEREAD_NOTES') {
      const meta = readBookMetaFromWindow();
      const bookId = payload?.bookId || meta.bookId;
      if (!bookId) {
        window.postMessage(
          { source: 'WEREAD_FLOW_MAIN', type: 'RPC_RESULT', requestId, ok: false, error: '未获取到 bookId' },
          '*'
        );
        return;
      }

      try {
        const [bmRes, bestRes, revRes] = await Promise.allSettled([
          origFetch(`/web/book/bookmarklist?bookId=${encodeURIComponent(bookId)}`, { credentials: 'include' }).then((r) =>
            r.ok ? r.json() : null
          ),
          origFetch(`/web/book/bestbookmarks?bookId=${encodeURIComponent(bookId)}`, { credentials: 'include' }).then((r) =>
            r.ok ? r.json() : null
          ),
          origFetch(
            `/web/review/list?bookId=${encodeURIComponent(bookId)}&listType=11&mine=1&synckey=0`,
            { credentials: 'include' }
          ).then((r) => (r.ok ? r.json() : null)),
        ]);

        window.postMessage(
          {
            source: 'WEREAD_FLOW_MAIN',
            type: 'RPC_RESULT',
            requestId,
            ok: true,
            data: {
              bookmarks: bmRes.status === 'fulfilled' ? bmRes.value : null,
              bestBookmarks: bestRes.status === 'fulfilled' ? bestRes.value : null,
              reviews: revRes.status === 'fulfilled' ? revRes.value : null,
            },
          },
          '*'
        );
      } catch (err) {
        window.postMessage(
          {
            source: 'WEREAD_FLOW_MAIN',
            type: 'RPC_RESULT',
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          '*'
        );
      }
      return;
    }

    if (type === 'SYNC_ADD_BOOKMARK') {
      // 尝试调用微信读书同源网页端划线写入接口（若接口签名受限则交由调用方平滑回退到本地保存）
      try {
        const { bookId, chapterUid, markText, style } = payload;
        const styleCode = style === 'wave' ? 1 : style === 'line' ? 2 : 0;
        const res = await origFetch('/web/book/bookmark', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId,
            chapterUid,
            markText,
            style: styleCode,
            colorStyle: 1,
            type: 1,
          }),
        });
        const json = await res.json().catch(() => ({}));
        const ok = res.ok && !json.errcode && !json.errCode;
        window.postMessage(
          { source: 'WEREAD_FLOW_MAIN', type: 'RPC_RESULT', requestId, ok, data: json },
          '*'
        );
      } catch (err) {
        window.postMessage(
          {
            source: 'WEREAD_FLOW_MAIN',
            type: 'RPC_RESULT',
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          '*'
        );
      }
      return;
    }

    if (type === 'SYNC_ADD_REVIEW') {
      try {
        const { bookId, chapterUid, abstractText, content } = payload;
        const res = await origFetch('/web/review/add', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bookId,
            chapterUid,
            abstract: abstractText,
            content,
            type: 1,
            isPrivate: 0,
          }),
        });
        const json = await res.json().catch(() => ({}));
        const ok = res.ok && !json.errcode && !json.errCode;
        window.postMessage(
          { source: 'WEREAD_FLOW_MAIN', type: 'RPC_RESULT', requestId, ok, data: json },
          '*'
        );
      } catch (err) {
        window.postMessage(
          {
            source: 'WEREAD_FLOW_MAIN',
            type: 'RPC_RESULT',
            requestId,
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          },
          '*'
        );
      }
    }
  });

  // 监听字体加载完成后主动广播官方字体列表
  try {
    document.fonts?.addEventListener('loadingdone', () => {
      broadcastMeta();
    });
  } catch {
    // ignore
  }

  window.addEventListener('DOMContentLoaded', () => {
    window.setTimeout(broadcastMeta, 600);
    window.setTimeout(broadcastMeta, 2000);
  });
})();
