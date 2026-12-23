# 專案 AI 開發規範 (AGENTS.md)

## 專案現況
本 workspace 目前以 `downloadScantrader/` 的 Node.js 自動化流程為主，功能包含：
- 下載 Scantrader 影片
- 產生 ASR 字幕（Whisper）
- 擷取簡報畫面與 OCR
- 輸出股票彙整 Markdown

根目錄另包含 `mc/` 交易語法檔與工具腳本，主要為既有資產維護。

## 主要技術與依賴
- Runtime: Node.js 18+
- 自動化: Playwright
- 媒體處理: ffmpeg / ffmpeg-static
- OCR: tesseract.js（搭配 `chi_tra.traineddata`、`eng.traineddata`）
- ASR: Whisper CLI（外部 Python 環境）

## 常用操作指令

在 `downloadScantrader/` 目錄：
- 安裝依賴：`npm install`
- 安裝瀏覽器：`npm run install-browser`
- 下載頻道影片：`npm start`
- SRT 彙整：`npm run summarize-srt -- <路徑>`
- 簡報擷取：`npm run extract-slides -- <路徑>`
- 批次後處理：`npm run batch-process -- <路徑>`

在專案根目錄也可直接執行：
- `node .\downloadScantrader\index.js`
- `node .\downloadScantrader\summarize-srt.js <srt檔案或資料夾> [輸出md檔]`
- `node .\downloadScantrader\extract-slides.js <mp4/ts檔案或資料夾> [--max-frames N] [--min-frames N] [--interval 秒]`
- `node .\downloadScantrader\batch-media-process.js <資料夾或影片檔> [索引md輸出路徑]`
- 發佈 vault 為手機唯讀網站（Quartz + Cloudflare，需先設好環境變數，詳見 `downloadScantrader/README.md`）：`node .\downloadScantrader\publish-vault.js [--build-only] [--dry-run]`

## 代碼規範與維護原則
1. 以現有 Node.js 腳本風格延伸，避免引入與既有流程衝突的框架。
2. 新增或修改 CLI 腳本時，需同步更新 `downloadScantrader/README.md` 的用法範例。
3. 涉及下載、轉檔、OCR、ASR 的流程需保留明確錯誤訊息與 fallback 邏輯。
4. 嚴禁覆寫 `mc/` 目錄下的既有語法檔，修改前需先備份。
5. 不可將帳密或 token 寫死在程式碼；敏感資訊一律使用環境變數或互動輸入。
6. 大型二進位資產（例如 `*.traineddata`）如需新增，先確認是否可重用既有檔案，避免重複存放。

## 目錄重點
- `downloadScantrader/`: 下載與後處理主程式
- `downloadScantrader/downloads/`: 輸出資料（字幕、簡報圖、股票彙整）
- `downloadScantrader/.session/`: 登入 session（本機狀態）
- `mc/`: 交易語法檔（高風險區，禁止直接覆寫）
- `D:\quartz-site`（repo 之外）: Quartz v5 網站專案，供 `publish-vault.js` 建置 vault；不納入版控
## Obsidian vault 寫入規範（slides_* 整理）
1. 大盤 `0000_2026大盤.md` 內文提到有個股檔的股票時，必須加上 wikilink（如 `[[3016嘉晶]]`，或 `[[2330台積電|台積電]]`）。
2. 寫入 vault 不需備份（不產生 `.bak-*`）；仍採暫存檔 + 原子 rename。
3. 每個日期區塊的文字摘要末尾須寫明「摘要來源」（節目、日期、資料來源與整理依據）。
4. 個股檔的新文章一律寫在第一條 `---` 之後（`---` 之上為置頂基本資料，參考 `8050廣積.md`），依日期新→舊排列。
5. 黑底白字的字幕／重點摘要畫面（slides 尾端連號的逐句字幕）不掛圖檔、不逐張人工看圖：用 `downloadScantrader/ocr-caption-slides.js` 擷取文字後整理成大盤區塊 bullets（該段 `images` 留空），摘要來源註明「以 OCR 擷取文字、未掛圖」。
6. 字幕文字依內容對應到相關正文圖，以計畫檔 `imageNotes` 寫成「> 〔字幕〕…」引用區塊、附在該圖正下方（個股圖下尤佳）；無對應畫面的字幕段才維持獨立文字段。對應關係屬推定，摘要來源須註明。
7. vault 寫入完成後，是否更新手機版網站由使用者決定；AI 不得自動執行 `publish-vault.js`（會把整個 vault 上傳到 Cloudflare），僅在回報時提醒，使用者明確要求才代為執行。
   - 使用者要求更新手機版網站時，**一律先執行 vault 內的 `stock_quote.py` 重新產生 `stock_quote.html`，再執行 `publish-vault.js`**（`publish-vault.js` 會把 vault 根目錄的 `stock_quote.html` 一併部署）。`stock_quote.py` 預設的 base 路徑是另一台電腦的 `D:\DOC\...`，在本機須明確帶參數：`python stock_quote.py "<vault>/0.stockBase.base" "<vault>/stock_quote.html"`（會連 Yahoo Finance 查詢 vault 內各股代號的股價，僅送出股票代號）。
8. 個股檔開頭的單獨 `---` 是分隔線、不是 frontmatter；`publish-vault.js` 依賴 Quartz 設定 `frontmatter.delimiters: "+++"` 來容忍此寫法，請勿為了建置而在 vault 補成對的 `---`。
