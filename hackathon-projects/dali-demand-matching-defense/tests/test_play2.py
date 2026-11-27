# -*- coding: utf-8 -*-
"""G2-R v2 실제 플레이 자동 테스트(Playwright): 실제 클릭/탭/드래그 입력으로 3시즌 플레이.
점검: 콘솔 에러·외부 요청·FPS(G.fpsLog)·글자 크기(실제 화면 px)·HUD 겹침/잘림·화면 밖 요소·일시정지·제작노트·실패 재도전.
사용: python3 tests/test_play2.py pc|mobile [URL] [SHOT_DIR] [REPORT]"""
import os, sys, time, json
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
mode = sys.argv[1] if len(sys.argv) > 1 else 'pc'
URL = sys.argv[2] if len(sys.argv) > 2 else 'file://' + os.path.join(ROOT, 'index.html')
SHOT = sys.argv[3] if len(sys.argv) > 3 else os.path.join(ROOT, 'screenshots')
REPORT = sys.argv[4] if len(sys.argv) > 4 else os.path.join(ROOT, 'tests', f'report_{mode}.json')
OFFLINE = os.environ.get('OFFLINE') == '1'
os.makedirs(SHOT, exist_ok=True)
MOB = mode == 'mobile'; VW, VH = (844, 390) if MOB else (1920, 1080)
MINF = 14 if MOB else 16
LAYOUT_JS = """(minF)=>{
 const vis=e=>{const r=e.getBoundingClientRect(); const cs=getComputedStyle(e); return r.width>0&&r.height>0&&cs.visibility!=='hidden'&&cs.display!=='none'&&e.offsetParent!==null||cs.position==='fixed'&&r.width>0};
 const out={small:[],clip:[],offscreen:[],overlap:[]};
 const all=[...document.querySelectorAll('body *')].filter(e=>!e.closest('.hide')&&!e.closest('#notesBody')&&e.tagName!=='SCRIPT'&&e.tagName!=='STYLE'&&e.tagName!=='CANVAS');
 for(const e of all){ const own=[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()); if(!own) continue; const r=e.getBoundingClientRect(); if(r.width===0||r.height===0) continue;
   const fs=parseFloat(getComputedStyle(e).fontSize); if(fs<minF-0.01) out.small.push([e.id||e.className||e.tagName, fs, e.textContent.trim().slice(0,20)]);
   const box=e.closest('.box');
   if(!box&&(r.right>innerWidth+1||r.bottom>innerHeight+1||r.left<-1||r.top<-1)) out.offscreen.push([e.id||e.className||e.tagName,e.textContent.trim().slice(0,20)]);
   if(getComputedStyle(e).whiteSpace==='nowrap'&&e.scrollWidth>e.clientWidth+2&&e.clientWidth>0) out.clip.push([e.id||e.className, e.textContent.trim().slice(0,20)]);
 }
 const hud=[...document.querySelectorAll('#hud>*')].filter(e=>e.getBoundingClientRect().width>0&&getComputedStyle(e).display!=='none');
 for(let i=0;i<hud.length;i++)for(let j=i+1;j<hud.length;j++){const a=hud[i].getBoundingClientRect(),b=hud[j].getBoundingClientRect(); if(a.left<b.right-1&&b.left<a.right-1&&a.top<b.bottom-1&&b.top<a.bottom-1) out.overlap.push([hud[i].id||hud[i].className,hud[j].id||hud[j].className]);}
 const tray=document.getElementById('tray'); if(tray&&!tray.classList.contains('hide')){const tr=tray.getBoundingClientRect(); for(const h of hud){const a=h.getBoundingClientRect(); if(a.right>tr.left+1) out.overlap.push([h.id||h.className,'tray']);} }
 return out;}"""
def main():
    rep = dict(mode=mode, viewport=[VW, VH], console_errors=[], console_warnings=[], external_requests=[], stages=[], layout={}, shots=[], retries=0)
    with sync_playwright() as p:
        b = p.chromium.launch(args=['--autoplay-policy=no-user-gesture-required'])
        ctx = b.new_context(viewport={'width': VW, 'height': VH}, is_mobile=MOB, has_touch=MOB, device_scale_factor=2 if MOB else 1, offline=OFFLINE)
        pg = ctx.new_page()
        pg.on('console', lambda m: (rep['console_errors'] if m.type == 'error' else rep['console_warnings']).append(m.text) if m.type in ('error', 'warning') else None)
        pg.on('pageerror', lambda e: rep['console_errors'].append('pageerror: ' + str(e)))
        pg.on('request', lambda r: rep['external_requests'].append(r.url) if not r.url.startswith(('file:', 'data:', 'blob:')) else None)
        pg.goto(URL + ('&' if '?' in URL else '?') + 'seed=11')
        t0 = time.time()
        while not pg.evaluate('!!window.__ready') and time.time() - t0 < 20: time.sleep(0.1)
        time.sleep(1.5)
        def shot(name):
            path = os.path.join(SHOT, f'{mode}_{name}.png'); pg.screenshot(path=path); rep['shots'].append(os.path.basename(path))
        def layout(name): rep['layout'][name] = pg.evaluate(LAYOUT_JS, MINF)
        def tap(x, y):
            if MOB: pg.touchscreen.tap(x, y)
            else: pg.mouse.click(x, y)
        def tapsel(sel):
            el = pg.locator(sel).first; bb = el.bounding_box()
            cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            if not (0 <= cx <= VW and 0 <= cy <= VH):
                rep.setdefault('offscreen_taps', []).append(sel); el.scroll_into_view_if_needed(); bb = el.bounding_box(); cx, cy = bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2
            tap(cx, cy)
        shot('01_title'); layout('title')
        tapsel('#startBtn'); time.sleep(3.0)
        shot('02_prep'); layout('prep')
        stage_seen = -1; ai_used = set(); drag_done = False; pause_ok = None; act_shots = 0; fps_all = []; st_info = {}
        last_act = 0; tstart = time.time()
        while time.time() - tstart < 900:
            s = pg.evaluate('[G.state, G.w?G.w.stage:-1, G.w?G.w.phase:"", G.w?G.w.budget:0, G.w?G.w.aiLeft:0, G.w?G.w.enemies.length:0, G.w?Math.round(G.w.safety):0]')
            state, stg, ph, bud, aiL, nen, saf = s
            if state == 'ending': break
            if state == 'failed':
                time.sleep(1.5)
                if pg.evaluate("!document.getElementById('fail').classList.contains('hide')"):
                    shot(f'fail_s{stg+1}'); rep['retries'] += 1; tapsel('#retryStage'); time.sleep(3)
                    if rep['retries'] > 4: break
                continue
            if state == 'report':
                time.sleep(2.5); shot(f'06_report_s{stg+1}'); layout(f'report_s{stg+1}')
                st_info.setdefault(stg, {})['report'] = pg.evaluate('G.w.lastReport ? {safety: G.w.lastReport.safety, kills: G.w.lastReport.kills, ok: G.w.lastReport.items.filter(i=>i.ok).length, re: G.w.lastReport.items.filter(i=>!i.ok).length} : null')
                tapsel('#rNext'); time.sleep(1.2); continue
            if state == 'proposal':
                shot(f'07_proposal_s{stg+1}'); layout(f'proposal_s{stg+1}'); tapsel('.pc'); time.sleep(3.0); continue
            if state != 'play' or ph not in ('prep', 'wave'): time.sleep(0.2); continue
            if stg != stage_seen:
                stage_seen = stg; st_info.setdefault(stg, {})['start'] = time.time()
            # 드래그 배치 1회(PC 마우스 드래그 / 모바일 터치는 탭-탭)
            if not drag_done and not MOB and ph == 'prep':
                c = pg.evaluate("(()=>{const a=G.w.analyze(14);const c=a.cands.find(c=>c.op==='place'&&c.cost<=G.w.budget);if(!c)return null;const p=G.w.map.pads[c.pad];const s=RD.toScreen(p.x,p.y);return {k:c.k,x:s.x,y:s.y}})()")
                if c:
                    n0 = pg.evaluate('G.w.units.length'); bb = pg.locator(f'.ub[data-k="{c["k"]}"]').bounding_box()
                    pg.mouse.move(bb['x'] + bb['width'] / 2, bb['y'] + bb['height'] / 2); pg.mouse.down()
                    for i in range(1, 11): pg.mouse.move(bb['x'] + (c['x'] - bb['x']) * i / 10, bb['y'] + (c['y'] - bb['y']) * i / 10); time.sleep(0.02)
                    shot('02b_dragging'); pg.mouse.up(); time.sleep(0.3)
                    rep['drag_place_ok'] = pg.evaluate('G.w.units.length') == n0 + 1; drag_done = True; continue
            # 달이 AI 분석(시즌당 1회, 웨이브 중)
            if ph == 'wave' and stg not in ai_used and aiL > 0 and nen >= 3:
                ai_used.add(stg); tapsel('#aiBtn'); time.sleep(0.8); shot(f'05_ai_s{stg+1}'); layout(f'ai_s{stg+1}')
                if pg.evaluate("!document.getElementById('aiApply').disabled"): tapsel('#aiApply')
                else: tapsel('#aiClose')
                time.sleep(0.4); continue
            # 일시정지 1회
            if pause_ok is None and ph == 'wave' and stg == 0 and nen >= 2:
                tapsel('#pauseBtn'); time.sleep(0.6); t1 = pg.evaluate('G.w.t'); time.sleep(0.8); t2 = pg.evaluate('G.w.t')
                pause_ok = pg.evaluate("!document.getElementById('pause').classList.contains('hide')") and abs(t2 - t1) < 1e-6
                shot('09_pause'); tapsel('#resumeBtn'); time.sleep(0.3); continue
            # 액션 장면 스크린샷
            if ph == 'wave' and nen >= 6 and act_shots < 6 and time.time() - st_info[stg]['start'] > 14 + act_shots % 2 * 10:
                act_shots += 1; shot(f'04_action_{act_shots}'); layout(f'action_{act_shots}')
            # 전략 플레이: 달이 AI 분석과 같은 평가 함수로 다음 행동을 고르고 실제 입력으로 실행
            if time.time() - last_act > 0.6:
                last_act = time.time()
                c = pg.evaluate("""(()=>{const w=G.w;const a=w.analyze(14);if(!a.cands.length)return null;const best=a.cands[0];const c=a.cands.find(c=>c.cost<=w.budget&&c.r>=best.r*0.55);if(!c)return {wait:1};
                  if(c.op==='place'){const p=w.map.pads[c.pad];const s=RD.toScreen(p.x,p.y);return {op:'place',k:c.k,x:s.x,y:s.y}}
                  const s=RD.toScreen(c.u.x,c.u.y-20);return {op:'up',x:s.x,y:s.y,id:c.u.id}})()""")
                if c and c.get('op') == 'place':
                    tapsel(f'.ub[data-k="{c["k"]}"]'); time.sleep(0.05); tap(c['x'], c['y']); time.sleep(0.1)
                elif c and c.get('op') == 'up':
                    tap(c['x'], c['y']); time.sleep(0.15)
                    if pg.evaluate("!document.getElementById('upop').classList.contains('hide') && !document.getElementById('upBtn').disabled"):
                        if not rep.get('upop_shot'): shot('03_upgrade_popup'); rep['upop_shot'] = True
                        tapsel('#upBtn'); time.sleep(0.1)
                    if pg.evaluate("!document.getElementById('upop').classList.contains('hide')"): tap(10 if not MOB else 8, VH - 10)
                elif ph == 'prep' and (c is None or c.get('wait')):
                    if pg.evaluate("!document.getElementById('goBtn').classList.contains('hide')"): tapsel('#goBtn')
            time.sleep(0.05)
        time.sleep(1.5); shot('08_ending'); layout('ending')
        rep['cleared'] = pg.evaluate("G.state==='ending'")
        rep['final'] = pg.evaluate('G.w ? {score:G.w.score, kills:G.w.stats.kills, maxCombo:G.w.stats.maxCombo, stages:G.w.stats.stages} : null')
        rep['stage_reports'] = st_info
        tapsel('#eNotes'); time.sleep(0.6); shot('10_notes'); layout('notes'); tapsel('#notesClose')
        rep['pause_ok'] = pause_ok
        fl = pg.evaluate('G.fpsLog'); rep['fps'] = dict(samples=len(fl), avg=round(sum(fl) / max(1, len(fl)), 1), min=min(fl) if fl else 0, p10=sorted(fl)[len(fl) // 10] if fl else 0)
        rep['quality_changes'] = pg.evaluate('G.qLog || []')
        rep['dpr_canvas'] = pg.evaluate('[document.getElementById("cv").width, document.getElementById("cv").height, devicePixelRatio]')
        rep['n_layout_issues'] = sum(len(v['small']) + len(v['clip']) + len(v['offscreen']) + len(v['overlap']) for v in rep['layout'].values())
        b.close()
    for k in list(rep['stage_reports'].keys()):
        rep['stage_reports'][k].pop('start', None)
    json.dump(rep, open(REPORT, 'w'), ensure_ascii=False, indent=1)
    print(json.dumps({k: rep[k] for k in ['mode', 'cleared', 'retries', 'fps', 'n_layout_issues', 'pause_ok', 'quality_changes', 'final']}, ensure_ascii=False))
    print('errors', rep['console_errors'][:5], 'external', rep['external_requests'][:5], 'drag', rep.get('drag_place_ok'))
main()
