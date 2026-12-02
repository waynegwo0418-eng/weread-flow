import type { OpticalSettings, ThemeId } from '../../shared/types';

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
 * 卷帘刷新自动阅读：根据当前静页的真实字数与用户语速，计算一页完整扫过的时长（毫秒）
 * 确保短对话页不拖沓、密集史料页不赶人。
 */
export function computeBlindPageDurationMs(
  pageTexts: string[],
  speedCharsPerMin: number
): number {
  const safeSpeed = Math.max(180, Math.min(680, speedCharsPerMin || 340));
  let totalChars = 0;
  for (const t of pageTexts) {
    for (const ch of t) {
      if (/[\u4e00-\u9fff]/.test(ch)) totalChars += 1;
      else if (/[A-Za-z0-9]/.test(ch)) totalChars += 0.5;
      else if (/[，、；：。！？…—]/.test(ch)) totalChars += 0.45;
    }
  }
  const ms = (Math.max(20, totalChars) / safeSpeed) * 60_000 + 1800;
  return Math.round(Math.max(5500, Math.min(80000, ms)));
}
