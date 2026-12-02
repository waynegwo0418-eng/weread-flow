import type { ThemePalette } from '../../shared/themes';
import type { ChapterCatalogItem } from '../../shared/types';
import { IconClose } from './Icons';

interface CatalogDrawerProps {
  open: boolean;
  chapters: ChapterCatalogItem[];
  currentChapterTitle: string;
  theme: ThemePalette;
  onJump: (item: ChapterCatalogItem) => void;
  onClose: () => void;
}

export function CatalogDrawer({
  open,
  chapters,
  currentChapterTitle,
  theme,
  onJump,
  onClose,
}: CatalogDrawerProps) {
  if (!open) return null;

  return (
    <div class="wf-drawer-backdrop left" onClick={onClose}>
      <div
        class="wf-drawer"
        style={{ backgroundColor: theme.bg, borderColor: theme.border, color: theme.text }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '14px' }}>全书目录</strong>
          <button type="button" class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onClose}>
            <IconClose size={14} />
          </button>
        </div>

        {chapters.length === 0 ? (
          <div style={{ padding: '18px 6px', color: theme.muted, lineHeight: 1.7 }}>
            暂未读取到全书目录。你可以先返回微信读书原版点开一次目录，或刷新当前页面后再打开目录抽屉。
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {chapters.map((ch, idx) => {
              const active = ch.title.trim() === currentChapterTitle.trim();
              return (
                <button
                  key={`${ch.chapterUid}-${idx}`}
                  type="button"
                  class="wf-catalog-item"
                  style={{
                    paddingLeft: `${11 + Math.max(0, ch.level - 1) * 14}px`,
                    backgroundColor: active ? theme.activeBg : 'transparent',
                    borderColor: active ? theme.accent : 'transparent',
                    fontWeight: active ? '600' : '400',
                    color: active ? theme.accent : theme.text,
                  }}
                  onClick={() => {
                    onJump(ch);
                    onClose();
                  }}
                >
                  {ch.title}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
