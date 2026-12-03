import { useEffect, useRef, useState } from 'preact/hooks';
import { getAvailableLocalPapers, THEME_ORDER, THEMES, type ThemePalette } from '../../shared/themes';
import type {
  BookGenre,
  CascadeDensity,
  CascadeSplitStrategy,
  ReadingMode,
  ReflowMode,
  UserSettings,
  WeReadBookMeta,
} from '../../shared/types';
import {
  clearCustomBackground,
  saveCustomBackgroundFile,
  type CustomBgRecord,
} from './bg-manager';
import type { ImportedFontRecord } from './font-manager';
import { FontStudio } from './FontStudio';
import { IconClose, IconUpload } from './Icons';

export type DrawerTab = 'reading' | 'fonts' | 'ai';

interface SettingsDrawerProps {
  open: boolean;
  initialTab?: DrawerTab;
  settings: UserSettings;
  theme: ThemePalette;
  bookMeta: WeReadBookMeta;
  customBg: CustomBgRecord | null;
  importedFonts: ImportedFontRecord[];
  companionStatus: string;
  onChange: (next: UserSettings, explainToast?: string) => void;
  onCustomBgChange: (next: CustomBgRecord | null) => void;
  onImportedFontsChange: (next: ImportedFontRecord[]) => void;
  onTriggerCompanion: (forceRefresh?: boolean) => void;
  onClose: () => void;
}

const MODE_OPTIONS: Array<{ id: ReadingMode; title: string; desc: string }> = [
  {
    id: 'spotlight',
    title: '柔光聚光灯（温润视线波纹 · 默认）',
    desc: '当前句 100% 清晰，已读上文保持 68%~84% 温润可读方便随时回瞄，未读下文柔和退后；键盘推进稳居屏幕上 1/3 黄金视线带',
  },
  {
    id: 'paged',
    title: '静态分页（最像 Kindle 纸书）',
    desc: '按屏切分成静止书页，阅读本页期间画面绝对静止零滚动；鼠标滑过轻柔提亮，← / → 翻页',
  },
  {
    id: 'trio',
    title: '中央三句专注窗（深度防走神）',
    desc: '屏幕正中安静呈现 3 段话，按空格原地柔和淡换，彻底消灭滚动条与画面位移',
  },
  {
    id: 'free',
    title: '自由阅读（无拘束滑动）',
    desc: '全页所有段落 100% 清晰可见，自由上下滚动，纯享编辑级微段与精装伴读点评本',
  },
];

const REFLOW_OPTIONS: Array<{ id: ReflowMode; title: string; desc: string }> = [
  {
    id: 'cascade',
    title: '意群呼吸断行（推荐）',
    desc: '按人眼一次注视（8~18 字）的自然语意气口排句，内置中文分词绝不劈词、绝不留孤立标点，让目光像滑梯般垂直顺流而下',
  },
  {
    id: 'editorial',
    title: '编辑级语义微段',
    desc: '严守单句完整不乱劈；按逻辑转折、对话切换、时空转换与 DP 均衡算法，把长段重排为 2~3 行精排微段',
  },
  {
    id: 'strict',
    title: '纯净一句一段',
    desc: '严格按完整句号拆分，绝不在普通逗号处乱砍，仅超过 80 字复句在分号/强转折处同块齐整换行',
  },
  {
    id: 'original',
    title: '原书自然段（对照原貌）',
    desc: '保持原书自然段落不拆分，方便随时对比重排前后的轻松感',
  },
];

const GENRE_OPTIONS: Array<{ id: BookGenre; title: string; desc: string }> = [
  {
    id: 'auto',
    title: '智能识别题材（推荐）',
    desc: 'AI 根据书名与正文自动判断是小说、社科还是历史，切换对应口吻写眉批与词典',
  },
  {
    id: 'fiction',
    title: '小说 / 文学',
    desc: '绝不生硬拆论点，专注点破人物潜台词、情感暗流、细节伏笔与人物关系小卡片',
  },
  {
    id: 'nonfiction',
    title: '社科 / 商业 / 科普',
    desc: '像好编辑一样一针见血提炼核心结论、反直觉观点、逻辑转折与专业术语速查',
  },
  {
    id: 'history',
    title: '历史 / 传记 / 纪实',
    desc: '梳理前因后果与历史节点，随手补充人物背景、官职制度与典故小词条',
  },
];

export function SettingsDrawer({
  open,
  initialTab = 'reading',
  settings,
  theme,
  bookMeta,
  customBg,
  importedFonts,
  companionStatus,
  onChange,
  onCustomBgChange,
  onImportedFontsChange,
  onTriggerCompanion,
  onClose,
}: SettingsDrawerProps) {
  const [tab, setTab] = useState<DrawerTab>(initialTab);
  const [testMsg, setTestMsg] = useState('');
  const [testing, setTesting] = useState(false);
  const [bgMsg, setBgMsg] = useState('');
  const bgFileRef = useRef<HTMLInputElement>(null);
  const availableLocalPapers = getAvailableLocalPapers();

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  if (!open) return null;

  const patch = (partial: Partial<UserSettings>, explainToast?: string) => {
    onChange({ ...settings, ...partial }, explainToast);
  };

  const patchCompanion = (
    partial: Partial<UserSettings['companion']>,
    explainToast?: string
  ) => {
    onChange(
      {
        ...settings,
        companion: { ...settings.companion, ...partial },
      },
      explainToast
    );
  };

  const patchOptical = (
    partial: Partial<UserSettings['optical']>,
    explainToast?: string
  ) => {
    onChange(
      {
        ...settings,
        optical: { ...settings.optical, ...partial },
      },
      explainToast
    );
  };

  const patchAI = (partial: Partial<UserSettings['ai']>) => {
    onChange({
      ...settings,
      ai: { ...settings.ai, ...partial },
    });
  };

  const handleUploadBg = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    setBgMsg('正在保存自定义背景图…');
    try {
      const rec = await saveCustomBackgroundFile(file);
      onCustomBgChange(rec);
      patch({ customBgEnabled: true, localPaperId: '' }, `已启用你的自定义纸纹背景「${rec.name}」`);
      setBgMsg(`已应用：${rec.name}`);
    } catch (err) {
      setBgMsg(err instanceof Error ? err.message : String(err));
    } finally {
      input.value = '';
    }
  };

  const handleRemoveBg = async () => {
    await clearCustomBackground();
    onCustomBgChange(null);
    patch({ customBgEnabled: false }, '已恢复内置真实纸纹背景');
    setBgMsg('');
  };

  const handleTestAI = async () => {
    setTesting(true);
    setTestMsg('正在测试接口连通性…');
    try {
      const res = (await chrome.runtime.sendMessage({
        type: 'WEREAD_FLOW_AI_TEST',
        ai: settings.ai,
      })) as { ok: boolean; message: string };
      setTestMsg(res?.ok ? res.message : `连接失败：${res?.message || '请检查配置'}`);
    } catch (err) {
      setTestMsg(`连接失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setTesting(false);
    }
  };

  const activeCardStyle = (active: boolean) => ({
    borderColor: active ? theme.accent : theme.border,
    backgroundColor: active ? theme.activeBg : theme.surface,
  });

  return (
    <div class="wf-drawer-backdrop" onClick={onClose}>
      <div
        class="wf-drawer"
        style={{
          backgroundColor: theme.bg,
          borderColor: theme.border,
          color: theme.text,
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '14px' }}>阅读设置与选项说明</strong>
          <button class="wf-icon-btn" style={{ borderColor: theme.border }} onClick={onClose} title="关闭">
            <IconClose size={14} />
          </button>
        </div>

        {/* 清晰三大分区 */}
        <div class="wf-segmented" style={{ backgroundColor: theme.surface, borderColor: theme.border }}>
          {(
            [
              ['reading', '阅读与伴读'],
              ['fonts', '字体选择'],
              ['ai', 'AI 接口配置'],
            ] as Array<[DrawerTab, string]>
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

        {/* ===== TAB 1：阅读与伴读（每项带直白中文说明） ===== */}
        {tab === 'reading' && (
          <>
            <div class="wf-section" style={{ borderColor: theme.border }}>
              <div class="wf-section-title">1. 阅读方式（解决滚动干扰）</div>
              {MODE_OPTIONS.map((m) => {
                const active = settings.readingMode === m.id;
                return (
                  <button
                    key={m.id}
                    class="wf-mode-card"
                    style={activeCardStyle(active)}
                    onClick={() =>
                      patch({ readingMode: m.id }, `已切换为「${m.title.replace(/（.*?）/, '')}」：${m.desc}`)
                    }
                  >
                    <span style={{ fontWeight: 600, color: active ? theme.accent : theme.text }}>
                      {m.title}
                    </span>
                    <span class="wf-option-desc">{m.desc}</span>
                  </button>
                );
              })}
            </div>

            <div class="wf-section" style={{ borderColor: theme.border }}>
              <div class="wf-section-title">2. 段落重新排版方式（核心减负引擎）</div>
              {REFLOW_OPTIONS.map((r) => {
                const active = settings.reflowMode === r.id;
                return (
                  <button
                    key={r.id}
                    class="wf-mode-card"
                    style={activeCardStyle(active)}
                    onClick={() =>
                      patch(
                        { reflowMode: r.id },
                        `已切换段落重排为「${r.title.replace(/（.*?）/, '')}」：${r.desc}`
                      )
                    }
                  >
                    <span style={{ fontWeight: 600, color: active ? theme.accent : theme.text }}>
                      {r.title}
                    </span>
                    <span class="wf-option-desc">{r.desc}</span>
                  </button>
                );
              })}

              {settings.reflowMode === 'cascade' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', marginTop: '4px' }}>
                  <div style={{ fontSize: '12px', fontWeight: 600 }}>意群断行自定义（彻底杜绝词中切断）</div>

                  <div class="wf-grid-2">
                    {(
                      [
                        {
                          id: 'syntax' as CascadeSplitStrategy,
                          title: '智能语法气口（推荐）',
                          desc: '标点断行 + 超长无标点句仅在明确虚词/动词前断行，死守专名、成语与引号不劈词',
                        },
                        {
                          id: 'punctuation' as CascadeSplitStrategy,
                          title: '纯净标点断行',
                          desc: '100% 仅在逗号、分号、冒号、破折号处断行，完全不切无标点短语，绝对严谨',
                        },
                      ] as const
                    ).map((st) => {
                      const active = settings.cascadeStrategy === st.id;
                      return (
                        <button
                          key={st.id}
                          class="wf-mode-card"
                          style={activeCardStyle(active)}
                          onClick={() =>
                            patch(
                              { cascadeStrategy: st.id },
                              `已切至「${st.title.replace(/（.*?）/, '')}」：${st.desc}`
                            )
                          }
                        >
                          <span style={{ fontWeight: 600, fontSize: '12px', color: active ? theme.accent : theme.text }}>
                            {st.title}
                          </span>
                          <span class="wf-option-desc">{st.desc}</span>
                        </button>
                      );
                    })}
                  </div>

                  <div style={{ fontSize: '11.5px', color: theme.muted }}>每行节奏松紧度</div>
                  <div class="wf-grid-3">
                    {(
                      [
                        ['compact', '紧凑 (~14字)', '短促轻快，最省眼动'],
                        ['balanced', '适中 (~18字)', '默认黄金单次注视广度'],
                        ['relaxed', '舒展 (~24字)', '保留更长散文呼吸感'],
                      ] as Array<[CascadeDensity, string, string]>
                    ).map(([id, label, desc]) => {
                      const active = settings.cascadeDensity === id;
                      return (
                        <button
                          key={id}
                          class="wf-btn"
                          style={{
                            ...activeCardStyle(active),
                            justifyContent: 'center',
                            padding: '7px 4px',
                            fontSize: '11.5px',
                            fontWeight: active ? 600 : 500,
                            color: active ? theme.accent : theme.text,
                          }}
                          title={desc}
                          onClick={() =>
                            patch({ cascadeDensity: id }, `意群节奏已调至「${label}」：${desc}`)
                          }
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>

                  <label class="wf-toggle-row">
                    <div>
                      <div style={{ fontWeight: 600 }}>意群轻阶梯缩进（关则为齐左诗行）</div>
                      <div class="wf-option-desc">
                        开启时句首齐左、后续意群轻缩进 1.5 字（最多 2 级），一眼分清主干与展开；关闭则所有意群整齐左对齐
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={settings.cascadeIndent}
                      onChange={(e) => {
                        const checked = (e.target as HTMLInputElement).checked;
                        patch(
                          { cascadeIndent: checked },
                          checked
                            ? '已开启「意群阶梯缩进」：句首齐左，承接意群轻退半步'
                            : '已切至「意群齐左诗行」：所有短行整齐左对齐'
                        );
                      }}
                    />
                  </label>
                </div>
              )}
            </div>

            <div class="wf-section" style={{ borderColor: theme.border }}>
              <div class="wf-section-title">3. 真实纸纹背景与电子纸光学调光</div>
              <div class="wf-grid-3">
                {THEME_ORDER.map((tid) => {
                  const t = THEMES[tid];
                  const active = settings.theme === tid && !settings.customBgEnabled && !settings.localPaperId;
                  return (
                    <button
                      key={tid}
                      type="button"
                      class="wf-mode-card"
                      style={{
                        ...activeCardStyle(active),
                        alignItems: 'center',
                        textAlign: 'center',
                        padding: '8px 6px',
                      }}
                      onClick={() =>
                        patch(
                          { theme: tid, localPaperId: '', customBgEnabled: false },
                          `已切至「${t.name}」：${t.desc}`
                        )
                      }
                    >
                      <span
                        style={{
                          width: '22px',
                          height: '22px',
                          borderRadius: '999px',
                          backgroundColor: t.swatchBg,
                          border: `1px solid ${t.swatchBorder}`,
                          marginBottom: '4px',
                        }}
                      />
                      <span style={{ fontWeight: active ? 600 : 500, fontSize: '12px' }}>{t.name}</span>
                    </button>
                  );
                })}
              </div>
              <div class="wf-option-desc">{THEMES[settings.theme].desc}</div>

              {availableLocalPapers.length > 0 ? (
                <>
                  <div style={{ marginTop: '4px', fontSize: '12px', fontWeight: 600 }}>
                    精选实拍无缝真纸纹（也可在顶栏一键切换）
                  </div>
                  <div class="wf-grid-3">
                    {availableLocalPapers.map((paper) => {
                      const active = !settings.customBgEnabled && settings.localPaperId === paper.id;
                      return (
                        <button
                          key={paper.id}
                          type="button"
                          class="wf-mode-card"
                          style={{
                            ...activeCardStyle(active),
                            alignItems: 'center',
                            textAlign: 'center',
                            padding: '8px 6px',
                          }}
                          onClick={() =>
                            patch(
                              {
                                theme: paper.baseTheme,
                                localPaperId: paper.id,
                                customBgEnabled: false,
                              },
                              `已切至真纸「${paper.name}」：${paper.desc}`
                            )
                          }
                        >
                          <span
                            style={{
                              width: '28px',
                              height: '20px',
                              borderRadius: '5px',
                              backgroundColor: paper.swatchBg,
                              backgroundImage: `url("${paper.url}")`,
                              backgroundSize: '42px 42px',
                              border: `1px solid ${paper.swatchBorder}`,
                              marginBottom: '4px',
                            }}
                          />
                          <span style={{ fontWeight: active ? 600 : 500, fontSize: '12px' }}>
                            {paper.name}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              ) : null}

              {/* 自定义上传纸纹背景图 */}
              <div style={{ display: 'flex', gap: '7px', marginTop: '2px' }}>
                <input
                  ref={bgFileRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  style={{ display: 'none' }}
                  onChange={handleUploadBg}
                />
                <button
                  class="wf-btn"
                  style={{
                    flex: 1,
                    borderColor: settings.customBgEnabled ? theme.accent : theme.border,
                    backgroundColor: settings.customBgEnabled ? theme.activeBg : theme.surface,
                    color: settings.customBgEnabled ? theme.accent : theme.text,
                  }}
                  onClick={() => bgFileRef.current?.click()}
                >
                  <IconUpload size={13} />
                  <span>{customBg ? `更换背景图（${customBg.name.slice(0, 12)}）` : '上传自定义纸纹/背景图'}</span>
                </button>
                {customBg && (
                  <button
                    class="wf-btn"
                    style={{ borderColor: theme.border, backgroundColor: theme.surface, color: theme.muted }}
                    onClick={handleRemoveBg}
                  >
                    恢复纸纹
                  </button>
                )}
              </div>
              {bgMsg ? <div key="bg-msg" style={{ fontSize: '11.5px', color: theme.accent }}>{bgMsg}</div> : null}

              <div style={{ marginTop: '4px', fontSize: '12px', fontWeight: 600 }}>
                一键光学护眼预设（独立于系统亮度）
              </div>
              <div class="wf-grid-3">
                {(
                  [
                    {
                      label: '原生清晰',
                      val: { brightness: 100, warmth: 0, einkSoft: false },
                      toast: '已恢复原生清晰屏幕光效',
                    },
                    {
                      label: 'Kindle 墨水纸',
                      val: { brightness: 93, warmth: 12, einkSoft: true },
                      toast: '已切至「Kindle 墨水纸」光学调光：柔和反差 + 微暖纸光，长读不酸眼',
                    },
                    {
                      label: '深夜暖台灯',
                      val: { brightness: 80, warmth: 24, einkSoft: true },
                      toast: '已切至「深夜暖台灯」光学调光：温柔减光 + 琥珀护眼色温',
                    },
                  ] as const
                ).map((preset) => {
                  const active =
                    settings.optical.brightness === preset.val.brightness &&
                    settings.optical.warmth === preset.val.warmth &&
                    settings.optical.einkSoft === preset.val.einkSoft;
                  return (
                    <button
                      key={preset.label}
                      class="wf-btn"
                      style={{
                        ...activeCardStyle(active),
                        justifyContent: 'center',
                        padding: '7px 6px',
                        fontSize: '11.5px',
                        fontWeight: active ? 600 : 500,
                        color: active ? theme.accent : theme.text,
                      }}
                      onClick={() => patchOptical({ ...preset.val }, preset.toast)}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>书页减光亮度</span>
                  <span>{settings.optical.brightness}%</span>
                </div>
                <input
                  type="range"
                  min="65"
                  max="100"
                  step="1"
                  value={settings.optical.brightness}
                  onInput={(e) =>
                    patchOptical({ brightness: Number((e.target as HTMLInputElement).value) })
                  }
                />
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>暖琥珀台灯色温</span>
                  <span>{settings.optical.warmth === 0 ? '关闭' : `+${settings.optical.warmth}%`}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="40"
                  step="2"
                  value={settings.optical.warmth}
                  onInput={(e) =>
                    patchOptical({ warmth: Number((e.target as HTMLInputElement).value) })
                  }
                />
              </div>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>电子墨水屏柔对比</div>
                  <div class="wf-option-desc">微微柔化液晶屏幕纯黑白刺眼反差，还原纸书反射光的温润观感</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.optical.einkSoft}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patchOptical(
                      { einkSoft: checked },
                      checked
                        ? '已开启电子墨水屏柔对比，文字与纸底过渡更温润'
                        : '已关闭电子纸柔对比，恢复标准锐度'
                    );
                  }}
                />
              </label>
            </div>

            <div class="wf-section" style={{ borderColor: theme.border }}>
              <div class="wf-section-title">4. AI 伴读点评本</div>
              <div class="wf-option-desc" style={{ marginTop: 0 }}>
                正文始终保持纯净纸书质感，AI 伴读内容仅按需呈现在章首导读、书边留白与词条浮窗中。
              </div>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>书边铅笔眉批</div>
                  <div class="wf-option-desc">在关键段落右侧空白处展示极简点评，点破潜台词、伏笔或核心结论，不打断阅读</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.companion.showMarginNotes}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patchCompanion(
                      { showMarginNotes: checked },
                      checked
                        ? '已开启「书边铅笔眉批」：AI 点评将静静显示在关键段落右侧留白处'
                        : '已隐藏右侧书边眉批，视野更留白'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>章首 15 秒导读地图</div>
                  <div class="wf-option-desc">章首展示一句话概览与 3~5 个可点击路标，快速把握全章脉络</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.companion.showChapterMap}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patchCompanion(
                      { showChapterMap: checked },
                      checked
                        ? '已开启「章首 15 秒导读地图」：章首可一眼看清脉络并点击路标跳转'
                        : '已隐藏章首导读地图卡片'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>人物与概念小词典</div>
                  <div class="wf-option-desc">仅给关键人名或陌生概念加极淡圆点下划线，鼠标悬停即现身份与释义卡片</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.companion.showGlossaryHover}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patchCompanion(
                      { showGlossaryHover: checked },
                      checked
                        ? '已开启「人物与概念小词典」：鼠标轻悬淡点虚线词即可查看是谁/是什么'
                        : '已关闭正文人物与概念悬停提示'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>单句与划词「AI 讲人话」</div>
                  <div class="wf-option-desc">平时零消耗；遇到难懂长句时，点句尾星标或划词即可用大白话拆解</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.companion.enableOnDemandExplain}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patchCompanion(
                      { enableOnDemandExplain: checked },
                      checked ? '已开启按需「AI 讲人话」入口' : '已隐藏句尾讲人话星标图标'
                    );
                  }}
                />
              </label>

              <div style={{ marginTop: '4px', fontSize: '12px', fontWeight: 600 }}>
                伴读题材口吻
              </div>
              <div class="wf-grid-2">
                {GENRE_OPTIONS.map((g) => {
                  const active = settings.companion.genre === g.id;
                  return (
                    <button
                      key={g.id}
                      class="wf-mode-card"
                      style={activeCardStyle(active)}
                      onClick={() =>
                        patchCompanion(
                          { genre: g.id },
                          `已切换伴读题材为「${g.title.replace(/（.*?）/, '')}」：${g.desc}`
                        )
                      }
                    >
                      <span style={{ fontWeight: 600, fontSize: '12px', color: active ? theme.accent : theme.text }}>
                        {g.title}
                      </span>
                      <span class="wf-option-desc">{g.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div class="wf-section" style={{ borderColor: theme.border }}>
              <div class="wf-section-title">5. 沉浸氛围与阅读手感</div>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>真·全屏纯净阅读（快捷键 F）</div>
                  <div class="wf-option-desc">完全隐去顶底栏与进度条，并同步进入浏览器物理全屏，彻底消除标签栏与任务栏干扰</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.zenMode}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    if (checked && settings.zenUseBrowserFullscreen && !document.fullscreenElement) {
                      document.documentElement.requestFullscreen?.().catch(() => {});
                    } else if (!checked && document.fullscreenElement) {
                      document.exitFullscreen?.().catch(() => {});
                    }
                    patch(
                      { zenMode: checked },
                      checked
                        ? '已开启「真·全屏纯净阅读」：鼠标移近屏幕顶/底边唤出工具栏，再按 F 恢复'
                        : '已恢复常驻工具栏（随时按 F 一键全屏）'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>按 F 时联动浏览器物理全屏</div>
                  <div class="wf-option-desc">开启时一并吞掉地址栏、标签页与系统任务栏；关闭时仅在当前浏览器窗口内隐藏插件工具栏</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.zenUseBrowserFullscreen}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { zenUseBrowserFullscreen: checked },
                      checked
                        ? '按 F 将同步进入浏览器物理全屏，彻底隔绝标签栏干扰'
                        : '按 F 将仅在窗口内隐去插件工具栏，不切换系统全屏'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>细腻宣纸微纹理与柔和台灯光晕</div>
                  <div class="wf-option-desc">纯本地细微纸纹肌理 + 四周极轻暖暗角，消除浏览器纯色扁平感，让视线自然收拢到书页中央</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.paperTexture}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { paperTexture: checked },
                      checked
                        ? '已开启宣纸微纹理与柔和台灯光晕，纸书氛围更温润'
                        : '已切回纯色平底纸面'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>聚光灯 · 滚轮自动追焦（推荐）</div>
                  <div class="wf-option-desc">单手滑动滚轮或触控板时，滑过屏幕上 1/3 黄金线的句子自动温柔点亮，不用按键盘也能丝滑跟读</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.scrollAutoFocus}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { scrollAutoFocus: checked },
                      checked
                        ? '已开启「滚轮自动追焦」：滑动滚轮时，滑进屏幕上 1/3 黄金线的句子自动温柔点亮'
                        : '已关闭滚轮自动追焦，聚光灯仅随点击或键盘推进移动'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>聚光灯黄金上 1/3 视线托举</div>
                  <div class="wf-option-desc">键盘推进或朗读时，把当前句平稳托举至屏幕上 1/3 舒适平视区（鼠标点击绝不乱滚）</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.goldenAnchorScroll}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { goldenAnchorScroll: checked },
                      checked
                        ? '已开启黄金上 1/3 视线托举：按空格/方向键推进时不用低头看屏幕底端'
                        : '已关闭黄金视线托举，仅在临近屏幕边缘时微调'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>静态分页下开启鼠标柔光</div>
                  <div class="wf-option-desc">鼠标轻轻划过哪段，那段保持清晰，其余段落轻微退后，像手指伴读</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.hoverSoftFocusInPaged}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { hoverSoftFocusInPaged: checked },
                      checked ? '已开启静态分页鼠标柔光伴读' : '已关闭鼠标柔光，整页保持 100% 均等清晰'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>显示微信读书个人划线与书友热门虚线</div>
                  <div class="wf-option-desc">同步展示你在这本书里的个人划线、想法角标和书友高频划线</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.showUserBookmarks}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { showUserBookmarks: checked, showPopularHighlights: checked },
                      checked ? '已开启划线与书友热门虚线显示' : '已隐藏划线与虚线，画面更纯净'
                    );
                  }}
                />
              </label>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>静默 2.5 秒自动淡隐顶底栏</div>
                  <div class="wf-option-desc">非纯净无框模式下，静默时将工具栏轻柔淡化，鼠标移近瞬间清晰</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoHideChrome}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { autoHideChrome: checked },
                      checked ? '已开启自动淡隐顶底栏，阅读界面更纯粹' : '已保持顶底栏常驻可见，方便随时操作'
                    );
                  }}
                />
              </label>
            </div>

            <div class="wf-section" style={{ borderColor: 'transparent' }}>
              <div class="wf-section-title">6. 黄金版式微调</div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>正文字号</span>
                  <span>{settings.fontSize}px</span>
                </div>
                <input
                  type="range"
                  min="16"
                  max="25"
                  step="0.5"
                  value={settings.fontSize}
                  onInput={(e) => patch({ fontSize: Number((e.target as HTMLInputElement).value) })}
                />
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>行高</span>
                  <span>{(settings.lineHeight || 1.84).toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="1.55"
                  max="2.15"
                  step="0.05"
                  value={settings.lineHeight || 1.84}
                  onInput={(e) => patch({ lineHeight: Number((e.target as HTMLInputElement).value) })}
                />
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>段间呼吸留白</span>
                  <span>{settings.sentenceGap}px</span>
                </div>
                <input
                  type="range"
                  min="2"
                  max="24"
                  value={settings.sentenceGap}
                  onInput={(e) => patch({ sentenceGap: Number((e.target as HTMLInputElement).value) })}
                />
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>黄金行宽（默认 620px 约每行 30 字，最省眼）</span>
                  <span>{settings.contentWidth}px</span>
                </div>
                <input
                  type="range"
                  min="540"
                  max="740"
                  step="20"
                  value={settings.contentWidth}
                  onInput={(e) => patch({ contentWidth: Number((e.target as HTMLInputElement).value) })}
                />
              </div>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>自动阅读语速（聚光灯微漂流 / 卷帘共用，按 P 启停，[ / ] 调速）</span>
                  <span>{settings.rollingBlindSpeed} 字/分</span>
                </div>
                <input
                  type="range"
                  min="180"
                  max="1000"
                  step="20"
                  value={settings.rollingBlindSpeed}
                  onInput={(e) =>
                    patch({ rollingBlindSpeed: Number((e.target as HTMLInputElement).value) })
                  }
                />
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px', marginTop: '4px' }}>
                  {(
                    [
                      { label: '细品 220', spd: 220 },
                      { label: '舒适 360', spd: 360 },
                      { label: '畅读 620', spd: 620 },
                      { label: '疾读 920', spd: 920 },
                    ]
                  ).map((preset) => {
                    const active = Math.abs(settings.rollingBlindSpeed - preset.spd) <= 20;
                    return (
                      <button
                        key={preset.spd}
                        type="button"
                        class="wf-btn"
                        style={{
                          ...activeCardStyle(active),
                          padding: '4px 4px',
                          fontSize: '11px',
                          justifyContent: 'center',
                          color: active ? theme.accent : theme.text,
                          fontWeight: active ? 600 : 500,
                        }}
                        onClick={() =>
                          patch(
                            { rollingBlindSpeed: preset.spd },
                            `自动阅读语速已切换至「${preset.label} 字/分」`
                          )
                        }
                      >
                        {preset.label}
                      </button>
                    );
                  })}
                </div>
                <div class="wf-option-desc">
                  聚光灯/自由模式下按 P 为 60fps 丝滑微漂流并自动点亮黄金句；静态分页模式下按 P 为卷帘静止刷新
                </div>
              </div>

              <label class="wf-toggle-row">
                <div>
                  <div style={{ fontWeight: 600 }}>聚光灯漂流至章尾自动翻下一章</div>
                  <div class="wf-option-desc">关闭后会在本章末尾自动暂停，等你手动翻章</div>
                </div>
                <input
                  type="checkbox"
                  checked={settings.autoScrollNextChapter ?? true}
                  onChange={(e) => {
                    const checked = (e.target as HTMLInputElement).checked;
                    patch(
                      { autoScrollNextChapter: checked },
                      checked
                        ? '已开启「漂流至章尾自动翻下一章」：顺畅连读不中断'
                        : '已关闭自动翻下一章，漂流至章尾时自动暂停'
                    );
                  }}
                />
              </label>

              <div class="wf-slider-row">
                <div class="wf-slider-head">
                  <span>静态分页每页微段数</span>
                  <span>{settings.pagedSize} 段 / 页</span>
                </div>
                <input
                  type="range"
                  min="4"
                  max="10"
                  value={settings.pagedSize}
                  onInput={(e) => patch({ pagedSize: Number((e.target as HTMLInputElement).value) })}
                />
              </div>
            </div>
          </>
        )}

        {/* ===== TAB 2：100% 真实字体选择 ===== */}
        {tab === 'fonts' && (
          <FontStudio
            fonts={settings.fonts}
            theme={theme}
            bookMeta={bookMeta}
            importedFonts={importedFonts}
            onFontsChange={(nextFonts, explainToast) => patch({ fonts: nextFonts }, explainToast)}
            onImportedFontsChange={onImportedFontsChange}
          />
        )}

        {/* ===== TAB 3：AI 伴读接口配置 ===== */}
        {tab === 'ai' && (
          <div class="wf-section" style={{ borderColor: 'transparent' }}>
            <div class="wf-section-title">AI 伴读点评接口（BYOK · 仅保存本地）</div>
            <div class="wf-option-desc" style={{ marginTop: 0 }}>
              配置完成后，每章只需 1 次轻量化请求，即可同时生成「15 秒导读地图」「右侧书边眉批」与「人物/概念悬停小词典」，且结果永久缓存在本地，不重复扣费。也支持按需「AI 讲人话」。
            </div>

            {companionStatus ? <div key="companion-status" style={{ fontSize: '11.5px', color: theme.accent }}>{companionStatus}</div> : null}

            <div class="wf-grid-2">
              <button
                class="wf-btn"
                style={activeCardStyle(settings.ai.provider === 'openai-compatible')}
                onClick={() =>
                  patchAI({
                    provider: 'openai-compatible',
                    baseUrl: settings.ai.baseUrl || 'https://api.deepseek.com/v1',
                    model: settings.ai.model || 'deepseek-chat',
                  })
                }
              >
                OpenAI 兼容 / DeepSeek / Ollama
              </button>
              <button
                class="wf-btn"
                style={activeCardStyle(settings.ai.provider === 'gemini')}
                onClick={() =>
                  patchAI({
                    provider: 'gemini',
                    baseUrl: 'https://generativelanguage.googleapis.com',
                    model: 'gemini-2.5-flash',
                  })
                }
              >
                Google Gemini
              </button>
            </div>

            <div>
              <div style={{ marginBottom: '4px', fontSize: '11.5px', color: theme.muted }}>接口 Base URL</div>
              <input
                class="wf-input"
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                value={settings.ai.baseUrl}
                placeholder="如 https://api.deepseek.com/v1 或 http://localhost:11434/v1"
                onInput={(e) => patchAI({ baseUrl: (e.target as HTMLInputElement).value })}
              />
            </div>

            <div>
              <div style={{ marginBottom: '4px', fontSize: '11.5px', color: theme.muted }}>模型名称</div>
              <input
                class="wf-input"
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                value={settings.ai.model}
                placeholder="如 deepseek-chat / gpt-4o-mini / gemini-2.5-flash"
                onInput={(e) => patchAI({ model: (e.target as HTMLInputElement).value })}
              />
            </div>

            <div>
              <div style={{ marginBottom: '4px', fontSize: '11.5px', color: theme.muted }}>
                API Key（本地 Ollama 可留空）
              </div>
              <input
                type="password"
                class="wf-input"
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                value={settings.ai.apiKey}
                placeholder="sk-..."
                onInput={(e) => patchAI({ apiKey: (e.target as HTMLInputElement).value })}
              />
            </div>

            <div class="wf-grid-2" style={{ marginTop: '4px' }}>
              <button
                class="wf-btn"
                style={{ borderColor: theme.border, backgroundColor: theme.surface }}
                disabled={testing}
                onClick={handleTestAI}
              >
                {testing ? '测试中…' : '测试连接'}
              </button>
              <button
                class="wf-btn"
                style={{
                  borderColor: theme.accent,
                  backgroundColor: theme.activeBg,
                  color: theme.accent,
                  fontWeight: 600,
                }}
                onClick={() => {
                  onTriggerCompanion(true);
                  onClose();
                }}
              >
                立即生成本章伴读点评
              </button>
            </div>

            {testMsg ? <div key="test-msg" style={{ fontSize: '11.5px', lineHeight: 1.55, color: theme.accent }}>{testMsg}</div> : null}
          </div>
        )}
      </div>
    </div>
  );
}
