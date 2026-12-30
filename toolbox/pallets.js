'use strict';

const palletForm = document.querySelector('#palletForm');
const palletOrders = document.querySelector('#palletOrders');
const palletSubmit = document.querySelector('#palletSubmit');
const palletStatus = document.querySelector('#palletStatus');
const palletResults = document.querySelector('#palletResults');
const palletRows = document.querySelector('#palletRows');
const palletIssues = document.querySelector('#palletIssues');

palletForm.addEventListener('submit', async event => {
  event.preventDefault();
  palletResults.hidden = true;
  palletIssues.hidden = true;
  palletRows.replaceChildren();
  palletIssues.replaceChildren();
  const numbers = [...new Set(cmrNumbers(palletOrders.value))];
  if (!numbers.length || numbers.length > cmrMaxReferences || numbers.some(value => !cmrSoPattern.test(value))) {
    palletStatus.textContent = '请输入 1 至 ' + cmrMaxReferences + ' 个有效 SO 单号。';
    return;
  }
  palletOrders.value = numbers.join('\n');
  palletOrders.readOnly = true;
  palletSubmit.disabled = true;
  palletStatus.textContent = '正在查询 FOP 托盘明细…';
  try {
    const response = await toolboxDiagnostics.request('/api/pallets', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ numbers }),
    }, 'pallets');
    const result = await response.json();
    if (!response.ok) throw new Error(response.status === 401 ? '请先登录 FOP，再查询托盘。' : result.error);
    for (const { so, pl } of result.rows) {
      const row = palletRows.insertRow();
      row.insertCell().textContent = so;
      row.insertCell().textContent = pl;
      const barcode = document.createElement('canvas');
      barcode.setAttribute('role', 'img');
      barcode.setAttribute('aria-label', 'PL 条码 ' + pl);
      JsBarcode(barcode, pl, { format: 'CODE128', width: 2, height: 42, margin: 20, displayValue: false });
      row.insertCell().append(barcode);
    }
    for (const { so, message } of result.issues) {
      const issue = document.createElement('li');
      issue.textContent = so + ' · ' + message;
      palletIssues.append(issue);
    }
    palletResults.hidden = !result.rows.length;
    palletIssues.hidden = !result.issues.length;
    palletStatus.textContent = '查到 ' + result.rows.length + ' 条 SO–PL 关联。';
  } catch (error) {
    palletStatus.textContent = error.message || '查询失败。';
  } finally {
    palletOrders.readOnly = false;
    palletSubmit.disabled = false;
  }
});
