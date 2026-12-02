import { useRef, useState } from 'preact/hooks';
import type { ThemePalette } from '../../shared/themes';
import type { FontSettings, WeReadBookMeta } from '../../shared/types';
import {
  deleteImportedFont,
  GUARANTEED_FONTS,
  importLocalFontFile,
  type ImportedFontRecord,
} from './font-manager';
import { IconUpload } from './Icons';

interface FontStudioProps {
  fonts: FontSettings;
  theme: ThemePalette;
  bookMeta: WeReadBookMeta;
  importedFonts: ImportedFontRecord[];
  onFontsChange: (next: FontSettings, explainToast: string) => void;
  onImportedFontsChange: (next: ImportedFontRecord[]) => void;
}

export function FontStudio({
  fonts,
  theme,
  bookMeta,
  importedFonts,
  onFontsChange,
  onImportedFontsChange,
}: FontStudioProps) {
  const [fontMsg, setFontMsg] = useState('');
  const [showCustomInput, setShowCustomInput] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleUploadFont = async (e: Event) => {
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    setFontMsg('正在加载并保存字体文件…');
    try {
      const rec = await importLocalFontFile(file);
      const nextList = [rec, ...importedFonts.filter((f) => f.id !== rec.id)];
      onImportedFontsChange(nextList);
      onFontsChange(
        { ...fonts, bodyFont: `imported:${rec.id}` },
        `已导入并切换为你的本地字体「${rec.name}」，下次打开自动生效`
      );
      setFontMsg(`已导入并应用：${rec.name}`);
    } catch (err) {
      setFontMsg(`导入失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      input.value = '';
    }
  };

  const handleRemoveImported = async (id: string) => {
    await deleteImportedFont(id);
    onImportedFontsChange(importedFonts.filter((f) => f.id !== id));
    if (fonts.bodyFont === `imported:${id}`) {
      onFontsChange({ ...fonts, bodyFont: 'kaiti' }, '已移除自定义字体，恢复为温润楷体');
    }
  };

  const cards: Array<{ value: string; label: string; desc: string; family: string }> = [
    ...importedFonts.map((f) => ({
      value: `imported:${f.id}`,
      label: `${f.name}（本地导入）`,
      desc: '已永久保存至本地浏览器，100% 真实生效',
      family: `"${f.id}", serif`,
    })),
    ...GUARANTEED_FONTS.map((f) => ({
      value: f.id,
      label: f.label,
      desc: f.desc,
      family: f.family,
    })),
  ];

  if (bookMeta.activeWeReadFont) {
    cards.push({
      value: 'weread',
      label: `跟随微信读书当前字体（${bookMeta.activeWeReadFont}）`,
      desc: '直接复用微信读书网页版当前加载的官方非加密字体',
      family: `"${bookMeta.activeWeReadFont}", serif`,
    });
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <div class="wf-option-desc" style={{ marginTop: 0 }}>
        以下列表仅展示系统真实存在、点击立刻能看出明显差异的字体（绝无无效占位项）。
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: '7px' }}>
        {cards.map((card) => {
          const active = fonts.bodyFont === card.value;
          return (
            <button
              key={card.value}
              class="wf-font-card"
              style={{
                backgroundColor: active ? theme.activeBg : theme.surface,
                borderColor: active ? theme.accent : theme.border,
              }}
              onClick={() =>
                onFontsChange(
                  { ...fonts, bodyFont: card.value },
                  `已切换字体「${card.label}」：${card.desc}`
                )
              }
            >
              <div style={{ fontFamily: card.family, fontSize: '16px', lineHeight: 1.45 }}>
                清风徐来，水波不兴
              </div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: active ? theme.accent : theme.text }}>
                {card.label}
              </div>
              <div class="wf-option-desc">{card.desc}</div>
            </button>
          );
        })}
      </div>

      <div style={{ display: 'flex', gap: '7px', marginTop: '2px' }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".ttf,.otf,.woff,.woff2"
          style={{ display: 'none' }}
          onChange={handleUploadFont}
        />
        <button
          class="wf-btn"
          style={{
            flex: 1,
            borderColor: theme.accent,
            backgroundColor: theme.activeBg,
            color: theme.accent,
            fontWeight: 600,
          }}
          onClick={() => fileInputRef.current?.click()}
        >
          <IconUpload size={13} />
          <span>导入本地字体 (.ttf / .woff2)</span>
        </button>
        <button
          class="wf-btn"
          style={{ borderColor: theme.border, backgroundColor: theme.surface }}
          onClick={() => setShowCustomInput((v) => !v)}
        >
          手填字体名
        </button>
      </div>

      {showCustomInput && (
        <input
          class="wf-input"
          style={{ borderColor: theme.border, backgroundColor: theme.surface }}
          placeholder="输入你电脑已安装的字体名，如 LXGW WenKai"
          value={fonts.customBodyFontName}
          onInput={(e) => {
            const val = (e.target as HTMLInputElement).value;
            onFontsChange(
              { bodyFont: 'custom', customBodyFontName: val },
              val.trim() ? `已尝试应用本机字体「${val.trim()}」` : '请输入本机已安装的字体名'
            );
          }}
        />
      )}

      {fontMsg ? <div key="font-msg" style={{ fontSize: '11.5px', color: theme.accent }}>{fontMsg}</div> : null}

      {importedFonts.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
          {importedFonts.map((f) => (
            <span
              key={f.id}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                padding: '2px 8px',
                borderRadius: '999px',
                fontSize: '11px',
                backgroundColor: theme.surface,
                border: `1px solid ${theme.border}`,
              }}
            >
              {f.name}
              <button
                style={{
                  border: 'none',
                  background: 'transparent',
                  color: theme.muted,
                  cursor: 'pointer',
                  padding: 0,
                }}
                onClick={() => handleRemoveImported(f.id)}
              >
                ×
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
