"""명령줄 실행: python cli.py "애월에 카페 내도 될까?"  (결과: outputs/<시각>/report.md, report.html)"""
import sys, argparse
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
from jeju_agent.agent import run, EXAMPLES


def main():
    ap = argparse.ArgumentParser(description="제주 창업 데이터 내비 (CLI)")
    ap.add_argument("question", nargs="*")
    ap.add_argument("--llm", choices=["none", "ollama", "openai"], default=None, help="LLM 모드(기본: 환경변수 JEJU_LLM_BACKEND 또는 none)")
    ap.add_argument("--trace", action="store_true", help="에이전트 작업 로그 출력")
    a = ap.parse_args()
    q = " ".join(a.question).strip()
    if not q:
        print("예시:", *EXAMPLES, sep="\n  ")
        q = input("\n질문> ").strip()
    cfg = None
    if a.llm:
        from jeju_agent.llm import config_from_env
        cfg = config_from_env(); cfg["backend"] = a.llm
    r = run(q, cfg)
    print(r.markdown)
    if a.trace:
        print("\n--- 에이전트 작업 로그 ---")
        for t in r.trace:
            print(f"[{t['step']}] {t['detail']}")
    print(f"\n저장: {r.run_dir}/report.html  (수치 검증 {'통과' if r.verification['report']['passed'] else '미통과'}, {r.elapsed}s)")


if __name__ == "__main__":
    main()
