import type { ExtractedBlock } from '../../shared/types';
import {
  extractLeadingClosingPunct,
  isOrphanPunctuationBlock,
  normalizeChineseText,
} from '../nlp/punct-utils';

const CONTENT_SELECTORS = [
  '.renderTargetContent',
  '.readerChapterContent',
  '.wr_readerText',
  '.app_content .readerChapterContent_container',
  '[class*="renderTargetContent"]',
];

const IGNORE_SELECTORS = [
  '.readerFooter',
  '.readerTopBar',
  '.readerControls',
  '.readerCatalog',
  'button',
  'script',
  'style',
  'noscript',
  '[aria-hidden="true"]',
];

function isIgnoredElement(el: Element): boolean {
  return IGNORE_SELECTORS.some((sel) => el.matches(sel) || el.closest(sel) !== null);
}

function countMeaningfulChars(blocks: ExtractedBlock[]): number {
  return blocks.reduce((sum, b) => {
    if (!b.text) return sum;
    const clean = b.text.replace(/\s+/g, '');
    return sum + clean.length;
  }, 0);
}

/**
 * 尝试从微信读书网页版 DOM 中直接提取结构化段落、标题和插图。
 * 若该书籍采用 Canvas 渲染（DOM 中无有效正文文本），则返回 null 交由 Canvas 引擎接管。
 */
export function extractBlocksFromDom(doc: Document = document): ExtractedBlock[] | null {
  let root: Element | null = null;
  for (const sel of CONTENT_SELECTORS) {
    const el = doc.querySelector(sel);
    if (el) {
      root = el;
      break;
    }
  }
  if (!root) return null;

  // 若容器内核心为多个 canvas 且几乎没有普通文本标签，直接交由 Canvas 引擎
  const canvases = root.querySelectorAll('canvas');
  const rawTextLen = (root.textContent || '').replace(/\s+/g, '').length;
  if (canvases.length > 0 && rawTextLen < 40) {
    return null;
  }

  const blocks: ExtractedBlock[] = [];
  const blockNodes = root.querySelectorAll('h1, h2, h3, h4, p, div[class*="paragraph"], img');
  const seenTexts = new Set<string>();

  if (blockNodes.length > 0) {
    blockNodes.forEach((node) => {
      if (isIgnoredElement(node)) return;
      // 跳过嵌套在更外层已处理块中的子元素
      if (node.tagName === 'IMG') {
        const src = (node as HTMLImageElement).currentSrc || (node as HTMLImageElement).src;
        if (src && !src.startsWith('data:image/gif;base64,R0lGOD')) {
          blocks.push({ type: 'image', imageSrc: src });
        }
        return;
      }

      // 避免同时抓取父 div 和子 p
      if (node.tagName === 'DIV' && node.querySelector('p, h1, h2, h3, h4')) return;

      let text = normalizeChineseText(node.textContent || '');
      if (!text) return;

      // 孤立标点节点强制回粘到上一段末尾，绝不另起新段
      if (isOrphanPunctuationBlock(text)) {
        if (blocks.length > 0 && blocks[blocks.length - 1].text) {
          blocks[blocks.length - 1].text += text;
        }
        return;
      }

      const leadPunct = extractLeadingClosingPunct(text);
      if (leadPunct && blocks.length > 0 && blocks[blocks.length - 1].text) {
        blocks[blocks.length - 1].text += leadPunct;
        text = text.slice(leadPunct.length).trim();
        if (!text) return;
      }

      if (text.length < 2) return;
      const dedupKey = `${node.tagName}:${text}`;
      if (seenTexts.has(dedupKey)) return;
      seenTexts.add(dedupKey);

      if (/^H[1-4]$/.test(node.tagName)) {
        blocks.push({ type: 'heading', text, level: Number(node.tagName[1]) });
      } else {
        blocks.push({ type: 'paragraph', text });
      }
    });
  } else {
    // 兜底：按行切分纯文本节点
    const raw = (root.textContent || '').trim();
    const lines = raw
      .split(/\n+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const line of lines) {
      blocks.push({ type: 'paragraph', text: line });
    }
  }

  return countMeaningfulChars(blocks) >= 30 ? blocks : null;
}
