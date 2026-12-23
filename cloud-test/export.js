// Run export in the authenticated administrator's browser, avoiding cloud worker memory limits.
async function exportCloudRecords(query, api, meta) {
  const {records}=await api('/api/admin/records?'+query);
  if (!records.length) throw new Error('当前筛选没有可导出的记录');
  const labels=new Map(meta.categories.map(c=>[c.id,c.label]));
  const status={pending:'待审核',approved:'审核通过',returned:'退回补充'};
  const zip=new JSZip();
  const rows=[['报销月份','姓名','学号','报销类型','报销金额（元）','报销用途','超过200元','审核状态','审核意见','报销状态','标记报销时间','提交时间','其他信息','管理员','管理员ID']];
  for (const r of records) rows.push([r.batch,r.name,r.student_id,labels.get(r.category),r.amount_cents/100,r.purpose,r.over200?'是':'否',status[r.status],r.review_note,r.paid?'已报销':'未报销',r.paid_at||'',r.created_at,r.other_info,r.admin_name,r.admin_code]);
  zip.file('报销汇总表.xlsx',await createCloudWorkbook(rows));

  const safe=value=>{
    let name=String(value||'').replace(/[<>:"/\\|?*\x00-\x1f]/g,'_').replace(/^[ .]+|[ .]+$/g,'').slice(0,80)||'未命名';
    if (/^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i.test(name)) name='_'+name;
    return name;
  };
  const key=(...parts)=>JSON.stringify(parts);
  const multipleAdmins=new Set(records.map(r=>r.admin_id)).size>1;
  const multipleMonths=new Set(records.map(r=>r.batch)).size>1;
  const names=new Map(), owners=new Map(), counters=new Map();
  for (const r of records) {
    const nameKey=key(r.admin_id,safe(r.name).toLowerCase());
    if (!names.has(nameKey)) names.set(nameKey,new Set());
    names.get(nameKey).add(r.user_id);
  }
  const ordered=[...records].sort((a,b)=>a.admin_code.localeCompare(b.admin_code)||a.batch.localeCompare(b.batch)||a.name.localeCompare(b.name)||a.student_id.localeCompare(b.student_id)||a.created_at.localeCompare(b.created_at)||a.id.localeCompare(b.id));
  for (const r of ordered) {
    let person=safe(r.name);
    if (names.get(key(r.admin_id,person.toLowerCase())).size>1) person+='_'+safe(r.student_id);
    const personKey=key(r.admin_id,r.batch,person.toLowerCase());
    if (owners.has(personKey)&&owners.get(personKey)!==r.user_id) person+='_'+r.user_id.slice(0,8);
    owners.set(key(r.admin_id,r.batch,person.toLowerCase()),r.user_id);
    const counterKey=key(r.admin_id,r.batch,person);
    const number=(counters.get(counterKey)||0)+1;
    counters.set(counterKey,number);
    let folder=`${person}/${String(number).padStart(2,'0')}_${safe(labels.get(r.category))}_${(r.amount_cents/100).toFixed(2)}元`;
    if (multipleMonths) folder=r.batch+'/'+folder;
    if (multipleAdmins) folder=`${safe(r.admin_name)}_${r.admin_code}/${folder}`;
    const counts={};
    for (const file of r.attachments) {
      counts[file.kind]=(counts[file.kind]||0)+1;
      const suffix=counts[file.kind]>1?'_'+counts[file.kind]:'';
      const blob=await api('/api/files/'+file.id,{},true);
      zip.file(`${folder}/${safe(meta.materials[file.kind])}${suffix}${file.extension}`,blob);
    }
  }
  return zip.generateAsync({type:'blob',compression:'STORE'});
}

async function createCloudWorkbook(rows) {
  const workbook=new JSZip();
  const xml=value=>String(value??'').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));
  const sheet=rows.map((row,i)=>`<row r="${i+1}">${row.map((value,j)=>{
    const ref=String.fromCharCode(65+j)+(i+1);
    return i>0&&j===4?`<c r="${ref}"><v>${Number(value)}</v></c>`:`<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
  }).join('')}</row>`).join('');
  workbook.file('[Content_Types].xml','<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>');
  workbook.file('_rels/.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>');
  workbook.file('xl/workbook.xml','<?xml version="1.0" encoding="UTF-8"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="报销汇总" sheetId="1" r:id="rId1"/></sheets></workbook>');
  workbook.file('xl/_rels/workbook.xml.rels','<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/></Relationships>');
  workbook.file('xl/worksheets/sheet1.xml',`<?xml version="1.0" encoding="UTF-8"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols><col min="1" max="15" width="18" customWidth="1"/></cols><sheetData>${sheet}</sheetData><autoFilter ref="A1:O${rows.length}"/></worksheet>`);
  return workbook.generateAsync({type:'uint8array',compression:'DEFLATE'});
}
