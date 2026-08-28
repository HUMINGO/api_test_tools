const STORAGE_KEY = 'api-workbench-collections-v1';
const state = { items: [], activeId: null, response: null };
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

function id() { return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`; }
function blankItem() { return { id: id(), name: '未命名接口', method: 'GET', url: '', timeout: 30, decryptResponse: true, params: [], headers: [], bodyType: 'none', form: [], rawBody: '' }; }
function active() { return state.items.find(item => item.id === state.activeId); }
function toast(message, error = false) { const el = $('#toast'); el.textContent = message; el.className = `toast show${error ? ' error' : ''}`; clearTimeout(toast.timer); toast.timer = setTimeout(() => el.className = 'toast', 2200); }
function escapeHtml(value) { return String(value).replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c])); }

function cleanLogText(text) {
  return text.trim()
    .replace(/\\_/g, '_').replace(/\\&/g, '&')
    .replace(/\[([^\]]+)]\((?:https?:\/\/)?[^)]+\)/g, '$1');
}

function parseHeaderBlock(block) {
  const marker = /(?:^|,\s*)([A-Za-z0-9_-]+)\s*:/g;
  const matches = [...block.matchAll(marker)];
  return matches.map((match, index) => {
    const start = match.index + match[0].lastIndexOf(':') + 1;
    const end = index + 1 < matches.length ? matches[index + 1].index : block.length;
    let value = block.slice(start, end).trim().replace(/,\s*$/, '');
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    if (value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1);
    return { enabled: true, key: match[1], value };
  });
}

function parseRequestLog(source) {
  const text = cleanLogText(source);
  const request = text.match(/\b(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\s+([^,\s\]]+)\s*,\s*headers\s*=\s*\[/i);
  if (!request) throw new Error('未识别到“请求方式 + 路径 + headers”');

  const headerStart = request.index + request[0].length;
  const afterHeaders = text.slice(headerStart).search(/\]\s*,\s*(?:payload|body|params)\s*=/i);
  let headerEnd;
  if (afterHeaders >= 0) headerEnd = headerStart + afterHeaders;
  else {
    const tail = text.lastIndexOf(']]');
    headerEnd = tail >= headerStart ? tail : text.lastIndexOf(']');
  }
  if (headerEnd < headerStart) throw new Error('请求头缺少结束符 ]');

  const headers = parseHeaderBlock(text.slice(headerStart, headerEnd));
  const headerMap = Object.fromEntries(headers.map(x => [x.key.toLowerCase(), x.value]));
  const method = request[1].toUpperCase();
  const rawTarget = request[2];
  const protocol = (headerMap['x-forwarded-proto'] || 'https').replace(/:$/, '');
  const host = headerMap['x-forwarded-host'] || headerMap.host;
  const fullUrl = /^https?:\/\//i.test(rawTarget) ? rawTarget : host ? `${protocol}://${host}${rawTarget.startsWith('/') ? '' : '/'}${rawTarget}` : '';
  if (!fullUrl) throw new Error('日志中没有完整 URL，也没有可用于拼接的 Host 请求头');

  let parsedUrl;
  try { parsedUrl = new URL(fullUrl); } catch { throw new Error(`无法解析 URL：${fullUrl}`); }
  const params = [...parsedUrl.searchParams.entries()].map(([key, value]) => ({ enabled: true, key, value }));
  parsedUrl.search = '';

  let bodyType = 'none', rawBody = '';
  const payloadMatch = text.match(/(?:payload|body)\s*=\s*([\s\S]*?)\s*\]\s*$/i);
  if (payloadMatch && payloadMatch[1].trim()) {
    const payload = payloadMatch[1].trim();
    try { rawBody = JSON.stringify(JSON.parse(payload), null, 2); bodyType = 'json'; }
    catch { rawBody = payload; bodyType = 'raw'; }
  }

  return { method, url: parsedUrl.toString(), headers, params, bodyType, rawBody };
}

function saveStorage() { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.items)); }
function loadStorage() {
  try { state.items = JSON.parse(localStorage.getItem(STORAGE_KEY)) || []; } catch { state.items = []; }
  if (!state.items.length) state.items = [blankItem()];
  state.activeId = state.items[0].id;
}

function renderList() {
  const query = $('#searchInput').value.trim().toLowerCase();
  $('#collectionList').innerHTML = state.items.filter(x => `${x.name} ${x.url}`.toLowerCase().includes(query)).map(item => `
    <div class="collection-item ${item.id === state.activeId ? 'active' : ''}" data-id="${item.id}">
      <span class="method ${item.method}">${item.method}</span><span class="collection-name">${escapeHtml(item.name)}</span>
      <span class="collection-url">${escapeHtml(item.url || '尚未填写 URL')}</span>
    </div>`).join('');
  $$('.collection-item').forEach(el => el.onclick = () => { capture(); state.activeId = el.dataset.id; renderAll(); });
}

function renderRows(type, items) {
  const editor = $(`#${type}Editor`);
  editor.innerHTML = items.map((row, index) => `<div class="kv-row" data-index="${index}">
    <label class="kv-check"><input type="checkbox" ${row.enabled !== false ? 'checked' : ''}></label>
    <input type="text" class="kv-key" value="${escapeHtml(row.key || '')}" placeholder="键">
    <input type="text" class="kv-value" value="${escapeHtml(row.value || '')}" placeholder="值">
    <button class="remove-row" title="删除">×</button></div>`).join('');
  editor.querySelectorAll('.remove-row').forEach(btn => btn.onclick = () => { captureRows(type); active()[type].splice(+btn.parentElement.dataset.index, 1); renderRows(type, active()[type]); updateCounts(); });
  editor.querySelectorAll('input').forEach(input => input.oninput = updateCounts);
}

function captureRows(type) {
  const editor = $(`#${type}Editor`);
  active()[type] = [...editor.querySelectorAll('.kv-row')].map(row => ({ enabled: row.querySelector('[type=checkbox]').checked, key: row.querySelector('.kv-key').value, value: row.querySelector('.kv-value').value }));
}
function capture() {
  const item = active(); if (!item) return;
  item.name = $('#nameInput').value.trim() || '未命名接口'; item.method = $('#methodSelect').value; item.url = $('#urlInput').value.trim(); item.timeout = +$('#timeoutInput').value || 30;
  item.decryptResponse = $('#decryptResponseInput').checked;
  item.bodyType = $('[name=bodyType]:checked').value; item.rawBody = $('#rawBody').value;
  ['params','headers','form'].forEach(captureRows);
}

function renderAll() {
  const item = active();
  $('#nameInput').value = item.name; $('#methodSelect').value = item.method; $('#urlInput').value = item.url; $('#timeoutInput').value = item.timeout || 30; $('#decryptResponseInput').checked = item.decryptResponse !== false; $('#rawBody').value = item.rawBody || '';
  ($(`[name=bodyType][value="${item.bodyType || 'none'}"]`) || $('[name=bodyType][value=none]')).checked = true;
  ['params','headers','form'].forEach(type => renderRows(type, item[type] || []));
  renderList(); updateMethodUI(); updateBodyUI(); updateCounts();
}

function updateCounts() {
  ['params','headers'].forEach(type => { const n = [...$(`#${type}Editor`).querySelectorAll('.kv-row')].filter(r => r.querySelector('[type=checkbox]').checked && r.querySelector('.kv-key').value.trim()).length; $(`#${type}Count`).textContent = n; });
}
function updateMethodUI() {
  const noBody = ['GET','HEAD'].includes($('#methodSelect').value);
  $('#bodyTabBtn').classList.toggle('hidden', noBody);
  if (noBody && $('#bodyTabBtn').classList.contains('active')) switchRequestTab('params');
}
function updateBodyUI() {
  const kind = $('[name=bodyType]:checked').value;
  $('#bodyNone').classList.toggle('hidden', kind !== 'none'); $('#bodyForm').classList.toggle('hidden', kind !== 'form'); $('#bodyRaw').classList.toggle('hidden', !['json','raw'].includes(kind));
  $('#rawBody').placeholder = kind === 'json' ? '{\n  "name": "Alice"\n}' : '输入原始请求体';
}
function switchRequestTab(name) { $$('#requestTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === name)); $$('.tab-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === name)); }

function formattedBody(response) {
  if (response.contentEncoding === 'base64') return `[二进制响应，Base64 编码]\n\n${response.body}`;
  if ((response.contentType || '').toLowerCase().includes('json')) { try { return JSON.stringify(JSON.parse(response.body), null, 2); } catch {} }
  return response.body || '(空响应体)';
}
function renderResponse(response) {
  state.response = response;
  const ok = response.status >= 200 && response.status < 400;
  $('#responseMeta').className = 'response-meta';
  const decryptState = response.decrypted ? '<span class="decrypt-pill">✓ 已解密</span>' : response.decryptError ? `<span class="decrypt-pill failed" title="${escapeHtml(response.decryptError)}">⚠ 解密失败</span>` : '';
  $('#responseMeta').innerHTML = `<span class="status-pill ${ok ? 'ok' : 'bad'}">${response.status} ${escapeHtml(response.reason || '')}</span>${decryptState}<span>${response.elapsedMs} ms</span><span>${formatBytes(response.size)}</span>`;
  $('#responseBody').innerHTML = `<pre>${escapeHtml(formattedBody(response))}${response.truncated ? '\n\n[内容超过 10 MB，已截断]' : ''}</pre>`;
  $('#responseHeadersCount').textContent = response.headers.length;
  $('#responseHeaders').innerHTML = `<table class="header-table">${response.headers.map(([k,v]) => `<tr><td>${escapeHtml(k)}</td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>`;
  $('#copyResponseBtn').setAttribute('aria-disabled', 'false');
}
function resetResponse() {
  state.response = null;
  $('#responseMeta').className = 'response-meta muted';
  $('#responseMeta').textContent = '发送请求后将在这里显示结果';
  $('#responseHeadersCount').textContent = '0';
  $('#copyResponseBtn').setAttribute('aria-disabled', 'true');
  $('#responseBody').innerHTML = '<div class="response-placeholder"><span>↗</span><p>输入请求地址，然后点击“发送”</p></div>';
  $('#responseHeaders').innerHTML = '';
  $('#responseBody').classList.remove('hidden');
  $('#responseHeaders').classList.add('hidden');
  $$('#responseTabs button').forEach(button => button.classList.toggle('active', button.dataset.responseTab === 'body'));
}
function formatBytes(bytes) { if (bytes < 1024) return `${bytes} B`; if (bytes < 1048576) return `${(bytes/1024).toFixed(1)} KB`; return `${(bytes/1048576).toFixed(1)} MB`; }

async function copyResponseBody() {
  const content = state.response ? formattedBody(state.response) : $('#responseBody pre')?.textContent;
  if (!content) return toast('暂无可复制的响应体', true);
  let copied = false;
  try {
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(content); copied = true; } catch {}
    }
    if (!copied) {
      const textarea = document.createElement('textarea');
      textarea.value = content;
      textarea.setAttribute('readonly', '');
      textarea.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(textarea);
      textarea.focus(); textarea.select();
      copied = document.execCommand('copy');
      textarea.remove();
    }
    if (!copied) throw new Error('浏览器拒绝复制');
    const button = $('#copyResponseBtn');
    const oldText = button.textContent;
    button.textContent = '✓ 已复制'; button.classList.add('copied');
    setTimeout(() => { button.textContent = oldText; button.classList.remove('copied'); }, 1200);
    toast('响应体已复制到剪贴板');
  } catch { toast('复制失败，请允许当前页面访问剪贴板', true); }
}

async function sendRequest() {
  capture(); const item = active();
  if (!item.url) return toast('请先填写请求 URL', true);
  const button = $('#sendBtn'); button.classList.add('loading'); button.textContent = '发送中';
  try {
    const result = await fetch('/api/request', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(item) });
    const data = await result.json();
    if (!result.ok) throw new Error(data.error || '请求失败');
    renderResponse(data);
  } catch (error) { toast(error.message, true); $('#responseMeta').className = 'response-meta'; $('#responseMeta').innerHTML = `<span class="status-pill bad">请求失败</span>`; $('#responseBody').innerHTML = `<pre>${escapeHtml(error.message)}</pre>`; }
  finally { button.classList.remove('loading'); button.textContent = '发送'; }
}

function openImportModal() { $('#importText').value = ''; $('#importModal').classList.remove('hidden'); $('#importText').focus(); }
function closeImportModal() { $('#importModal').classList.add('hidden'); }
function importRequestLog() {
  try {
    const imported = parseRequestLog($('#importText').value);
    const item = active();
    Object.assign(item, imported);
    const path = new URL(imported.url).pathname;
    if (!item.name || item.name === '未命名接口') item.name = `${imported.method} ${path}`;
    saveStorage(); renderAll(); closeImportModal();
    switchRequestTab(imported.bodyType === 'none' ? 'params' : 'body');
    toast(`导入成功：${imported.headers.length} 个请求头，${imported.params.length} 个查询参数`);
  } catch (error) { toast(error.message, true); }
}

$('#newBtn').onclick = () => { capture(); const item = blankItem(); state.items.unshift(item); state.activeId = item.id; saveStorage(); renderAll(); resetResponse(); };
$('#importBtn').onclick = openImportModal;
$('#confirmImportBtn').onclick = importRequestLog;
$$('[data-close-modal]').forEach(el => el.onclick = closeImportModal);
$('#importText').onkeydown = event => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') importRequestLog(); };
document.addEventListener('keydown', event => { if (event.key === 'Escape' && !$('#importModal').classList.contains('hidden')) closeImportModal(); });
$('#saveBtn').onclick = () => { capture(); saveStorage(); renderList(); toast('接口配置已保存'); };
$('#deleteBtn').onclick = () => { if (state.items.length === 1) return toast('至少保留一条接口配置', true); const index = state.items.findIndex(x => x.id === state.activeId); state.items.splice(index, 1); state.activeId = state.items[Math.max(0, index - 1)].id; saveStorage(); renderAll(); toast('接口配置已删除'); };
$('#sendBtn').onclick = sendRequest; $('#urlInput').onkeydown = e => { if (e.key === 'Enter') sendRequest(); };
$('#copyResponseBtn').onclick = copyResponseBody;
$('#searchInput').oninput = renderList; $('#methodSelect').onchange = updateMethodUI;
$$('#requestTabs button').forEach(btn => btn.onclick = () => switchRequestTab(btn.dataset.tab));
$$('.add-row').forEach(btn => btn.onclick = () => { const type = btn.dataset.add; captureRows(type); active()[type].push({enabled:true,key:'',value:''}); renderRows(type, active()[type]); $(`#${type}Editor .kv-row:last-child .kv-key`).focus(); });
$$('[name=bodyType]').forEach(radio => radio.onchange = updateBodyUI);
$$('#responseTabs button[data-response-tab]').forEach(btn => btn.onclick = () => { const body = btn.dataset.responseTab === 'body'; $$('#responseTabs button[data-response-tab]').forEach(b => b.classList.toggle('active', b === btn)); $('#responseBody').classList.toggle('hidden', !body); $('#responseHeaders').classList.toggle('hidden', body); });

loadStorage(); renderAll();
