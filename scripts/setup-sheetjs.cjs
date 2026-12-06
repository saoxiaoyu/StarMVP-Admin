const { createHash } = require('node:crypto');
const { readFile, writeFile } = require('node:fs/promises');
const { resolve } = require('node:path');

const url = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
const sha256 = 'cc015130aa8521e7f088f88898eba949ccdcbfb38df0bd129b44b7273c3a6f41';
const target = resolve(__dirname, '../miniprogram/subpkg/rewards/lib/xlsx.full.min.js');
const matchesVersion = bytes => createHash('sha256').update(bytes).digest('hex') === sha256;

async function download() {
  const response = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`SheetJS 下载失败（HTTP ${response.status}）`);
  return Buffer.from(await response.arrayBuffer());
}

async function setup(offlineFile) {
  const installed = await readFile(target).catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  if (installed && matchesVersion(installed)) {
    console.log('SheetJS 0.20.3 已安装');
    return;
  }
  const bytes = offlineFile ? await readFile(offlineFile) : await download();
  if (!matchesVersion(bytes)) throw new Error('SheetJS 的 SHA-256 校验失败');
  await writeFile(target, bytes);
  console.log('SheetJS 0.20.3 已安装并通过 SHA-256 校验');
}

setup(process.argv[2]).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
