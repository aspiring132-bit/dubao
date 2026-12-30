import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import '../prealert2-template.js';

const template = globalThis.Prealert2Template;
const item = (extra = {}) => ({
  masterTrackingNumber: '4341073030',
  childTrackingNumber: 'JD014600012897617154',
  dangerousCode: 'UN3481',
  properShippingName: 'LITHIUM ION BATTERIES CONTAINED IN EQUIPMENT',
  mainDangerClass: '9',
  batteryNetWeight: '0.731',
  weightUnit: 'kg',
  quantity: '3',
  dangerProductFlag: true,
  ...extra,
});

test('one iWMS goods detail stays one row, quantity multiplies net weight', () => {
  const result = template.build([item(), item({ dangerousCode: 'UN3480', quantity: '2', batteryNetWeight: '24' })]);
  assert.equal(result.exported, 2);
  assert.equal(result.data.length, 4);
  assert.equal(result.data[2][1], result.data[3][1]);
  assert.equal(result.data[2][11], 2.193);
  assert.equal(result.data[3][11], 48);
  assert.deepEqual(result.data[2].slice(6, 11), Array(5).fill(''));
  assert.deepEqual(result.data[2].slice(13), Array(5).fill(''));
  assert.deepEqual(result.data[2].slice(2, 4), ['UN', '3481']);
  assert.equal(result.data[2][12], 'kg');
  assert.equal(result.data[1].length, 18);
});

test('grams convert to kg; ordinary goods excluded; incomplete DG blocks export', () => {
  const result = template.build([
    item({ batteryNetWeight: '731', weightUnit: 'g', quantity: '2' }),
    item({ dangerousCode: '', dangerProductFlag: false }),
    item({ batteryNetWeight: null }),
  ]);
  assert.equal(result.data[2][11], 1.462);
  assert.equal(result.ordinarySkipped, 1);
  assert.equal(result.issues.length, 1);
  assert.match(result.issues[0], /电池净重/);
});

test('generated workbook preserves provider sheet and all orange columns blank', () => {
  const result = template.build([item()]);
  const context = { Buffer };
  vm.createContext(context);
  vm.runInContext(readFileSync(new URL('../xlsx.full.min.js', import.meta.url), 'utf8'), context);
  const { XLSX } = context;
  const ws = XLSX.utils.aoa_to_sheet(result.data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'DG Details');
  const bytes = XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' });
  const copy = XLSX.read(bytes, { type: 'buffer' });
  const records = XLSX.utils.sheet_to_json(copy.Sheets['DG Details'], { header: 1, defval: '' });
  assert.equal(copy.SheetNames[0], 'DG Details');
  assert.equal(records[1].length, 18);
  assert.equal(records[2][11], 2.193);
  for (const index of [6, 7, 8, 9, 10, 13, 14, 15, 16, 17]) assert.equal(records[2][index], '');
});
