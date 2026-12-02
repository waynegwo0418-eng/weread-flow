const BG_DB_NAME = 'weread_flow_custom_bg_v1';
const BG_STORE = 'backgrounds';
const BG_RECORD_KEY = 'active_bg';

export interface CustomBgRecord {
  name: string;
  dataUrl: string;
  updatedAt: number;
}

let bgDbPromise: Promise<IDBDatabase> | null = null;

function openBgDb(): Promise<IDBDatabase> {
  if (bgDbPromise) return bgDbPromise;
  bgDbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(BG_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(BG_STORE)) {
        db.createObjectStore(BG_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => {
        bgDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      bgDbPromise = null;
      reject(req.error);
    };
  });
  return bgDbPromise;
}

export async function loadCustomBackground(): Promise<CustomBgRecord | null> {
  try {
    const db = await openBgDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(BG_STORE, 'readonly');
      const req = tx.objectStore(BG_STORE).get(BG_RECORD_KEY);
      req.onsuccess = () => resolve((req.result as CustomBgRecord) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function saveCustomBackgroundFile(file: File): Promise<CustomBgRecord> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择 PNG / JPG / WebP 图片文件');
  }
  if (file.size > 8 * 1024 * 1024) {
    throw new Error('图片体积请控制在 8MB 以内');
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('读取图片失败'));
    reader.readAsDataURL(file);
  });

  const rec: CustomBgRecord = {
    name: file.name,
    dataUrl,
    updatedAt: Date.now(),
  };

  const db = await openBgDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(BG_STORE, 'readwrite');
    tx.objectStore(BG_STORE).put(rec, BG_RECORD_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return rec;
}

export async function clearCustomBackground(): Promise<void> {
  try {
    const db = await openBgDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(BG_STORE, 'readwrite');
      tx.objectStore(BG_STORE).delete(BG_RECORD_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore
  }
}
