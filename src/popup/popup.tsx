import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { loadSettings, saveSettings } from '../shared/storage';
import { DEFAULT_SETTINGS, PRESET_CONFIGS, type PresetId, type UserSettings } from '../shared/types';

interface TabStatus {
  isWeRead: boolean;
  tabId?: number;
  open?: boolean;
  bookTitle?: string;
  chapterTitle?: string;
}

function PopupApp() {
  const [status, setStatus] = useState<TabStatus>({ isWeRead: false });
  const [settings, setSettings] = useState<UserSettings>(DEFAULT_SETTINGS);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    loadSettings().then(setSettings);

    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const tab = tabs[0];
      if (!tab?.id || !tab.url || !tab.url.startsWith('https://weread.qq.com/web/reader/')) {
        setStatus({ isWeRead: false });
        return;
      }
      chrome.tabs.sendMessage(tab.id, { type: 'WEREAD_FLOW_GET_STATUS' }, (resp) => {
        if (chrome.runtime.lastError || !resp?.ok) {
          setStatus({ isWeRead: true, tabId: tab.id });
          return;
        }
        setStatus({
          isWeRead: true,
          tabId: tab.id,
          open: resp.open,
          bookTitle: resp.bookTitle,
          chapterTitle: resp.chapterTitle,
        });
      });
    });
  }, []);

  const toggleOverlay = () => {
    if (!status.tabId) return;
    chrome.tabs.sendMessage(status.tabId, { type: 'WEREAD_FLOW_TOGGLE' }, () => {
      if (chrome.runtime.lastError) {
        setNotice('请先刷新一次当前微信读书页面，再点击开启。');
        return;
      }
      window.close();
    });
  };

  const applyPreset = (preset: PresetId) => {
    const next = { ...settings, ...PRESET_CONFIGS[preset] };
    setSettings(next);
    saveSettings(next);
    if (status.tabId) {
      chrome.tabs.sendMessage(status.tabId, { type: 'WEREAD_FLOW_APPLY_PRESET', preset }, () => {
        window.close();
      });
    } else {
      setNotice('已保存预设，打开任意微信读书书籍页即可生效。');
    }
  };

  return (
    <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '8px',
              background: '#1C4B61',
              color: '#F5EFE2',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              fontWeight: 700,
              fontSize: '14px',
            }}
          >
            息
          </span>
          <div>
            <div style={{ fontWeight: 700, fontSize: '14px' }}>WeRead Flow · 阅息</div>
            <div style={{ fontSize: '11px', color: '#7B7062' }}>意群呼吸断行 · 纯净沉浸阅读</div>
          </div>
        </div>
        <span
          style={{
            fontSize: '11px',
            padding: '2px 7px',
            borderRadius: '999px',
            background: '#EFE8DA',
            border: '1px solid #DFD5C3',
            color: '#1C4B61',
          }}
        >
          v5.0
        </span>
      </div>

      {status.isWeRead ? (
        <div
          style={{
            background: '#FAF6EC',
            border: '1px solid #DFD5C3',
            borderRadius: '12px',
            padding: '12px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
          }}
        >
          <div style={{ fontSize: '12.5px', fontWeight: 600 }}>
            {status.bookTitle || '微信读书阅读页已就绪'}
          </div>
          {status.chapterTitle && (
            <div style={{ fontSize: '11px', color: '#7B7062' }}>{status.chapterTitle}</div>
          )}
          <button
            onClick={toggleOverlay}
            style={{
              width: '100%',
              padding: '9px 12px',
              borderRadius: '9px',
              border: 'none',
              background: '#1C4B61',
              color: '#FAF6EC',
              fontWeight: 600,
              fontSize: '13px',
              cursor: 'pointer',
            }}
          >
            {status.open ? '退出静谧重排视图' : '进入阅息重排模式 (Alt+R)'}
          </button>
        </div>
      ) : (
        <div
          style={{
            background: '#FAF6EC',
            border: '1px solid #DFD5C3',
            borderRadius: '12px',
            padding: '12px',
            lineHeight: 1.6,
            color: '#7B7062',
            fontSize: '12px',
          }}
        >
          当前不在微信读书阅读页。请先打开{' '}
          <a href="https://weread.qq.com" target="_blank" rel="noreferrer" style={{ color: '#1C4B61', fontWeight: 600 }}>
            weread.qq.com
          </a>{' '}
          进入任意书籍，点击右下角「阅息」按钮或按 <code>Alt+R</code> 即可开启。
        </div>
      )}

      <div>
        <div style={{ fontSize: '12px', fontWeight: 700, marginBottom: '6px' }}>快捷模式入口</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
          {(
            [
              ['classic', '柔光聚光灯'],
              ['deep', '静态分页'],
              ['night', '墨夜三句窗'],
            ] as Array<[PresetId, string]>
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => applyPreset(id)}
              style={{
                padding: '7px 4px',
                borderRadius: '8px',
                border: '1px solid #DFD5C3',
                background: '#FAF6EC',
                color: '#2D2721',
                fontSize: '11px',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div
        style={{
          fontSize: '11px',
          color: '#7B7062',
          background: '#EFE8DA',
          borderRadius: '10px',
          padding: '9px 11px',
          lineHeight: 1.75,
        }}
      >
        <div><strong>Alt + R</strong>：开关阅息 · <strong>F</strong>：真全屏 · <strong>P</strong>：自动阅读（漂流 / 卷帘）</div>
        <div><strong>S / 双击</strong>：圈点金句 · <strong>[ / ]</strong>：自动调速 · <strong>滚轮</strong>：追焦</div>
        <div><strong>← / → / J / K</strong>：翻页或切章 · <strong>Esc</strong>：退出漂流 / 卷帘 / 全屏</div>
      </div>

      {notice ? <div key="popup-notice" style={{ fontSize: '11px', color: '#A33C29' }}>{notice}</div> : null}
    </div>
  );
}

const root = document.getElementById('app');
if (root) render(<PopupApp />, root);
