import { describe, expect, it } from 'vitest';
import { processBlocksToSentences, splitIntoSentences } from '../src/content/nlp/sentence-splitter';
import {
  computeStrongSoftLines,
  isTrueDialogueSentence,
  reflowParagraph,
  splitNarrativeRunBalanced,
} from '../src/content/nlp/paragraph-reflow';
import {
  computeSafeCascadeMaxChars,
  splitSentenceIntoBreathLines,
} from '../src/content/nlp/breath-cascade';
import { matchGlossaryInText } from '../src/content/nlp/glossary-matcher';
import { rebuildBlocksFromCanvases, splitColumnsIfDoubleColumn } from '../src/content/extractors/canvas-rebuilder';
import {
  dedupeNestedElements,
  normalizeCatalogTitle,
  parseCatalogLevelFromClassNames,
} from '../src/content/extractors/catalog-extractor';
import { findOverlapRangeInSentence } from '../src/content/weread/notes-bridge';
import { resolveFontFamily } from '../src/content/ui/font-manager';
import {
  buildOpticalVeilStyle,
  buildSmartPages,
  clampAutoReadSpeed,
  computeBlindPageDurationMs,
  computeDriftPxPerSec,
  computeGoldenBandScrollDelta,
  findPageForSentence,
  findSentenceAtGoldenLine,
  getWarmRippleOpacity,
  stepAutoReadSpeed,
} from '../src/content/ui/reading-focus';
import { THEME_ORDER, THEMES } from '../src/shared/themes';
import type { CanvasGlyphRecord } from '../src/shared/types';

describe('中文与中英混排智能分句引擎', () => {
  it('能正确将长段落拆分为一句一段并保留闭合引号', () => {
    const para =
      '十八世纪以来，书籍习惯把很多字压在一段里。他说：“别急，先看看。”然而，这在屏幕上很累眼！你觉得呢？';
    const res = splitIntoSentences(para);
    expect(res).toEqual([
      '十八世纪以来，书籍习惯把很多字压在一段里。',
      '他说：“别急，先看看。”',
      '然而，这在屏幕上很累眼！',
      '你觉得呢？',
    ]);
  });

  it('不误拆小数点、英文缩写、省略号和书名号', () => {
    const para =
      'Dr. Smith 在《深度阅读》中提到，3.14 秒的停顿很常见……但是 e.g. 这种缩写不能断开。下一句开始。';
    const res = splitIntoSentences(para);
    expect(res).toHaveLength(2);
    expect(res[0]).toContain('Dr. Smith');
    expect(res[0]).toContain('3.14');
    expect(res[1]).toBe('下一句开始。');
  });

  it('引号内简短双句保持完整，闭合后正确断句', () => {
    const para = '他说：“别急。先看看情况。”接着转身离开了。';
    expect(splitIntoSentences(para)).toEqual(['他说：“别急。先看看情况。”', '接着转身离开了。']);
  });
});

describe('v4.0 人物/概念悬停小词典精准匹配器', () => {
  it('按最长词优先、不重叠且最多命中 4 处匹配正文中的人名与概念', () => {
    const text = '马修在绿山墙农舍门口迎接安妮，玛丽拉和绿山墙的故事从此展开。';
    const glossary = [
      { term: '绿山墙', role: '农舍简称', brief: '卡斯伯特兄妹居住的农舍。' },
      { term: '绿山墙农舍', role: '故事主舞台', brief: '位于阿冯利的一处安静农舍。' },
      { term: '马修', role: '农舍主人', brief: '性格内向善良的老绅士。' },
      { term: '安妮', role: '女主角', brief: '爱幻想的红发孤女。' },
      { term: '玛丽拉', role: '女主人', brief: '外冷内热的务实姐姐。' },
    ];
    const spans = matchGlossaryInText(text, glossary);
    expect(spans).toHaveLength(4);
    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual([
      '马修',
      '绿山墙农舍',
      '安妮',
      '玛丽拉',
    ]);
    for (let i = 1; i < spans.length; i++) {
      expect(spans[i].start).toBeGreaterThanOrEqual(spans[i - 1].end);
    }
  });
});

describe('Canvas 坐标段落重建、划线跨句映射与真实字体解析', () => {
  it('能将乱序 Canvas 字形按 Y 聚类 X 排序并识别标题与自然段', () => {
    const glyphs: CanvasGlyphRecord[] = [
      { canvasId: 'c1', text: '第三章', x: 100, y: 80, fontSize: 24, font: '24px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 1 },
      { canvasId: 'c1', text: '界。', x: 180, y: 150, fontSize: 16, font: '16px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 2 },
      { canvasId: 'c1', text: '你好世', x: 132, y: 151, fontSize: 16, font: '16px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 3 },
      { canvasId: 'c1', text: '新段落开始。', x: 132, y: 215, fontSize: 16, font: '16px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 4 },
    ];
    expect(rebuildBlocksFromCanvases([glyphs])).toEqual([
      { type: 'heading', text: '第三章', level: 2 },
      { type: 'paragraph', text: '你好世界。' },
      { type: 'paragraph', text: '新段落开始。' },
    ]);
  });

  it('能检测并拆分双栏宽画布', () => {
    const glyphs: CanvasGlyphRecord[] = [];
    for (let i = 0; i < 15; i++) {
      glyphs.push({ canvasId: 'c2', text: '左', x: 60 + (i % 5) * 20, y: 100 + Math.floor(i / 5) * 28, fontSize: 16, font: '16px serif', canvasWidth: 1000, canvasHeight: 800, timestamp: i });
      glyphs.push({ canvasId: 'c2', text: '右', x: 620 + (i % 5) * 20, y: 100 + Math.floor(i / 5) * 28, fontSize: 16, font: '16px serif', canvasWidth: 1000, canvasHeight: 800, timestamp: 100 + i });
    }
    const cols = splitColumnsIfDoubleColumn(glyphs);
    expect(cols).toHaveLength(2);
  });

  it('能正确映射句内划线与跨句长划线并解析 100% 真实字体', () => {
    const s = '本质上，大脑并不是缺乏毅力，而是陷入了低唤醒状态。';
    expect(findOverlapRangeInSentence(s, '低唤醒状态')).toEqual({ start: 19, end: 24 });
    expect(resolveFontFamily('kaiti', '', '')).toContain('KaiTi');
    expect(resolveFontFamily('fangsong', '', '')).toContain('FangSong');
    expect(resolveFontFamily('imported:WF_Custom_MyFont', '', '')).toContain('"WF_Custom_MyFont"');
  });
});

describe('v3.2 编辑级语篇边界 + 话题链回指 + DP 全局均衡分段引擎', () => {
  it('严格按逻辑转折、对话、因果结论切分 180 字大段落，且连续同主题叙述自然成微段', () => {
    const para =
      '十八世纪以来，出版商为了节省纸张习惯把几百字压在一段里。这种做法沿用了两百多年。然而，放到今天的电子屏幕上，它却成了视觉拥挤的根源。一位读者曾苦笑道：“每个字我都认识，可刚看三行目光就飘走了。”说完他无奈地合上了书。其实这并非缺乏毅力，而是单调密文让大脑陷入了低唤醒状态。因此，重新顺应大脑节奏来排版至关重要。';
    const units = reflowParagraph(para, 'editorial');
    expect(units.map((u) => u.text)).toEqual([
      '十八世纪以来，出版商为了节省纸张习惯把几百字压在一段里。这种做法沿用了两百多年。',
      '然而，放到今天的电子屏幕上，它却成了视觉拥挤的根源。',
      '一位读者曾苦笑道：“每个字我都认识，可刚看三行目光就飘走了。”',
      '说完他无奈地合上了书。其实这并非缺乏毅力，而是单调密文让大脑陷入了低唤醒状态。',
      '因此，重新顺应大脑节奏来排版至关重要。',
    ]);
    expect(units[2].isDialogue).toBe(true);
    expect(units[3].isDialogue).toBe(false);
  });

  it('精准区分“夹心对话”与“短概念引号”，绝不误判', () => {
    expect(isTrueDialogueSentence('“别动，”他低声说，“外面有人。”')).toBe(true);
    expect(isTrueDialogueSentence('单调密文让大脑陷入了“低唤醒”状态。')).toBe(false);
  });

  it('DP 全局均衡切分：连续叙述消灭“92字+13字”孤儿尾句，输出匀称微段并保护回指词', () => {
    const run = [
      '春天的清晨总是带着一丝微凉的雾气，街道两旁的梧桐树刚抽出嫩绿的新芽。', // 33
      '这种柔和的色彩让每一个路过的行人都忍不住放慢了脚步。', // 24 (回指“这种”)
      '街角那家开了二十年的老面包店准时拉开了木门，空气里飘出淡淡的麦香。', // 33
      '老板娘笑着把刚出炉的面包码上木架，准备迎接第一批熟客的到来。', // 30
    ]; // 总计 120 字 -> 最优应切成 57 + 63，绝不拆开“这种”回指，也不留孤儿尾句
    const groups = splitNarrativeRunBalanced(run);
    expect(groups).toHaveLength(2);
    expect(groups[0]).toBe(run[0] + run[1]);
    expect(groups[1]).toBe(run[2] + run[3]);
  });

  it('单句完整红线：80 字内绝不乱劈普通逗号；超 80 字复句仅在强语法处同块柔和换行', () => {
    const normalLong =
      '那个在雨夜里独自走过长街、手里提着一盏昏黄旧灯笼的老人，终于在巷口那扇紧闭的木门前停下了疲惫的脚步。';
    expect(normalLong.length).toBeLessThan(80);
    expect(computeStrongSoftLines(normalLong, 80)).toBeUndefined();

    const mega =
      '自十八世纪现代印刷术在欧洲大规模普及以来，出版商为了节省昂贵的纸张与排版工时习惯将几百字压在同一自然段里，然而这种习惯放到今天的电子屏幕上却成了让人视觉过载的根源，因此必须重新建立呼吸感。';
    const softLines = computeStrongSoftLines(mega, 80);
    expect(softLines).toBeDefined();
    expect(softLines!.length).toBeGreaterThanOrEqual(2);
    expect(softLines!.join('')).toBe(mega);
  });

  it('彻底杜绝引号前/句号前截断：Y 坐标偏移的右引号与句号以及孤立标点块自动回粘', () => {
    // 复现真实截图：Canvas 中 `”` 纵坐标略微偏离 `激。` 所在行
    const glyphs: CanvasGlyphRecord[] = [
      { canvasId: 'c3', text: '我觉得你应该表示感', x: 100, y: 120, fontSize: 18, font: '18px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 1 },
      { canvasId: 'c3', text: '激', x: 100, y: 152, fontSize: 18, font: '18px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 2 },
      { canvasId: 'c3', text: '。', x: 118, y: 162, fontSize: 18, font: '18px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 3 },
      { canvasId: 'c3', text: '”', x: 136, y: 141, fontSize: 18, font: '18px serif', canvasWidth: 680, canvasHeight: 900, timestamp: 4 },
    ];
    const blocks = rebuildBlocksFromCanvases([glyphs]);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].text).toBe('我觉得你应该表示感激。”');

    // 即使上游意外传入带零宽字符 \u200B / \u2060 或异体引号的孤立块或标题块，最终管线也能彻底清洗回粘
    const processed = processBlocksToSentences(
      [
        { type: 'paragraph', text: '我觉得你应该表示感激\u200B。\u2060”' },
        { type: 'heading', text: '\u200B＂' },
        { type: 'paragraph', text: '\uFEFF。下一句开始。' },
      ],
      { reflowMode: 'editorial', splitOnSemicolon: false }
    );
    expect(processed).toHaveLength(2);
    expect(processed[0].text).toBe('我觉得你应该表示感激。”＂。');
    expect(processed[1].text).toBe('下一句开始。');
  });
});

describe('v4.1 方案 5：中文意群呼吸断行引擎 (Semantic Breath Cascade)', () => {
  it('能将《绿山墙的安妮》真实无逗号长句按自然语法气口切分，绝不劈词且保留 100% 原文与精确下标', () => {
    const s1 = '那条棉缎布裙子是给你穿着上教堂和主日学校的。';
    const lines1 = splitSentenceIntoBreathLines(s1);
    expect(lines1.map((l) => l.text)).toEqual([
      '那条棉缎布裙子',
      '是给你穿着上教堂和主日学校的。',
    ]);
    expect(lines1.map((l) => l.level)).toEqual([0, 1]);
    expect(lines1.map((l) => s1.slice(l.start, l.end)).join('')).toBe(s1);

    const s3 = '你得到了这么多衣服，可以换掉你一直穿着的那些又紧又小的棉绒裙了，我觉得你应该表示感激。”';
    const lines3 = splitSentenceIntoBreathLines(s3);
    expect(lines3.length).toBe(4);
    expect(lines3[0].text).toBe('你得到了这么多衣服，');
    expect(lines3[0].level).toBe(0);
    expect(lines3[lines3.length - 1].text).toBe('我觉得你应该表示感激。”');
    expect(lines3[lines3.length - 1].level).toBe(1);
    expect(lines3.every((l) => l.level <= 2)).toBe(true);
    expect(lines3.map((l) => s3.slice(l.start, l.end)).join('')).toBe(s3);
  });

  it('不产生孤立短引出词（如“然而，”），也不拆分 16 字以内的流畅短句', () => {
    const short = '她笑着点了点头，转身跑向绿山墙。';
    expect(splitSentenceIntoBreathLines(short)).toHaveLength(1);

    const lead = '然而，这种习惯在今天的电子屏幕上造成了极其严重的视觉拥挤障碍。';
    const lines = splitSentenceIntoBreathLines(lead);
    expect(lines[0].text.startsWith('然而，')).toBe(true);
    expect(lines[0].text.length).toBeGreaterThan(6);
    expect(lines.map((l) => l.text).join('')).toBe(lead);
  });

  it('v4.4 动态适配大字号与窄行宽，自动收紧意群上限防止浏览器二次硬折行', () => {
    const standardCap = computeSafeCascadeMaxChars(620, 19.5, true);
    const largeFontNarrowCap = computeSafeCascadeMaxChars(540, 24, true);
    const flushCap = computeSafeCascadeMaxChars(540, 24, false);

    expect(standardCap).toBe(18);
    expect(largeFontNarrowCap).toBeLessThan(standardCap);
    expect(largeFontNarrowCap).toBeGreaterThanOrEqual(10);
    expect(flushCap).toBeGreaterThan(largeFontNarrowCap);

    // 用收紧后的上限切分长句，每条意群都能稳稳一行排完
    const s = '那条棉缎布裙子是给你穿着上教堂和主日学校的。';
    const compactLines = splitSentenceIntoBreathLines(s, largeFontNarrowCap);
    expect(compactLines.length).toBeGreaterThanOrEqual(2);
    expect(compactLines.map((l) => l.text).join('')).toBe(s);
  });
});

describe('v4.2 温润视线波纹与黄金上 1/3 视线托举 (#9)', () => {
  it('非对称温润波纹：已读上文温润可读（68%~84%），当前句 100%，未读下文温和退后（48%~78%）', () => {
    expect(getWarmRippleOpacity(5, 5)).toBe(1);
    expect(getWarmRippleOpacity(4, 5)).toBe(0.84);
    expect(getWarmRippleOpacity(3, 5)).toBe(0.76);
    expect(getWarmRippleOpacity(0, 5)).toBe(0.68);
    expect(getWarmRippleOpacity(6, 5)).toBe(0.78);
    expect(getWarmRippleOpacity(7, 5)).toBe(0.58);
    expect(getWarmRippleOpacity(10, 5)).toBe(0.48);
    // 已读远文明显比未读远文通透，便于回瞄
    expect(getWarmRippleOpacity(0, 5)).toBeGreaterThan(getWarmRippleOpacity(10, 5));
  });

  it('黄金上 1/3 视线带：处于 22%~50% 内纹丝不动，落入下半屏或过顶时平滑托回 34% 处', () => {
    // 已处于舒适带 [220, 500]（视口高 1000）
    expect(
      computeGoldenBandScrollDelta({ viewportTop: 0, viewportHeight: 1000, elTop: 320, elBottom: 380 })
    ).toBe(0);

    // 落入下半屏（中心 590 > 500）-> 向下滚 220px，使其顶边落到 340px（34%）
    expect(
      computeGoldenBandScrollDelta({ viewportTop: 0, viewportHeight: 1000, elTop: 560, elBottom: 620 })
    ).toBe(220);

    // 向上回看超出 22% 上沿（顶边 120 < 220）-> 向上滚 -220px，使其顶边回到 340px（34%）
    expect(
      computeGoldenBandScrollDelta({ viewportTop: 0, viewportHeight: 1000, elTop: 120, elBottom: 180 })
    ).toBe(-220);
  });

  it('v4.3 滚轮自动追焦：章首锁第一句、中段锁 34% 黄金线、带 ±8px 滞回防抖', () => {
    const items = [
      { idx: 0, top: 100, bottom: 170 },
      { idx: 1, top: 190, bottom: 260 },
      { idx: 2, top: 280, bottom: 370 },
      { idx: 3, top: 390, bottom: 470 },
    ];

    // 章首 scrollTop=0 -> 黄金线在 140px，稳锁第 0 句
    expect(
      findSentenceAtGoldenLine({
        viewportTop: 0,
        viewportHeight: 1000,
        scrollTop: 0,
        currentIdx: 0,
        items,
      })
    ).toBe(0);

    // 向下滚动到中段 scrollTop=400 -> 黄金线在 340px，精准命中跨过 340px 的第 2 句
    expect(
      findSentenceAtGoldenLine({
        viewportTop: 0,
        viewportHeight: 1000,
        scrollTop: 400,
        currentIdx: 0,
        items,
      })
    ).toBe(2);

    // 滞回防抖：当前句 idx=2 底边 334px 离黄金线 340px 仅 6px（<= 8px），保持锁定不抖动
    expect(
      findSentenceAtGoldenLine({
        viewportTop: 0,
        viewportHeight: 1000,
        scrollTop: 400,
        currentIdx: 2,
        items: [
          { idx: 2, top: 260, bottom: 334 },
          { idx: 3, top: 350, bottom: 430 },
        ],
      })
    ).toBe(2);
  });

  it('v4.5 电子纸与台灯光学调光层：原生默认返回 null，Kindle/深夜预设生成对应滤镜与暖色温', () => {
    expect(buildOpticalVeilStyle({ brightness: 100, warmth: 0, einkSoft: false }, 'ivory')).toBeNull();

    const kindleLight = buildOpticalVeilStyle({ brightness: 93, warmth: 12, einkSoft: true }, 'ivory');
    expect(kindleLight).not.toBeNull();
    expect(kindleLight!.backdropFilter).toContain('brightness(93%)');
    expect(kindleLight!.backdropFilter).toContain('contrast(0.91)');
    expect(kindleLight!.mixBlendMode).toBe('multiply');
    expect(kindleLight!.backgroundColor).toContain('rgba(');

    const nightInk = buildOpticalVeilStyle({ brightness: 80, warmth: 24, einkSoft: true }, 'ink');
    expect(nightInk).not.toBeNull();
    expect(nightInk!.backdropFilter).toContain('brightness(80%)');
    expect(nightInk!.mixBlendMode).toBeUndefined();
    expect(nightInk!.backgroundColor).toContain('rgba(');
  });

  it('v5.0 防劈词意群断行 v2：保护古人名、年代括号、成语与短引号，并支持纯净标点模式与三档松紧', () => {
    const historySent =
      '弘光元年(1645)二月正式下诏“谥皇太子慈烺曰献愍，永王慈焕曰悼，定王慈灿曰哀”，借以掩人耳目，杜绝民望。';
    const lines = splitSentenceIntoBreathLines(historySent, {
      maxVisualLen: 18,
      strategy: 'syntax',
    });
    expect(lines.map((l) => l.text).join('')).toBe(historySent);
    // 确保专名、年代括号、成语绝不被从中间劈开
    const joinedCheck = (token: string) => lines.some((l) => l.text.includes(token));
    expect(joinedCheck('弘光元年(1645)二月')).toBe(true);
    expect(joinedCheck('慈烺')).toBe(true);
    expect(joinedCheck('慈焕')).toBe(true);
    expect(joinedCheck('慈灿')).toBe(true);
    expect(joinedCheck('掩人耳目')).toBe(true);

    // 纯净标点模式：无逗号的 22 字完整句保持一整行，100% 绝不切词
    const noComma = '那条棉缎布裙子是给你穿着上教堂和主日学校的。';
    const punctOnly = splitSentenceIntoBreathLines(noComma, {
      maxVisualLen: 16,
      strategy: 'punctuation',
    });
    expect(punctOnly).toHaveLength(1);
    expect(punctOnly[0].text).toBe(noComma);

    // 三档松紧度动态字宽上限
    expect(computeSafeCascadeMaxChars(680, 19, true, 'compact')).toBe(14);
    expect(computeSafeCascadeMaxChars(680, 19, true, 'balanced')).toBe(18);
    expect(computeSafeCascadeMaxChars(680, 19, true, 'relaxed')).toBeGreaterThan(18);
  });

  it('v5.0 六套真实纸纹主题完备且卷帘刷新按页字数自适应计算时长', () => {
    expect(THEME_ORDER).toHaveLength(6);
    for (const id of THEME_ORDER) {
      expect(THEMES[id]).toBeDefined();
      expect(THEMES[id].pattern).toBeTruthy();
    }

    const shortPageMs = computeBlindPageDurationMs(['她笑了笑。', '转身离开。'], 340);
    const densePageMs = computeBlindPageDurationMs(
      [
        '弘光元年(1645)二月正式下诏“谥皇太子慈烺曰献愍，永王慈焕曰悼，定王慈灿曰哀”，借以掩人耳目，杜绝民望。',
        '那条棉缎布裙子是给你穿着上教堂和主日学校的。我希望你能保持它们的整洁和干净，别扯破了。',
        '你得到了这么多衣服，可以换掉你一直穿着的那些又紧又小的棉绒裙了，我觉得你应该表示感激。',
      ],
      340
    );
    const fasterMs = computeBlindPageDurationMs(
      [
        '那条棉缎布裙子是给你穿着上教堂和主日学校的。我希望你能保持它们的整洁和干净，别扯破了。',
        '你得到了这么多衣服，可以换掉你一直穿着的那些又紧又小的棉绒裙了，我觉得你应该表示感激。',
      ],
      560
    );
    expect(shortPageMs).toBeGreaterThanOrEqual(2600);
    expect(densePageMs).toBeGreaterThan(shortPageMs * 2);
    expect(fasterMs).toBeLessThan(densePageMs);

    // 180 ~ 1000 字/分调速范围、自适应步进与聚光灯丝滑微漂流速率校验
    expect(clampAutoReadSpeed(90)).toBe(180);
    expect(clampAutoReadSpeed(1500)).toBe(1000);
    expect(stepAutoReadSpeed(240, 1)).toBe(260);
    expect(stepAutoReadSpeed(400, 1)).toBe(440);
    expect(stepAutoReadSpeed(700, 1)).toBe(760);

    const driftSlow = computeDriftPxPerSec({
      speedCharsPerMin: 200,
      fontSize: 19.5,
      lineHeight: 1.84,
      contentWidth: 620,
      reflowMode: 'editorial',
    });
    const driftFast = computeDriftPxPerSec({
      speedCharsPerMin: 960,
      fontSize: 19.5,
      lineHeight: 1.84,
      contentWidth: 620,
      reflowMode: 'editorial',
    });
    const driftCascade = computeDriftPxPerSec({
      speedCharsPerMin: 360,
      fontSize: 19.5,
      lineHeight: 1.84,
      contentWidth: 620,
      reflowMode: 'cascade',
    });
    expect(driftFast).toBeGreaterThan(driftSlow * 3);
    expect(driftCascade).toBeGreaterThan(driftSlow);
  });

  it('v5.0.1 目录 DOM 嵌套父子去重与多级缩进解析（根治 5 倍重复目录）', () => {
    interface FakeNode {
      id: string;
      parentElement: FakeNode | null;
    }
    const ul: FakeNode = { id: 'ul', parentElement: null };
    const li1: FakeNode = { id: 'li-1', parentElement: ul };
    const inner1: FakeNode = { id: 'inner-1', parentElement: li1 };
    const title1: FakeNode = { id: 'title-1', parentElement: inner1 };
    const text1: FakeNode = { id: 'text-1', parentElement: title1 };
    const span1: FakeNode = { id: 'span-1', parentElement: text1 };

    const li2: FakeNode = { id: 'li-2', parentElement: ul };
    const inner2: FakeNode = { id: 'inner-2', parentElement: li2 };

    // 模拟 [class*="Catalog_list_item"] 同时命中外层 li 及 4 层嵌套子节点
    const deduped = dedupeNestedElements([li1, inner1, title1, text1, span1, li2, inner2]);
    expect(deduped.map((n) => n.id)).toEqual(['li-1', 'li-2']);

    // 即使 level_2 挂在内部 *_inner 节点而非外层 li，也能精准还原二级/三级缩进
    expect(
      parseCatalogLevelFromClassNames([
        'readerCatalog_list_item',
        'readerCatalog_list_item_inner readerCatalog_list_item_level_2',
      ])
    ).toBe(2);
    expect(
      parseCatalogLevelFromClassNames([
        'readerCatalog_list_item',
        'readerCatalog_list_item_inner readerCatalog_list_item_level_3',
      ])
    ).toBe(3);
    expect(parseCatalogLevelFromClassNames(['readerCatalog_list_item'])).toBe(1);

    expect(normalizeCatalogTitle('  我与明史\n  （代自序）  ')).toBe('我与明史 （代自序）');
  });

  it('v5.0.2 智能静态分页：按每页舒适字量均衡切页、防止标题落单页尾并精准反查页码', () => {
    const mockSentences = [
      { type: 'sentence' as const, text: '弘光元年二月，朝议纷纭，群臣争论不休，各自揣度圣意。'.repeat(3) },
      { type: 'sentence' as const, text: '马士英与阮大铖趁机排挤东林诸臣，江南局势日益危急。'.repeat(3) },
      { type: 'sentence' as const, text: '史可法督师扬州，日夜忧心江北防务，上疏力陈战守之计。'.repeat(3) },
      { type: 'heading' as const, text: '第二节 扬州防线' },
      { type: 'sentence' as const, text: '四月清兵南下，直逼扬州城下，城中守军殊死抵抗。'.repeat(3) },
      { type: 'sentence' as const, text: '史可法誓与城池共存亡，留下了光照史册的绝命遗书。'.repeat(3) },
    ];

    const pages = buildSmartPages(mockSentences, 6);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    // 完整覆盖所有句子且无缝衔接
    expect(pages[0].start).toBe(0);
    expect(pages[pages.length - 1].end).toBe(mockSentences.length);
    for (let i = 1; i < pages.length; i++) {
      expect(pages[i].start).toBe(pages[i - 1].end);
    }
    // 标题绝不孤零零留在某页末尾
    for (const p of pages) {
      const lastItem = mockSentences[p.end - 1];
      if (p.end - p.start > 1 && p.end < mockSentences.length) {
        expect(lastItem.type).not.toBe('heading');
      }
    }
    // 反查句子所在页码
    const headingPage = findPageForSentence(pages, 3);
    expect(pages[headingPage].start).toBeLessThanOrEqual(3);
    expect(pages[headingPage].end).toBeGreaterThan(3);
    // 越界索引安全钳位
    expect(findPageForSentence(pages, 999)).toBe(pages.length - 1);
    expect(findPageForSentence([], 5)).toBe(0);
  });
});
