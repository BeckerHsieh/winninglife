---
name: organize-slides-to-vault
description: 將 Scantrader 擷取的 slides_MMDD 簡報圖逐張檢視後，整理成摘要並寫入 Obsidian vault（0000_2026大盤.md 的日期區塊＋個股/貴金屬等筆記檔的圖片）。只要使用者提到「整理 slides_XXXX」、「把簡報寫進 vault / Obsidian / 大盤」、「我是金錢爆 / 速效錠 摘要」、「slides 摘要」、「個股檔插圖」，或給了 downloads/slides_* 資料夾要彙整，就務必使用本技能，即使沒明講 organize-slides-to-vault。
---

# 整理 slides_* 並寫入 Obsidian vault

把 `downloadScantrader/downloads/slides_MMDD/` 的投影片圖，經人工/AI 逐張檢視後，寫成分段摘要放進 vault 的大盤日誌，並把相關圖片插到對應個股檔。腳本是 `downloadScantrader/organize-slides-to-vault.js`，它冪等（以 `<!-- slides-organizer:日期 -->` 標記取代既有區塊），所以計畫可以反覆修改、重跑。

核心分工：**腳本負責寫檔，你負責看圖並寫出計畫 JSON**。摘要品質全取決於逐張看圖，不要只靠檔名或 OCR 猜。

## 流程

1. **確認輸入**：slides 資料夾（如 `downloads/slides_1002`）、對應日期 `YYYY.MMDD`（大盤.md 裡的 `# YYYY.MMDD` 標題）、vault 路徑（`--vault` 或環境變數 `SCANTRADER_VAULT_PATH`；缺就問使用者，不要寫死）。
2. **產生計畫骨架**（在專案根目錄）：
   ```
   node .\downloadScantrader\organize-slides-to-vault.js --init .\downloadScantrader\downloads\slides_MMDD --date YYYY.MMDD
   ```
   輸出 `downloadScantrader/plans/slides_MMDD.json`；已存在不會覆寫。
3. **用 Read 逐張看圖**（圖片可直接讀）。依講者/單元切成 `sections`，並記下哪些圖是個股 K 線、法人報表、貴金屬等。可參考 `plans/slides_1002.json` 當範例。
4. **編輯計畫 JSON**：
   - `sections[]`：`{ title: "講者（職稱）：主題", images[], bullets[] }`。bullets 寫講者風格、關鍵數字、個股範例（開高低收、量、均線、前高等圖上可見的資訊）。
   - `stockEntries[]`：`{ code: "4位數", tag: "#講者(職稱)", images[] }`，圖片會插到該個股檔第一條 `---` 之後（`---` 之上是置頂的基本資料，參考 `8050廣積.md`；新文章一律寫在 `---` 之後、依日期新→舊）。檔案沒有 `---` 時，空檔會自動建立分隔線，既有內容則維持插在最前面。
   - `noteEntries[]`：非個股檔（如 `0000貴金屬.md`）的同類插入。
   - `source`：摘要來源（必填，見下）。
   - bullets 內提到的台股，一律寫 `[[@6488|環球晶]]`；執行時會轉成 `[[6488環球晶|環球晶]]`。
   - **找不到個股檔時，腳本會直接新增「代號＋中文名稱.md」**（如 `2303聯電.md`），並把圖片插進去、連結指向它。所以每次都要帶出中文名稱：用 `[[@代號|名稱]]` 的顯示名稱，或在 `stockEntries` 加 `"name": "聯電"`。名稱用常用簡稱，與 vault 既有檔名風格一致（如 `3042晶技`），不要寫成英文或全名。沒有名稱就無法命名，該股會退回純文字並略過。
   - 外國股票（GOOG、MU、村田 6981.JP 等）沒有 4 位數台股代號，不適用，維持純文字。
5. **先 dry-run 預覽**，確認無誤再正式寫入：
   ```
   node .\downloadScantrader\organize-slides-to-vault.js .\downloadScantrader\plans\slides_MMDD.json --dry-run
   node .\downloadScantrader\organize-slides-to-vault.js .\downloadScantrader\plans\slides_MMDD.json
   ```
6. **回報**：寫入了哪些檔、幾張圖、新建了哪些個股檔、有哪些股票因缺中文名稱而略過、有哪些單元因圖片缺漏而未摘要。
7. **（選用）提醒更新手機版**：回報最後加一句，提醒使用者若要在手機看到新內容，可自行執行 `node .\downloadScantrader\publish-vault.js`（約 1 分鐘，只上傳變動檔案；設定與疑難排解見 `downloadScantrader/README.md`）。**不要自動執行**，因為這會把 vault 上傳到 Cloudflare；使用者明確要求才代為執行。**使用者要求更新手機版時，一律先執行 vault 內的 `stock_quote.py`（本機須帶參數：`python stock_quote.py "<vault>/0.stockBase.base" "<vault>/stock_quote.html"`）重新產生股價頁，再執行 `publish-vault.js`**（規範見 AGENTS.md 規則 7）。

## 寫入規範（使用者的固定要求）

- **wikilink**：大盤日誌裡提到有個股檔的股票必須是 wikilink，讓大盤與個股筆記互相連結。
- **不備份**：vault 不產生 `.bak-*`（使用者視為雜訊）；腳本預設即不備份，不要加 `--backup`。仍採暫存檔＋原子 rename。
- **摘要來源**：每個日期區塊末尾必須寫明「摘要來源」：節目名稱、日期、單元、依 slides_MMDD 共幾張畫面逐張檢視整理、非逐字稿；若某單元沒有畫面也要寫明。這是讓日後讀者知道內容可信度與限制，所以不能省。
- **黑底白字字幕畫面只擷取文字、不掛圖**：節目片尾常有大量黑底白字的「重點摘要」逐句字幕（背景有浮動數字，通常是 slides 尾端連號的一大段）。這類畫面不要放進 `images`、不要逐張人工看圖，改用 `node .\downloadScantrader\ocr-caption-slides.js <slides資料夾> --from <起始流水號> --out <txt>` 擷取文字（二值化＋tesseract，相鄰重複自動合併），對照少數原圖校正錯字後，整理成該段 bullets（`images` 留空 `[]`）。依畫面中的標題幀（如「籌碼專家 阿斯匹靈《速效錠》重點摘要」「下一位來賓 … 大人哥」）切段並標明講者；字幕的重點編號（重點 1、2…）與觀點照原文整理，不要自行補寫。摘要來源要註明「片尾字幕 N 張以 OCR 擷取文字、未掛圖」。字幕中的個股也要加 wikilink。
- **字幕文字附在對應圖片正下方**：整理字幕時，把每個重點依內容歸到最相關的正文圖（個股K線、財測表、總經圖卡等），寫入計畫檔頂層 `imageNotes`（`{ "圖檔名": "文字" | ["文字",…] }`，圖檔須出現在某個 sections[].images），腳本會輸出成 `> 〔字幕〕…` 引用區塊貼在該圖下；字幕本身仍不掛圖。沒有對應畫面的字幕段（例如該講者沒有圖）才用獨立 bullets 文字段。對應屬推定，於摘要來源註明。
- **使用者可能同時在 Obsidian 編輯**：正式寫入前確認區塊現況，別覆蓋他們手改的內容；腳本只取代自己標記的區塊。
- 日期在大盤.md 找不到或對到多筆時，腳本會在任何寫入前中止；把它列出的可用日期回報給使用者，不要自行改日期硬寫。
- vault 位於 repo 之外、不受 git 版控，所以務必先 dry-run。

## 注意

- 圖片檔名必須真的存在於 slides 資料夾，否則腳本驗證失敗；改計畫而不是改圖。
- 只寫圖上看得到的事實，看不清楚的數字寧可省略，不要推測補齊。
- 若修改腳本或其 CLI 用法，依專案規範同步更新 `downloadScantrader/README.md`。
