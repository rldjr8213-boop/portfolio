function show() {
  chrome.storage.local.get(['count', 'recent']).then(r => {
    document.getElementById('c').textContent = r.count || 0;
    const l = document.getElementById('l'); l.textContent = '';
    for (const x of (r.recent || []).slice(0, 10)) { const li = document.createElement('li'); li.textContent = x.url; li.title = x.how; l.appendChild(li); }
  });
}
show();
document.getElementById('r').onclick = () => chrome.runtime.sendMessage('reset').then(show);
