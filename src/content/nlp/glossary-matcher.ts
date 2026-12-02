import type { GlossaryEntity, GlossaryMatchSpan } from '../../shared/types';

/**
 * 方案 3：在单句中精准匹配本章人物/概念词典，用于极轻点状下划线与悬停身份卡片。
 * 规则：
 * 1. 长词优先匹配（避免“奥雷里亚诺”抢掉“奥雷里亚诺上校”）
 * 2. 同一个词在同一微段里仅在首次出现时加悬停提示，保持书页极致干净不杂乱
 */
export function matchGlossaryInText(
  text: string,
  glossary: GlossaryEntity[]
): GlossaryMatchSpan[] {
  if (!text || glossary.length === 0) return [];

  const sorted = [...glossary]
    .filter((g) => g.term && g.term.length >= 2)
    .sort((a, b) => b.term.length - a.term.length);

  const spans: GlossaryMatchSpan[] = [];
  for (const entity of sorted) {
    if (spans.length >= 4) break;
    const idx = text.indexOf(entity.term);
    if (idx === -1) continue;
    const end = idx + entity.term.length;
    const overlaps = spans.some((sp) => !(end <= sp.start || idx >= sp.end));
    if (!overlaps) {
      spans.push({ start: idx, end, entity });
    }
  }

  spans.sort((a, b) => a.start - b.start);
  return spans;
}
