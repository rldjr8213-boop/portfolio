// 페이지(MAIN)에서 막은 기록을 배경 스크립트로 전달
addEventListener('message', e => {
  const d = e.data;
  if (e.source !== window || !d || d.__rg !== 1 || typeof d.url !== 'string') return;
  try { chrome.runtime.sendMessage({blocked: d.url.slice(0, 500), how: String(d.how || '').slice(0, 30), page: location.href.slice(0, 300)}); } catch (err) {}
});
