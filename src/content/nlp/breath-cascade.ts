import { stripInvisibleChars } from './punct-utils';

export type CascadeSplitStrategy = 'syntax' | 'punctuation';
export type CascadeDensity = 'compact' | 'balanced' | 'relaxed';

export interface BreathLine {
  text: string;
  /** 在原句中的精确起始下标（用于划线、热门标注与词典精准映射） */
  start: number;
  /** 在原句中的精确结束下标（不含） */
  end: number;
  /** 视觉呼吸缩进层级：0 句首领起 / 1 承接意群 / 2 细化展开（严格封顶 2 级） */
  level: 0 | 1 | 2;
}

export interface BreathCascadeOptions {
  /** 单行视觉字数上限（默认 18） */
  maxVisualLen?: number;
  /** 断行策略：'syntax' 智能语法气口（默认） | 'punctuation' 仅按标点断行（100% 绝不切无标点短语） */
  strategy?: CascadeSplitStrategy;
}

const CLOSING_PUNCT = /^[”’"'』」》】）\]\)。！？!?；;：:，,、…—]+/;
const TRAILING_PUNCT_ONLY = /^[”’"'』」》】）\]\)。！？!?；;：:，,、…—\s]+$/;
const SINGLE_CJK_RE = /^[\u4e00-\u9fff]$/;
const NUM_PREFIX_RE = /^(?:[0-9]+(?:\.[0-9]+)?|[一二三四五六七八九十百千万亿两几每第]+)$/;
const NUM_UNIT_RE = /^(?:年|月|日|天|岁|次|个|条|件|位|名|人|回|章|节|卷|本|页|层|步|分|秒|元|两|里|丈|尺|寸|斤|世纪|年代|元年|余|多)$/;

/**
 * 明确且高置信度的汉语语法气口词（在这些词之前断开符合自然主谓/状动停顿）
 * 注意：故意不包含易与名词粘连的普通单字实词，确保绝不劈开专名与复合名词。
 */
const PIVOT_BEFORE = new Set([
  '是', '就是', '正是', '不是', '也是', '却是', '便是', '还是', '都是', '乃是',
  '把', '被', '将', '向', '从', '对', '对于', '给', '为', '为了', '由于', '关于', '按照', '通过', '在', '于', '与', '同', '跟',
  '而', '而且', '并', '并且', '却', '就', '才', '便', '也', '都', '还', '又', '再', '甚至', '或者', '还是',
  '但', '但是', '不过', '然而', '可是', '只是', '所以', '因此', '于是', '因为', '如果', '只要', '虽然', '即使', '无论', '尽管',
  '可以', '能够', '应该', '必须', '需要', '已经', '正在', '终于', '立刻', '突然', '逐渐', '开始', '继续', '准备', '决定', '试图', '企图', '正式', '连忙', '赶紧',
  '觉得', '认为', '希望', '发现', '知道', '以为', '相信', '明白', '记得', '看到', '听到', '感到', '问道', '说道', '告诉', '决定',
  '那些', '这些', '那个', '这个', '这样', '那样', '所有', '一切',
]);

/** 在这些虚词之后断开较安全（用于超长无标点定语/状语后衔接中心语） */
const PIVOT_AFTER = new Set(['的', '地', '得', '了', '着', '过', '时', '后', '中', '里']);

/** 逻辑重起标志：新意群以此开头时，层级回归 1 */
const CLAUSE_RESET_RE =
  /^(?:但是|可是|然而|不过|但|却|所以|因此|于是|因而|其实|事实上|而且|并且|此外|另外|同时|因为|由于|如果|假如|要是|只要|虽然|尽管|即使|哪怕|我觉得|我认为|我希望|我以为|我想|他说|她说|换句话说|也就是说|总之|归根结底)/;

interface WordSegment {
  text: string;
  start: number;
  end: number;
  atomic?: boolean;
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
  const re = /[A-Za-z0-9]+(?:[.'-][A-Za-z0-9]+)*|[\u4e00-\u9fff]+|[^\u4e00-\u9fffA-Za-z0-9]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clause)) !== null) {
    out.push({ text: m[0], start: m.index, end: m.index + m[0].length });
  }
  return out;
}

/**
 * 核心防劈词胶合层：
 * 1. 将括号 (...) / （...） / 《...》 / 【...】 及短引号 “...” (<=14字) 整体锁成不可拆原子块；
 * 2. 将数字/中文数词与紧随的量词/年号/括号年份粘合（如 弘光元年(1645)二月、三件）；
 * 3. 将 Intl.Segmenter 拆散的连续非虚词单汉字粘合（如 慈 + 烺 -> 慈烺、棉 + 缎 + 布 -> 棉缎布），
 *    杜绝从古人名、复合名词、四字成语中间切断。
 */
function glueAtomicTokens(rawWords: WordSegment[]): WordSegment[] {
  if (rawWords.length <= 1) return rawWords;

  // 第一轮：把括号、书名号、短引号整体锁成原子块
  const bracketGlued: WordSegment[] = [];
  let i = 0;
  while (i < rawWords.length) {
    const cur = rawWords[i];
    const ch = cur.text;

    const closeMap: Record<string, string> = {
      '（': '）',
      '(': ')',
      '《': '》',
      '【': '】',
      '“': '”',
      '『': '』',
      '「': '」',
    };
    const expectedClose = closeMap[ch];

    if (expectedClose) {
      let j = i + 1;
      let accText = cur.text;
      let foundClose = false;
      const isQuote = ch === '“' || ch === '『' || ch === '「';
      while (j < rawWords.length) {
        accText += rawWords[j].text;
        if (rawWords[j].text.includes(expectedClose)) {
          foundClose = true;
          break;
        }
        // 长引号（超过 14 字的整段对白）不锁成一整块，保留内部语法呼吸空间
        if (isQuote && accText.length > 14) break;
        j++;
      }
      if (foundClose && (!isQuote || accText.length <= 14)) {
        bracketGlued.push({
          text: accText,
          start: cur.start,
          end: rawWords[j].end,
          atomic: true,
        });
        i = j + 1;
        continue;
      }
    }

    bracketGlued.push({ ...cur });
    i++;
  }

  // 第二轮：将紧邻的括号注释（如 弘光元年 + (1645) + 二月）以及数词+量词胶合
  const numGlued: WordSegment[] = [];
  for (const tok of bracketGlued) {
    const prev = numGlued[numGlued.length - 1];
    if (prev) {
      // 前词 + (1645) 年份/注释括号粘合
      if (/^[（(]\d{2,4}[)）]$/.test(tok.text)) {
        prev.text += tok.text;
        prev.end = tok.end;
        prev.atomic = true;
        continue;
      }
      // 刚粘完年份括号，后面紧跟“二月/初三/春/秋”等时间词一并粘合
      if (/[)）]$/.test(prev.text) && /^(?:[一二三四五六七八九十正腊冬春夏秋初]+[月日]?|\d+月)$/.test(tok.text)) {
        prev.text += tok.text;
        prev.end = tok.end;
        prev.atomic = true;
        continue;
      }
      // 数词 + 量词粘合
      if (NUM_PREFIX_RE.test(prev.text) && NUM_UNIT_RE.test(tok.text)) {
        prev.text += tok.text;
        prev.end = tok.end;
        prev.atomic = true;
        continue;
      }
    }
    numGlued.push({ ...tok });
  }

  // 第三轮：把连续的非虚词单汉字胶合（拯救 慈|烺、棉|缎|布、献|愍 等被分词器切碎的专名与复合词）
  const out: WordSegment[] = [];
  for (const tok of numGlued) {
    const prev = out[out.length - 1];
    const isSingleSolid = (s: string) =>
      SINGLE_CJK_RE.test(s) && !PIVOT_BEFORE.has(s) && !PIVOT_AFTER.has(s);

    if (
      prev &&
      !prev.atomic &&
      !tok.atomic &&
      isSingleSolid(tok.text) &&
      (isSingleSolid(prev.text) ||
        (prev.text.length <= 3 &&
          /^[\u4e00-\u9fff]+$/.test(prev.text) &&
          !PIVOT_BEFORE.has(prev.text) &&
          !PIVOT_AFTER.has(prev.text)))
    ) {
      prev.text += tok.text;
      prev.end = tok.end;
      continue;
    }

    out.push({ ...tok });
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
function splitByClausePunctuation(text: string, maxVisualLen: number): Array<{ start: number; end: number }> {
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

  // 合并规则 3：相邻两段加起来非常短且不超当前密度上限、也不是转折开头，保持在一行里更流畅
  const mergeLimit = Math.min(14.5, maxVisualLen - 2);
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
      (combinedLen <= mergeLimit || (visualLength(curText) <= 4.2 && combinedLen <= maxVisualLen))
    ) {
      prev.end = seg.end;
    } else {
      balanced.push({ ...seg });
    }
  }

  return balanced;
}

/**
 * 第二步（彻底防劈词版）：
 * 仅对超过 maxVisualLen 的无标点长子句，经过「原子词块胶合」后，
 * 严格只在**高置信度合法语法气口**处切分。
 * 若整句中不存在明确语法气口，宁可完整保留，绝不从复合词/专名/成语中间硬砍！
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

  const words = glueAtomicTokens(segmentWords(clause));
  if (words.length <= 2) {
    return [{ start, end, isSubSplit: false }];
  }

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

    // 红线保护 1：绝不在括号、书名号或未闭合的短引号内切分
    if (parenDepth > 0 || quoteDepth > 0) continue;
    // 红线保护 2：绝不在闭合标点前切分
    if (CLOSING_PUNCT.test(nextW.text)) continue;
    // 红线保护 3：绝不切出 < 5 字的碎渣
    if (leftVLen < 5 || rightVLen < 5) continue;
    // 红线保护 4：绝不把“是/把/被/给/在/可以/但是”等引出词孤零零挂在行尾
    if (PIVOT_BEFORE.has(w.text)) continue;
    // 红线保护 5：绝不在“的/地/得/了/着/过”前面切分
    if (PIVOT_AFTER.has(nextW.text)) continue;

    // 严格气口门禁：只允许在明确语法气口处切分（绝不盲目按中点劈名词/成语！）
    let pivotBonus = 0;
    if (PIVOT_BEFORE.has(nextW.text)) {
      pivotBonus = 14;
    } else if (w.text === '、') {
      pivotBonus = 11;
    } else if (PIVOT_AFTER.has(w.text)) {
      // “的/了/着/时/后/中”后断开：避免后面紧跟单个孤汉字（防止破坏“的+单字名”紧结构）
      if (!SINGLE_CJK_RE.test(nextW.text)) {
        pivotBonus = 9;
      }
    }

    if (pivotBonus === 0) continue;

    // 均衡分 + 气口分
    let score = pivotBonus + (10 - Math.abs(leftVLen - idealMid) * 0.85);
    if (leftVLen >= 6 && leftVLen <= maxVisualLen && rightVLen >= 6 && rightVLen <= maxVisualLen) {
      score += 3;
    }

    if (score > bestScore) {
      bestScore = score;
      bestWordIdx = i;
    }
  }

  // 没有合法语法气口 -> 宁可保持完整短语，绝不硬砍词语！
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

const DENSITY_CAP: Record<CascadeDensity, number> = {
  compact: 14,
  balanced: 18,
  relaxed: 24,
};

/**
 * 根据当前版心宽度、正文字号、是否开启阶梯缩进以及用户松紧偏好，动态计算安全字数上限，
 * 既贴合用户节奏，又杜绝大字号/窄行宽下浏览器强行二次折行。
 */
export function computeSafeCascadeMaxChars(
  contentWidth: number,
  fontSize: number,
  cascadeIndent: boolean,
  density: CascadeDensity = 'balanced'
): number {
  const safeWidth = Math.max(360, contentWidth);
  const safeFont = Math.max(14, fontSize);
  const innerPx = safeWidth - 64;
  const indentPx = cascadeIndent ? safeFont * 2.85 : 0;
  const fitChars = Math.floor((innerPx - indentPx) / (safeFont * 1.04));
  const userTarget = DENSITY_CAP[density] ?? 18;
  return Math.max(10, Math.min(userTarget, fitChars));
}

/**
 * 意群呼吸断行引擎 v2（Semantic Breath Cascade）
 *
 * 将单个完整句子按人眼一次注视的自然语义节拍拆分为 1~N 个呼吸意群行：
 * - 100% 保留原文字符与精确偏移量；
 * - 原子词块胶合 + 严格语法气口门禁，彻底杜绝从人名/复合词/成语中间切断；
 * - 支持「智能语法气口」与「纯净标点断行」双策略。
 */
export function splitSentenceIntoBreathLines(
  rawText: string,
  maxVisualLenOrOpts: number | BreathCascadeOptions = 18
): BreathLine[] {
  const text = stripInvisibleChars(rawText);
  if (!text) return [];

  const opts: BreathCascadeOptions =
    typeof maxVisualLenOrOpts === 'number'
      ? { maxVisualLen: maxVisualLenOrOpts, strategy: 'syntax' }
      : maxVisualLenOrOpts;

  const clampedMax = Math.max(10, Math.min(26, opts.maxVisualLen ?? 18));
  const strategy: CascadeSplitStrategy = opts.strategy ?? 'syntax';
  const shortSentenceLimit = Math.max(10, Math.min(18, clampedMax - 1.5));

  // 短句本身就是一次完美眼跳，整句呈现最干脆
  if (visualLength(text) <= shortSentenceLimit) {
    return [{ text, start: 0, end: text.length, level: 0 }];
  }

  const clauses = splitByClausePunctuation(text, clampedMax);
  const out: BreathLine[] = [];

  for (let cIdx = 0; cIdx < clauses.length; cIdx++) {
    const clause = clauses[cIdx];
    const subParts =
      strategy === 'punctuation'
        ? [{ start: clause.start, end: clause.end, isSubSplit: false }]
        : splitLongClauseBySyntax(text, clause.start, clause.end, clampedMax);

    for (let sIdx = 0; sIdx < subParts.length; sIdx++) {
      const part = subParts[sIdx];
      const partText = text.slice(part.start, part.end);
      if (!partText) continue;

      let level: 0 | 1 | 2;
      if (out.length === 0) {
        level = 0;
      } else if (sIdx > 0 || part.isSubSplit) {
        const prevLevel = out[out.length - 1].level;
        level = prevLevel === 0 ? 1 : 2;
      } else if (CLAUSE_RESET_RE.test(partText)) {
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
