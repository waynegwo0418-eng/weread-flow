import { stripInvisibleChars } from './punct-utils';

export interface BreathLine {
  text: string;
  /** 在原句中的精确起始下标（用于划线、热门标注与词典精准映射） */
  start: number;
  /** 在原句中的精确结束下标（不含） */
  end: number;
  /** 视觉呼吸缩进层级：0 句首领起 / 1 承接意群 / 2 细化展开（严格封顶 2 级） */
  level: 0 | 1 | 2;
}

const CLOSING_PUNCT = /^[”’"'』」》】）\]\)。！？!?；;：:，,、…—]+/;
const TRAILING_PUNCT_ONLY = /^[”’"'』」》】）\]\)。！？!?；;：:，,、…—\s]+$/;

/** 中文高概率语意气口词（在这些词之前断开最符合自然朗读与眼动停顿） */
const PIVOT_BEFORE = new Set([
  '是', '就是', '正是', '不是', '也是', '却是', '便是', '还是', '都是',
  '把', '被', '将', '向', '从', '对', '给', '为', '为了', '用', '在', '于', '与', '同', '跟',
  '而', '而且', '并', '并且', '却', '就', '才', '便', '也', '都', '还', '又', '再',
  '但', '但是', '不过', '然而', '可是', '只是', '所以', '因此', '于是', '因为', '由于', '如果', '只要', '虽然', '即使', '无论',
  '可以', '能够', '应该', '必须', '需要', '已经', '正在', '终于', '立刻', '突然', '逐渐', '开始', '继续', '准备', '决定',
  '觉得', '认为', '希望', '发现', '知道', '以为', '相信', '明白', '记得', '看到', '听到', '感到', '问道', '说道',
  '那些', '这些', '那个', '这个', '这样', '那样', '所有', '一切',
]);

/** 在这些虚词之后断开较安全（用于兜底切分超长无标点修饰语） */
const PIVOT_AFTER = new Set(['的', '地', '得', '了', '着', '过', '时', '后', '中', '里', '上', '下', '前']);

/** 逻辑重起标志：新意群以此开头时，层级回归 1（不再继续往右缩进） */
const CLAUSE_RESET_RE =
  /^(?:但是|可是|然而|不过|但|却|所以|因此|于是|因而|其实|事实上|不过|而且|并且|此外|另外|同时|因为|由于|如果|假如|要是|只要|虽然|尽管|即使|哪怕|我觉得|我认为|我希望|我以为|我想|他说|她说|我想|换句话说|也就是说|总之|归根结底)/;

interface WordSegment {
  text: string;
  start: number;
  end: number;
}

let cachedSegmenter: Intl.Segmenter | null | undefined;

function getZhSegmenter(): Intl.Segmenter | null {
  if (cachedSegmenter !== undefined) return cachedSegmenter;
  try {
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      cachedSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });
      return cachedSegmenter;
    }
  } catch {
    // fallback below
  }
  cachedSegmenter = null;
  return null;
}

function segmentWords(clause: string): WordSegment[] {
  const seg = getZhSegmenter();
  if (seg) {
    const out: WordSegment[] = [];
    for (const part of seg.segment(clause)) {
      out.push({
        text: part.segment,
        start: part.index,
        end: part.index + part.segment.length,
      });
    }
    return out;
  }

  // 无 Intl.Segmenter 时的兜底：按标点与中英文词块切分
  const out: WordSegment[] = [];
  const re = /[A-Za-z0-9]+(?:[.'-][A-Za-z0-9]+)*|[\u4e00-\u9fff]{1,2}|[^\u4e00-\u9fffA-Za-z0-9]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clause)) !== null) {
    out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * 计算视觉字数（中文 1 字 = 1，英文/数字 2 字符 ≈ 1 汉字宽度）
 */
function visualLength(s: string): number {
  let len = 0;
  for (const ch of s) {
    if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(ch)) len += 1;
    else if (/\s/.test(ch)) len += 0.35;
    else len += 0.55;
  }
  return len;
}

/**
 * 第一步：在引号/括号保护下，按句子内部标点（，；：——……）切成天然子句区间
 */
function splitByClausePunctuation(text: string): Array<{ start: number; end: number }> {
  const raw: Array<{ start: number; end: number }> = [];
  let segStart = 0;
  let quoteDepth = 0;
  let parenDepth = 0;
  let quoteStartIdx = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (ch === '“' || ch === '『' || ch === '「') {
      if (quoteDepth === 0) quoteStartIdx = i;
      quoteDepth++;
      continue;
    }
    if (ch === '”' || ch === '』' || ch === '」') {
      quoteDepth = Math.max(0, quoteDepth - 1);
      if (quoteDepth === 0) quoteStartIdx = -1;
      continue;
    }
    if (ch === '（' || ch === '(' || ch === '《' || ch === '【') {
      parenDepth++;
      continue;
    }
    if (ch === '）' || ch === ')' || ch === '》' || ch === '】') {
      parenDepth = Math.max(0, parenDepth - 1);
      continue;
    }

    // 括号与书名号内部不切分
    if (parenDepth > 0) continue;

    // 极短的引号概念（如 “低唤醒”、“主日学校”）内部不切分；长对白内部允许按逗号呼吸断行
    const insideShortQuote = quoteDepth > 0 && quoteStartIdx !== -1 && i - quoteStartIdx < 12;
    if (insideShortQuote) continue;

    let breakEnd = -1;
    if (ch === '，' || ch === '；' || ch === '：') {
      // 若冒号紧跟左引号，且前面引语提示语很短（<= 7 字，如 `他说：“`），留给后面一起读
      if (ch === '：' && i + 1 < text.length && /[“『「"']/.test(text[i + 1])) {
        const prefixLen = visualLength(text.slice(segStart, i + 1));
        if (prefixLen >= 8) {
          breakEnd = i + 1;
        }
      } else {
        breakEnd = i + 1;
      }
    } else if ((ch === '—' && text[i + 1] === '—') || (ch === '…' && text[i + 1] === '…')) {
      let j = i + 2;
      while (j < text.length && text[j] === ch) j++;
      breakEnd = j;
      i = j - 1;
    }

    if (breakEnd !== -1) {
      // 把紧随其后的闭合标点（如 ”，）全部吸附到当前段尾，绝不留孤立标点到下一行
      while (breakEnd < text.length && /[”’"'』」》】）\]\)]/.test(text[breakEnd])) {
        breakEnd++;
      }
      if (breakEnd > segStart) {
        raw.push({ start: segStart, end: breakEnd });
        segStart = breakEnd;
        i = breakEnd - 1;
      }
    }
  }

  if (segStart < text.length) {
    raw.push({ start: segStart, end: text.length });
  }

  if (raw.length <= 1) return raw;

  // 合并规则 1：纯标点残片无条件回粘到前一段
  const cleaned: Array<{ start: number; end: number }> = [];
  for (const item of raw) {
    const piece = text.slice(item.start, item.end);
    if (cleaned.length > 0 && TRAILING_PUNCT_ONLY.test(piece)) {
      cleaned[cleaned.length - 1].end = item.end;
    } else {
      cleaned.push({ ...item });
    }
  }

  // 合并规则 2：极短引出词（如“然而，”“其实，”“不过，”“他说，” <= 4.5 字）向后合并，绝不单独成一行
  const mergedForward: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < cleaned.length; i++) {
    const cur = cleaned[i];
    const curStr = text.slice(cur.start, cur.end);
    const vLen = visualLength(curStr);
    const isShortLeadIn = vLen <= 4.8 && i < cleaned.length - 1 && !/[；：]$/.test(curStr);
    if (isShortLeadIn) {
      cleaned[i + 1] = { start: cur.start, end: cleaned[i + 1].end };
      continue;
    }
    mergedForward.push(cur);
  }

  // 合并规则 3：相邻两段加起来非常短（<= 15 字）且不是转折开头，保持在一行里更流畅（避免碎成渣）
  const balanced: Array<{ start: number; end: number }> = [];
  for (const seg of mergedForward) {
    if (balanced.length === 0) {
      balanced.push({ ...seg });
      continue;
    }
    const prev = balanced[balanced.length - 1];
    const prevText = text.slice(prev.start, prev.end);
    const curText = text.slice(seg.start, seg.end);
    const combinedLen = visualLength(prevText) + visualLength(curText);

    const prevEndsHard = /[；：—…]$/.test(prevText);
    const curStartsReset = CLAUSE_RESET_RE.test(curText);

    if (
      !prevEndsHard &&
      !curStartsReset &&
      (combinedLen <= 14.5 || (visualLength(curText) <= 4.2 && combinedLen <= 18.5))
    ) {
      prev.end = seg.end;
    } else {
      balanced.push({ ...seg });
    }
  }

  return balanced;
}

/**
 * 第二步：对于超过 18 字的无标点长子句，基于 Intl.Segmenter 分词边界 + 汉语语法气口词做平衡软断行
 * 绝不劈开任何词语，绝不把标点孤立到下一行
 */
function splitLongClauseBySyntax(
  fullText: string,
  start: number,
  end: number,
  maxVisualLen = 18
): Array<{ start: number; end: number; isSubSplit: boolean }> {
  const clause = fullText.slice(start, end);
  const totalVLen = visualLength(clause);
  if (totalVLen <= maxVisualLen) {
    return [{ start, end, isSubSplit: false }];
  }

  const words = segmentWords(clause);
  if (words.length <= 2) {
    return [{ start, end, isSubSplit: false }];
  }

  // 递归找最佳单切点（把超长子句切成最均衡、最合语法的两半）
  const idealMid = totalVLen / 2;
  let bestWordIdx = -1;
  let bestScore = -Infinity;

  let leftVLen = 0;
  let quoteDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < words.length - 1; i++) {
    const w = words[i];
    for (const ch of w.text) {
      if (ch === '“' || ch === '『' || ch === '「') quoteDepth++;
      else if (ch === '”' || ch === '』' || ch === '」') quoteDepth = Math.max(0, quoteDepth - 1);
      else if (ch === '（' || ch === '(' || ch === '《' || ch === '【') parenDepth++;
      else if (ch === '）' || ch === ')' || ch === '》' || ch === '】') parenDepth = Math.max(0, parenDepth - 1);
    }

    leftVLen += visualLength(w.text);
    const rightVLen = totalVLen - leftVLen;
    const nextW = words[i + 1];

    // 红线保护：绝不在括号内切；绝不在闭合标点前切；绝不切出 < 4.5 字的碎渣
    if (parenDepth > 0) continue;
    if (CLOSING_PUNCT.test(nextW.text)) continue;
    if (leftVLen < 4.5 || rightVLen < 4.5) continue;

    // 基础均衡分：越接近中点越匀称
    let score = 10 - Math.abs(leftVLen - idealMid) * 0.9;

    // 语法气口加分：在谓语/介词/连词/情态词前断开最顺口
    if (PIVOT_BEFORE.has(nextW.text)) {
      score += 11;
    } else if (PIVOT_AFTER.has(w.text)) {
      // 在“的/了/着”后断开次优（如“可以换掉你一直穿着的 | 那些又紧又小的棉绒裙了”）
      score += 6.5;
    } else if (w.text === '、') {
      score += 8;
    }

    // 韵律红线：绝不把“是/把/被/给/在/可以/但是”等引出词孤零零挂在行尾（如“那条棉缎布裙子是 | 给你……”）
    if (PIVOT_BEFORE.has(w.text)) {
      score -= 14;
    }

    // 避免紧贴“的”前断开（把修饰语和“的”拆散会别扭）
    if (nextW.text === '的' || nextW.text === '地' || nextW.text === '得' || nextW.text === '了' || nextW.text === '着') {
      score -= 12;
    }

    // 轻微偏好左右都落在黄金注视广度 [6, 17] 内
    if (leftVLen >= 6 && leftVLen <= 17 && rightVLen >= 6 && rightVLen <= 17) {
      score += 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestWordIdx = i;
    }
  }

  if (bestWordIdx === -1) {
    return [{ start, end, isSubSplit: false }];
  }

  const splitOffset = start + words[bestWordIdx].end;
  const leftParts = splitLongClauseBySyntax(fullText, start, splitOffset, maxVisualLen);
  const rightParts = splitLongClauseBySyntax(fullText, splitOffset, end, maxVisualLen).map((p, idx) => ({
    ...p,
    isSubSplit: idx === 0 ? true : p.isSubSplit,
  }));

  return [...leftParts, ...rightParts];
}

/**
 * 根据当前版心宽度、正文字号与是否开启阶梯缩进，动态计算每条意群行的安全最大字数，
 * 彻底杜绝大字号/窄行宽下浏览器强行二次折行产生 1~2 字孤尾。
 */
export function computeSafeCascadeMaxChars(
  contentWidth: number,
  fontSize: number,
  cascadeIndent: boolean
): number {
  const safeWidth = Math.max(360, contentWidth);
  const safeFont = Math.max(14, fontSize);
  // 扣除 .wf-sentence 左右内边距 (14 + 34 = 48px) 与安全余量 (16px)
  const innerPx = safeWidth - 64;
  // 阶梯缩进最高 2 级需预留 2.85em
  const indentPx = cascadeIndent ? safeFont * 2.85 : 0;
  // 考虑 letter-spacing: 0.02em，每汉字约占 1.04em
  const fitChars = Math.floor((innerPx - indentPx) / (safeFont * 1.04));
  // 封顶 18 字保持黄金单次注视广度，下限 10 字避免切太碎
  return Math.max(10, Math.min(18, fitChars));
}

/**
 * 方案 5 核心入口：意群呼吸断行（Semantic Breath Cascade）
 *
 * 将单个完整句子按人眼一次注视（约 8~18 字，自动适配字号与行宽）的自然语义节拍拆分为 1~N 个呼吸意群行，
 * 保留 100% 原文字符与精确偏移量，绝不劈词、绝不留孤立引号/句号。
 */
export function splitSentenceIntoBreathLines(rawText: string, maxVisualLen = 18): BreathLine[] {
  const text = stripInvisibleChars(rawText);
  if (!text) return [];

  const clampedMax = Math.max(10, Math.min(20, maxVisualLen));
  const shortSentenceLimit = Math.max(10, Math.min(16.5, clampedMax - 1.5));

  // 短句本身就是一次完美眼跳，整句呈现最干脆
  if (visualLength(text) <= shortSentenceLimit) {
    return [{ text, start: 0, end: text.length, level: 0 }];
  }

  const clauses = splitByClausePunctuation(text);
  const out: BreathLine[] = [];

  for (let cIdx = 0; cIdx < clauses.length; cIdx++) {
    const clause = clauses[cIdx];
    const subParts = splitLongClauseBySyntax(text, clause.start, clause.end, clampedMax);

    for (let sIdx = 0; sIdx < subParts.length; sIdx++) {
      const part = subParts[sIdx];
      const partText = text.slice(part.start, part.end);
      if (!partText) continue;

      let level: 0 | 1 | 2;
      if (out.length === 0) {
        level = 0;
      } else if (sIdx > 0 || part.isSubSplit) {
        // 同一长子句内部的语法展开，往里轻退半步（最多封顶 2 级）
        const prevLevel = out[out.length - 1].level;
        level = prevLevel === 0 ? 1 : 2;
      } else if (CLAUSE_RESET_RE.test(partText)) {
        // 转折/因果/新主语分句，回落到 1 级保持视觉齐整
        level = 1;
      } else {
        level = 1;
      }

      out.push({
        text: partText,
        start: part.start,
        end: part.end,
        level,
      });
    }
  }

  return out.length > 0 ? out : [{ text, start: 0, end: text.length, level: 0 }];
}
