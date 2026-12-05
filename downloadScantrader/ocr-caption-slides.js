#!/usr/bin/env node
/**
 * 黑底白字「字幕／重點摘要」畫面 → 直接擷取文字（不需掛圖檔）
 *
 * 用法：
 *   node ocr-caption-slides.js <slides資料夾> [--from N] [--to N] [--out 輸出.txt]
 *
 *   --from / --to  依檔名最後的流水號（如 20261124_00392.jpg 的 392）限定範圍
 *   --out          輸出文字檔（預設印到 stdout）
 *
 * 做法：用 ffmpeg 把「接近純白」的像素留下、其餘轉白（去除背景浮動數字），
 * 再以 tesseract.js（chi_tra）辨識；相鄰且內容高度相似的畫面（逐字浮現造成）只保留較長者。
 * 輸出每行格式：<流水號>\t<文字>。OCR 仍可能有錯字，請對照原圖校正後再寫入計畫。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

function parseArgs(argv) {
  const opts = { dir: null, from: 0, to: Infinity, out: null, threshold: 225 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--from') opts.from = Number(argv[++i]);
    else if (a === '--to') opts.to = Number(argv[++i]);
    else if (a === '--out') opts.out = argv[++i];
    else if (a === '--threshold') opts.threshold = Number(argv[++i]);
    else if (!opts.dir) opts.dir = a;
  }
  return opts;
}

function bigrams(s) {
  const set = new Map();
  for (let i = 0; i < s.length - 1; i++) {
    const g = s.slice(i, i + 2);
    set.set(g, (set.get(g) || 0) + 1);
  }
  return set;
}

function dice(a, b) {
  if (!a || !b) return 0;
  const A = bigrams(a);
  const B = bigrams(b);
  let inter = 0;
  for (const [g, n] of A) inter += Math.min(n, B.get(g) || 0);
  const total = Math.max(a.length - 1, 0) + Math.max(b.length - 1, 0);
  return total === 0 ? 0 : (2 * inter) / total;
}

function normalize(text) {
  // tesseract 的中文會在字間插空白，把「非英數兩側」的空白去掉
  let t = String(text || '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < 3; i++) t = t.replace(/([^A-Za-z0-9.%,]) ([^A-Za-z0-9.%,])/g, '$1$2');
  return t;
}

function findLangPath() {
  const candidates = [process.cwd(), path.join(__dirname, '..'), __dirname];
  return candidates.find((d) => fs.existsSync(path.join(d, 'chi_tra.traineddata'))) || null;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.dir) {
    console.error('用法: node ocr-caption-slides.js <slides資料夾> [--from N] [--to N] [--out 輸出.txt]');
    process.exit(1);
  }
  const dir = path.resolve(opts.dir);
  const files = fs
    .readdirSync(dir)
    .filter((f) => /\.(jpe?g|png)$/i.test(f))
    .map((f) => ({ f, n: Number((f.match(/_(\d+)\.[a-z]+$/i) || [])[1]) }))
    .filter((x) => Number.isFinite(x.n) && x.n >= opts.from && x.n <= opts.to)
    .sort((a, b) => a.n - b.n);
  if (files.length === 0) {
    console.error('指定範圍內沒有圖片');
    process.exit(1);
  }

  const ffmpeg = require('ffmpeg-static');
  const { createWorker } = require('tesseract.js');
  const langPath = findLangPath();
  const worker = await createWorker('chi_tra', 1, langPath ? { langPath, gzip: false } : {});
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'caption-ocr-'));
  const rows = [];

  try {
    for (const { f, n } of files) {
      const png = path.join(tmp, `${n}.png`);
      execFileSync(
        ffmpeg,
        ['-y', '-loglevel', 'error', '-i', path.join(dir, f), '-vf', `format=gray,lut=y='if(gt(val,${opts.threshold}),0,255)'`, png],
        { stdio: 'ignore' }
      );
      const { data } = await worker.recognize(png);
      const text = normalize(data && data.text);
      if (text) rows.push({ n, text });
    }
  } finally {
    await worker.terminate();
    fs.rmSync(tmp, { recursive: true, force: true });
  }

  // 相鄰相似（逐字浮現）只保留較長者
  const merged = [];
  for (const r of rows) {
    const last = merged[merged.length - 1];
    if (last && dice(last.text.replace(/\s/g, ''), r.text.replace(/\s/g, '')) >= 0.6) {
      if (r.text.length >= last.text.length) merged[merged.length - 1] = r;
    } else {
      merged.push(r);
    }
  }

  const output = merged.map((r) => `${String(r.n).padStart(5, '0')}\t${r.text}`).join('\n') + '\n';
  if (opts.out) {
    fs.writeFileSync(path.resolve(opts.out), output, 'utf8');
    console.error(`已輸出 ${merged.length} 句（原 ${files.length} 張）→ ${path.resolve(opts.out)}`);
  } else {
    process.stdout.write(output);
  }
}

main().catch((err) => {
  console.error('錯誤:', err.message);
  process.exit(1);
});
