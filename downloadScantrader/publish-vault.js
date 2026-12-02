#!/usr/bin/env node

/**
 * publish-vault.js — 用 Quartz 把 Obsidian vault 建置成靜態網站，並部署到 Cloudflare Pages，
 * 讓手機只用瀏覽器就能唯讀查閱（保留 [[wikilink]] 與圖片嵌入）。
 *
 * Quartz 放在 repo 之外（QUARTZ_SITE_PATH），本腳本只負責呼叫：
 *   1. npx quartz build -d <vault> -o <輸出資料夾>
 *   2. 預設：npx wrangler deploy --assets <輸出資料夾> --name <名稱>（Workers 靜態資產，網址 *.workers.dev）
 *      加 --pages：npx wrangler pages deploy <輸出資料夾> --project-name <名稱>（網址 *.pages.dev）
 *
 * 用法：
 *   node publish-vault.js [--vault <path>] [--site <quartz資料夾>] [--project <Pages專案名>]
 *                         [--build-only] [--pages] [--dry-run]
 *
 * 環境變數（皆可被對應參數覆寫）：
 *   SCANTRADER_VAULT_PATH   vault 路徑（與 organize-slides-to-vault.js 共用）
 *   QUARTZ_SITE_PATH        Quartz 專案資料夾（已 npm i）
 *   CF_PAGES_PROJECT        Cloudflare Worker 名稱（或 --pages 時的 Pages 專案名）
 *
 * 不處理任何 token：Cloudflare 授權請先執行 `npx wrangler login`。
 */

const fs = require('fs-extra');
const path = require('path');
const { spawnSync } = require('child_process');

function parseArgs(argv) {
  const cli = { buildOnly: false, dryRun: false, pages: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--vault') cli.vault = argv[++i];
    else if (a === '--site') cli.site = argv[++i];
    else if (a === '--project') cli.project = argv[++i];
    else if (a === '--build-only') cli.buildOnly = true;
    else if (a === '--pages') cli.pages = true;
    else if (a === '--dry-run') cli.dryRun = true;
    else throw new Error(`未知參數: ${a}`);
  }
  return cli;
}

function run(cmd, args, cwd, dryRun) {
  console.log(`> ${cmd} ${args.join(' ')}   (cwd: ${cwd})`);
  if (dryRun) return;
  // Windows 上 npx 為 .cmd，需要 shell
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.error) throw new Error(`無法執行 ${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args[0] || ''} 失敗（exit code ${r.status}）`);
}

async function main() {
  const cli = parseArgs(process.argv.slice(2));

  const vaultArg = cli.vault || process.env.SCANTRADER_VAULT_PATH;
  if (!vaultArg) throw new Error('未指定 vault 路徑。請用 --vault <path>，或設定環境變數 SCANTRADER_VAULT_PATH');
  const vaultPath = path.resolve(vaultArg);
  if (!(await fs.pathExists(path.join(vaultPath, '0000_2026大盤.md')))) {
    throw new Error(`vault 路徑看起來不對（找不到 0000_2026大盤.md）: ${vaultPath}`);
  }

  const siteArg = cli.site || process.env.QUARTZ_SITE_PATH;
  if (!siteArg) throw new Error('未指定 Quartz 資料夾。請用 --site <path>，或設定環境變數 QUARTZ_SITE_PATH');
  const sitePath = path.resolve(siteArg);
  if (!(await fs.pathExists(path.join(sitePath, 'quartz.config.ts')))) {
    throw new Error(
      `${sitePath} 不是 Quartz 專案（找不到 quartz.config.ts）。請先 git clone https://github.com/jackyzha0/quartz 並執行 npm i`
    );
  }
  if (!(await fs.pathExists(path.join(sitePath, 'node_modules')))) {
    throw new Error(`${sitePath} 尚未安裝依賴，請先在該資料夾執行 npm i`);
  }

  const outDir = path.join(sitePath, 'public');

  // 1. 建置：內容直接取自 vault，不複製、不修改 vault
  run('npx', ['quartz', 'build', '-d', vaultPath, '-o', outDir], sitePath, cli.dryRun);

  if (cli.buildOnly) {
    console.log(`\n已建置（--build-only，不部署）: ${outDir}`);
    return;
  }

  // 2. 部署
  const project = cli.project || process.env.CF_PAGES_PROJECT;
  if (!project) {
    throw new Error('未指定 Worker／Pages 名稱。請用 --project <name>，或設定環境變數 CF_PAGES_PROJECT（建置已完成，輸出在 ' + outDir + '）');
  }
  try {
    const args = cli.pages
      ? ['wrangler', 'pages', 'deploy', outDir, '--project-name', project]
      : ['wrangler', 'deploy', '--assets', outDir, '--name', project, '--compatibility-date', new Date().toISOString().slice(0, 10)];
    run('npx', args, sitePath, cli.dryRun);
  } catch (err) {
    throw new Error(`${err.message}\n若尚未授權，請先執行: npx wrangler login`);
  }
  console.log(cli.dryRun ? '\n--dry-run：未實際執行。' : '\n部署完成。');
}

main().catch((err) => {
  console.error(`錯誤: ${err.message}`);
  process.exit(1);
});
