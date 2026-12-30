import test from 'node:test';
import assert from 'node:assert/strict';
import { queryWmsPacking, queryWmsPackingMany } from '../server.mjs';

const session = { wmsToken: 'test-token', wmsState: 'ready', wmsUsername: 'test-user' };
const warehouse = 'C0020000070';
const start = '2026-12-03 00:00:00';
const end = '2026-12-04 23:59:59';

function soap(totalCount, rows) {
  const outer = JSON.stringify({ success: true, totalCount, data: JSON.stringify(rows) })
    .replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return `<soap:Envelope><soap:Body><return>${outer}</return></soap:Body></soap:Envelope>`;
}

function withMockPages(pages, run) {
  const original = global.fetch;
  const requested = [];
  global.fetch = async (url, options) => {
    assert.match(String(url), /smartQueryWS/);
    assert.equal(options.headers.routerule, '1,1,' + warehouse);
    assert.match(options.body, /M\.CREATE_TIME/);
    const page = Number(options.body.match(/CurrentPage&quot;:(\d+)/)?.[1]);
    requested.push(page);
    const entry = pages[page];
    assert.ok(entry, `unexpected page ${page}`);
    return new Response(soap(entry.total, entry.rows), { status: 200 });
  };
  return Promise.resolve().then(() => run(requested)).finally(() => { global.fetch = original; });
}

test('reads every page and maps only JD0 rows', async () => {
  const unrelated = { TRACKING_NO: '1Z001A5V6831707290' };
  const rows = Array.from({ length: 100 }, () => unrelated);
  const dhl = {
    TRACKING_NO: 'JD014600012897617154', OUTBOUND_NO: 'SO2026C3000224008E',
    goodsNo: 'FG0005477854E', NAME: 'Sample', seller_sku: 'SKU-1', PACKAGE_QTY: 1,
  };
  await withMockPages({ 1: { total: 101, rows }, 2: { total: 101, rows: [dhl] } }, async (requested) => {
    const result = await queryWmsPacking(session, warehouse, start, end);
    assert.deepEqual(requested, [1, 2]);
    assert.equal(result.total, 101);
    assert.equal(result.skipped, 100);
    assert.deepEqual(result.rows, [{ orderNumber: dhl.OUTBOUND_NO, childTrackingNumber: dhl.TRACKING_NO,
      skuCode: dhl.goodsNo, skuName: dhl.NAME, merchantSku: dhl.seller_sku, quantity: '1', warehouseCode: warehouse }]);
  });
});

test('stops at the report limit without requesting another page', async () => {
  await withMockPages({ 1: { total: 5000, rows: [] } }, async (requested) => {
    await assert.rejects(queryWmsPacking(session, warehouse, start, end), /5000/);
    assert.deepEqual(requested, [1]);
  });
});

test('rejects a changed total before returning partial data', async () => {
  const rows = Array.from({ length: 100 }, () => ({ TRACKING_NO: '1Z001A5V6831707290' }));
  await withMockPages({ 1: { total: 101, rows }, 2: { total: 102, rows: [{}] } }, async () => {
    await assert.rejects(queryWmsPacking(session, warehouse, start, end), /分页期间发生变化/);
  });
});

test('combines warehouses while retaining their source and counts', async () => {
  const original = global.fetch;
  const warehouses = [warehouse, 'C0020000043'];
  const calls = [];
  global.fetch = async (_, options) => {
    const code = options.headers.routerule.split(',')[2];
    calls.push(code);
    const row = { TRACKING_NO: code === warehouse ? 'JD014600012897617154' : 'JD014600012897617155',
      OUTBOUND_NO: 'SO2026C3000224008E', goodsNo: 'FG0005477854E', NAME: 'Sample', PACKAGE_QTY: 1 };
    return new Response(soap(1, [row]), { status: 200 });
  };
  try {
    const result = await queryWmsPackingMany(session, warehouses, start, end);
    assert.deepEqual(calls, warehouses);
    assert.equal(result.total, 2);
    assert.equal(result.rows.length, 2);
    assert.deepEqual(result.rows.map((row) => row.warehouseCode), warehouses);
    assert.equal(result.duplicateCount, 0);
  } finally { global.fetch = original; }
});

test('does not return a partial combined result if a warehouse fails', async () => {
  const original = global.fetch;
  global.fetch = async (_, options) => {
    if (options.headers.routerule.endsWith('C0020000043')) return new Response('fail', { status: 503 });
    return new Response(soap(0, []), { status: 200 });
  };
  try {
    await assert.rejects(queryWmsPackingMany(session, [warehouse, 'C0020000043'], start, end));
  } finally { global.fetch = original; }
});
