# -*- coding: utf-8 -*-
"""Playwright 자동 플레이 테스트: PC(1920x1080) + 모바일 가로(844x390)에서 3라운드 끝까지 플레이,
콘솔 에러 / 외부 요청 / 텍스트 잘림·겹침·화면 밖 / 16px 미만 글자 검사 + 스크린샷 저장. 데모 모드(?demo=1) 58초 검증."""
import json, os, sys, time
from playwright.sync_api import sync_playwright
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
URL = os.environ.get('GAME_URL', 'file://' + os.path.join(ROOT, 'index.html'))
SHOT = os.environ.get('SHOT_DIR', os.path.join(ROOT, 'screenshots'))
os.makedirs(SHOT, exist_ok=True)

LAYOUT_JS = r"""
(scopeSel) => {
  const stage = document.getElementById('stage'); const sr = stage.getBoundingClientRect(); const sc = sr.width / 1280;
  const scopes = scopeSel.split(',').map(s => document.querySelector(s.trim())).filter(Boolean);
  const vis = e => { const cs = getComputedStyle(e); if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity === 0) return false; let p = e; while (p && p !== document.body) { const c = getComputedStyle(p); if (c.display === 'none' || +c.opacity === 0) return false; p = p.parentElement; } const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const issues = []; const leaves = [];
  for (const sc0 of scopes) for (const e of sc0.querySelectorAll('*')) {
    if (e.closest('svg') || ['SCRIPT', 'STYLE', 'CANVAS', 'IMG', 'BR'].includes(e.tagName)) continue;
    if (!vis(e)) continue;
    const own = [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim());
    if (!own) continue;
    const cs = getComputedStyle(e); const fs = parseFloat(cs.fontSize);
    if (fs < 16) issues.push({ type: 'font<16', el: e.id || e.className || e.tagName, text: e.textContent.trim().slice(0, 30), fs });
    const r = e.getBoundingClientRect();
    const inScroll = !!e.closest('#notesBody');
    if (!inScroll && (r.left < sr.left - 1 || r.right > sr.right + 1 || r.top < sr.top - 1 || r.bottom > sr.bottom + 1)) issues.push({ type: 'offstage', el: e.id || e.className, text: e.textContent.trim().slice(0, 30) });
    // 잘림: 텍스트가 자기 박스를 넘침(overflow hidden/ellipsis 포함)
    if (e.scrollWidth > e.clientWidth + 2 && cs.overflow !== 'visible' && e.clientWidth > 0) issues.push({ type: 'clipX', el: e.id || e.className, text: e.textContent.trim().slice(0, 30), sw: e.scrollWidth, cw: e.clientWidth });
    if (e.scrollHeight > e.clientHeight + 2 && cs.overflowY !== 'visible' && cs.overflowY !== 'auto' && e.clientHeight > 0) issues.push({ type: 'clipY', el: e.id || e.className, text: e.textContent.trim().slice(0, 30), sh: e.scrollHeight, ch: e.clientHeight });
    // 부모 박스 밖으로 넘침
    const par = e.parentElement; if (par) { const pr = par.getBoundingClientRect(); const pcs = getComputedStyle(par); if (pcs.overflow === 'hidden' && (r.right > pr.right + 2 || r.bottom > pr.bottom + 2) && !e.closest('#notesBody')) issues.push({ type: 'overflowParent', el: e.id || e.className, text: e.textContent.trim().slice(0, 30) }); }
    // 카드형 컨테이너 밖으로 글자가 삐져나오는지
    const box = e.closest('.rcard,.card,.tile,.kpi,.pcard,.fact,.rbar,.ailist li,.how div');
    if (box && box !== e) { const br = box.getBoundingClientRect(); if (r.right > br.right + 2 || r.bottom > br.bottom + 2 || r.left < br.left - 2 || r.top < br.top - 2) issues.push({ type: 'outOfCard', el: e.className || e.tagName, text: e.textContent.trim().slice(0, 30) }); }
    // 텍스트 범위(줄바꿈 포함) 사각형
    const rg = document.createRange(); rg.selectNodeContents(e); const rr = [...rg.getClientRects()];
    leaves.push({ e, rects: rr.length ? rr : [r] });
  }
  // 겹침: 서로 조상 관계가 아닌 텍스트끼리 실제 글자 영역이 겹치는지
  const ign = x => x.closest('.stamp,#toast,#cap,#hand,#ghost,.crisis,.slot,#forecast');
  // 스크롤 영역 안에서 보이지 않는 부분은 겹침 검사 제외
  const nb = document.getElementById('notesBody'); const nbr = nb ? nb.getBoundingClientRect() : null;
  for (const L of leaves) if (nbr && L.e.closest('#notesBody')) L.rects = L.rects.filter(r => r.bottom > nbr.top && r.top < nbr.bottom);
  for (let i = 0; i < leaves.length; i++) for (let j = i + 1; j < leaves.length; j++) {
    const A = leaves[i], B = leaves[j]; if (A.e.contains(B.e) || B.e.contains(A.e) || ign(A.e) || ign(B.e)) continue;
    let hit = false; for (const a of A.rects) for (const b of B.rects) { const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left), oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top); if (ox > 3 * sc && oy > 3 * sc) hit = true; }
    if (hit) issues.push({ type: 'overlap', a: A.e.textContent.trim().slice(0, 24), b: B.e.textContent.trim().slice(0, 24) });
  }
  return { issues, scale: sc, minScreenFont: +(16 * sc).toFixed(1) };
}
"""

def run_viewport(p, name, vw, vh, mobile, seed, report):
    ctx = p.chromium.launch().new_context(viewport={'width': vw, 'height': vh}, is_mobile=mobile, has_touch=mobile, device_scale_factor=2 if mobile else 1, offline=os.environ.get('OFFLINE') == '1')
    pg = ctx.new_page(); errs = []; ext = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append('pageerror: ' + str(e)))
    pg.on('request', lambda r: ext.append(r.url) if not r.url.startswith(('file:', 'data:', 'blob:')) else None)
    pg.goto(f'{URL}?seed={seed}&speed=3'); pg.wait_for_timeout(700)
    layout = {}
    def chk(tag, scope):
        layout[tag] = pg.evaluate(LAYOUT_JS, scope)
    def shot(tag):
        pg.screenshot(path=os.path.join(SHOT, f'{name}_{tag}.png'))
    shot('01_title'); chk('title', '#title')
    pg.click('#startBtn'); pg.wait_for_timeout(600)
    rounds = []
    for rnd in range(3):
        # 준비: 드래그 1회(실제 포인터) + 클릭 배치 1회 + 달이 AI 분석 추천 적용
        dpid, dsite = [('retardant', 'park'), ('wearable', 'industry'), ('battery', 'tunnel')][rnd]
        card = pg.locator(f'.card[data-pid="{dpid}"]').bounding_box(); tile = pg.locator(f'#t_{dsite}').bounding_box()
        pg.mouse.move(card['x'] + card['width'] / 2, card['y'] + card['height'] / 2); pg.mouse.down()
        pg.mouse.move(tile['x'] + 60, tile['y'] + 60, steps=8); pg.mouse.move(tile['x'] + tile['width'] / 2, tile['y'] + tile['height'] / 2, steps=4); pg.mouse.up()
        pg.wait_for_timeout(200)
        n_after_drag = pg.evaluate('G.newPl.length')
        if rnd == 0: shot('02_prep_matching'); chk('prep', '#top,#map,#dali,#panel')
        pg.locator('#aiBtn').click(); pg.wait_for_timeout(400)
        if rnd == 0: shot('03_ai_prep'); chk('ai_prep', '#aiPanel')
        if pg.locator('#aiApply').is_visible(): pg.locator('#aiApply').click()
        else: pg.locator('#aiClose').click()
        pg.wait_for_timeout(200)
        placed = pg.evaluate('G.newPl.length'); left = pg.evaluate('G.left')
        pg.locator('#goBtn').click(); pg.wait_for_timeout(1600)
        if rnd == 0: shot('04_season'); chk('season', '#top,#map,#dali,#panel')
        # 시즌: 위기가 생기면 달이 AI 분석 → 추천 적용
        used_ai = False; t0 = time.time()
        while time.time() - t0 < 40:
            st = pg.evaluate('({ph:G.phase, n:G.season?G.season.cr.length:0, ai:G.aiLeft})')
            if st['ph'] != 'season': break
            if not used_ai and st['n'] >= 2 and st['ai'] > 0:
                pg.locator('#aiBtn').click(); pg.wait_for_timeout(450)
                if rnd == 0 or (rnd == 2): shot(f'05_ai_season_r{rnd+1}'); chk(f'ai_season_r{rnd+1}', '#aiPanel')
                if pg.locator('#aiApply').is_visible(): pg.locator('#aiApply').click()
                else: pg.locator('#aiClose').click()
                used_ai = True
            if rnd == 1 and abs(time.time() - t0 - 4) < 0.3: shot('04b_season_r2')
            pg.wait_for_timeout(250)
        pg.wait_for_selector('#report:not(.hide)', timeout=30000); pg.wait_for_timeout(2600)
        res = pg.evaluate('G.results[G.results.length-1]')
        rounds.append(dict(round=rnd + 1, drag_ok=n_after_drag >= 1, placed=placed, budget_left=left, used_ai=used_ai, safety=res['safety'], ok=res['ok'], fail=res['fail'], chains=res['chains'], pass_=res['pass'],
                           stamps_follow=sum(1 for i in res['items'] if i['credit'] > 0), stamps_retry=sum(1 for i in res['items'] if i['credit'] == 0)))
        shot(f'06_report_r{rnd+1}'); chk(f'report_r{rnd+1}', '#report')
        pg.locator('#rNext').click(); pg.wait_for_timeout(500)
        if rnd < 2:
            shot(f'07_proposal_r{rnd+1}'); chk(f'proposal_r{rnd+1}', '#proposal')
            pg.locator('.pcard').first.click(); pg.wait_for_timeout(900)
    pg.wait_for_selector('#ending:not(.hide)'); pg.wait_for_timeout(500)
    shot('08_ending'); chk('ending', '#ending')
    pg.locator('#eNotes').click(); pg.wait_for_timeout(400)
    shot('09_notes'); chk('notes', '#notes')
    # 일시정지 동작 확인
    pg.locator('#notesClose').click(); pg.locator('#eRetry').click(); pg.wait_for_timeout(300)
    pg.locator('#pauseBtn').click(); t1 = pg.evaluate('G.prepT'); pg.wait_for_timeout(600); t2 = pg.evaluate('G.prepT')
    pause_ok = abs(t1 - t2) < 1e-6 and pg.locator('#pause').is_visible(); pg.locator('#resumeBtn').click()
    issues = {k: v['issues'] for k, v in layout.items() if v['issues']}
    report[name] = dict(viewport=f'{vw}x{vh}', console_errors=errs, external_requests=ext, rounds=rounds, cleared=all(r['pass_'] for r in rounds), pause_ok=pause_ok,
                        layout_issues=issues, n_layout_issues=sum(len(v) for v in issues.values()), stage_scale=layout['title']['scale'], min_font_on_screen_px=layout['title']['minScreenFont'])
    ctx.browser.close()

def run_demo(p, report):
    b = p.chromium.launch(); pg = b.new_context(viewport={'width': 1920, 'height': 1080}, offline=os.environ.get('OFFLINE') == '1').new_page(); errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None); pg.on('pageerror', lambda e: errs.append(str(e)))
    t0 = time.time(); pg.goto(URL + '?demo=1')
    marks = [(2.2, 'demo_02s_stamp'), (6.5, 'demo_06s_matching'), (9.3, 'demo_09s_ai_prep'), (12.8, 'demo_12s_season'), (14.6, 'demo_14s_ai_season'), (18.5, 'demo_18s_emergency'), (23.0, 'demo_23s_chain'), (35.0, 'demo_35s_report'), (40.2, 'demo_40s_proposal'), (46.0, 'demo_46s_ending'), (53.0, 'demo_53s_title'), (56.5, 'demo_56s_madewithai')]
    first_ok = None
    for tm, tag in marks:
        while time.time() - t0 < tm:
            if first_ok is None and pg.evaluate('G && G.season ? G.season.ok : 0') >= 1: first_ok = round(time.time() - t0, 2)
            pg.wait_for_timeout(50)
        pg.screenshot(path=os.path.join(SHOT, f'{tag}.png'))
    while not pg.evaluate('window.__demoDone === true') and time.time() - t0 < 70: pg.wait_for_timeout(100)
    total = round(time.time() - t0, 1)
    report['demo'] = dict(console_errors=errs, first_stamp_at_s=first_ok, done_at_s=total)
    b.close()

if __name__ == '__main__':
    report = {}
    with sync_playwright() as p:
        run_viewport(p, 'pc', 1920, 1080, False, 11, report)
        run_viewport(p, 'mobile', 844, 390, True, 23, report)
        if '--nodemo' not in sys.argv: run_demo(p, report)
    out = os.environ.get('REPORT', os.path.join(ROOT, 'tests', 'playwright_report.json')); json.dump(report, open(out, 'w'), ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1)[:6000])
