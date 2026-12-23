const status = document.getElementById('status');

async function loadEndpoint() {
  try {
    const response = await fetch('endpoint.json', {cache:'no-store'});
    const {url} = await response.json();
    const endpoint = new URL(url);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('Invalid endpoint');
    const userLink = document.getElementById('user-link');
    const adminLink = document.getElementById('admin-link');
    userLink.href = new URL('/user', endpoint).href;
    adminLink.href = new URL('/admin', endpoint).href;
    userLink.hidden = false;
    adminLink.hidden = false;
    status.textContent = '请选择进入用户端或管理端';
  } catch {
    status.textContent = '报销服务暂未开放';
  }
}
loadEndpoint();
