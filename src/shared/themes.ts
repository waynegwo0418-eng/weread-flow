import type { ThemeId } from './types';

export interface ThemePalette {
  id: ThemeId;
  name: string;
  desc: string;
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
 * 3 套顶级耐看经典纸色（彻底告别花哨红蓝多色文字，回归极致纯净纸书质感）
 */
export const THEMES: Record<ThemeId, ThemePalette> = {
  snow: {
    id: 'snow',
    name: '清雅宣白',
    desc: '干净通透的微暖宣纸白，适合白天清醒阅读',
    bg: '#FCFBF8',
    chrome: 'rgba(252, 251, 248, 0.92)',
    surface: '#FFFFFF',
    border: 'rgba(30, 28, 24, 0.09)',
    activeBg: 'rgba(30, 28, 24, 0.055)',
    text: '#23221F',
    muted: '#7B776F',
    accent: '#275166',
    accentSoft: 'rgba(39, 81, 102, 0.08)',
    spotlightBg: 'rgba(182, 146, 86, 0.075)',
    spotlightBar: '#9A723B',
    marginNoteText: '#6F6A61',
    marginNoteLine: 'rgba(154, 114, 59, 0.35)',
    glossaryUnderline: 'rgba(39, 81, 102, 0.42)',
    popularUnderline: 'rgba(181, 131, 46, 0.50)',
  },
  ivory: {
    id: 'ivory',
    name: '暖象牙纸',
    desc: '经典纸书米白，柔和护眼、长时间阅读最惬意',
    bg: '#F5EFE2',
    chrome: 'rgba(245, 239, 226, 0.92)',
    surface: '#FAF6EC',
    border: 'rgba(72, 58, 38, 0.11)',
    activeBg: 'rgba(72, 58, 38, 0.075)',
    text: '#2D2721',
    muted: '#807566',
    accent: '#244E61',
    accentSoft: 'rgba(36, 78, 97, 0.09)',
    spotlightBg: 'rgba(176, 138, 76, 0.09)',
    spotlightBar: '#966C36',
    marginNoteText: '#756A5B',
    marginNoteLine: 'rgba(150, 108, 54, 0.38)',
    glossaryUnderline: 'rgba(36, 78, 97, 0.44)',
    popularUnderline: 'rgba(176, 128, 44, 0.52)',
  },
  ink: {
    id: 'ink',
    name: '静谧墨夜',
    desc: '低蓝光柔和暗灰黑底，适合夜晚安静沉浸',
    bg: '#1C1C1E',
    chrome: 'rgba(28, 28, 30, 0.92)',
    surface: '#262629',
    border: 'rgba(255, 255, 255, 0.09)',
    activeBg: 'rgba(255, 255, 255, 0.10)',
    text: '#E0DDD5',
    muted: '#8D8A83',
    accent: '#9BC4DC',
    accentSoft: 'rgba(155, 196, 220, 0.12)',
    spotlightBg: 'rgba(220, 184, 118, 0.09)',
    spotlightBar: '#C8A060',
    marginNoteText: '#9E9A91',
    marginNoteLine: 'rgba(200, 160, 96, 0.42)',
    glossaryUnderline: 'rgba(155, 196, 220, 0.48)',
    popularUnderline: 'rgba(218, 176, 86, 0.52)',
  },
};
