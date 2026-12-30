import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

const current = new AsyncLocalStorage();
const routes = new Map([
  ['POST /api/process', 'prealert'], ['POST /api/wms/query', 'wms'],
  ['POST /api/cmr', 'cmr'], ['POST /api/pallets', 'pallets'],
  ['POST /adr/api/query', 'adr'], ['GET /adr/pdf', 'adr'], ['GET /adr/zip', 'adr'],
  ['GET /adr/truck/pdf', 'cmr'], ['GET /adr/truck/zip', 'cmr'],
]);
const labels = {
  prealert: 'DHL Pre-Alert（新）', legacy: 'DHL Pre-Alert（旧）', wms: 'iWMS 交接查询',
  cmr: 'CMR&卡车ADR', pallets: 'SO → PL 托盘', adr: '包裹 ADR',
};
const outcomes = { completed: '完成', partial: '部分完成或待核对', failed: '失败' };

function issueType(message = '') {
  if (/429|限流|频繁|too many requests/i.test(message)) return '接口限流';
  if (/登录|会话|鉴权|权限|unauthorized|forbidden/i.test(message)) return '登录或权限';
  if (/超时|timeout/i.test(message)) return '请求超时';
  if (/内网|网络|fetch failed|ECONN/i.test(message)) return '网络连接';
  if (/PDF|ZIP|render/i.test(message)) return '文件生成或读取';
  if (/净重|UN、PSN|豁免|分数|危险品标记/i.test(message)) return '危险品字段待核对';
  if (/缺少|缺发货|未返回|为空|未找到|没有找到|no data/i.test(message)) return '业务数据缺失';
  if (/JSON|格式|解析/i.test(message)) return '数据格式';
  if (/请选择|请填写|请输入|请拆分|过大/i.test(message)) return '输入校验';
  return '其他查询或处理异常';
}

function event(stage, result, milliseconds = 0, reference) {
  const operation = current.getStore();
  if (!operation) return;
  const key = stage + ' / ' + result;
  const existing = operation.events.get(key);
  if (existing) {
    existing.count++;
    existing.ms += milliseconds;
    return;
  }
  if (operation.events.size >= 200) {
    operation.omitted++;
    return;
  }
  operation.events.set(key, { count: 1, ms: milliseconds, reference });
}

export async function diagnosticStage(stage, work, classify = () => '完成') {
  if (!current.getStore()) return work();
  const began = Date.now();
  try {
    const result = await work();
    const reference = result?.headers?.get?.('x-request-id') || result?.headers?.get?.('x-trace-id');
    const safeReference = /^[0-9a-f]{32}$|^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference || '')
      ? reference : undefined;
    event(stage, classify(result), Date.now() - began, safeReference);
    return result;
  } catch (error) {
    event(stage, '失败 · ' + issueType(error?.message), Date.now() - began);
    throw error;
  }
}

export function diagnosticFetch(stage, input, options) {
  return diagnosticStage(stage, () => fetch(input, options), response => 'HTTP ' + response.status);
}

export function diagnosticIssue(stage, message) {
  event(stage, issueType(message));
}

export function diagnosticInput(body) {
  const operation = current.getStore();
  if (!operation) return;
  if (operation.feature === 'prealert' && body?.mode === 'legacy') operation.feature = 'legacy';
  for (const [label, items] of Object.entries({
    '输入行数': body?.rows, '输入单数': body?.numbers, '所选仓库数': body?.warehouses || body?.warehouseCodes,
  })) if (Array.isArray(items)) operation.totals[label] = items.length;
}

export function diagnosticResponse(response, status, value) {
  const operation = current.getStore();
  if (!operation) return;
  const issues = [...(value?.issues || []), ...(value?.truckAdr?.issues || [])];
  const files = value?.groups?.flatMap(group => group.files || []);
  const incomplete = Number.isInteger(value?.succeeded) && value.succeeded < value.total;
  const counts = {
    '结果总数': value?.total, '完整行数': value?.succeeded, '返回行数': value?.results?.length ?? value?.rows?.length,
    '匹配单数': value?.references?.length, '托盘数': value?.palletCount, '生成文件数': files?.length, '待核对项': issues.length,
    '匹配包裹数': value?.warehouses?.reduce((sum, warehouse) => sum + (warehouse.count || 0), 0),
    '卡车 ADR 文件数': value?.truckAdr?.files?.length, '确认非危险品 SO 数': value?.truckAdr?.nonDangerous?.length,
  };
  for (const [label, count] of Object.entries(counts)) {
    if (Number.isSafeInteger(count) && count >= 0) operation.totals[label] = count;
  }
  if (status >= 400) diagnosticIssue('业务结果', value?.error);
  for (const issue of issues) diagnosticIssue('待核对项', typeof issue === 'string' ? issue : issue?.message);
  if (incomplete) {
    for (const row of value.results || []) {
      if (row.error) diagnosticIssue('明细行', row.error);
    }
  }
  operation.outcome = status >= 400 ? 'failed' : issues.length || incomplete || value?.consignee === ''
    || value?.truckAdr?.files?.some(file => file.missing)
    || files?.some(file => file.missing?.length) ? 'partial' : 'completed';
  response.setHeader('X-Diagnostic-Outcome', operation.outcome);
}

export function withDiagnostics(request, response, pathname, session, version, work) {
  const action = request.method + ' ' + pathname;
  const feature = routes.get(action);
  if (!feature) return work();
  const operation = {
    id: randomUUID(), feature, action, version, started: Date.now(), totals: {},
    events: new Map(), omitted: 0,
  };
  response.setHeader('X-Diagnostic-Id', operation.id);
  function finish() {
    operation.ended = Date.now();
    operation.http = response.statusCode;
    operation.outcome = response.writableFinished ? operation.outcome || (operation.http >= 400 ? 'failed' : 'completed') : 'failed';
    if (!response.writableFinished) operation.totals['浏览器连接提前中断'] = 1;
    const history = session.diagnostics ||= [];
    history.unshift(operation);
    history.length = Math.min(history.length, 20);
  }
  response.once('finish', finish);
  response.once('close', () => { if (!response.writableFinished) finish(); });
  return current.run(operation, work);
}

export function sendDiagnostics(response, pathname, session) {
  const history = session.diagnostics || [];
  if (pathname === '/api/diagnostics') {
    return response.end(JSON.stringify(history.map(({ id, feature, outcome, started, action }) =>
      ({ id, feature, outcome, started, label: labels[feature], action }))));
  }
  const operation = history.find(item => item.id === pathname.split('/').at(-1));
  if (!operation) {
    response.statusCode = 404;
    return response.end('日志已过期或不存在，请重现问题后再导出。');
  }
  const { id, feature, action, version, started, ended, outcome, http, totals, events } = operation;
  const timestamp = new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'long',
  }).format(new Date(started));
  const lines = [
    '杜堡工具箱 · 本次操作排查日志', '排查编号 ' + id, '版本 ' + version,
    '时间（Europe/Paris） ' + timestamp, '功能 ' + labels[feature], '操作 ' + action,
    '结果 ' + outcomes[outcome] + ' · HTTP ' + http + ' · ' + (ended - started) + ' ms',
    ...Object.entries(totals).map(([label, count]) => label + ' ' + count), '', '处理步骤',
  ];
  let bytes = Buffer.byteLength(lines.join('\n'));
  let omitted = operation.omitted;
  for (const [key, data] of events) {
    const line = key + ' · ' + data.count + ' 次 · ' + data.ms + ' ms'
      + (data.reference ? ' · 请求编号 ' + data.reference : '');
    bytes += Buffer.byteLength(line) + 1;
    if (bytes > 99_900) omitted += data.count;
    else lines.push(line);
  }
  if (omitted) lines.push('因日志大小限制省略 ' + omitted + ' 条事件。');
  response.setHeader('Content-Disposition', 'attachment; filename="toolbox-log-' + id + '.txt"');
  response.end(lines.join('\n') + '\n');
}
