# 每日排程：下載當天 Scantrader 內容，並將 downloads\slides 改名為 slides_MMDD
# 用法：powershell -NoProfile -ExecutionPolicy Bypass -File .\runDailySlides.ps1
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
Set-Location $root
$downloads = Join-Path $root 'downloadScantrader\downloads'
$slides = Join-Path $downloads 'slides'
$log = Join-Path $root ("downloadScantrader\daily-" + (Get-Date -Format 'yyyyMMdd') + ".log")

"[{0}] 開始 runDownload.bat" -f (Get-Date) | Tee-Object -FilePath $log -Append
# 已存在的影片會被略過，只處理新貼文；--no-headless 不需要
$env:DOWNLOAD_TODAY_ONLY = '1'   # 只下載標題含今天日期的文章
$ErrorActionPreference = 'Continue'
& (Join-Path $root 'runDownload.bat') 2>&1 | ForEach-Object { "$_" } | Tee-Object -FilePath $log -Append
$ErrorActionPreference = 'Stop'

$today = Get-Date -Format 'yyyyMMdd'
$todayFiles = @()
if (Test-Path $slides) {
    $todayFiles = Get-ChildItem $slides -Filter "${today}_*.jpg" -File
}
if ($todayFiles.Count -eq 0) {
    "[{0}] 今天沒有新的 slide，結束" -f (Get-Date) | Tee-Object -FilePath $log -Append
    exit 0
}

$target = Join-Path $downloads ("slides_" + (Get-Date -Format 'MMdd'))
New-Item -ItemType Directory -Force $target | Out-Null
$todayFiles | Move-Item -Destination $target -Force
"[{0}] 已移動 {1} 張到 {2}" -f (Get-Date), $todayFiles.Count, $target | Tee-Object -FilePath $log -Append

# 若 slides 已空則移除，下次執行會自動重建
if (-not (Get-ChildItem $slides -Force)) { Remove-Item $slides }
