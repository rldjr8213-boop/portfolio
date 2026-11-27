let target = '';
chrome.runtime.sendMessage({q: 'blocked-page'}).then(r => {
  target = (r && r.url) || '';
  document.getElementById('u').textContent = target;
  if (!target) document.getElementById('go').style.display = 'none';
  if (r && r.action === 'back' && history.length > 1) history.back();
}).catch(() => {});
document.getElementById('back').onclick = () => history.length > 1 ? history.back() : window.close();
document.getElementById('go').onclick = () => { if (target) chrome.runtime.sendMessage({q: 'allow-once', url: target}).then(() => location.replace(target)); };
