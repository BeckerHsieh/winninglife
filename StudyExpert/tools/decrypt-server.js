// Local decrypt-on-the-fly HTTP server for StudyExpertII (國中/junior) and, when present,
// GrandExpertII (高中/senior) encrypted lecture videos + QB108/QB99 quiz question banks.
// Serves E:\StudyExpertII\CR as the primary web root (index.html, exam.html, shared
// assets, and junior videos under J/...); senior videos under S/... are transparently
// routed to F:\GrandExpertII\CR\S instead. *.mp4 files are decrypted on the fly (with
// HTTP Range support) so index.html can play videos unmodified.
//
// Usage: node decrypt-server.js [port]
// Then open http://localhost:<port>/index.html

const http = require("http");
const fs = require("fs");
const fsp = fs.promises;
const path = require("path");
const crypto = require("crypto");

const TABLE_PATH = path.join(__dirname, "table.json");
const PORT = parseInt(process.argv[2], 10) || 8787;

// Each track's decom99.dll/decom108.dll hardcodes its own masterKeyIndex (found via
// Ghidra: __getPKey(<constant>, ...) inside _AES_decomkey_decrypt/_AES_decomkey_encrypt).
// decom99.dll is byte-identical between StudyExpertII and GrandExpertII, so license99's
// masterKeyIndex (0x45002931) is shared; decom108.dll differs per app/build and therefore
// has a different masterKeyIndex for GrandExpertII's license108.
const TRACKS = {
  junior: {
    label: "國中",
    crRoot: "E:\\StudyExpertII\\CR",
    crPrefix: "J",
    qbRoots: { QB108: "E:\\StudyExpertII\\QB108", QB99: "E:\\StudyExpertII\\QB99" },
    licenses: [
      { name: "license108", path: "E:\\StudyExpertII\\license108", masterKeyIndex: 0x089490ff },
      { name: "license99", path: "E:\\StudyExpertII\\license99", masterKeyIndex: 0x45002931 },
    ],
  },
};
if (fs.existsSync("F:\\GrandExpertII")) {
  TRACKS.senior = {
    label: "高中",
    crRoot: "F:\\GrandExpertII\\CR",
    crPrefix: "S",
    qbRoots: { QB108: "F:\\GrandExpertII\\QB108" },
    licenses: [
      { name: "license108", path: "F:\\GrandExpertII\\license108", masterKeyIndex: 0x7842c3d8 },
      { name: "license99", path: "F:\\GrandExpertII\\license99", masterKeyIndex: 0x45002931 },
    ],
  };
}

// Question-bank ("評量考試") content: each QB108/QB99/<subject>/<id>.html file is a
// self-contained quiz-question page encrypted with a fixed AES-256-CBC/PKCS7 scheme
// (StudyExpertII.Module.EncryptionModule.DecryptAES256), Base64-encoded. Recovered
// from the managed assembly's IL (hardcoded key/IV, no hardware binding involved).
// Confirmed shared verbatim by GrandExpertII too (same vendor code, same global key).
const QB_AES_KEY = Buffer.from("abcdefghijklmnopqrstuvwxyz201403", "utf8");
const QB_AES_IV = Buffer.from("8967317122545789", "utf8");

function decryptQuestionHtml(base64CipherText, trackId, bank) {
  const decipher = crypto.createDecipheriv("aes-256-cbc", QB_AES_KEY, QB_AES_IV);
  const plain = Buffer.concat([decipher.update(Buffer.from(base64CipherText, "base64")), decipher.final()]).toString("utf8");
  // Fix relative asset paths (./js/MathJax.js etc.): the original app navigates with
  // the QB root as base URL regardless of which subject subfolder the question lives
  // in, so without this every subject-folder-nested question would 404 on ./js/*.
  return plain.replace(/<head>/i, `<head><base href="/qb/${trackId}/${bank}/">`);
}

const table = JSON.parse(fs.readFileSync(TABLE_PATH, "utf8"));

// Which questions belong to which lecture video; made by build-video-quiz.js.
let videoQuiz = {};
try {
  videoQuiz = JSON.parse(fs.readFileSync(path.join(__dirname, "video-quiz.json"), "utf8"));
} catch (e) {
  console.warn("video-quiz.json not loaded (run build-video-quiz.js): " + e.message);
}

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

// Load and decrypt every license file at startup, per track; each yields a cert + device
// private key. Serials can collide across tracks, so license lookups never cross tracks.
for (const track of Object.values(TRACKS)) {
  track.loadedLicenses = track.licenses.map((lic) => {
    const masterKey = getPKey(lic.masterKeyIndex);
    const licCipher = Buffer.from(fs.readFileSync(lic.path, "utf8").trim(), "hex");
    const d = crypto.createDecipheriv("aes-256-cbc", masterKey, Buffer.alloc(16, 0));
    d.setAutoPadding(false);
    const plain = Buffer.concat([d.update(licCipher), d.final()]).toString("latin1");
    const cert = JSON.parse(plain.split("@#$")[0]);
    const devicePrivateKey = getPKey(matchedIndexFromVersion(cert.version));
    return { name: lic.name, cert, devicePrivateKey };
  });
}

function contentKeyForSerial(trackId, serial) {
  for (const lic of TRACKS[trackId].loadedLicenses) {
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

async function getFileInfo(absPath, trackId) {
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
    const direct = contentKeyForSerial(trackId, headerSerial);
    if (direct) candidates.push(direct);
    // Fall back to trying every known serial (within this track only) if the header's
    // own serial doesn't resolve.
    if (candidates.length === 0) {
      for (const lic of TRACKS[trackId].loadedLicenses) {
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

// Resolves a request path to {abs, trackId} for both static files (index.html, exam.html,
// thumbnails, shared assets - which live under the junior CR root) and videos. A path
// whose first segment matches a track's own crPrefix (J or S) is routed to that track's
// CR root instead, so "/S/..." transparently reaches F:\GrandExpertII\CR\S\...
function resolveSafe(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const rel = decoded.replace(/^\/+/, "") || "index.html";
  const firstSeg = rel.split("/")[0];
  for (const [trackId, track] of Object.entries(TRACKS)) {
    if (firstSeg === track.crPrefix) {
      const abs = path.normalize(path.join(track.crRoot, rel));
      if (!abs.startsWith(path.normalize(track.crRoot))) return null;
      return { abs, trackId };
    }
  }
  const abs = path.normalize(path.join(TRACKS.junior.crRoot, rel));
  if (!abs.startsWith(path.normalize(TRACKS.junior.crRoot))) return null;
  return { abs, trackId: "junior" };
}

// Matches /qb/<track>/<bank>/..., splitting off the track, bank name, and the rest.
function resolveQB(urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const m = /^\/qb\/([A-Za-z0-9]+)\/(QB108|QB99)(\/.*)?$/.exec(decoded);
  if (!m) return null;
  const [, trackId, bank] = m;
  const track = TRACKS[trackId];
  if (!track || !track.qbRoots[bank]) return null;
  const rel = (m[3] || "/").replace(/^\/+/, "");
  const bankRoot = track.qbRoots[bank];
  const abs = path.normalize(path.join(bankRoot, rel));
  if (!abs.startsWith(path.normalize(bankRoot))) return null;
  return { trackId, bank, abs, rel };
}

const server = http.createServer(async (req, res) => {
  // A client disconnecting mid-stream (closed tab, seek, curl --max-time) emits
  // 'error'/'close' on req/res; without a handler Node treats it as an uncaught
  // exception and kills the whole process. Swallow it and let the request abort.
  req.on("error", () => {});
  res.on("error", () => {});
  req.on("close", () => {});

  try {
    // Track list, for the UI to discover what's available on this machine.
    if (req.url.split("?")[0] === "/api/tracks") {
      const body = Object.fromEntries(Object.entries(TRACKS).map(([id, t]) => [id, { label: t.label, qbBanks: Object.keys(t.qbRoots) }]));
      const json = Buffer.from(JSON.stringify(body));
      res.writeHead(200, { "Content-Type": "application/json", "Content-Length": json.length });
      res.end(json);
      return;
    }

    // Video-to-quiz API: summary for every video of a track, or one video's questions.
    const vqMatch = /^\/api\/videoquiz\/([A-Za-z0-9]+)(?:\/([A-Za-z0-9]+))?\/?$/.exec(req.url.split("?")[0]);
    if (vqMatch) {
      const [, trackId, videoId] = vqMatch;
      const videos = videoQuiz[trackId] || {};
      let body;
      if (videoId) {
        const v = videos[videoId.toUpperCase()];
        body = v ? { name: v.name, level: v.level, questions: v.questions.map((q) => q.split("/")) } : { name: "", level: 0, questions: [] };
      } else {
        body = Object.fromEntries(Object.entries(videos).map(([id, v]) => [id, [v.name, v.level, v.questions.length]]));
      }
      const json = Buffer.from(JSON.stringify(body));
      res.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Content-Length": json.length });
      res.end(json);
      return;
    }

    // Question-bank ("評量考試") API: list subjects, or list question IDs within a subject.
    const apiMatch = /^\/api\/qb\/([A-Za-z0-9]+)\/(QB108|QB99)(?:\/([A-Za-z0-9]+))?\/?$/.exec(req.url.split("?")[0]);
    if (apiMatch) {
      const [, trackId, bank, subject] = apiMatch;
      const track = TRACKS[trackId];
      let body = [];
      if (track && track.qbRoots[bank]) {
        const bankRoot = track.qbRoots[bank];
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
          html = decryptQuestionHtml(data.toString("utf8").trim(), qb.trackId, qb.bank);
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

    const resolved = resolveSafe(req.url);
    if (!resolved) {
      res.writeHead(400).end("bad path");
      return;
    }
    const { abs: absPath, trackId } = resolved;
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
      info = await getFileInfo(absPath, trackId);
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
  console.log(`Tracks available: ${Object.keys(TRACKS).join(", ")}`);
  console.log(`Open http://localhost:${PORT}/index.html`);
});
