# -*- coding: utf-8 -*-
"""G2-R v2 밸런스 시뮬레이터 드라이버.
게임(index.html)과 완전히 같은 엔진(build2/src/engine.js + data.js)을 node로 헤드리스 실행해
3가지 전략(무작정 배치 / 기본 / 전략+달이 AI 분석)의 3시즌 클리어율을 몬테카를로로 측정하고,
시즌별 위기 체력 배율(hpStage)을 탐색해 '무작정은 실패, 전략+AI는 60~85%'가 되는 값을 고른다.
사용: python3 sim_balance.py [--grid] [--runs 400]"""
import json, subprocess, sys, os, time
HERE = os.path.dirname(os.path.abspath(__file__)); B2 = os.path.join(HERE, 'build2')
def run(P, runs, seed=2026):
    out = subprocess.run(['node', os.path.join(B2, 'sim', 'run.js'), json.dumps(P), str(runs), str(seed)], capture_output=True, text=True, check=True).stdout
    return json.loads(out)
def ok(r): return r['random']['win'] <= 0.05 and 0.60 <= r['smart']['win'] <= 0.85 and r['basic']['win'] < r['smart']['win']
if __name__ == '__main__':
    runs = int(sys.argv[sys.argv.index('--runs') + 1]) if '--runs' in sys.argv else 400
    grid = '--grid' in sys.argv
    cands = [dict(hpScale=1.0, hpStage=[1, a, b]) for a, b in [(2.6, 4.0), (2.75, 4.4), (2.85, 4.6), (3.0, 4.8)]] if grid else [dict(hpScale=1.0, hpStage=[1, 2.85, 4.6])]
    log, best = [], None
    for P in cands:
        t = time.time(); r = run(P, 120 if grid else runs)
        line = f"{json.dumps(P)} random {r['random']['win']:.3f} basic {r['basic']['win']:.3f} smart {r['smart']['win']:.3f} pass {r['smart']['pass']} ({time.time()-t:.0f}s, {120 if grid else runs} runs)"
        print(line, flush=True); log.append(line)
        if ok(r) and (best is None or abs(r['smart']['win'] - 0.75) < abs(best[1]['smart']['win'] - 0.75)): best = (P, r)
    if best is None: print('조건을 만족하는 값 없음'); sys.exit(1)
    P = best[0]; r = run(P, runs) if grid else best[1]
    res = dict(params=P, result=r, runs=runs, seed=2026, engine='build2/src/engine.js (game identical)', criteria='random<=5%, smart 60~85%')
    json.dump(res, open(os.path.join(B2, 'balance.json'), 'w'), ensure_ascii=False, indent=1)
    open(os.path.join(B2, 'sim_log.txt'), 'a', encoding='utf-8').write('\n'.join(log) + f"\nFINAL {json.dumps(P)} x{runs}: {json.dumps(r, ensure_ascii=False)}\n")
    print('FINAL', json.dumps(P), json.dumps(r, ensure_ascii=False), flush=True)
