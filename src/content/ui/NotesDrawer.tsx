import { useState } from 'preact/hooks';
import type { ThemePalette } from '../../shared/themes';
import type { BookReviewNote, PopularHighlight, UserBookmark } from '../../shared/types';
import { IconClose, IconRefresh } from './Icons';

interface NotesDrawerProps {
  open: boolean;
  theme: ThemePalette;
  bookmarks: UserBookmark[];
  reviews: BookReviewNote[];
  popularHighlights: PopularHighlight[];
  onLocateText: (phrase: string) => void;
  onDeleteBookmark: (id: string) => void;
  onRefreshNotes: () => void;
  onClose: () => void;
}

export function NotesDrawer({
  open,
  theme,
  bookmarks,
  reviews,
  popularHighlights,
  onLocateText,
  onDeleteBookmark,
  onRefreshNotes,
  onClose,
}: NotesDrawerProps) {
  const [tab, setTab] = useState<'mine' | 'popular'>('mine');

  if (!open) return null;

  return (
    <div class="wf-drawer-backdrop" onClick={onClose}>
      <div
        class="wf-drawer"
        style={{ backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '14px' }}>划线与想法</strong>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onRefreshNotes} title="同步">
              <IconRefresh size={14} />
            </button>
            <button class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onClose} title="关闭">
              <IconClose size={14} />
            </button>
          </div>
        </div>

        <div class="wf-segmented" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
          <button
            class="wf-seg-btn"
            style={{
              flex: 1,
              backgroundColor: tab === 'mine' ? theme.bg : 'transparent',
              color: tab === 'mine' ? theme.text : theme.muted,
              fontWeight: tab === 'mine' ? 600 : 400,
            }}
            onClick={() => setTab('mine')}
          >
            我的笔记 ({bookmarks.length + reviews.length})
          </button>
          <button
            class="wf-seg-btn"
            style={{
              flex: 1,
              backgroundColor: tab === 'popular' ? theme.bg : 'transparent',
              color: tab === 'popular' ? theme.text : theme.muted,
              fontWeight: tab === 'popular' ? 600 : 400,
            }}
            onClick={() => setTab('popular')}
          >
            书友热门 ({popularHighlights.length})
          </button>
        </div>

        {tab === 'mine' ? (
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
