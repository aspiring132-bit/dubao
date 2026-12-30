(() => {
  'use strict';
  const translations = new Map(Object.entries({
    '杜堡工具箱': 'Duisburg Toolbox',
    '按仓库和打包时间查询 iWMS，生成 DHL Pre-Alert。': 'Query iWMS by warehouse and packing time to create DHL Pre-Alert.',
    '仓库查询、承运商预报和运输文件生成。': 'Warehouse queries, carrier pre-alerts and transport documents.',
    '排查日志': 'Diagnostics', '仅显示当前功能': 'Current feature only', '一键导出 TXT': 'Export TXT',
    '关闭': 'Close', 'DHL Pre-Alert（新）': 'DHL Pre-Alert', 'iWMS 交接查询': 'iWMS Handover',
    'DHL Pre-Alert 2.0': 'DHL Pre-Alert 2.0',
    'CMR&卡车ADR': 'CMR & Truck ADR', '包裹 ADR': 'Parcel ADR', 'SO → PL 托盘': 'SO → PL Pallets',
    '正在检查服务端鉴权…': 'Checking server credentials…', '正在检查内网与登录会话…': 'Checking network and session…',
    '正在检查登录会话…': 'Checking login session…', 'DHL Tracking': 'DHL Tracking',
    'FOP 出库详情': 'FOP Outbound Details', 'iWMS 打包查询': 'iWMS Packing Query',
    '检查中': 'Checking', '已登录': 'Logged in', '未登录': 'Not logged in', '等待登录': 'Waiting for login',
    '内网未连接': 'Intranet unavailable', '个人会话有效': 'Personal session valid',
    '需要登录 iWMS': 'iWMS login required', '已连接': 'Connected', '未配置': 'Not configured',
    '连接失败': 'Connection failed', '检查失败': 'Check failed',
    '服务端鉴权已配置 · Production': 'Server credentials configured · Production',
    '服务端鉴权已配置 · Test': 'Server credentials configured · Test',
    '内网已连接 · 需要登录 FOP': 'Intranet connected · FOP login required',
    '需要登录 FOP': 'FOP login required', '内网已连接': 'Intranet connected',
    '正在检查…': 'Checking…', '正在检查内网和会话…': 'Checking intranet and session…',
    '查询 iWMS 打包明细': 'Query iWMS packing details',
    '按仓库和打包时间读取订单、商品与 DHL 子单号': 'Get orders, goods and DHL piece IDs by warehouse and packing time',
    '自动查询': 'Automatic lookup', 'DHL 获取主单号，FOP 获取国家和邮编': 'DHL provides the waybill; FOP provides country and ZIP code',
    '导出承运商模板': 'Export carrier template', '导出基础表': 'Export basic sheet',
    '生成含危险品申报字段的 13 列 Excel': 'Create a 13-column Excel with dangerous goods fields',
    '生成 8 列基础数据 Excel': 'Create an 8-column basic Excel',
    '仓库': 'Warehouse', '仓库编码': 'Warehouse', '打包开始时间': 'Packing start', '打包结束时间': 'Packing end',
    '登录 iWMS': 'Log in to iWMS', '查询打包结果': 'Query packing results',
    '可选择多个仓库，分别查询后汇总。': 'Select multiple warehouses; results are combined after each query.',
    '请选择仓库': 'Select warehouses', '生成模板': 'Output template',
    '新版 · 13 列危险品模板': 'New · 13-column DG template', '旧版 · 8 列基础数据': 'Old · 8-column basic data',
    '来源': 'Source', 'DHL 数据行': 'DHL rows', '子单号': 'Piece IDs', '订单': 'Orders',
    '开始生成': 'Generate', '导出 Excel': 'Export Excel', '清空': 'Clear', '输出范围：': 'Scope:',
    '按打包时间查询完整分页，仅处理 JD0 开头的 DHL 数据行；达到 5000 行时提示缩短时间范围。': 'Read all packing pages and process only DHL rows starting with JD0. Narrow the date range if a warehouse reaches 5,000 rows.',
    '订单号末尾的拆包后缀（如 _2、-3）会在查询 FOP 时自动去除，查询结果仍返填到原数据行。': 'Split suffixes such as _2 or -3 are removed for FOP lookup; results remain on the original row.',
    '生成结果': 'Generated results', 'DHL 主单号': 'DHL waybill', '子单号（Piece ID）': 'Piece ID',
    '来源仓库': 'Source warehouse',
    '国家': 'Country', '邮编': 'ZIP code', '商品编码': 'Goods code', '商品名称': 'Goods name',
    '商家 SKU': 'Merchant SKU', '商家SKU': 'Merchant SKU', '数量': 'Quantity', '条码': 'Barcode',
    '品牌': 'Brand', '是否带电': 'Contains battery', '危险品管理': 'Dangerous goods',
    '电池净重': 'Battery net weight', '电池容量': 'Battery capacity', '商品毛重': 'Goods gross weight',
    '主危险类别': 'Primary hazard class', '次危险类别': 'Secondary hazard class',
    '是否豁免': 'Exempt', 'ADR 分数': 'ADR points', '出库包装类型': 'Outbound package type',
    '状态': 'Status', '已完成': 'Complete', '待查询': 'Pending', '是': 'Yes', '否': 'No',
    '查询打包结果后开始生成': 'Query packing results to begin', '没有可展示的数据': 'No data to display',
    '所有查询均由服务端执行。DHL 凭据和个人 FOP Cookie 不写入页面、Excel 或日志。': 'All queries run on the server. DHL credentials and personal FOP cookies are not written to the page, Excel or logs.',
    '按仓库与交接完成时间查询 SO、承运商单号、承运商名称和交接容器号。': 'Query SO, carrier waybill, carrier name and handover container by warehouse and handover completion time.',
    '承运商': 'Carrier', '全部承运商': 'All carriers', '可多选；不选择时返回全部承运商。': 'Select multiple carriers, or leave empty for all.',
    '可选择一个或多个仓库；每个仓库分别查询后合并结果。': 'Select one or more warehouses; each is queried separately and results are combined.',
    '交接开始时间': 'Handover start', '交接完成时间': 'Handover end', '开始查询': 'Query',
    '检查连接': 'Check connection', '打印': 'Print', '查询结果': 'Query results',
    'SO 单号': 'SO number', '承运商单号': 'Carrier waybill', '承运商名称': 'Carrier name',
    '交接容器号': 'Handover container', '设置查询条件后开始查询': 'Set query conditions to begin',
    '需要连接 JD 内网或 VPN，并使用个人 iWMS 会话。Bearer Token 只保存在当前本地服务内存中，重启后需要重新登录。': 'Connect to the JD intranet or VPN and use a personal iWMS session. The bearer token stays only in local server memory; log in again after restart.',
    'CMR 运单': 'CMR consignment note', '客户类型': 'Customer type', '通用': 'General',
    '大疆': 'DJI', '安克': 'Anker', '生成预览': 'Generate preview', '打印 CMR': 'Print CMR',
    'FOP 登录状态': 'FOP login status', '所选 SO 的承运商名称': 'Carrier name for selected SOs',
    '输入 SO 单号': 'Enter SO numbers', '收件人地址': 'Recipient address',
    '交接批次号': 'Handover batch number', '全选': 'Select all',
    '权限说明：': 'Access:', 'iWMS 交接查询结果': 'iWMS handover results',
    '查询结果自动遍历全部分页；单次最多 5000 行。': 'All result pages are retrieved; each query is limited to 5,000 rows.',
    '订单号': 'Order number', '请选择客户': 'Select a customer', 'DJI 大疆': 'DJI',
    '生成 CMR 和卡车 ADR': 'Generate CMR and Truck ADR',
    '所选订单的收件人名称及完整地址': 'Recipient name and full address for selected orders',
    '卡车 ADR': 'Truck ADR', 'PL 托盘号': 'PL pallet number', 'PL 条码': 'PL barcode',
    '查询托盘': 'Query pallets', 'DHL Tracking 鉴权': 'DHL Tracking credentials',
    '可一次粘贴最多 100 个不同单号': 'Paste up to 100 distinct order numbers',
    '可一次粘贴最多 100 个不同的 SO 单号': 'Paste up to 100 distinct SO numbers',
    '留空表示保留当前密码': 'Leave blank to keep the current password',
    'CMR 打印预览': 'CMR print preview', '接口连接状态': 'Connection status',
    '功能分页': 'Features', '处理步骤': 'Workflow steps', '接口登录': 'Service login',
    '管理员验证后可修改服务器保存的 DHL Basic Auth。': 'Verify as administrator to update DHL Basic Auth stored on the server.',
    '管理员验证': 'Administrator verification', '管理员账号': 'Administrator username',
    '管理员密码': 'Administrator password', '验证并继续': 'Verify and continue',
    'DHL Basic Auth 配置': 'DHL Basic Auth settings', '用户名': 'Username', '密码': 'Password',
    '接口环境': 'API environment', '保存鉴权': 'Save credentials',
    '保存后仅保留在服务器端，普通使用者无法查看密码。': 'Credentials remain on the server; regular users cannot view the password.',
    '检查 JD 内网连接和 FOP 登录会话。': 'Check JD intranet connectivity and the FOP login session.',
    '内网连接': 'Intranet', '登录会话': 'Login session', '重新检查': 'Check again',
    '打开个人登录页面': 'Open personal login page',
    '点击登录后会弹出 JD 登录页面。请在新窗口内自行扫码或登录；成功后系统会自动获取个人会话并关闭登录窗口。': 'Opening login shows the JD sign-in page. Sign in or scan the code there; the personal session is captured and the window closes automatically.',
    '实时查询 iWMS 打包明细和 FOP 商品主数据。登录状态与工具箱其他页面共用。': 'Query live iWMS packing details and FOP goods data. Login sessions are shared across toolbox pages.',
    '登录 FOP': 'Log in to FOP', '查询并生成预览': 'Query and preview',
    '下载全部 PDF（ZIP）': 'Download all PDFs (ZIP)', '预览': 'Preview', '下载': 'Download',
    '尾程单号': 'Last-mile tracking number', 'JDW 包裹': 'JDW parcel', '净重 kg': 'Net weight kg',
    '分值': 'Points', 'PDF': 'PDF', '没有查询到数据': 'No results',
    '无法检查 iWMS 状态。': 'Unable to check iWMS status.',
    '请至少选择一个仓库。': 'Select at least one warehouse.',
    '请填写完整的打包时间范围。': 'Enter the full packing time range.',
    '查询打包结果后开始生成': 'Query packing results to begin',
    '打包查询未完成': 'Packing query incomplete',
    '请先登录 FOP。': 'Log in to FOP first.', 'Excel 已导出。': 'Excel exported.',
    '已切换模板，请点击开始生成。': 'Template changed. Click Generate.',
    '正在查询 iWMS 打包明细…': 'Querying iWMS packing details…',
    '本地服务暂时无法访问。': 'Local service is temporarily unavailable.',
    '内网和 FOP 会话均可用。': 'Intranet and FOP session are ready.',
    '请根据检查结果处理。': 'Follow the status shown above.',
    'FOP 登录成功，可以开始生成。': 'FOP login complete. You can generate the report.',
    '可以开始生成。': 'Ready to generate.', '请先登录 FOP。': 'Log in to FOP first.',
    '时间范围内没有 JD0 开头的 DHL 打包明细': 'No DHL packing rows starting with JD0 in this time range',
    '正在打开个人 iWMS 登录窗口…': 'Opening personal iWMS login window…',
    '正在打开 FOP 个人登录页面…': 'Opening personal FOP login page…',
    '正在查询批次、发货容器和商品…': 'Querying batch, shipping containers and goods…',
    '文件生成失败。': 'File generation failed.', '查询失败': 'Query failed',
    '请选择允许的仓库编码。': 'Select an allowed warehouse.',
    '时间格式不正确。': 'Invalid time format.',
    '开始时间不能晚于结束时间。': 'The start time must be before the end time.',
    '打包结果达到或超过 5000 行，请缩短打包时间范围后重试。': 'Packing results reached 5,000 rows. Narrow the packing time range and retry.',
    'iWMS 打包结果的总行数无法核对。': 'The iWMS packing row count could not be verified.',
    'iWMS 打包结果在分页期间发生变化，请重试。': 'The iWMS packing results changed during pagination. Retry.',
    'iWMS 打包分页不完整，请重试。': 'Some iWMS packing pages are missing. Retry.',
    'iWMS DHL 打包明细缺少订单号、FG 编码或有效实装数量，未生成部分结果。': 'A DHL packing row is missing an order number, FG code or valid packed quantity. No partial result was generated.',
    'iWMS 未返回可核对的打包行。': 'iWMS did not return verifiable packing rows.',
    'FOP 会话已失效，请重新登录后重试。': 'The FOP session expired. Log in and retry.',
  }));

  const patterns = [
    [/^iWMS 共 (\d+) 行，筛得 DHL (\d+) 行，排除其他运单 (\d+) 行。(.*)$/, (_, total, dhl, other, suffix) => `iWMS returned ${total} rows; ${dhl} DHL rows retained and ${other} other rows excluded. ${translate(suffix)}`],
    [/^生成完成：(\d+)\/(\d+) 行信息完整。(.*)$/, (_, complete, total, suffix) => `Generation complete: ${complete}/${total} rows complete. ${translate(suffix)}`],
    [/^已解析 (\d+) 行$/, (_, count) => `${count} rows parsed`],
    [/^· 已解析 (\d+) 行$/, (_, count) => `· ${count} rows parsed`],
    [/^(\d+)\/(\d+) 行完成$/, (_, done, total) => `${done}/${total} rows complete`],
    [/^· (\d+)\/(\d+) 行完成$/, (_, done, total) => `· ${done}/${total} rows complete`],
    [/^正在分别查询 (\d+) 个仓库及全部分页…$/, (_, count) => `Querying all pages for ${count} warehouse(s)…`],
    [/^正在生成第 (\d+)\/(\d+) 批，每批最多 (\d+) 行…$/, (_, part, total, size) => `Generating batch ${part}/${total}, up to ${size} rows per batch…`],
    [/^(C\d+)：?(\d+) 行，DHL (\d+) 行$/, (_, code, total, dhl) => `${code}: ${total} rows, ${dhl} DHL rows`],
    [/^(C\d+：\d+ 行，DHL \d+ 行)(?:；(C\d+：\d+ 行，DHL \d+ 行))+$/, (all) => all.split('；').map((part) => translate(part)).join('; ')],
    [/^会话有效 · (.+)$/, (_, tenant) => `Session valid · ${tenant}`],
    [/^已解析 (\d+) 行$/, (_, count) => `${count} rows parsed`],
    [/^Excel 已导出，共 (\d+) 行。$/, (_, count) => `Excel exported: ${count} rows.`],
    [/^移除仓库 (C\d+)$/, (_, code) => `Remove warehouse ${code}`],
    [/^跨仓发现 (\d+) 组相同包裹商品记录，请核对仓库来源后缩小查询范围。$/, (_, count) => `${count} identical parcel and goods records were found across warehouses. Verify the source warehouse and narrow the query.`],
  ];
  function translate(value) {
    const text = String(value || '').trim();
    if (!text) return value;
    const exact = translations.get(text);
    if (exact) return String(value).replace(text, exact);
    for (const [pattern, replacement] of patterns) {
      if (pattern.test(text)) return String(value).replace(text, text.replace(pattern, replacement));
    }
    return value;
  }
  const originals = new WeakMap();
  const originalAttributes = new WeakMap();
  let language = localStorage.getItem('toolbox-language') === 'en' ? 'en' : 'zh';
  function renderText(node) {
    const current = node.nodeValue;
    let item = originals.get(node);
    if (!item || (current !== item.zh && current !== item.en)) {
      item = { zh: current, en: translate(current) };
      originals.set(node, item);
    }
    const wanted = language === 'en' ? item.en : item.zh;
    if (current !== wanted) node.nodeValue = wanted;
  }
  function walk(root) {
    if (root.nodeType === Node.TEXT_NODE) return renderText(root);
    if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;
    if (root.nodeType === Node.ELEMENT_NODE && /^(SCRIPT|STYLE|TEXTAREA|OPTION)$/i.test(root.tagName)) {
      if (root.tagName === 'OPTION') for (const child of root.childNodes) walk(child);
      return;
    }
    for (const element of [root, ...root.querySelectorAll('*')]) {
      if (element.nodeType !== Node.ELEMENT_NODE) continue;
      let saved = originalAttributes.get(element);
      if (!saved) { saved = {}; originalAttributes.set(element, saved); }
      for (const name of ['placeholder', 'aria-label', 'title']) {
        if (!element.hasAttribute(name)) continue;
        const current = element.getAttribute(name);
        const item = saved[name];
        if (!item || (current !== item.zh && current !== item.en)) saved[name] = { zh: current, en: translate(current) };
        const wanted = language === 'en' ? saved[name].en : saved[name].zh;
        if (current !== wanted) element.setAttribute(name, wanted);
      }
    }
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.parentElement?.closest('script,style,textarea')) continue;
      renderText(node);
    }
  }
  function apply(next) {
    language = next === 'en' ? 'en' : 'zh';
    document.documentElement.lang = language === 'en' ? 'en' : 'zh-CN';
    document.title = language === 'en' ? translate(document.title) : (location.pathname.startsWith('/adr') ? '包裹 ADR' : '杜堡工具箱');
    const picker = document.querySelector('#languageSelect');
    if (picker) picker.value = language;
    walk(document.body);
    const frame = document.querySelector('#adrFrame');
    if (frame?.contentWindow) frame.contentWindow.postMessage({ toolboxLanguage: language }, location.origin);
  }
  function init() {
    const picker = document.querySelector('#languageSelect');
    picker?.addEventListener('change', () => {
      localStorage.setItem('toolbox-language', picker.value);
      apply(picker.value);
    });
    new MutationObserver((changes) => {
      for (const change of changes) {
        if (change.type === 'characterData') renderText(change.target);
        for (const node of change.addedNodes) walk(node);
      }
    }).observe(document.body, { childList: true, characterData: true, subtree: true });
    window.addEventListener('storage', (event) => { if (event.key === 'toolbox-language') apply(event.newValue); });
    window.addEventListener('message', (event) => {
      if (event.origin === location.origin && event.data?.toolboxLanguage) apply(event.data.toolboxLanguage);
    });
    document.querySelector('#adrFrame')?.addEventListener('load', () => apply(language));
    apply(language);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
  window.toolboxI18n = { setLanguage: (next) => {
    localStorage.setItem('toolbox-language', next);
    apply(next);
  } };
})();
