'use strict';

const toolboxDiagnostics = (() => {
  const latest = new Map();
  const pending = new Map();
  const names = { completed: '完成', partial: '部分完成或待核对', failed: '失败' };
  const tabFeatures = {
    prealertTab: 'prealert', legacyTab: 'legacy', wmsTab: 'wms',
    cmrTab: 'cmr', adrTab: 'adr', palletTab: 'pallets',
  };
  const localFailures = [];
  const dialog = document.querySelector('#diagnosticsDialog');
  const activeFeature = () => tabFeatures[document.querySelector('.app-tab[aria-pressed="true"]')?.id] || 'adr';
  const date = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'short', timeStyle: 'medium' });

  function localDownload(record) {
    const text = [
      '杜堡工具箱 · 本次操作排查日志', '排查编号 ' + record.id, '功能 ' + record.label,
      '时间（UTC） ' + new Date(record.started).toISOString(),
      '结果 失败 · 浏览器未取得工具箱的响应',
    ].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return url;
  }

  function downloadLink(record, title) {
    const link = document.createElement('a');
    link.textContent = title;
    link.href = record.local ? localDownload(record) : '/api/diagnostics/' + record.id;
    link.download = 'toolbox-log-' + record.id + '.txt';
    return link;
  }

  function refreshShortcuts() {
    for (const element of document.querySelectorAll('[data-diagnostic-for]')) {
      const feature = element.dataset.diagnosticFor || activeFeature();
      const result = latest.get(feature);
      element.replaceChildren();
      if (result && result.outcome !== 'completed') {
        element.append(downloadLink(result, '导出本次日志（TXT）'));
      }
    }
  }

  async function request(url, options, feature) {
    const requestId = Symbol();
    pending.set(feature, requestId);
    latest.delete(feature);
    refreshShortcuts();
    try {
      const response = await fetch(url, options);
      const id = response.headers.get('X-Diagnostic-Id');
      if (id && pending.get(feature) === requestId) {
        latest.set(feature, {
          id, outcome: response.headers.get('X-Diagnostic-Outcome') || (response.ok ? 'completed' : 'failed'),
        });
        refreshShortcuts();
      }
      return response;
    } catch (error) {
      const failure = {
        id: 'browser-' + Date.now(), feature, label: feature, started: Date.now(), outcome: 'failed', local: true,
      };
      localFailures.unshift(failure);
      localFailures.length = Math.min(localFailures.length, 20);
      if (pending.get(feature) === requestId) {
        latest.set(feature, failure);
        refreshShortcuts();
      }
      throw error;
    }
  }

  if (dialog) {
    const list = document.querySelector('#diagnosticsList');
    const filter = document.querySelector('#diagnosticsFeature');
    const quick = document.querySelector('#diagnosticsQuickExport');
    let records = [];
    let loadFailed = false;
    function render() {
      const visible = records.filter(record => !filter.checked || record.feature === activeFeature());
      quick.hidden = !visible.length;
      if (visible.length) {
        const latestLink = downloadLink(visible[0], '');
        quick.href = latestLink.href;
        quick.download = latestLink.download;
      }
      list.replaceChildren();
      for (const record of visible) {
        const row = document.createElement('li');
        const stage = record.action?.endsWith('/pdf') ? ' · PDF' : record.action?.endsWith('/zip') ? ' · ZIP' : '';
        row.append(date.format(new Date(record.started)) + ' · ' + record.label + stage
          + ' · ' + names[record.outcome] + '　', downloadLink(record, '导出 TXT'));
        list.append(row);
      }
      document.querySelector('#diagnosticsMessage').textContent = loadFailed
        ? '读取工具箱日志失败，可下载已记录的浏览器连接错误。'
        : visible.length ? '' : '暂无操作记录。';
    }
    filter.addEventListener('change', render);
    document.querySelector('.app-tabs').addEventListener('click', refreshShortcuts);
    document.querySelector('#diagnosticsOpen').addEventListener('click', async () => {
      filter.checked = true;
      dialog.showModal();
      quick.hidden = true;
      list.replaceChildren();
      document.querySelector('#diagnosticsMessage').textContent = '正在读取近期操作…';
      try {
        const reply = await fetch('/api/diagnostics', { cache: 'no-store' });
        if (!reply.ok) throw new Error();
        records = await reply.json();
        loadFailed = false;
      } catch {
        records = [];
        loadFailed = true;
      }
      // The ADR iframe shares the server session.
      records = [...localFailures, ...records].sort((a, b) => b.started - a.started).slice(0, 20);
      render();
    });
  }

  async function getDocument(event, link, feature) {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const preview = link.target === '_blank' ? window.open('', '_blank') : null;
    try {
      const response = await request(link.href, {}, feature);
      if (!response.ok) throw new Error((await response.json()).error || '文件生成失败。');
      const filename = /filename="([A-Za-z0-9_.-]+)"/i.exec(response.headers.get('Content-Disposition') || '')?.[1];
      const address = URL.createObjectURL(await response.blob());
      if (preview) {
        preview.opener = null;
        preview.location.replace(address);
      } else {
        const save = document.createElement('a');
        save.href = address;
        save.download = filename || 'ADR.pdf';
        save.click();
      }
      setTimeout(() => URL.revokeObjectURL(address), 120_000);
    } catch (error) {
      preview?.close();
      throw error;
    }
  }

  return { request, getDocument };
})();
