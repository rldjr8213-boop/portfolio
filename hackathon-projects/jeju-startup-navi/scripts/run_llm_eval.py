"""로컬 LLM 모드 평가: 고정 질문 20개를 Ollama 모델로 실행해 'AI 요약' 채택/재생성/폐기 비율과 최종 수치 검증을 기록.
사용: python scripts/run_llm_eval.py [--model qwen2.5:3b] [--url http://127.0.0.1:11434]
"""
import json, re, sys, time, argparse, platform
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
from jeju_agent.agent import run

ap = argparse.ArgumentParser(); ap.add_argument("--model", default="qwen2.5:3b"); ap.add_argument("--url", default="http://127.0.0.1:11434")
a = ap.parse_args()
cfg = {"backend": "ollama", "base_url": a.url, "model": a.model}
qs = json.loads((ROOT / "tests/questions.json").read_text(encoding="utf-8"))
rows = []; t0 = time.time()
for t in qs:
    r = run(t["q"], cfg, make_charts=False)
    steps = [x["detail"] for x in r.trace if x["step"].startswith("6-b")]
    status = "해당 없음" if not steps else ("채택(1차)" if "시도 1" in steps[-1] and "채택" in steps[-1] else ("채택(재생성 후)" if "채택" in steps[-1] else "폐기→템플릿"))
    i = r.markdown.find("## AI 요약"); summ = r.markdown[i:].split("\n\n")[1].strip() if i >= 0 else ""
    rows.append({"id": t["id"], "q": t["q"], "status": status, "steps": steps, "final_passed": r.verification["report"]["passed"], "elapsed": r.elapsed, "summary": summ})
    print(t["id"], status, r.elapsed, flush=True)
cnt = {k: sum(r["status"] == k for r in rows) for k in ("채택(1차)", "채택(재생성 후)", "폐기→템플릿", "해당 없음")}
L = ["# 로컬 LLM 모드 테스트 결과 (자동 생성: scripts/run_llm_eval.py)", "",
     f"- 모델: {a.model} (Qwen2.5-3B-Instruct GGUF Q4_K_M, 2.1GB) · Ollama · **CPU 전용 실행**(GPU 없음, 8 vCPU) · {platform.system()} · {time.strftime('%Y-%m-%d %H:%M')}",
     f"- 총 {time.time()-t0:.0f}초, 질문당 평균 {sum(r['elapsed'] for r in rows)/len(rows):.1f}초 (GTX1060 GPU 사용 시 더 빠를 것으로 예상, 미측정)",
     f"- AI 요약: 1차 채택 {cnt['채택(1차)']} · 재생성 후 채택 {cnt['채택(재생성 후)']} · 폐기(템플릿만) {cnt['폐기→템플릿']} · 해당 없음(데이터 찾기/도움말) {cnt['해당 없음']}",
     f"- 채택된 요약에서 문장 단위로 제거된 문장(숫자 근거 없음·비교 방향 오류·언어 혼입·단정 표현): {sum(int(m.group(1)) for r in rows for s in r['steps'] for m in re.finditer(r'문장 (\d+)개 제거', s))}개",
     f"- 최종 리포트 수치 검증 통과: **{sum(r['final_passed'] for r in rows)}/{len(rows)}** — LLM이 틀린 숫자·단위·단정 표현을 쓰면 재생성·문장 제거·폐기되어 최종 리포트에는 남지 않음",
     "- 한계: 숫자와 비교 방향은 자동 검증하지만, 숫자 없는 해석의 뉘앙스까지 보장하지는 않으므로 화면에 '참고용'으로 표시하고 판단은 고정 규칙의 신호등을 우선함", "",
     "| # | 질문 | AI 요약 처리 | 검증 로그 | 시간(s) |", "|---|---|---|---|---|"]
for r in rows:
    L.append(f"| {r['id']} | {r['q']} | {r['status']} | {' / '.join(s.replace('|', '/') for s in r['steps'])[:160]} | {r['elapsed']} |")
L += ["", "## 채택된 AI 요약 예시", ""]
for r in rows:
    if r["summary"]:
        L.append(f"- **{r['q']}** — {r['summary'][:300]}")
(ROOT / "docs/LLM_TEST_RESULTS.md").write_text("\n".join(L), encoding="utf-8")
(ROOT / "outputs/eval").mkdir(parents=True, exist_ok=True)
(ROOT / "outputs/eval/llm_eval.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf-8")
print("\n".join(L[:8]))
