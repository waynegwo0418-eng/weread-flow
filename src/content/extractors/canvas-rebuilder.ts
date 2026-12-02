import type { CanvasGlyphRecord, ExtractedBlock } from '../../shared/types';
import {
  extractLeadingClosingPunct,
  isOrphanPunctuationBlock,
  isPunctuationOnlyGlyph,
  stripInvisibleChars,
} from '../nlp/punct-utils';

interface VisualLine {
  y: number;
  minX: number;
  maxX: number;
  fontSize: number;
  text: string;
}

const TERMINAL_PUNCT = /[。．｡！？!?:：”’」』"'＂＇〞〟…)]$/;
const LATIN_OR_DIGIT_END = /[A-Za-z0-9]$/;
const LATIN_OR_DIGIT_START = /^[A-Za-z0-9]/;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function joinSegments(parts: Array<{ text: string; x: number; fontSize: number }>): string {
  if (parts.length === 0) return '';
  let out = '';
  let prevEndX = -Infinity;
  let prevText = '';

  for (const part of parts) {
    // 跳过重复叠印字形（部分字体加粗会同坐标重绘）
    if (prevText === part.text && Math.abs(part.x - prevEndX + part.fontSize) < 2) {
      continue;
    }
    const gap = part.x - prevEndX;
    if (
      out.length > 0 &&
      gap > part.fontSize * 0.45 &&
      LATIN_OR_DIGIT_END.test(out) &&
      LATIN_OR_DIGIT_START.test(part.text)
    ) {
      out += ' ';
    }
    out += part.text;
    const estWidth = part.text.length * part.fontSize * (LATIN_OR_DIGIT_START.test(part.text) ? 0.55 : 0.95);
    prevEndX = part.x + estWidth;
    prevText = part.text;
  }
  return out.trim();
}

/**
 * 检测单张宽画布是否为双栏排版（微信读书左右翻页双栏模式常将左右两页绘于同一宽 Canvas）。
 * 若画布中央存在明显空白带，将字符按左栏 -> 右栏切分。
 */
export function splitColumnsIfDoubleColumn(glyphs: CanvasGlyphRecord[]): CanvasGlyphRecord[][] {
  if (glyphs.length < 20) return [glyphs];
  const canvasWidth = glyphs[0].canvasWidth;
  if (!canvasWidth || canvasWidth < 720) return [glyphs];

  const midLeft = canvasWidth * 0.44;
  const midRight = canvasWidth * 0.56;
  const leftSide = glyphs.filter((g) => g.x < midLeft);
  const rightSide = glyphs.filter((g) => g.x > midRight);
  const middleBand = glyphs.filter((g) => g.x >= midLeft && g.x <= midRight);

  // 左右两栏均有较多文字且中缝几乎无字符 -> 判定为双栏
  if (leftSide.length >= 12 && rightSide.length >= 12 && middleBand.length <= Math.max(2, glyphs.length * 0.015)) {
    return [leftSide, rightSide];
  }
  return [glyphs];
}

function rebuildSingleColumn(glyphs: CanvasGlyphRecord[]): ExtractedBlock[] {
  if (glyphs.length === 0) return [];

  const canvasHeight = glyphs[0].canvasHeight || 1000;
  const bodyFontSize = median(glyphs.map((g) => g.fontSize)) || 16;

  // 过滤极顶部/极底部的页眉页脚小字，并清洗不可见零宽字符
  const filtered = glyphs
    .map((g) => ({ ...g, text: stripInvisibleChars(g.text) }))
    .filter((g) => {
      if (!g.text.trim()) return false;
      const isTiny = g.fontSize < bodyFontSize * 0.85;
      const isEdge = g.y < 32 || g.y > canvasHeight - 26;
      return !(isTiny && isEdge);
    });

  if (filtered.length === 0) return [];

  // 1. 两阶段视觉行聚类：
  // 阶段 A：先仅用非纯标点文字定稳每一行的真实基线 Y，防止基线偏高/偏低的引号/标点抢先建错行
  const textGlyphs: CanvasGlyphRecord[] = [];
  const punctGlyphs: CanvasGlyphRecord[] = [];
  for (const g of filtered) {
    if (isPunctuationOnlyGlyph(g.text)) {
      punctGlyphs.push(g);
    } else {
      textGlyphs.push(g);
    }
  }

  textGlyphs.sort((a, b) => a.y - b.y || a.x - b.x);
  const rawLines: CanvasGlyphRecord[][] = [];

  for (const glyph of textGlyphs) {
    const lastLine = rawLines[rawLines.length - 1];
    if (!lastLine) {
      rawLines.push([glyph]);
      continue;
    }
    const baseFont = Math.max(glyph.fontSize, lastLine[0].fontSize, bodyFontSize);
    const tol = Math.max(5, baseFont * 0.48);
    if (Math.abs(glyph.y - lastLine[0].y) <= tol) {
      lastLine.push(glyph);
    } else {
      rawLines.push([glyph]);
    }
  }

  // 阶段 B：基于每行原始文字的稳定基线 Y（绝不受已加入标点漂移），把标点/引号归入最近真实文字行
  const lineBaseYs = rawLines.map(
    (line) => line.reduce((s, g) => s + g.y, 0) / line.length
  );

  for (const pGlyph of punctGlyphs) {
    let bestIdx = -1;
    let bestDist = Infinity;

    for (let li = 0; li < rawLines.length; li++) {
      const baseFont = Math.max(pGlyph.fontSize, rawLines[li][0].fontSize, bodyFontSize);
      const tol = Math.max(10, baseFont * 0.92);
      const dist = Math.abs(pGlyph.y - lineBaseYs[li]);
      if (dist <= tol && dist < bestDist) {
        bestDist = dist;
        bestIdx = li;
      }
    }

    if (bestIdx !== -1) {
      rawLines[bestIdx].push(pGlyph);
    } else {
      rawLines.push([pGlyph]);
      lineBaseYs.push(pGlyph.y);
    }
  }

  // 重新按行平均 Y 从上到下排序
  rawLines.sort(
    (a, b) =>
      a.reduce((s, g) => s + g.y, 0) / a.length - b.reduce((s, g) => s + g.y, 0) / b.length
  );

  // 2. 每行内按 X 轴从左到右排序并还原行文本
  const lines: VisualLine[] = [];
  for (const row of rawLines) {
    row.sort((a, b) => a.x - b.x);
    const text = joinSegments(row);
    if (!text) continue;
    const avgY = row.reduce((acc, g) => acc + g.y, 0) / row.length;
    const lineFontSize = median(row.map((g) => g.fontSize)) || bodyFontSize;
    const minX = row[0].x;
    const last = row[row.length - 1];
    const maxX = last.x + last.text.length * last.fontSize * 0.9;
    lines.push({ y: avgY, minX, maxX, fontSize: lineFontSize, text });
  }

  if (lines.length === 0) return [];

  // 3. 统计基准行距与左右边界
  const gaps: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const d = lines[i].y - lines[i - 1].y;
    if (d > bodyFontSize * 0.6 && d < bodyFontSize * 4.5) {
      gaps.push(d);
    }
  }
  const baseLineGap = median(gaps) || bodyFontSize * 1.65;
  const colMinX = Math.min(...lines.map((l) => l.minX));
  const colMaxX = Math.max(...lines.map((l) => l.maxX));

  // 4. 合并行 -> 段落 / 标题块
  const blocks: ExtractedBlock[] = [];
  let currentPara = '';
  let lastMergedLine: VisualLine | null = null;

  const flushPara = () => {
    const trimmed = currentPara.trim();
    if (trimmed) {
      blocks.push({ type: 'paragraph', text: trimmed });
    }
    currentPara = '';
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    // 孤立标点行（无论何种 Unicode 引号/句号变体）绝不另起新段或变标题，强制回粘到当前段尾
    if (isOrphanPunctuationBlock(line.text)) {
      const p = stripInvisibleChars(line.text).trim();
      if (p) {
        if (currentPara) {
          currentPara += p;
        } else if (blocks.length > 0 && blocks[blocks.length - 1].text) {
          blocks[blocks.length - 1].text += p;
        }
      }
      continue;
    }

    const isHeading = line.fontSize >= bodyFontSize * 1.18 && line.text.length <= 45;

    if (isHeading) {
      flushPara();
      blocks.push({ type: 'heading', text: line.text, level: 2 });
      lastMergedLine = line;
      continue;
    }

    // 若本行以闭合引号/句号开头（如 `”下一句…`），先把开头的闭合标点粘回上一段
    let lineText = stripInvisibleChars(line.text).trim();
    const leadPunct = extractLeadingClosingPunct(lineText);
    if (leadPunct) {
      if (currentPara) {
        currentPara += leadPunct;
      } else if (blocks.length > 0 && blocks[blocks.length - 1].text) {
        blocks[blocks.length - 1].text += leadPunct;
      }
      lineText = lineText.slice(leadPunct.length).trim();
      if (!lineText) continue;
    }

    if (currentPara === '') {
      currentPara = lineText;
      lastMergedLine = line;
      continue;
    }

    const prev = lastMergedLine || lines[i - 1];
    const verticalGap = line.y - prev.y;
    const hasBigGap = verticalGap > baseLineGap * 1.32;
    const hasIndent = line.minX - colMinX >= bodyFontSize * 1.35;
    const prevEndedShort =
      colMaxX - prev.maxX >= bodyFontSize * 2.2 && TERMINAL_PUNCT.test(prev.text);

    if (hasBigGap || hasIndent || prevEndedShort) {
      flushPara();
      currentPara = lineText;
    } else {
      const needSpace = LATIN_OR_DIGIT_END.test(currentPara) && LATIN_OR_DIGIT_START.test(lineText);
      currentPara += (needSpace ? ' ' : '') + lineText;
    }
    lastMergedLine = line;
  }
  flushPara();

  return blocks;
}

/**
 * 将按画布顺序分组的字形记录重建为自然段落数组
 */
export function rebuildBlocksFromCanvases(
  orderedCanvasGlyphs: CanvasGlyphRecord[][]
): ExtractedBlock[] {
  const allBlocks: ExtractedBlock[] = [];

  for (const canvasGlyphs of orderedCanvasGlyphs) {
    if (canvasGlyphs.length === 0) continue;
    const columns = splitColumnsIfDoubleColumn(canvasGlyphs);
    for (const col of columns) {
      const colBlocks = rebuildSingleColumn(col);
      // 跨画布/跨栏无缝续接：先处理新块开头的孤立闭合标点，再处理未收尾段落续接
      while (
        allBlocks.length > 0 &&
        colBlocks.length > 0 &&
        allBlocks[allBlocks.length - 1].text &&
        colBlocks[0].text &&
        isOrphanPunctuationBlock(colBlocks[0].text!)
      ) {
        allBlocks[allBlocks.length - 1].text =
          (allBlocks[allBlocks.length - 1].text || '') + stripInvisibleChars(colBlocks[0].text!).trim();
        colBlocks.shift();
      }

      if (
        allBlocks.length > 0 &&
        colBlocks.length > 0 &&
        allBlocks[allBlocks.length - 1].type === 'paragraph' &&
        colBlocks[0].type === 'paragraph' &&
        allBlocks[allBlocks.length - 1].text &&
        !TERMINAL_PUNCT.test(allBlocks[allBlocks.length - 1].text!)
      ) {
        allBlocks[allBlocks.length - 1].text =
          allBlocks[allBlocks.length - 1].text! + colBlocks[0].text!;
        allBlocks.push(...colBlocks.slice(1));
      } else {
        allBlocks.push(...colBlocks);
      }
    }
  }

  return allBlocks;
}
