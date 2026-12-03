import type { ChapterCatalogItem } from '../../shared/types';

/**
 * 规范化章节标题（合并多余空白并去除首尾空格）
 */
export function normalizeCatalogTitle(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * 从元素及其内部子元素的 className 列表中解析目录缩进层级（如 readerCatalog_list_item_level_2 -> 2）
 */
export function parseCatalogLevelFromClassNames(classNames: string[]): number {
  for (const cls of classNames) {
    if (!cls) continue;
    const match = cls.match(/level[_-]?(\d+)/i);
    if (match) {
      const parsed = Number(match[1]);
      if (Number.isFinite(parsed) && parsed >= 1) {
        return Math.min(4, Math.max(1, parsed));
      }
    }
  }
  return 1;
}

/**
 * DOM 嵌套父子去重：若某节点的祖先节点也出现在命中集合中，则过滤掉该子节点。
 * 彻底杜绝类似 [class*="Catalog_list_item"] 同时命中 <li> 与其 4 层内部子节点导致的 5 倍重复。
 */
export function dedupeNestedElements<T extends { parentElement: T | null }>(elements: T[]): T[] {
  if (elements.length <= 1) return elements;
  const set = new Set<T>(elements);
  return elements.filter((el) => {
    let cur = el.parentElement;
    while (cur) {
      if (set.has(cur)) return false;
      cur = cur.parentElement;
    }
    return true;
  });
}

function getElementClassString(el: Element): string {
  return typeof el.className === 'string' ? el.className : el.getAttribute('class') || '';
}

/**
 * 精准查找微信读书原生目录的顶层章节 DOM 节点（绝不包含内部嵌套子节点与自身浮层节点）
 */
export function queryCatalogDomItems(doc: Document): HTMLElement[] {
  const isExternal = (el: HTMLElement) => el.closest('#weread-flow-shadow-host') === null;

  // 1. 优先精确选择器（只匹配顶层目录条目，不误选内部 BEM 子元素）
  const exactNodes = Array.from(
    doc.querySelectorAll<HTMLElement>(
      'li.readerCatalog_list_item, .readerCatalog_list > li, .readerCatalog_list_item, .chapterItem'
    )
  ).filter(isExternal);

  if (exactNodes.length > 0) {
    return dedupeNestedElements(exactNodes);
  }

  // 2. 改版兜底：模糊匹配后强制做父子嵌套去重，只保留最外层条目容器
  const fallbackNodes = Array.from(
    doc.querySelectorAll<HTMLElement>('[class*="Catalog_list_item"]')
  ).filter(isExternal);

  return dedupeNestedElements(fallbackNodes);
}

/**
 * 从单个顶层目录条目节点提取干净标题
 */
export function extractCatalogItemTitle(el: HTMLElement): string {
  const titleNode = el.querySelector<HTMLElement>(
    '.readerCatalog_list_item_title_text, .readerCatalog_list_item_title, .chapterItem_text'
  );
  return normalizeCatalogTitle(titleNode?.textContent || el.textContent || '');
}

/**
 * 从单个顶层目录条目节点（含其内部 *_inner / *_level_2 子节点）提取目录缩进层级
 */
export function extractCatalogItemLevel(el: HTMLElement): number {
  const classNames: string[] = [getElementClassString(el)];
  const levelChildren = el.querySelectorAll('[class*="level"]');
  for (const child of Array.from(levelChildren)) {
    classNames.push(getElementClassString(child));
  }
  return parseCatalogLevelFromClassNames(classNames);
}

/**
 * 从微信读书原生目录 DOM 提取无重复、带正确缩进层级的全书章节列表
 */
export function extractCatalogFromDom(doc: Document): ChapterCatalogItem[] {
  const domItems = queryCatalogDomItems(doc);
  const out: ChapterCatalogItem[] = [];
  for (const el of domItems) {
    const title = extractCatalogItemTitle(el);
    if (!title) continue;
    const seq = out.length + 1;
    out.push({
      chapterUid: seq,
      chapterIdx: seq,
      title,
      level: extractCatalogItemLevel(el),
    });
  }
  return out;
}

/**
 * 按目录项精准定位原生目录中的对应顶层条目（同名章节优先匹配相同序号）
 */
export function findMatchingCatalogDomItem(
  doc: Document,
  item: ChapterCatalogItem
): HTMLElement | null {
  const nodes = queryCatalogDomItems(doc);
  if (nodes.length === 0) return null;
  const targetTitle = normalizeCatalogTitle(item.title);
  if (!targetTitle) return null;

  // 若序号对应位置标题刚好吻合，优先命中（兼容全书存在多个同名“序/前言”的情况）
  const idx = item.chapterIdx;
  const byIdx = typeof idx === 'number' && idx >= 1 ? nodes[idx - 1] : undefined;
  if (byIdx && extractCatalogItemTitle(byIdx) === targetTitle) {
    return byIdx;
  }

  return (
    nodes.find((el) => extractCatalogItemTitle(el) === targetTitle) ||
    nodes.find((el) => {
      const t = extractCatalogItemTitle(el);
      return t.length >= 2 && (t.includes(targetTitle) || targetTitle.includes(t));
    }) ||
    null
  );
}
