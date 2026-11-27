importScripts('sun.js');
const DEF={mode:'auto',lat:37.5665,lon:126.9780,place:'서울'};
async function update(){
  const s=Object.assign({},DEF,await chrome.storage.local.get(['mode','lat','lon','place']));
  const now=new Date(), t=sunTimes(now,s.lat,s.lon);
  let dark = s.mode==='dark' ? true : s.mode==='light' ? false : (now<t.rise || now>=t.set);
  await chrome.storage.local.set({dark, rise:t.rise.getTime(), set:t.set.getTime()});
  chrome.action.setBadgeText({text: dark?'🌙':''});
  chrome.action.setBadgeBackgroundColor({color:'#333'});
}
chrome.runtime.onInstalled.addListener(()=>{chrome.alarms.create('tick',{periodInMinutes:1});update();});
chrome.runtime.onStartup.addListener(()=>{chrome.alarms.create('tick',{periodInMinutes:1});update();});
chrome.alarms.onAlarm.addListener(update);
chrome.storage.onChanged.addListener(c=>{if(c.mode||c.lat||c.lon)update();});
chrome.runtime.onMessage.addListener((m,s,r)=>{if(m==='update'){update().then(()=>r(true));return true;}});
