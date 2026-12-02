import { useState } from 'preact/hooks';
import type { ThemePalette } from '../../shared/themes';
import type { BookReviewNote, PopularHighlight, SavedQuote, UserBookmark } from '../../shared/types';
import { IconClose, IconRefresh } from './Icons';

interface NotesDrawerProps {
  open: boolean;
  theme: ThemePalette;
  bookTitle: string;
  quotes: SavedQuote[];
  bookmarks: UserBookmark[];
  reviews: BookReviewNote[];
  popularHighlights: PopularHighlight[];
  onLocateText: (phrase: string, sourceChapterTitle?: string) => void;
  onDeleteQuote: (id: string) => void;
  onCopyFeedback: (msg: string) => void;
  onDeleteBookmark: (id: string) => void;
  onRefreshNotes: () => void;
  onClose: () => void;
}

export function NotesDrawer({
  open,
  theme,
  bookTitle,
  quotes,
  bookmarks,
  reviews,
  popularHighlights,
  onLocateText,
  onDeleteQuote,
  onCopyFeedback,
  onDeleteBookmark,
  onRefreshNotes,
  onClose,
}: NotesDrawerProps) {
  const [tab, setTab] = useState<'quotes' | 'mine' | 'popular'>('quotes');

  if (!open) return null;

  const copyAllQuotesMarkdown = () => {
    if (quotes.length === 0) return;
    const lines = [
      `# 《${bookTitle}》金句笺`,
      '',
      ...quotes.map(
        (q) => `> ${q.text}\n>\n> —— ${q.chapterTitle || '当前章节'}\n`
      ),
    ];
    navigator.clipboard
      ?.writeText(lines.join('\n'))
      .then(() => onCopyFeedback(`已复制全部 ${quotes.length} 条金句（Markdown 格式）`))
      .catch(() => onCopyFeedback('复制失败，请检查浏览器剪贴板权限'));
  };

  return (
    <div class="wf-drawer-backdrop" onClick={onClose}>
      <div
        class="wf-drawer"
        style={{ backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '14px' }}>金句笺与划线笔记</strong>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onRefreshNotes} title="同步微信读书划线">
              <IconRefresh size={14} />
            </button>
            <button class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onClose} title="关闭">
              <IconClose size={14} />
            </button>
          </div>
        </div>

        <div class="wf-segmented" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
          {(
            [
              ['quotes', `金句笺 (${quotes.length})`],
              ['mine', `划线 (${bookmarks.length + reviews.length})`],
              ['popular', `热门 (${popularHighlights.length})`],
            ] as Array<['quotes' | 'mine' | 'popular', string]>
          ).map(([id, label]) => (
            <button
              key={id}
              class="wf-seg-btn"
              style={{
                flex: 1,
                backgroundColor: tab === id ? theme.bg : 'transparent',
                color: tab === id ? theme.text : theme.muted,
                fontWeight: tab === id ? 600 : 400,
              }}
              onClick={() => setTab(id)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'quotes' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {quotes.length > 0 && (
              <button
                class="wf-btn"
                style={{
                  borderColor: theme.border,
                  backgroundColor: theme.surface,
                  color: theme.accent,
                  fontWeight: 600,
                  justifyContent: 'center',
                }}
                onClick={copyAllQuotesMarkdown}
              >
                一键复制全部 {quotes.length} 条金句（Markdown）
              </button>
            )}

            {quotes.length === 0 ? (
              <div style={{ padding: '18px 6px', color: theme.muted, lineHeight: 1.75 }}>
                暂无圈点金句。读到打动你的句子时，直接按一下 <strong>S</strong> 键或<strong>双击该句</strong>，0.2 秒即可在左侧落下朱砂圈点并收进这里。
              </div>
            ) : (
              quotes.map((q) => (
                <div
                  key={q.id}
                  class="wf-note-card"
                  style={{
                    backgroundColor: theme.surface,
                    borderColor: theme.border,
                    borderLeft: `2.5px solid var(--wf-quote-seal, #B54534)`,
                  }}
                  onClick={() => {
                    onLocateText(q.text, q.chapterTitle);
                    onClose();
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      fontSize: '11px',
                      color: theme.muted,
                    }}
                  >
                    <span
                      style={{
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                        maxWidth: '62%',
                      }}
                    >
                      {q.chapterTitle || '圈点金句'}
                    </span>
                    <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                      <button
                        class="wf-btn"
                        style={{ padding: '2px 6px', fontSize: '11px', color: theme.accent }}
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard
                            ?.writeText(q.text)
                            .then(() => onCopyFeedback('已复制该条金句'))
                            .catch(() => {});
                        }}
                      >
                        复制
                      </button>
                      <button
                        class="wf-btn"
                        style={{ padding: '2px 6px', fontSize: '11px', color: theme.muted }}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteQuote(q.id);
                        }}
                      >
                        移除
                      </button>
                    </div>
                  </div>
                  <div style={{ fontSize: '13px', lineHeight: 1.7 }}>{q.text}</div>
                </div>
              ))
            )}
          </div>
        ) : tab === 'mine' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {reviews.length === 0 && bookmarks.length === 0 && (
              <div style={{ padding: '18px 6px', color: theme.muted, lineHeight: 1.7 }}>
                暂无划线或想法。在正文里直接鼠标拖选任意文字，即可加马克笔、波浪线、写想法或让 AI 讲人话。
              </div>
            )}

            {reviews.map((rev) => (
              <div
                key={rev.id}
                class="wf-note-card"
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                onClick={() => {
                  onLocateText(rev.abstract);
                  onClose();
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', color: theme.muted }}>
                  <span>{rev.authorName || '我的想法'}</span>
                  <span>{rev.syncedToWeRead ? '微信读书已同步' : '本地保存'}</span>
                </div>
                {rev.abstract && (
                  <div
                    style={{
                      fontSize: '12px',
                      color: theme.muted,
                      borderLeft: `2px solid ${theme.spotlightBar}`,
                      paddingLeft: '8px',
                      lineHeight: 1.55,
                    }}
                  >
                    {rev.abstract}
                  </div>
                )}
                <div style={{ fontSize: '13px', lineHeight: 1.65, fontWeight: 500 }}>{rev.content}</div>
              </div>
            ))}

            {bookmarks.map((bm) => (
              <div
                key={bm.id}
                class="wf-note-card"
                style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                onClick={() => {
                  onLocateText(bm.text);
                  onClose();
                }}
              >
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '11px',
                    color: theme.muted,
                  }}
                >
                  <span>
                    {bm.style === 'wave' ? '波浪线' : bm.style === 'line' ? '直线' : '马克笔'} ·{' '}
                    {bm.syncedToWeRead ? '已同步' : '本地保存'}
                  </span>
                  <button
                    class="wf-btn"
                    style={{ padding: '2px 6px', fontSize: '11px', color: theme.muted }}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteBookmark(bm.id);
                    }}
                  >
                    删除
                  </button>
                </div>
                <div style={{ fontSize: '12.5px', lineHeight: 1.65 }}>{bm.text}</div>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '9px' }}>
            {popularHighlights.length === 0 ? (
              <div style={{ padding: '18px 6px', color: theme.muted, lineHeight: 1.7 }}>
                当前书籍暂未获取到书友热门划线，点击右上角刷新按钮可重试。
              </div>
            ) : (
              popularHighlights.slice(0, 80).map((pop) => (
                <div
                  key={pop.id}
                  class="wf-note-card"
                  style={{ backgroundColor: theme.surface, borderColor: theme.border }}
                  onClick={() => {
                    onLocateText(pop.text);
                    onClose();
                  }}
                >
                  <div style={{ fontSize: '11px', color: theme.accent, fontWeight: 600 }}>
                    {pop.count} 位书友划过
                  </div>
                  <div style={{ fontSize: '12.5px', lineHeight: 1.65 }}>{pop.text}</div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </div>
  );
}
