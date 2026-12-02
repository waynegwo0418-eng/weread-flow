import type { ThemeId } from './types';

export type PaperPatternKind = 'xuan' | 'cotton' | 'parchment' | 'bamboo' | 'linen' | 'slate';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  desc: string;
  isDark: boolean;
  pattern: PaperPatternKind;
  grainOpacity: string;
  vignetteEdge: string;
  /** 预览圆点色 */
  swatchBg: string;
  swatchBorder: string;
  bg: string;
  chrome: string;
  surface: string;
  border: string;
  activeBg: string;
  text: string;
  muted: string;
  accent: string;
  accentSoft: string;
  spotlightBg: string;
  spotlightBar: string;
  marginNoteText: string;
  marginNoteLine: string;
  glossaryUnderline: string;
  popularUnderline: string;
}

/**
 * 6 套高清晰印刷炭墨 + 真实纸纹主题（100% 离线零版权风险，WCAG AAA 级高锐度对比）
 * 彻底告别“米黄配浅棕发灰重合”问题：浅色纸面统一采用深炭印刷黑，文字锐利通透。
 */
export const THEMES: Record<ThemeId, ThemePalette> = {
  snow: {
    id: 'snow',
    name: '清雅宣白',
    desc: '细腻白宣纤维纹 + 锐利浓炭墨，白天清醒阅读最透亮',
    isDark: false,
    pattern: 'xuan',
    grainOpacity: '0.032',
    vignetteEdge: 'rgba(38, 34, 28, 0.035)',
    swatchBg: '#FAF9F6',
    swatchBorder: '#D5D2CA',
    bg: '#FAF9F6',
    chrome: 'rgba(250, 249, 246, 0.93)',
    surface: '#FFFFFF',
    border: 'rgba(24, 24, 22, 0.095)',
    activeBg: 'rgba(24, 24, 22, 0.06)',
    text: '#171716',
    muted: '#66635C',
    accent: '#214A5E',
    accentSoft: 'rgba(33, 74, 94, 0.085)',
    spotlightBg: 'rgba(176, 140, 82, 0.07)',
    spotlightBar: '#946B34',
    marginNoteText: '#5C5850',
    marginNoteLine: 'rgba(148, 107, 52, 0.36)',
    glossaryUnderline: 'rgba(33, 74, 94, 0.44)',
    popularUnderline: 'rgba(178, 128, 42, 0.50)',
  },
  ivory: {
    id: 'ivory',
    name: '古籍棉纸',
    desc: '柔和手工棉纸长纤维纹 + 高对比印刷炭黑，温润又绝不发糊',
    isDark: false,
    pattern: 'cotton',
    grainOpacity: '0.044',
    vignetteEdge: 'rgba(72, 54, 30, 0.055)',
    swatchBg: '#F6F1E4',
    swatchBorder: '#D4C7AD',
    bg: '#F6F1E4',
    chrome: 'rgba(246, 241, 228, 0.93)',
    surface: '#FBF8F0',
    border: 'rgba(64, 50, 32, 0.12)',
    activeBg: 'rgba(64, 50, 32, 0.075)',
    text: '#1A1815',
    muted: '#6B6153',
    accent: '#1E4A5C',
    accentSoft: 'rgba(30, 74, 92, 0.09)',
    spotlightBg: 'rgba(168, 130, 68, 0.085)',
    spotlightBar: '#8F642E',
    marginNoteText: '#62584A',
    marginNoteLine: 'rgba(143, 100, 46, 0.40)',
    glossaryUnderline: 'rgba(30, 74, 92, 0.46)',
    popularUnderline: 'rgba(172, 122, 40, 0.52)',
  },
  parchment: {
    id: 'parchment',
    name: '复古羊皮',
    desc: '经典牛皮羊皮纸微斑纹 + 深邃古墨，读史书与名著极有书卷气',
    isDark: false,
    pattern: 'parchment',
    grainOpacity: '0.055',
    vignetteEdge: 'rgba(84, 58, 26, 0.085)',
    swatchBg: '#EFE6D2',
    swatchBorder: '#C7B694',
    bg: '#EFE6D2',
    chrome: 'rgba(239, 230, 210, 0.93)',
    surface: '#F6EFE0',
    border: 'rgba(78, 56, 30, 0.14)',
    activeBg: 'rgba(78, 56, 30, 0.085)',
    text: '#1D1914',
    muted: '#6E604E',
    accent: '#234A58',
    accentSoft: 'rgba(35, 74, 88, 0.10)',
    spotlightBg: 'rgba(148, 104, 46, 0.095)',
    spotlightBar: '#8B5A24',
    marginNoteText: '#625442',
    marginNoteLine: 'rgba(139, 90, 36, 0.44)',
    glossaryUnderline: 'rgba(35, 74, 88, 0.48)',
    popularUnderline: 'rgba(164, 112, 36, 0.54)',
  },
  bamboo: {
    id: 'bamboo',
    name: '松烟竹青',
    desc: '淡雅竹青宣纸纹 + 深青浓墨，久读舒缓视疲劳',
    isDark: false,
    pattern: 'bamboo',
    grainOpacity: '0.04',
    vignetteEdge: 'rgba(32, 56, 40, 0.055)',
    swatchBg: '#EBF1EA',
    swatchBorder: '#BDD0BC',
    bg: '#EBF1EA',
    chrome: 'rgba(235, 241, 234, 0.93)',
    surface: '#F4F8F3',
    border: 'rgba(34, 62, 42, 0.11)',
    activeBg: 'rgba(34, 62, 42, 0.07)',
    text: '#152018',
    muted: '#57685C',
    accent: '#1F5646',
    accentSoft: 'rgba(31, 86, 70, 0.095)',
    spotlightBg: 'rgba(54, 118, 86, 0.08)',
    spotlightBar: '#2E6F56',
    marginNoteText: '#4F6155',
    marginNoteLine: 'rgba(46, 111, 86, 0.40)',
    glossaryUnderline: 'rgba(31, 86, 70, 0.46)',
    popularUnderline: 'rgba(154, 118, 42, 0.50)',
  },
  linen: {
    id: 'linen',
    name: '亚麻素灰',
    desc: '精装书斋细亚麻织纹 + 纯净墨黑，冷静克制、适合深度社科',
    isDark: false,
    pattern: 'linen',
    grainOpacity: '0.042',
    vignetteEdge: 'rgba(30, 34, 40, 0.05)',
    swatchBg: '#EFEFEF',
    swatchBorder: '#CACCCF',
    bg: '#EFEFEF',
    chrome: 'rgba(239, 239, 239, 0.93)',
    surface: '#F7F7F8',
    border: 'rgba(28, 32, 38, 0.10)',
    activeBg: 'rgba(28, 32, 38, 0.065)',
    text: '#16181A',
    muted: '#5E636A',
    accent: '#244A64',
    accentSoft: 'rgba(36, 74, 100, 0.09)',
    spotlightBg: 'rgba(52, 86, 114, 0.075)',
    spotlightBar: '#3B6380',
    marginNoteText: '#555A62',
    marginNoteLine: 'rgba(59, 99, 128, 0.38)',
    glossaryUnderline: 'rgba(36, 74, 100, 0.46)',
    popularUnderline: 'rgba(170, 122, 44, 0.50)',
  },
  ink: {
    id: 'ink',
    name: '深夜墨玉',
    desc: '细腻磨砂石板暗纸纹 + 柔亮象牙白字，夜晚沉浸极度舒适',
    isDark: true,
    pattern: 'slate',
    grainOpacity: '0.036',
    vignetteEdge: 'rgba(0, 0, 0, 0.28)',
    swatchBg: '#1A1B1E',
    swatchBorder: '#4A4C52',
    bg: '#1A1B1E',
    chrome: 'rgba(26, 27, 30, 0.93)',
    surface: '#242529',
    border: 'rgba(255, 255, 255, 0.10)',
    activeBg: 'rgba(255, 255, 255, 0.10)',
    text: '#EAE7DF',
    muted: '#99958D',
    accent: '#9EC8E0',
    accentSoft: 'rgba(158, 200, 224, 0.13)',
    spotlightBg: 'rgba(224, 188, 122, 0.095)',
    spotlightBar: '#CCA464',
    marginNoteText: '#ABA69C',
    marginNoteLine: 'rgba(204, 164, 100, 0.44)',
    glossaryUnderline: 'rgba(158, 200, 224, 0.50)',
    popularUnderline: 'rgba(220, 178, 88, 0.52)',
  },
};

export const THEME_ORDER: ThemeId[] = ['snow', 'ivory', 'parchment', 'bamboo', 'linen', 'ink'];
