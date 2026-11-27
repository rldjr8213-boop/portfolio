(()=>{
  const MIN=160; let btn=null, target=null, active=null, hideT=null;
  const inFrame = window.top!==window;
  const portrait = el => {
    if (el.tagName==='VIDEO') return el.videoWidth>0 && el.videoHeight>el.videoWidth*1.05;
    if (el.tagName==='IMG') return el.naturalWidth>0 && el.naturalHeight>el.naturalWidth*1.05;
    return false;
  };
  const bigEnough = el => { const r=el.getBoundingClientRect(); return r.width>=MIN && r.height>=MIN; };
  function makeBtn(){
    btn=document.createElement('button'); btn.className='pf-btn'; btn.textContent='⤢ 세로 꽉 차게';
    btn.addEventListener('click',e=>{e.preventDefault();e.stopPropagation(); if(target) open(target, e.shiftKey);},true);
    btn.addEventListener('mouseenter',()=>clearTimeout(hideT));
    document.documentElement.appendChild(btn);
  }
  function showBtn(el){
    if(active) return; if(!btn) makeBtn(); target=el; clearTimeout(hideT);
    const r=el.getBoundingClientRect();
    btn.style.left=Math.max(4,r.left+8)+'px'; btn.style.top=Math.max(4,r.top+8)+'px'; btn.style.display='block';
  }
  function hideBtn(){ hideT=setTimeout(()=>{ if(btn) btn.style.display='none'; },700); }
  function closeBtn(){
    const c=document.createElement('button'); c.className='pf-btn pf-close'; c.textContent='✕ 닫기 (Esc)';
    c.addEventListener('click',e=>{e.stopPropagation();close();},true); return c;
  }
  function open(el, realFs){
    if(btn) btn.style.display='none';
    if(el.tagName==='VIDEO'){
      if(realFs || inFrame){ (el.requestFullscreen||el.webkitRequestFullscreen).call(el); return; }
      el.classList.add('pf-on'); document.documentElement.classList.add('pf-lock');
      const c=closeBtn(); document.documentElement.appendChild(c);
      active={type:'video',el,c};
      // 조상에 transform 등이 있어 fixed가 깨지면 진짜 전체화면으로 대체
      requestAnimationFrame(()=>{ const r=el.getBoundingClientRect();
        if(r.height < innerHeight*0.9){ close(); (el.requestFullscreen||el.webkitRequestFullscreen).call(el); } });
    } else {
      const ov=document.createElement('div'); ov.className='pf-ov';
      const im=document.createElement('img'); im.src=el.currentSrc||el.src; ov.appendChild(im);
      const c=closeBtn(); ov.appendChild(c);
      ov.addEventListener('click',close);
      document.documentElement.appendChild(ov); document.documentElement.classList.add('pf-lock');
      if(realFs || inFrame) ov.requestFullscreen?.().catch(()=>{});
      active={type:'img',ov};
    }
  }
  function close(){
    if(!active) return;
    if(active.type==='video'){ active.el.classList.remove('pf-on'); active.c.remove(); }
    else { if(document.fullscreenElement===active.ov) document.exitFullscreen().catch(()=>{}); active.ov.remove(); }
    document.documentElement.classList.remove('pf-lock'); active=null;
  }
  document.addEventListener('mouseover',e=>{
    const el=e.target; if(!el||!el.tagName) return;
    if((el.tagName==='VIDEO'||el.tagName==='IMG') && portrait(el) && bigEnough(el)) showBtn(el);
    else if(btn && el!==btn && target && !target.contains(el)) {
      // 영상 위에 투명 레이어가 덮인 경우: 좌표로 다시 찾기
      const v=[...document.querySelectorAll('video')].find(v=>{const r=v.getBoundingClientRect();
        return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom&&portrait(v)&&bigEnough(v);});
      v?showBtn(v):hideBtn();
    } else if(!btn || el!==btn){
      const v=[...document.querySelectorAll('video')].find(v=>{const r=v.getBoundingClientRect();
        return e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom&&portrait(v)&&bigEnough(v);});
      if(v) showBtn(v);
    }
  },true);
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape' && active){ close(); return; }
    if(e.altKey && (e.key==='v'||e.key==='V'||e.code==='KeyV')){
      if(active){ close(); return; }
      const cand=[...document.querySelectorAll('video,img')].filter(x=>portrait(x)&&bigEnough(x))
        .sort((a,b)=>{const ra=a.getBoundingClientRect(),rb=b.getBoundingClientRect();return rb.width*rb.height-ra.width*ra.height;});
      if(cand[0]){ e.preventDefault(); open(cand[0], false); }
    }
  },true);
})();
