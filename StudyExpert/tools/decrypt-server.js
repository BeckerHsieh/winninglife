// Local decrypt-on-the-fly HTTP server for StudyExpertII "N2" encrypted lecture videos.
// Serves E:\StudyExpertII\CR as the web root; *.mp4 files under it are decrypted
// on the fly (with HTTP Range support) so index.html can play them unmodified.
//
// Usage: node decrypt-server.js [port]
// Then open http://localhost:<port>/index.html

const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const ROOT = "E:\\StudyExpertII\\CR";
const TABLE_PATH = path.join(__dirname, "table.json");
const LICENSES = [
  { name: "license108", path: "E:\\StudyExpertII\\license108", masterKeyIndex: 0x089490ff },
  { name: "license99", path: "E:\\StudyExpertII\\license99", masterKeyIndex: 0x45002931 },
];
const PORT = parseInt(process.argv[2], 10) || 8787;

// Question-bank ("評量考試") content: each QB108/QB99/<subject>/<id>.html file is a
// self-contained quiz-question page encrypted with a fixed AES-256-CBC/PKCS7 scheme
// (StudyExpertII.Module.EncryptionModule.DecryptAES256), Base64-encoded. Recovered
// from the managed assembly's IL (hardcoded key/IV, no hardware binding involved).
const QB_ROOTS = {
  QB108: "E:\\StudyExpertII\\QB108",
  QB99: "E:\\StudyExpertII\\QB99",
};
const QB_AES_KEY = Buffer.from("abcdefghijklmnopqrstuvwxyz201403", "utf8");
const QB_AES_IV = Buffer.from("8967317122545789", "utf8");

function decryptQuestionHtml(base64CipherText, bank) {
  const decipher = crypto.createDecipheriv("aes-256-cbc", QB_AES_KEY, QB_AES_IV);
  const plain = Buffer.concat([decipher.update(Buffer.from(base64CipherText, "base64")), decipher.final()]).toString("utf8");
  // Fix relative asset paths (./js/MathJax.js etc.): the original app navigates with
  // the QB root as base URL regardless of which subject subfolder the question lives
  // in, so without this every subject-folder-nested question would 404 on ./js/*.
  return plain.replace(/<head>/i, `<head><base href="/${bank}/">`);
}

const table = JSON.parse(fs.readFileSync(TABLE_PATH, "utf8"));

function getPKeyString(index) {
  index = index >>> 0;
  const bytes = [index & 0xff, (index >>> 8) & 0xff, (index >>> 16) & 0xff, (index >>> 24) & 0xff];
  const n = bytes[3] !== 0 ? 4 : bytes[2] !== 0 ? 3 : bytes[1] !== 0 ? 2 : 1;
  let s = "";
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    const idx = b > 202 ? (b + 53) & 0xff : b;
    s += table[idx];
  }
  return s;
}
function getPKey(index) {
  return crypto.createHash("sha256").update(getPKeyString(index), "latin1").digest();
}
function ecbDecryptNoPad(key, data) {
  const d = crypto.createDecipheriv("aes-256-ecb", key, null);
  d.setAutoPadding(false);
  return Buffer.concat([d.update(data), d.final()]);
}
function matchedIndexFromVersion(ver) {
  const parts = ver.split(".");
  const rest = parts.slice(2).join("");
  return parseInt(rest.replace(/\D/g, ""), 10);
}

// Load and decrypt every license file at startup; each yields a cert + device private key.
const loadedLicenses = LICENSES.map((lic) => {
  const masterKey = getPKey(lic.masterKeyIndex);
  const licCipher = Buffer.from(fs.readFileSync(lic.path, "utf8").trim(), "hex");
  const d = crypto.createDecipheriv("aes-256-cbc", masterKey, Buffer.alloc(16, 0));
  d.setAutoPadding(false);
  const plain = Buffer.concat([d.update(licCipher), d.final()]).toString("latin1");
  const cert = JSON.parse(plain.split("@#$")[0]);
  const devicePrivateKey = getPKey(matchedIndexFromVersion(cert.version));
  return { name: lic.name, cert, devicePrivateKey };
});

function contentKeyForSerial(serial) {
  for (const lic of loadedLicenses) {
    const entry = lic.cert.Keys.find((k) => k.serial === String(serial));
    if (entry) return { key: ecbDecryptNoPad(lic.devicePrivateKey, Buffer.from(entry.value, "hex")), license: lic.name };
  }
  return null;
}

function ctrKeystream(key, counterVal, nonce8) {
  const counterBE = Buffer.alloc(8);
  counterBE.writeUInt32BE(Math.floor(counterVal / 0x100000000) >>> 0, 0);
  counterBE.writeUInt32BE(counterVal >>> 0, 4);
  const cipher = crypto.createCipheriv("aes-256-ecb", key, null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(Buffer.concat([counterBE, nonce8])), cipher.final()]);
}

// Cache of per-file {key, nonce, total} keyed by absolute path, since header parsing
// + key lookup + a block-0 plausibility check is wasted work on every byte-range request.
const fileInfoCache = new Map();

async function getFileInfo(absPath) {
  const cached = fileInfoCache.get(absPath);
  if (cached) return cached;

  const fd = await fsp.open(absPath, "r");
  try {
    const header = Buffer.alloc(64);
    await fd.read(header, 0, 64, 0);
    const nonce = header.subarray(1, 9);
    const headerSerial = header.readUInt16LE(10);
    const stat = await fd.stat();
    const total = stat.size - 64;

    const candidates = [];
    const direct = contentKeyForSerial(headerSerial);
    if (direct) candidates.push(direct);
    // Fall back to trying every known serial if the header's own serial doesn't resolve.
    if (candidates.length === 0) {
      for (const lic of loadedLicenses) {
        for (const entry of lic.cert.Keys) {
          candidates.push({ key: ecbDecryptNoPad(lic.devicePrivateKey, Buffer.from(entry.value, "hex")), license: lic.name });
        }
      }
    }

    let chosen = null;
    const block0Cipher = Buffer.alloc(16);
    await fd.read(block0Cipher, 0, 16, 64);
    for (const cand of candidates) {
      const ks = ctrKeystream(cand.key, 0, nonce);
      const plain = Buffer.from(block0Cipher.map((b, i) => b ^ ks[i]));
      if (plain.subarray(4, 8).toString("ascii") === "ftyp") {
        chosen = cand;
        break;
      }
    }
    if (!chosen) throw new Error("no matching content key found for " + absPath);

    const info = { key: chosen.key, nonce: Buffer.from(nonce), total };
    fileInfoCache.set(absPath, info);
    return info;
  } finally {
    await fd.close();
  }
}

async function writeDrained(res, buf) {
  if (res.destroyed || res.writableEnded) return;
  if (!res.write(buf)) {
    await new Promise((resolve) => {
      res.once("drain", resolve);
      res.once("close", resolve);
    });
  }
}

async function streamDecrypted(absPath, info, start, end, res) {
  // start/end are inclusive, in plaintext-content coordinates.
  const fd = await fsp.open(absPath, "r");
  try {
    const CHUNK = 1024 * 1024; // 1MB, multiple of 16
    let pos = Math.floor(start / 16) * 16; // aligned block start
    const alignedEnd = Math.ceil((end + 1) / 16) * 16; // aligned exclusive end
    const buf = Buffer.alloc(CHUNK);
    while (pos < alignedEnd) {
      if (res.destroyed || res.writableEnded) break; // client disconnected mid-stream
      const toRead = Math.min(CHUNK, alignedEnd - pos, info.total - pos);
      if (toRead <= 0) break;
      const { bytesRead } = await fd.read(buf, 0, toRead, 64 + pos);
      if (bytesRead <= 0) break; // avoid spinning forever if a read ever returns nothing
      const blocks = Math.ceil(bytesRead / 16);
      const ksAll = Buffer.alloc(blocks * 16);
      for (let b = 0; b < blocks; b++) {
        ctrKeystream(info.key, pos + b * 16, info.nonce).copy(ksAll, b * 16);
      }
      for (let i = 0; i < bytesRead; i++) buf[i] ^= ksAll[i];

      const chunkStart = pos;
      const chunkEnd = pos + bytesRead; // exclusive
      const sliceStart = Math.max(start, chunkStart) - chunkStart;
      const sliceEnd = Math.min(end + 1, chunkEnd) - chunkStart;
      if (sliceEnd > sliceStart) {
        await writeDrained(res, buf.subarray(sliceStart, sliceEnd));
      }
      pos += bytesRead;
    }
  } finally {
    await fd.close();
  }
}

const EXT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".js": "application/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".mp4": "video/mp4",
  ".woff": "font/woff",
};

function resolveSafe(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const rel = decoded.replace(/^\/+/, "") || "index.html";
  const abs = path.normalize(path.join(ROOT, rel));
  if (!abs.startsWith(path.normalize(ROOT))) return null;
  return abs;
}

// Matches /QB108/... or /QB99/..., splitting off the bank name and the rest of the path.
function resolveQB(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const m = /^\/(QB108|QB99)(\/.*)?$/.exec(decoded);
  if (!m) return null;
  const bank = m[1];
  const rel = (m[2] || "/").replace(/^\/+/, "");
  const bankRoot = QB_ROOTS[bank];
  const abs = path.normalize(path.join(bankRoot, rel));
  if (!abs.startsWith(path.normalize(bankRoot))) return null;
  return { bank, abs, rel };
}

const server = http.createServer(async (req, res) => {
  // A client disconnecting mid-stream (closed tab, seek, curl --max-time) emits
  // 'error'/'close' on req/res; without a handler Node treats it as an uncaught
  // exception and kills the whole process. Swallow it and let the request abort.
  req.on("error", () => {});
  res.on("error", () => {});
  let aborted = false;
  req.on("close", () => {
    aborted = true;
  });

  try {
    // Question-bank ("評量考試") API: list subjects, or list question IDs within a subject.
    const apiMatch = /^\/api\/qb\/(QB108|QB99)(?:\/([A-Za-z0-9]+))?\/?$/.exec(req.url.split("?")[0]);
    if (apiMatch) {
      const [, bank, subject] = apiMatch;
      const bankRoot = QB_ROOTS[bank];
      let body;
      try {
        if (!subject) {
          const entries = await fsp.readdir(bankRoot, { withFileTypes: true });
          body = entries.filter((e) => e.isDirectory() && e.name !== "js").map((e) => e.name);
        } else {
          const subjectDir = path.join(bankRoot, subject);
          const entries = await fsp.readdir(subjectDir, { withFileTypes: true });
          body = entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".html")).map((e) => e.name.replace(/\.html$/i, ""));
        }
      } catch {
        body = [];
      }
      const json = Buffer.from(JSON.stringify(body));
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": json.length });
      res.end(json);
      return;
    }

    // Question-bank content: QB108/QB99 encrypted quiz-question pages, decrypted on the fly.
    const qb = resolveQB(req.url);
    if (qb) {
      const ext = path.extname(qb.abs).toLowerCase();
      let data;
      try {
        data = await fsp.readFile(qb.abs);
      } catch {
        res.writeHead(404).end("not found");
        return;
      }
      if (ext === ".html") {
        let html;
        try {
          html = decryptQuestionHtml(data.toString("utf8").trim(), qb.bank);
        } catch (e) {
          res.writeHead(500).end("decrypt failed: " + e.message);
          return;
        }
        const buf = Buffer.from(html, "utf8");
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Content-Length": buf.length });
        if (req.method !== "HEAD") res.end(buf);
        else res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": EXT_TYPES[ext] || "application/octet-stream", "Content-Length": data.length });
      if (req.method !== "HEAD") res.end(data);
      else res.end();
      return;
    }

    const absPath = resolveSafe(req.url);
    if (!absPath) {
      res.writeHead(400).end("bad path");
      return;
    }
    const ext = path.extname(absPath).toLowerCase();

    if (ext !== ".mp4") {
      // Plain static file (index.html, thumbnails, css, js, etc).
      let data;
      try {
        data = await fsp.readFile(absPath);
      } catch {
        res.writeHead(404).end("not found");
        return;
      }
      res.writeHead(200, { "Content-Type": EXT_TYPES[ext] || "application/octet-stream", "Content-Length": data.length });
      if (req.method !== "HEAD") res.end(data);
      else res.end();
      return;
    }

    // Encrypted video: decrypt on the fly, with Range support.
    let info;
    try {
      info = await getFileInfo(absPath);
    } catch (e) {
      res.writeHead(404).end("video not found or no matching key: " + e.message);
      return;
    }

    let start = 0;
    let end = info.total - 1;
    let status = 200;
    const range = req.headers.range;
    if (range) {
      const m = /bytes=(\d*)-(\d*)/.exec(range);
      if (m) {
        if (m[1] !== "") start = parseInt(m[1], 10);
        if (m[2] !== "") end = parseInt(m[2], 10);
        else end = info.total - 1;
        status = 206;
      }
    }
    if (start > end || end >= info.total) {
      res.writeHead(416, { "Content-Range": `bytes */${info.total}` }).end();
      return;
    }

    const headers = {
      "Content-Type": "video/mp4",
      "Accept-Ranges": "bytes",
      "Content-Length": end - start + 1,
    };
    if (status === 206) headers["Content-Range"] = `bytes ${start}-${end}/${info.total}`;
    res.writeHead(status, headers);

    if (req.method === "HEAD") {
      res.end();
      return;
    }
    await streamDecrypted(absPath, info, start, end, res);
    res.end();
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end("server error: " + e.message);
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`StudyExpertII decrypt server listening on http://localhost:${PORT}/`);
  console.log(`Open http://localhost:${PORT}/index.html`);
});
