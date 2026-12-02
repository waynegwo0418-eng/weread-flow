import type {
  BookReviewNote,
  PopularHighlight,
  UnderlineStyle,
  UserBookmark,
} from '../../shared/types';

const LOCAL_BOOKMARKS_KEY = 'weread_flow_local_bookmarks_v1';
const LOCAL_REVIEWS_KEY = 'weread_flow_local_reviews_v1';

export interface ChapterNotesState {
  bookmarks: UserBookmark[];
  popularHighlights: PopularHighlight[];
  reviews: BookReviewNote[];
}

function mapWeReadStyle(code: unknown): UnderlineStyle {
  if (code === 1) return 'wave';
  if (code === 2) return 'line';
  return 'marker';
}

/**
 * 解析微信读书 /web/book/bookmarklist 返回数据
 */
export function parseWeReadBookmarks(raw: any, bookId: string, chapterKey: string): UserBookmark[] {
  const list = raw?.updated || raw?.bookmarks || raw?.data?.updated || [];
  if (!Array.isArray(list)) return [];
  const out: UserBookmark[] = [];
  for (const item of list) {
    const text = String(item?.markText || item?.abstract || '').trim();
    if (!text) continue;
    out.push({
      id: String(item.bookmarkId || `wr-bm-${text.slice(0, 16)}`),
      bookId: String(item.bookId || bookId),
      chapterUid: item.chapterUid !== undefined ? Number(item.chapterUid) : null,
      chapterKey,
      text,
      style: mapWeReadStyle(item.style),
      createdAt: Number(item.createTime ? item.createTime * 1000 : Date.now()),
      syncedToWeRead: true,
      source: 'weread',
    });
  }
  return out;
}

/**
 * 解析微信读书 /web/book/bestbookmarks 返回的书友热门划线
 */
export function parseWeReadBestBookmarks(raw: any): PopularHighlight[] {
  const list = raw?.items || raw?.bestBookMarks?.items || raw?.data?.items || [];
  if (!Array.isArray(list)) return [];
  const out: PopularHighlight[] = [];
  for (const item of list) {
    const text = String(item?.markText || '').trim();
    if (text.length < 4) continue;
    out.push({
      id: String(item.bookmarkId || `wr-pop-${out.length}`),
      chapterUid: item.chapterUid !== undefined ? Number(item.chapterUid) : null,
      text,
      count: Number(item.totalCount || item.count || 1),
    });
  }
  return out;
}

/**
 * 解析微信读书 /web/review/list 返回的想法与书评
 */
export function parseWeReadReviews(raw: any, bookId: string, chapterKey: string): BookReviewNote[] {
  const list = raw?.reviews || raw?.data?.reviews || [];
  if (!Array.isArray(list)) return [];
  const out: BookReviewNote[] = [];
  for (const entry of list) {
    const r = entry?.review || entry;
    const content = String(r?.content || '').trim();
    const abstract = String(r?.abstract || '').trim();
    if (!content && !abstract) continue;
    out.push({
      id: String(r.reviewId || entry.reviewId || `wr-rev-${out.length}`),
      bookId: String(r.bookId || bookId),
      chapterUid: r.chapterUid !== undefined ? Number(r.chapterUid) : null,
      chapterKey,
      abstract,
      content,
      authorName: String(r?.author?.name || '我的想法'),
      isMine: true,
      createdAt: Number(r.createTime ? r.createTime * 1000 : Date.now()),
      syncedToWeRead: true,
    });
  }
  return out;
}

export async function loadLocalBookmarks(scopeKey: string): Promise<UserBookmark[]> {
  try {
    const res = await chrome.storage.local.get(LOCAL_BOOKMARKS_KEY);
    const map = (res[LOCAL_BOOKMARKS_KEY] as Record<string, UserBookmark[]> | undefined) ?? {};
    return map[scopeKey] ?? [];
  } catch {
    return [];
  }
}

export async function saveLocalBookmark(scopeKey: string, bookmark: UserBookmark): Promise<UserBookmark[]> {
  const existing = await loadLocalBookmarks(scopeKey);
  const filtered = existing.filter((b) => b.id !== bookmark.id && b.text !== bookmark.text);
  const next = [bookmark, ...filtered].slice(0, 300);
  try {
    const res = await chrome.storage.local.get(LOCAL_BOOKMARKS_KEY);
    const map = (res[LOCAL_BOOKMARKS_KEY] as Record<string, UserBookmark[]> | undefined) ?? {};
    map[scopeKey] = next;
    await chrome.storage.local.set({ [LOCAL_BOOKMARKS_KEY]: map });
  } catch {
    // ignore
  }
  return next;
}

export async function removeLocalBookmark(scopeKey: string, bookmarkId: string): Promise<UserBookmark[]> {
  const existing = await loadLocalBookmarks(scopeKey);
  const next = existing.filter((b) => b.id !== bookmarkId);
  try {
    const res = await chrome.storage.local.get(LOCAL_BOOKMARKS_KEY);
    const map = (res[LOCAL_BOOKMARKS_KEY] as Record<string, UserBookmark[]> | undefined) ?? {};
    map[scopeKey] = next;
    await chrome.storage.local.set({ [LOCAL_BOOKMARKS_KEY]: map });
  } catch {
    // ignore
  }
  return next;
}

export async function loadLocalReviews(scopeKey: string): Promise<BookReviewNote[]> {
  try {
    const res = await chrome.storage.local.get(LOCAL_REVIEWS_KEY);
    const map = (res[LOCAL_REVIEWS_KEY] as Record<string, BookReviewNote[]> | undefined) ?? {};
    return map[scopeKey] ?? [];
  } catch {
    return [];
  }
}

export async function saveLocalReview(scopeKey: string, note: BookReviewNote): Promise<BookReviewNote[]> {
  const existing = await loadLocalReviews(scopeKey);
  const next = [note, ...existing.filter((n) => n.id !== note.id)].slice(0, 200);
  try {
    const res = await chrome.storage.local.get(LOCAL_REVIEWS_KEY);
    const map = (res[LOCAL_REVIEWS_KEY] as Record<string, BookReviewNote[]> | undefined) ?? {};
    map[scopeKey] = next;
    await chrome.storage.local.set({ [LOCAL_REVIEWS_KEY]: map });
  } catch {
    // ignore
  }
  return next;
}

/**
 * 将长划线/想法文本与单个句子进行稳健子串匹配（支持跨句长划线自动映射到句内重叠部分）
 */
export function findOverlapRangeInSentence(
  sentence: string,
  targetPhrase: string
): { start: number; end: number } | null {
  const s = sentence.trim();
  const t = targetPhrase.trim();
  if (!s || t.length < 2) return null;

  // 1. 划线在句子内部
  const direct = s.indexOf(t);
  if (direct !== -1) {
    return { start: direct, end: direct + t.length };
  }

  // 2. 划线跨了多个句子，且当前句完整落在划线内部
  if (t.length > s.length && t.includes(s) && s.length >= 6) {
    return { start: 0, end: s.length };
  }

  // 3. 前缀/后缀部分重叠（例如划线从本句后半句开始延续到下一句）
  const probeLen = Math.min(8, Math.floor(Math.min(s.length, t.length) * 0.6));
  if (probeLen >= 4) {
    const head = t.slice(0, probeLen);
    const headIdx = s.indexOf(head);
    if (headIdx !== -1) {
      return { start: headIdx, end: s.length };
    }
    const tail = t.slice(-probeLen);
    const tailIdx = s.indexOf(tail);
    if (tailIdx !== -1) {
      return { start: 0, end: tailIdx + tail.length };
    }
  }

  return null;
}
