import { lookupFopGoods, fopGet, getFopOrderNumber } from '../server.mjs';

const identifier = /^[A-Za-z0-9_-]{1,64}$/;
const soPattern = /^SO[A-Z0-9]{1,62}$/;
const keys = {
  container: ['shipping_container_no', 'shippingContainerNo'],
  package: ['PACKAGE_NO'],
  tracking: ['TRACKING_NO'],
  order: ['OUTBOUND_NO'],
  fg: ['goods_code', 'goodsCode', 'goods_no', 'goodsNo', 'sku_no', 'skuNo', 'item_no', 'itemNo'],
  qty: ['PACKAGE_QTY'],
  gross: ['PACKAGE_WEIGHT'],
  carrier: ['carrier_name', 'carrierName'],
};

function read(row, aliases, valid = () => true) {
  const values = [...new Set(aliases.map(key => String(row[key] ?? '').trim()).filter(valid).filter(Boolean))];
  return values.length === 1 ? values[0] : '';
}

export function normalize(row, container) {
  const actualContainer = read(row, keys.container);
  const pkg = read(row, keys.package, value => /^JDW[A-Z0-9-]+$/i.test(value));
  const tracking = read(row, keys.tracking, identifier.test.bind(identifier));
  const rawOrder = read(row, keys.order);
  const order = identifier.test(rawOrder) ? rawOrder : '';
  const baseOrder = getFopOrderNumber(order).toUpperCase();
  const lookupOrder = soPattern.test(baseOrder) ? baseOrder : '';
  const fg = read(row, keys.fg, value => /^FG[A-Z0-9]+$/i.test(value));
  const qty = read(row, keys.qty, value => /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) && Number(value) > 0);
  const missing = Object.entries({ PACKAGE_NO: pkg, TRACKING_NO: tracking, goodsNo: fg, PACKAGE_QTY: qty })
    .filter(([, value]) => !value).map(([field]) => field);
  if (actualContainer && actualContainer !== container) throw new Error('iWMS 返回了不同的发货容器号。');
  if (missing.length) {
    throw new Error('iWMS 打包明细缺少可核对字段 ' + missing.join(', ') + (pkg ? '，包裹 ' + pkg : '') + '。');
  }
  return { package: pkg, tracking, order, lookupOrder, orderIssue: lookupOrder ? '' : (!rawOrder ? 'OUTBOUND_NO 为空' :
    'OUTBOUND_NO 无法识别为 FOP SO 单号' + (order ? '（' + order + '）' : '')), fg, qty: Number(qty),
    grossKg: read(row, keys.gross, value => /^\d+(\.\d+)?$/.test(value)),
    carrier: read(row, keys.carrier) };
}

async function carriersFromFop(session, orders) {
  const carriers = new Map();
  for (let offset = 0; offset < orders.length; offset += 100) {
    const batchCodes = orders.slice(offset, offset + 100);
    const requested = new Set(batchCodes);
    const pageSize = 100;
    for (let page = 1; page <= 20; page++) {
      const result = await fopGet(session, '/api/outStockController/queryOutStockPageByPost',
        { page, pageSize }, { page, pageSize, outstockType: 20, batchCodes });
      if (!Array.isArray(result?.data?.rows)) throw new Error('FOP 出库接口未返回订单列表。');
      for (const row of result.data.rows) {
        const name = String(row.serviceProductName || '').trim();
        if (!requested.has(row.code) || !name) continue;
        if (carriers.has(row.code) && carriers.get(row.code) !== name) throw new Error(row.code + ' 返回多个承运服务名称。');
        carriers.set(row.code, name);
      }
      const pages = Number(result.data.pages ?? Math.ceil(Number(result.data.total ?? result.data.rows.length) / pageSize));
      if (!Number.isInteger(pages) || pages > 20) throw new Error('FOP 出库接口分页无法核对。');
      if (page >= pages) break;
    }
  }
  return carriers;
}

export function adrMaster(detail) {
  return {
    dangerousGoodsFlag: detail.dangerousGoodsFlag ?? detail.dangerProductFlag,
    un: detail.dangerousCode, psn: detail.properShippingName, class: detail.mainDangerClass,
    netKg: detail.customerElectricNetWeight, exemptFlag: detail.exemptFlag, adrScore: detail.adrScore,
  };
}

export function adrQueryDate() {
  return new Intl.DateTimeFormat('de-DE', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

export async function buildResult(session, batch, reports) {
  const master = new Map();
  const candidates = [];
  const warehouses = [];
  const issues = [];
  const seen = new Map();
  for (const { warehouse, containers, containerCount } of reports) {
    const packages = new Map();
    const trackingToPackage = new Map();
    const packingRows = containers.flatMap(({ container, rows }) => rows.map(raw => ({ container, raw })));
    for (const { container, raw } of packingRows) {
      const row = normalize(raw, container);
      const existing = packages.get(row.package);
      if ((existing && (existing.container !== container || existing.tracking !== row.tracking ||
        (existing.order && row.order && (existing.lookupOrder || existing.order) !== (row.lookupOrder || row.order)) ||
        existing.carrier !== row.carrier || existing.grossKg !== row.grossKg)) ||
        (trackingToPackage.has(row.tracking) && trackingToPackage.get(row.tracking) !== row.package)) {
        throw new Error(warehouse + ' 的包裹关联存在冲突，请核对 iWMS。');
      }
      trackingToPackage.set(row.tracking, row.package);
      if (!existing) packages.set(row.package, { ...row, warehouse, container, lines: [] });
      else if (!existing.order && row.order) {
        existing.order = row.order;
        existing.lookupOrder = row.lookupOrder;
        existing.orderIssue = row.orderIssue;
      }
      packages.get(row.package).lines.push({ fg: row.fg, qty: row.qty });
    }
    const unresolvedOrders = [...packages.values()].filter(file => file.orderIssue).length;
    warehouses.push({ warehouse, count: packages.size, containerCount });
    if (unresolvedOrders) issues.push(warehouse + ' 有 ' + unresolvedOrders + ' 个包裹的 iWMS 出库单号无法关联 FOP。');
    if (!packages.size) continue;
    const files = [...packages.values()];
    const fingerprint = JSON.stringify(files.map(file => {
      const quantities = new Map();
      for (const line of file.lines) quantities.set(line.fg, (quantities.get(line.fg) || 0) + line.qty);
      return [file.package, file.tracking, file.order, [...quantities].sort()];
    }).sort());
    if (seen.has(fingerprint)) {
      seen.get(fingerprint).warehouses.push(warehouse);
      continue;
    }
    const group = { warehouses: [warehouse], files };
    seen.set(fingerprint, group);
    candidates.push(group);
  }

  for (const code of new Set(candidates.flatMap(group => group.files.flatMap(file => file.lines.map(line => line.fg))))) {
    const reply = await lookupFopGoods(session, code, true);
    if (!reply.ok) throw new Error('FOP 商品 ' + code + '：' + reply.error);
    master.set(code, adrMaster(reply.detail));
  }

  for (const group of candidates) {
    group.files = group.files.filter(file => file.lines.some(line => ![0, '0'].includes(master.get(line.fg).dangerousGoodsFlag)));
  }
  const orders = [...new Set(candidates.flatMap(group => group.files
    .filter(file => !file.carrier && file.lookupOrder).map(file => file.lookupOrder)))];
  const carriers = await carriersFromFop(session, orders);
  for (const group of candidates) {
    for (const file of group.files) {
      file.carrier ||= carriers.get(file.lookupOrder) || '';
      if (file.orderIssue) issues.push(file.tracking + '：' + file.orderIssue + (file.carrier ? '。' : '，承运商待核对。'));
    }
  }
  return { batch, warehouses, groups: candidates, masters: Object.fromEntries(master), queriedAt: adrQueryDate(), issues };
}

