---
name: studyexpertii-drm-decrypt
description: Use when working on StudyExpertII (國中/junior, E:\StudyExpertII) or GrandExpertII (高中/senior, F:\GrandExpertII) video DRM, decom99.dll/decom108.dll, license99/license108, the CR/J and CR/S video libraries, the QB108/QB99 encrypted quiz question banks for either app, or the local decrypt-server.js proxy that serves both apps' content as plain HTTP from one server (index.html for videos, exam.html for quizzes, both multi-track). Covers the full reverse-engineered key chains for both content types and both apps, the REA/Ghidra setup used to get there, and gotchas hit while building the decryptors.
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
- `E:\StudyExpertII\tools\decrypt-server.js` — local HTTP proxy, multi-track. Serves
  `E:\StudyExpertII\CR` as the primary web root (index.html, exam.html, shared assets,
  junior videos under `J/...`); a request whose first path segment is a track's own
  `crPrefix` (`S` for senior) is transparently routed to that track's own CR root
  (`F:\GrandExpertII\CR\S\...`) instead. Decrypts `*.mp4` on the fly (Range support) for
  whichever track a path resolves to, so `index.html` plays videos from either app
  unmodified. The `senior` track is registered only if `F:\GrandExpertII` exists on this
  machine — don't assume it's always present.
- `E:\StudyExpertII\tools\restart-server.bat` — double-click to kill whatever is on
  port 8787 and relaunch the server in a new window.
- `E:\StudyExpertII\tools\table.json` — the 203-entry string lookup table used by
  the key derivation (extracted from both DLLs; confirmed byte-identical between
  decom99 and decom108, and reused verbatim by GrandExpertII's copies too).
- `E:\StudyExpertII\CR\index.html` — merged video browser for both tracks. Junior
  entries in the embedded `D` array have no `"k"` field (JS treats missing `k` as
  `"junior"`); senior entries were appended with `"k":"senior"` and a `國中/高中` filter
  dropdown added. A backup of the pre-merge file is at `index.html.bak` in the same
  folder if this ever needs to be redone from scratch.
- `E:\StudyExpertII\CR\exam.html` — quiz UI with a 國中/高中 track dropdown that drives
  the bank dropdown via `GET /api/tracks` (returns only the tracks actually registered
  on this machine), so the UI self-adapts if GrandExpertII isn't present.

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

**Where masterKeyIndex actually lives (important for a 3rd app / a new decom108
build)**: it is NOT passed in from the caller and NOT derived from anything — it's a
literal hardcoded directly inside `decom99.dll`/`decom108.dll` itself, inside
`_AES_decomkey_decrypt`/`_AES_decomkey_encrypt`, as the first argument to an internal
`__getPKey(<constant>, ...)` call. Ghidra `procedure_pseudo_code` on that function
shows it immediately (`local_14 = __getPKey(0x89490ff,(int)local_34);` for
StudyExpertII's decom108.dll). `_WS_init_decrypt`'s own first parameter is a red
herring — it's unrelated plumbing, not the key index.
`decom99.dll` is byte-identical between StudyExpertII and GrandExpertII (same
SHA-256), so `masterKeyIndex=0x45002931` is shared by both apps' license99. But
`decom108.dll` differs (same size, same file date, different SHA-256) between the two
apps — each has its **own** hardcoded constant baked in at compile time. For
GrandExpertII: `masterKeyIndex = 0x7842c3d8` (found the same way: open
`F:\GrandExpertII\decom108.dll` with REA/Ghidra, `procedure_pseudo_code` on
`_AES_decomkey_decrypt`). Don't assume a 3rd app reuses either constant — always
check that specific copy of decom108.dll.
(A known-plaintext brute-force across the full 32-bit masterKeyIndex space — using
`{"version":"3.1` as the known first-CBC-block plaintext, since IV=0 means block 0
decrypt = plain ECB decrypt of ciphertext block 0 — was started as a fallback before
this was found, at ~90K tries/sec/worker across 8 workers (~1.5h total). It was killed
once the real answer was found by just reading the DLL; don't restart that unless a
future decom108.dll's own pseudocode is somehow unreadable.)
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

## GrandExpertII (高中/senior) — same chain, own keys, added as a second track

`F:\GrandExpertII` is the senior/高中 counterpart of StudyExpertII (國中/junior),
same vendor, same DRM/quiz schemes, own `decom99.dll`(identical)/`decom108.dll`
(different)/`license99`/`license108`/`wmcom99.dll`/`wmcom108.dll`. Videos live under
`F:\GrandExpertII\CR\S\<SUBJECT>\<YEAR>\<ID>\media\<SID>.mp4` (prefix `S` instead of
junior's `J`; same `<SID>=S+SUBJECT+YEAR+ID>` naming pattern as junior's `J...`).
QB108 lives under `F:\GrandExpertII\QB108\<SUBJECT>` (no QB99 for this app — directory
doesn't exist). Subjects partly overlap with junior (BI/CE/EA/EN/GE/HI/MA) and partly
differ (senior has CH/CV/PH/WI instead of junior's CV/PC — note CV appears on both).

`decrypt-server.js` registers `F:\GrandExpertII` as the `senior` track only if that
path exists (`fs.existsSync`) — don't hardcode an assumption it's always there.
`wmcom99.dll`/`wmcom108.dll` are a dead end: despite the `.dll` extension they're tiny
(432 bytes), not valid PE files, pure high-entropy blobs — don't waste time trying to
open them as executables again; the real masterKeyIndex is in decom108.dll itself (see
above), not in these.

**Known gap, not a bug**: some newer senior content (file dates ~2025, mostly but not
exclusively under subject `WI`, ~442 of 3803 videos have a 2023+ file date) uses a
content-key `serial` that isn't present in either `license99` or `license108` on this
machine — `getFileInfo()` correctly reports "no matching content key found" for these,
same as the pre-existing "unverified serials" caveat already documented below for
junior content. This means the installed license files are a snapshot that doesn't
cover every file physically present; it's not something the decryptor can fix without
a newer license file. Don't chase this as a decryption bug if a specific senior video
404s with that message — check the file's header serial against the loaded certs'
`Keys[].serial` first (see `tools/decrypt-server.js`'s `contentKeyForSerial`).

The `index.html` video list's `"m"` field is NOT duration — it's just the `.mp4`
file's size in MiB (`Math.round(bytes/1024/1024*10)/10`), confirmed by comparing exact
byte sizes against existing junior entries. No MP4 box parsing or ffprobe was needed
(and ffmpeg/ffprobe aren't installed on this machine) to generate the senior list —
plain `fs.statSync` was enough. If a real duration is ever wanted, it would require
decrypting enough of the file to read the `moov`/`mvhd` atom (CTR mode supports random
access: keystream block = `AES_encrypt(contentKey, 8-byte-BE-counter(=byteOffset/16)
|| nonce)`, so this doesn't require decrypting the whole file) — not implemented.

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
BI/CE/CV/EA/EN/GE/HI/MA/PC) for junior, and `F:\GrandExpertII\QB108\<SUBJECT>\<ID>.html`
(SUBJECT = BI/CE/CH/CV/EA/EN/GE/HI/MA/PH/WI, no QB99) for senior, are individually
AES-encrypted, self-contained quiz-question pages — NOT related to the video DRM chain
above. Each decrypts to a full HTML+JS page with an embedded `var exam = {...}` JSON
(question text, options, correct answers, explanations, type) and the page's own
`showExam()`/`getAnswer()`/`getAnswerType()`/`getOptionsNumber()`/`iframeInit()` JS
functions that the original app calls via its embedded WebBrowser control. QB99 exists
as a sibling directory under junior but is empty on this machine (no content
downloaded); GrandExpertII has no QB99 directory at all.

**Encryption**: `StudyExpertII.Module.EncryptionModule.DecryptAES256` (found by scanning
all 637 TypeDefs for a crypto-sounding name — `inspect_managed_members` on the whole
assembly, then grep type full_names for `crypt|cipher|aes|util|helper|tool`). Fully
static, no license file, no hardware binding at all, and confirmed shared verbatim
by GrandExpertII (same global key/IV decrypts its QB108 content too — same vendor
code, not re-derived per app):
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

**Serving it**: `decrypt-server.js` handles `/qb/<track>/<bank>/...` requests
(`<track>` = `junior`/`senior`, `<bank>` = `QB108`/`QB99`), separate from the per-track
`crRoot` used for videos: decrypts `.html` files on the fly with the AES scheme above,
injects `<base href="/qb/<track>/<bank>/">` into `<head>` since the decrypted page's
own relative asset paths (`./js/MathJax.js`) assume the bank root, not the subject
subfolder it physically lives in — without the injected `<base>` every question 404s
on its own MathJax/jQuery assets. Non-`.html` assets under these roots (the shared
`js/`, `fonts/`) are passed through unmodified. Also added `GET /api/tracks` (lists
which tracks are actually registered on this machine, with their available QB banks —
lets the UI self-adapt instead of hardcoding that GrandExpertII exists),
`GET /api/qb/<track>/<bank>` (list subject folders), and
`GET /api/qb/<track>/<bank>/<subject>` (list question IDs) for the quiz UI to build a
question list without the UI needing filesystem access itself. (Earlier, single-track
version of this used bare `/QB108/...` and `/api/qb/<bank>...` with no track segment —
if old links/bookmarks to that scheme ever surface, they need the `/qb/junior/` prefix
added.)

**Quiz UI**: `E:\StudyExpertII\CR\exam.html`, linked from `index.html`'s header
("評量測驗"). Has a 國中/高中 track dropdown (populated from `GET /api/tracks`) feeding a
bank dropdown, then picks N random question IDs from the chosen track/bank/subject,
loads each inside an `<iframe>` pointing at `/qb/<track>/<bank>/<subject>/<id>.html`
(same-origin, so `iframe.contentWindow.exam`/`.getAnswer()`/etc. are directly callable
— no postMessage needed), calls `showExam(1,0,0)` to show only the question, lets the
user pick option letters it renders itself (from `getOptionsNumber()`), then on submit
calls `showExam(1,1,1)` to reveal the real answer/explanation panel and grades by
comparing the user's `(A)(C)`-style letter string against `getAnswer()`'s text.
Free-response/題組 questions (`getOptionsNumber() === 0`) are shown ungraded — user
self-checks against the revealed explanation. 題組 (question-group) scoring only covers
the first child question (`_childExamIndex` defaults to 0 in the decrypted template);
this was a deliberate scope cut, not a bug — revisit only if per-child-question grading
is actually requested.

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

## App databases and the video → quiz mapping

`Data\StudyExpertII108.db`, `Data\StudyExpertIIQB108.db` and each video's `<SID>.db` are SQLCipher 3
(page 1024, reserve 48, PBKDF2-SHA1 x4000). The password is the constant set in
`SystemModule.Initialize` (copied into `tools/build-video-quiz.js`). The main DB holds account data:
don't dump rows from `User`/`Box`.

`tools/build-video-quiz.js` writes `tools/video-quiz.json` (per course: name, match level,
`SUBJECT/QuestionID` list) from `Question.RefCourse` ("course-second/..."), falling back to
`CourseReference`, then `Question.TopicIDs`. The server exposes it as `/api/videoquiz/<track>[/<video>]`.
Re-run it after the app updates its data. Senior was not built (F: not connected on 2026-12-30).
