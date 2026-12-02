export interface GuaranteedFontOption {
  id: string;
  label: string;
  short: string;
  desc: string;
  family: string;
}

export interface ImportedFontRecord {
  id: string;
  name: string;
  fileName: string;
  createdAt: number;
}

const FONT_DB_NAME = 'weread_flow_custom_fonts_v1';
const FONT_STORE = 'fonts';

/**
 * 100% 真实存在、肉眼风格截然不同的系统标配字体（彻底告别“假检测、点了没反应”）
 */
export const GUARANTEED_FONTS: GuaranteedFontOption[] = [
  {
    id: 'kaiti',
    label: '楷体（温润书卷气）',
    short: '楷体',
    desc: '字形舒展柔和、亲和力极强，最适合长篇名著与散文惬意阅读',
    family: '"LXGW WenKai", "Kaiti SC", "KaiTi", "STKaiti", serif',
  },
  {
    id: 'fangsong',
    label: '仿宋（清雅精装书）',
    short: '仿宋',
    desc: '笔画清秀挺拔，呈现传统精装纸书的典雅呼吸感',
    family: '"FangSong", "STFangsong", "Songti SC", serif',
  },
  {
    id: 'songti',
    label: '宋体（经典印刷体）',
    short: '宋体',
    desc: '横细竖粗、结构严谨，经典纸书印刷体质感',
    family: '"Source Han Serif SC", "Songti SC", "SimSun", serif',
  },
  {
    id: 'yahei',
    label: '无衬线黑体（极简现代）',
    short: '黑体',
    desc: '笔画均匀清晰、在屏幕上辨识度最高，适合社科与效率阅读',
    family: '"PingFang SC", "Microsoft YaHei", sans-serif',
  },
];

let fontDbPromise: Promise<IDBDatabase> | null = null;
const registeredFontIds = new Set<string>();

function openFontDb(): Promise<IDBDatabase> {
  if (fontDbPromise) return fontDbPromise;
  fontDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(FONT_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(FONT_STORE)) {
        db.createObjectStore(FONT_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        fontDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      fontDbPromise = null;
      reject(req.error);
    };
  });
  return fontDbPromise;
}

async function registerFontFace(familyName: string, buffer: ArrayBuffer): Promise<void> {
  if (registeredFontIds.has(familyName)) return;
  const face = new FontFace(familyName, buffer);
  const loaded = await face.load();
  document.fonts.add(loaded);
  registeredFontIds.add(familyName);
}

export async function importLocalFontFile(file: File): Promise<ImportedFontRecord> {
  const rawName = file.name.replace(/\.(ttf|otf|woff2?|ttc)$/i, '').trim() || '自定义字体';
  const safeFamily = `WF_Custom_${rawName.replace(/[^\u4e00-\u9fa5A-Za-z0-9_-]/g, '_')}_${Date.now()}`;
  const buffer = await file.arrayBuffer();

  await registerFontFace(safeFamily, buffer);

  const record = {
    id: safeFamily,
    name: rawName,
    fileName: file.name,
    buffer,
    createdAt: Date.now(),
  };

  const db = await openFontDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FONT_STORE, 'readwrite');
    tx.objectStore(FONT_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return {
    id: record.id,
    name: record.name,
    fileName: record.fileName,
    createdAt: record.createdAt,
  };
}

export async function loadAndRegisterImportedFonts(): Promise<ImportedFontRecord[]> {
  try {
    const db = await openFontDb();
    const rows = await new Promise<Array<ImportedFontRecord & { buffer: ArrayBuffer }>>((resolve) => {
      const tx = db.transaction(FONT_STORE, 'readonly');
      const req = tx.objectStore(FONT_STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => resolve([]);
    });

    const out: ImportedFontRecord[] = [];
    for (const row of rows) {
      if (row.buffer) {
        try {
          await registerFontFace(row.id, row.buffer);
        } catch {
          // ignore
        }
      }
      out.push({
        id: row.id,
        name: row.name,
        fileName: row.fileName,
        createdAt: row.createdAt,
      });
    }
    return out;
  } catch {
    return [];
  }
}

export async function deleteImportedFont(id: string): Promise<void> {
  try {
    const db = await openFontDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(FONT_STORE, 'readwrite');
      tx.objectStore(FONT_STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}

export function resolveFontFamily(
  selected: string,
  customName: string,
  activeWeReadFont: string
): string {
  const defaultFam = GUARANTEED_FONTS[0].family;

  if (selected === 'weread' && activeWeReadFont) {
    return `"${activeWeReadFont}", ${defaultFam}`;
  }
  if (selected === 'custom' && customName.trim()) {
    return `"${customName.trim()}", ${defaultFam}`;
  }
  if (selected.startsWith('official:')) {
    return `"${selected.slice('official:'.length)}", ${defaultFam}`;
  }
  if (selected.startsWith('imported:')) {
    return `"${selected.slice('imported:'.length)}", serif`;
  }

  const preset = GUARANTEED_FONTS.find((f) => f.id === selected);
  return preset ? preset.family : defaultFam;
}

export function getFontDisplayLabel(
  selected: string,
  customName: string,
  activeWeReadFont: string,
  importedFonts: ImportedFontRecord[]
): string {
  if (selected === 'weread') return activeWeReadFont ? `官方(${activeWeReadFont.slice(0, 6)})` : '官方默认';
  if (selected === 'custom') return customName.trim().slice(0, 8) || '自定义';
  if (selected.startsWith('official:')) return selected.slice('official:'.length).slice(0, 8);
  if (selected.startsWith('imported:')) {
    const id = selected.slice('imported:'.length);
    return importedFonts.find((f) => f.id === id)?.name.slice(0, 8) || '导入字体';
  }
  return GUARANTEED_FONTS.find((f) => f.id === selected)?.short || '楷体';
}
