async function offlineKey(){
  const file=$('offline-file').files[0],pass=$('offline-pass').value;
  $('offline-file').value=''; $('offline-pass').value='';
  if(!file||!pass) throw Error('请选择离线恢复文件并输入独立口令');
  try {
    const data=JSON.parse(await file.text());
    const identity=await Vault.restore(data,pass);
    if(identity.pub!==SECURE.recovery) throw Error();
    const key=await Vault.unlock(identity);
    key.code=await Vault.hash('owner/'+identity.priv);
    return key;
  } catch {throw Error('恢复文件或口令不正确，账号未修改')}
}
async function wire(path,options={},binary=false){
  const headers={};
  if(state.token) headers.Authorization='Bearer '+state.token;
  let body=options.body;
  if(body&&!(body instanceof FormData)){
    headers['Content-Type']='application/json';
    body=JSON.stringify(body);
  }
  const response=await fetch(CLOUD_API_BASE+path,{method:options.method,headers,body,cache:'no-store'});
  if(!response.ok){
    if(response.status===401&&state.token)location.reload();
    const data=await response.json().catch(()=>({}));
    throw Error(data.error||'请求失败');
  }
  return binary?response.blob():response.json();
}
const api=secureClient(wire,SECURE,offlineKey);
document.addEventListener('DOMContentLoaded',()=>{
  if(!$('reset-owner'))return;
  const fields=$('offline-fields');
  $('account-dialog').addEventListener('close',()=>{
    $('offline-file').value=''; $('offline-pass').value='';
    $('owner-recovery').prepend(fields);
  });
  $('reset-owner').onclick=async()=>{
    try{
      const pw=$('owner-new').value;
      if(pw!==$('owner-repeat').value)throw Error('两次输入的密码不一致');
      await api.ownerReset(pw);
      $('owner-new').value=$('owner-repeat').value='';
      $('login-error').textContent='密码已更新，请使用 admin 登录';
    }catch(e){$('login-error').textContent=e.message}
  };
});
