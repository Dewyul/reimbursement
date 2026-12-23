const $ = id => document.getElementById(id);
const state = { token: sessionStorage.getItem('cloud-test-admin-token') || '', meta: null, records: [], query: '', detail: null, preview: null, loadId: 0, recordsLoading: false, exporting: false, editAccount: null };
const statuses = { pending: '待审核', approved: '审核通过', returned: '退回补充' };
const money = cents => '¥' + (cents / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[character]));
const category = id => state.meta.categories.find(item => item.id === id)?.label || id;
const pill = (type, label) => `<span class="pill ${type}">${escape(label)}</span>`;
let toastTimer;

function toast(message, error = false) {
  $('toast').textContent = message;
  $('toast').classList.toggle('error-toast', error);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 4500);
}

async function api(path, options = {}, binary = false) {
  if (path.startsWith('/api/admin/export?')) return exportCloudRecords(path.split('?')[1],api,state.meta);
  const headers = { ...options.headers };
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  if (options.body) headers['Content-Type'] = 'application/json';
  const response = await fetch(CLOUD_API_BASE + path, { ...options, headers });
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && path !== '/api/admin/login') showLogin();
    throw new Error(data.error || '操作失败，请重试');
  }
  return binary ? response.blob() : response.json();
}

function showLogin() {
  state.loadId++;
  state.token = '';
  sessionStorage.removeItem('cloud-test-admin-token');
  $('dashboard').hidden = true;
  $('login').hidden = false;
  if ($('record-dialog').open) $('record-dialog').close();
  if ($('preview-dialog').open) $('preview-dialog').close();
  if ($('account-dialog').open) $('account-dialog').close();
}

function renderMeta(defaultBatch = false) {
  const selected = $('batch-filter').value;
  const type = $('category-filter').value;
  const adminSelected = $('admin-filter').value;
  const admin = state.meta.admin;
  $('sidebar-admin-name').textContent = admin.display_name;
  $('sidebar-admin-role').textContent = admin.is_owner ? '总管理员' : '普通管理员';
  $('my-code').textContent = admin.binding_code;
  $('nav-accounts').hidden = !admin.is_owner;
  $('admin-filter-label').hidden = !admin.is_owner;
  $('admin-filter').disabled = !admin.is_owner;
  $('admin-filter').innerHTML = '<option value="">全部管理员</option>' + state.meta.admins.map(a => `<option value="${a.id}">${escape(a.display_name)}（${escape(a.binding_code)}）</option>`).join('');
  $('admin-filter').value = defaultBatch ? '' : adminSelected;
  $('batch-filter').innerHTML = '<option value="">全部月份</option>' + state.meta.report_months.map(month => `<option value="${month}">${month}</option>`).join('');
  $('category-filter').innerHTML = '<option value="">全部类型</option>' + state.meta.categories.map(c => `<option value="${c.id}">${escape(c.label)}</option>`).join('');
  $('batch-filter').value = defaultBatch && state.meta.report_months.length ? state.meta.report_months[0] : selected;
  $('category-filter').value = type;
  $('date-label').textContent = new Date().toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
  $('new-month').value = state.meta.current_month;
  renderBatches();
  if (admin.is_owner) renderAccounts();
}

async function initialize() {
  try {
    state.meta = await api('/api/admin/meta');
    $('filters').reset();
    $('login').hidden = true;
    $('dashboard').hidden = false;
    renderMeta(true);
    await page('records');
  } catch (error) { toast(error.message, true); if (!state.token) showLogin(); }
}

$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  $('login-error').textContent = '';
  try {
    const data = await api('/api/admin/login', { method: 'POST', body: JSON.stringify({ username: $('username').value, password: $('password').value }) });
    state.token = data.token;
    sessionStorage.setItem('cloud-test-admin-token', state.token);
    $('password').value = '';
    $('toast').hidden = true;
    clearTimeout(toastTimer);
    await initialize();
  } catch (error) { $('login-error').textContent = error.message; }
  finally { button.disabled = false; }
});

$('logout').onclick = async () => { try { await api('/api/logout', { method: 'POST' }); } catch {} showLogin(); };

async function page(name) {
  $('records-page').hidden = name !== 'records';
  $('batches-page').hidden = name !== 'batches';
  $('accounts-page').hidden = name !== 'accounts';
  $('nav-records').classList.toggle('active', name === 'records');
  $('nav-batches').classList.toggle('active', name === 'batches');
  $('nav-accounts').classList.toggle('active', name === 'accounts');
  $('breadcrumb').textContent = {records:'报销记录',batches:'月度批次',accounts:'管理员管理'}[name];
  if (name === 'records') await loadRecords();
  if (name === 'accounts') await refreshMeta().catch(error=>toast(error.message,true));
}
$('nav-records').onclick = () => page('records');
$('nav-batches').onclick = () => page('batches');
$('nav-accounts').onclick = () => page('accounts');

function queryString() {
  const query = new URLSearchParams();
  for (const [key, value] of new FormData($('filters'))) if (value.trim()) query.set(key, value.trim());
  return query.toString();
}

async function loadRecords(quiet = false) {
  if (quiet && state.recordsLoading) return;
  const loadId = ++state.loadId;
  const query = quiet ? state.query : queryString();
  state.recordsLoading = true;
  try {
    const data = await api('/api/admin/records?' + query);
    if (loadId !== state.loadId) return;
    const changed = JSON.stringify(data.records) !== JSON.stringify(state.records);
    state.query = query;
    state.records = data.records;
    if (!quiet || changed) renderRecords();
    if (quiet && $('record-dialog').open && state.detail && !state.records.some(row => row.id === state.detail.id)) {
      if ($('preview-dialog').open) $('preview-dialog').close();
      $('record-dialog').close();
      state.detail = null;
      toast('该报销已从当前列表移除');
    }
  } catch (error) {
    if (!quiet) toast(error.message, true);
  } finally {
    if (loadId === state.loadId) state.recordsLoading = false;
  }
}

function renderRecords() {
  const rows = state.records;
  const total = rows.reduce((sum, row) => sum + row.amount_cents, 0);
  const paid = rows.filter(row => row.paid);
  const pending = rows.filter(row => row.status === 'pending');
  const payable = rows.filter(row => row.status === 'approved' && !row.paid);
  const metrics = [
    ['报销总金额', money(total), `${rows.length} 笔 · ${new Set(rows.map(r => r.user_id)).size} 人`, ''],
    ['待审核', pending.length + ' 笔', money(pending.reduce((s,r)=>s+r.amount_cents,0)), 'amber'],
    ['已审核待报销', money(payable.reduce((s,r)=>s+r.amount_cents,0)), `${payable.length} 笔待登记`, 'amber'],
    ['已报销金额', money(paid.reduce((s,r)=>s+r.amount_cents,0)), `${paid.length} 笔已报销`, 'green'],
  ];
  $('metrics').innerHTML = metrics.map(m => `<div class="metric ${m[3]}"><span class="label">${m[0]}</span><strong>${m[1]}</strong><small>${m[2]}</small></div>`).join('');
  $('result-count').textContent = `共 ${rows.length} 条记录`;
  $('empty').hidden = !!rows.length;
  $('export').disabled = state.exporting || !rows.length;
  $('records-body').innerHTML = rows.map(r => `<tr>
    <td data-label="报销人"><div><strong>${escape(r.name)}</strong><small>${escape(r.student_id)}</small></div></td>
    <td data-label="归属管理员"><div><strong>${escape(r.admin_name)}</strong><small>${escape(r.admin_code)}</small></div></td>
    <td data-label="月份 / 类型"><div><strong>${escape(category(r.category))}</strong><small>${r.batch}</small></div></td>
    <td class="purpose" data-label="用途">${escape(r.purpose)}</td>
    <td class="money" data-label="金额">${money(r.amount_cents)}</td>
    <td data-label="凭证">${r.attachments.length} 份</td>
    <td class="pill-cell" data-label="审核状态">${pill(r.status,statuses[r.status])}</td>
    <td class="pill-cell" data-label="报销状态">${pill(r.paid ? 'paid' : '',r.paid ? '已报销' : '未报销')}</td>
    <td class="actions" data-label="操作"><button class="plain" data-detail="${r.id}">查看详情 →</button></td></tr>`).join('');
}

$('filters').onsubmit = event => { event.preventDefault(); loadRecords(); };
$('filters').addEventListener('change', event => { if (event.target.tagName === 'SELECT') loadRecords(); });
$('reset-filters').onclick = () => { $('filters').reset(); loadRecords(); };
$('records-body').onclick = event => { const button = event.target.closest('[data-detail]'); if (button) openRecord(button.dataset.detail); };

function renderBatches() {
  $('batch-list').innerHTML = state.meta.batches.map(b => `<article class="panel batch-card"><div><h2>${b.month}</h2>${pill(b.is_open ? 'approved' : '', b.is_open ? '开放收集' : '已关闭')}</div><p class="muted">创建于 ${escape(b.created_at.slice(0,10))}</p><div class="batch-actions"><button class="secondary" data-view="${b.month}">查看记录</button><button class="plain" data-month="${b.month}" data-open="${b.is_open}">${b.is_open ? '关闭批次' : '重新开放'}</button></div></article>`).join('');
}

function renderAccounts() {
  $('account-list').innerHTML = state.meta.admins.map(a => `<article class="panel batch-card account-card"><div><h2>${escape(a.display_name)}</h2>${pill(a.is_owner?'approved':'',a.is_owner?'总管理员':'老师')}</div><p class="muted">登录账号 ${escape(a.username)}</p><div class="code-box"><span class="muted">绑定 ID</span><strong>${escape(a.binding_code)}</strong></div><div class="batch-actions"><button class="secondary" data-copy-code="${escape(a.binding_code)}">复制 ID</button><button class="plain" data-edit-admin="${a.id}">${a.is_owner?'修改名称':'编辑账号'}</button><button class="plain" data-view-admin="${a.id}">查看记录</button></div></article>`).join('');
}

async function copyCode(code) {
  try { await navigator.clipboard.writeText(code); toast('管理员ID已复制'); }
  catch { toast('请手动复制页面中的管理员ID', true); }
}
$('copy-my-code').onclick = () => copyCode(state.meta.admin.binding_code);
$('edit-my-name').onclick = () => openAccount(state.meta.admin);

function openAccount(account) {
  state.editAccount = account;
  $('account-dialog-title').textContent = '编辑 ' + account.display_name;
  $('edit-admin-name').value = account.display_name;
  $('edit-admin-password').value = '';
  $('reset-password-label').hidden = !(state.meta.admin.is_owner && !account.is_owner && account.id !== state.meta.admin.id);
  $('account-dialog').showModal();
}
$('close-account').onclick = () => $('account-dialog').close();
$('account-edit-form').onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  const target = state.editAccount;
  const own = target.id === state.meta.admin.id;
  const data = {display_name:$('edit-admin-name').value.trim()};
  if (!own && !$('reset-password-label').hidden) data.password = $('edit-admin-password').value;
  button.disabled = true;
  try {
    await api(own ? '/api/admin/me' : '/api/admin/accounts/' + target.id, {method:'PATCH',body:JSON.stringify(data)});
    $('account-dialog').close();
    await refreshMeta();
    if (!$('records-page').hidden) await loadRecords();
    toast('管理员信息已更新');
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; }
};
$('account-form').onsubmit = async event => {
  event.preventDefault();
  const button = event.submitter;
  button.disabled = true;
  try {
    const result = await api('/api/admin/accounts',{method:'POST',body:JSON.stringify({display_name:$('new-admin-name').value.trim(),username:$('new-admin-username').value.trim(),password:$('new-admin-password').value})});
    event.target.reset();
    await refreshMeta();
    toast('创建成功，管理员ID ' + result.admin.binding_code);
  } catch (error) { toast(error.message,true); }
  finally { button.disabled = false; }
};
$('account-list').onclick = event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.dataset.copyCode) copyCode(button.dataset.copyCode);
  if (button.dataset.editAdmin) openAccount(state.meta.admins.find(a=>a.id===button.dataset.editAdmin));
  if (button.dataset.viewAdmin) {
    $('filters').reset();
    $('admin-filter').value = button.dataset.viewAdmin;
    page('records');
  }
};

async function refreshMeta() { state.meta = await api('/api/admin/meta'); renderMeta(); }
$('batch-form').onsubmit = async event => {
  event.preventDefault();
  try { await api('/api/admin/batches', { method:'POST', body: JSON.stringify({month:$('new-month').value}) }); await refreshMeta(); toast('批次已创建'); }
  catch (error) { toast(error.message, true); }
};
$('batch-list').onclick = async event => {
  const view = event.target.closest('[data-view]');
  if (view) { $('filters').reset(); $('batch-filter').value = view.dataset.view; $('admin-filter').value=state.meta.admin.id; page('records'); return; }
  const button = event.target.closest('[data-month]');
  if (!button) return;
  button.disabled = true;
  try { await api('/api/admin/batches/' + button.dataset.month, {method:'PATCH', body:JSON.stringify({is_open:button.dataset.open !== '1'})}); await refreshMeta(); toast('批次状态已更新'); }
  catch (error) { toast(error.message, true); button.disabled = false; }
};

function openRecord(id) {
  const r = state.records.find(row => row.id === id);
  if (!r) return;
  state.detail = r;
  $('detail-title').textContent = r.name + ' · ' + money(r.amount_cents);
  const field = (label, value, wide = false) => `<div class="detail-field ${wide ? 'wide' : ''}"><small>${label}</small><div>${value}</div></div>`;
  const materials = r.attachments.map(file => `<div class="attachment"><span><strong>${escape(state.meta.materials[file.kind])}</strong><small>${escape(file.name)} · ${Math.ceil(file.size/1024)} KB</small></span><button class="secondary" data-file="${file.id}">预览</button></div>`).join('');
  const review = r.paid ? '<p class="muted">此笔报销已登记，可恢复未报销状态后重新审核。</p>' : `<label>审核意见<textarea id="review-note" maxlength="500" placeholder="退回时必须填写原因">${escape(r.review_note)}</textarea></label><div class="review-actions"><button class="primary" data-review="approved">审核通过</button><button class="secondary danger" data-review="returned">退回补充材料</button></div>`;
  const paidControl = r.status === 'approved' ? `<button class="${r.paid ? 'secondary' : 'primary'}" data-paid="${r.paid ? 0 : 1}">${r.paid ? '恢复为未报销' : '标记为已报销'}</button>` : '<span class="muted">审核通过后可以登记已报销。</span>';
  const rule = state.meta.categories.find(c => c.id === r.category);
  $('detail-body').innerHTML = `<div class="detail-grid">${field('姓名',escape(r.name))}${field('学号',escape(r.student_id))}${field('归属管理员',escape(r.admin_name))}${field('管理员ID',escape(r.admin_code))}${field('报销月份',r.batch)}${field('报销类型',escape(category(r.category)))}${rule?.note ? field('材料说明',escape(rule.note),true) : ''}${field('报销金额',money(r.amount_cents))}${field('是否超过200元',r.over200?'是':'否')}${field('报销用途',escape(r.purpose),true)}${field('其他信息',escape(r.other_info||'—'),true)}${field('审核状态',pill(r.status,statuses[r.status]))}${field('报销状态',pill(r.paid?'paid':'',r.paid?'已报销':'未报销'))}${field('提交时间',escape(r.created_at))}${field('报销登记时间',escape(r.paid_at||'—'))}${r.review_note ? field('审核意见',escape(r.review_note),true):''}</div>
    <section><h3>报销材料（${r.attachments.length}份）</h3>${materials}</section><section class="review-box"><h3>材料审核</h3>${review}</section><section class="review-box"><h3>报销登记</h3>${paidControl}</section>`;
  if (!$('record-dialog').open) $('record-dialog').showModal();
}

$('close-record').onclick = () => $('record-dialog').close();
$('detail-body').onclick = async event => {
  const button = event.target.closest('button');
  if (!button || !state.detail) return;
  const row = state.detail;
  if (button.dataset.file) return previewFile(row.attachments.find(f => f.id === button.dataset.file));
  let action, data;
  if (button.dataset.review) {
    action = 'review'; data = {status:button.dataset.review, note:$('review-note').value.trim()};
    if (data.status === 'returned' && !data.note) return toast('请填写退回原因', true);
  } else if (button.dataset.paid != null) { action = 'paid'; data = {paid:button.dataset.paid === '1'}; }
  else return;
  button.disabled = true;
  try {
    await api(`/api/admin/records/${row.id}/${action}`, {method:'PATCH', body:JSON.stringify({...data,revision:row.revision})});
    await loadRecords();
    if (state.records.some(r => r.id === row.id)) openRecord(row.id); else $('record-dialog').close();
    toast(action==='paid'?'报销状态已更新':'审核结果已同步至用户端');
  } catch (error) { toast(error.message,true); button.disabled = false; }
};

async function previewFile(file) {
  if (!file) return;
  const recordId = state.detail?.id;
  try {
    const blob = await api('/api/files/' + file.id, {}, true);
    if (state.detail?.id !== recordId || !$('record-dialog').open) return;
    if (state.preview) URL.revokeObjectURL(state.preview.url);
    state.preview = {url:URL.createObjectURL(blob),file};
    $('preview-title').textContent = state.meta.materials[file.kind];
    $('preview-body').replaceChildren();
    const element = document.createElement(file.mime === 'application/pdf' ? 'iframe' : 'img');
    element.src = state.preview.url;
    element.title = file.name;
    if (element.tagName === 'IMG') element.alt = file.name;
    $('preview-body').append(element);
    $('preview-dialog').showModal();
  } catch (error) { toast(error.message,true); }
}
function downloadBlob(url, name) { const a = document.createElement('a'); a.href=url; a.download=name; a.click(); }
$('close-preview').onclick = () => $('preview-dialog').close();
$('preview-dialog').addEventListener('close', () => { if (state.preview) { URL.revokeObjectURL(state.preview.url); state.preview=null; } });
$('download-preview').onclick = () => { if (state.preview) { const f=state.preview.file; downloadBlob(state.preview.url, f.name.endsWith(f.extension)?f.name:f.name+f.extension); } };
$('export').onclick = async () => {
  const button = $('export'); button.disabled=true; button.textContent='正在打包…';
  state.exporting=true;
  try {
    const blob = await api('/api/admin/export?' + state.query, {}, true);
    const url = URL.createObjectURL(blob);
    downloadBlob(url, `报销材料_${$('batch-filter').value || '全部月份'}.zip`);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast('报销材料已导出');
  } catch (error) { toast(error.message,true); }
  finally { state.exporting=false; button.disabled=!state.records.length; button.textContent='↓　导出当前结果'; }
};

function pollRecords() {
  if (state.token && state.meta && !document.hidden && !$('dashboard').hidden && !$('records-page').hidden) loadRecords(true);
}
setInterval(pollRecords, 5000);
document.addEventListener('visibilitychange', pollRecords);

if (state.token) initialize();
