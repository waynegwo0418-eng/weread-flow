import type { ReflowMode } from '../../shared/types';
import { splitIntoSentences } from './sentence-splitter';

export interface ReflowUnit {
  text: string;
  /** 是否为原书自然段的起始微段 */
  isNewParagraph: boolean;
  /** 是否为人物对话微段 */
  isDialogue: boolean;
  /** 仅当单一句子 > 80 字且在强语法边界处折行时填充，同块内齐整换行，不歪斜不碎裂 */
  softLines?: string[];
}

// 1. 强逻辑拐点 / 结论 / 排比列举起头（必须独立起新微段）
const HARD_DISCOURSE_LEAD_RE =
  /^(?:然而|但是|不过|可是|相反|恰恰相反|尽管如此|即便如此|因此|所以|由此可见|正因如此|归根结底|本质上|事实上|实际上|换句话说|换言之|总而言之|总之|更重要的是|不仅如此|另一方面|首先|其次|再次|最后|第一[，、：:]|第二[，、：:]|第三[，、：:]|第四[，、：:]|一方面)/;

// 2. 时空 / 视角切换起头（必须独立起新微段）
const SCENE_SHIFT_LEAD_RE =
  /^(?:后来|当时|那时|此时|此刻|次日|第二天|几天后|几个月后|几年后|多年以后|不久之后|与此同时|就在这时|忽然|突然|转眼间|回到)/;

// 3. 中文话题链强回指词（紧承上一句同一话题，切分时施加高惩罚，避免割裂）
const ANAPHORIC_LEAD_RE =
  /^(?:这|这种|这个|这一|这些|这里|这样|如此|它|它们|他|她|他们|她们|其|其中|前者|后者|由此|对此|为此|于是|接着|随后|并且|而且|同时)/;

// 4. 设问后紧跟的简答起头
const ANSWER_LEAD_RE = /^(?:因为|答案是|原因在于|其实|原来|很简单)/;

// 5. 人物对话特征（严格排除“概念短引号”如 `大脑陷入了“低唤醒”状态`）
const PURE_QUOTE_RE = /^[“「『][^”」』]{4,}[”」』][。！？!?]?$/;
const SPEAKER_COLON_QUOTE_RE = /^[^“「『]{0,24}(?:说|问|答|笑|叹|喊|叫|低语|嘀咕|解释|补充|反问|追问|轻声|冷冷|缓缓|突然|接着|连忙|忍不住)?[：:]\s*[“「『][^”」』]{4,}[”」』]/;
const EMBEDDED_QUOTE_WITH_LONG_TAIL_RE =
  /^([^“「『]{0,24}[：:]\s*[“「『][^”」』]{5,}[”」』])(.{18,})$/;
const QUOTE_WITH_LONG_TAIL_RE = /^([“「『][^”」』]{5,}[”」』])([^“「『]{18,})$/;
const INTERRUPTED_DIALOGUE_RE = /^[“「『][^”」』]{2,}[”」』][^“「『]{2,20}[：:，,]\s*[“「『][^”」』]{2,}[”」』]/;

// 6. 仅用于 > 80 字巨长复句的强语法边界（绝不切普通逗号！）
const STRONG_CLAUSE_AFTER_COMMA_RE =
  /^(?:但|但是|然而|不过|可是|相反|因此|所以|于是|从而|换句话说|本质上|事实上|更重要的是|不仅如此|另一方面)/;

/**
 * 精准识别是否为真正的人物对话（排除短概念引号，保护夹心对话）
 */
export function isTrueDialogueSentence(sentence: string): boolean {
  const s = sentence.trim();
  if (!s) return false;
  if (INTERRUPTED_DIALOGUE_RE.test(s)) return true;
  if (PURE_QUOTE_RE.test(s)) return true;
  if (SPEAKER_COLON_QUOTE_RE.test(s)) return true;

  // 若整句引号内容占全句 >= 45% 且长度 >= 8 字，视为对话
  const m = /[“「『]([^”」』]+)[”」』]/.exec(s);
  if (m && m[1].length >= 8 && m[0].length >= s.length * 0.45) {
    return true;
  }
  return false;
}

/**
 * 对话与长尾旁白分离：
 * - 夹心对话（`“别动，”他低声说，“外面有人。”`）保持完整不拆
 * - 引语后仅跟极短说话尾注（如 `他答道。` ≤ 17 字）保持完整不拆
 * - 引语后紧接一大段新场景叙述（≥ 18 字）才优雅分开
 */
export function normalizeDialogueUnits(
  sentences: string[]
): Array<{ text: string; isDialogue: boolean }> {
  const out: Array<{ text: string; isDialogue: boolean }> = [];

  for (let i = 0; i < sentences.length; i++) {
    const s = sentences[i].trim();
    if (!s) continue;

    // 保护夹心对话
    if (INTERRUPTED_DIALOGUE_RE.test(s)) {
      out.push({ text: s, isDialogue: true });
      continue;
    }

    // 处理 `说话人：“引语”大段后续描写`
    const m1 = EMBEDDED_QUOTE_WITH_LONG_TAIL_RE.exec(s);
    if (m1) {
      out.push({ text: m1[1].trim(), isDialogue: true });
      out.push({ text: m1[2].trim(), isDialogue: false });
      continue;
    }

    // 处理 `“引语”大段后续描写`
    const m2 = QUOTE_WITH_LONG_TAIL_RE.exec(s);
    if (m2) {
      out.push({ text: m2[1].trim(), isDialogue: true });
      out.push({ text: m2[2].trim(), isDialogue: false });
      continue;
    }

    // 合并被分句器拆开的夹心对话：`“别动！”` + `他低声说道：“外面有人。”`
    const isDial = isTrueDialogueSentence(s);
    out.push({ text: s, isDialogue: isDial });
  }

  return out;
}

/**
 * 规则一：单句完整红线 —— 仅当单句 > 80 字时，才允许在 3 种强语法边界处做同块柔和换行
 * （分号 ；、破折号 ——、强转折/因果连词前逗号），绝不在普通逗号处乱劈！
 */
export function computeStrongSoftLines(text: string, threshold = 80): string[] | undefined {
  const s = text.trim();
  if (s.length <= threshold) return undefined;

  const breakPoints: number[] = [];
  let bookDepth = 0;
  let quoteDepth = 0;

  for (let i = 0; i < s.length - 1; i++) {
    const ch = s[i];
    if (ch === '《') bookDepth++;
    if (ch === '》' && bookDepth > 0) bookDepth--;
    if (ch === '“' || ch === '「' || ch === '『') quoteDepth++;
    if ((ch === '”' || ch === '」' || ch === '』') && quoteDepth > 0) quoteDepth--;

    if (bookDepth > 0 || quoteDepth > 0) continue;

    if (ch === '；' || ch === ';') {
      breakPoints.push(i + 1);
    } else if (ch === '—' && s[i - 1] === '—' && i >= 18) {
      breakPoints.push(i + 1);
    } else if (ch === '，' || ch === ',') {
      const rest = s.slice(i + 1).trimStart();
      if (STRONG_CLAUSE_AFTER_COMMA_RE.test(rest)) {
        breakPoints.push(i + 1);
      }
    }
  }

  if (breakPoints.length === 0) return undefined;

  // 挑选最均衡的软换行点，保证每条软换行片段 >= 18 字，绝不产生碎块
  const lines: string[] = [];
  let start = 0;
  for (const bp of breakPoints) {
    if (bp - start >= 20 && s.length - bp >= 18) {
      lines.push(s.slice(start, bp).trim());
      start = bp;
    }
  }
  const tail = s.slice(start).trim();
  if (tail) lines.push(tail);

  return lines.length >= 2 ? lines : undefined;
}

/**
 * 判断两个相邻句子之间是否存在「刚性语篇边界」（必须分段，绝不粘连）
 */
function hasHardBoundaryBetween(
  prev: { text: string; isDialogue: boolean },
  curr: { text: string; isDialogue: boolean }
): boolean {
  // 1. 对话与旁白互切，或两位对话之间
  if (prev.isDialogue || curr.isDialogue) return true;

  // 2. 上一句是设问 / 感叹停顿（？ / ！）
  if (/[？！?!][”’」』）)]*$/.test(prev.text)) return true;

  // 3. 下一句是逻辑拐点 / 结论 / 排比列举起头
  if (HARD_DISCOURSE_LEAD_RE.test(curr.text)) return true;

  // 4. 下一句是时空 / 视角切换起头
  if (SCENE_SHIFT_LEAD_RE.test(curr.text)) return true;

  // 5. 设问后的答句起头
  if (ANSWER_LEAD_RE.test(curr.text) && /[？?]$/.test(prev.text)) return true;

  // 6. 单句本身已是长句（>= 72 字），独立享有呼吸空间
  if (prev.text.length >= 72 || curr.text.length >= 72) return true;

  return false;
}

/**
 * 进阶规则 4：基于动态规划（DP 最小代价函数）的「全局最优均衡分段」
 * 将一段无刚性边界的连续平铺叙述，切分成视觉匀称（目标 52~82 字/2~3 行）、
 * 保护中文话题链回指且无“孤儿短尾句”的精致自然微段。
 */
export function splitNarrativeRunBalanced(sentences: string[]): string[] {
  const n = sentences.length;
  if (n <= 1) return sentences;

  const totalLen = sentences.reduce((sum, s) => sum + s.length, 0);
  // 整段连续叙述本身就在舒适长度（<= 92 字）内，保持完整自然微段，不画蛇添足
  if (totalLen <= 92) {
    return [sentences.join('')];
  }

  // 前缀长度表，快速计算 [i, j) 合并长度
  const prefixLen = new Array<number>(n + 1).fill(0);
  for (let i = 0; i < n; i++) {
    prefixLen[i + 1] = prefixLen[i] + sentences[i].length;
  }

  const IDEAL_LEN = 68;
  const MAX_GROUP_LEN = 108;

  // dp[j] = 将 sentences[0..j-1] 切分的最小总代价
  const dp = new Array<number>(n + 1).fill(Infinity);
  const prevCut = new Array<number>(n + 1).fill(0);
  dp[0] = 0;

  for (let j = 1; j <= n; j++) {
    for (let i = j - 1; i >= 0; i--) {
      const groupLen = prefixLen[j] - prefixLen[i];
      const groupCount = j - i;

      // 单句本身超过上限时必须允许单独成组；多句合并严格不允许超长
      if (groupCount > 1 && groupLen > MAX_GROUP_LEN) break;

      // 1. 长度偏离理想微段长度（~68 字）的平滑二次代价
      let cost = Math.pow((groupLen - IDEAL_LEN) / 22, 2) * 10;

      // 2. 强惩罚“孤儿极短微段”（< 24 字）
      if (groupLen < 24) {
        cost += (24 - groupLen) * 2.4;
      }

      // 3. 超过 92 字的轻微拥挤惩罚
      if (groupLen > 92) {
        cost += (groupLen - 92) * 1.8;
      }

      // 4. 话题链回指保护：若在 i 处切开且 sentences[i] 以强回指词（这/这种/它/其/他）开头，施加切分惩罚
      if (i > 0 && ANAPHORIC_LEAD_RE.test(sentences[i])) {
        cost += 32;
      }

      // 5. 鼓励在合理位置（每微段 2~3 句）自然收口
      if (groupCount >= 4) {
        cost += (groupCount - 3) * 14;
      }

      const candidate = dp[i] + cost;
      if (candidate < dp[j]) {
        dp[j] = candidate;
        prevCut[j] = i;
      }
    }
  }

  // 回溯还原最优分段方案
  const groups: string[] = [];
  let cur = n;
  while (cur > 0) {
    const start = prevCut[cur];
    groups.push(sentences.slice(start, cur).join(''));
    cur = start;
  }
  groups.reverse();
  return groups;
}

/**
 * 主入口：将原书一个自然段按 ReflowMode 严谨重构
 */
export function reflowParagraph(
  paragraphText: string,
  mode: ReflowMode,
  splitOnSemicolon = false
): ReflowUnit[] {
  const clean = paragraphText.replace(/\s+/g, ' ').trim();
  if (!clean) return [];

  // 模式 3：原书自然段对照
  if (mode === 'original') {
    return [
      {
        text: clean,
        isNewParagraph: true,
        isDialogue: isTrueDialogueSentence(clean),
      },
    ];
  }

  const rawSentences = splitIntoSentences(clean, splitOnSemicolon);
  if (rawSentences.length === 0) return [];

  // 模式 2：纯净一句一段（绝不在普通逗号乱切，仅超 80 字复句在强语法处同块柔和换行）
  if (mode === 'strict') {
    return rawSentences.map((s, idx) => ({
      text: s,
      isNewParagraph: idx === 0,
      isDialogue: isTrueDialogueSentence(s),
      softLines: computeStrongSoftLines(s, 80),
    }));
  }

  // 模式 1（editorial，编辑级语义微段 · 默认推荐）：
  // Step A: 严谨分离对话与大段尾随叙述（保护夹心对话与短概念引号）
  const items = normalizeDialogueUnits(rawSentences);

  // Step B: 先按 5 种刚性语篇边界切成若干连续叙述片段（runs）
  const runs: Array<{ isDialogue: boolean; sentences: string[] }> = [];
  for (let i = 0; i < items.length; i++) {
    const cur = items[i];
    const lastRun = runs[runs.length - 1];
    if (
      !lastRun ||
      hasHardBoundaryBetween(
        { text: lastRun.sentences[lastRun.sentences.length - 1], isDialogue: lastRun.isDialogue },
        cur
      )
    ) {
      runs.push({ isDialogue: cur.isDialogue, sentences: [cur.text] });
    } else {
      lastRun.sentences.push(cur.text);
    }
  }

  // Step C: 对每个连续叙述片段运行 DP 全局最优均衡切分，消灭超长墙与孤儿短尾
  const units: ReflowUnit[] = [];
  let isFirst = true;

  for (const run of runs) {
    if (run.isDialogue) {
      for (const ds of run.sentences) {
        units.push({
          text: ds,
          isNewParagraph: isFirst,
          isDialogue: true,
          softLines: computeStrongSoftLines(ds, 80),
        });
        isFirst = false;
      }
    } else {
      const balancedGroups = splitNarrativeRunBalanced(run.sentences);
      for (const grp of balancedGroups) {
        units.push({
          text: grp,
          isNewParagraph: isFirst,
          isDialogue: false,
          // 仅当单个微段里是单一 > 80 字巨长句时做强语法软换行
          softLines: run.sentences.length === 1 ? computeStrongSoftLines(grp, 80) : undefined,
        });
        isFirst = false;
      }
    }
  }

  return units;
}
