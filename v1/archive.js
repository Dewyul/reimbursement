// Portable encrypted copy of the selected export. No network call on restore.
document.addEventListener('DOMContentLoaded',()=>{
  const dialog=$('archive-panel');
  $('backup-open').onclick=()=>{dialog.showModal()};
  $('backup-close').onclick=()=>dialog.close();
  dialog.onclose=()=>{ $('backup-password').value=$('backup-confirm').value=$('backup-file').value=$('backup-status').textContent=''; };
  async function run(restore){
    const pass=$('backup-password').value, status=$('backup-status');
    const save=(blob,name)=>{
      const url=URL.createObjectURL(blob); downloadBlob(url,name);
      setTimeout(()=>URL.revokeObjectURL(url),60000);
    };
    try{
      if(pass.length<14)throw Error('备份口令至少 14 位');
      $('backup-make').disabled=$('backup-read').disabled=true;
      if(restore){
        const file=$('backup-file').files[0];
        if(!file||file.size<48)throw Error('请选择 .bxv1 加密备份文件');
        status.textContent='正在本机解密…';
        save(await Vault.archive(file,pass,true),'课题组报销_恢复副本.zip');
      }else{
        if(pass!==$('backup-confirm').value)throw Error('两次口令不一致');
        if(!state.records.length)throw Error('没有选中记录');
        status.textContent='正在加密当前筛选结果…';
        const zip=await api('/api/admin/export?'+state.query,{},true);
        save(await Vault.archive(zip,pass,false),'课题组报销_'+new Date().toISOString().slice(0,10)+'.bxv1');
      }
      status.textContent='已生成文件，请检查下载目录。';
    }catch(e){status.textContent=e.name==='OperationError'?'文件损坏或口令不正确':e.message}
    finally{$('backup-make').disabled=$('backup-read').disabled=false;}
  }
  $('backup-make').onclick=()=>run(false);
  $('backup-read').onclick=()=>run(true);
});
