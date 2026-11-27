"""선택형 LLM 백엔드. 기본은 'none'(규칙 기반, 오프라인).

- none   : LLM 미사용 (센터 PC 기본값, 인터넷 불필요)
- ollama : 로컬 소형 모델 (예: qwen2.5:3b / gemma2:2b, Q4 양자화 ≤2.5GB VRAM, GTX1060 3GB에서 GPU 또는 CPU 폴백)
- openai : OpenAI 호환 API (llama.cpp server, 외부 API 등). 환경변수 JEJU_LLM_BASE_URL / JEJU_LLM_API_KEY / JEJU_LLM_MODEL

LLM의 역할은 (1) 규칙으로 못 알아들은 질문의 의도 해석, (2) 도구 출력값만 인용한 요약 문장 작성 두 가지로 제한된다.
LLM이 낸 문장은 verify.check_text 로 숫자를 대조하고, 통과하지 못하면 1회 재시도 후 템플릿 문장으로 대체한다.
"""
from __future__ import annotations
import json, os, re
import urllib.request

TIMEOUT = 60


def config_from_env():
    return {
        "backend": os.environ.get("JEJU_LLM_BACKEND", "none"),
        "base_url": os.environ.get("JEJU_LLM_BASE_URL", "http://localhost:11434"),
        "api_key": os.environ.get("JEJU_LLM_API_KEY", ""),
        "model": os.environ.get("JEJU_LLM_MODEL", "qwen2.5:3b"),
    }


def _post(url, payload, headers=None):
    req = urllib.request.Request(url, data=json.dumps(payload).encode("utf-8"),
                                 headers={"Content-Type": "application/json", **(headers or {})})
    with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
        return json.loads(r.read().decode("utf-8"))


def chat(cfg: dict, system: str, user: str, temperature=0.1) -> str | None:
    b = cfg.get("backend", "none")
    if b == "none":
        return None
    try:
        if b == "ollama":
            out = _post(cfg["base_url"].rstrip("/") + "/api/chat", {
                "model": cfg["model"], "stream": False, "options": {"temperature": temperature, "num_ctx": 4096},
                "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]})
            return out["message"]["content"]
        if b == "openai":
            base = cfg["base_url"].rstrip("/")
            url = base + ("/chat/completions" if base.endswith("/v1") else "/v1/chat/completions")
            out = _post(url, {"model": cfg["model"], "temperature": temperature,
                              "messages": [{"role": "system", "content": system}, {"role": "user", "content": user}]},
                        {"Authorization": f"Bearer {cfg.get('api_key','')}"})
            return out["choices"][0]["message"]["content"]
    except Exception as e:  # 네트워크·모델 오류 시 규칙 모드로 폴백
        return f"__ERROR__ {type(e).__name__}: {e}"
    return None


PARSE_SYS = """너는 제주 창업 데이터 에이전트의 '질문 해석기'다. 사용자의 한국어 질문을 아래 JSON 하나로만 답한다.
{"intent": "site_check|compare|recommend|region_profile|seasonality|data_find|unknown", "regions": [행정동명...], "industry": 업종명 또는 null}
- regions 는 반드시 주어진 행정동 목록에서만 고른다. industry 는 반드시 주어진 업종 목록에서만 고른다. 모르면 null/[].
- 설명 문장 없이 JSON만 출력한다."""


def llm_parse(cfg, question, hdongs, industries):
    user = f"행정동 목록: {', '.join(hdongs)}\n업종 목록: {', '.join(industries)}\n질문: {question}"
    out = chat(cfg, PARSE_SYS, user)
    if not out or out.startswith("__ERROR__"):
        return None, out
    m = re.search(r"\{.*\}", out, re.S)
    if not m:
        return None, out
    try:
        d = json.loads(m.group(0))
    except Exception:
        return None, out
    regs = [r for r in d.get("regions") or [] if r in hdongs]
    ind = d.get("industry") if d.get("industry") in industries else None
    intent = d.get("intent") if d.get("intent") in {"site_check", "compare", "recommend", "region_profile", "seasonality", "data_find", "unknown"} else "unknown"
    return {"intent": intent, "regions": regs, "industry": ind}, out


SUM_SYS = """너는 제주 창업 데이터 리포트의 '요약 작성자'다. 반드시 지켜라:
1) 아래 FACTS에 있는 값만 인용한다. FACTS에 없는 숫자(추정·계산·연도 포함)를 새로 만들지 않는다.
2) 숫자는 FACTS의 표기 그대로 쓴다. 3) 4문장 이내, 존댓말, 매출 예측이나 단정적 투자 권유 금지.
4) 데이터 기간 한계를 한 번 언급한다. 5) '신호등 종합' 판단과 모순되는 평가를 하지 않고, '적합하다/유망하다/추천한다/성공' 같은 단정 표현을 쓰지 않는다.
6) 모든 문장에 FACTS의 숫자를 최소 1개 넣는다(예: "애월읍 카페의 관광객 비중은 60.9%로 제주 평균의 1.80배입니다."). 숫자 없는 해석 문장은 쓰지 않는다.
7) 한국어로만 쓴다. 지시문이나 FACTS라는 단어를 답에 옮겨 쓰지 않는다."""


def llm_summary(cfg, question, facts_text, feedback=None):
    user = f"질문: {question}\nFACTS:\n{facts_text}"
    if feedback:
        user += f"\n\n이전 답변에 FACTS에 없는 숫자 또는 금지 표현 {feedback} 이(가) 있었다. 그것을 빼고 다시 써라."
    return chat(cfg, SUM_SYS, user, temperature=0.2)
