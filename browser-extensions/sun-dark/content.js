// 해 따라 다크모드 v1.3.0
// 원리: 원래 배경이 "밝은" 요소만 어둡게 칠하고, 글자는 실제 배경과 대비가 낮을 때만 밝게 바꾼다.
// 필터(invert) 없음. 계산은 시간 분할(한 번에 최대 ~12ms) + 변경된 부분만 다시 검사.
(()=>{
  if(window.__sunDark) return; window.__sunDark=true;
  const D=document, R=D.documentElement;
  const SV='data-sd-svg', PB='data-sd-pb', PA='data-sd-pa', BG='data-sd-bg', FG='data-sd-fg', GR='data-sd-gr';
  const SKIP=new Set(['SCRIPT','STYLE','LINK','META','HEAD','TITLE','NOSCRIPT','TEMPLATE','BR','WBR',
    'IMG','PICTURE','SOURCE','VIDEO','AUDIO','CANVAS','IFRAME','FRAME','OBJECT','EMBED','MATH','HTML']);
  const OP='data-sd-op', ATTRS=[BG,FG,GR,SV,PB,PA,OP];
  const NOPS=new Set(['A','B','STRONG','EM','I','U','S','SMALL','BIG','SUB','SUP','CODE','KBD','SAMP','VAR','ABBR','CITE','Q','TIME','MARK','FONT','BDI','BDO','DEL','INS','IMG','OPTION','TR','TD','TH','TBODY','THEAD','P','PRE','H1','H2','H3','H4','H5','H6','DT','DD','INPUT','TEXTAREA','SELECT']);
  const PAL={1:[28,29,33],2:[37,38,43],3:[47,48,54],4:[58,59,65]};   // dark.css 와 같은 값
  let sheets=-1, on=false, stats={runs:0,els:0,ms:0,first:null};
  window.__sunDarkStats=stats;

  // ---------- 색 계산 ----------
  const cache=new Map();
  function parse(s){ let v=cache.get(s); if(v!==undefined) return v;
    const m=s&&s.match(/rgba?\(([^)]+)\)/); v=null;
    if(m){ const p=m[1].split(/[\s,\/]+/).filter(Boolean).map(parseFloat);
      v=[p[0],p[1],p[2],p[3]===undefined?1:(m[1].includes('%')&&p[3]>1?p[3]/100:p[3])]; }
    if(cache.size>2000) cache.clear(); cache.set(s,v); return v; }
  const ch=c=>{c/=255;return c<=0.03928?c/12.92:Math.pow((c+0.055)/1.055,2.4);};
  const rl=c=>0.2126*ch(c[0])+0.7152*ch(c[1])+0.0722*ch(c[2]);
  const contrast=(a,b)=>{const x=rl(a),y=rl(b);return (Math.max(x,y)+0.05)/(Math.min(x,y)+0.05);};
  const bright=c=>(0.299*c[0]+0.587*c[1]+0.114*c[2])/255;
  function bucket(c){ const l=bright(c); return l>=0.97?'1':l>=0.9?'2':l>=0.78?'3':'4'; }
  function hueKey(c){ const r=c[0]/255,g=c[1]/255,b=c[2]/255, mx=Math.max(r,g,b), mn=Math.min(r,g,b), d=mx-mn;
    if(d<0.18) return '1';                      // 무채색 -> 밝은 회색
    let h= mx===r?((g-b)/d)%6 : mx===g?(b-r)/d+2 : (r-g)/d+4; h=(h*60+360)%360;
    return h<15||h>=345?'r':h<45?'o':h<70?'y':h<165?'g':h<200?'c':h<255?'b':h<290?'p':'k'; }

  // ---------- 핵심: 요소 묶음 처리 ----------
  function hasText(el){ for(let n=el.firstChild;n;n=n.nextSibling) if(n.nodeType===3&&n.data.trim()) return true; return false; }
  // 밝은 그라데이션 판정: 'o' = 불투명한 밝은 그라데이션, 'f' = 투명->밝음 페이드(이미지만 제거)
  function lightGrad(bi){
    if(!bi||bi==='none'||bi.includes('url(')||!bi.includes('gradient')) return null;
    const all=(bi.match(/rgba?\([^)]+\)/g)||[]).map(parse).filter(Boolean); const cols=all.filter(c=>c[3]>0.3);
    if(!cols.length||!cols.every(c=>bright(c)>0.6)) return null;
    if(cols.length===all.length) return 'o';
    // 투명->밝음 페이드: 방향을 알아내서 같은 방향의 어두운 페이드로 바꾼다
    const m=bi.match(/^linear-gradient\(([^,(]+(?:\([^)]*\))?)/); if(!m||bi.indexOf('gradient(')!==bi.lastIndexOf('gradient(')) return 'f';
    let a=m[1].trim(), d;
    if(/^rgba?/.test(a)) d='b'; else if(a.startsWith('to ')) d=a.includes('top')?'t':a.includes('left')?'l':a.includes('right')?'r':'b';
    else if(/deg$/.test(a)){ const g=((parseFloat(a)%360)+360)%360; d=g<45||g>=315?'t':g<135?'r':g<225?'b':'l'; } else return 'f';
    const first=all[0], last=all[all.length-1];
    if(first[3]>0.3&&last[3]<=0.3) d={t:'b',b:'t',l:'r',r:'l'}[d]; else if(!(first[3]<=0.3&&last[3]>0.3)) return 'f';
    return 'f'+d; }
  function lightBg(cs){
    const bg=parse(cs.backgroundColor); if(bg&&bg[3]>=0.3&&bright(bg)>0.6) return bucket(bg);
    const g=lightGrad(cs.backgroundImage); return g==='o'?'1':g==='f'?'n':g; }
  function pseudo(el,w){ const cs=getComputedStyle(el,w); const c=cs.content;
    if(!c||c==='none'||c==='normal') return null; return lightBg(cs); }
  // 아이콘/로고 SVG: 어두운 배경 위의 검은 단색 SVG만 밝게
  const darkMono=c=>c&&c[3]>0.5&&bright(c)<0.3&&(Math.max(c[0],c[1],c[2])-Math.min(c[0],c[1],c[2]))<40;
  function svgFix(el,cs,effBg){
    const b=effBg(el.parentElement||el); if(!b||rl(b)>=0.2) return null;
    const c=parse(cs.color); const res=[darkMono(c)?'1':null,false];
    const sh=el.querySelectorAll('path,circle,rect,polygon,ellipse,text');
    if(sh.length&&sh.length<=40){ let okk=true; for(let k=0;k<sh.length&&k<8;k++){ if(!darkMono(parse(getComputedStyle(sh[k]).fill))){okk=false;break;} } res[1]=okk; }
    return res; }
  // 사이트의 transition 이 진행 중이면 "도착할" 색을 읽는다 (애니메이션은 건드리지 않음)
  function endOf(el){ const r={};
    for(const a of el.getAnimations()){ if(!a.transitionProperty) continue; const p=a.transitionProperty;
      if(p!=='background-color'&&p!=='color') continue;
      try{ const kf=a.effect.getKeyframes(); const last=kf[kf.length-1]; if(p==='color') r.color=last.color; else r.bg=last.backgroundColor; }catch(e){} }
    return r; }
  const isCtl=el=>el.tagName==='INPUT'||el.tagName==='TEXTAREA'||el.tagName==='SELECT';
  const again=new Set();   // 배경이 바뀐 요소: 자손 글자색을 다시 검사
  function process(els){
    // 1) 이전 표시 제거 (원래 색을 다시 읽기 위해)
    const old=new Map();
    for(const el of els){
      const ob=el.getAttribute(BG); if(ob!==null) old.set(el,ob);
      for(const a of ATTRS) if(el.hasAttribute(a)) el.removeAttribute(a);
    }
    // 2) 원래 색 읽기 + 배경 결정
    const info=new Map();
    for(const el of els){
      if(el.tagName==='svg'){ info.set(el,{svg:true,cs:getComputedStyle(el)}); continue; }
      const cs=getComputedStyle(el); let bgs=cs.backgroundColor, cols=null;
      if(cs.transitionDuration!=='0s'&&el.getAnimations){ const t=endOf(el); if(t.bg) bgs=t.bg; cols=t.color||null; }
      const bg=parse(bgs); const bi=cs.backgroundImage;
      let mark=null, gr=false, fin=null, img=false;
      if(bg&&bg[3]>=0.3&&bright(bg)>0.6) mark=bucket(bg);
      else if(el===R&&!(bg&&bg[3]>=0.5)) mark='1';
      if(bi&&bi!=='none'){
        if(bi.includes('url(')) img=true;
        else { const g=lightGrad(bi); if(g){ gr=g.length===2?g[1]:true; if(!mark&&g==='o') mark='1'; } }
      }
      if(mark) fin=PAL[mark]; else if(bg&&bg[3]>=0.5) fin=bg;
      const np=NOPS.has(el.tagName), pb=np?null:pseudo(el,'::before'), pa=np?null:pseudo(el,'::after');
      // 흐리게 만든 요소(opacity 0.3~0.8, 애니메이션 중 아님): 어두운 화면에서 너무 흐려지므로 0.85 로
      const o=parseFloat(cs.opacity), dim=o>=0.3&&o<0.8&&!(el.getAnimations&&el.getAnimations().length);
      info.set(el,{mark,gr,fin,img,cs,pb,pa,cols,dim});
    }
    // 3) 실제(어두워진) 배경 기준으로 글자 대비 확인
    const eff=new Map();
    function effBg(el){ // 이 요소 뒤에 실제로 보이는 배경색. null=알 수 없음(이미지)
      const path=[]; let e=el, res;
      while(e){
        if(eff.has(e)){res=eff.get(e);break;}
        path.push(e); let fin, img=false;
        const i=info.get(e);
        if(i){fin=i.fin;img=i.img;} else { const cs=getComputedStyle(e), b=parse(cs.backgroundColor);
          fin=b&&b[3]>=0.5?b:null; img=cs.backgroundImage.includes('url('); }
        if(fin){res=fin;break;} if(img&&e!==R){res=null;break;}
        if(e===R){res=PAL[1];break;}
        e=e.parentElement||(e.getRootNode&&e.getRootNode().host)||null;
      }
      if(e===null) res=PAL[1];
      for(const p of path) eff.set(p,res); return res; }
    const opm=new Map();
    function opac(el){ // 자신+조상 opacity 누적
      let e=el, path=[], v=1;
      while(e&&e!==R){ if(opm.has(e)){v=opm.get(e);break;} path.push(e);
        e=e.parentElement||(e.getRootNode&&e.getRootNode().host)||null; }
      for(let k=path.length-1;k>=0;k--){ const p=path[k], i=info.get(p); let o=parseFloat((i&&i.cs?i.cs:getComputedStyle(p)).opacity); if(i&&i.dim) o=0.85; v*=isNaN(o)?1:o; opm.set(p,v); }
      return v; }
    const out=[];
    for(const el of els){
      const i=info.get(el); let fg=null;
      if(i.svg){ out.push([el,null,false,null,null,null,svgFix(el,i.cs,effBg)]); continue; }
      if(isCtl(el)||hasText(el)){ // 글자가 있는 요소만
        const cs=i.cs; let c=parse(i.cols||cs.color); const tf=parse(cs.webkitTextFillColor);
        if(c&&tf&&tf[3]>0&&cs.webkitTextFillColor!==cs.color) c=tf;   // text-fill 이 따로 지정된 경우만
        const b=c&&c[3]>0?effBg(el):null;
        if(b){
          // 글자 투명도(rgba)와 누적 opacity 를 반영한 "실제로 보이는" 글자색
          const a=Math.min(1,c[3]*opac(el)), seen=[c[0]*a+b[0]*(1-a),c[1]*a+b[1]*(1-a),c[2]*a+b[2]*(1-a)];
          const cr=contrast(seen,b), bl=rl(b);
          if(bl<0.2&&cr<4.5) fg=hueKey(c);
          else if(bl>0.4&&cr<3&&a>0.5) fg='d';
          // 밝은/색 배경(어둡게 안 바꾼 곳) 위의 원래 어두운 글자는 그대로 어둡게 고정 -> 부모 글자색을 밝게 바꿔도 상속되지 않게
          else if(!fg&&bl>=0.2&&rl(seen)<0.2&&cr>=3) fg='d';
          if(fg&&fg!=='d'&&a<0.75) fg+='+';   // 흐린(반투명) 글자는 더 밝게 + 불투명하게
        }
      }
      out.push([el,i.mark,i.gr,fg,i.pb,i.pa,null,i.dim&&(()=>{const b=effBg(el);return b&&rl(b)<0.2;})()]);
      if(shallowOnly.has(el)&&(old.get(el)||null)!==(i.mark||null)&&el.firstElementChild) again.add(el);
    }
    // 4) 한 번에 쓰기
    for(const [el,m,gr,fg,pb,pa,sv,dim] of out){ if(dim) el.setAttribute(OP,''); if(sv&&sv[0]) el.setAttribute(FG,sv[0]); if(sv&&sv[1]) el.setAttribute(SV,''); if(pb) el.setAttribute(PB,pb); if(pa) el.setAttribute(PA,pa); if(m) el.setAttribute(BG,m); if(gr) el.setAttribute(GR,gr===true?'':gr); if(fg) el.setAttribute(FG,fg); }
  }

  // ---------- 작업 큐 (시간 분할) ----------
  let pendingFull=false, deep=new Set(), shallow=new Set(), scheduled=false, list=null, idx=0;
  const ok=el=>el&&el.nodeType===1&&!SKIP.has(el.tagName)&&!(el instanceof SVGElement&&el.tagName!=='svg');
  function queue(el,isDeep){ if(!on||!el||el.nodeType!==1) return; (isDeep?deep:shallow).add(el); schedule(); }
  function schedule(delay){ if(scheduled) return; scheduled=true; setTimeout(run, delay===undefined?30:delay); }
  let shallowOnly=new Set();
  function build(){
    const s=new Set(); if(deep.has(R)||shallow.has(R)) s.add(R);
    const add=(root,into)=>{ if(!root.isConnected) return; if(ok(root)) into.add(root);
      const all=root.getElementsByTagName('*');
      for(let k=0;k<all.length;k++){const e=all[k]; if(ok(e)) into.add(e); if(e.shadowRoot) addShadow(e.shadowRoot,into);} };
    const addShadow=(sr,into)=>{ hookShadow(sr); const all=sr.querySelectorAll('*');
      for(let k=0;k<all.length;k++){const e=all[k]; if(ok(e)) into.add(e); if(e.shadowRoot) addShadow(e.shadowRoot,into);} };
    if(deep.has(R)){ add(R,s); }
    else { // 다른 루트 안에 포함된 루트는 버림 -> 남은 루트들은 서로 겹치지 않아 문서 순서가 지켜짐
      for(const r of deep){ let p=r.parentNode, inner=false;
        while(p){ if(deep.has(p)){inner=true;break;} p=p.parentNode||p.host; }
        if(!inner) add(r,s); } }
    shallowOnly=new Set();
    for(const e of shallow) if(e.isConnected&&ok(e)&&!s.has(e)){ s.add(e); shallowOnly.add(e); }
    deep=new Set(); shallow=new Set(); return [...s];
  }
  function run(){
    scheduled=false; if(!on) return;
    if(!list){ const wasFull=deep.has(R); list=build(); idx=0; if(wasFull) pendingFull=true; }
    const t0=performance.now(); let n=0;
    while(idx<list.length){
      const chunk=list.slice(idx,idx+150); idx+=chunk.length; n+=chunk.length;
      process(chunk.filter(e=>e.isConnected));
      if(performance.now()-t0>12) break;
    }
    const dt=performance.now()-t0; stats.ms+=dt; stats.els+=n; stats.runs++;
    if(stats.first===null) stats.first={els:n,ms:+dt.toFixed(1)};
    stats.maxSlice=Math.max(stats.maxSlice||0,+dt.toFixed(1));
    if(idx>=list.length){ list=null; if(pendingFull){ pendingFull=false; full_done=true; }
      if(again.size){ for(const e of again) queue(e,true); again.clear(); }
      if(full_done){ full_done=false; checkNative(); }
      if(deep.size||shallow.size) schedule(); }
    else { scheduled=true; setTimeout(run,0); }
  }
  // 루트(html) 처리: 투명/밝으면 어둡게
  let full_done=false, nativeChecks=0, native=false;
  function full(){ stats.full=(stats.full||0)+1; queue(R,true); }
  // 원래부터 어두운 사이트(자체 다크모드)는 건드리지 않는다
  function checkNative(){
    if(!on||nativeChecks>=3||!D.body) return; nativeChecks++;
    R.removeAttribute('data-sd-on');
    const rd=el=>{ const cs=getComputedStyle(el); let bg=cs.backgroundColor, c=cs.color;
      if(cs.transitionDuration!=='0s'&&el.getAnimations){ const t=endOf(el); if(t.bg) bg=t.bg; if(t.color) c=t.color; } return [parse(bg),parse(c)]; };
    const [bb,bc]=rd(D.body), [hb]=rd(R);
    R.setAttribute('data-sd-on','');
    const bg=bb&&bb[3]>=0.5?bb:hb&&hb[3]>=0.5?hb:null;
    stats.native=!!(bg&&bright(bg)<0.3&&bc&&bright(bc)>0.55);
    if(stats.native){ native=true; stop(); }
  }
  // 웹 컴포넌트(shadow DOM) 안에도 같은 규칙 적용
  const hooked=new Map();
  function hookShadow(sr){ if(hooked.has(sr)) return; let st=null;
    try{ st=D.createElement('style'); st.textContent=self.__sdShadowCSS||''; sr.appendChild(st); }catch(e){}
    hooked.set(sr,st); try{ obs.observe(sr,OBS); }catch(e){} }

  // ---------- 변화 감지 ----------
  const OBS={childList:true,subtree:true,attributes:true,attributeFilter:['class','style']};
  const obs=new MutationObserver(ms=>{
    for(const m of ms){
      if(m.type==='childList'){ for(const n of m.addedNodes){ if(n.nodeType===1){ queue(n,true); stats.add=(stats.add||0)+1; } else if(n.nodeType===3&&m.target.nodeType===1) queue(m.target,false); } }
      else if(m.target.nodeType===1){ queue(m.target, m.attributeName==='class'); stats[m.attributeName]=(stats[m.attributeName]||0)+1; }
    }
  });
  let hoverT=null; const hov=new Set();
  function onHover(e){ let t=e.target, k=0; while(t&&t.nodeType===1&&k<4){hov.add(t);t=t.parentElement;k++;}
    if(!hoverT) hoverT=setTimeout(()=>{hoverT=null; for(const h of hov) queue(h,false); hov.clear(); if(!scheduled) schedule(0);},60); }
  function onLoad(e){ const t=e.target; if(t&&t.tagName==='LINK') lateFull(); }
  let lateT=null; function lateFull(){ clearTimeout(lateT); lateT=setTimeout(()=>{ sheets=D.styleSheets.length; full(); },300); }

  function start(){
    if(on||native) return;
    if(D.querySelector('meta[name="darkreader"],style.darkreader')) return; // Dark Reader 사용 중이면 양보
    on=true; R.setAttribute('data-sd-on','');
    obs.observe(R,OBS);
    D.addEventListener('mouseover',onHover,{passive:true,capture:true});
    D.addEventListener('mouseout',onHover,{passive:true,capture:true});
    D.addEventListener('focusin',onHover,{passive:true,capture:true});
    D.addEventListener('load',onLoad,true);
    if(D.readyState==='loading') D.addEventListener('DOMContentLoaded',checkNative,{once:true}); else checkNative();
    if(native) return;
    if(D.readyState!=='loading') full(); else if(D.body) queue(D.body,true);   // 파싱 중엔 추가되는 노드만 차례로 처리
    queue(R,false); schedule(0);
    const late=()=>{ const n=D.styleSheets.length; if(n!==sheets) lateFull(); };
    if(D.readyState!=='complete') addEventListener('load',()=>{ lateFull(); setTimeout(late,2000); },{once:true});
    else setTimeout(late,2000);
  }
  function stop(){
    if(!on) return; on=false; obs.disconnect(); list=null; deep.clear(); shallow.clear();
    D.removeEventListener('mouseover',onHover,true); D.removeEventListener('mouseout',onHover,true);
    D.removeEventListener('focusin',onHover,true); D.removeEventListener('load',onLoad,true);
    R.removeAttribute('data-sd-on');
    for(const st of hooked.values()) if(st) st.remove(); hooked.clear();
    D.querySelectorAll(ATTRS.map(a=>'['+a+']').join(',')).forEach(e=>{for(const a of ATTRS) e.removeAttribute(a);});
  }
  const set=v=>v?start():stop();
  chrome.storage.local.get('dark').then(r=>set(!!r.dark));
  chrome.storage.onChanged.addListener(c=>{ if(c.dark) set(!!c.dark.newValue); });
})();
