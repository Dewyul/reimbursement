const $ = id => document.getElementById(id);
const currency = cents => '¥' + (cents / 100).toFixed(2);
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[char]));
const statuses = {pending:'待审核', approved:'审核通过', returned:'退回补充'};
const hints = {order:'截图须明确显示购买的商品或实际消费明细。',seat_order:'截图必须清楚显示舱位信息。',payment:'截图须清楚显示对应交易及金额。',waybill:'提供运单及费用明细。',support:'可以补充说明、订单或其他凭证。'};
const state = {
  token: sessionStorage.getItem('cloud-test-user-token') || '', profile:null, meta:null,
  records:[], notices:[], unread:0, page:'home', drafts:[], targetAdmin:null,
  batch:'', editing:null, busy:false, preview:null, confirmResolve:null, nextKey:0
};
let toastTimer;

function toast(message, bad = false) {
  $('toast').textContent = message;
  $('toast').classList.toggle('bad',bad);
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').hidden = true, 4200);
}

async function api(path, options = {}, binary = false) {
  const headers = {...options.headers};
  if (state.token) headers.Authorization = 'Bearer ' + state.token;
  let body = options.body;
  if (body && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const response = await fetch(CLOUD_API_BASE + path,{...options,headers,body,cache:'no-store'});
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    if (response.status === 401 && !path.startsWith('/api/auth/')) showAuth('login');
    const error = new Error(data.error || '操作失败，请稍后重试');
    error.status = response.status;
    throw error;
  }
  return binary ? response.blob() : response.json();
}

function showAuth(mode = 'login') {
  state.token = '';
  state.profile = null;
  state.meta = null;
  state.records = [];
  state.notices = [];
  state.drafts = [];
  state.editing = null;
  state.targetAdmin = null;
  state.busy = false;
  sessionStorage.removeItem('cloud-test-user-token');
  $('workspace').hidden = true;
  $('auth').hidden = false;
  for (const dialog of document.querySelectorAll('dialog[open]')) dialog.close();
  authMode(mode);
}

function authMode(mode) {
  for (const name of ['login','register','recover']) $(name+'-form').hidden = name !== mode;
  document.querySelectorAll('.auth-tabs button').forEach(button => button.classList.toggle('active',button.dataset.auth===mode));
  $('auth-title').textContent = {login:'登录报销工作台',register:'注册报销账号',recover:'找回登录密码'}[mode];
  $('auth-description').textContent = {login:'填写学号和密码，查看或提交你的报销记录。',register:'请填写测试姓名、TEST- 开头的虚构学号和测试管理员ID。',recover:'使用注册时保存的恢复码重置密码。'}[mode];
  $('auth-error').hidden = true;
}

function confirmAdmin(admin) {
  $('confirm-admin-name').textContent = admin.display_name;
  $('confirm-admin-id').textContent = '管理员ID ' + admin.binding_code;
  $('confirm-dialog').showModal();
  return new Promise(resolve => {state.confirmResolve = resolve;});
}
$('confirm-binding').onclick = () => {
  const resolve = state.confirmResolve;
  state.confirmResolve = null;
  $('confirm-dialog').close();
  if (resolve) resolve(true);
};
$('cancel-confirm').onclick = () => $('confirm-dialog').close();
$('confirm-dialog').addEventListener('close', () => {
  if (state.confirmResolve) {state.confirmResolve(false); state.confirmResolve=null;}
});

function presentRecovery(code) {
  if (!code) return;
  $('recovery-code').value = code;
  $('recovery-dialog').showModal();
}
$('copy-recovery').onclick = async () => {
  try {await navigator.clipboard.writeText($('recovery-code').value);toast('恢复码已复制');}
  catch {$('recovery-code').select();toast('请选择并复制恢复码');}
};
$('recovery-dialog').addEventListener('close',()=>$('recovery-code').value='');

async function authSubmit(event, mode) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = event.submitter;
  const data = Object.fromEntries(new FormData(form));
  button.disabled = true;
  $('auth-error').hidden = true;
  try {
    if (mode==='register') {
      if (data.password!==data.confirm) throw new Error('两次输入的密码不一致');
      data.admin_code = data.admin_code.trim().toUpperCase();
      const {admin} = await api('/api/auth/admin-preview?code='+encodeURIComponent(data.admin_code));
      if (!await confirmAdmin(admin)) return;
      delete data.confirm;
    }
    const result = await api('/api/auth/web-'+mode,{method:'POST',body:data});
    state.token = result.token;
    sessionStorage.setItem('cloud-test-user-token',state.token);
    form.reset();
    await initialize();
    if (result.recovery_code && state.token) presentRecovery(result.recovery_code);
  } catch (error) {
    $('auth-error').textContent=error.message;
    $('auth-error').hidden=false;
  } finally { button.disabled=false; }
}
for (const mode of ['login','register','recover']) $(mode+'-form').onsubmit=event=>authSubmit(event,mode);
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if (!button) return;
  if (button.dataset.auth) authMode(button.dataset.auth);
  if (button.dataset.close) $(button.dataset.close).close();
  if (button.dataset.page) showPage(button.dataset.page);
});

async function initialize() {
  try {
    await refreshAll();
    $('auth').hidden=true;
    $('workspace').hidden=false;
    showPage('home');
  } catch(error) {
    if (state.token) toast(error.message,true);
    else showAuth('login');
  }
}

async function refreshAll() {
  const token = state.token;
  const [me,meta,records,notices] = await Promise.all([api('/api/me'),api('/api/meta'),api('/api/records'),api('/api/notices')]);
  if (!token || token!==state.token) return;
  state.profile=me.profile;
  state.meta=meta;
  state.records=records.records;
  state.notices=notices.notices;
  state.unread=me.unread;
  renderHome();
  renderHistory();
  renderNotices();
  if (state.page!=='profile') renderProfile();
}

function categoryLabel(id) {return state.meta.categories.find(c=>c.id===id)?.label||id;}
function pill(status,label) {return `<span class="pill ${status}">${escape(label)}</span>`;}

function renderHome() {
  const profile=state.profile;
  $('account-name').textContent=profile.name+' · '+profile.student_id;
  $('greeting').textContent=profile.name+'，你好';
  const current=state.meta.batches.find(b=>b.is_open);
  $('home-batch').textContent=current?.month||'暂无开放月份';
  $('home-admin').textContent=profile.admin?`${profile.admin.display_name}（${profile.admin.binding_code}）`:'请先绑定管理员';
  const total=state.records.reduce((sum,r)=>sum+r.amount_cents,0);
  const pending=state.records.filter(r=>r.status==='pending').length;
  const paid=state.records.filter(r=>r.paid).reduce((sum,r)=>sum+r.amount_cents,0);
  $('home-metrics').innerHTML=[['累计金额',currency(total)],['待审核',pending+' 笔'],['已报销',currency(paid)]].map(([label,value])=>`<div class="metric"><span class="muted">${label}</span><strong>${value}</strong></div>`).join('');
  $('rules').innerHTML=state.meta.categories.map(c=>`<div class="rules-item"><strong>${escape(c.label)}</strong><p>${escape(c.required.map(k=>state.meta.materials[k]).join(' + '))}</p>${c.extra.length?`<p class="extra">超过200元另需${escape(c.extra.map(k=>state.meta.materials[k]).join('、'))}</p>`:''}${c.note?`<p>${escape(c.note)}</p>`:''}</div>`).join('');
  updateBadge();
}

function updateBadge() {
  $('badge').hidden=!state.unread;
  $('badge').textContent=String(Math.min(state.unread,99));
}

function showPage(name) {
  if (!state.token || !state.profile || !state.meta) return;
  if (name==='apply' && !state.drafts.length) startApply();
  if (name==='profile') renderProfile();
  if (name==='history') renderHistory();
  if (name==='notices') renderNotices();
  state.page=name;
  for (const page of document.querySelectorAll('.page')) page.hidden=page.id!=='page-'+name;
  document.querySelectorAll('.navigation button').forEach(button=>button.classList.toggle('active',button.dataset.page===name));
  window.scrollTo({top:0,behavior:'instant'});
}

$('refresh').onclick=()=>refreshAll().then(()=>toast('已刷新')).catch(error=>toast(error.message,true));
$('logout').onclick=async()=>{try{await api('/api/logout',{method:'POST'});}catch{}showAuth();};

function blankDraft() {
  return {key:++state.nextKey,category:'',amount:'',purpose:'',other_info:'',overChoice:'',files:{}};
}

function startApply(record=null) {
  if (state.drafts.length && record && !window.confirm('当前还有未提交的报销，是否打开此历史记录进行修改？')) return false;
  state.editing=record;
  state.targetAdmin=record?{display_name:record.admin_name,binding_code:record.admin_code}:state.meta.admin;
  const batches=record?[{month:record.batch}]:state.meta.batches.filter(b=>b.is_open);
  state.batch=record?record.batch:(batches[0]?.month||'');
  if (record) {
    const files={};
    record.attachments.forEach(file=>(files[file.kind]||=[]).push(file));
    state.drafts=[{...blankDraft(),category:record.category,amount:(record.amount_cents/100).toFixed(2),purpose:record.purpose,other_info:record.other_info||'',overChoice:record.over200?'yes':'no',files}];
  } else state.drafts=[blankDraft()];
  $('apply-title').textContent=record?'修改报销信息':'填写报销信息';
  $('apply-description').textContent=record?'修改信息并补充所需材料，重新提交审核。':'请按单笔交易分别填写，可一次提交多笔。';
  $('apply-person').textContent=state.profile.name;
  $('apply-student').textContent='学号 '+state.profile.student_id;
  $('apply-admin').textContent=state.targetAdmin?.display_name||'尚未绑定管理员';
  $('apply-admin-code').textContent=state.targetAdmin?'ID '+state.targetAdmin.binding_code:'';
  $('change-admin').hidden=!!record;
  $('apply-batch').innerHTML=batches.length?batches.map(b=>`<option value="${escape(b.month)}">${escape(b.month)}</option>`).join(''):'<option value="">暂无开放批次</option>';
  $('apply-batch').value=state.batch;
  $('apply-batch').disabled=!!record||!batches.length;
  $('apply-review-note').textContent=record?.review_note?'审核意见：'+record.review_note:'';
  $('apply-review-note').hidden=!record?.review_note;
  $('add-draft').hidden=!!record;
  $('submit-records').textContent=record?'重新提交':'提交审核';
  renderDrafts();
  return true;
}

function draftMaterials(draft) {
  const rule=state.meta.categories.find(c=>c.id===draft.category);
  if (!rule) return [];
  const required=[...rule.required,...(draft.overChoice==='yes'?rule.extra:[])];
  return [...required,...(rule.optional||[])].map(kind=>({kind,label:state.meta.materials[kind],required:required.includes(kind),files:draft.files[kind]||[]}));
}

function mismatch(draft) {return !!draft.overChoice && draft.amount!=='' && Number.isFinite(Number(draft.amount)) && (Number(draft.amount)>200)!==(draft.overChoice==='yes');}

function renderDrafts() {
  $('drafts').innerHTML=state.drafts.map((draft,index)=>{
    const rule=state.meta.categories.find(c=>c.id===draft.category);
    const materials=draftMaterials(draft);
    const renderMaterial=material=>`<div class="material"><div class="row"><h3>${escape(material.label)} ${material.required?'<span class="required">*</span>':''}</h3><span class="muted">${material.files.length} 份 · ${material.required?'必传':'选传'}</span></div>${hints[material.kind]?`<p class="muted">${escape(hints[material.kind])}</p>`:''}<div class="file-list">${material.files.map(file=>`<div class="file-row"><span class="file-name">${escape(file.name)}</span><button type="button" class="text-button" data-preview="${file.id}">预览</button><button type="button" class="text-button" data-remove-file="${file.id}" data-kind="${material.kind}">删除</button></div>`).join('')}</div><label class="upload-control">＋ 选择图片或 PDF<input type="file" data-upload-kind="${material.kind}" accept="image/jpeg,image/png,image/gif,image/webp,.pdf,application/pdf" multiple ${material.files.length>=8?'disabled':''}></label><p class="muted">单个文件最多20MB，每类最多8份。</p></div>`;
    return `<article class="card draft-card" data-key="${draft.key}"><div class="row"><h2>第 ${index+1} 笔报销</h2>${state.drafts.length>1?'<button type="button" class="text-button" data-remove-draft="1">移除</button>':''}</div><div class="field-grid">
      <label class="wide"><span>报销类型 <span class="required">*</span></span><select data-field="category"><option value="">请选择报销类型</option>${state.meta.categories.map(c=>`<option value="${c.id}" ${c.id===draft.category?'selected':''}>${escape(c.label)}</option>`).join('')}</select>${rule?.note?`<span class="muted">${escape(rule.note)}</span>`:''}</label>
      <label><span>报销金额（元） <span class="required">*</span></span><input data-field="amount" inputmode="decimal" value="${escape(draft.amount)}" placeholder="0.00"></label>
      <div><p class="muted">是否超过200元 <span class="required">*</span></p><div class="choice-row">${[['yes','是（大于200元）'],['no','否（含200元）']].map(([value,label])=>`<label class="choice ${draft.overChoice===value?'selected':''}"><input type="radio" name="over-${draft.key}" data-field="overChoice" value="${value}" ${draft.overChoice===value?'checked':''}>${label}</label>`).join('')}</div><p class="field-error" data-mismatch ${mismatch(draft)?'':'hidden'}>选项与本笔金额不一致。</p></div>
      <label class="wide"><span>报销用途 <span class="required">*</span></span><textarea maxlength="500" data-field="purpose" placeholder="填写本笔报销的具体用途">${escape(draft.purpose)}</textarea></label>
      <label class="wide"><span>其他信息 ${draft.category==='other'?'<span class="required">*（必填）</span>':'（选填）'}</span><textarea maxlength="500" data-field="other_info" placeholder="${draft.category==='other'?'说明具体报销事项':'可填写补充说明'}">${escape(draft.other_info)}</textarea></label></div><hr><h3>上传报销材料</h3><div class="materials">${materials.length?materials.map(renderMaterial).join(''):'<p class="muted">请选择报销类型，查看所需材料。</p>'}</div></article>`;
  }).join('');
  updateTotal();
  setApplyBusy(state.busy);
}

function updateTotal() {
  const cents=state.drafts.reduce((sum,d)=>sum+(Number.isFinite(Number(d.amount))?Math.round(Number(d.amount)*100):0),0);
  $('total-count').textContent=`${state.drafts.length} 笔报销合计`;
  $('total-amount').textContent=currency(cents);
}

function setApplyBusy(busy) {
  state.busy=busy;
  for (const element of $('drafts').querySelectorAll('button,input,select,textarea')) {
    const draft=state.drafts.find(d=>d.key===Number(element.closest('[data-key]')?.dataset.key));
    element.disabled=busy||!!(element.dataset.uploadKind && (draft?.files[element.dataset.uploadKind]||[]).length>=8);
  }
  $('add-draft').disabled=busy||state.drafts.length>=30;
  $('submit-records').disabled=busy||!state.batch||!state.targetAdmin;
  $('apply-batch').disabled=busy||!!state.editing||!state.batch;
}

$('apply-batch').onchange=event=>{state.batch=event.target.value;setApplyBusy(false);};
$('add-draft').onclick=()=>{if (!state.busy&&state.drafts.length<30){state.drafts.push(blankDraft());renderDrafts();}};
$('drafts').addEventListener('input',event=>{
  const field=event.target.dataset.field;
  if (!['amount','purpose','other_info'].includes(field)) return;
  const card=event.target.closest('[data-key]');
  const draft=state.drafts.find(d=>d.key===Number(card.dataset.key));
  draft[field]=event.target.value;
  if (field==='amount') {card.querySelector('[data-mismatch]').hidden=!mismatch(draft);updateTotal();}
});
$('drafts').addEventListener('change',async event=>{
  const card=event.target.closest('[data-key]');
  if (!card || state.busy) return;
  const draft=state.drafts.find(d=>d.key===Number(card.dataset.key));
  const field=event.target.dataset.field;
  if (field==='category'||field==='overChoice') {draft[field]=event.target.value;renderDrafts();return;}
  const kind=event.target.dataset.uploadKind;
  if (!kind) return;
  const files=Array.from(event.target.files||[]);
  if (!files.length) return;
  const existing=draft.files[kind]||[];
  if (files.length+existing.length>8) {event.target.value='';return toast('每类材料最多8份',true);}
  if (files.some(file=>file.size>20*1024*1024)) {event.target.value='';return toast('单个材料不得超过20MB',true);}
  setApplyBusy(true);
  $('submit-records').textContent='正在上传…';
  try {
    for (const file of files) {
      const data=new FormData();data.append('kind',kind);data.append('name',file.name);data.append('file',file);
      const result=await api('/api/uploads',{method:'POST',body:data});
      (draft.files[kind]||=[]).push(result.file);
    }
    toast('材料已上传');
  } catch(error){toast(error.message,true);}
  finally {state.busy=false;renderDrafts();$('submit-records').textContent=state.editing?'重新提交':'提交审核';}
});
$('drafts').onclick=event=>{
  const button=event.target.closest('button');
  if (!button||state.busy) return;
  const draft=state.drafts.find(d=>d.key===Number(button.closest('[data-key]').dataset.key));
  if (button.dataset.removeDraft && state.drafts.length>1) {state.drafts=state.drafts.filter(d=>d!==draft);renderDrafts();}
  if (button.dataset.removeFile) {draft.files[button.dataset.kind]=draft.files[button.dataset.kind].filter(f=>f.id!==button.dataset.removeFile);renderDrafts();}
  if (button.dataset.preview) {const file=Object.values(draft.files).flat().find(f=>f.id===button.dataset.preview);previewFile(file);}
};

function itemPayload(draft,index) {
  const fail=message=>{throw new Error(`第${index+1}笔：${message}`);};
  if(!draft.category) fail('请选择报销类型');
  if(!/^\d+(\.\d{1,2})?$/.test(draft.amount)||Number(draft.amount)<=0) fail('请输入有效金额（最多两位小数）');
  if(!draft.purpose.trim()) fail('请填写报销用途');
  if(draft.category==='other'&&!draft.other_info.trim()) fail('请填写其他信息');
  if(!draft.overChoice) fail('请选择是否超过200元');
  if(mismatch(draft)) fail('金额与是否超过200元的选项不一致');
  const materials=draftMaterials(draft);
  for(const material of materials) if(material.required&&!material.files.length) fail('请上传'+material.label);
  return {category:draft.category,amount:draft.amount,purpose:draft.purpose,other_info:draft.other_info,over200:draft.overChoice==='yes',attachment_ids:materials.flatMap(m=>m.files.map(f=>f.id))};
}

$('apply-form').onsubmit=async event=>{
  event.preventDefault();
  if(state.busy||!state.batch||!state.targetAdmin) return;
  let items;
  try{items=state.drafts.map(itemPayload);}catch(error){return toast(error.message,true);}
  setApplyBusy(true);$('submit-records').textContent='正在提交…';
  try{
    if(state.editing) await api('/api/records/'+state.editing.id,{method:'PUT',body:{...items[0],revision:state.editing.revision}});
    else await api('/api/records',{method:'POST',body:{batch:state.batch,admin_code:state.targetAdmin.binding_code,items}});
    state.drafts=[];state.editing=null;
    await refreshAll();showPage('history');toast('报销已提交审核');
  }catch(error){toast(error.message,true);}
  finally{state.busy=false;setApplyBusy(false);$('submit-records').textContent=state.editing?'重新提交':'提交审核';}
};

function renderHistory() {
  const month=$('filter-month').value, admin=$('filter-admin').value, status=$('filter-status').value;
  const months=[...new Set(state.records.map(r=>r.batch))].sort().reverse();
  const admins=[...new Map(state.records.map(r=>[r.admin_code,r.admin_name])).entries()];
  $('filter-month').innerHTML='<option value="">全部月份</option>'+months.map(m=>`<option value="${escape(m)}">${escape(m)}</option>`).join('');
  $('filter-admin').innerHTML='<option value="">全部管理员</option>'+admins.map(([code,name])=>`<option value="${escape(code)}">${escape(name)}（${escape(code)}）</option>`).join('');
  $('filter-month').value=months.includes(month)?month:'';
  $('filter-admin').value=admins.some(([code])=>code===admin)?admin:'';
  $('filter-status').value=status;
  const records=state.records.filter(r=>(!$('filter-month').value||r.batch===$('filter-month').value)&&(!$('filter-admin').value||r.admin_code===$('filter-admin').value)&&(!status||(status==='paid'?r.paid:status==='unpaid'?!r.paid:r.status===status)));
  $('history-list').innerHTML=records.length?records.map(r=>`<button class="record-card" data-record="${r.id}"><div class="row"><div><strong>${escape(categoryLabel(r.category))}</strong><p class="muted">${escape(r.batch)} · ${escape(r.created_at)}</p></div><strong class="record-money">${currency(r.amount_cents)}</strong></div><p class="record-admin">归属：${escape(r.admin_name)}（${escape(r.admin_code)}）</p><p>${escape(r.purpose)}</p><div class="pills">${pill(r.status,statuses[r.status])}${pill(r.paid?'paid':'',r.paid?'已报销':'未报销')}</div>${r.status==='returned'?`<p class="field-error">审核意见：${escape(r.review_note)}</p>`:''}</button>`).join(''):'<div class="empty">暂无符合条件的报销记录。<br>提交后可以在这里查看进度。</div>';
}
for(const id of ['filter-month','filter-admin','filter-status']) $(id).onchange=renderHistory;
$('history-list').onclick=event=>{const button=event.target.closest('[data-record]');if(button)openRecord(button.dataset.record);};

async function openRecord(id) {
  try {
    const {record}=await api('/api/records/'+id);
    const field=(label,value,wide=false)=>`<div class="detail-field ${wide?'wide':''}"><span>${label}</span>${value}</div>`;
    const rule=state.meta.categories.find(c=>c.id===record.category);
    const canEdit=record.status!=='approved'&&!record.paid;
    $('record-detail').innerHTML=`<div class="detail-grid">${field('报销金额',currency(record.amount_cents))}${field('报销类型',escape(categoryLabel(record.category)))}${field('报销月份',escape(record.batch))}${field('归属管理员',escape(record.admin_name))}${field('管理员ID',escape(record.admin_code))}${field('是否超过200元',record.over200?'是':'否')}${field('报销用途',escape(record.purpose),true)}${field('其他信息',escape(record.other_info||'—'),true)}${rule?.note?field('材料说明',escape(rule.note),true):''}${field('审核状态',pill(record.status,statuses[record.status]))}${field('报销状态',pill(record.paid?'paid':'',record.paid?'已报销':'未报销'))}${field('提交时间',escape(record.created_at))}${field('报销登记时间',escape(record.paid_at||'—'))}${record.review_note?field('审核意见',escape(record.review_note),true):''}</div><h3>已上传材料（${record.attachments.length}份）</h3>${record.attachments.map(file=>`<div class="file-row"><span class="file-name"><strong>${escape(state.meta.materials[file.kind])}</strong><br>${escape(file.name)}</span><button class="secondary" data-record-file="${file.id}">预览</button></div>`).join('')}${canEdit?`<button class="primary" id="edit-record">${record.status==='returned'?'补充材料并重新提交':'修改报销信息'}</button>`:''}<button class="secondary danger" id="delete-record">删除报销</button>`;
    $('record-detail').onclick=event=>{
      const button=event.target.closest('button');if(!button)return;
      if(button.dataset.recordFile) previewFile(record.attachments.find(f=>f.id===button.dataset.recordFile));
      if(button.id==='edit-record'&&startApply(record)){ $('record-dialog').close();showPage('apply'); }
      if(button.id==='delete-record') deleteRecord(record,button);
    };
    if (!$('record-dialog').open) $('record-dialog').showModal();
  }catch(error){toast(error.message,true);}
}

async function deleteRecord(record, button) {
  const warning=(record.paid?'此笔报销已登记为已报销。':'')+'确定删除此笔报销吗？报销信息、上传材料和相关提醒将被永久删除，管理端同步移除，无法恢复。';
  if (button.disabled || !window.confirm(warning)) return;
  const token=state.token;
  const editButton=$('edit-record');
  button.disabled=true;
  if(editButton)editButton.disabled=true;
  try {
    await api('/api/records/'+record.id+'?revision='+record.revision,{method:'DELETE'});
    if(token!==state.token)return;
    if(button.isConnected)$('record-dialog').close();
    state.records=state.records.filter(r=>r.id!==record.id);
    state.notices=state.notices.filter(n=>n.record_id!==record.id);
    state.unread=state.notices.filter(n=>!n.is_read).length;
    if(state.editing?.id===record.id){state.editing=null;state.drafts=[];}
    renderHome();renderHistory();renderNotices();
    toast('报销已删除');
    await refreshAll().catch(()=>{});
  }catch(error){
    toast(error.message,true);
    if(error.status===409 && button.isConnected && $('record-dialog').open) await openRecord(record.id);
  }finally{
    button.disabled=false;
    if(editButton)editButton.disabled=false;
  }
}

async function previewFile(file) {
  if(!file)return;
  try{
    const blob=await api('/api/files/'+file.id,{},true);
    if(state.preview)URL.revokeObjectURL(state.preview.url);
    const url=URL.createObjectURL(blob);state.preview={url,file};
    $('preview-title').textContent=state.meta.materials[file.kind]||file.name;
    const element=document.createElement(file.mime==='application/pdf'?'iframe':'img');element.src=url;element.title=file.name;
    if(element.tagName==='IMG')element.alt=file.name;
    $('preview-content').replaceChildren(element);$('preview-dialog').showModal();
  }catch(error){toast(error.message,true);}
}
$('preview-dialog').addEventListener('close',()=>{if(state.preview){URL.revokeObjectURL(state.preview.url);state.preview=null;}});
$('download-file').onclick=()=>{if(!state.preview)return;const link=document.createElement('a');link.href=state.preview.url;link.download=state.preview.file.name;link.click();};

function renderNotices() {
  $('notice-summary').textContent=state.unread+' 条未读提醒';
  $('read-all').disabled=!state.unread;
  $('notice-list').innerHTML=state.notices.length?state.notices.map(n=>`<button class="notice-card ${n.is_read?'':'unread'}" data-notice="${n.id}"><div class="row"><strong>${n.is_read?'':'<span class="dot"></span>'}${escape(n.title)}</strong><span class="muted">${n.is_read?'已读':'未读'}</span></div><p>${escape(n.body)}</p><p class="muted">${escape(n.created_at)}</p></button>`).join(''):'<div class="empty">暂无消息。<br>审核及报销状态更新后会提醒。</div>';
  updateBadge();
}
async function markRead(ids) {
  if (!ids.length)return;
  for(let i=0;i<ids.length;i+=500) await api('/api/notices/read',{method:'POST',body:{ids:ids.slice(i,i+500)}});
  const target=new Set(ids);state.notices=state.notices.map(n=>({...n,is_read:target.has(n.id)?1:n.is_read}));
  state.unread=state.notices.filter(n=>!n.is_read).length;renderNotices();
}
$('read-all').onclick=()=>markRead(state.notices.filter(n=>!n.is_read).map(n=>n.id)).catch(error=>toast(error.message,true));
$('notice-list').onclick=async event=>{
  const button=event.target.closest('[data-notice]');if(!button)return;
  const notice=state.notices.find(n=>n.id===button.dataset.notice);
  try{if(!notice.is_read)await markRead([notice.id]);await openRecord(notice.record_id);}catch(error){toast(error.message,true);}
};

function renderProfile() {
  if(!state.profile)return;
  $('profile-form').elements.name.value=state.profile.name;
  $('profile-form').elements.student_id.value=state.profile.student_id;
  $('profile-admin').textContent=state.profile.admin?.display_name||'尚未绑定管理员';
  $('profile-admin-code').textContent=state.profile.admin?'ID '+state.profile.admin.binding_code:'';
}
$('profile-form').onsubmit=async event=>{
  event.preventDefault();const button=event.submitter;button.disabled=true;
  try{const result=await api('/api/profile',{method:'PUT',body:Object.fromEntries(new FormData(event.currentTarget))});state.profile=result.profile;renderProfile();renderHome();toast('个人信息已保存');}
  catch(error){toast(error.message,true);}finally{button.disabled=false;}
};
$('bind-form').onsubmit=async event=>{
  event.preventDefault();const button=event.submitter;const form=event.currentTarget;const code=form.elements.admin_code.value.trim().toUpperCase();button.disabled=true;
  try{
    const {admin}=await api('/api/binding-preview?code='+encodeURIComponent(code));
    if(!await confirmAdmin(admin))return;
    const result=await api('/api/bind',{method:'POST',body:{code}});
    state.profile=result.profile;state.meta=await api('/api/meta');form.reset();
    if(!state.editing)state.drafts=[];
    renderProfile();renderHome();toast('管理员绑定已更新');
  }catch(error){toast(error.message,true);}finally{button.disabled=false;}
};

// Refresh only the data relevant to the active page, conserving tunnel traffic.
async function poll() {
  if (!state.token||document.hidden||!state.meta) return;
  try {
    const token=state.token;
    const me=await api('/api/me');
    if(token!==state.token)return;
    if(me.unread!==state.unread||state.page==='notices') {
      const data=await api('/api/notices');if(token!==state.token)return;state.notices=data.notices;
    }
    state.unread=me.unread;renderNotices();
    if(state.page==='history'||state.page==='home') {
      const data=await api('/api/records');if(token!==state.token)return;state.records=data.records;renderHistory();
      if(state.page==='home')renderHome();
    }
  } catch {}
}
setInterval(poll,60000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden)poll();});
if (state.token) initialize();
