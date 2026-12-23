# Scantrader 影片下載器

下載 [我是金錢爆「速效錠」](https://scantrader.com/u/77340) 頻道的所有影片。

## 前置需求

- Node.js 18+
- ffmpeg（下載 HLS 串流必須）：https://ffmpeg.org/download.html

## 安裝

```bash
cd downloadScantrader
npm install
npm run install-browser   # 安裝 Playwright Chromium
```

## 使用方式

### 下載整個頻道所有影片
```bash
node index.js
```

### 只下載單篇文章
```bash
node index.js --article https://scantrader.com/article/019efe1021b30000122cdd000000000000
```

下載完成後會顯示檔案大小與影片時長，例如：`[完成] 0001_xxx.mp4 (512.3 MB, 34:02)`
可用這行快速確認是否抓到完整影片（例如你這支約 34 分鐘）。

若遠端 HLS 因 ffmpeg 與 CDN/TLS 相容性導致 mp4 封裝失敗，程式仍會改走 `.ts` 暫存與後處理流程，但後處理完成後不保留原始影像檔。

### 每日排程：只下載當天影片並整理 slide 目錄

```powershell
# 手動執行（等同排程 ScantraderDaily，週一至週五 19:00）
powershell -NoProfile -ExecutionPolicy Bypass -File .\runDailySlides.ps1
```

- 設定 `DOWNLOAD_TODAY_ONLY=1` 時，`index.js` 只處理標題含今天日期（`2026.11.24` / `2026.1124` / `2026-11-24`）的文章；連續 3 篇非當天即停止掃描。
- 下載完成後，將 `downloads\slides` 內當天的圖片移到 `downloads\slides_MMDD`；紀錄寫入 `daily-YYYYMMDD.log`。
- session 過期時需先執行 `runDownload_login.bat` 重新登入。

### 顯示瀏覽器視窗（方便除錯）
```bash
node index.js --no-headless
```

### 獨立腳本：SRT 彙整
```bash
node .\downloadScantrader\summarize-srt.js <srt檔案或資料夾> [輸出md檔]
```

PowerShell 路徑若包含 `#`、`(`、`)`、空白，請用單引號包住參數：
```bash
node .\downloadScantrader\summarize-srt.js '.\downloads\0001_xxx\asr' 'xx.md'
```

### 獨立腳本：簡報擷取（mp4/ts）
```bash
node .\downloadScantrader\extract-slides.js <mp4/ts檔案或資料夾>
```

PowerShell 同樣建議：
```bash
node .\downloadScantrader\extract-slides.js '.\downloads\0001_xxx.ts'
```

可直接指定擷取張數參數（不依賴環境變數）：
```bash
node .\downloadScantrader\extract-slides.js '.\downloadScantrader\downloads\0001_xxx.ts' --max-frames 800 --min-frames 600 --interval 1
```

若要在 PowerShell 設定環境變數，請用：
```bash
$env:SLIDE_MAX_FRAMES='800'
$env:SLIDE_MIN_FRAMES='600'
$env:SLIDE_FALLBACK_INTERVAL_SECONDS='1'
node .\downloadScantrader\extract-slides.js '.\downloadScantrader\downloads\0001_xxx.ts'
```

### 獨立腳本：批次處理影片 + 對應 SRT + 總索引
```bash
node .\downloadScantrader\batch-media-process.js <資料夾或影片檔> [索引md輸出路徑]
```

### 獨立腳本：重點簡報篩選並寫入 Obsidian 彙整

從 `slides_*` 這類原始簡報擷取資料夾（無 OCR/無 markdown 的大量 jpg 幀）裡，自動去除近重複畫面、用 OCR 文字/數據豐富度＋股票代碼命中挑出「重點」slide，並可選擇寫入外部的 Obsidian 個人筆記 vault。

第一步：只產生候選報告，**不會**動到 vault，可重複執行：
```bash
node .\downloadScantrader\curate-key-slides.js '.\downloadScantrader\downloads\slides_0915' --date 2026.0915 --report-only
```
執行後會在該資料夾內產生 `curate-report.md`（人可讀摘要）與 `curate-report.json`（完整資料），請先檢視品質再進到下一步。

第二步：確認報告內容沒問題後，寫入 vault（會複製圖片到 `stock\slides\`、更新 `0000_2026大盤.md` 對應日期區塊，並同步更新 OCR 辨識出的股票代碼所對應的個股 `.md`）：
```bash
node .\downloadScantrader\curate-key-slides.js '.\downloadScantrader\downloads\slides_0915' --date 2026.0915 --apply --vault 'D:\DOC\OneDrive - Chunghwa Telecom Co., Ltd\0.Project\0.winninglife\stock'
```

若不想每次都輸入 `--vault`，可設定環境變數（PowerShell）：
```bash
$env:SCANTRADER_VAULT_PATH = 'D:\DOC\OneDrive - Chunghwa Telecom Co., Ltd\0.Project\0.winninglife\stock'
```

其他可用參數：`--top-n N`（只取分數最高的 N 張）、`--min-score N`（篩選分數門檻）、`--ssim-threshold 0.92`（近重複判定的相似度門檻）、`--dry-run`（apply 模式下只顯示會做的變更，不實際寫入）、`--force-recompute`（apply 時忽略既有報告快取重新計算）、`--backup`（預設不備份；加此參數才會建立 `.bak` 備份）。

> 注意：`--apply` 會寫入 repo 之外、不受 git 版控的 Obsidian vault 檔案（`0000_2026大盤.md` 與個股 `.md`）。預設不備份（加 `--backup` 才會備份成 `<檔名>.bak-<timestamp>`）；若日期在大盤.md 裡找不到或有多筆符合，會在任何寫入前直接中止。

### 獨立腳本：依整理計畫寫入 Obsidian vault（organize-slides-to-vault.js）
把逐張檢視過的 `slides_*` 摘要（講者段落、圖片、重點條列、摘要來源）與個股檔圖片寫入 vault；可重複執行（以 `<!-- slides-organizer:日期 -->` 標記取代既有區塊，不會重複新增）。

```bash
# 1. 產生計畫骨架（讀 curate-report.json，沒有則列出資料夾內圖片）
node .\downloadScantrader\organize-slides-to-vault.js --init .\downloadScantrader\downloads\slides_1002 --date 2026.1002
# 2. 逐張檢視圖片後，編輯 downloadScantrader\plans\slides_1002.json（sections / bullets / stockEntries / source），可參考該檔範例
# 3. 先 dry-run 預覽，再正式寫入
node .\downloadScantrader\organize-slides-to-vault.js .\downloadScantrader\plans\slides_1002.json --dry-run
node .\downloadScantrader\organize-slides-to-vault.js .\downloadScantrader\plans\slides_1002.json
```

- vault 路徑用 `--vault` 或環境變數 `SCANTRADER_VAULT_PATH`；預設不備份（`--backup` 才備份）。
- bullets 內以 `[[@6488|環球晶]]` 表示個股連結，會依 vault 檔名轉成 `[[6488環球晶|環球晶]]`。
- 找不到個股檔時會直接新增「股票代號＋中文名稱.md」（例如 `2303聯電.md`）並插入圖片；中文名稱取 `stockEntries[].name`，其次取 `[[@代號|名稱]]` 的顯示名稱，兩者都沒有則無法命名，該股退回純文字並註明「尚無個股檔」。只被連結、沒有圖片的股票會建立空白個股檔。
- `source`（摘要來源）為必填；找不到 `--date` 對應區塊時在任何寫入前中止。
- npm：`npm run organize-slides -- <plan.json>`
- 黑底白字的「字幕／重點摘要」畫面不掛圖檔，改用 `ocr-caption-slides.js` 擷取文字（見下節），整理成 bullets 後該段 `images` 留空。
- 計畫檔可加 `imageNotes: { "圖檔名": "文字" | ["文字", …] }`：把對應的 OCR／字幕文字以引用區塊（`> `）寫在大盤區塊該圖正下方（圖檔須出現在某個 `sections[].images`）；字幕文字依內容歸到相關個股圖下，而非獨立成段。

### 獨立腳本：黑底白字字幕畫面擷取文字（ocr-caption-slides.js）
```bash
node .\downloadScantrader\ocr-caption-slides.js .\downloadScantrader\downloads\slides_1124 --from 392 --out .\caption.txt
```
- 依檔名流水號範圍（`--from` / `--to`）處理；以 ffmpeg 二值化去除背景數字後用 tesseract.js（chi_tra）辨識，逐字浮現的相鄰畫面自動合併，輸出 `<流水號>\t<文字>`。
- OCR 仍可能有錯字，寫入計畫前須對照原圖校正；`--threshold N`（預設 225）可調白字門檻。
- npm：`npm run ocr-captions -- <slides資料夾> --from N`

### 獨立腳本：把 Obsidian vault 發佈成手機可看的網站（publish-vault.js）
用 [Quartz](https://quartz.jzhao.xyz/)（v5）把 vault 建置成靜態網站（保留 `[[wikilink]]`、`![[圖片]]`、反向連結與搜尋），再部署到 Cloudflare（預設為 Workers 靜態資產 `*.workers.dev`；加 `--pages` 則部署到 Pages `*.pages.dev`），手機用瀏覽器唯讀查閱。Quartz 放在 repo 之外（`D:\quartz-site`），vault 不會上傳到 GitHub，也不會被修改。

目前環境：網址 `https://winninglife.poyenhsieh.workers.dev`，Worker 名稱 `winninglife`，前面有 Cloudflare Access（email 一次性驗證碼）。

#### 日常操作：更新手機版
vault 有變動後（例如用 `organize-slides-to-vault.js` 寫入之後），在專案根目錄執行：

```bash
node .\downloadScantrader\publish-vault.js --build-only   # 選用：只建置到 D:\quartz-site\public，先在本機確認
node .\downloadScantrader\publish-vault.js                # 建置並部署（約 1 分鐘；只上傳有變動的檔案）
```

- 不會自動觸發，由你決定何時發佈（會把整個 vault 上傳到 Cloudflare）。
- **發佈前一律先更新股價頁**：先執行 vault 內的 `stock_quote.py` 重新產生 `stock_quote.html`（本機須帶參數：`python stock_quote.py "<vault>/0.stockBase.base" "<vault>/stock_quote.html"`，預設 base 路徑是另一台電腦的 `D:\DOC\...`），再執行 `publish-vault.js`。
- vault 根目錄的獨立 `.html`（例如 `stock_quote.html` 股價追蹤頁）會在建置後以原檔名複製到輸出一併部署，網址為 `/stock_quote.html`（Quartz 本身只會輸出無副檔名的 `/stock_quote`）。
- 前提：下方「一次性設定」的環境變數已永久設定，且 `npx wrangler whoami` 顯示已登入。
- 手機（Android Chrome）開上面的網址；第一次輸入 email 收驗證碼登入，之後一段時間內不用再登入。根網址會自動導向 `0000_2026大盤`。
- npm：`npm run publish-vault`
- 第一次部署約需 13 分鐘（約 1.3 GB／3,000 個檔案）；之後只上傳有變動的檔案，通常不到 1 分鐘。Cloudflare 單檔上限 25 MiB。

#### 參數與環境變數
| 參數 | 環境變數 | 說明 |
|------|----------|------|
| `--vault <path>` | `SCANTRADER_VAULT_PATH` | vault 路徑（與 `organize-slides-to-vault.js` 共用）|
| `--site <path>` | `QUARTZ_SITE_PATH` | Quartz 專案資料夾（`D:\quartz-site`）|
| `--project <name>` | `CF_PAGES_PROJECT` | Worker 名稱（`--pages` 時為 Pages 專案名）|
| `--home <筆記名>` | `PUBLISH_HOME_PAGE` | 首頁導向的筆記，預設 `0000_2026大盤` |
| `--build-only` | — | 只建置，不部署 |
| `--pages` | — | 改用 `wrangler pages deploy` |
| `--dry-run` | — | 只列出會執行的指令 |

#### 一次性設定（已在這台電腦完成；換電腦或重裝時照做）
1. 安裝 Quartz：
   ```bash
   git clone --depth 1 https://github.com/jackyzha0/quartz D:\quartz-site
   cd D:\quartz-site; npm i
   Copy-Item quartz.config.default.yaml quartz.config.yaml
   ```
2. 調整 `D:\quartz-site\quartz.config.yaml`（見下方「Quartz 設定」）。
3. 修改 `D:\quartz-site\quartz\util\glob.ts`：把 `gitignore: true` 改成 `gitignore: false`（原因見下方疑難排解；腳本建置前會檢查，沒改會直接中止）。
4. 登入 Cloudflare（會開瀏覽器，需在逾時前按 Allow）：`cd D:\quartz-site; npx wrangler login`，再用 `npx wrangler whoami` 確認。
5. Cloudflare 存取控制（網站含個人交易筆記，**部署前先設好**）：Zero Trust → Access → Applications → Add an application → Self-hosted，Application domain 填 `winninglife.poyenhsieh.workers.dev`，Policy 為 Allow、Include 選 Emails 填本人 email（One-time PIN）。Worker 設定裡的 Preview URLs 建議關閉（目前實測預覽網址同樣被 Access 擋住，但新增的預覽網址未逐一驗證）。
6. 永久設定環境變數（PowerShell，設完需重開視窗才生效）：
   ```bash
   [Environment]::SetEnvironmentVariable('QUARTZ_SITE_PATH','D:\quartz-site','User')
   [Environment]::SetEnvironmentVariable('CF_PAGES_PROJECT','winninglife','User')
   [Environment]::SetEnvironmentVariable('SCANTRADER_VAULT_PATH','D:\DOC\OneDrive - Chunghwa Telecom Co., Ltd\0.Project\0.winninglife\stock','User')
   ```
7. 驗證：用無痕視窗開網址，應先看到 Cloudflare 登入頁而不是筆記；登入後點大盤裡的個股連結、確認圖片有顯示。

#### Quartz 設定（`quartz.config.yaml`，在 Quartz 資料夾內，不在本 repo）
- `locale: zh-TW`、`baseUrl: winninglife.poyenhsieh.workers.dev`（不含 `https://`）、`analytics: null`、footer 的 `links: {}`。
- `ignorePatterns` 加上 `.git`、`.trash`。
- `configuration.frontmatter.delimiters: "+++"`：vault 沒有成對 `---` 的 frontmatter，但大量個股檔開頭有單獨一條 `---`（置頂區與新文章的分隔），Quartz 預設會把整份內容當 YAML 解析而中止建置。
- `created-modified-date` 的 `priority` 拿掉 `git`（vault 的 git 沒追蹤這些檔案，只會洗警告）。
- `@quartz-community/og-image` 設為 `enabled: false`（中文網站不需要，也加快建置）。

#### 疑難排解
| 現象 | 原因與處理 |
|------|------------|
| 根網址 404（登入後） | vault 沒有 `index.md`，Quartz 不產生首頁。腳本會自動補 `index.html` 導向首頁筆記；若仍 404，確認 `--home` 的筆記存在，並重新發佈 |
| 頁面圖片顯示「could not be found」／網站沒有圖片 | Quartz 預設遵守 vault 的 `.gitignore`（`slides`、`*.jpg`）。確認 `quartz/util/glob.ts` 是 `gitignore: false`；更新或重裝 Quartz 後需重做，腳本沒改會中止並提示 |
| 建置中止：`Invalid frontmatter … flow indicator` | 個股檔開頭的單獨 `---` 被當成 frontmatter。確認設定有 `frontmatter.delimiters: "+++"`；不要為了建置去改 vault |
| `You are not authenticated` | 執行 `npx wrangler login`（在 `D:\quartz-site`）。出現 `Timed out waiting for authorization code`：瀏覽器沒按 Allow 或公司網路擋 `localhost:8976` 回呼，重試或複製終端機印出的連結手動開啟 |
| 路徑含空白導致指令被拆開 | 已由腳本自動加引號；若自行下指令請用雙引號包住路徑 |
| 未設定 `QUARTZ_SITE_PATH`／`SCANTRADER_VAULT_PATH`／`CF_PAGES_PROJECT` | 腳本會明確指出缺哪個；重開 PowerShell 後仍沒有，表示永久環境變數沒設成功，改用對應 `--site`／`--vault`／`--project` 參數 |
| 手機看不到最新內容 | 確認該次部署有成功（輸出 `部署完成`），並在瀏覽器強制重新整理或開無痕分頁 |
| 想更新 Quartz | 在 `D:\quartz-site` 先備份 `quartz.config.yaml` 與 `glob.ts` 的修改，更新後重新套用；Quartz v5 的設定格式可能有變動，先 `--build-only` 確認再部署 |

- 腳本本身不處理任何 token，Cloudflare 授權用 `npx wrangler login`（OAuth，憑證存在使用者目錄，不在 repo）。

### 獨立腳本：YouTube 受限影片下載（Cookie）
```bash
node .\downloadScantrader\yt-private-download.js --cookies-file .\downloadScantrader\.session\yt-cookies.txt <youtube-url>
```

僅列格式（建議先執行，確認可用格式）：
```bash
node .\downloadScantrader\yt-private-download.js --cookies-file .\downloadScantrader\.session\yt-cookies.txt --list-formats <youtube-url>
```

若看到 `n challenge solving failed` 或 `Only images are available`：
- 先更新 yt-dlp：`pip install -U yt-dlp`
- 腳本已內建 `--remote-components ejs:github`，首次可能會自動下載 challenge solver
- 若仍失敗，多半是 YouTube 對帳號/區域的臨時限制，可先用 `--list-formats` 檢查是否仍只有 `sb*` 圖片格式

也可使用 npm scripts：
```bash
npm run summarize-srt -- <路徑>
npm run extract-slides -- <路徑>
npm run batch-process -- <路徑>
npm run curate-key-slides -- <路徑> --date YYYY.MMDD --report-only
```

### 透過環境變數傳入帳密（CI/自動化用）
```bash
set SCANTRADER_EMAIL=poyenhsieh@gmail.com
set SCANTRADER_PASSWORD=你的密碼
node index.js
```

## 登入流程

1. 程式啟動後會提示輸入 LINE 帳號密碼
2. 第一次登入後 session 會儲存在 `.session/auth.json`
3. 之後重新執行不需要再輸入密碼（直到 session 過期）

## 下載位置

後處理完成後，不保留原始 `.mp4` / `.ts` 影片檔；`downloads/` 主要保留以下產物：

每支影片下載後，會額外產生：

1. 字幕文字 Markdown
```
downloads/0001_文章標題/0001_文章標題_字幕文字.md
```

2. 簡報換頁擷取圖（.jpg）
```
downloads/slides/20260703_00001.jpg
downloads/slides/20260703_00002.jpg
...
```

簡報圖目前改為 Playwright 瀏覽器截圖流程，會先在 `slides_tmp/` 產生多張暫存圖，再做 OCR 與股票辨識。

3. 股票彙整 Markdown（依「代碼+名稱」命名）
```
downloads/stocks/2330台積電.md
downloads/stocks/2317鴻海.md
...
```

> 註：字幕改為 ASR（Whisper 語音辨識），簡報股票辨識仍使用 OCR。

## 字幕 ASR 需求

請先安裝任一種 Whisper 執行方式（擇一即可）：

1. whisper CLI（建議）
2. `py -3 -m whisper`
3. `python -m whisper`

若未安裝 Whisper，程式會顯示「找不到可用 Whisper 執行環境」。

可用環境變數調整模型：

```bash
set WHISPER_MODEL=small
set WHISPER_LANGUAGE=zh
set SLIDE_MIN_FRAMES=200
set SLIDE_FALLBACK_INTERVAL_SECONDS=5
```

可用環境變數調整簡報擷取張數：

```bash
set SLIDE_MAX_FRAMES=200
```

PowerShell 寫法：
```bash
$env:SLIDE_MAX_FRAMES='200'
```

- `SLIDE_MIN_FRAMES`：瀏覽器截圖流程期望至少擷取的張數
- `SLIDE_FALLBACK_INTERVAL_SECONDS`：瀏覽器 seek 抽圖時，兩張截圖之間的最大秒數

## 注意事項

- HLS 串流（`.m3u8`）需安裝 `ffmpeg` 才能下載
- 若無法登入，可加上 `--no-headless` 觀察瀏覽器行為
- 除錯截圖會存放在 `debug-*.png`

---

## 架構規格（Spec）

### 模組清單與職責

| 檔案 | 職責 |
|------|------|
| `index.js` | 主程式：CLI 解析、登入、文章列表、下載調度、後處理協調 |
| `login.js` | Playwright 登入 + session 持久化（`.session/auth.json`）|
| `scraper.js` | 取得頻道所有文章 URL；從文章頁面攔截真實影片 URL |
| `downloader.js` | 下載影片：HLS（ffmpeg）或直連 mp4（axios）|
| `postprocess.js` | 後處理三管線：ASR 字幕、簡報擷取、股票 OCR 彙整 |
| `extract-slides.js` | 獨立執行的簡報擷取腳本（可對資料夾批次處理）|
| `summarize-srt.js` | 獨立執行的 SRT 彙整腳本，輸出 Markdown |
| `batch-media-process.js` | 批次後處理：影片 + SRT + 總索引 |
| `curate-key-slides.js` | 從原始簡報幀篩選重點 slide，輸出候選報告 / 寫入 Obsidian vault |
| `ocr-caption-slides.js` | 黑底白字字幕畫面 → 直接擷取文字（OCR，不掛圖） |
| `organize-slides-to-vault.js` | 依計畫 JSON 把已整理的 slides 摘要寫入 Obsidian vault（冪等） |
| `publish-vault.js` | 用 Quartz 建置 vault 並部署到 Cloudflare（Workers 靜態資產；手機唯讀查閱）|
| `vault-writer.js` | 純字串處理：定位/插入 Obsidian vault 的大盤與個股 markdown 區塊 |
| `yt-private-download.js` | YouTube 受限影片下載（Cookie + yt-dlp）|

---

### 完整處理流程

```
runDownload.bat
│
├─ node index.js --article <url>
│   │
│   ├─ [1] 前置檢查  checkAsrPreflight()          ← postprocess.js
│   │       ├─ ffmpeg 是否存在（ffmpeg-static 或系統）
│   │       └─ Whisper 是否可用（CLI / py -m whisper / python -m whisper）
│   │
│   ├─ [2] 登入      login()                       ← login.js
│   │       ├─ 讀取 .session/auth.json（有效時跳過輸入）
│   │       └─ Playwright Chromium 登入 scantrader.com
│   │
│   ├─ [3] 爬取      getArticleUrls()              ← scraper.js
│   │       └─ 頻道模式：掃描 /u/77340 取得所有文章 URL
│   │           （單篇模式：直接使用 --article 參數）
│   │
│   ├─ [4] 解析影片  getVideoUrlsFromArticle()     ← scraper.js
│   │       ├─ 攔截 Response content-type 判定影片 URL
│   │       ├─ 依 manifest score 排序（JWPlayer signed > canonical > m3u8 > mp4）
│   │       └─ 去重（同 provider key 只保留最高分）
│   │
│   ├─ [5] 下載      downloadVideo()               ← downloader.js
│   │       ├─ HLS（.m3u8）→ ffmpeg -c copy 輸出 .mp4
│   │       │   ├─ 失敗時嘗試多組 ffmpeg 參數組合
│   │       │   └─ 最終 fallback 輸出 .ts 暫存
│   │       ├─ 直連 mp4 → axios stream 寫檔
│   │       ├─ 403 / EOF 錯誤 → 重新解析文章取新 URL 後重試
│   │       └─ 已存在同名檔案 → 略過（skipped）
│   │
│   └─ [6] 後處理    processDownloadedVideo()      ← postprocess.js
│           │
│           ├─ [6a] ASR 字幕
│           │       ├─ ffmpeg 抽音訊 → audio.wav
│           │       ├─ whisper CLI 或 python -m whisper → asr/*.srt
│           │       ├─ 解析 SRT → timeline[]
│           │       ├─ buildSubtitleSummary() 抽出重點句（最多 8 條）
│           │       └─ 輸出 {baseName}_字幕文字.md
│           │
│           ├─ [6b] 簡報擷取
│           │       ├─ 主流程：Playwright 開啟本機 video URL
│           │       │   ├─ .ts 需先 ffmpeg → browser_preview.mp4
│           │       │   ├─ 依時間軸 seek → 截圖暫存至 slides_tmp/
│           │       │   └─ 目標張數 SLIDE_MIN_FRAMES（預設 200）
│           │       ├─ fallback：ffmpeg fps=1/N 抽幀（SLIDE_FALLBACK_INTERVAL_SECONDS）
│           │       ├─ OCR（tesseract.js）辨識每張截圖文字
│           │       ├─ 過濾非中文、UI 浮水印、重複畫面
│           │       └─ 輸出 downloads/slides/YYYYMMDD_NNNNN.jpg
│           │
│           └─ [6c] 股票彙整
│                   ├─ 從 OCR 文字 regex 抽取台股代碼+名稱
│                   ├─ 每集彙整 mentions[]
│                   └─ writeStockMarkdowns() → downloads/stocks/{代碼名稱}.md
│
└─ node extract-slides.js ./downloadScantrader/downloads   （下載成功後執行）
        └─ 對 downloads/ 資料夾內所有影片再次執行簡報擷取
```

---

### 輸出產物對應

| 管線 | 輸出路徑 | 說明 |
|------|----------|------|
| ASR 字幕 | `downloads/{標題}/{標題}_字幕文字.md` | SRT 時間軸 + 重點摘要 |
| ASR SRT | `downloads/{標題}/asr/*.srt` | Whisper 原始字幕檔 |
| ASR 錯誤 | `downloads/{標題}/asr/asr_error.log` | 僅 ASR 失敗時產生 |
| 簡報截圖 | `downloads/slides/YYYYMMDD_NNNNN.jpg` | 所有影片共用同一資料夾 |
| 股票彙整 | `downloads/stocks/{代碼名稱}.md` | 跨影片累計提及 |
| 預覽中繼 | `downloads/{標題}/browser_preview.mp4` | TS 轉 mp4 暫存（供 Playwright seek）|

---

### 關鍵環境變數

| 變數 | 預設值 | 說明 |
|------|--------|------|
| `SLIDE_MAX_FRAMES` | `200` | 簡報擷取上限張數 |
| `SLIDE_MIN_FRAMES` | `200` | Playwright seek 流程目標張數 |
| `SLIDE_FALLBACK_INTERVAL_SECONDS` | `5` | ffmpeg fallback 抽幀間隔（秒）|
| `WHISPER_MODEL` | `small` | Whisper 模型大小 |
| `WHISPER_LANGUAGE` | `zh` | ASR 語言 |
| `SKIP_ASR_PREFLIGHT` | — | 設為 `1` 可略過前置環境檢查 |
| `SCANTRADER_EMAIL` | — | 帳號（不設則互動輸入）|
| `SCANTRADER_PASSWORD` | — | 密碼（不設則互動輸入）|
| `SLIDE_DEDUP_SSIM_THRESHOLD` | `0.92` | `curate-key-slides.js` 判定相鄰幀是否近重複的 SSIM 門檻 |
| `SLIDE_DEDUP_SCALE_WIDTH` | `320` | 近重複比對前縮放的寬度（像素）|
| `SLIDE_DEDUP_REPRESENTATIVE` | `last` | 同一段落取代表幀時取 `first` 或 `last` |
| `CURATE_OCR_MAX_IMAGES` | `400` | 單次 `curate-key-slides.js` 執行最多對幾張去重後代表幀跑 OCR |
| `CURATE_MIN_SCORE` | `3` | 候選 slide 的最低評分門檻 |
| `SCANTRADER_VAULT_PATH` | — | `curate-key-slides.js --apply`、`organize-slides-to-vault.js`、`publish-vault.js` 預設的 Obsidian vault 路徑（未設則需用 `--vault`）|
| `QUARTZ_SITE_PATH` | — | `publish-vault.js` 的 Quartz 專案資料夾（未設則需用 `--site`）|
| `CF_PAGES_PROJECT` | — | `publish-vault.js` 部署用的 Cloudflare Worker 名稱（加 `--pages` 時為 Pages 專案名；未設則需用 `--project`）|
| `PUBLISH_HOME_PAGE` | `0000_2026大盤` | `publish-vault.js` 補產生 `index.html` 時導向的首頁筆記名稱（可用 `--home` 覆寫）|

---

### 錯誤處理策略

| 情境 | 處理方式 |
|------|----------|
| 下載 403 / EOF | 重新解析文章取新 URL，重試一次 |
| ffmpeg 封裝失敗 | 降級 fallback 輸出 `.ts` |
| Playwright 簡報截圖失敗 | ffmpeg fps 抽幀 fallback |
| ASR 全部 backend 失敗 | 輸出錯誤版字幕 md + asr_error.log，不中止主流程 |
| Session 過期 | 偵測到後重新要求輸入帳密 |
| `curate-key-slides.js` 近重複比對（ffmpeg ssim）失敗 | fail-open 視為不重複，記錄警告，不中斷整批 |
| `curate-key-slides.js` OCR 單張逾時/失敗 | 該張記 0 分排除，記錄錯誤清單，不中斷整批 |
| `curate-key-slides.js --apply` 找不到 `--date` 對應區塊，或比對到多筆 | 整個 apply 流程中止，不寫入任何 vault 檔案 |
| `curate-key-slides.js --apply` 圖片檔名與 vault 既有檔案衝突（內容不同） | 自動改名（`_c1` 等後綴）後複製，並在插入 markdown 時使用改名後的檔名 |
| `publish-vault.js` 找不到 vault / Quartz 專案、未安裝依賴、Quartz 仍遵守 vault 的 `.gitignore`、缺少 Worker／Pages 名稱，或 build / wrangler 失敗 | 在任何建置或部署前以明確訊息中止；wrangler 失敗時提示先執行 `npx wrangler login`；建置成功但缺名稱時保留輸出資料夾 |

> `curate-key-slides.js` 讀取的 `slides_*` 原始幀在 repo 內（`downloads/` 已加入 `.gitignore`），但 `--apply` 寫入的 Obsidian vault 完全在 repo 之外，不受 git 版控保護，因此每次寫入前都會自動備份成 `.bak-<timestamp>`。
