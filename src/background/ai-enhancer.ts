import type {
  AIConfig,
  BookGenre,
  ChapterCompanionData,
  ResolvedGenre,
} from '../shared/types';

const DB_NAME = 'weread_flow_companion_v4';
const STORE_NAME = 'chapter_companion';
const LLM_TIMEOUT_MS = 30_000;

let cacheDbPromise: Promise<IDBDatabase> | null = null;

function openCacheDb(): Promise<IDBDatabase> {
  if (cacheDbPromise) return cacheDbPromise;
  cacheDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'cacheKey' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        cacheDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cacheDbPromise = null;
      reject(req.error);
    };
  });
  return cacheDbPromise;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs = LLM_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`AI 接口响应超时（${Math.round(timeoutMs / 1000)} 秒），请检查网络或更换模型`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function getCache<T>(cacheKey: string): Promise<T | null> {
  try {
    const db = await openCacheDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(cacheKey);
      req.onsuccess = () => resolve((req.result?.value as T) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function setCache<T>(cacheKey: string, value: T): Promise<void> {
  try {
    const db = await openCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put({ cacheKey, value, updatedAt: Date.now() });
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

function buildCompanionSystemPrompt(requestedGenre: BookGenre): string {
  const genreRule =
    requestedGenre === 'auto'
      ? '先根据书名与正文自动判断最贴合的题材 genre（只能是 "fiction" / "nonfiction" / "history" 之一），并严格采用对应题材的伴读口吻。'
      : `请严格按指定题材 "${requestedGenre}" 的伴读口吻输出，genre 字段固定为 "${requestedGenre}"。`;

  return `你是一位极懂书、有品味、克制温柔的中文名师伴读编辑。你的任务是把当前章节打造成一份“精装点评本”，让读者读得轻松、秒懂潜台词与脉络、绝不迷路。

${genreRule}

【分题材伴读指南】
1. 若为小说/文学（"fiction"）：
   - summary：一句话剧透本章核心剧情与人物冲突（22~42字，不要说教）。
   - landmarks：3~5 个剧情推进路标（unitId 对应转折起点，label 为 6~12 字小标题）。
   - marginNotes（书边眉批）：像金圣叹或懂书挚友在书页空白处写的铅笔旁批！每隔 2~4 个微段挑最值得点拨处写 1 条（整章约 5~10 条，绝不刷屏）。tag 用 2~4 字如 "潜台词" / "人物性格" / "情绪转折" / "伏笔" / "神来之笔"；note 为 12~26 字精准点破人物心理、伏笔或反差。
   - glossary（人物/背景词典）：提炼本章 4~9 个关键人名、地名或特色物件（term 必须是原文准确出现的词），role 写极短身份（如"绿山墙女主人"），brief 用 14~32 字说明人物关系或背景。

2. 若为社科/商业/心理/哲学（"nonfiction"）：
   - summary：一句话点透本章最核心的观点或解决的问题（22~42字）。
   - landmarks：3~5 个论证步骤路标。
   - marginNotes（逻辑眉批）：每隔 2~4 个微段写 1 条，直接帮读者“翻译本段逻辑”。tag 用 "核心结论" / "反常识" / "举反例" / "底层原因" / "实用启发"；note 用 12~26 字一针见血点出主干。
   - glossary（核心概念词典）：提炼 4~9 个关键术语/理论/学者名，用大白话写清 brief。

3. 若为历史/传记/纪实（"history"）：
   - summary：一句话概括本章核心历史事件与转折（22~42字）。
   - landmarks：3~5 个时间线/事件节点路标。
   - marginNotes（史观眉批）：点破人物立场、利益博弈与因果转折。tag 用 "关键转折" / "人物立场" / "时代背景" / "因果"。
   - glossary（历史人物/地名/官职词典）：提炼 4~9 个专名并简明释义。

【严格输出格式】
仅返回纯 JSON 对象，绝不要包含 Markdown 代码块或任何额外解释：
{
  "genre": "fiction",
  "summary": "……",
  "landmarks": [{"unitId": 0, "label": "……"}],
  "marginNotes": [{"unitId": 2, "tag": "潜台词", "note": "……"}],
  "glossary": [{"term": "玛丽拉", "role": "绿山墙女主人", "brief": "……"}]
}`;
}

const EXPLAIN_PROMPT = `你是温柔、极简的中文阅读伴读助手。请把用户选中的句子或概念，用一句极其通俗易懂的大白话讲明白（20~55字以内）。直接输出纯文本，不要开场白。`;

function extractJsonObject<T>(raw: string): T | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?/i, '')
    .replace(/```$/i, '')
    .trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

async function callLLM(
  ai: AIConfig,
  systemPrompt: string,
  userPrompt: string,
  expectJson = true
): Promise<string> {
  const apiKey = ai.apiKey.trim();
  const baseUrl = ai.baseUrl.trim().replace(/\/+$/, '');
  const model = ai.model.trim();
  if (!model) throw new Error('请先填写模型名称');

  if (ai.provider === 'gemini') {
    if (!apiKey) throw new Error('请填写 Gemini API Key');
    const endpoint = `${baseUrl || 'https://generativelanguage.googleapis.com'}/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.3,
          ...(expectJson ? { responseMimeType: 'application/json' } : {}),
        },
      }),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Gemini 请求失败 (${res.status}): ${errText.slice(0, 120)}`);
    }
    const data = await res.json();
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || (expectJson ? '{}' : '');
  }

  const endpoint = baseUrl.endsWith('/chat/completions')
    ? baseUrl
    : `${baseUrl}/chat/completions`;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchWithTimeout(endpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model,
      temperature: 0.3,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`AI 接口请求失败 (${res.status}): ${errText.slice(0, 120)}`);
  }
  const data = await res.json();
  return data?.choices?.[0]?.message?.content || (expectJson ? '{}' : '');
}

function normalizeCompanionPayload(
  raw: Partial<ChapterCompanionData> | null,
  fallbackGenre: BookGenre,
  validUnitIds: Set<number>,
  unitTextMap: Map<number, string>
): ChapterCompanionData {
  const resolved: ResolvedGenre =
    raw?.genre === 'fiction' || raw?.genre === 'nonfiction' || raw?.genre === 'history'
      ? raw.genre
      : fallbackGenre === 'auto'
      ? 'nonfiction'
      : fallbackGenre;

  const firstId = Array.from(validUnitIds)[0] ?? 0;
  const pickAnchor = (id: number) => {
    const t = unitTextMap.get(id)?.trim() || '';
    return t ? t.slice(0, 14) : undefined;
  };

  const landmarks = Array.isArray(raw?.landmarks)
    ? raw!.landmarks
        .filter((l) => l && typeof l.label === 'string' && l.label.trim().length > 0)
        .map((l) => {
          const uid = validUnitIds.has(Number(l.unitId)) ? Number(l.unitId) : firstId;
          return {
            unitId: uid,
            label: l.label.trim().slice(0, 18),
            anchor: pickAnchor(uid),
          };
        })
        .slice(0, 6)
    : [];

  const seenNoteUnits = new Set<number>();
  const marginNotes = Array.isArray(raw?.marginNotes)
    ? raw!.marginNotes
        .filter((m) => m && typeof m.note === 'string' && m.note.trim().length > 0)
        .map((m) => {
          const uid = Number(m.unitId);
          return {
            unitId: uid,
            tag: String(m.tag || '眉批').trim().slice(0, 6),
            note: m.note.trim().slice(0, 44),
            anchor: pickAnchor(uid),
          };
        })
        .filter((m) => {
          if (!validUnitIds.has(m.unitId) || seenNoteUnits.has(m.unitId)) return false;
          seenNoteUnits.add(m.unitId);
          return true;
        })
        .slice(0, 14)
    : [];

  const seenTerms = new Set<string>();
  const glossary = Array.isArray(raw?.glossary)
    ? raw!.glossary
        .filter(
          (g) =>
            g &&
            typeof g.term === 'string' &&
            g.term.trim().length >= 2 &&
            typeof g.brief === 'string' &&
            g.brief.trim().length > 0
        )
        .map((g) => ({
          term: g.term.trim().slice(0, 14),
          role: String(g.role || '').trim().slice(0, 14),
          brief: g.brief.trim().slice(0, 60),
        }))
        .filter((g) => {
          if (seenTerms.has(g.term)) return false;
          seenTerms.add(g.term);
          return true;
        })
        .slice(0, 12)
    : [];

  return {
    genre: resolved,
    summary: String(raw?.summary || '').trim().slice(0, 80),
    landmarks,
    marginNotes,
    glossary,
  };
}

/**
 * 方案 1 + 2 + 3 统一生成接口：
 * 单次紧凑请求生成「15 秒导读地图 + 书边眉批 + 分题材人物/概念词典」，自动写入 IndexedDB 缓存
 */
export async function generateChapterCompanion(params: {
  chapterKey: string;
  bookTitle: string;
  chapterTitle: string;
  genre: BookGenre;
  units: Array<{ id: number; text: string }>;
  ai: AIConfig;
  forceRefresh?: boolean;
}): Promise<{ data: ChapterCompanionData; fromCache: boolean }> {
  const { chapterKey, bookTitle, chapterTitle, genre, units, ai, forceRefresh } = params;
  // 按章节本身缓存（不绑定重排模式和单元数），切换意群呼吸/编辑微段/原书段落时 0 延迟零扣费秒复用
  const cacheKey = `companion4_v2::${chapterKey}::${genre}::${ai.provider}::${ai.model}`;

  if (!forceRefresh) {
    const cached = await getCache<ChapterCompanionData>(cacheKey);
    if (cached && (cached.summary || cached.marginNotes.length > 0)) {
      return { data: cached, fromCache: true };
    }
  }

  // 控制输入体积（最多取约 4800 字覆盖整章首中尾），既完整理解章节又保持秒级响应
  const maxChars = 4800;
  let totalChars = 0;
  const selectedUnits: Array<{ id: number; text: string }> = [];
  const step = units.length > 90 ? Math.ceil(units.length / 75) : 1;

  for (let i = 0; i < units.length; i += step) {
    const u = units[i];
    if (totalChars + u.text.length > maxChars && selectedUnits.length >= 8) break;
    selectedUnits.push(u);
    totalChars += u.text.length;
  }

  const validIds = new Set(units.map((u) => u.id));
  const unitTextMap = new Map(units.map((u) => [u.id, u.text]));
  const bodyLines = selectedUnits.map((u) => `[${u.id}] ${u.text}`).join('\n');
  const userPrompt = `书名：《${bookTitle}》\n章节：${chapterTitle}\n\n带编号微段正文如下：\n${bodyLines}`;

  const raw = await callLLM(ai, buildCompanionSystemPrompt(genre), userPrompt, true);
  const parsed = extractJsonObject<Partial<ChapterCompanionData>>(raw);
  const normalized = normalizeCompanionPayload(parsed, genre, validIds, unitTextMap);

  if (normalized.summary || normalized.marginNotes.length > 0 || normalized.glossary.length > 0) {
    await setCache(cacheKey, normalized);
  }

  return { data: normalized, fromCache: false };
}

export async function explainTextOnDemand(
  text: string,
  context: string | undefined,
  ai: AIConfig
): Promise<{ explanation: string; fromCache: boolean }> {
  const clean = text.trim();
  const cacheKey = `explain4::${ai.provider}::${ai.model}::${clean}`;
  const cached = await getCache<string>(cacheKey);
  if (cached) return { explanation: cached, fromCache: true };

  const prompt = context
    ? `上下文参考：${context.slice(0, 180)}\n\n请用一句通俗大白话讲明白：\n${clean}`
    : `请用一句通俗大白话讲明白：\n${clean}`;

  const raw = await callLLM(ai, EXPLAIN_PROMPT, prompt, false);
  const explanation = raw.trim().replace(/^["“]|["”]$/g, '');
  if (explanation) await setCache(cacheKey, explanation);
  return { explanation: explanation || '暂时无法提炼更简短的解释。', fromCache: false };
}

export async function testAIConnection(ai: AIConfig): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await explainTextOnDemand(
      '玛丽拉嘴上训斥安妮爱慕虚荣，暗地里却为她缝好了三件新裙子。',
      undefined,
      ai
    );
    return { ok: true, message: `连接成功！试读响应：“${res.explanation.slice(0, 38)}”` };
  } catch (err) {
    return { ok: false, message: err instanceof Error ? err.message : String(err) };
  }
}
