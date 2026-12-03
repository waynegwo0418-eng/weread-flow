import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const root = process.cwd();
const distDir = path.join(root, 'dist');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

// 纯 Node 生成高质量抗锯齿 PNG 图标（圆角暖绿底 + 极简“息”字韵律呼吸波纹，无外部二进制依赖）
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function createIconPng(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const rCorner = size * 0.22;

  function insideRoundedRect(x, y) {
    const cx = Math.max(rCorner, Math.min(size - rCorner, x));
    const cy = Math.max(rCorner, Math.min(size - rCorner, y));
    return Math.hypot(x - cx, y - cy) <= rCorner;
  }

  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0; // filter type 0
    for (let x = 0; x < size; x++) {
      const idx = rowStart + 1 + x * 4;
      if (!insideRoundedRect(x + 0.5, y + 0.5)) {
        raw[idx] = 0;
        raw[idx + 1] = 0;
        raw[idx + 2] = 0;
        raw[idx + 3] = 0;
        continue;
      }

      // 柔和渐变底色（从暖森绿 #2B5B50 到静谧青 #244A61）
      const t = (x + y) / (2 * size);
      let r = Math.round(43 * (1 - t) + 36 * t);
      let g = Math.round(91 * (1 - t) + 74 * t);
      let b = Math.round(80 * (1 - t) + 97 * t);

      // 三条代表“一句一段 + 色彩呼吸”的柔和圆角横条
      const nx = x / size;
      const ny = y / size;
      const bars = [
        { y0: 0.25, y1: 0.35, x0: 0.20, x1: 0.72, color: [246, 241, 231] },
        { y0: 0.45, y1: 0.55, x0: 0.20, x1: 0.82, color: [236, 198, 128] },
        { y0: 0.65, y1: 0.75, x0: 0.20, x1: 0.60, color: [158, 206, 184] },
      ];
      for (const bar of bars) {
        if (nx >= bar.x0 && nx <= bar.x1 && ny >= bar.y0 && ny <= bar.y1) {
          r = bar.color[0];
          g = bar.color[1];
          b = bar.color[2];
        }
      }

      raw[idx] = r;
      raw[idx + 1] = g;
      raw[idx + 2] = b;
      raw[idx + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const idat = zlib.deflateSync(raw);
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

async function main() {
  fs.rmSync(distDir, { recursive: true, force: true });
  ensureDir(distDir);
  ensureDir(path.join(distDir, 'icons'));

  // 1. 生成图标
  for (const s of [16, 48, 128]) {
    fs.writeFileSync(path.join(distDir, 'icons', `icon${s}.png`), createIconPng(s));
  }

  // 2. 复制静态文件
  fs.copyFileSync(path.join(root, 'public', 'manifest.json'), path.join(distDir, 'manifest.json'));
  fs.copyFileSync(path.join(root, 'public', 'popup.html'), path.join(distDir, 'popup.html'));

  // 2.5 复制本地私有真纸纹瓦片（public/papers/ 已加入 .gitignore，不上传 GitHub；缺失时静默跳过）
  const localPaperFiles = {};
  const papersSrcDir = path.join(root, 'public', 'papers');
  if (fs.existsSync(papersSrcDir)) {
    const papersDistDir = path.join(distDir, 'papers');
    ensureDir(papersDistDir);
    for (const fileName of fs.readdirSync(papersSrcDir)) {
      if (!/\.(jpg|jpeg|png|webp)$/i.test(fileName)) continue;
      const id = fileName.replace(/\.(jpg|jpeg|png|webp)$/i, '');
      fs.copyFileSync(path.join(papersSrcDir, fileName), path.join(papersDistDir, fileName));
      localPaperFiles[id] = `papers/${fileName}`;
    }
  }

  const common = {
    bundle: true,
    target: 'chrome116',
    sourcemap: false,
    minify: true,
    jsx: 'automatic',
    jsxImportSource: 'preact',
    loader: { '.css': 'text' },
    define: {
      __LOCAL_PAPER_FILES__: JSON.stringify(localPaperFiles),
    },
  };

  // 3. 构建 4 个独立无依赖入口
  await Promise.all([
    esbuild.build({
      ...common,
      entryPoints: [path.join(root, 'src/main-world/canvas-hook.ts')],
      outfile: path.join(distDir, 'main-world.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(root, 'src/content/index.tsx')],
      outfile: path.join(distDir, 'content.js'),
      format: 'iife',
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(root, 'src/background/service-worker.ts')],
      outfile: path.join(distDir, 'background.js'),
      format: 'esm',
    }),
    esbuild.build({
      ...common,
      entryPoints: [path.join(root, 'src/popup/popup.tsx')],
      outfile: path.join(distDir, 'popup.js'),
      format: 'iife',
    }),
  ]);

  console.log('✓ WeRead Flow extension built successfully to ./dist');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
