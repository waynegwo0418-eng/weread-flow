import type { OpticalSettings, ProcessedSentence, ReflowMode, ThemeId } from '../../shared/types';

export const AUTO_READ_MIN_SPEED = 180;
export const AUTO_READ_MAX_SPEED = 1000;

export function clampAutoReadSpeed(speed: number): number {
  const safe = Number.isFinite(speed) ? speed : 340;
  return Math.round(Math.max(AUTO_READ_MIN_SPEED, Math.min(AUTO_READ_MAX_SPEED, safe)));
}

/**
 * 自适应快捷调速步进（[ / ]）：低速精细 ±20，中速 ±40，高速 ±60，范围 180 ~ 1000 字/分
 */
export function stepAutoReadSpeed(current: number, direction: 1 | -1): number {
  const cur = clampAutoReadSpeed(current);
  const step = cur <= 320 ? 20 : cur <= 600 ? 40 : 60;
  return clampAutoReadSpeed(cur + direction * step);
}

/**
 * #9：温润视线波纹（非对称柔光聚光灯透明度阶梯）
 *
 * 相比旧版上下对称压暗到 0.34（整屏灰蒙蒙、不好回看），
 * 新版保持「已读上文温润可读、当前句 100% 清晰、未读下文柔和退后」：
 * - 已读上文（diff < 0）：-1 -> 0.84, -2 -> 0.76, <= -3 -> 0.68
 * - 当前句（diff === 0）：1.00
 * - 未读下文（diff > 0）：+1 -> 0.78, +2 -> 0.58, >= +3 -> 0.48
 */
export function getWarmRippleOpacity(idx: number, activeIdx: number): number {
  const diff = idx - activeIdx;
  if (diff === 0) return 1;
  if (diff < 0) {
    if (diff === -1) return 0.84;
    if (diff === -2) return 0.76;
    return 0.68;
  }
  if (diff === 1) return 0.78;
  if (diff === 2) return 0.58;
  return 0.48;
}

/**
 * #9：黄金上 1/3 视线带托举偏移量计算
 *
 * 仅在键盘推进或语音跟读时调用（鼠标点击绝不触发）。
 * 舒适平视带设定为视口垂直方向的 22% ~ 50%：
 * - 当目标句中心落入 50% 以下，或顶边高于 22% 时，计算将其平稳托举至视口 34% 处的滚动增量；
 * - 若目标句已处于黄金舒适带内，返回 0（画面纹丝不动）。
 */
export function computeGoldenBandScrollDelta(params: {
  viewportTop: number;
  viewportHeight: number;
  elTop: number;
  elBottom: number;
}): number {
  const { viewportTop, viewportHeight, elTop, elBottom } = params;
  if (viewportHeight <= 0) return 0;

  const relTop = elTop - viewportTop;
  const relCenter = (elTop + elBottom) / 2 - viewportTop;

  const upperBound = viewportHeight * 0.22;
  const lowerBound = viewportHeight * 0.50;
  const targetAnchor = viewportHeight * 0.34;

  // 向下落入下半屏（或过长句底边太靠下）
  if (relCenter > lowerBound) {
    return Math.round(relTop - targetAnchor);
  }
  // 向上回看超出黄金带上沿
  if (relTop < upperBound) {
    return Math.round(relTop - targetAnchor);
  }

  return 0;
}

export interface SentenceRectItem {
  idx: number;
  top: number;
  bottom: number;
}

/**
 * 滚轮自动追焦：计算当前滑过屏幕上 1/3 黄金线的目标句索引
 *
 * - 章首（scrollTop <= 160px）将锚点从视口 14% 平滑过渡到 34%，避免刚进章时跳过第一句；
 * - 带 ±8px 防抖滞回带：若当前句依然覆盖黄金线，保持锁定绝不抖动闪烁；
 * - 否则精准锁定覆盖黄金线的句子（若落在句间留白，则取距离黄金线最近的一句）。
 */
export function findSentenceAtGoldenLine(params: {
  viewportTop: number;
  viewportHeight: number;
  scrollTop: number;
  currentIdx: number;
  items: SentenceRectItem[];
}): number | null {
  const { viewportTop, viewportHeight, scrollTop, currentIdx, items } = params;
  if (viewportHeight <= 0 || items.length === 0) return null;

  // 章首平滑过渡：scrollTop 0 -> 160px 时，黄金线从 14% 柔和过渡到 34%
  const t = Math.max(0, Math.min(1, scrollTop / 160));
  const anchorRatio = 0.14 + (0.34 - 0.14) * t;
  const anchorY = viewportTop + viewportHeight * anchorRatio;

  // 若当前句仍覆盖黄金线（含 ±8px 防抖余量），保持稳定不抖动
  const curItem = items.find((it) => it.idx === currentIdx);
  if (curItem && curItem.top - 8 <= anchorY && curItem.bottom + 8 >= anchorY) {
    return currentIdx;
  }

  // 1. 优先命中正跨在黄金线上的句子
  for (const it of items) {
    if (it.top <= anchorY && it.bottom >= anchorY) {
      return it.idx;
    }
  }

  // 2. 若黄金线正好落在两句间的呼吸留白中，选距离最近的一句
  let bestIdx = items[0].idx;
  let bestDist = Infinity;
  for (const it of items) {
    const dist =
      anchorY < it.top ? it.top - anchorY : anchorY > it.bottom ? anchorY - it.bottom : 0;
    if (dist < bestDist) {
      bestDist = dist;
      bestIdx = it.idx;
    }
  }
  return bestIdx;
}

/**
 * 电子纸与台灯光学调光层样式计算（纯 GPU 合成覆盖帘，绝不干扰点击或破坏 fixed 定位）
 */
export function buildOpticalVeilStyle(
  optical: OpticalSettings,
  themeId: ThemeId
): Record<string, string> | null {
  const brightness = Math.max(65, Math.min(100, optical.brightness ?? 100));
  const warmth = Math.max(0, Math.min(40, optical.warmth ?? 0));
  const einkSoft = Boolean(optical.einkSoft);

  if (brightness === 100 && warmth === 0 && !einkSoft) {
    return null;
  }

  const filters: string[] = [];
  if (brightness < 100) filters.push(`brightness(${brightness}%)`);
  if (einkSoft) {
    // 模拟 Kindle 反射光墨水屏：柔和纯黑白反差、微降饱和度消除自发光刺眼感
    filters.push(themeId === 'ink' ? 'contrast(0.92) saturate(0.88)' : 'contrast(0.91) saturate(0.84)');
  }

  const style: Record<string, string> = {};
  if (filters.length > 0) {
    const f = filters.join(' ');
    style.backdropFilter = f;
    style.WebkitBackdropFilter = f;
  }

  if (warmth > 0) {
    if (themeId === 'ink') {
      // 暗夜主题下极轻琥珀暖晕，保持黑底深邃不发灰
      const alpha = ((warmth / 40) * 0.085).toFixed(3);
      style.backgroundColor = `rgba(255, 166, 72, ${alpha})`;
    } else {
      // 亮纸主题下真实暖台灯琥珀纸光
      const alpha = ((warmth / 40) * 0.22).toFixed(3);
      style.backgroundColor = `rgba(255, 174, 78, ${alpha})`;
      style.mixBlendMode = 'multiply';
    }
  }

  return style;
}

/**
 * 卷帘刷新自动阅读：根据当前静页的真实字数与用户语速（180 ~ 1000 字/分），计算一页完整扫过的时长（毫秒）
 * 确保短对话页不拖沓、密集史料页不赶人，高速档不被过高的最小时长锁死。
 */
export function computeBlindPageDurationMs(
  pageTexts: string[],
  speedCharsPerMin: number
): number {
  const safeSpeed = clampAutoReadSpeed(speedCharsPerMin || 340);
  let totalChars = 0;
  for (const t of pageTexts) {
    for (const ch of t) {
      if (/[\u4e00-\u9fff]/.test(ch)) totalChars += 1;
      else if (/[A-Za-z0-9]/.test(ch)) totalChars += 0.5;
      else if (/[，、；：。！？…—]/.test(ch)) totalChars += 0.45;
    }
  }
  const leadBufferMs = safeSpeed >= 700 ? 900 : safeSpeed >= 500 ? 1200 : 1600;
  const ms = (Math.max(16, totalChars) / safeSpeed) * 60_000 + leadBufferMs;
  return Math.round(Math.max(2600, Math.min(95000, ms)));
}

/**
 * 聚光灯丝滑微漂流：根据语速（180 ~ 1000 字/分）、字号、行高、行宽与重排模式，
 * 计算 60fps 亚像素平滑上浮的精准速度（像素/秒）。
 */
export function computeDriftPxPerSec(params: {
  speedCharsPerMin: number;
  fontSize: number;
  lineHeight: number;
  contentWidth: number;
  reflowMode: ReflowMode;
}): number {
  const safeSpeed = clampAutoReadSpeed(params.speedCharsPerMin || 340);
  const fontSize = Math.max(14, Math.min(28, params.fontSize || 19.5));
  const lineHeight = Math.max(1.4, Math.min(2.3, params.lineHeight || 1.84));
  const contentWidth = Math.max(460, Math.min(820, params.contentWidth || 620));

  const charsPerLine =
    params.reflowMode === 'cascade'
      ? 16
      : Math.max(18, Math.floor((contentWidth - 48) / (fontSize * 1.04)));
  const linePx = fontSize * lineHeight;
  const gapFactor = params.reflowMode === 'cascade' ? 1.16 : 1.1;

  const linesPerSec = safeSpeed / 60 / charsPerLine;
  const pxPerSec = linesPerSec * linePx * gapFactor;
  return Math.round(Math.max(4, Math.min(88, pxPerSec)) * 10) / 10;
}

export interface SmartPageRange {
  start: number;
  end: number;
}

function estimateSentenceVisualWeight(s: Pick<ProcessedSentence, 'type' | 'text' | 'breathLines'>): number {
  if (s.type === 'image') return 220;
  if (s.type === 'heading') return 58;
  const textLen = s.text.length;
  const breathCount = s.breathLines?.length ?? 0;
  const bodyWeight =
    breathCount > 1 ? Math.max(textLen, breathCount * 26) : Math.max(textLen, 30);
  return bodyWeight + 14;
}

/**
 * 智能静态分页：按每页舒适视觉字量动态切页（兼容意群呼吸 / 编辑微段 / 原书自然段）
 * - 避免长自然段模式下 6 段塞爆一屏、翻两页就切章；
 * - 避免短对话模式下 15 句溢出一屏；
 * - 避免把小标题孤零零留在页尾（自动推至下一页页首）。
 */
export function buildSmartPages(
  sentences: Array<Pick<ProcessedSentence, 'type' | 'text' | 'breathLines'>>,
  pagedSize: number
): SmartPageRange[] {
  const total = sentences.length;
  if (total === 0) return [{ start: 0, end: 0 }];

  const safeSize = Math.max(4, Math.min(10, Math.round(pagedSize || 6)));
  const charBudget = safeSize * 68;
  const maxUnits = Math.max(safeSize + 4, 8);

  const pages: SmartPageRange[] = [];
  let cursor = 0;

  while (cursor < total) {
    const start = cursor;
    let weight = 0;
    let count = 0;

    while (cursor < total) {
      const nextWeight = estimateSentenceVisualWeight(sentences[cursor]);
      if (count > 0 && (count >= maxUnits || weight + nextWeight > charBudget * 1.12)) {
        break;
      }
      weight += nextWeight;
      count++;
      cursor++;
    }

    // 排版防孤行：若当前页最后一项是章节/小节标题且后面还有正文，将其推至下一页页首
    if (count > 1 && cursor < total && sentences[cursor - 1].type === 'heading') {
      cursor--;
    }

    pages.push({ start, end: cursor });
  }

  return pages;
}

/**
 * 根据当前句子索引反查所在的静态页码（切入静态分页/卷帘模式时精准对齐阅读位置）
 */
export function findPageForSentence(pages: SmartPageRange[], sentenceIdx: number): number {
  if (pages.length === 0) return 0;
  const clamped = Math.max(0, sentenceIdx);
  for (let i = 0; i < pages.length; i++) {
    if (clamped >= pages[i].start && clamped < pages[i].end) {
      return i;
    }
  }
  return Math.max(0, pages.length - 1);
}
