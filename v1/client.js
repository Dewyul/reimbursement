function secureClient(send,config,offline) {
  let me;
  const files=new Map(), records=new Map();
  const post=(path,body)=>send(path,{method:'POST',body});
  const loginId=async id=>(config.live?'V1-':'TEST-')+await Vault.hash('student/'+id.trim().toLowerCase());
  const proof=code=>Vault.hash('recover/'+code);
  const check=(ok,msg='数据校验失败，请重新登录')=>{if(!ok)throw Error(msg)};
  const types={'application/pdf':'.pdf','image/png':'.png','image/jpeg':'.jpg','image/webp':'.webp','image/gif':'.gif'};
  function publicFile(id,f) {
    check(Object.hasOwn(types,f.mime),'不支持的附件类型');
    return {id,kind:f.kind,name:f.name,mime:f.mime,size:f.size,extension:types[f.mime]};
  }
  async function profile(d) {
    const student_id=d.student_id.trim(), name=d.name.trim();
    if(config.live) check(name&&name.length<=40&&/^[A-Za-z0-9_-]{1,40}$/.test(student_id),'请填写姓名和有效学号');
    else check(name.startsWith('测试')&&/^TEST-[\w-]{1,30}$/i.test(student_id),'仅限测试姓名和 TEST- 开头的学号');
    return {student_id:await loginId(student_id),name:JSON.stringify(await Vault.pack({student_id,name},[me.pub],'profile'))};
  }
  async function decode(result) {
    if(result.profile){
      const p=await Vault.unpack(me,JSON.parse(result.profile.name),'profile');
      check(await loginId(p.student_id)===result.profile.student_id);
      Object.assign(result.profile,{name:p.name,student_id:p.student_id});
    }
    return result;
  }
  async function recover(role,login,password,code) {
    const req={role,login,proof:await proof(code)};
    const {vault}=await post('/api/auth/backup',req);
    const identity=await Vault.restore(vault.backup,code);
    await Vault.unlock(identity);
    check(identity.pub===vault.locked.pub);
    vault.locked=await Vault.lock(identity,password);
    const next=crypto.randomUUID().replaceAll('-','');
    if(role==='user')vault.backup=await Vault.lock(identity,next);
    await post('/api/auth/restore',{...req,vault,next:await proof(next),password:await Vault.proof(role==='owner'?'admin':'user',login,password)});
    return next;
  }
  async function process(path,options={},binary=false) {
    let d=typeof options.body==='string'?JSON.parse(options.body):options.body;
    const method=options.method||'GET';
    if(path==='/api/logout'){
      me=null; files.clear(); records.clear();
      return send(path,options);
    }
    if(path==='/api/admin/login'||path.startsWith('/api/auth/web-')){
      const admin=path==='/api/admin/login',login=admin?d.username.trim():await loginId(d.student_id);
      const password=await Vault.proof(admin?'admin':'user',login,d.password);
      if(path.endsWith('register')){
        const a=await Vault.account(d.password);
        me=await Vault.unlock(a.identity);
        const result=await post(path,{...await profile(d),admin_code:d.admin_code,password,vault:a.vault,proof:await proof(a.code)});
        result.recovery_code=a.code;
        return decode(result);
      }
      let code;
      if(!admin&&path.endsWith('recover'))code=await recover('user',login,d.password,d.recovery_code.trim());
      const result=await post(admin?path:'/api/auth/web-login',admin?{username:login,password}:{student_id:login,password});
      me=await Vault.unlock(await Vault.restore(result.vault.locked,d.password));
      if(admin&&result.admin.is_owner){
        check(me.pub===config.owner);
        me.directory=result.vault.directory;
      }
      delete result.vault;
      result.recovery_code=code;
      return decode(result);
    }
    if(path==='/api/admin/accounts'){
      check(d.password.length>=12,'密码至少12位');
      const a=await Vault.account(d.password,config.recovery);
      const binding_code=Array.from(crypto.getRandomValues(new Uint8Array(8)),n=>'23456789ABCDEFGHJKLMNPQRSTUVWXYZ'[n%32]).join('');
      a.vault.cert=await Vault.certify(me,me.directory,d.username+'/'+binding_code,a.identity.pub);
      return post(path,{binding_code,username:d.username,display_name:d.display_name,vault:a.vault,password:await Vault.proof('admin',d.username,d.password)});
    }
    if(path.startsWith('/api/admin/accounts/')){
      const body={display_name:d.display_name};
      if(d.password){
        check(d.password.length>=12,'密码至少12位');
        const key=await offline();
        const {vault,username}=await send('/api/admin/backup/'+path.split('/').pop());
        const identity=await Vault.unpack(key,vault.backup,'admin-backup/'+vault.locked.pub);
        await Vault.unlock(identity);
        check(identity.pub===vault.locked.pub);
        body.locked=await Vault.lock(identity,d.password);
        body.password=await Vault.proof('admin',username,d.password);
      }
      return send(path,{method,body});
    }
    if(path==='/api/profile'){
      const body=await profile(d);
      const {profile:old}=await send('/api/me');
      if(old.student_id!==body.student_id){
        check(d.current_password,'修改学号需输入当前登录密码');
        body.current=await Vault.proof('user',old.student_id,d.current_password);
        body.replacement=await Vault.proof('user',body.student_id,d.current_password);
      }
      return decode(await send(path,{method,body}));
    }
    if(path==='/api/uploads'){
      const kind=d.get('kind'),file=d.get('file');
      check(Object.hasOwn(types,file.type)&&file.size>0&&file.size<=20971520,'请上传20MB以内的图片或PDF');
      const {secret,cipher}=await Vault.file(file,kind);
      const data=new FormData();
      data.append('kind',kind);
      data.append('file',new Blob([cipher],{type:'application/octet-stream'}),'encrypted.bin');
      const {file:{id}}=await post(path,data);
      files.set(id,secret);
      return {file:publicFile(id,secret)};
    }
    if(path.startsWith('/api/files/')){
      const secret=files.get(path.split('/').pop());
      check(secret,'请先打开记录');
      return Vault.readFile(secret,await send(path,{},true));
    }
    if(path.startsWith('/api/records')&&['POST','PUT'].includes(method)){
      const old=method==='PUT'?records.get(path.split('/').pop()):null;
      const code=old?.admin_code||d.admin_code,batch=old?.batch||d.batch;
      const {admin}=await send('/api/binding-preview?code='+encodeURIComponent(code));
      const isOwner=config.ownerDigest?await Vault.hash(code)===config.ownerDigest:code===config.ownerCode;
      check(admin.binding_code===code&&(isOwner?admin.pub===config.owner:await Vault.verify(config.pin,admin)),'老师的公钥签名无效，已停止提交');
      const {profile:p}=await decode(await send('/api/me'));
      async function item(i){
        const {attachment_ids,over200,category,purpose,other_info}=i;
        const amount_cents=Math.round(Number(i.amount)*100);
        check(Number.isSafeInteger(amount_cents)&&amount_cents>0&&(amount_cents>20000)===over200,'金额区间不符');
        const manifest=attachment_ids.map(id=>{check(files.has(id));return {id,...files.get(id)}});
        const payload={name:p.name,student_id:p.student_id,amount_cents,purpose,other_info,manifest,admin_code:code,batch,category,student:me.pub,teacher:admin.pub};
        const sealed=JSON.stringify(await Vault.pack(payload,[me.pub,admin.pub,config.owner],'record'));
        return {sealed,category,over200,attachment_ids};
      }
      const body=old?{...await item(d),revision:d.revision}:{batch,admin_code:code,items:await Promise.all(d.items.map(item))};
      return send(path,{method,body});
    }
    if(path.endsWith('/review')){
      const r=records.get(path.split('/').at(-2));
      check(r);
      const note=d.note?.trim();
      const encrypted=note?JSON.stringify(await Vault.pack(note,r.keys,'review/'+r.id)):'';
      return send(path,{method,body:{status:d.status,revision:d.revision,note:encrypted}});
    }
    if(path.startsWith('/api/admin/export?'))return exportCloudRecords(path.split('?')[1],process,state.meta);
    if(method==='GET'&&/^\/api\/(admin\/)?records/.test(path)){
      const [route,q]=path.split('?'), params=new URLSearchParams(q);
      const search=params.get('search'); params.delete('search');
      const result=await send(route+(params.size?'?'+params:''));
      for(const r of result.records||[result.record]){
        const payload=await Vault.unpack(me,JSON.parse(r.sealed),'record');
        const {name,student_id,purpose,other_info,amount_cents,manifest,teacher,student}=payload;
        check(payload.admin_code===r.admin_code&&payload.batch===r.batch&&payload.category===r.category);
        check(Number.isSafeInteger(amount_cents)&&amount_cents>0&&(amount_cents>20000)===r.over200,'加密金额与申报区间不一致');
        check(manifest.length===r.attachments.length);
        r.attachments=r.attachments.map(f=>{
          const entry=manifest.find(v=>v.id===f.id&&v.kind===f.kind);
          check(entry);
          files.set(f.id,entry);
          return publicFile(f.id,entry);
        });
        Object.assign(r,{name,student_id,purpose,other_info,amount_cents});
        if(r.review_note)r.review_note=await Vault.unpack(me,JSON.parse(r.review_note),'review/'+r.id);
        records.set(r.id,{id:r.id,admin_code:r.admin_code,batch:r.batch,keys:[teacher,student,config.owner]});
      }
      if(search)result.records=result.records.filter(r=>[r.name,r.student_id,r.purpose,r.other_info].some(v=>v?.includes(search)));
      return result;
    }
    return decode(await send(path,{...options,body:d},binary));
  }
  process.ownerReset=async(password)=>{
    check(password.length>=12,'新密码至少12位');
    const key=await offline();
    await recover('owner','admin',password,key.code);
  };
  return process;
}
