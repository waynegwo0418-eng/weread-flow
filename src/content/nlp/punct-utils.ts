/**
 * 通用中文标点与不可见字符清洗工具：
 * 彻底解决 EPUB / 微信读书避头尾禁则插入的零宽字符（\u200B, \u2060, \uFEFF 等）
 * 及各种异体/全角/ASCII 引号导致的“引号前/句号前截断”问题。
 */

// 所有常见不可见控制/零宽/软连字符（JS 的 \s 和 .trim() 不会清理它们！）
const INVISIBLE_CHARS_RE = /[\u200B-\u200F\u2028-\u202F\u2060-\u206F\uFEFF\u00AD\u034F]/g;

// 合法场景分割符（如 `***` `---` `◇◇◇`），不应被当成孤立标点吞并
const SCENE_DIVIDER_RE = /^(?:[*#─═◇◆•·—\-]\s*){3,}$/;

// 所有可能出现在句尾/闭合位置的标点（含 Unicode 全角/异体/ASCII/竖排变体）
export const CLOSING_OR_TERMINAL_CHAR_RE =
  /[”’」』）)》】"'＂＇〞〟‟﹂﹄。．｡！？!?，,、；;：:…]/;

const LEADING_CLOSING_RUN_RE =
  /^([”’」』）)》】"'＂＇〞〟‟﹂﹄。．｡！？!?，,、；;：:…]+)/;

export function stripInvisibleChars(str: string): string {
  return str.replace(INVISIBLE_CHARS_RE, '');
}

export function normalizeChineseText(str: string): string {
  return stripInvisibleChars(str)
    .replace(/\s+/g, ' ')
    .replace(/\s+([。．｡！？!?；;，,、：:”’」』）)》】"'＂＇〞〟‟﹂﹄])/g, '$1')
    .replace(/([“‘「『（(《【〝﹁﹃])\s+/g, '$1')
    .trim();
}

/**
 * 判断一段文本是否为“纯标点/符号字形”（无任何汉字、字母、数字）
 */
export function isPunctuationOnlyGlyph(str: string): boolean {
  const clean = stripInvisibleChars(str).trim();
  if (!clean) return false;
  return !/[\p{L}\p{N}]/u.test(clean);
}

/**
 * 判断一个块是否为“孤立标点块”（如单独落单的 `”`、`"`、`。`、`。”` 等，排除 `***` 场景分隔符）
 */
export function isOrphanPunctuationBlock(str: string): boolean {
  const clean = stripInvisibleChars(str).trim();
  if (!clean) return true;
  if (SCENE_DIVIDER_RE.test(clean)) return false;
  return clean.length <= 6 && !/[\p{L}\p{N}]/u.test(clean);
}

/**
 * 提取块开头误截断的闭合引号/终结标点前缀
 */
export function extractLeadingClosingPunct(str: string): string {
  const clean = stripInvisibleChars(str).trimStart();
  const m = LEADING_CLOSING_RUN_RE.exec(clean);
  return m ? m[1] : '';
}
