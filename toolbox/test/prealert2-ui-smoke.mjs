import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { chromium } from 'playwright-core';

const browser = await chromium.launch({
  executablePath: 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  headless: true,
});
try {
  const context = await browser.newContext({ acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', error => { throw error; });
  await page.route('**/api/wms/status', route => route.fulfill({ json: { ready: true } }));
  await page.route('**/api/fop/status', route => route.fulfill({ json: { ready: true } }));
  await page.route('**/api/app/status', route => route.fulfill({ json: { dhl: { connected: true } } }));
  await page.route('**/api/wms/packing/prealert', route => route.fulfill({ json: {
    total: 2, skipped: 0, duplicateCount: 0,
    rows: [
      { orderNumber:'SO2026C3000224008E', childTrackingNumber:'JD014600012897617154', skuCode:'FG0006622074E', quantity:'3', warehouseCode:'C0020000070' },
      { orderNumber:'SO2026C3000224008E', childTrackingNumber:'JD014600012897617154', skuCode:'FG0005477854E', quantity:'2', warehouseCode:'C0020000070' },
    ],
  } }));
  await page.route('**/api/process', route => route.fulfill({ json: {
    mode:'provider2', results:[
      { masterTrackingNumber:'4341073030', childTrackingNumber:'JD014600012897617154', dangerousCode:'UN3481', properShippingName:'LITHIUM ION BATTERIES CONTAINED IN EQUIPMENT', mainDangerClass:'9', batteryNetWeight:'0.731', weightUnit:'kg', quantity:'3', dangerProductFlag:true },
      { masterTrackingNumber:'4341073030', childTrackingNumber:'JD014600012897617154', dangerousCode:'UN3480', properShippingName:'LITHIUM ION BATTERIES', mainDangerClass:'9', batteryNetWeight:'24', weightUnit:'kg', quantity:'2', dangerProductFlag:true },
    ],
  } }));
  await page.goto('http://127.0.0.1:8798/');
  assert.equal(await page.locator('#prealertTemplate option').count(), 2);
  await page.getByRole('button', { name: 'DHL Pre-Alert 2.0' }).click();
  const frame = page.frameLocator('#prealert2Frame');
  await frame.locator('#query').click();
  await frame.locator('#generate').click();
  await frame.locator('#export:not([disabled])').waitFor();
  assert.match(await frame.locator('#exportCount').innerText(), /2 行可导出/);
  const downloadWait = page.waitForEvent('download');
  await frame.locator('#export').click();
  const download = await downloadWait;
  const contextVm = { Buffer };
  vm.createContext(contextVm);
  vm.runInContext(readFileSync(new URL('../xlsx.full.min.js', import.meta.url), 'utf8'), contextVm);
  const book = contextVm.XLSX.read(readFileSync(await download.path()), { type: 'buffer' });
  const rows = contextVm.XLSX.utils.sheet_to_json(book.Sheets['DG Details'], { header: 1, defval: '' });
  assert.equal(rows.length, 4);
  assert.equal(rows[2][11], 2.193);
  assert.equal(rows[3][11], 48);
  console.log('2.0 tab, shared-page load, query, generate and XLSX download passed');
} finally {
  await browser.close();
}
