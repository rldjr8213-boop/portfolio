const f=t=>t?new Date(t).toLocaleTimeString('ko-KR',{hour:'2-digit',minute:'2-digit'}):'-';
async function show(){
  const s=await chrome.storage.local.get(['mode','dark','rise','set','place']);
  document.getElementById('now').textContent=s.dark?'🌙 다크':'☀️ 밝게';
  document.getElementById('rise').textContent=f(s.rise);
  document.getElementById('set').textContent=f(s.set);
  document.getElementById('place').textContent=s.place||'서울';
  document.querySelectorAll('[data-m]').forEach(b=>b.classList.toggle('on',(s.mode||'auto')===b.dataset.m));
}
document.querySelectorAll('[data-m]').forEach(b=>b.onclick=async()=>{await chrome.storage.local.set({mode:b.dataset.m});await chrome.runtime.sendMessage('update');show();});
document.getElementById('loc').onclick=()=>{
  navigator.geolocation.getCurrentPosition(async p=>{
    await chrome.storage.local.set({lat:p.coords.latitude,lon:p.coords.longitude,place:`${p.coords.latitude.toFixed(2)}, ${p.coords.longitude.toFixed(2)}`});
    await chrome.runtime.sendMessage('update');show();
  },()=>alert('위치를 가져오지 못했어요. 서울 기준으로 계속 쓸게요.'));
};
show();
