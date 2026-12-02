import type {
  CascadeSplitStrategy,
  ExtractedBlock,
  ProcessedSentence,
  ReflowMode,
} from '../../shared/types';
import { splitSentenceIntoBreathLines } from './breath-cascade';
import { reflowParagraph } from './paragraph-reflow';
import {
  extractLeadingClosingPunct,
  isOrphanPunctuationBlock,
  normalizeChineseText,
  stripInvisibleChars,
} from './punct-utils';

const CLOSING_QUOTES = new Set(['”', '’', '」', '』', '）', ')', '》', '】', '"', "'", '＂', '＇', '〞', '〟', '‟', '﹂', '﹄']);
const OPENING_QUOTES = new Set(['“', '‘', '「', '『', '（', '(', '《', '【', '〝', '﹁', '﹃']);
const EN_ABBREV = /\b(?:Mr|Mrs|Ms|Dr|Prof|St|vs|etc|e\.g|i\.e|No|Fig|Vol|U\.S|U\.K)\.$/i;

export function splitIntoSentences(paragraph: string, splitOnSemicolon = false): string[] {
  const clean = normalizeChineseText(paragraph);
  if (!clean) return [];

  const sentences: string[] = [];
  let buf = '';
  let quoteDepth = 0;
  let bookTitleDepth = 0;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1] || '';

    buf += ch;

    if (ch === '《') bookTitleDepth++;
    if (ch === '》' && bookTitleDepth > 0) bookTitleDepth--;

    if (ch === '“' || ch === '「' || ch === '『') quoteDepth++;
    if ((ch === '”' || ch === '」' || ch === '』') && quoteDepth > 0) quoteDepth--;

    if (bookTitleDepth > 0) continue;
    if (ch === '…' || (ch === '.' && next === '.')) continue;

    const isChineseEnd = ch === '。' || ch === '！' || ch === '？' || (splitOnSemicolon && ch === '；');
    const isEnglishEnd =
      (ch === '.' || ch === '!' || ch === '?') &&
      (next === '' || next === ' ' || CLOSING_QUOTES.has(next)) &&
      !/\d\.$/.test(buf) &&
      !EN_ABBREV.test(buf);

    if (!isChineseEnd && !isEnglishEnd) continue;

    if (next === '!' || next === '?' || next === '！' || next === '？' || next === '。') {
      continue;
    }

    const nextIsQuoteClose = next === '”' || next === '」' || next === '』';
    if (quoteDepth > 0 && !nextIsQuoteClose && buf.length < 48) {
      continue;
    }

    while (i + 1 < clean.length && CLOSING_QUOTES.has(clean[i + 1])) {
      i++;
      const closing = clean[i];
      buf += closing;
      if ((closing === '”' || closing === '」' || closing === '』') && quoteDepth > 0) {
        quoteDepth--;
      }
    }

    const trimmed = buf.trim();
    if (trimmed) sentences.push(trimmed);
    buf = '';
  }

  const tail = buf.trim();
  if (tail) {
    if (
      tail.length <= 2 &&
      [...tail].every((c) => CLOSING_QUOTES.has(c) || OPENING_QUOTES.has(c)) &&
      sentences.length > 0
    ) {
      sentences[sentences.length - 1] += tail;
    } else {
      sentences.push(tail);
    }
  }

  return sentences;
}

export function processBlocksToSentences(
  blocks: ExtractedBlock[],
  options: {
    reflowMode?: ReflowMode;
    splitOnSemicolon: boolean;
    cascadeMaxChars?: number;
    cascadeStrategy?: CascadeSplitStrategy;
  }
): ProcessedSentence[] {
  const mode: ReflowMode = options.reflowMode ?? 'cascade';
  const baseReflowMode: 'editorial' | 'strict' | 'original' = mode === 'cascade' ? 'strict' : mode;

  const rawItems: Array<{
    id: number;
    paraIndex: number;
    isNewParagraph: boolean;
    isDialogue?: boolean;
    softLines?: string[];
    type: 'heading' | 'sentence' | 'image';
    text: string;
    imageSrc?: string;
  }> = [];

  let seq = 0;
  blocks.forEach((block, paraIndex) => {
    if (block.type === 'image' && block.imageSrc) {
      rawItems.push({
        id: seq++,
        paraIndex,
        isNewParagraph: true,
        type: 'image',
        text: '',
        imageSrc: block.imageSrc,
      });
      return;
    }

    if (block.type === 'heading' && block.text) {
      rawItems.push({
        id: seq++,
        paraIndex,
        isNewParagraph: true,
        type: 'heading',
        text: block.text,
      });
      return;
    }

    if (!block.text) return;

    const units = reflowParagraph(block.text, baseReflowMode, options.splitOnSemicolon);
    for (const unit of units) {
      rawItems.push({
        id: seq++,
        paraIndex,
        isNewParagraph: unit.isNewParagraph,
        isDialogue: unit.isDialogue,
        softLines: unit.softLines,
        type: 'sentence',
        text: unit.text,
      });
    }
  });

  // 全链路孤立标点装甲
  const sanitizedItems: typeof rawItems = [];
  for (const rawItem of rawItems) {
    if (rawItem.type === 'image') {
      sanitizedItems.push(rawItem);
      continue;
    }

    const cleanedText = normalizeChineseText(rawItem.text);
    if (!cleanedText) continue;

    const prevTextItem = [...sanitizedItems].reverse().find((it) => it.type !== 'image');

    if (isOrphanPunctuationBlock(cleanedText)) {
      if (prevTextItem) {
        prevTextItem.text += stripInvisibleChars(cleanedText);
      }
      continue;
    }

    const leadPunct = extractLeadingClosingPunct(cleanedText);
    let finalText = cleanedText;
    if (leadPunct && prevTextItem) {
      prevTextItem.text += leadPunct;
      finalText = cleanedText.slice(leadPunct.length).trim();
      if (!finalText) continue;
    }

    sanitizedItems.push({ ...rawItem, text: finalText });
  }

  return sanitizedItems.map((item) => ({
    ...item,
    softLines: mode === 'cascade' ? undefined : item.softLines,
    breathLines:
      mode === 'cascade' && item.type === 'sentence'
        ? splitSentenceIntoBreathLines(item.text, {
            maxVisualLen: options.cascadeMaxChars ?? 18,
            strategy: options.cascadeStrategy ?? 'syntax',
          })
        : undefined,
    glossarySpans: [],
    popularRanges: [],
    userBookmarks: [],
    notes: [],
  }));
}
