// Browser-only cryptography. Secrets never enter sessionStorage or the transport.
const Vault = (() => {
  const c = crypto.subtle, enc = new TextEncoder(), dec = new TextDecoder();
  const bytes = s => enc.encode(s), random = n => crypto.getRandomValues(new Uint8Array(n));
  const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
  const raw = s => Uint8Array.from(atob(s), x=>x.charCodeAt(0));
  const hash = async s => Array.from(new Uint8Array(await c.digest('SHA-256',bytes(s))),x=>x.toString(16).padStart(2,'0')).join('');
  const rsa = {name:'RSA-OAEP',hash:'SHA-256'};
  async function pair() {
    const p = await c.generateKey({...rsa,modulusLength:3072,publicExponent:new Uint8Array([1,0,1])},true,['encrypt','decrypt']);
    return {pub:b64(await c.exportKey('spki',p.publicKey)),priv:b64(await c.exportKey('pkcs8',p.privateKey))};
  }
  const aes = k => c.importKey('raw',k,'AES-GCM',false,['encrypt','decrypt']);
  async function derive(password,salt) {
    const base = await c.importKey('raw',bytes(password),'PBKDF2',false,['deriveBits']);
    return new Uint8Array(await c.deriveBits({name:'PBKDF2',salt:bytes('bx-v1/'+salt),hash:'SHA-256',iterations:600000},base,256));
  }
  async function crypt(mode,key,iv,context,input) {
    return c[mode]({name:'AES-GCM',iv,additionalData:bytes('bx-v1/'+context)},await aes(key),input);
  }
  async function seal(key,context,value) {
    const iv=random(12);
    return b64(iv)+'.'+b64(await crypt('encrypt',key,iv,context,bytes(JSON.stringify(value))));
  }
  async function open(key,context,box) {
    const [iv,data]=box.split('.');
    return JSON.parse(dec.decode(await crypt('decrypt',key,raw(iv),context,raw(data))));
  }
  async function pack(value,recipients,context) {
    const key=random(32), keys={};
    for (const pub of new Set(recipients)) {
      const target=await c.importKey('spki',raw(pub),rsa,false,['encrypt']);
      keys[await hash(pub)]=b64(await c.encrypt({name:rsa.name,label:bytes(context)},target,key));
    }
    return {keys,box:await seal(key,context,value)};
  }
  async function unlock(identity) {
    const priv=await c.importKey('pkcs8',raw(identity.priv),rsa,false,['decrypt']);
    const pub=await c.exportKey('jwk',await c.importKey('spki',raw(identity.pub),rsa,true,['encrypt']));
    const challenge=random(32);
    const wrapped=await c.encrypt(rsa,await c.importKey('jwk',pub,rsa,false,['encrypt']),challenge);
    if(b64(await c.decrypt(rsa,priv,wrapped))!==b64(challenge)) throw Error('密钥不匹配');
    return {pub:identity.pub,priv,id:await hash(identity.pub)};
  }
  async function unpack(identity,envelope,context) {
    const wrapped=envelope.keys[identity.id];
    if(!wrapped) throw Error('当前账号没有此材料的解密权限');
    const key=await c.decrypt({name:rsa.name,label:bytes(context)},identity.priv,raw(wrapped));
    return open(key,context,envelope.box);
  }
  async function lock(identity,password) {
    if(password.length<10) throw Error('密码至少需要10个字符');
    const salt=b64(random(16));
    return {salt,box:await seal(await derive(password,salt),'private/'+identity.pub,identity.priv),pub:identity.pub};
  }
  async function restore(locked,password) {
    const priv=await open(await derive(password,locked.salt),'private/'+locked.pub,locked.box);
    return {pub:locked.pub,priv};
  }
  async function account(password,recoveryPub) {
    const identity=await pair(), locked=await lock(identity,password);
    const code=recoveryPub?null:b64(random(24));
    const backup=recoveryPub?await pack(identity,[recoveryPub],'admin-backup/'+identity.pub):await lock(identity,code);
    return {identity,code,vault:{locked,backup}};
  }
  const proof=async (role,name,password)=>b64(await derive(password,'auth/'+role+'/'+name.toLowerCase()));
  async function file(file,kind) {
    const key=random(32),iv=random(12);
    const cipher=await crypt('encrypt',key,iv,'file/'+kind,await file.arrayBuffer());
    return {cipher,secret:{iv:b64(iv),key:b64(key),kind,name:file.name,mime:file.type,size:file.size}};
  }
  async function readFile(secret,blob) {
    const data=await crypt('decrypt',raw(secret.key),raw(secret.iv),'file/'+secret.kind,await blob.arrayBuffer());
    return new Blob([data],{type:secret.mime});
  }
  // Authenticate the teacher directory with a separate signing key, pinned by the site.
  const signAlgo={name:'ECDSA',namedCurve:'P-256',hash:'SHA-256'};
  async function directory(owner){
    const keys=await c.generateKey(signAlgo,true,['sign','verify']);
    const pin=b64(await c.exportKey('spki',keys.publicKey));
    const backup=await pack(b64(await c.exportKey('pkcs8',keys.privateKey)),[owner],'directory');
    return {pin,backup};
  }
  const entry=(username,pub)=>bytes(JSON.stringify(['teacher-v1',username.toLowerCase(),pub]));
  async function certify(me,backup,username,pub){
    const privateKey=await unpack(me,backup,'directory');
    const key=await c.importKey('pkcs8',raw(privateKey),signAlgo,false,['sign']);
    return b64(await c.sign(signAlgo,key,entry(username,pub)));
  }
  async function verify(pin,admin){
    const key=await c.importKey('spki',raw(pin),signAlgo,false,['verify']);
    return c.verify(signAlgo,key,raw(admin.cert),entry(admin.username+'/'+admin.binding_code,admin.pub));
  }
  async function archive(blob,password,restore){
    const header=restore?new Uint8Array(await blob.slice(0,32).arrayBuffer()):new Uint8Array([...bytes('BX01'),...random(28)]);
    if(dec.decode(header.slice(0,4))!=='BX01') throw Error('备份格式错误');
    const key=await derive(password,'archive/'+b64(header.slice(4,20)));
    const data=await crypt(restore?'decrypt':'encrypt',key,header.slice(20),'archive-v1',await blob.slice(restore?32:0).arrayBuffer());
    return restore?new Blob([data],{type:'application/zip'}):new Blob([header,data],{type:'application/octet-stream'});
  }
  return {archive,directory,certify,verify,pair,hash,lock,restore,pack,unpack,unlock,account,proof,file,readFile};
})();
