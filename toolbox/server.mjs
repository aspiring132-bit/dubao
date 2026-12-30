import { createServer } from 'node:http';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { chromium } from 'playwright-core';
import { diagnosticFetch, diagnosticInput, diagnosticIssue, diagnosticResponse, sendDiagnostics, withDiagnostics } from './diagnostics.mjs';

const ROOT = dirname(fileURLToPath(import.meta.url));
const APP_INFO = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 8787);
const FOP_BASE_URL = 'http://admin.eu-ifop.jd.com';
const WMS_QUERY_URL = 'https://eu-iwms-smartquery.jd.com/services/smartQueryWS?wsdl';
const WMS_LOGIN_URL = 'https://pulsar-eu-wms.jd.com/';
const WMS_WAREHOUSES = new Set(['C0020000050', 'C0020000043', 'C0020000070']);
const PRIVATE_CONFIG_PATH = join(ROOT, '.private-config.json');
const MAX_ROWS = 500;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_CONCURRENT_REQUESTS = 4;
const FOP_REQUEST_INTERVAL_MS = 700;
const FOP_MAX_ATTEMPTS = 4;
const FOP_RETRY_BASE_MS = 2000;
const ADMIN_SESSION_TTL_MS = 30 * 60 * 1000;
const VISITOR_SESSION_TTL_MS = 12 * 60 * 60 * 1000;
const VISITOR_COOKIE_NAME = 'prealert_session';

async function loadPrivateConfig() {
  try {
    return JSON.parse(await readFile(PRIVATE_CONFIG_PATH, 'utf8'));
  } catch {
    return {};
  }
}

let privateConfig = await loadPrivateConfig();
let dhlEnvironment = process.env.DHL_API_ENV === 'test'
  ? 'test'
  : (privateConfig?.dhl?.environment === 'test' ? 'test' : 'production');
let dhlUsername = process.env.DHL_USERNAME || privateConfig?.dhl?.username || '';
let dhlPassword = process.env.DHL_PASSWORD || privateConfig?.dhl?.password || '';
let adminConfig = privateConfig?.admin || null;
const adminSessions = new Map();

function createPasswordRecord(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 32).toString('hex');
  return { salt, hash };
}

function verifyPassword(password, record) {
  if (!record?.salt || !record?.hash) return false;
  const expected = Buffer.from(record.hash, 'hex');
  const actual = scryptSync(password, record.salt, expected.length);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function savePrivateConfig() {
  privateConfig = {
    admin: adminConfig,
    dhl: {
      username: dhlUsername,
      password: dhlPassword,
      environment: dhlEnvironment,
    },
  };
  await writeFile(PRIVATE_CONFIG_PATH, JSON.stringify(privateConfig, null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  });
}

function getDhlBaseUrl() {
  return dhlEnvironment === 'test'
    ? 'https://express.api.dhl.com/mydhlapi/test'
    : 'https://express.api.dhl.com/mydhlapi';
}

function dhlStatusPayload(includeUsername = false) {
  return {
    connected: Boolean(dhlUsername && dhlPassword),
    environment: dhlEnvironment,
    username: includeUsername ? dhlUsername : undefined,
  };
}

function appStatusPayload() {
  return {
    version: APP_INFO.version,
    adminConfigured: Boolean(adminConfig?.username && adminConfig?.password),
    dhl: dhlStatusPayload(false),
  };
}

function isLoopbackRequest(request) {
  const address = request.socket?.remoteAddress || '';
  return address === '127.0.0.1' || address === '::1' || address === '::ffff:127.0.0.1';
}

function createAdminSession() {
  const token = randomBytes(32).toString('base64url');
  adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return token;
}

function requireAdminSession(request) {
  const token = String(request.headers['x-admin-token'] || '');
  const expiresAt = adminSessions.get(token);
  if (!expiresAt || expiresAt <= Date.now()) {
    if (token) adminSessions.delete(token);
    return null;
  }
  adminSessions.set(token, Date.now() + ADMIN_SESSION_TTL_MS);
  return token;
}

const visitorSessions = new Map();

function sendJson(response, statusCode, value) {
  diagnosticResponse(response, statusCode, value);
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(JSON.stringify(value));
}

function sendPng(response, statusCode, content) {
  response.writeHead(statusCode, {
    'Content-Type': 'image/png',
    'Content-Length': content.length,
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(content);
}

async function sendFile(response, path, contentType) {
  try {
    const content = await readFile(path);
    response.writeHead(200, {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    response.end(content);
  } catch {
    sendJson(response, 404, { error: 'File not found' });
  }
}

async function readJsonBody(request) {
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length > MAX_BODY_BYTES) {
      const error = new Error('请求内容过大');
      error.statusCode = 413;
      throw error;
    }
    chunks.push(chunk);
  }
  const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  diagnosticInput(body);
  return body;
}

function parseJson(text) {
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function parseCookieHeader(header) {
  const values = new Map();
  for (const part of String(header || '').split(/;\s*/)) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    values.set(part.slice(0, index), part.slice(index + 1));
  }
  return values;
}

function getFopTenantCode(cookieHeader = '') {
  const rawTenant = parseCookieHeader(cookieHeader).get('fop_tenant_admin');
  if (!rawTenant) return 'A0000000033';
  try {
    const value = JSON.parse(decodeURIComponent(rawTenant));
    return value?.tenantCode || value?.orgCode || 'A0000000033';
  } catch {
    return 'A0000000033';
  }
}

function cookiesToHeader(cookies) {
  return cookies
    .filter((cookie) => cookie?.name && cookie?.value)
    .map((cookie) => cookie.name + '=' + cookie.value)
    .join('; ');
}

function getFopHeaders(cookieHeader = '') {
  return {
    Cookie: cookieHeader,
    Accept: 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/156 Safari/537.36',
    'X-Requested-With': 'XMLHttpRequest',
    language: 'zh_CN',
    'Time-Zone': 'GMT+01:00',
    'Time-Zone-City': 'Europe/Paris',
  };
}

function createVisitorSession(id) {
  return {
    id,
    lastAccess: Date.now(),
    fopCookieHeader: '',
    fopState: 'login_required',
    fopLastError: '',
    fopRequestGate: Promise.resolve(),
    fopNextRequestAt: 0,
    loginBrowser: null,
    loginContext: null,
    loginTask: null,
    wmsToken: '',
    wmsUsername: '',
    wmsState: 'login_required',
    wmsLastError: '',
    wmsLoginBrowser: null,
    wmsLoginContext: null,
    wmsLoginTask: null,
  };
}

function getVisitorSession(request, response) {
  const cookies = parseCookieHeader(request.headers.cookie || '');
  let id = cookies.get(VISITOR_COOKIE_NAME) || '';
  let session = visitorSessions.get(id);
  if (!session) {
    id = randomBytes(24).toString('base64url');
    session = createVisitorSession(id);
    visitorSessions.set(id, session);
    const secure = process.env.COOKIE_SECURE === '1' ? '; Secure' : '';
    response.setHeader('Set-Cookie', VISITOR_COOKIE_NAME + '=' + id
      + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + Math.floor(VISITOR_SESSION_TTL_MS / 1000) + secure);
  }
  session.lastAccess = Date.now();
  return session;
}

async function closeVisitorLogin(session) {
  if (session.loginContext) await session.loginContext.close().catch(() => {});
  if (session.loginBrowser) await session.loginBrowser.close().catch(() => {});
  session.loginContext = null;
  session.loginBrowser = null;
}

async function closeWmsLogin(session) {
  if (session.wmsLoginContext) await session.wmsLoginContext.close().catch(() => {});
  if (session.wmsLoginBrowser) await session.wmsLoginBrowser.close().catch(() => {});
  session.wmsLoginContext = null;
  session.wmsLoginBrowser = null;
}

setInterval(() => {
  const cutoff = Date.now() - VISITOR_SESSION_TTL_MS;
  for (const [id, session] of visitorSessions) {
    if (session.lastAccess >= cutoff) continue;
    closeVisitorLogin(session).catch(() => {});
    closeWmsLogin(session).catch(() => {});
    visitorSessions.delete(id);
  }
}, 10 * 60 * 1000).unref();

async function probeFopCookie(cookieHeader) {
  if (!cookieHeader) return false;
  try {
    const response = await diagnosticFetch('FOP 会话验证', FOP_BASE_URL + '/api/user/info', {
      headers: getFopHeaders(cookieHeader),
      redirect: 'manual',
      signal: AbortSignal.timeout(12000),
    });
    if (response.status >= 300 && response.status < 400) return false;
    if (!response.ok) return false;
    const payload = parseJson(await response.text());
    return payload?.success === true || Boolean(payload?.data);
  } catch {
    return false;
  }
}

async function probeFopNetwork() {
  try {
    const response = await fetch(FOP_BASE_URL + '/', {
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    return {
      connected: true,
      message: '已连接 JD 内网',
      statusCode: response.status,
    };
  } catch {
    return {
      connected: false,
      message: '无法连接 iFOP，请检查 JD 内网或 VPN',
      statusCode: null,
    };
  }
}

async function probeWmsNetwork() {
  try {
    const response = await fetch(WMS_QUERY_URL, { redirect: 'manual', signal: AbortSignal.timeout(8000) });
    return { connected: true, message: '已连接 iWMS 服务', statusCode: response.status };
  } catch {
    return { connected: false, message: '无法连接 iWMS，请检查 JD 内网或 VPN', statusCode: null };
  }
}

async function fopDiagnosticsPayload(session) {
  const network = await probeFopNetwork();
  if (network.connected && session.fopState !== 'waiting_login') await ensureFopSession(session);
  return {
    network,
    session: fopStatusPayload(session),
  };
}

async function ensureFopSession(session) {
  if (session.fopState === 'waiting_login') return false;
  if (session.fopCookieHeader && await probeFopCookie(session.fopCookieHeader)) {
    session.fopState = 'ready';
    session.fopLastError = '';
    return true;
  }
  session.fopCookieHeader = '';
  session.fopState = 'login_required';
  return false;
}

async function launchFopBrowser() {
  const configuredChannel = String(process.env.FOP_BROWSER_CHANNEL || '').trim();
  const channels = [...new Set([configuredChannel, 'chrome', 'msedge'].filter(Boolean))];
  for (const channel of channels) {
    try {
      return await chromium.launch({
        channel,
        headless: false,
        args: ['--new-window'],
      });
    } catch {
    }
  }
  const error = new Error('未找到可用于 FOP 登录的 Chrome 或 Microsoft Edge。');
  error.code = 'BROWSER_REQUIRED';
  throw error;
}

async function startFopLogin(session) {
  if (session.loginTask) return session.loginTask;
  session.fopState = 'waiting_login';
  session.fopLastError = '';
  session.loginTask = (async () => {
    try {
      const browser = await launchFopBrowser();
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1280, height: 900 },
      });
      session.loginBrowser = browser;
      session.loginContext = context;
      const page = await context.newPage();
      await page.goto(FOP_BASE_URL + '/', {
        waitUntil: 'domcontentloaded',
        timeout: 45000,
      }).catch(() => {});
      await page.bringToFront().catch(() => {});

      const deadline = Date.now() + 10 * 60 * 1000;
      while (Date.now() < deadline) {
        if (!browser.isConnected() || page.isClosed()) {
          session.fopState = 'login_required';
          session.fopLastError = '登录窗口已关闭，请重新打开。';
          return;
        }
        const cookies = await context.cookies([FOP_BASE_URL]);
        const header = cookiesToHeader(cookies);
        if (await probeFopCookie(header)) {
          session.fopCookieHeader = header;
          session.fopState = 'ready';
          session.fopLastError = '';
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      session.fopState = 'login_required';
      session.fopLastError = '登录等待超时，请重新打开登录页面。';
    } catch (error) {
      session.fopState = 'login_required';
      session.fopLastError = error?.code === 'BROWSER_REQUIRED'
        ? '未找到 Chrome 或 Microsoft Edge，无法打开 FOP 登录页面。'
        : 'FOP 登录页面打开失败，请重试。';
    } finally {
      await closeVisitorLogin(session);
    }
  })().finally(() => {
    session.loginTask = null;
  });
  return session.loginTask;
}

function fopStatusPayload(session) {
  const labels = {
    ready: 'FOP 会话有效',
    waiting_login: '登录窗口已打开，请完成登录',
    login_required: '需要登录 FOP',
    unknown: '正在检查 FOP 会话',
  };
  return {
    status: session.fopState,
    ready: session.fopState === 'ready',
    message: labels[session.fopState] || labels.unknown,
    tenantCode: session.fopState === 'ready' ? getFopTenantCode(session.fopCookieHeader) : null,
    error: session.fopLastError || null,
  };
}

function wmsStatusPayload(session, network = null) {
  const labels = {
    ready: 'iWMS 会话有效',
    waiting_login: '登录窗口已打开，请完成登录',
    login_required: '需要登录 iWMS',
  };
  return {
    network,
    status: session.wmsState,
    ready: session.wmsState === 'ready' && Boolean(session.wmsToken),
    message: labels[session.wmsState] || '正在检查 iWMS 会话',
    error: session.wmsLastError || null,
    username: session.wmsState === 'ready' ? session.wmsUsername : null,
  };
}

async function startWmsLogin(session) {
  if (session.wmsLoginTask) return session.wmsLoginTask;
  session.wmsState = 'waiting_login';
  session.wmsLastError = '';
  session.wmsLoginTask = (async () => {
    try {
      const browser = await launchFopBrowser();
      const context = await browser.newContext({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } });
      session.wmsLoginBrowser = browser;
      session.wmsLoginContext = context;
      const page = await context.newPage();
      page.on('request', (request) => {
        const authorization = String(request.headers()?.authorization || '');
        if (/^Bearer\s+\S+/i.test(authorization)) {
          session.wmsToken = authorization.replace(/^Bearer\s+/i, '');
          try {
            const payload = JSON.parse(Buffer.from(session.wmsToken.split('.')[1], 'base64url').toString('utf8'));
            session.wmsUsername = String(payload.loginAccount || '');
          } catch {
            session.wmsUsername = '';
          }
        }
      });
      await page.goto(WMS_LOGIN_URL, { waitUntil: 'domcontentloaded', timeout: 45000 }).catch(() => {});
      await page.bringToFront().catch(() => {});
      const deadline = Date.now() + 10 * 60 * 1000;
      while (Date.now() < deadline) {
        if (!browser.isConnected() || page.isClosed()) {
          session.wmsState = 'login_required';
          session.wmsLastError = '登录窗口已关闭，请重新打开。';
          return;
        }
        if (session.wmsToken) {
          session.wmsState = 'ready';
          session.wmsLastError = '';
          return;
        }
        await sleep(1000);
      }
      session.wmsState = 'login_required';
      session.wmsLastError = '登录等待超时，请重新打开登录页面。';
    } catch (error) {
      session.wmsState = 'login_required';
      session.wmsLastError = error?.code === 'BROWSER_REQUIRED'
        ? '未找到 Chrome 或 Microsoft Edge，无法打开 iWMS 登录页面。'
        : 'iWMS 登录页面打开失败，请重试。';
    } finally {
      await closeWmsLogin(session);
    }
  })().finally(() => { session.wmsLoginTask = null; });
  return session.wmsLoginTask;
}

function decodeXmlText(value) {
  return String(value || '')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
}

function escapeXmlText(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function parseFirstJsonValue(value) {
  const text = String(value || '');
  const objectStart = text.indexOf('{');
  const arrayStart = text.indexOf('[');
  const starts = [objectStart, arrayStart].filter((index) => index >= 0);
  if (!starts.length) throw new Error('响应中没有 JSON 数据。');
  const start = Math.min(...starts);
  const opening = text[start];
  const closing = opening === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') { inString = true; continue; }
    if (character === opening) depth += 1;
    else if (character === closing) {
      depth -= 1;
      if (depth === 0) return JSON.parse(text.slice(start, index + 1));
    }
  }
  throw new Error('响应中的 JSON 数据不完整。');
}

async function queryWmsPage(session, warehouseCode, startTime, endTime, currentPage, container, batch, packingTime = false) {
  if (!session.wmsToken || session.wmsState !== 'ready') throw createAuthError('需要登录 iWMS');
  const query = {
    Id: 'wms_ob_delivery_query', Name: 'deliveryResultQuery', WkNo: session.wmsUsername, UserName: session.wmsUsername,
    ReportModelId: '', SqlLimit: '5000', ListSqlOrder: [],
    ListSqlWhere: [{ FirstValue: startTime, SecondValue: endTime, Compare: 9, FieldId: 'opd.update_time', FieldName: 'handoverFinshTime', Location: '' }],
    PageSize: 100, CurrentPage: currentPage, orgNo: '1', distributeNo: '1', warehouseNo: warehouseCode,
  };
  if (batch) {
    query.ListSqlWhere = [{ FirstValue: batch, Compare: 0, FieldId: 'opd.batch_no', FieldName: 'deliveryBatchNo', Location: '' }];
  } else if (container || packingTime) {
    query.Id = 'aos_check_platform';
    query.Name = 'checkPackageNumber';
    query.ListSqlWhere = container
      ? [{ FirstValue: container, Compare: 10, FieldId: 'M.shipping_container_no', FieldName: 'shippingContainerNo', Location: '' }]
      : [{ FirstValue: startTime, SecondValue: endTime, Compare: 9, FieldId: 'M.CREATE_TIME', FieldName: 'packingTime', Location: '' }];
  }
  const body = '<?xml version="1.0" encoding="UTF-8"?>'
    + '<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body>'
    + '<wms3:queryWs xmlns:wms3="http://wms3.360buy.com">'
    + '<arg0>{&quot;bizType&quot;:&quot;queryReportByCondition&quot;,&quot;uuid&quot;:&quot;1&quot;,&quot;callCode&quot;:&quot;360BUY.WMS3.WS.CALLCODE.10401&quot;}</arg0>'
    + '<arg1>' + escapeXmlText(JSON.stringify(query)) + '</arg1></wms3:queryWs></soap:Body></soap:Envelope>';
  const response = await diagnosticFetch(container || packingTime ? 'iWMS 打包明细' : 'iWMS 交接查询', WMS_QUERY_URL, {
    method: 'POST',
    headers: {
      Authorization: 'Bearer ' + session.wmsToken,
      Accept: 'application/xml, text/xml, */*; q=0.01',
      'Content-Type': 'text/xml; charset=UTF-8',
      Origin: 'https://pulsar-eu-wms.jd.com', Referer: WMS_LOGIN_URL,
      routerule: '1,1,' + warehouseCode, username: session.wmsUsername,
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/158 Safari/537.36',
      'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-site',
    },
    body,
    signal: AbortSignal.timeout(30000),
  });
  if (response.status === 401 || response.status === 403) {
    session.wmsToken = ''; session.wmsState = 'login_required';
    throw createAuthError('iWMS 登录已失效，请重新登录。');
  }
  if (!response.ok) throw new Error('iWMS 接口返回 HTTP ' + response.status);
  const xml = await response.text();
  const match = xml.match(/<(?:\w+:)?(?:return|queryWsReturn)>([\s\S]*?)<\/(?:\w+:)?(?:return|queryWsReturn)>/i);
  if (!match) throw new Error('iWMS 响应中没有查询结果。');
  const raw = match[1].trim();
  const decoded = raw.startsWith('<![CDATA[') && raw.endsWith(']]>') ? raw.slice(9, -3) : decodeXmlText(raw);
  const outer = parseFirstJsonValue(decoded);
  if ((container || batch || packingTime) && outer.success === false) throw new Error('iWMS 未返回有效查询结果。');
  const emptyContainer = (container || batch || packingTime) && outer.totalCount != null && Number(outer.totalCount) === 0 &&
    (outer.data == null || ['null', '', '\"\"'].includes(String(outer.data).trim()));
  const rows = emptyContainer ? [] : Array.isArray(outer.data) ? outer.data : parseFirstJsonValue(outer.data || '[]');
  return { totalCount: outer.totalCount == null && packingTime ? NaN : Number(outer.totalCount || 0), rows };
}

async function queryWmsDeliveries(session, warehouseCode, startTime, endTime) {
  const first = await queryWmsPage(session, warehouseCode, startTime, endTime, 1);
  const pages = Math.max(1, Math.ceil(first.totalCount / 100));
  if (pages > 50) throw new Error('查询结果超过 5000 行，请缩短时间范围。');
  const rows = [...first.rows];
  for (let page = 2; page <= pages; page += 1) {
    const next = await queryWmsPage(session, warehouseCode, startTime, endTime, page);
    rows.push(...next.rows);
  }
  return {
    total: rows.length,
    warehouseCode,
    startTime,
    endTime,
    results: rows.map((row) => ({
      soNumber: String(row.outbound_no || ''), shipNo: String(row.ship_no || ''),
      carrierName: String(row.carrier_name || ''), containerNo: String(row.container_no || ''),
    })),
  };
}

function wmsPackingValue(row, aliases) {
  for (const alias of aliases) {
    const value = String(row?.[alias] ?? '').trim();
    if (value) return value;
  }
  return '';
}

async function queryWmsPacking(session, warehouseCode, startTime, endTime) {
  const first = await queryWmsPage(session, warehouseCode, startTime, endTime, 1, undefined, undefined, true);
  const total = first.totalCount;
  if (!Number.isInteger(total) || total < first.rows.length) throw new Error('iWMS 打包结果的总行数无法核对。');
  if (total >= 5000) throw new Error('打包结果达到或超过 5000 行，请缩短打包时间范围后重试。');
  const rawRows = [...first.rows];
  const pages = Math.ceil(total / 100);
  for (let page = 2; page <= pages; page += 1) {
    const next = await queryWmsPage(session, warehouseCode, startTime, endTime, page, undefined, undefined, true);
    if (next.totalCount !== total || !Array.isArray(next.rows)) throw new Error('iWMS 打包结果在分页期间发生变化，请重试。');
    rawRows.push(...next.rows);
  }
  if (rawRows.length !== total) throw new Error('iWMS 打包分页不完整，请重试。');
  const rows = [];
  let skipped = 0;
  for (const raw of rawRows) {
    const tracking = wmsPackingValue(raw, ['TRACKING_NO', 'trackingNo']);
    if (!/^JD0/i.test(tracking)) { skipped += 1; continue; }
    const row = {
      orderNumber: wmsPackingValue(raw, ['OUTBOUND_NO', 'outboundNo']),
      childTrackingNumber: tracking,
      skuCode: wmsPackingValue(raw, ['goods_code', 'goodsCode', 'goods_no', 'goodsNo', 'sku_no', 'skuNo', 'item_no', 'itemNo']),
      skuName: wmsPackingValue(raw, ['NAME', 'GOODS_NAME', 'goodsName']),
      merchantSku: wmsPackingValue(raw, ['seller_sku', 'sellerSku']),
      quantity: wmsPackingValue(raw, ['PACKAGE_QTY', 'packageQty']),
      warehouseCode,
    };
    if (!row.orderNumber || !/^FG[A-Z0-9]+$/i.test(row.skuCode) || !/^\d+$/.test(row.quantity) || Number(row.quantity) <= 0) {
      throw new Error('iWMS DHL 打包明细缺少订单号、FG 编码或有效实装数量，未生成部分结果。');
    }
    rows.push(row);
  }
  return { warehouseCode, total, skipped, rows };
}

async function queryWmsPackingMany(session, warehouseCodes, startTime, endTime) {
  const warehouses = [];
  const rows = [];
  for (const warehouseCode of warehouseCodes) {
    const result = await queryWmsPacking(session, warehouseCode, startTime, endTime);
    warehouses.push({ warehouseCode, total: result.total, skipped: result.skipped, dhl: result.rows.length });
    rows.push(...result.rows);
  }
  const duplicateKeys = new Set();
  const seen = new Map();
  for (const row of rows) {
    const key = [row.childTrackingNumber, row.orderNumber, row.skuCode, row.quantity].join('|');
    if (seen.has(key) && seen.get(key) !== row.warehouseCode) duplicateKeys.add(key);
    seen.set(key, row.warehouseCode);
  }
  return {
    warehouseCodes, warehouses, rows, duplicateCount: duplicateKeys.size,
    total: warehouses.reduce((sum, item) => sum + item.total, 0),
    skipped: warehouses.reduce((sum, item) => sum + item.skipped, 0),
  };
}

function createAuthError(message) {
  const error = new Error(message || 'FOP 登录已失效');
  error.code = 'AUTH_REQUIRED';
  return error;
}

function sleep(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForFopRequestSlot(session) {
  const previous = session.fopRequestGate || Promise.resolve();
  let release;
  session.fopRequestGate = new Promise((resolve) => {
    release = resolve;
  });
  await previous.catch(() => {});
  const waitMilliseconds = Math.max(0, Number(session.fopNextRequestAt || 0) - Date.now());
  if (waitMilliseconds > 0) await sleep(waitMilliseconds);
  session.fopNextRequestAt = Date.now() + FOP_REQUEST_INTERVAL_MS;
  release();
}

function isFopRateLimitMessage(message) {
  return /操作过于频繁|请求过于频繁|稍后再试|too many requests|rate.?limit|system busy/i.test(String(message || ''));
}

function parseRetryAfterMilliseconds(value) {
  if (!value) return 0;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? Math.max(0, timestamp - Date.now()) : 0;
}

function createFopTransientError(message, retryAfterMilliseconds = 0) {
  const error = new Error(message || 'FOP 暂时不可用，请稍后重试。');
  error.code = 'FOP_TRANSIENT';
  error.retryAfterMilliseconds = retryAfterMilliseconds;
  return error;
}

async function fopGet(session, pathname, params, postBody) {
  if (session.fopState !== 'ready' || !session.fopCookieHeader) {
    if (!await ensureFopSession(session)) throw createAuthError();
  }
  const url = new URL(FOP_BASE_URL + pathname);
  const common = {
    tenantCode: getFopTenantCode(session.fopCookieHeader),
    language: 'zh_CN',
  };
  for (const [key, value] of Object.entries({ ...common, ...params })) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  for (let attempt = 1; attempt <= FOP_MAX_ATTEMPTS; attempt += 1) {
    try {
      await waitForFopRequestSlot(session);
      const headers = getFopHeaders(session.fopCookieHeader);
      if (postBody) headers['Content-Type'] = 'application/json;charset=UTF-8';
      const step = {
        '/api/outStockController/queryOutStockPageByPost': 'FOP 订单匹配',
        '/api/outStockController/getOutstockPalletInfo': 'FOP 托盘明细',
        '/api/outStockController/view': 'FOP 出库详情',
        '/api/goodsController/queryGoodsPage': 'FOP 商品列表',
        '/api/goodsController/view': 'FOP 商品详情',
      }[pathname] || 'FOP 业务查询';
      const response = await diagnosticFetch(step, url, {
        method: postBody ? 'POST' : 'GET',
        headers,
        body: postBody ? JSON.stringify({ ...common, ...postBody }) : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(20000),
      });
      if ((response.status >= 300 && response.status < 400) || response.status === 401 || response.status === 403) {
        session.fopCookieHeader = '';
        session.fopState = 'login_required';
        throw createAuthError();
      }
      const payload = parseJson(await response.text());
      if (!response.ok) {
        if ([429, 502, 503, 504].includes(response.status)) {
          throw createFopTransientError(
            'FOP 接口返回 HTTP ' + response.status,
            parseRetryAfterMilliseconds(response.headers.get('retry-after')),
          );
        }
        throw new Error('FOP 接口返回 HTTP ' + response.status);
      }
      if (payload?.success === false) {
        const explanation = payload?.errorMsg || payload?.message || 'FOP 查询失败';
        diagnosticIssue(step + ' · 业务响应', explanation);
        if (/login|登录|权限|unauthorized|session/i.test(explanation)) {
          session.fopCookieHeader = '';
          session.fopState = 'login_required';
          throw createAuthError(explanation);
        }
        if (isFopRateLimitMessage(explanation)) throw createFopTransientError(explanation);
        throw new Error(explanation);
      }
      return payload;
    } catch (error) {
      if (error?.code === 'AUTH_REQUIRED') throw error;
      const transient = error?.code === 'FOP_TRANSIENT'
        || error?.name === 'TimeoutError'
        || error?.name === 'AbortError'
        || error instanceof TypeError;
      if (!transient || attempt >= FOP_MAX_ATTEMPTS) throw error;
      const exponentialDelay = FOP_RETRY_BASE_MS * (2 ** (attempt - 1));
      const retryDelay = Math.max(Number(error?.retryAfterMilliseconds || 0), exponentialDelay);
      await sleep(retryDelay + Math.floor(Math.random() * 400));
    }
  }
  throw new Error('FOP 查询失败。');
}

function getDhlError(payload, statusCode) {
  const reasons = Array.isArray(payload?.reasons)
    ? payload.reasons.map((reason) => reason?.msg).filter(Boolean)
    : [];
  const detail = payload?.detail?.msg || payload?.message;
  const explanation = reasons.join('；') || detail;
  if (statusCode === 401 || /invalid credentials/i.test(explanation || '')) {
    return 'DHL 鉴权失败，请确认 Basic Auth 用户名和密码。';
  }
  return explanation
    ? 'DHL API 返回 HTTP ' + statusCode + '：' + explanation
    : 'DHL API 返回 HTTP ' + statusCode;
}

async function lookupDhlOne(trackingNumber) {
  if (!dhlUsername || !dhlPassword) {
    return {
      input: trackingNumber,
      ok: false,
      error: 'DHL 鉴权尚未配置，请联系管理员。',
    };
  }
  const authorization = Buffer.from(dhlUsername + ':' + dhlPassword, 'utf8').toString('base64');
  const url = new URL(getDhlBaseUrl() + '/tracking');
  url.searchParams.set('pieceTrackingNumber', trackingNumber);

  const response = await diagnosticFetch('DHL 运单查询', url, {
    method: 'GET',
    headers: {
      Authorization: 'Basic ' + authorization,
      Accept: 'application/json',
      'Accept-Language': 'en',
    },
    signal: AbortSignal.timeout(20000),
  });

  const payload = parseJson(await response.text());
  if (!response.ok) {
    return {
      input: trackingNumber,
      ok: false,
      error: getDhlError(payload, response.status),
    };
  }

  const shipments = Array.isArray(payload?.shipments) ? payload.shipments : [];
  const matches = [];
  for (const shipment of shipments) {
    const pieces = Array.isArray(shipment?.pieces) ? shipment.pieces : [];
    for (const piece of pieces) {
      if (String(piece?.trackingNumber || '').toLowerCase() !== trackingNumber.toLowerCase()) continue;
      const shipmentNumber = piece?.shipmentTrackingNumber || shipment?.shipmentTrackingNumber;
      if (shipmentNumber) matches.push(String(shipmentNumber));
    }
  }
  if (matches.length === 0 && shipments.length === 1 && shipments[0]?.shipmentTrackingNumber) {
    matches.push(String(shipments[0].shipmentTrackingNumber));
  }
  const shipmentTrackingNumbers = [...new Set(matches)];
  if (shipmentTrackingNumbers.length === 0) {
    return {
      input: trackingNumber,
      ok: false,
      error: '接口查询成功，但响应里没有对应的 shipmentTrackingNumber。',
    };
  }
  return { input: trackingNumber, ok: true, shipmentTrackingNumbers };
}

async function lookupFopAddress(session, orderNumber) {
  try {
    const quick = await fopGet(session, '/api/serviceBill/quickQuerylAllOrder', { param: orderNumber });
    const candidates = Array.isArray(quick?.data) ? quick.data : [];
    const order = candidates.find((item) => String(item?.jdCode || '') === orderNumber && Number(item?.billType) === 20)
      || candidates.find((item) => Number(item?.billType) === 20)
      || candidates[0];
    if (!order?.jdCode || !order?.customerCode) {
      return {
        input: orderNumber,
        ok: false,
        error: 'FOP 综合查询未找到对应的销售出库单。',
      };
    }
    const detail = await fopGet(session, '/api/outStockController/view', {
      code: order.jdCode,
      customerBillCode: order.customerBillCode,
      customerCode: order.customerCode,
    });
    const data = detail?.data || {};
    const country = String(data.receiverCountry || '').trim();
    const postalCode = String(data.receiverZipCode || '').trim();
    if (!country && !postalCode) {
      return {
        input: orderNumber,
        ok: false,
        error: 'FOP 出库详情未返回国家或邮编。',
      };
    }
    return {
      input: orderNumber,
      ok: true,
      country,
      postalCode,
    };
  } catch (error) {
    return {
      input: orderNumber,
      ok: false,
      authRequired: error?.code === 'AUTH_REQUIRED',
      error: error?.code === 'AUTH_REQUIRED' ? 'FOP 登录已失效，请重新扫码登录。' : (error?.message || 'FOP 地址查询失败。'),
    };
  }
}

async function lookupFopGoods(session, goodsCode, exact = false) {
  try {
    const payload = await fopGet(session, '/api/goodsController/queryGoodsPage', {
      page: 1,
      pageSize: 10,
      goodsCodeList: goodsCode,
    });
    const rows = Array.isArray(payload?.data?.rows) ? payload.data.rows : [];
    const goods = rows.find((item) => String(item?.code || '').toUpperCase() === goodsCode.toUpperCase()) || (exact ? null : rows[0]);
    if (!goods) {
      return { input: goodsCode, ok: false, error: 'FOP 商品接口未找到该商品。' };
    }
    const detailPayload = await fopGet(session, '/api/goodsController/view', {
      code: goodsCode,
      customerCode: goods.customerCode,
    });
    if (exact) {
      if (!detailPayload?.data || typeof detailPayload.data !== 'object') throw new Error('FOP 未返回商品详情。');
      if (detailPayload.data.code && String(detailPayload.data.code).toUpperCase() !== goodsCode.toUpperCase()) throw new Error('FOP 返回了不同的商品编码。');
      return { input: goodsCode, ok: true, detail: detailPayload.data };
    }
    const detail = detailPayload?.data || goods;
    const channel = Array.isArray(detail.saleChannelGoodsDTOList) ? detail.saleChannelGoodsDTOList[0] : null;
    return {
      input: goodsCode,
      ok: true,
      goodsName: String(detail.name || detail.nameCn || '').trim(),
      merchantSku: String(detail.sku || channel?.code || '').trim(),
      barcode: Array.isArray(detail.barcodeArr) ? detail.barcodeArr.filter(Boolean).join(', ') : '',
      brand: String(detail.brandNameEn || detail.brandNameCn || '').trim(),
      electricFlag: detail.electricFlag,
      dangerProductFlag: detail.dangerousGoodsFlag ?? detail.dangerProductFlag,
      dangerousCode: String(detail.dangerousCode || '').trim(),
      batteryNetWeight: detail.customerElectricNetWeight,
      batteryCapacity: detail.customerBatteryCapacity,
      batteryCapacityUnit: String(detail.customerCapacityUnit || '').trim(),
      grossWeight: detail.customerGrossWeight ?? detail.grossWeight,
      weightUnit: String(detail.customerWeightUnit || detail.weightUnit || '').trim(),
      properShippingName: String(detail.properShippingName || '').trim(),
      mainDangerClass: String(detail.mainDangerClass || '').trim(),
      subDangerClass: String(detail.subDangerClass || '').trim(),
      exemptFlag: detail.exemptFlag,
      adrScore: detail.adrScore,
      outboundPackagingType: String(detail.outboundPackagingType || '').trim(),
    };
  } catch (error) {
    return {
      input: goodsCode,
      ok: false,
      authRequired: error?.code === 'AUTH_REQUIRED',
      error: error?.code === 'AUTH_REQUIRED' ? 'FOP 登录已失效，请重新扫码登录。' : (error?.message || 'FOP 商品查询失败。'),
    };
  }
}

async function mapWithLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = nextIndex++;
      if (index >= items.length) return;
      try {
        results[index] = await mapper(items[index]);
      } catch (error) {
        results[index] = {
          input: items[index],
          ok: false,
          error: error?.message || '查询失败，请稍后重试。',
        };
      }
    }
  });
  await Promise.all(workers);
  return results;
}

function normalizeInputRow(row) {
  return {
    warehouseCode: String(row?.warehouseCode || '').trim(),
    orderNumber: String(row?.orderNumber || '').trim(),
    childTrackingNumber: String(row?.childTrackingNumber || '').trim(),
    skuCode: String(row?.skuCode || '').trim(),
    skuName: String(row?.skuName || '').trim(),
    merchantSku: String(row?.merchantSku || '').trim(),
    quantity: String(row?.quantity || '').trim(),
  };
}

function getFopOrderNumber(orderNumber) {
  return String(orderNumber || '').trim().replace(/[-_]\d+$/, '');
}

async function processRows(session, rows, includeGoods = true, includeAddress = true) {
  const normalizedRows = rows
    .map(normalizeInputRow)
    .filter((row) => /^JD0/i.test(row.childTrackingNumber));
  const childNumbers = [...new Set(normalizedRows.map((row) => row.childTrackingNumber))];
  const orderNumbers = includeAddress ? [...new Set(normalizedRows.map((row) => getFopOrderNumber(row.orderNumber)).filter(Boolean))] : [];
  const skuCodes = [...new Set(normalizedRows.map((row) => row.skuCode).filter(Boolean))];

  const [dhlResults, addressResults, goodsResults] = await Promise.all([
    mapWithLimit(childNumbers, MAX_CONCURRENT_REQUESTS, lookupDhlOne),
    mapWithLimit(orderNumbers, 3, (orderNumber) => lookupFopAddress(session, orderNumber)),
    includeGoods ? mapWithLimit(skuCodes, 3, (skuCode) => lookupFopGoods(session, skuCode)) : [],
  ]);
  const dhlMap = new Map(dhlResults.map((item) => [item.input, item]));
  const addressMap = new Map(addressResults.map((item) => [item.input, item]));
  const goodsMap = new Map(goodsResults.map((item) => [item.input, item]));

  const results = normalizedRows.map((row) => {
    const dhl = dhlMap.get(row.childTrackingNumber);
    const address = addressMap.get(getFopOrderNumber(row.orderNumber));
    const goods = goodsMap.get(row.skuCode);
    const errors = [];
    if (!dhl?.ok) errors.push(dhl?.error || 'DHL 主单号未获取');
    if (includeAddress && !address?.ok) errors.push(address?.error || '国家和邮编未获取');
    if (includeGoods && !goods?.ok) errors.push(goods?.error || '商品信息未获取');
    return {
      warehouseCode: row.warehouseCode,
      masterTrackingNumber: dhl?.ok ? dhl.shipmentTrackingNumbers[0] : '',
      childTrackingNumber: row.childTrackingNumber,
      country: address?.ok ? address.country : '',
      postalCode: address?.ok ? address.postalCode : '',
      skuCode: row.skuCode,
      skuName: goods?.ok && goods.goodsName ? goods.goodsName : row.skuName,
      merchantSku: goods?.ok && goods.merchantSku ? goods.merchantSku : row.merchantSku,
      quantity: row.quantity,
      barcode: goods?.ok ? goods.barcode : '',
      brand: goods?.ok ? goods.brand : '',
      electricFlag: goods?.ok ? goods.electricFlag : null,
      dangerProductFlag: goods?.ok ? goods.dangerProductFlag : null,
      dangerousCode: goods?.ok ? goods.dangerousCode : '',
      batteryNetWeight: goods?.ok ? goods.batteryNetWeight : null,
      batteryCapacity: goods?.ok ? goods.batteryCapacity : null,
      batteryCapacityUnit: goods?.ok ? goods.batteryCapacityUnit : '',
      grossWeight: goods?.ok ? goods.grossWeight : null,
      weightUnit: goods?.ok ? goods.weightUnit : '',
      properShippingName: goods?.ok ? goods.properShippingName : '',
      mainDangerClass: goods?.ok ? goods.mainDangerClass : '',
      subDangerClass: goods?.ok ? goods.subDangerClass : '',
      exemptFlag: goods?.ok ? goods.exemptFlag : null,
      adrScore: goods?.ok ? goods.adrScore : null,
      outboundPackagingType: goods?.ok ? goods.outboundPackagingType : '',
      ok: errors.length === 0,
      authRequired: Boolean(address?.authRequired || goods?.authRequired),
      error: errors.join('；'),
    };
  });

  return {
    total: results.length,
    succeeded: results.filter((item) => item.ok).length,
    uniqueChildren: childNumbers.length,
    uniqueOrders: orderNumbers.length,
    uniqueSkus: skuCodes.length,
    authRequired: results.some((item) => item.authRequired),
    results,
  };
}

const CMR_SO = /^SO\d{4}[A-Z0-9]{2}\d{9}[A-Z]$/;
const CMR_MAX_REFERENCES = 100;
const CMR_FOP_BATCH_SIZE = 50;

function getOutstockPalletInfo(session, so) {
  return fopGet(session, '/api/outStockController/getOutstockPalletInfo', { outstockCode: so });
}

async function lookupPalletNumbers(session, numbers) {
  const rows = [];
  const issues = [];
  for (const so of numbers) {
    try {
      const { data } = await getOutstockPalletInfo(session, so);
      const pallets = data?.obPalletHandoverDList;
      if (!Array.isArray(pallets)) throw new Error('FOP 未返回托盘明细。');
      const codes = new Set(pallets.map(item => String(item?.palletNo || '').trim()));
      let found = false;
      const invalid = [];
      for (const pl of codes) {
        if (!/^PL[A-Z0-9_-]{1,61}$/i.test(pl)) {
          invalid.push(pl);
          continue;
        }
        rows.push({ so, pl });
        found = true;
      }
      if (!found) issues.push({ so, message: '该 SO 未返回可用的 PL 托盘号。' });
      else if (invalid.length) issues.push({ so, message: '部分托盘明细缺少有效的 PL 号码。' });
    } catch (error) {
      if (error?.code === 'AUTH_REQUIRED') throw error;
      issues.push({ so, message: error.message || '查询失败。' });
    }
  }
  return { rows, issues };
}
const CMR_ADDRESS_FIELDS = [
  'receiverCompanyName', 'receiverCountry', 'receiverCity', 'receiverZipCode',
  'receiverAddress', 'receiverAddress2', 'houseNumber',
];
const CMR_COUNTRY_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
const CMR_COUNTRY_NAMES_ZH = new Intl.DisplayNames(['zh-CN'], { type: 'region', fallback: 'none' });
const CMR_REGION_CODES = 'AT BE BG CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IT LT LU LV MT NL NO PL PT RO SE SI SK'.split(' ');

function cmrPlain(value) {
  const text = String(value ?? '').trim();
  if (/\*{2,}|[•●]{2,}|^[A-Za-z0-9+/]{28,}={1,2}$|^AAQ[A-Za-z0-9+/]{20,}$/.test(text)) return '';
  return text;
}

function cmrRecipient(detail, order, decrypted = {}) {
  function field(key) { return cmrPlain(decrypted[key]) || cmrPlain(detail[key]) || cmrPlain(order[key]); }
  const name = field('receiverCompanyName') || field('receiverName');
  const street = field('receiverAddress');
  const city = field('receiverCity');
  const country = field('receiverCountry');
  const zip = field('receiverZipCode');
  const house = field('houseNumber');
  const unresolvedHouse = !house && [detail.houseNumber, order.houseNumber].some(value => value && !cmrPlain(value));
  if (!name || !street || !city || !country || !zip || unresolvedHouse) return '';
  const address = house && !street.split(/\s+/).includes(house) ? street + ' ' + house : street;
  const normalize = value => value.replace(/^[\s\p{Pd},]+|[\s\p{Pd},]+$/gu, '').toLowerCase();
  const countryCode = CMR_REGION_CODES.find(code => [
    code, CMR_COUNTRY_NAMES.of(code), CMR_COUNTRY_NAMES_ZH.of(code),
  ].some(value => value && normalize(value) === normalize(country)));
  const formattedCountry = countryCode ? CMR_COUNTRY_NAMES.of(countryCode) : country;
  const secondLine = field('receiverAddress2');
  const aliases = [country, formattedCountry, countryCode].filter(Boolean).map(normalize);
  const addressExtra = aliases.includes(normalize(secondLine)) ? '' : secondLine;
  return [name, address, addressExtra, [zip, city].join(' '), formattedCountry].filter(Boolean).join('\n');
}

async function queryCmrRecipient(session, detail, order) {
  const fields = cmrPlain(detail.receiverCompanyName) || cmrPlain(order.receiverCompanyName)
    ? CMR_ADDRESS_FIELDS : [...CMR_ADDRESS_FIELDS, 'receiverName'];
  const map = Object.fromEntries(fields.map(field => [field, detail[field] || order[field] || '']));
  const needsAccess = Object.values(map).some(value => value && !cmrPlain(value));
  if (!needsAccess) return cmrRecipient(detail, order);
  try {
    const response = await fopGet(session, '/api/security/batchDecrypt', {}, {
      bizName: 'outstock',
      bizId: order.code,
      customerCode: order.customerCode,
      map,
    });
    const data = response?.data;
    if (!data || typeof data !== 'object') return '';
    for (const field of ['receiverAddress', 'receiverAddress2', 'houseNumber']) {
      if (map[field] && !cmrPlain(map[field]) && !cmrPlain(data[field])) return '';
    }
    return cmrRecipient(detail, order, data);
  } catch (error) {
    if (error?.code === 'AUTH_REQUIRED') throw error;
    return '';
  }
}

async function queryCmrOrders(session, customer, numbers, includeTruckAdr = false) {
  const byCustomer = customer === 'dji' && (!includeTruckAdr || !numbers.some(number => CMR_SO.test(number)));
  const useReceiverAddress = customer !== 'anker';
  const field = byCustomer ? 'customerBillCode' : 'code';
  const filterKey = byCustomer ? 'batchCustomerBillCodes' : 'batchCodes';
  const matched = new Map();
  const pageSize = 100;
  for (let offset = 0; offset < numbers.length; offset += CMR_FOP_BATCH_SIZE) {
    const batch = numbers.slice(offset, offset + CMR_FOP_BATCH_SIZE);
    const requested = new Set(batch);
    for (let page = 1; page <= 20; page++) {
      const response = await fopGet(session, '/api/outStockController/queryOutStockPageByPost',
        { page, pageSize }, { page, pageSize, outstockType: 20, [filterKey]: batch });
      const rows = response?.data?.rows;
      if (!Array.isArray(rows)) throw new Error('FOP 出库查询未返回订单列表。');
      for (const row of rows) {
        const reference = String(row[field] || '').trim().toUpperCase();
        if (requested.has(reference) && CMR_SO.test(row.code || '')) matched.set(row.code, { ...row, reference });
      }
      if (page >= Number(response.data.pages || Math.ceil(Number(response.data.total || rows.length) / pageSize))) break;
      if (page === 20) throw new Error('匹配订单超过查询范围，请分批处理。');
    }
  }
  const found = new Set([...matched.values()].map(row => row.reference));
  const missing = numbers.filter(n => !found.has(n));
  if (missing.length) throw new Error('FOP 未找到：' + missing.join('、'));

  const pallets = new Map();
  const truckOrders = [];
  const destinations = new Set();
  let destinationMissing = false;
  for (const [code, order] of matched) {
    const orderPallets = new Map();
    const palletReply = await getOutstockPalletInfo(session, code);
    const data = palletReply?.data;
    if (!Array.isArray(data?.obPalletHandoverDList) || !data.obPalletHandoverDList.length) {
      throw new Error(code + ' 未返回托盘明细，请核对装托状态。');
    }
    if (String(data.weightUnit || '').toLowerCase() !== 'kg') throw new Error(code + ' 的托盘重量单位不是 KG。');
    for (const item of data.obPalletHandoverDList) {
      const id = String(item.palletNo || '').trim();
      const quantity = Number(item.palletQty);
      const weight = Number(item.palletWeight);
      if (!id || quantity !== 1 || !Number.isFinite(weight) || weight <= 0) {
        throw new Error(code + ' 的托盘号、数量或重量无法核实，请确认每条托盘记录对应一托且有正重量。');
      }
      if (pallets.has(id) && pallets.get(id) !== weight) throw new Error('托盘 ' + id + ' 返回不同的重量，请核对。');
      pallets.set(id, weight);
      orderPallets.set(id, weight);
    }
    let detail;
    let recipient;
    if (useReceiverAddress) {
      const response = await fopGet(session, '/api/outStockController/view',
        { code, customerBillCode: order.customerBillCode, customerCode: order.customerCode });
      detail = response?.data;
      recipient = await queryCmrRecipient(session, detail || {}, order);
      if (recipient) destinations.add(recipient);
      else destinationMissing = true;
    } else {
      const carrier = cmrPlain(order.serviceProductName);
      if (carrier) destinations.add(carrier);
      else destinationMissing = true;
    }
    if (includeTruckAdr) {
      truckOrders.push({ ...order, detail, recipient, palletCount: orderPallets.size,
        weightKg: Math.round([...orderPallets.values()].reduce((sum, weight) => sum + weight, 0) * 1000) / 1000 });
    }
  }
  if (destinations.size > 1) throw new Error(useReceiverAddress ? '这些订单对应多个收件地址，请按收件地址分开生成。' : '这些 SO 对应多个承运商，请按承运商分开生成。');
  const result = {
    references: customer === 'dji' && !byCustomer
      ? numbers.map(number => matched.get(number)?.customerBillCode || number) : numbers,
    consignee: destinationMissing ? '' : ([...destinations][0] || ''),
    palletCount: pallets.size,
    weightKg: Math.round([...pallets.values()].reduce((sum, weight) => sum + weight, 0) * 1000) / 1000,
  };
  if (includeTruckAdr) {
    try {
      const { prepareTruckAdr } = await import('./adr/server.mjs');
      result.truckAdr = await prepareTruckAdr(session, truckOrders);
    } catch (error) {
      result.truckAdr = { files: [], nonDangerous: [], issues: [error.message || '卡车 ADR 生成失败。'] };
    }
  }
  return result;
}

const server = createServer(async (request, response) => {
  const requestUrl = new URL(request.url || '/', 'http://' + (request.headers.host || HOST + ':' + PORT));
  if (request.method === 'GET' && requestUrl.pathname === '/api/app/instance') {
    if (!isLoopbackRequest(request)) {
      sendJson(response, 404, { error: 'Not found' });
      return;
    }
    sendJson(response, 200, { app: APP_INFO.name, version: APP_INFO.version, pid: process.pid });
    return;
  }
  const visitorSession = getVisitorSession(request, response);
  if (request.method === 'GET' && /^\/api\/diagnostics(?:\/[0-9a-f-]{36})?$/.test(requestUrl.pathname)) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Content-Type', requestUrl.pathname === '/api/diagnostics'
      ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');
    return sendDiagnostics(response, requestUrl.pathname, visitorSession);
  }
  try {
    await withDiagnostics(request, response, requestUrl.pathname, visitorSession, APP_INFO.version,
      () => handleToolboxRequest(request, response, requestUrl, visitorSession));
  } catch {
    if (!response.headersSent) sendJson(response, 500, { error: '工具箱处理失败。' });
    else response.destroy();
  }
});

async function handleToolboxRequest(request, response, requestUrl, visitorSession) {
  if (requestUrl.pathname.startsWith('/adr/')) {
    const { handleAdr } = await import('./adr/server.mjs');
    await handleAdr(request, response, requestUrl, visitorSession);
    return;
  }

  if (request.method === 'GET' && requestUrl.pathname === '/') {
    await sendFile(response, join(ROOT, 'index.html'), 'text/html; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/prealert2.html') {
    await sendFile(response, join(ROOT, 'prealert2.html'), 'text/html; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/prealert2-template.js') {
    await sendFile(response, join(ROOT, 'prealert2-template.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/xlsx.full.min.js') {
    await sendFile(response, join(ROOT, 'xlsx.full.min.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/cmr.js') {
    await sendFile(response, join(ROOT, 'cmr.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/diagnostics.js') {
    await sendFile(response, join(ROOT, 'diagnostics.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/i18n.js') {
    await sendFile(response, join(ROOT, 'i18n.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/pallets.js') {
    await sendFile(response, join(ROOT, 'pallets.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/jsbarcode-code128.js') {
    await sendFile(response, join(ROOT, 'node_modules', 'jsbarcode', 'dist', 'barcodes', 'JsBarcode.code128.min.js'), 'text/javascript; charset=utf-8');
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/pallets') {
    try {
      const body = await readJsonBody(request);
      const numbers = Array.isArray(body?.numbers)
        ? [...new Set(body.numbers.map(value => String(value || '').trim().toUpperCase()))] : [];
      if (!numbers.length || numbers.length > CMR_MAX_REFERENCES || numbers.some(value => !CMR_SO.test(value))) {
        sendJson(response, 400, { error: '请输入 1 至 ' + CMR_MAX_REFERENCES + ' 个有效 SO 单号。' });
        return;
      }
      sendJson(response, 200, await lookupPalletNumbers(visitorSession, numbers));
    } catch (error) {
      sendJson(response, error?.code === 'AUTH_REQUIRED' ? 401 : (error?.statusCode || 400),
        { error: error?.message || '托盘查询失败。' });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/cmr') {
    try {
      const body = await readJsonBody(request);
      const { customer } = body || {};
      const includeTruckAdr = body?.includeTruckAdr === true;
      const numbers = Array.isArray(body?.numbers)
        ? [...new Set(body.numbers.map(value => String(value).trim().toUpperCase()))] : [];
      if (!['dji', 'anker', 'generic'].includes(customer) || !numbers.length || numbers.length > CMR_MAX_REFERENCES ||
          numbers.some(value => !(customer === 'dji' ? /^[A-Z0-9][A-Z0-9._/-]{1,63}$/ : CMR_SO).test(value))) {
        sendJson(response, 400, { error: '请选择客户并输入 1 至 ' + CMR_MAX_REFERENCES + ' 个有效单号。' });
        return;
      }
      if (includeTruckAdr && customer === 'dji' && numbers.some(number => CMR_SO.test(number))
        && numbers.some(number => !CMR_SO.test(number))) {
        sendJson(response, 400, { error: '大疆请在同一次操作中统一输入客户订单号或 SO 单号。' });
        return;
      }
      sendJson(response, 200, await queryCmrOrders(visitorSession, customer, numbers, includeTruckAdr));
    } catch (error) {
      sendJson(response, error?.code === 'AUTH_REQUIRED' ? 401 : (error?.statusCode || 400),
        { error: error?.message || 'CMR 查询失败。' });
    }
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/api/app/status') {
    sendJson(response, 200, appStatusPayload());
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/admin/setup') {
    try {
      if (adminConfig) {
        sendJson(response, 409, { error: '管理员账号已设置。' });
        return;
      }
      if (!isLoopbackRequest(request)) {
        sendJson(response, 403, { error: '首次管理员设置只能在部署服务器本机完成。' });
        return;
      }
      const body = await readJsonBody(request);
      const username = String(body?.username || '').trim();
      const password = String(body?.password || '');
      if (username.length < 3 || password.length < 8) {
        sendJson(response, 400, { error: '管理员账号至少 3 位，密码至少 8 位。' });
        return;
      }
      adminConfig = {
        username,
        password: createPasswordRecord(password),
      };
      await savePrivateConfig();
      sendJson(response, 200, {
        token: createAdminSession(),
        dhl: dhlStatusPayload(true),
      });
    } catch (error) {
      sendJson(response, error?.statusCode || 400, { error: error?.message || '管理员设置失败。' });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/admin/login') {
    try {
      if (!adminConfig) {
        sendJson(response, 409, { error: '请先在部署服务器本机设置管理员账号。' });
        return;
      }
      const body = await readJsonBody(request);
      const username = String(body?.username || '').trim();
      const password = String(body?.password || '');
      if (username !== adminConfig.username || !verifyPassword(password, adminConfig.password)) {
        sendJson(response, 401, { error: '管理员账号或密码错误。' });
        return;
      }
      sendJson(response, 200, {
        token: createAdminSession(),
        dhl: dhlStatusPayload(true),
      });
    } catch (error) {
      sendJson(response, error?.statusCode || 400, { error: error?.message || '管理员登录失败。' });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/admin/dhl') {
    try {
      if (!requireAdminSession(request)) {
        sendJson(response, 401, { error: '管理员登录已过期，请重新登录。' });
        return;
      }
      const body = await readJsonBody(request);
      const username = String(body?.username || '').trim();
      const password = String(body?.password || '');
      const environment = body?.environment === 'test' ? 'test' : 'production';
      if (!username) {
        sendJson(response, 400, { error: '请输入 DHL Basic Auth 用户名。' });
        return;
      }
      if (!password && !dhlPassword) {
        sendJson(response, 400, { error: '请输入 DHL Basic Auth 密码。' });
        return;
      }
      dhlUsername = username;
      if (password) dhlPassword = password;
      dhlEnvironment = environment;
      await savePrivateConfig();
      sendJson(response, 200, {
        message: 'DHL 鉴权已更新并保存在服务器。',
        dhl: dhlStatusPayload(true),
      });
    } catch (error) {
      sendJson(response, error?.statusCode || 400, { error: error?.message || 'DHL 鉴权更新失败。' });
    }
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/api/fop/diagnostics') {
    sendJson(response, 200, await fopDiagnosticsPayload(visitorSession));
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/api/fop/status') {
    if (visitorSession.fopState !== 'waiting_login') await ensureFopSession(visitorSession);
    sendJson(response, 200, fopStatusPayload(visitorSession));
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/fop/login') {
    startFopLogin(visitorSession);
    sendJson(response, 202, fopStatusPayload(visitorSession));
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/fop/login/cancel') {
    await closeVisitorLogin(visitorSession);
    visitorSession.fopState = 'login_required';
    visitorSession.fopLastError = '';
    sendJson(response, 200, fopStatusPayload(visitorSession));
    return;
  }
  if (request.method === 'GET' && requestUrl.pathname === '/api/wms/status') {
    sendJson(response, 200, wmsStatusPayload(visitorSession, await probeWmsNetwork()));
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/wms/login') {
    startWmsLogin(visitorSession);
    sendJson(response, 202, wmsStatusPayload(visitorSession, await probeWmsNetwork()));
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/wms/login/cancel') {
    await closeWmsLogin(visitorSession);
    visitorSession.wmsState = 'login_required';
    visitorSession.wmsToken = '';
    visitorSession.wmsUsername = '';
    visitorSession.wmsLastError = '';
    sendJson(response, 200, wmsStatusPayload(visitorSession, await probeWmsNetwork()));
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/wms/query') {
    try {
      const body = await readJsonBody(request);
      const warehouseCodes = [...new Set((Array.isArray(body?.warehouseCodes) ? body.warehouseCodes : [body?.warehouseCode])
        .map((value) => String(value || '').trim()).filter(Boolean))];
      const startTime = String(body?.startTime || '').trim();
      const endTime = String(body?.endTime || '').trim();
      if (!warehouseCodes.length || warehouseCodes.some((code) => !WMS_WAREHOUSES.has(code))) throw new Error('请选择允许的仓库编码。');
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(startTime)
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(endTime)) throw new Error('时间格式不正确。');
      if (Date.parse(startTime.replace(' ', 'T')) > Date.parse(endTime.replace(' ', 'T'))) throw new Error('开始时间不能晚于结束时间。');
      const queries = [];
      for (const warehouseCode of warehouseCodes) {
        queries.push(await queryWmsDeliveries(visitorSession, warehouseCode, startTime, endTime));
      }
      const results = queries.flatMap((item) => item.results);
      sendJson(response, 200, {
        total: queries.reduce((sum, item) => sum + item.total, 0),
        warehouseCodes,
        startTime,
        endTime,
        results,
      });
    } catch (error) {
      sendJson(response, error?.code === 'AUTH_REQUIRED' ? 401 : 400, {
        error: error?.message || 'iWMS 查询失败。', authRequired: error?.code === 'AUTH_REQUIRED',
      });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/wms/packing/prealert') {
    try {
      const body = await readJsonBody(request);
      const warehouseCodes = Array.isArray(body?.warehouseCodes)
        ? body.warehouseCodes.map((item) => String(item).trim())
        : [String(body?.warehouseCode || '').trim()];
      const startTime = String(body?.startTime || '').trim();
      const endTime = String(body?.endTime || '').trim();
      if (!warehouseCodes.length || warehouseCodes.length > WMS_WAREHOUSES.size
        || new Set(warehouseCodes).size !== warehouseCodes.length
        || warehouseCodes.some((code) => !WMS_WAREHOUSES.has(code))) throw new Error('请选择允许的仓库编码。');
      if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(startTime)
        || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(endTime)) throw new Error('时间格式不正确。');
      if (Date.parse(startTime.replace(' ', 'T')) > Date.parse(endTime.replace(' ', 'T'))) throw new Error('开始时间不能晚于结束时间。');
      sendJson(response, 200, await queryWmsPackingMany(visitorSession, warehouseCodes, startTime, endTime));
    } catch (error) {
      sendJson(response, error?.code === 'AUTH_REQUIRED' ? 401 : 400,
        { error: error?.message || 'iWMS 打包查询失败。', authRequired: error?.code === 'AUTH_REQUIRED' });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/process') {
    try {
      const body = await readJsonBody(request);
      const rows = Array.isArray(body?.rows) ? body.rows : [];
      if (rows.length === 0) {
        sendJson(response, 400, { error: '上传表格中没有可处理的数据。' });
        return;
      }
      if (rows.length > MAX_ROWS) {
        sendJson(response, 400, { error: '单次最多处理 ' + MAX_ROWS + ' 行，请拆分文件。' });
        return;
      }
      const legacy = body?.mode === 'legacy';
      const provider2 = body?.mode === 'provider2';
      const res = await processRows(visitorSession, rows, !legacy, !provider2);
      sendJson(response, 200, { ...res, mode: provider2 ? 'provider2' : (legacy ? 'legacy' : 'new') });
    } catch (error) {
      sendJson(response, error?.statusCode || 400, {
        error: error?.statusCode === 413 ? '请求内容过大。' : (error?.message || '请求格式错误。'),
      });
    }
    return;
  }
  if (request.method === 'POST' && requestUrl.pathname === '/api/lookup') {
    try {
      const body = await readJsonBody(request);
      const rawNumbers = Array.isArray(body?.trackingNumbers) ? body.trackingNumbers : [];
      const trackingNumbers = [...new Set(rawNumbers.map((value) => String(value).trim()).filter(Boolean))];
      const results = await mapWithLimit(trackingNumbers, MAX_CONCURRENT_REQUESTS, lookupDhlOne);
      sendJson(response, 200, {
        environment: dhlEnvironment,
        total: trackingNumbers.length,
        succeeded: results.filter((result) => result.ok).length,
        results,
      });
    } catch {
      sendJson(response, 400, { error: '请求格式错误。' });
    }
    return;
  }

  sendJson(response, 404, { error: 'Not found' });
}

async function shutdown() {
  await Promise.all([...visitorSessions.values()].flatMap((session) => [closeVisitorLogin(session), closeWmsLogin(session)]));
  server.close(() => process.exit(0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  server.listen(PORT, HOST, () => {
    console.log('Pre-alert base-data page ready at http://' + HOST + ':' + PORT + ' (' + dhlEnvironment + ')');
    console.log('DHL credentials and FOP cookies remain on the local server only.');
  });
}

export { WMS_WAREHOUSES, getVisitorSession, sendJson, sendFile, readJsonBody, queryWmsPage, queryWmsPacking, queryWmsPackingMany,
  startWmsLogin, startFopLogin, probeWmsNetwork, fopDiagnosticsPayload, fopStatusPayload,
  wmsStatusPayload, lookupFopGoods, fopGet, getFopOrderNumber, queryCmrRecipient };
