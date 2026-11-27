"""고정 질문 20개 + 개발 중 보지 않은 표현 질문 10개(held-out)를 실행하고 결과표를 만든다.
사용: python scripts/run_eval.py [--update-golden]
산출: docs/TEST_RESULTS.md, outputs/eval/eval_results.json, (옵션) tests/golden_facts.json
"""
import json, sys, time, argparse, platform
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
from jeju_agent.agent import run

LABEL = {"site_check": "입지 점검", "compare": "지역 비교", "recommend": "지역 추천", "region_profile": "지역 프로필", "seasonality": "계절성",
         "data_find": "데이터 찾기", "unknown": "도움말/되묻기"}


def evaluate(items, charts=False):
    rows = []
    for t in items:
        r = run(t["q"], {"backend": "none"}, make_charts=charts)
        i = r.intent
        ok_i, ok_r, ok_d = i["intent"] == t["intent"], i["regions"] == t["regions"], i["industry"] == t["industry"]
        v = r.verification["report"]
        tools_ok = sum(x.ok for x in r.tool_results.values()); tools_n = len(r.tool_results)
        rows.append({"id": t["id"], "q": t["q"], "intent_ok": ok_i, "regions_ok": ok_r, "industry_ok": ok_d,
                     "got": {"intent": i["intent"], "regions": i["regions"], "industry": i["industry"]},
                     "expected": {"intent": t["intent"], "regions": t["regions"], "industry": t["industry"]},
                     "numbers_checked": v["total_numbers"], "unverified": len(v["unverified"]), "tools_ok": f"{tools_ok}/{tools_n}",
                     "warnings": r.warnings, "elapsed_s": r.elapsed, "facts": {k: v2 for k, v2 in r.facts_flat().items() if "_tbl_" not in k},
                     "run_dir": r.run_dir if charts else ""})
    return rows


def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--update-golden", action="store_true"); a = ap.parse_args()
    fixed = json.loads((ROOT / "tests/questions.json").read_text(encoding="utf-8"))
    held = json.loads((ROOT / "tests/heldout.json").read_text(encoding="utf-8"))
    t0 = time.time()
    R1 = evaluate(fixed, charts=True); R2 = evaluate(held)
    out = ROOT / "outputs/eval"; out.mkdir(parents=True, exist_ok=True)
    (out / "eval_results.json").write_text(json.dumps({"fixed": R1, "heldout": R2}, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    if a.update_golden:
        (ROOT / "tests/golden_facts.json").write_text(json.dumps({r["q"]: r["facts"] for r in R1}, ensure_ascii=False, indent=1, default=str), encoding="utf-8")

    def summ(R):
        n = len(R); full = sum(r["intent_ok"] and r["regions_ok"] and r["industry_ok"] for r in R)
        return n, full, sum(r["intent_ok"] for r in R), sum(r["unverified"] == 0 for r in R), sum(r["numbers_checked"] for r in R)
    L = ["# 테스트 결과 (자동 생성: scripts/run_eval.py)", "",
         f"- 실행 시각: {time.strftime('%Y-%m-%d %H:%M:%S')} · 환경: {platform.system()} {platform.release()}, Python {platform.python_version()} · 모드: 기본(규칙 기반, LLM 없음)",
         f"- 총 소요: {time.time()-t0:.1f}초 (질문당 평균 {sum(r['elapsed_s'] for r in R1+R2)/len(R1+R2):.2f}초, 차트 생성 포함 20건)", ""]
    for name, R, desc in (("고정 질문 20개", R1, "개발과 함께 작성한 회귀 테스트 세트(tests/questions.json)"),
                          ("처음 보는 표현 질문 10개(held-out)", R2, "개발 중 파서 튜닝에 쓰지 않은 표현 변형(tests/heldout.json), 결과를 고치지 않고 그대로 기록")):
        n, full, oi, ver, nums = summ(R)
        L += [f"## {name}", "", f"{desc}", "",
              f"- 의도·지역·업종 모두 정답: **{full}/{n}** · 의도 정답: {oi}/{n} · 리포트 수치 검증 통과: **{ver}/{n}** (검사한 숫자 총 {nums:,}개)", "",
              "| # | 질문 | 기대 의도 | 결과 의도 | 지역 | 업종 | 도구 성공 | 검사 숫자 | 미검증 | 경고 | 시간(s) |", "|---|---|---|---|---|---|---|---|---|---|---|"]
        for r in R:
            L.append(f"| {r['id']} | {r['q']} | {LABEL.get(r['expected']['intent'])} | {LABEL.get(r['got']['intent'])} {'✅' if r['intent_ok'] else '❌'} | "
                     f"{'✅' if r['regions_ok'] else '❌ ' + str(r['got']['regions'])} | {'✅' if r['industry_ok'] else '❌ ' + str(r['got']['industry'])} | "
                     f"{r['tools_ok']} | {r['numbers_checked']} | {r['unverified']} | {len(r['warnings'])} | {r['elapsed_s']} |")
        miss = [r for r in R if not (r["intent_ok"] and r["regions_ok"] and r["industry_ok"])]
        if miss:
            L += ["", "**오답 분석**", ""] + [f"- {r['id']} \"{r['q']}\": 기대 {r['expected']} / 결과 {r['got']}" for r in miss]
        L.append("")
    (ROOT / "docs/TEST_RESULTS.md").write_text("\n".join(L), encoding="utf-8")
    print("\n".join(L))


if __name__ == "__main__":
    main()
