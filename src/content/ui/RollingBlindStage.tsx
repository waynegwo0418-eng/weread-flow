import { useEffect, useMemo, useRef } from 'preact/hooks';
import type { ThemePalette } from '../../shared/themes';
import type { ProcessedSentence, ReflowMode } from '../../shared/types';
import { computeBlindPageDurationMs, type SmartPageRange } from './reading-focus';
import { SentenceBlock } from './SentenceBlock';

interface RollingBlindStageProps {
  chapterKey: string;
  sentences: ProcessedSentence[];
  pages: SmartPageRange[];
  pageIdx: number;
  paused: boolean;
  suspended: boolean;
  zenMode: boolean;
  speedCharsPerMin: number;
  reflowMode: ReflowMode;
  cascadeIndent: boolean;
  contentWidth: number;
  fontSize: number;
  sentenceGap: number;
  theme: ThemePalette;
  showMarginNotes: boolean;
  showGlossaryHover: boolean;
  showUserBookmarks: boolean;
  showPopularHighlights: boolean;
  enableOnDemandExplain: boolean;
  savedQuoteTextSet: Set<string>;
  navPrevLabel: string;
  navNextLabel: string;
  onPageAdvance: (nextPageIdx: number) => void;
  onTogglePause: () => void;
  onChangeSpeed: (delta: number) => void;
  onToggleQuote: (idx: number) => void;
  onOpenNotes: () => void;
  onRequestExplain: (idx: number) => void;
  onDismissExplain: (idx: number) => void;
  onNavigateChapter: (dir: 'prev' | 'next') => void;
  onExitBlind: () => void;
}

/**
 * 静读天下（Moon+ Reader）王牌模式：卷帘刷新自动阅读（Rolling Blind）
 *
 * - 文字 100% 绝对静止不滚动，彻底消灭滚屏眩晕；
 * - 60fps requestAnimationFrame 直接驱动 CSS 变量 --wf-blind-pct（零每帧 React 重绘）；
 * - 柔和光线自顶向下滑过，光线之上无声刷新为下一页，扫到底部时零闪烁无缝接棒。
 */
export function RollingBlindStage({
  chapterKey,
  sentences,
  pages,
  pageIdx,
  paused,
  suspended,
  zenMode,
  speedCharsPerMin,
  reflowMode,
  cascadeIndent,
  contentWidth,
  fontSize,
  sentenceGap,
  theme,
  showMarginNotes,
  showGlossaryHover,
  showUserBookmarks,
  showPopularHighlights,
  enableOnDemandExplain,
  savedQuoteTextSet,
  navPrevLabel,
  navNextLabel,
  onPageAdvance,
  onTogglePause,
  onChangeSpeed,
  onToggleQuote,
  onOpenNotes,
  onRequestExplain,
  onDismissExplain,
  onNavigateChapter,
  onExitBlind,
}: RollingBlindStageProps) {
  const totalPages = Math.max(1, pages.length);
  const safePage = Math.max(0, Math.min(pageIdx, totalPages - 1));
  const curRange = pages[safePage] ?? { start: 0, end: 0 };
  const start = curRange.start;
  const curSlice = useMemo(
    () => sentences.slice(curRange.start, curRange.end),
    [sentences, curRange.start, curRange.end]
  );
  const hasNextPage = safePage < totalPages - 1;
  const nextRange = hasNextPage ? pages[safePage + 1] : null;
  const nextStart = nextRange?.start ?? 0;
  const nextSlice = useMemo(
    () => (nextRange ? sentences.slice(nextRange.start, nextRange.end) : []),
    [sentences, nextRange]
  );

  const pageDurationMs = useMemo(
    () => computeBlindPageDurationMs(curSlice.map((s) => s.text), speedCharsPerMin),
    [curSlice, speedCharsPerMin]
  );

  const stageRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<number>(0);
  const lastTsRef = useRef<number | null>(null);
  const durationRef = useRef<number>(pageDurationMs);
  durationRef.current = pageDurationMs;

  // 切页或切章时将卷帘瞬时归零（无跳变）
  useEffect(() => {
    progressRef.current = 0;
    lastTsRef.current = null;
    stageRef.current?.style.setProperty('--wf-blind-pct', '0%');
  }, [chapterKey, safePage]);

  // 60fps 无重绘动画循环
  useEffect(() => {
    if (paused || suspended || curSlice.length === 0) {
      lastTsRef.current = null;
      return;
    }

    let rafId = 0;
    const tick = (ts: number) => {
      if (document.hidden) {
        lastTsRef.current = null;
        rafId = window.requestAnimationFrame(tick);
        return;
      }

      if (lastTsRef.current === null) {
        lastTsRef.current = ts;
      }
      const dt = Math.min(120, Math.max(0, ts - lastTsRef.current));
      lastTsRef.current = ts;

      const nextP = progressRef.current + dt / durationRef.current;
      if (nextP >= 1) {
        if (hasNextPage) {
          progressRef.current = 0;
          stageRef.current?.style.setProperty('--wf-blind-pct', '0%');
          onPageAdvance(safePage + 1);
          return;
        } else {
          progressRef.current = 1;
          stageRef.current?.style.setProperty('--wf-blind-pct', '100%');
          onTogglePause();
          return;
        }
      }

      progressRef.current = nextP;
      stageRef.current?.style.setProperty('--wf-blind-pct', `${(nextP * 100).toFixed(3)}%`);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [paused, suspended, curSlice.length, hasNextPage, safePage, onPageAdvance, onTogglePause]);

  const isCascade = reflowMode === 'cascade';

  const renderPageItems = (slice: ProcessedSentence[], baseOffset: number, interactive: boolean) =>
    slice.map((s, localIdx) => {
      const globalIdx = baseOffset + localIdx;
      return (
        <div key={`${chapterKey}-${baseOffset}-${s.id}`}>
          {localIdx > 0 &&
            s.isNewParagraph &&
            !isCascade &&
            reflowMode !== 'original' &&
            s.type === 'sentence' && (
              <div class="wf-para-divider" style={{ color: theme.muted }} aria-hidden="true">
                · · ·
              </div>
            )}
          <SentenceBlock
            sentence={s}
            index={globalIdx}
            isActive={false}
            theme={theme}
            showMarginNotes={showMarginNotes}
            showGlossaryHover={interactive && showGlossaryHover}
            showUserBookmarks={showUserBookmarks}
            showPopularHighlights={showPopularHighlights}
            isSpotlightMode={false}
            isCascadeMode={isCascade}
            cascadeIndent={cascadeIndent}
            isFirstInPage={localIdx === 0}
            isQuoteSaved={savedQuoteTextSet.has(s.text)}
            sentenceGap={sentenceGap}
            enableOnDemandExplain={interactive && enableOnDemandExplain}
            onSelect={() => {}}
            onToggleQuote={interactive ? onToggleQuote : undefined}
            onOpenNotes={onOpenNotes}
            onRequestExplain={onRequestExplain}
            onDismissExplain={onDismissExplain}
          />
        </div>
      );
    });

  return (
    <div
      class="wf-content-column wf-blind-wrap"
      style={{
        maxWidth: `${contentWidth}px`,
        fontSize: `${fontSize}px`,
      }}
    >
      {!zenMode && (
        <div class="wf-blind-hud" onClick={(e) => e.stopPropagation()}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            <span style={{ color: theme.accent, fontWeight: 600 }}>
              {paused ? '卷帘已暂停' : '卷帘静止阅读中'}
            </span>
            <span>
              第 {safePage + 1} / {totalPages} 页 · {speedCharsPerMin} 字/分
            </span>
            <span style={{ opacity: 0.72 }}>点页面或按空格暂停 · [ / ] 调速</span>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
            <button
              class="wf-btn"
              style={{ borderColor: theme.border, padding: '2px 7px' }}
              title="减慢卷帘速度 ([)"
              onClick={() => onChangeSpeed(-40)}
            >
              慢
            </button>
            <button
              class="wf-btn"
              style={{ borderColor: theme.border, padding: '2px 7px' }}
              title="加快卷帘速度 (])"
              onClick={() => onChangeSpeed(40)}
            >
              快
            </button>
            <button
              class="wf-btn"
              style={{
                borderColor: theme.accent,
                backgroundColor: theme.activeBg,
                color: theme.accent,
                padding: '2px 8px',
                fontWeight: 600,
              }}
              onClick={onTogglePause}
            >
              {paused ? '继续' : '暂停'}
            </button>
            <button
              class="wf-btn"
              style={{ borderColor: theme.border, padding: '2px 8px' }}
              onClick={onExitBlind}
            >
              退出卷帘
            </button>
          </div>
        </div>
      )}

      {/* 双层静态卷帘舞台：底层当前页 + 顶层 clip-path 刷新下一页 + 柔和卷帘光线 */}
      <div
        ref={stageRef}
        class="wf-blind-stage"
        title={paused ? '点击继续卷帘刷新' : '点击暂停卷帘刷新'}
        onClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, aside, .wf-glossary-card')) return;
          const sel = window.getSelection();
          if (sel && sel.toString().trim().length > 0) return;
          onTogglePause();
        }}
      >
        <div class="wf-blind-layer">{renderPageItems(curSlice, start, true)}</div>

        <div class="wf-blind-layer wf-blind-next" aria-hidden="true">
          <div class="wf-blind-next-inner">
            {hasNextPage ? (
              renderPageItems(nextSlice, nextStart, false)
            ) : (
              <div
                style={{
                  padding: '48px 18px',
                  textAlign: 'center',
                  color: theme.muted,
                  fontFamily: '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
                  fontSize: '13.5px',
                  lineHeight: 1.8,
                }}
              >
                <div style={{ fontWeight: 600, color: theme.text, marginBottom: '6px' }}>
                  本章卷帘已读完
                </div>
                <div>按 → 或点击下方「{navNextLabel}」继续阅读</div>
              </div>
            )}
          </div>
        </div>

        <div class={`wf-blind-curtain-bar ${paused ? 'paused' : ''}`} aria-hidden="true" />
      </div>

      <div
        class="wf-chapter-footer"
        style={{ borderColor: theme.border, color: theme.muted }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          class="wf-btn"
          style={{ borderColor: theme.border }}
          onClick={() => {
            if (safePage > 0) onPageAdvance(safePage - 1);
            else onNavigateChapter('prev');
          }}
        >
          ← {safePage > 0 ? '上一页' : navPrevLabel}
        </button>
        <span style={{ fontVariantNumeric: 'tabular-nums' }}>
          第 {safePage + 1} / {totalPages} 页 · 卷帘静止刷新
        </span>
        <button
          class="wf-btn"
          style={{ borderColor: theme.accent, color: theme.accent, fontWeight: 600 }}
          onClick={() => {
            if (hasNextPage) onPageAdvance(safePage + 1);
            else onNavigateChapter('next');
          }}
        >
          {hasNextPage ? '下一页' : navNextLabel} →
        </button>
      </div>
    </div>
  );
}
