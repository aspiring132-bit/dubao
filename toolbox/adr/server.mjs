
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  WMS_WAREHOUSES, sendJson, sendFile, readJsonBody, queryWmsPage,
  fopStatusPayload, wmsStatusPayload,
} from '../server.mjs';
import { buildResult } from './live-data.mjs';
import { buildTruckAdr } from './truck.mjs';
import { diagnosticStage } from '../diagnostics.mjs';

const safeName = /^[A-Za-z0-9_-]{1,64}$/;
const ADR_WAREHOUSES = new Set([...WMS_WAREHOUSES, 'C0000000197']);

function render(payload) {
  return diagnosticStage(payload.groups ? 'ADR ZIP 打包' : payload.file ? 'ADR PDF 渲染' : 'ADR 明细汇总', () => new Promise((resolve, reject) => {
    const child = spawn(process.env.ADR_PYTHON || 'python',
      [fileURLToPath(new URL('./app.py', import.meta.url))], { windowsHide: true });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.resume();
    child.stdin.on('error', reject);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(new Error('PDF 生成失败。')));
    child.stdin.end(JSON.stringify(payload));
  }));
}

export function prepareTruckAdr(session, orders) {
  return buildTruckAdr(session, orders, render);
}

function sendDownload(response, content, type, filename, download) {
  response.writeHead(200, {
    'Content-Type': type,
    'Content-Length': content.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': (download ? 'attachment' : 'inline') + '; filename="' + filename + '"',
  });
  response.end(content);
}

async function readReport(fetchPage) {
  const first = await fetchPage(1);
  if (!Array.isArray(first.rows) || !Number.isInteger(first.totalCount) ||
      first.totalCount < first.rows.length || first.totalCount > 5000) {
    throw new Error('iWMS 返回行数无法核对，单次最多 5000 行。');
  }
  const rows = [...first.rows];
  for (let page = 2; page <= Math.ceil(first.totalCount / 100); page++) {
    const next = await fetchPage(page);
    if (!Array.isArray(next.rows) || next.totalCount !== first.totalCount) {
      throw new Error('iWMS 结果在分页期间变化，请重新查询。');
    }
    rows.push(...next.rows);
  }
  if (rows.length !== first.totalCount) throw new Error('iWMS 分页行数与总数不一致。');
  return rows;
}

export async function queryBatchPacking(session, warehouse, batch, issues) {
  const deliveryRows = await readReport(page => queryWmsPage(session, warehouse, '', '', page, undefined, batch));
  const links = new Map();
  let incomplete = 0;
  for (const row of deliveryRows) {
    if (String(row.batch_no ?? '').trim().toUpperCase() !== batch) throw new Error('iWMS 返回了不同的交接批次。');
    const container = String(row.shipping_container_no ?? '').trim();
    const packageNo = String(row.package_no ?? '').trim().toUpperCase();
    if (!safeName.test(container) || !packageNo) {
      incomplete++;
      continue;
    }
    if (!links.has(container)) links.set(container, new Set());
    links.get(container).add(packageNo);
  }
  if (incomplete) issues.push(warehouse + ' 有 ' + incomplete + ' 条交接明细缺发货容器号或包裹号。');

  const containers = [];
  for (const [container, packages] of links) {
    try {
      const packingRows = await readReport(page => queryWmsPage(session, warehouse, '', '', page, container));
      const rows = packingRows.filter(row => packages.has(String(row.PACKAGE_NO ?? '').trim().toUpperCase()));
      const found = new Set(rows.map(row => String(row.PACKAGE_NO).trim().toUpperCase()));
      if (found.size !== packages.size) {
        issues.push(warehouse + ' / ' + container + ' 有 ' + (packages.size - found.size) + ' 个批次包裹缺少打包明细。');
      }
      containers.push({ container, rows });
    } catch (error) {
      if (error.code === 'AUTH_REQUIRED') throw error;
      issues.push(warehouse + ' / ' + container + ' 查询失败：' + error.message);
    }
  }
  return { warehouse, containers, containerCount: links.size };
}

async function liveQuery(session, { batch, warehouses }) {
  if (!session.wmsToken || session.wmsState !== 'ready') throw new Error('请先登录 iWMS。');
  if (!session.fopCookieHeader || session.fopState !== 'ready') throw new Error('请先登录 FOP。');

  const reports = [];
  const queryIssues = [];
  for (const warehouse of warehouses) {
    try {
      reports.push(await queryBatchPacking(session, warehouse, batch, queryIssues));
    } catch (error) {
      if (error.code === 'AUTH_REQUIRED') throw error;
      queryIssues.push(warehouse + ' 查询失败：' + error.message);
    }
  }
  const result = JSON.parse(await render(await buildResult(session, batch, reports)));
  result.issues.unshift(...queryIssues);
  return result;
}

export async function handleAdr(request, response, url, session) {
  try {
    if (request.method === 'POST' && request.headers.origin &&
      new URL(request.headers.origin).host !== request.headers.host) {
      sendJson(response, 403, { error: '请从杜堡工具箱发起操作。' });
      return;
    }
    if (request.method === 'GET' && url.pathname === '/adr/') {
      await sendFile(response, fileURLToPath(new URL('./index.html', import.meta.url)), 'text/html; charset=utf-8');
    } else if (request.method === 'GET' && url.pathname === '/adr/api/status') {
      sendJson(response, 200, { wms: wmsStatusPayload(session), fop: fopStatusPayload(session) });
    } else if (request.method === 'POST' && url.pathname === '/adr/api/query') {
      const body = await readJsonBody(request);
      const batch = String(body?.batch || '').trim().toUpperCase();
      const warehouses = [...new Set(Array.isArray(body?.warehouses) ? body.warehouses : [])];
      if (!safeName.test(batch) || !warehouses.length || warehouses.some(code => !ADR_WAREHOUSES.has(code))) {
        throw new Error('请输入有效批次号，并选择至少一个仓库。');
      }
      const result = await liveQuery(session, { batch, warehouses });
      const id = randomUUID();
      session.adrResult = { id, ...result };
      sendJson(response, 200, { id, ...result });
    } else if (request.method === 'GET' && ['/adr/truck/pdf', '/adr/truck/zip'].includes(url.pathname)) {
      const groups = session.truckAdrResults?.get(url.searchParams.get('id'));
      const files = groups?.flatMap(group => group.files) || [];
      if (!files.length) {
        sendJson(response, 404, { error: '没有可下载的卡车 ADR，请重新生成。' });
        return;
      }
      if (url.pathname === '/adr/truck/zip') {
        sendDownload(response, await render({ groups }), 'application/zip', 'Truck-ADR.zip', true);
      } else {
        const file = files.find(item => item.order === url.searchParams.get('so'));
        if (!file) {
          sendJson(response, 404, { error: '没有找到对应 SO 的卡车 ADR。' });
          return;
        }
        sendDownload(response, await render({ file }), 'application/pdf', file.order + '.pdf',
          url.searchParams.get('download') === '1');
      }
    } else if (request.method === 'GET' && ['/adr/pdf', '/adr/zip'].includes(url.pathname)) {
      const result = session.adrResult;
      if (!result || result.id !== url.searchParams.get('id')) {
        sendJson(response, 404, { error: '查询结果已失效，请重新查询。' });
        return;
      }
      if (url.pathname === '/adr/zip') {
        if (!result.groups.some(group => group.files.length)) throw new Error('没有可下载的 PDF。');
        sendDownload(response, await render({ groups: result.groups }), 'application/zip',
          'ADR_' + result.batch + '_TEST.zip', true);
      } else {
        const file = result.groups.flatMap(group => group.files).find(item =>
          item.warehouse === url.searchParams.get('warehouse') && item.tracking === url.searchParams.get('tracking'));
        if (!file) throw new Error('没有找到对应的 PDF。');
        sendDownload(response, await render({ file }), 'application/pdf', file.tracking + '.pdf',
          url.searchParams.get('download') === '1');
      }
    } else {
      sendJson(response, 404, { error: '未找到页面。' });
    }
  } catch (error) {
    sendJson(response, error?.code === 'AUTH_REQUIRED' ? 401 : 400, { error: error.message || '操作失败。' });
  }
}
