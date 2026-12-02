import { useState } from 'preact/hooks';
import type { ThemePalette } from '../../shared/themes';
import type { ChapterCompanionData, ResolvedGenre } from '../../shared/types';
import { IconChevronDown, IconChevronUp, IconRefresh, IconSparkle } from './Icons';
import { adjustGlossaryTooltipPosition } from './SentenceBlock';

interface ChapterMapCardProps {
  data: ChapterCompanionData | null;
  loading: boolean;
  error: string | null;
  hasApiKey: boolean;
  theme: ThemePalette;
  showGlossary: boolean;
  onJumpToUnit: (unitId: number, anchor?: string) => void;
  onRefresh: () => void;
  onOpenAISettings: () => void;
}

const GENRE_LABELS: Record<ResolvedGenre, string> = {
  fiction: '小说文学伴读',
  nonfiction: '社科商业伴读',
  history: '历史传记伴读',
};

export function ChapterMapCard({
  data,
  loading,
  error,
  hasApiKey,
  theme,
  showGlossary,
  onJumpToUnit,
  onRefresh,
  onOpenAISettings,
}: ChapterMapCardProps) {
  const [collapsed, setCollapsed] = useState(false);

  if (!hasApiKey) {
    return (
      <section class="wf-map-card" aria-label="AI 伴读导读地图">
        <div class="wf-map-head">
          <div class="wf-map-head-left">
            <span class="wf-map-badge">
              <IconSparkle size={11} />
              <span>AI 伴读点评本</span>
            </span>
            <span style={{ color: theme.muted, fontSize: '12px' }}>
              正文保持纯净零染色 · 接入 AI 后自动生成 15 秒导读地图、右侧书边眉批与人物/概念小词典
            </span>
          </div>
          <button
            class="wf-btn"
            style={{
              backgroundColor: theme.accentSoft,
              color: theme.accent,
              borderColor: theme.border,
            }}
            onClick={onOpenAISettings}
          >
            配置 AI 接口
          </button>
        </div>
      </section>
    );
  }

  const genreBadge = data ? GENRE_LABELS[data.genre] : 'AI 伴读点评';

  return (
    <section class="wf-map-card" aria-label="本章 15 秒导读地图">
      <div class="wf-map-head">
        <div class="wf-map-head-left">
          <span class="wf-map-badge">
            <IconSparkle size={11} />
            <span>{genreBadge}</span>
          </span>
          <span class="wf-map-title">本章 15 秒导读地图</span>
          {loading && (
            <span style={{ color: theme.muted, fontSize: '11.5px' }}>
              正在通读本章并提炼眉批…
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
          <button
            class="wf-btn"
            style={{ color: theme.muted, padding: '3px 7px', fontSize: '11.5px' }}
            title="重新生成本章导读地图、书边眉批与人物/概念词典"
            disabled={loading}
            onClick={onRefresh}
          >
            <IconRefresh size={12} />
            <span>{loading ? '生成中' : '重新提炼'}</span>
          </button>
          <button
            class="wf-icon-btn"
            style={{ width: '26px', height: '26px', color: theme.muted }}
            title={collapsed ? '展开导读地图' : '收起导读地图'}
            onClick={() => setCollapsed((v) => !v)}
          >
            {collapsed ? <IconChevronDown size={14} /> : <IconChevronUp size={14} />}
          </button>
        </div>
      </div>

      {!collapsed && (
        <>
          {error && !data && (
            <div
              style={{
                marginTop: '10px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                color: theme.muted,
                fontSize: '12px',
              }}
            >
              <span>伴读提炼未完成：{error}</span>
              <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                <button
                  class="wf-btn"
                  style={{ borderColor: theme.border, color: theme.text }}
                  onClick={onRefresh}
                >
                  重试
                </button>
                <button
                  class="wf-btn"
                  style={{ borderColor: theme.border, color: theme.accent }}
                  onClick={onOpenAISettings}
                >
                  检查接口
                </button>
              </div>
            </div>
          )}

          {loading && !data && !error && (
            <div style={{ marginTop: '10px', color: theme.muted, fontSize: '12px' }}>
              AI 正在以精装点评本的方式通读本章：提炼一句导读、标注章节路标，并在右侧留白处写下克制眉批…
            </div>
          )}

          {data && (
            <>
              <div class="wf-map-summary">{data.summary}</div>

              {data.landmarks.length > 0 && (
                <div class="wf-map-landmarks">
                  {data.landmarks.map((lm, idx) => (
                    <button
                      key={`${lm.unitId}-${idx}`}
                      class="wf-landmark-chip"
                      title="点击直达本节正文位置"
                      onClick={() => onJumpToUnit(lm.unitId, lm.anchor)}
                    >
                      <span class="wf-landmark-num">{idx + 1}</span>
                      <span>{lm.label}</span>
                    </button>
                  ))}
                </div>
              )}

              {showGlossary && data.glossary.length > 0 && (
                <div class="wf-map-glossary">
                  <span class="wf-map-glossary-label">
                    {data.genre === 'fiction'
                      ? '本章人物/地名：'
                      : data.genre === 'history'
                        ? '本章人物/典故：'
                        : '本章核心概念：'}
                  </span>
                  {data.glossary.map((g, idx) => (
                    <span
                      key={`${g.term}-${idx}`}
                      class="wf-map-glossary-pill"
                      onMouseEnter={(e) => adjustGlossaryTooltipPosition(e.currentTarget as HTMLElement)}
                    >
                      <span>{g.term}</span>
                      <span class="wf-glossary-card" role="tooltip">
                        <span class="wf-glossary-card-head">
                          <span class="wf-glossary-card-term">{g.term}</span>
                          <span class="wf-glossary-card-role">{g.role}</span>
                        </span>
                        <span class="wf-glossary-card-brief">{g.brief}</span>
                      </span>
                    </span>
                  ))}
                </div>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
