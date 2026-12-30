'use strict';

const cmrForm = document.querySelector('#cmrForm');
const cmrOrders = document.querySelector('#cmrOrders');
const cmrCustomer = document.querySelector('#cmrCustomer');
const cmrGenerate = document.querySelector('#cmrGenerate');
const cmrPrint = document.querySelector('#cmrPrint');
const cmrStatus = document.querySelector('#cmrStatus');
const cmrPreview = document.querySelector('#cmrPreview');
const cmrOverride = document.querySelector('#cmrOverride');
const cmrOverrideField = document.querySelector('#cmrOverrideField');
const truckAdrResults = document.querySelector('#truckAdrResults');
const truckAdrStatus = document.querySelector('#truckAdrStatus');
const truckAdrDownload = document.querySelector('#truckAdrDownload');
const truckAdrFiles = document.querySelector('#truckAdrFiles');
const truckAdrIssues = document.querySelector('#truckAdrIssues');
const cmrSoSource = 'SO\\d{4}[A-Z0-9]{2}\\d{9}[A-Z]';
const cmrSoPattern = new RegExp('^' + cmrSoSource + '$');
const cmrGroupPattern = new RegExp('^(?:' + cmrSoSource + ')+$');
const cmrMaxReferences = 100;
const cmrReferencesPerPage = 12;
let cmrData = null;
let cmrRequest = 0;

function cmrNumbers(value) {
  return value.trim().toUpperCase().split(/[\s,，;；、]+/).filter(Boolean).flatMap(part =>
    cmrGroupPattern.test(part) ? part.match(new RegExp(cmrSoSource, 'g')) : [part],
  );
}

function setCmrStatus(message, error = false) {
  cmrStatus.textContent = message;
  cmrStatus.classList.toggle('error', error);
}

function invalidateCmr() {
  cmrRequest++;
  cmrData = null;
  cmrPreview.hidden = true;
  cmrPreview.replaceChildren();
  truckAdrResults.hidden = true;
  truckAdrFiles.replaceChildren();
  truckAdrIssues.replaceChildren();
  truckAdrDownload.replaceChildren();
  truckAdrDownload.hidden = true;
  cmrPrint.disabled = true;
  cmrGenerate.disabled = false;
  cmrOverride.value = '';
  cmrOverrideField.hidden = true;
  setCmrStatus('');
}

function truckAdrLink(path, query, label, preview = false) {
  const link = document.createElement('a');
  link.href = path + '?' + new URLSearchParams(query);
  link.textContent = label;
  if (preview) {
    link.target = '_blank';
    link.rel = 'noopener';
  }
  return link;
}

function renderTruckAdr(result) {
  if (!result) return;
  truckAdrResults.hidden = false;
  truckAdrStatus.textContent = result.files.length + ' 份卡车 ADR'
    + (result.nonDangerous.length ? ' · ' + result.nonDangerous.length + ' 个 SO 已确认为非危险品' : '')
    + (result.issues.length ? ' · ' + result.issues.length + ' 项待核对' : '') + '。PDF 带预览标记。';
  if (result.files.length) {
    truckAdrDownload.append(truckAdrLink('/adr/truck/zip', { id: result.id }, '下载全部卡车 ADR（ZIP）'));
    truckAdrDownload.hidden = false;
  }
  for (const file of result.files) {
    const item = document.createElement('li');
    const params = { id: result.id, so: file.so };
    item.append(file.so + ' · ' + file.packageCount + ' 个包裹'
      + (file.missing ? ' · 有字段待核对' : '') + '　',
      truckAdrLink('/adr/truck/pdf', params, '预览', true), '　',
      truckAdrLink('/adr/truck/pdf', { ...params, download: 1 }, '下载 PDF'));
    truckAdrFiles.append(item);
  }
  for (const issue of result.issues) {
    const item = document.createElement('li');
    item.textContent = issue;
    truckAdrIssues.append(item);
  }
}

truckAdrResults.addEventListener('click', async event => {
  const link = event.target.closest('a[href^="/adr/truck/"]');
  if (!link) return;
  const request = cmrRequest;
  try {
    await toolboxDiagnostics.getDocument(event, link, 'cmr');
  } catch (error) {
    if (request === cmrRequest) truckAdrStatus.textContent = error.message || '卡车 ADR 下载失败。';
  }
});

function cmrBox(grid, column, row, height, label, value, extraClass) {
  const box = document.createElement('div');
  box.className = 'cmr-box' + (extraClass ? ' ' + extraClass : '');
  box.style.gridColumn = column;
  box.style.gridRow = row;
  box.style.minHeight = height + 'mm';
  const title = document.createElement('label');
  title.textContent = label;
  box.append(title);
  if (value) {
    const content = document.createElement('div');
    content.className = 'cmr-value';
    content.textContent = value;
    box.append(content);
  }
  grid.append(box);
  return box;
}

function makeCmrPage(orderNumbers, consignee) {
  const paper = document.createElement('article');
  paper.className = 'cmr-paper';
  const grid = document.createElement('div');
  grid.className = 'cmr-grid';
  paper.append(grid);
  cmrBox(grid, '1 / 11', '1', 21, '1  Absender / Sender (name, address, country)',
    'Jingdong Development GmbH\n\nMarseiller str.16, 477229 Duisburg');
  const documentTitle = cmrBox(grid, '11 / 19', '1', 21, 'INTERNATIONALER FRACHTBRIEF', 'INTERNATIONAL CONSIGNMENT NOTE     №       CMR');
  const convention = document.createElement('small');
  convention.textContent = 'This carriage is subject, notwithstanding any clause to the contrary, to the Convention on the Contract for the International Carriage of Goods by Road (CMR).';
  documentTitle.append(convention);
  cmrBox(grid, '1 / 11', '2', 21, '2  Empfänger / Consignee (name, address, country)', consignee);
  cmrBox(grid, '11 / 19', '2', 21, '16  Frachtführer / Carrier (name, address, country)', 'Vehicle no:\nSeal No:');
  cmrBox(grid, '1 / 11', '3', 20, '3  Auslieferort des Gutes / Place of delivery (place, country)');
  cmrBox(grid, '11 / 19', '3', 20, '17  Nachfolgende Frachtführer / Successive carriers');
  cmrBox(grid, '1 / 11', '4', 14, '4  Ort und Datum der Übernahme / Place and date of taking over');
  cmrBox(grid, '1 / 11', '5', 14, '5  Beigefügte Dokumente / Documents attached');
  cmrBox(grid, '11 / 19', '4 / 6', 28, '18  Vorbehalte und Bemerkungen / Carrier’s reservations and observations');
  const references = cmrBox(grid, '1 / 5', '6', 50, '6  Kennzeichen u. Nummern / Marks and Nos');
  for (const reference of orderNumbers) {
    const line = document.createElement('span');
    line.className = 'cmr-ref';
    line.textContent = reference;
    references.append(line);
  }
  cmrBox(grid, '5 / 8', '6', 50, '7  Anzahl der Pakete / Number of packages', cmrData.palletCount + ' Pallets');
  cmrBox(grid, '8 / 10', '6', 50, '8  Art der Verpackung / Method of packing');
  cmrBox(grid, '10 / 13', '6', 50, '9  Bezeichnung des Gutes / Nature of goods');
  cmrBox(grid, '13 / 15', '6', 50, '10  Statistiknr. / Statistical nr.');
  cmrBox(grid, '15 / 17', '6', 50, '11  Bruttogew. kg / Gross weight kg', cmrData.weightKg + ' kg');
  cmrBox(grid, '17 / 19', '6', 50, '12  Volumen in m³ / Volume in m³');
  cmrBox(grid, '1 / 13', '7', 8, 'UN-Nr.        Ben. s. Nr. 9        Hazard label sample no.        Pack. group');
  cmrBox(grid, '13 / 19', '7', 8, '');
  cmrBox(grid, '1 / 11', '8', 37, '13  Anweisungen des Absenders / Sender’s instructions');
  const charges = cmrBox(grid, '11 / 19', '8', 37, '19  Zu bezahlen vom / To be paid by');
  const costs = document.createElement('div');
  costs.className = 'cmr-costs';
  for (const [i, label] of ['','Carriage','Deductions','Balance','Supplementary charges','Additional charges','Miscellaneous','Total to be paid'].entries()) {
    for (const value of (i === 0 ? [label, 'Sender', 'Currency', 'Consignee'] : [label, '', '', ''])) {
      const cell = document.createElement('span');
      cell.textContent = value;
      costs.append(cell);
    }
  }
  charges.append(costs);
  cmrBox(grid, '1 / 19', '9', 7, '14  Rückerstattung / Cash on delivery');
  cmrBox(grid, '1 / 11', '10', 13, '15  Frachtzahlungsanweisungen / Instruction as to payment carriage');
  cmrBox(grid, '1 / 11', '11', 9, '21  Ausgefertigt in / Established in                          am / on');
  cmrBox(grid, '11 / 19', '10 / 12', 22, '20  Besondere Vereinbarungen / Special agreements');
  cmrBox(grid, '1 / 7', '12', 24, '22', 'Signature and stamp of the sender', 'cmr-sign');
  cmrBox(grid, '7 / 13', '12', 24, '23', 'Signature and stamp of the carrier', 'cmr-sign');
  cmrBox(grid, '13 / 19', '12', 24, '24  Gut empfangen / Goods received', 'Signature and stamp of the consignee', 'cmr-sign');
  return paper;
}

function renderCmr() {
  if (!cmrData) return;
  const consignee = cmrData.consignee || (cmrCustomer.value !== 'anker' ? cmrOverride.value.trim() : '');
  const pages = [];
  for (let start = 0; start < cmrData.references.length; start += cmrReferencesPerPage) {
    const orders = cmrData.references.slice(start, start + cmrReferencesPerPage);
    pages.push(makeCmrPage(orders, consignee));
  }
  cmrPreview.replaceChildren(...pages);
  cmrPreview.hidden = false;
  cmrPrint.disabled = !consignee;
}

cmrOrders.addEventListener('input', invalidateCmr);
cmrOrders.addEventListener('blur', () => {
  if (cmrOrders.value.trim()) cmrOrders.value = cmrNumbers(cmrOrders.value).join('\n');
});
cmrOrders.addEventListener('paste', event => {
  const pasted = event.clipboardData?.getData('text');
  if (!pasted || cmrNumbers(pasted).length < 2) return;
  event.preventDefault();
  cmrOrders.setRangeText(cmrNumbers(pasted).join('\n'), cmrOrders.selectionStart, cmrOrders.selectionEnd, 'end');
  invalidateCmr();
});

cmrCustomer.addEventListener('change', () => {
  invalidateCmr();
  document.querySelector('#cmrOrderLabel').textContent =
    cmrCustomer.value === 'dji' ? '客户订单号或 SO 单号' : cmrCustomer.value ? 'SO 单号' : '订单号';
});
cmrOverride.addEventListener('input', renderCmr);

cmrForm.addEventListener('submit', async event => {
  event.preventDefault();
  invalidateCmr();
  const numbers = [...new Set(cmrNumbers(cmrOrders.value))];
  const customer = cmrCustomer.value;
  const invalid = numbers.find(value => !(customer === 'dji' ? /^[A-Z0-9][A-Z0-9._/-]{1,63}$/ : cmrSoPattern).test(value));
  if (!numbers.length || numbers.length > cmrMaxReferences || invalid) {
    setCmrStatus(invalid ? '请核对单号格式：' + invalid : '请填写 1 至 ' + cmrMaxReferences + ' 个单号。', true);
    return;
  }
  cmrOrders.value = numbers.join('\n');
  cmrGenerate.disabled = true;
  const request = cmrRequest;
  setCmrStatus('正在查询 FOP 订单、托盘、包裹与商品主数据…');
  try {
    const response = await toolboxDiagnostics.request('/api/cmr', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customer, numbers, includeTruckAdr: true }),
    }, 'cmr');
    const payload = await response.json();
    if (request !== cmrRequest) return;
    if (!response.ok) throw new Error(response.status === 401 ? '请先登录 FOP，再重新生成。' : payload.error);
    cmrData = payload;
    if (!payload.consignee) {
      cmrOverrideField.hidden = customer === 'anker';
      setCmrStatus(customer !== 'anker'
        ? 'FOP 未提供完整明文地址。请确认这些订单的收件地址一致，再填写第 2 栏。'
        : '部分或全部 SO 的 FOP 报文未返回服务商名称。请在 FOP 核对后重新生成。', customer === 'anker');
    } else {
      setCmrStatus('预览已生成。请核对第 2、6、7、11 栏后打印。');
    }
    renderCmr();
    renderTruckAdr(payload.truckAdr);
  } catch (error) {
    if (request === cmrRequest) setCmrStatus(error.message || 'CMR 查询失败。', true);
  } finally {
    if (request === cmrRequest) cmrGenerate.disabled = false;
  }
});

cmrPrint.addEventListener('click', () => {
  if (cmrPrint.disabled) return;
  document.body.classList.add('printing-cmr');
  window.addEventListener('afterprint', () => document.body.classList.remove('printing-cmr'), { once: true });
  window.print();
});
