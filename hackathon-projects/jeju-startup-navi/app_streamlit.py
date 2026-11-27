"""제주 창업 데이터 내비 — 로컬 웹 UI (Streamlit). 실행: streamlit run app_streamlit.py"""
import os, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent))
import streamlit as st
from jeju_agent.agent import run, EXAMPLES
from jeju_agent.report import to_html
from jeju_agent.catalog import CURATED, STATUS_LABEL, curated_status, search_hub, _live_period
from jeju_agent.config import PROC_DIR

st.set_page_config(page_title="제주 창업 데이터 내비", page_icon="🍊", layout="wide")


def esc(t: str) -> str:
    """Streamlit 마크다운에서 '~'가 취소선으로 바뀌지 않도록 이스케이프."""
    return t.replace("~", "\\~")


if not (PROC_DIR / "sales746.parquet").exists():
    st.error("분석용 데이터가 없습니다. `prepare_data.bat`(또는 `python -m jeju_agent.data_prep`)을 먼저 실행하세요. 자세한 내용은 README 참고.")
    st.stop()

with st.sidebar:
    st.header("⚙️ 설정")
    mode = st.radio("AI 모드", ["기본(오프라인·규칙 기반)", "로컬 소형 LLM (Ollama)", "외부/호환 API (OpenAI 호환)"], index=0,
                    help="기본 모드는 인터넷·GPU 없이 동작합니다. LLM 모드는 질문 해석 보조와 요약 문장 작성에만 쓰이며, 숫자는 항상 검증됩니다.")
    cfg = {"backend": "none"}
    if mode.startswith("로컬"):
        cfg = {"backend": "ollama", "base_url": st.text_input("Ollama 주소", os.environ.get("JEJU_LLM_BASE_URL", "http://localhost:11434")),
               "model": st.text_input("모델", os.environ.get("JEJU_LLM_MODEL", "qwen2.5:3b"))}
    elif mode.startswith("외부"):
        cfg = {"backend": "openai", "base_url": st.text_input("Base URL", os.environ.get("JEJU_LLM_BASE_URL", "https://api.openai.com/v1")),
               "model": st.text_input("모델", os.environ.get("JEJU_LLM_MODEL", "gpt-4o-mini")),
               "api_key": st.text_input("API Key", os.environ.get("JEJU_LLM_API_KEY", ""), type="password")}
    st.divider()
    st.subheader("📚 탑재 데이터")
    for it in CURATED[:5]:
        st.caption(esc(f"{STATUS_LABEL.get(curated_status(it), '⚠️ 파일 없음')} · {it['title']} ({_live_period(it)})"))
    st.caption("새 버전 데이터는 jejudatahub.net에서 내려받아 data/raw 에 넣고 데이터 준비를 실행하면 자동 반영")

st.title("🍊 제주 창업 데이터 내비")
st.markdown("**질문 한 줄**이면 에이전트가 제주 데이터를 **찾고 → 분석하고 → 검증된 숫자만으로** 리포트를 만듭니다. 인터넷 없이도 동작합니다.")

qp = st.query_params.get("q")
if "q" not in st.session_state:
    st.session_state.q = qp or EXAMPLES[0]
cols = st.columns(len(EXAMPLES))
for c, ex in zip(cols, EXAMPLES):
    if c.button(ex, use_container_width=True):
        st.session_state.q = ex
q = st.text_input("무엇이 궁금하세요? (예: 애월에 카페 내도 될까?)", key="q")
go = st.button("🔎 분석하기", type="primary")

auto = bool(qp) and "res" not in st.session_state  # 주소창 ?q=질문 으로 바로 실행(북마크·시연용)
if (go or auto) and q.strip():
    with st.spinner("에이전트가 데이터를 찾고 분석하는 중..."):
        res = run(q.strip(), cfg)
    st.session_state.res = res

res = st.session_state.get("res")
if res:
    v = res.verification["report"]
    c1, c2, c3, c4 = st.columns(4)
    c1.metric("의도", {"site_check": "입지 점검", "compare": "지역 비교", "recommend": "지역 추천", "region_profile": "지역 프로필",
                     "seasonality": "계절성", "data_find": "데이터 찾기", "compare_regions": "지역 프로필", "unknown": "도움말"}.get(res.intent["intent"], res.intent["intent"]))
    c2.metric("사용 데이터", f"{sum(d['status']=='local' for d in res.datasets)}종")
    c3.metric("수치 검증", "통과 ✅" if v["passed"] else f"미검증 {len(v['unverified'])}개")
    c4.metric("처리 시간", f"{res.elapsed}초")
    tab1, tab2, tab3, tab4 = st.tabs(["📄 리포트", "📊 차트", "🧭 에이전트 작업 로그", "🗂 데이터 찾기"])
    with tab1:
        st.markdown(esc(res.markdown))
        html = to_html(res.markdown, res.charts, title=res.question)
        st.download_button("⬇️ 리포트 저장(HTML, 인쇄용)", html.encode("utf-8"), file_name="jeju_report.html", mime="text/html")
    with tab2:
        if not res.charts:
            st.info("이 질문에는 차트가 없습니다.")
        for cap, p in res.charts:
            st.image(p, caption=cap)
    with tab3:
        for t in res.trace:
            st.markdown(esc(f"**{t['step']}** — {t['detail']}"))
        with st.expander("도구 출력 수치(리포트가 인용할 수 있는 유일한 숫자)"):
            st.json({k: v for k, v in res.facts_flat().items() if "_tbl_" not in k})
    with tab4:
        st.markdown("**에이전트가 고른 데이터셋**")
        for d in res.datasets:
            st.markdown(esc(f"- {STATUS_LABEL.get(d['status'], '⚠️ 파일 없음')} **{d['title']}** — {d['source']} · {d['period']}  \n  ↳ 한계: {d['limits']}"))
        if res.hub_hits:
            st.markdown("**제주데이터허브 공개 목록(1,258건)에서 찾은 관련 데이터**")
            for h in res.hub_hits:
                st.markdown(esc(f"- [{h['id']}] [{h['title']}]({h['url']}) · {h['period']} · {h['types']}"))
    st.caption(esc(f"※ 본 결과는 과거 카드 데이터(지역별 {_live_period(CURATED[0]).split(' ')[0]})와 2026-09 상가정보 등에 기반한 참고자료이며, 매출을 예측하거나 투자를 권유하지 않습니다."))
