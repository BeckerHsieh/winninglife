#!/usr/bin/env node
/**
 * 整理 slides_* 前的「減量」前處理：去除重複／空白畫面，並把保留的畫面拼成縮圖拼貼（contact sheet）。
 *
 * 用法：
 *   node prepare-slides.js <slides資料夾> [--threshold 4] [--cols 3] [--rows 3] [--cell 480]
 *
 * 輸出（<slides資料夾>/_prepare/）：
 *   sheet_01.jpg ...   每張拼 cols×rows 張縮圖，格子順序為由左到右、由上到下
 *   manifest.json      kept（保留）、duplicates（重複→代表圖）、blank（空白）、sheets（每張拼貼含哪些檔）
 *
 * 去重：以 9×8 灰階 dHash 比對「相鄰」畫面，漢明距離 ≤ threshold 視為重複；
 * 使用 ffmpeg-static，不新增依賴。拼貼僅用來切段落與辨識講者換場，需要抄數字時再讀原圖。
 */
const path = require('path');
const fs = require('fs-extra');
const { spawn } = require('child_process');
const ffmpegPath = require('ffmpeg-static');

function parseArgs(argv) {
  const cli = { folder: null, threshold: 4, cols: 3, rows: 3, cell: 480 };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--threshold') cli.threshold = Number(argv[++i]);
    else if (a === '--cols') cli.cols = Number(argv[++i]);
    else if (a === '--rows') cli.rows = Number(argv[++i]);
    else if (a === '--cell') cli.cell = Number(argv[++i]);
    else if (!a.startsWith('--') && !cli.folder) cli.folder = a;
    else throw new Error(`未知參數: ${a}`);
  }
  if (!cli.folder) throw new Error('用法: node prepare-slides.js <slides資料夾> [--threshold N] [--cols N] [--rows N] [--cell px]');
  for (const k of ['threshold', 'cols', 'rows', 'cell']) {
    if (!Number.isFinite(cli[k]) || cli[k] < 0) throw new Error(`--${k} 需為非負數字`);
  }
  return cli;
}

function runFfmpeg(args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args, { stdio: ['ignore', capture ? 'pipe' : 'ignore', 'pipe'] });
    const chunks = [];
    let err = '';
    if (capture) p.stdout.on('data', (d) => chunks.push(d));
    p.stderr.on('data', (d) => { err += d.toString(); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(Buffer.concat(chunks));
      else reject(new Error(`ffmpeg 失敗 (${code}): ${err.split('\n').slice(-4).join(' ').trim()}`));
    });
  });
}

/** 9×8 灰階縮圖 → 64 bit dHash（字串 '0'/'1'）與平均亮度。 */
async function hashImage(file) {
  const buf = await runFfmpeg(
    ['-v', 'error', '-i', file, '-vf', 'scale=9:8:flags=area,format=gray', '-frames:v', '1', '-f', 'rawvideo', '-'],
    { capture: true },
  );
  if (buf.length < 72) throw new Error(`無法解碼圖片: ${file}`);
  let bits = '';
  let sum = 0;
  let min = 255;
  let max = 0;
  for (let y = 0; y < 8; y += 1) {
    for (let x = 0; x < 8; x += 1) {
      bits += buf[y * 9 + x] > buf[y * 9 + x + 1] ? '1' : '0';
    }
    for (let x = 0; x < 9; x += 1) {
      const v = buf[y * 9 + x];
      sum += v;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  return { bits, mean: sum / 72, range: max - min };
}

function hamming(a, b) {
  let d = 0;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) d += 1;
  return d;
}

async function buildSheet(files, folder, outFile, { cols, rows, cell }) {
  const cellH = Math.round((cell * 9) / 16);
  const inputs = files.flatMap((f) => ['-i', path.join(folder, f)]);
  const parts = files.map(
    (_, i) => `[${i}:v]scale=${cell}:${cellH}:force_original_aspect_ratio=decrease,pad=${cell}:${cellH}:(ow-iw)/2:(oh-ih)/2:black[c${i}]`,
  );
  const layout = files.map((_, i) => `${(i % cols) * cell}_${Math.floor(i / cols) * cellH}`).join('|');
  const stack = files.length === 1
    ? '[c0]null[out]'
    : `${files.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${files.length}:layout=${layout}:fill=black[out]`;
  const filter = `${parts.join(';')};${stack}`;
  await runFfmpeg(['-v', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-q:v', '4', outFile]);
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));
  const folder = path.resolve(cli.folder);
  if (!(await fs.pathExists(folder))) throw new Error(`找不到資料夾: ${folder}`);

  const images = (await fs.readdir(folder)).filter((f) => /\.(jpe?g|png)$/i.test(f)).sort();
  if (images.length === 0) throw new Error(`資料夾內沒有圖片: ${folder}`);

  const kept = [];
  const duplicates = {};
  const blank = [];
  let prev = null;
  for (const f of images) {
    const h = await hashImage(path.join(folder, f));
    if (h.range < 6) { // 幾乎單色：黑場／白場／過場
      blank.push(f);
      continue;
    }
    if (prev && hamming(prev.bits, h.bits) <= cli.threshold) {
      (duplicates[prev.file] = duplicates[prev.file] || []).push(f);
      continue;
    }
    prev = { file: f, bits: h.bits };
    kept.push(f);
  }

  const outDir = path.join(folder, '_prepare');
  await fs.emptyDir(outDir);
  const per = cli.cols * cli.rows;
  const sheets = [];
  for (let i = 0; i < kept.length; i += per) {
    const chunk = kept.slice(i, i + per);
    const name = `sheet_${String(sheets.length + 1).padStart(2, '0')}.jpg`;
    await buildSheet(chunk, folder, path.join(outDir, name), cli);
    sheets.push({ sheet: name, files: chunk });
  }

  const manifest = {
    folder: path.basename(folder),
    total: images.length,
    kept,
    duplicates,
    blank,
    sheets,
    grid: { cols: cli.cols, rows: cli.rows, order: '由左到右、由上到下' },
  };
  await fs.writeJson(path.join(outDir, 'manifest.json'), manifest, { spaces: 2 });

  const dupCount = Object.values(duplicates).reduce((n, a) => n + a.length, 0);
  console.log(`總數 ${images.length} → 保留 ${kept.length}、重複 ${dupCount}、空白 ${blank.length}`);
  console.log(`拼貼 ${sheets.length} 張，輸出: ${outDir}`);
}

main().catch((e) => {
  console.error(`錯誤: ${e.message}`);
  process.exit(1);
});
