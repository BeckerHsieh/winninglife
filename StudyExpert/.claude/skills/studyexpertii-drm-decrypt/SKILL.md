---
name: studyexpertii-drm-decrypt
description: Use when working on StudyExpertII's video DRM, decom99.dll/decom108.dll, license99/license108, the CR/J video library, the QB108/QB99 encrypted quiz question banks, or the local decrypt-server.js proxy that serves both as plain HTTP (index.html for videos, exam.html for quizzes). Covers the full reverse-engineered key chains for both content types, the REA/Ghidra setup used to get there, and gotchas hit while building the decryptors.
---

# StudyExpertII video DRM — reverse-engineered, decrypted, and served

This app (`E:\StudyExpertII\StudyExpertII.exe`) protects its "N2" smart-pen lecture
videos (under `E:\StudyExpertII\CR\J\...\media\*.mp4`, ~1.1TB / 3231 files) with a
custom DRM scheme implemented in `decom99.dll` / `decom108.dll`. This has been fully
reverse-engineered and independently reimplemented in plain Node.js — no dependency
on the original DLLs, no hardware/dongle check, no running the original app. This is
the user's own owned software/content; the work was done with their explicit,
escalating authorization (see session history for the exact asks).

**The deliverables already exist — don't redo this from scratch:**
- `E:\StudyExpertII\tools\decrypt-server.js` — local HTTP proxy that serves
  `E:\StudyExpertII\CR` as web root and decrypts `*.mp4` on the fly (with Range
  support), so `index.html` plays videos unmodified.
- `E:\StudyExpertII\tools\restart-server.bat` — double-click to kill whatever is on
  port 8787 and relaunch the server in a new window.
- `E:\StudyExpertII\tools\table.json` — the 203-entry string lookup table used by
  the key derivation (extracted from both DLLs; confirmed byte-identical between
  decom99 and decom108).

If asked to "make the videos play," "fix the server," or "decrypt more videos,"
start by reading `decrypt-server.js` — it already implements everything below.

## The full key chain (verified end-to-end on real files)

```
license99 / license108 (E:\StudyExpertII\, hex-encoded ciphertext)
  -> AES-256-CBC decrypt, IV = 16 zero bytes, key = masterKey
     masterKey = SHA256(lookupTableEncode(masterKeyIndex))
       masterKeyIndex = 0x45002931 for decom99 / license99
       masterKeyIndex = 0x089490ff for decom108 / license108
-> plaintext = "<cert JSON>@#$<hex RSA-SHA256 signature>" (split on "@#$")
-> cert = {"version": "...", "BoxID": "...", "expiry": ..., "Keys": [{"serial","value"}, ...]}

matchedIndex = digits found after the 2nd "." in cert.version, concatenated, base 10
  (NOT hardware-derived, despite the DLL naming this function check_pserial)
devicePrivateKey = SHA256(lookupTableEncode(matchedIndex))

contentKey = AES-256-ECB decrypt, no padding, key = devicePrivateKey,
             ciphertext = hex-decoded cert.Keys[].value matching the video's serial

video file (64-byte header + ciphertext):
  byte 0        = magic 0x32
  bytes 1-8     = nonce (used directly as the low 8 bytes of each CTR block)
  bytes 9       = algorithm-size selector (0x11 = 256-bit, seen in all samples so far)
  bytes 10-11   = key "serial" (little-endian uint16) -> selects cert.Keys[] entry
  bytes 12-15   = fixed trailer / repeat-count (0x00000001 in all samples so far)
  bytes 16-63   = zero padding
  bytes 64+     = AES-256-CTR ciphertext, counter relative to CONTENT start (byte 0
                  of ciphertext = counter 0), not to the absolute file offset.
                  keystream block = AES_encrypt(contentKey, 8-byte-BE-counter || nonce)
```

`lookupTableEncode(index)`: take the significant bytes of the 32-bit `index`
little-endian (1-4 bytes depending on magnitude), map each byte `b` to
`b > 202 ? (b+53)&0xff : b`, look that up in the 203-entry table (`table.json`), and
concatenate the resulting strings. SHA-256 the concatenated ASCII string for the key.

`check_boxid` (USB dongle / `CheckHDSerial` match against `cert.BoxID`) is a real gate
in the original DLL's `WS_init_decrypt`, but it is irrelevant here — this
reimplementation never calls it, since the math above doesn't need it.

## What's been proven vs. not yet proven

- Proven on real files: `license108`, serial `1005`, against two videos (9.5MB and
  718MB) — full, byte-exact MP4 box structure recovered both times.
- `license99`'s 53 keys have **not** been tested against any real file yet.
- Other subjects/years in the 3231-file corpus may use other serials. The server's
  `getFileInfo()` already handles this generically (reads the serial out of each
  file's own header, falls back to brute-forcing every known key if that serial
  isn't found, and validates with a `ftyp` check on the first block) — so new
  content should "just work," but hasn't been exhaustively verified.
- How `StudyExpertII.exe`'s managed (.NET) code actually loads/calls
  `decom99.dll`/`decom108.dll` was never found (no static P/Invoke exists; must be
  dynamic `LoadLibrary`). Not needed for the decryptor, but still an open question
  if anyone asks how the real app invokes it.

## decrypt-server.js gotchas already fixed — don't reintroduce them

- **Unhandled `'error'` on `req`/`res` crashes the whole process.** A client
  disconnecting mid-stream (seek, closed tab, `curl --max-time`) emits an `error`
  event; without a listener Node treats it as an uncaught exception and kills the
  server. Always keep `req.on("error", () => {})` / `res.on("error", () => {})`.
- Check `res.destroyed || res.writableEnded` before each `write()` in the streaming
  loop, and treat `drain`-wait as resolved on `close` too — otherwise an aborted
  connection can hang the loop waiting for a `drain` that never comes.
- Guard `bytesRead <= 0` in the read loop — an unexpected zero-length read would
  otherwise spin forever without advancing `pos`.
- CTR keystream counter is **content-relative** (starts at 0 at the first ciphertext
  byte, i.e. file offset 64), not the absolute file offset. This was the first wrong
  guess and cost a full brute-force re-check across both licenses before it was
  caught — don't redo that mistake.
- The video's AES content key must be looked up per-license: a given `serial` number
  can exist in both `license99` and `license108`'s `Keys` arrays but decrypt
  correctly under only one of them. Validate the chosen key against the first
  ciphertext block (`plaintext[4:8] === "ftyp"`) rather than assuming the license
  file based on which DLL is "paired" with it.

## QB108/QB99 quiz question banks ("評量考試") — separate, much simpler scheme

`E:\StudyExpertII\QB108\<SUBJECT>\<ID>.html` and `QB99\<SUBJECT>\<ID>.html` (SUBJECT =
BI/CE/CV/EA/EN/GE/HI/MA/PC) are individually AES-encrypted, self-contained quiz-question
pages — NOT related to the video DRM chain above. Each decrypts to a full HTML+JS page
with an embedded `var exam = {...}` JSON (question text, options, correct answers,
explanations, type) and the page's own `showExam()`/`getAnswer()`/`getAnswerType()`/
`getOptionsNumber()`/`iframeInit()` JS functions that the original app calls via its
embedded WebBrowser control. QB99 exists as a sibling directory but is empty on this
machine (no content downloaded).

**Encryption**: `StudyExpertII.Module.EncryptionModule.DecryptAES256` (found by scanning
all 637 TypeDefs for a crypto-sounding name — `inspect_managed_members` on the whole
assembly, then grep type full_names for `crypt|cipher|aes|util|helper|tool`). Fully
static, no license file, no hardware binding at all:
```
key = UTF8("abcdefghijklmnopqrstuvwxyz201403")   // 32 bytes -> AES-256
iv  = UTF8("8967317122545789")                   // 16 bytes
cipher = AES-256-CBC, PKCS7 padding
input  = Base64(ciphertext) for DecryptAES256; hex string for DecryptAES256FromHex (same key/iv/mode)
```
Resolved by reading the method's IL anchors (`ldstr` operands + `MemberRef` tokens
resolving to `RijndaelManaged`/`SymmetricAlgorithm.set_Key`/`set_IV`/`set_Mode`
(`1`=CBC)/`set_Padding`(`2`=PKCS7)/`CreateDecryptor`/`TransformFinalBlock`) — no native
disassembler needed, this is pure managed metadata inspection via
`inspect_managed_members` with `type_names` narrowed to the one type.

**Serving it**: `decrypt-server.js` now also handles `/QB108/...` and `/QB99/...`
requests (separate from the `CR` web root used for videos): decrypts `.html` files on
the fly with the AES scheme above, injects `<base href="/QB108/">` (or `/QB99/`) into
`<head>` since the decrypted page's own relative asset paths (`./js/MathJax.js`) assume
the bank root, not the subject subfolder it physically lives in — without the injected
`<base>` every question 404s on its own MathJax/jQuery assets. Non-`.html` assets under
these roots (the shared `js/`, `fonts/`) are passed through unmodified. Also added
`GET /api/qb/<bank>` (list subject folders) and `GET /api/qb/<bank>/<subject>` (list
question IDs) for the quiz UI to build a question list without the UI needing
filesystem access itself.

**Quiz UI**: `E:\StudyExpertII\CR\exam.html`, linked from `index.html`'s header
("評量測驗"). Picks N random question IDs from a chosen bank/subject, loads each inside
an `<iframe>` pointing at the server's decrypt route (same-origin, so
`iframe.contentWindow.exam`/`.getAnswer()`/etc. are directly callable — no postMessage
needed), calls `showExam(1,0,0)` to show only the question, lets the user pick option
letters it renders itself (from `getOptionsNumber()`), then on submit calls
`showExam(1,1,1)` to reveal the real answer/explanation panel and grades by comparing
the user's `(A)(C)`-style letter string against `getAnswer()`'s text. Free-response/題組
questions (`getOptionsNumber() === 0`) are shown ungraded — user self-checks against the
revealed explanation. 題組 (question-group) scoring only covers the first child question
(`_childExamIndex` defaults to 0 in the decrypted template); this was a deliberate scope
cut, not a bug — revisit only if per-child-question grading is actually requested.

## Ghidra/REA setup notes (if more decompilation is ever needed)

- Ghidra 12.2 lives at `E:\Tools\ghidra_12.2_PUBLIC` (installed on E: deliberately —
  C: was disk-space constrained). JDK 25 at
  `C:\Program Files\Microsoft\jdk-25.0.5.103-hotspot`. User-scope env vars
  `GHIDRA_INSTALL_DIR` / `JAVA_HOME` are already set.
- The REA MCP server process predates those env vars and will **not** pick them up
  without a full Claude Code restart — `open_binary`/`search_strings` with
  `provider_id: "ghidra"` will fail with `provider_unavailable` in an MCP call even
  though the env vars are correctly set. Use the standalone `rea` CLI instead (fresh
  process per invocation, inherits the current shell's env) until a restart happens.
- `rea decompile --procedure "<name>"` needs the cdecl-mangled leading underscore
  (e.g. `_AES_decomkey_decrypt`, `_WS_init_decrypt`) — the bare name silently matches
  nothing and returns `normalized_result: "undefined"` instead of erroring.
- `rea search-strings` doesn't exist; the command is `rea search <path> <pattern>
  --mode regex`.
- Re-running a CLI call with the same `--evidence_output` path fails ("Evidence file
  already exists"); delete it first or use a fresh filename each time.

## If asked to scale this to the whole 1.1TB library

The decision made in this session was **decrypt-on-demand via the local proxy**, not
batch-decrypting to a plaintext copy — E: doesn't have 1.1TB of free space to spare
for a duplicate, and in-place destructive overwrite was explicitly rejected as too
risky for an unverified-at-scale decryption path. Don't restart that batch-vs-proxy
discussion from zero; the proxy server already solves it. Only reopen the question if
the user asks for offline/portable copies of specific videos.
