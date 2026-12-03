export type ReadingMode = 'spotlight' | 'paged' | 'trio' | 'free';
export type ReflowMode = 'cascade' | 'editorial' | 'strict' | 'original';
export type CascadeSplitStrategy = 'syntax' | 'punctuation';
export type CascadeDensity = 'compact' | 'balanced' | 'relaxed';
export type ThemeId = 'snow' | 'ivory' | 'parchment' | 'bamboo' | 'linen' | 'ink';
export type BookGenre = 'auto' | 'fiction' | 'nonfiction' | 'history';
export type ResolvedGenre = 'fiction' | 'nonfiction' | 'history';
export type WeReadLayoutMode = 'scroll' | 'horizontal' | 'unknown';
export type AIProvider = 'openai-compatible' | 'gemini';
export type UnderlineStyle = 'marker' | 'wave' | 'line';
export type PresetId = 'classic' | 'deep' | 'night';

export interface AIConfig {
  provider: AIProvider;
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface FontSettings {
  /** 'kaiti' | 'fangsong' | 'songti' | 'yahei' | 'weread' | 'imported:xxx' | 'custom' */
  bodyFont: string;
  customBodyFontName: string;
}

export interface CompanionToggles {
  /** 方案 1：右侧书边眉批 */
  showMarginNotes: boolean;
  /** 方案 2：章首 15 秒导读地图 */
  showChapterMap: boolean;
  /** 方案 3：人物/概念悬停小词典 */
  showGlossaryHover: boolean;
  /** 分题材自适应模式（默认 auto 自动判断） */
  genre: BookGenre;
  /** 按需单句/划词「AI 讲人话」 */
  enableOnDemandExplain: boolean;
}

export interface OpticalSettings {
  /** 屏幕减光亮度 65 ~ 100（默认 100 不减光） */
  brightness: number;
  /** 暖琥珀台灯色温 0 ~ 40（默认 0） */
  warmth: number;
  /** 电子墨水屏柔对比（柔和纯黑白反差，模拟纸书反射光） */
  einkSoft: boolean;
}

export interface SavedQuote {
  id: string;
  bookId: string;
  chapterKey: string;
  chapterTitle: string;
  text: string;
  createdAt: number;
}

export interface UserSettings {
  readingMode: ReadingMode;
  reflowMode: ReflowMode;
  /** 意群呼吸断行下是否开启阶梯缩进（关闭则为齐左诗行） */
  cascadeIndent: boolean;
  /** 意群断行策略：智能语法气口 | 纯净标点断行（100% 不切无标点词组） */
  cascadeStrategy: CascadeSplitStrategy;
  /** 意群每行节奏松紧：紧凑(~14字) | 适中(~18字) | 舒展(~24字) */
  cascadeDensity: CascadeDensity;
  theme: ThemeId;
  /** 本地精选真纸纹 ID（空字符串表示使用 6 套内置主题纸色） */
  localPaperId: string;
  /** 是否启用本地上传的自定义纸纹背景图 */
  customBgEnabled: boolean;
  /** 自动阅读基准速度（180 ~ 1000 字/分，卷帘静止与聚光灯微漂流共用） */
  rollingBlindSpeed: number;
  /** 聚光灯微漂流滚至章尾时自动翻入下一章 */
  autoScrollNextChapter: boolean;
  splitOnSemicolon: boolean;
  hoverSoftFocusInPaged: boolean;
  showUserBookmarks: boolean;
  showPopularHighlights: boolean;
  autoHideChrome: boolean;
  /** 一键真·无框纯净阅读（按 F 切换，边缘滑出顶底栏） */
  zenMode: boolean;
  /** 进入无框纯净阅读时同步切换浏览器物理全屏（吞掉标签栏与任务栏） */
  zenUseBrowserFullscreen: boolean;
  /** 细腻宣纸微纹理与柔和台灯边角光晕 */
  paperTexture: boolean;
  /** 电子纸与台灯光学调光层 */
  optical: OpticalSettings;
  /** 柔光聚光灯键盘推进时，稳稳托举至屏幕上 1/3 黄金视线带 */
  goldenAnchorScroll: boolean;
  /** 滚轮自动追焦：滑动滚轮/触控板时，滑过上 1/3 黄金线的句子自动点亮 */
  scrollAutoFocus: boolean;
  fontSize: number; // 16 ~ 25
  lineHeight: number; // 1.55 ~ 2.15
  sentenceGap: number; // 2 ~ 24
  contentWidth: number; // 560 ~ 720
  pagedSize: number; // 静态分页每页微段数 4 ~ 10
  fonts: FontSettings;
  companion: CompanionToggles;
  ai: AIConfig;
}

export const DEFAULT_SETTINGS: UserSettings = {
  readingMode: 'spotlight',
  reflowMode: 'cascade',
  cascadeIndent: true,
  cascadeStrategy: 'syntax',
  cascadeDensity: 'balanced',
  theme: 'ivory',
  localPaperId: '',
  customBgEnabled: false,
  rollingBlindSpeed: 340,
  autoScrollNextChapter: true,
  splitOnSemicolon: false,
  hoverSoftFocusInPaged: true,
  showUserBookmarks: true,
  showPopularHighlights: true,
  autoHideChrome: false,
  zenMode: false,
  zenUseBrowserFullscreen: true,
  paperTexture: true,
  optical: {
    brightness: 100,
    warmth: 0,
    einkSoft: false,
  },
  goldenAnchorScroll: true,
  scrollAutoFocus: true,
  fontSize: 19.5,
  lineHeight: 1.84,
  sentenceGap: 10,
  contentWidth: 620,
  pagedSize: 6,
  fonts: {
    bodyFont: 'kaiti',
    customBodyFontName: '',
  },
  companion: {
    showMarginNotes: true,
    showChapterMap: true,
    showGlossaryHover: true,
    genre: 'auto',
    enableOnDemandExplain: true,
  },
  ai: {
    provider: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    apiKey: '',
    model: 'deepseek-chat',
  },
};

export const PRESET_CONFIGS: Record<PresetId, Partial<UserSettings>> = {
  classic: {
    readingMode: 'spotlight',
    reflowMode: 'cascade',
    theme: 'ivory',
    fontSize: 19.5,
    lineHeight: 1.84,
    sentenceGap: 10,
  },
  deep: {
    readingMode: 'paged',
    reflowMode: 'cascade',
    theme: 'snow',
    fontSize: 19,
    lineHeight: 1.84,
    sentenceGap: 10,
  },
  night: {
    readingMode: 'trio',
    reflowMode: 'cascade',
    theme: 'ink',
    fontSize: 20,
    lineHeight: 1.88,
    sentenceGap: 12,
  },
};

export interface ExtractedBlock {
  type: 'heading' | 'paragraph' | 'image';
  text?: string;
  imageSrc?: string;
  level?: number;
}

export interface ExtractedChapter {
  bookId: string;
  chapterUid: number | null;
  bookTitle: string;
  chapterTitle: string;
  chapterKey: string;
  source: 'dom' | 'canvas';
  layoutMode: WeReadLayoutMode;
  blocks: ExtractedBlock[];
}

export interface ChapterLandmark {
  /** 对应的重排单元 id（或自然段索引） */
  unitId: number;
  label: string;
  /** 原文句首锚点文本，用于跨重排模式精准复用缓存 */
  anchor?: string;
}

export interface MarginNoteItem {
  /** 锚定到哪个重排单元 id 右侧 */
  unitId: number;
  /** 极短分类标签，如 潜台词 / 伏笔 / 核心结论 / 举反例 / 转折 */
  tag: string;
  /** 10~22 字极简铅笔眉批 */
  note: string;
  /** 原文句首锚点文本，用于跨重排模式精准复用缓存 */
  anchor?: string;
}

export interface GlossaryEntity {
  /** 原文准确出现的人名/概念词 */
  term: string;
  /** 极短角色或属性，如 绿山墙女主人 / 心理学概念 / 历史事件 */
  role: string;
  /** 15~32 字清晰解释 */
  brief: string;
}

export interface ChapterCompanionData {
  genre: ResolvedGenre;
  /** 一句话剧透本章核心（22~45字） */
  summary: string;
  /** 3~5 个可点击跳转的路标 */
  landmarks: ChapterLandmark[];
  /** 方案 1：右侧书边眉批 */
  marginNotes: MarginNoteItem[];
  /** 方案 3：人物/概念悬停小词典 */
  glossary: GlossaryEntity[];
}

export interface GlossaryMatchSpan {
  start: number;
  end: number;
  entity: GlossaryEntity;
}

export interface UserBookmark {
  id: string;
  bookId: string;
  chapterUid?: number | null;
  chapterKey: string;
  text: string;
  style: UnderlineStyle;
  createdAt: number;
  syncedToWeRead: boolean;
  source: 'weread' | 'local';
}

export interface PopularHighlight {
  id: string;
  chapterUid?: number | null;
  text: string;
  count: number;
}

export interface BookReviewNote {
  id: string;
  bookId: string;
  chapterUid?: number | null;
  chapterKey: string;
  abstract: string;
  content: string;
  authorName?: string;
  isMine: boolean;
  createdAt: number;
  syncedToWeRead: boolean;
}

export interface ChapterCatalogItem {
  chapterUid: number;
  chapterIdx?: number;
  title: string;
  level: number;
}

export interface WeReadBookMeta {
  bookId: string;
  chapterUid: number | null;
  title: string;
  chapters: ChapterCatalogItem[];
  officialFonts: string[];
  activeWeReadFont: string;
}

export interface BreathLine {
  text: string;
  start: number;
  end: number;
  level: 0 | 1 | 2;
}

export interface ProcessedSentence {
  id: number;
  paraIndex: number;
  isNewParagraph: boolean;
  isDialogue?: boolean;
  softLines?: string[];
  breathLines?: BreathLine[];
  type: 'heading' | 'sentence' | 'image';
  text: string;
  imageSrc?: string;
  marginNote?: MarginNoteItem;
  glossarySpans: GlossaryMatchSpan[];
  popularRanges: Array<{ start: number; end: number }>;
  userBookmarks: Array<{ id: string; start: number; end: number; style: UnderlineStyle }>;
  notes: BookReviewNote[];
}

export interface CanvasGlyphRecord {
  canvasId: string;
  text: string;
  x: number;
  y: number;
  fontSize: number;
  font: string;
  canvasWidth: number;
  canvasHeight: number;
  canvasDocTop?: number;
  canvasDocLeft?: number;
  timestamp: number;
}

export type RuntimeMessage =
  | { type: 'WEREAD_FLOW_TOGGLE' }
  | { type: 'WEREAD_FLOW_GET_STATUS' }
  | { type: 'WEREAD_FLOW_APPLY_PRESET'; preset: PresetId }
  | { type: 'WEREAD_FLOW_AI_TEST'; ai: AIConfig }
  | { type: 'WEREAD_FLOW_AI_EXPLAIN'; text: string; context?: string; ai: AIConfig }
  | {
      type: 'WEREAD_FLOW_AI_COMPANION';
      chapterKey: string;
      bookTitle: string;
      chapterTitle: string;
      genre: BookGenre;
      units: Array<{ id: number; text: string }>;
      ai: AIConfig;
      forceRefresh?: boolean;
    };
