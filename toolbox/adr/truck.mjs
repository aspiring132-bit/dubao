import { randomUUID } from 'node:crypto';
import { fopGet, queryCmrRecipient } from '../server.mjs';
import { adrMaster, adrQueryDate } from './live-data.mjs';

function packageLines(detail, so) {
  const packages = detail?.outstockPackageDtoList;
  const items = detail?.outstockPackageDetailResDtoList;
  if (!Array.isArray(packages) || !packages.length || !Array.isArray(items) || !items.length) {
    throw new Error('FOP 缺少实际包裹或装箱商品明细。');
  }
  const packageCodes = new Set(packages.map(item => String(item.packageCode || item.packageNo || '').trim()));
  const found = new Set();
  const lines = items.map(item => {
    const pkg = String(item.packageNo || '').trim();
    const fg = String(item.goodsCode || '').trim().toUpperCase();
    const qty = Number(item.num);
    if (!packageCodes.has(pkg) || !pkg || !/^FG[A-Z0-9]+$/.test(fg) || !Number.isSafeInteger(qty) || qty < 1
      || (item.outstockCode && item.outstockCode !== so)) {
      throw new Error('FOP 包裹、商品或装箱数量无法核对。');
    }
    found.add(pkg);
    return { fg, qty };
  });
  if (found.size !== packages.length) throw new Error('FOP 有包裹缺少装箱商品明细，或包裹编号重复。');
  return { lines, packageCount: found.size };
}

export async function buildTruckAdr(session, orders, render) {
  const masters = new Map();
  const issues = [];
  const nonDangerous = [];
  const candidates = [];
  for (const order of orders) {
    const { code, customerCode, customerBillCode } = order;
    try {
      const detail = order.detail ?? (await fopGet(session, '/api/outStockController/view',
        { code, customerBillCode, customerCode })).data;
      if (!customerCode || (detail?.code && detail.code !== code)) throw new Error('FOP 出库单或客户编码无法核对。');
      const { lines, packageCount } = packageLines(detail, code);
      for (const line of lines) {
        const key = customerCode + ':' + line.fg;
        if (!masters.has(key)) {
          const result = await fopGet(session, '/api/goodsController/view', { code: line.fg, customerCode });
          if (!result?.data || result.data.code !== line.fg) throw new Error('FOP 缺少可核对的商品主数据。');
          masters.set(key, adrMaster(result.data));
        }
        line.fg = key;
      }
      if (lines.every(line => [0, '0'].includes(masters.get(line.fg).dangerousGoodsFlag))) {
        nonDangerous.push(code);
        continue;
      }
      const recipient = order.recipient ?? await queryCmrRecipient(session, detail, order);
      if (!recipient) {
        issues.push(code + '：FOP 未返回完整明文收件人地址，未生成卡车 ADR。');
        continue;
      }
      candidates.push({
        truck: true, tracking: code, order: code, lines, packageCount, palletCount: order.palletCount,
        grossKg: order.weightKg, warehouse: String(detail.warehouseCode || order.warehouseCode || ''),
        recipient,
      });
    } catch (error) {
      issues.push(code + '：' + (error?.code === 'AUTH_REQUIRED' ? 'FOP 会话已失效。' : error.message));
    }
  }
  const groups = [{ warehouses: [], files: candidates }];
  const result = candidates.length
    ? JSON.parse(await render({
      batch: '', warehouses: [], groups, masters: Object.fromEntries(masters), queriedAt: adrQueryDate(), issues,
    }))
    : { groups, issues };
  const id = randomUUID();
  const history = session.truckAdrResults ||= new Map();
  if (history.size >= 3) history.delete(history.keys().next().value);
  history.set(id, result.groups);
  return {
    id, issues: result.issues, nonDangerous,
    files: result.groups.flatMap(group => group.files.map(file => ({
      so: file.order, packageCount: file.packageCount, missing: file.missing.length,
    }))),
  };
}
