import { memo } from 'preact/compat';
import type { ThemePalette } from '../../shared/themes';
import type {
  GlossaryEntity,
  ProcessedSentence,
  UnderlineStyle,
} from '../../shared/types';
import { IconClose, IconNote, IconSparkle } from './Icons';

interface SentenceBlockProps {
  sentence: ProcessedSentence;
  index: number;
  isActive: boolean;
  isHovered?: boolean;
  haloOpacity?: number;
  theme: ThemePalette;
  showMarginNotes: boolean;
  showGlossaryHover: boolean;
  showUserBookmarks: boolean;
  showPopularHighlights: boolean;
  isSpotlightMode: boolean;
  isCascadeMode?: boolean;
  isOriginalMode?: boolean;
  cascadeIndent?: boolean;
  isFirstInPage?: boolean;
  isQuoteSaved?: boolean;
  sentenceGap: number;
  enableOnDemandExplain: boolean;
  inlineExplanation?: { loading?: boolean; text?: string };
  onSelect: (index: number) => void;
  onMouseEnter?: (index: number) => void;
  onToggleQuote?: (index: number) => void;
  onOpenNotes: (sentenceIndex: number) => void;
  onRequestExplain: (sentenceIndex: number) => void;
  onDismissExplain: (sentenceIndex: number) => void;
}

interface AtomicSegment {
  start: number;
  end: number;
  glossary?: GlossaryEntity;
  bookmarkStyle?: UnderlineStyle;
  isPopular?: boolean;
}

function sliceAtomicSegmentsInRange(
  sentence: ProcessedSentence,
  rangeStart: number,
  rangeEnd: number,
  showGlossary: boolean,
  showPopular: boolean,
  showBookmarks: boolean
): AtomicSegment[] {
  const points = new Set<number>([rangeStart, rangeEnd]);

  const addClamped = (s: number, e: number) => {
    const cs = Math.max(rangeStart, Math.min(rangeEnd, s));
    const ce = Math.max(rangeStart, Math.min(rangeEnd, e));
    if (ce > cs) {
      points.add(cs);
      points.add(ce);
    }
  };

  if (showGlossary) {
    for (const g of sentence.glossarySpans) addClamped(g.start, g.end);
  }
  if (showPopular) {
    for (const p of sentence.popularRanges) addClamped(p.start, p.end);
  }
  if (showBookmarks) {
    for (const bm of sentence.userBookmarks) addClamped(bm.start, bm.end);
  }

  const sorted = Array.from(points).sort((a, b) => a - b);
  const out: AtomicSegment[] = [];

  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i];
    const end = sorted[i + 1];
    if (end <= start) continue;
    const mid = (start + end) / 2;

    const g = showGlossary
      ? sentence.glossarySpans.find((span) => span.start <= mid && span.end >= mid)
      : undefined;
    const pop = showPopular
      ? sentence.popularRanges.find((p) => p.start <= mid && p.end >= mid)
      : undefined;
    const bm = showBookmarks
      ? sentence.userBookmarks.find((b) => b.start <= mid && b.end >= mid)
      : undefined;

    out.push({
      start,
      end,
      glossary: g?.entity,
      bookmarkStyle: bm?.style,
      isPopular: Boolean(pop),
    });
  }
  return out;
}

/**
 * 悬停词典卡片自适应定位：避免靠顶、靠左、靠右时卡片被窗口裁切
 */
export function adjustGlossaryTooltipPosition(el: HTMLElement) {
  const rect = el.getBoundingClientRect();
  el.dataset.pos = rect.top < 155 ? 'bottom' : 'top';
  if (rect.left < 145) {
    el.dataset.align = 'left';
  } else if (window.innerWidth - rect.right < 145) {
    el.dataset.align = 'right';
  } else {
    el.dataset.align = 'center';
  }
}

function renderTextRange(
  sentence: ProcessedSentence,
  rangeStart: number,
  rangeEnd: number,
  showGlossary: boolean,
  showPopular: boolean,
  showBookmarks: boolean,
  keyPrefix: string
) {
  const segments = sliceAtomicSegmentsInRange(
    sentence,
    rangeStart,
    rangeEnd,
    showGlossary,
    showPopular,
    showBookmarks
  );

  return segments.map((seg, i) => {
    const piece = sentence.text.slice(seg.start, seg.end);
    const classes: string[] = [];

    if (seg.isPopular) classes.push('wf-kw-popular');
    if (seg.bookmarkStyle === 'marker') classes.push('wf-bm-marker');
    else if (seg.bookmarkStyle === 'wave') classes.push('wf-bm-wave');
    else if (seg.bookmarkStyle === 'line') classes.push('wf-bm-line');

    if (seg.glossary) {
      classes.push('wf-glossary-term');
      return (
        <span
          key={`${keyPrefix}-${i}`}
          class={classes.join(' ')}
          onMouseEnter={(e) => adjustGlossaryTooltipPosition(e.currentTarget as HTMLElement)}
        >
          {piece}
          <span class="wf-glossary-card" role="tooltip" onClick={(e) => e.stopPropagation()}>
            <span class="wf-glossary-card-head">
              <span class="wf-glossary-card-term">{seg.glossary.term}</span>
              <span class="wf-glossary-card-role">{seg.glossary.role}</span>
            </span>
            <span class="wf-glossary-card-brief">{seg.glossary.brief}</span>
          </span>
        </span>
      );
    }

    if (classes.length === 0) return <span key={`${keyPrefix}-${i}`}>{piece}</span>;
    return (
      <span key={`${keyPrefix}-${i}`} class={classes.join(' ')}>
        {piece}
      </span>
    );
  });
}

export function renderCleanSentenceSpans(
  sentence: ProcessedSentence,
  showGlossary: boolean,
  showPopular: boolean,
  showBookmarks: boolean,
  cascadeIndent = true
) {
  // 方案 5：意群呼吸断行（按人眼一次注视 8~18 字自然意群分行，精确映射划线与词典）
  if (sentence.breathLines && sentence.breathLines.length > 0) {
    return (
      <span class={cascadeIndent ? 'wf-breath-indent' : 'wf-breath-flush'}>
        {sentence.breathLines.map((line, idx) => (
          <span key={`bl-${idx}`} class={`wf-breath-line wf-breath-l${line.level}`}>
            {renderTextRange(
              sentence,
              line.start,
              line.end,
              showGlossary,
              showPopular,
              showBookmarks,
              `bl-${idx}`
            )}
          </span>
        ))}
      </span>
    );
  }

  // 超 80 字巨长复句：在强语法边界处做同块内齐整软换行，保持完整句与划线精准映射
  if (sentence.softLines && sentence.softLines.length >= 2) {
    let cursor = 0;
    return sentence.softLines.map((lineText, idx) => {
      const found = sentence.text.indexOf(lineText, cursor);
      const start = found !== -1 ? found : cursor;
      const end = Math.min(sentence.text.length, start + lineText.length);
      cursor = end;
      return (
        <span key={`sl-${idx}`} class="wf-soft-line">
          {renderTextRange(
            sentence,
            start,
            end,
            showGlossary,
            showPopular,
            showBookmarks,
            `sl-${idx}`
          )}
        </span>
      );
    });
  }

  return renderTextRange(
    sentence,
    0,
    sentence.text.length,
    showGlossary,
    showPopular,
    showBookmarks,
    's'
  );
}

function SentenceBlockInner({
  sentence,
  index,
  isActive,
  isHovered,
  haloOpacity,
  theme,
  showMarginNotes,
  showGlossaryHover,
  showUserBookmarks,
  showPopularHighlights,
  isSpotlightMode,
  isCascadeMode = false,
  isOriginalMode = false,
  cascadeIndent = true,
  isFirstInPage = false,
  isQuoteSaved = false,
  sentenceGap,
  enableOnDemandExplain,
  inlineExplanation,
  onSelect,
  onMouseEnter,
  onToggleQuote,
  onOpenNotes,
  onRequestExplain,
  onDismissExplain,
}: SentenceBlockProps) {
  if (sentence.type === 'image' && sentence.imageSrc) {
    return (
      <div class="wf-image-wrap">
        <img
          src={sentence.imageSrc}
          alt="书籍插图"
          onClick={() => window.open(sentence.imageSrc, '_blank', 'noopener')}
        />
      </div>
    );
  }

  if (sentence.type === 'heading') {
    return (
      <h2
        data-wf-idx={index}
        class="wf-heading"
        style={{
          color: theme.text,
          opacity: isSpotlightMode && haloOpacity !== undefined ? Math.max(0.6, haloOpacity) : 1,
        }}
        onClick={() => onSelect(index)}
      >
        {sentence.text}
      </h2>
    );
  }

  const effectiveGap = isCascadeMode
    ? Math.max(4, Math.round(sentenceGap * 0.65))
    : sentenceGap;

  const style: Record<string, string | number> = {
    color: theme.text,
    marginBottom: `${effectiveGap}px`,
  };

  if (isSpotlightMode && haloOpacity !== undefined) {
    style.opacity = haloOpacity;
    if (isActive) {
      style.backgroundColor = theme.spotlightBg;
      style.borderLeftColor = theme.spotlightBar;
    }
  }

  const extraClasses = [
    isCascadeMode ? 'wf-cascade-unit' : '',
    isCascadeMode && sentence.isNewParagraph && !isFirstInPage ? 'wf-cascade-new-para' : '',
    !isCascadeMode && !isOriginalMode && sentence.isNewParagraph && !isFirstInPage ? 'wf-new-para' : '',
    !isCascadeMode && sentence.isDialogue ? 'wf-dialogue-unit' : '',
    isActive ? 'wf-is-active' : '',
    isHovered ? 'wf-is-hovered' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      data-wf-idx={index}
      class={`wf-sentence ${extraClasses}`}
      style={style}
      onMouseEnter={() => onMouseEnter?.(index)}
      onClick={() => {
        const sel = window.getSelection();
        if (sel && sel.toString().trim().length > 0) return;
        onSelect(index);
      }}
      onDblClick={(e) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('button, aside, .wf-explain-inline, .wf-glossary-card')) return;
        if (!onToggleQuote) return;
        e.preventDefault();
        const rootNode = (e.currentTarget as HTMLElement).getRootNode() as ShadowRoot | Document;
        if (typeof (rootNode as ShadowRoot & { getSelection?: () => Selection | null }).getSelection === 'function') {
          (rootNode as ShadowRoot & { getSelection: () => Selection | null }).getSelection()?.removeAllRanges();
        }
        window.getSelection()?.removeAllRanges();
        onToggleQuote(index);
      }}
    >
      {/* 0.2 秒古书朱砂圈点金句印记 */}
      {isQuoteSaved ? (
        <button
          key="quote-seal"
          type="button"
          class="wf-quote-seal"
          title="已圈点收藏为金句（点击或按 S 取消）"
          aria-label="已收藏金句"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleQuote?.(index);
          }}
        />
      ) : null}

      <span>
        {renderCleanSentenceSpans(
          sentence,
          showGlossaryHover,
          showPopularHighlights,
          showUserBookmarks,
          cascadeIndent
        )}
      </span>

      {sentence.notes.length > 0 && (
        <button
          class="wf-note-badge"
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.border,
            color: theme.accent,
          }}
          title="查看本句的想法与笔记"
          onClick={(e) => {
            e.stopPropagation();
            onOpenNotes(index);
          }}
        >
          <IconNote size={11} />
          <span>{sentence.notes.length}</span>
        </button>
      )}

      <span class="wf-sentence-actions">
        {onToggleQuote ? (
          <button
            type="button"
            class={`wf-quote-trigger ${isQuoteSaved ? 'saved' : ''}`}
            style={{ color: isQuoteSaved ? 'var(--wf-quote-seal)' : theme.muted }}
            title={isQuoteSaved ? '已圈点收藏金句（点此或按 S 取消）' : '圈点收藏本句金句（快捷键 S 或双击本句）'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => {
              e.stopPropagation();
              onToggleQuote(index);
            }}
          >
            <span class="wf-quote-dot-icon" />
          </button>
        ) : null}

        {enableOnDemandExplain && (
          <button
            class={`wf-explain-trigger ${inlineExplanation ? 'visible' : ''}`}
            style={{
              color: theme.accent,
              borderColor: inlineExplanation ? theme.border : 'transparent',
              backgroundColor: inlineExplanation ? theme.surface : 'transparent',
            }}
            title="AI 讲人话：用一句大白话讲明白这句话"
            onClick={(e) => {
              e.stopPropagation();
              onRequestExplain(index);
            }}
          >
            <IconSparkle size={13} />
          </button>
        )}
      </span>

      {/* 方案 1：名师书边眉批（静谧置于右侧留白，零正文干扰） */}
      {showMarginNotes && sentence.marginNote && (
        <aside
          class="wf-margin-note"
          aria-label="AI 书边眉批"
          onClick={(e) => e.stopPropagation()}
        >
          <span class="wf-margin-tag">{sentence.marginNote.tag}</span>
          <span>{sentence.marginNote.note}</span>
        </aside>
      )}

      {inlineExplanation && (
        <div
          class="wf-explain-inline"
          style={{
            backgroundColor: theme.surface,
            borderColor: theme.accent,
            color: theme.text,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div>
            <span style={{ color: theme.accent, fontWeight: 600, marginRight: '6px' }}>大白话</span>
            <span>{inlineExplanation.loading ? '正在提炼通俗解释…' : inlineExplanation.text}</span>
          </div>
          <button
            class="wf-icon-btn"
            style={{ width: '20px', height: '20px', color: theme.muted }}
            title="收起"
            onClick={() => onDismissExplain(index)}
          >
            <IconClose size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * 精准 memo：滚轮追焦切换 activeIdx 时，仅重绘透明度/焦点变化的相邻几句，
 * 长章节几百句零多余 diff，滑动全程 60fps 顺滑
 */
export const SentenceBlock = memo(SentenceBlockInner);
