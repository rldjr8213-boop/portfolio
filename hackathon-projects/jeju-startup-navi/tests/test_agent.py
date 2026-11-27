"""pytest 회귀 테스트: python -m pytest -q tests"""
import json, sys
from pathlib import Path
import pytest
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from jeju_agent import agent as A, tools as TL
from jeju_agent.agent import run
from jeju_agent.verify import check_text

QS = json.loads((ROOT / "tests/questions.json").read_text(encoding="utf-8"))
GOLD_P = ROOT / "tests/golden_facts.json"
GOLD = json.loads(GOLD_P.read_text(encoding="utf-8")) if GOLD_P.exists() else {}
NONE = {"backend": "none"}


@pytest.mark.parametrize("t", QS, ids=[str(t["id"]) for t in QS])
def test_fixed_questions(t):
    r = run(t["q"], NONE, make_charts=False)
    assert r.intent["intent"] == t["intent"]
    assert r.intent["regions"] == t["regions"]
    assert r.intent["industry"] == t["industry"]
    assert r.verification["report"]["passed"], r.verification["report"]["unverified"]
    if t["intent"] not in ("data_find", "unknown"):
        assert any(x.ok for x in r.tool_results.values())
        assert "데이터 기준 안내" in r.markdown  # 기간 배너 필수
    if t["q"] in GOLD:  # 재현성: 저장된 기대 수치와 동일해야 함
        facts = {k: v for k, v in r.facts_flat().items() if "_tbl_" not in k}
        for k, v in GOLD[t["q"]].items():
            if isinstance(v, float):
                assert facts[k] == pytest.approx(v, rel=1e-9, abs=1e-9), k
            else:
                assert facts[k] == v, k


def test_deterministic():
    a = run("애월에 카페 내도 될까?", NONE, make_charts=False).facts_flat()
    b = run("애월에 카페 내도 될까?", NONE, make_charts=False).facts_flat()
    assert a == b


def test_verifier_catches_fabricated_number():
    r = run("애월에 카페 내도 될까?", NONE, make_charts=False)
    facts = {f"{tn}.{k}": f for tn, x in r.tool_results.items() for k, f in x.facts.items()}
    assert check_text("애월읍 카페 이용금액은 7.4억 원입니다.", facts)["passed"]
    assert not check_text("애월읍 카페 이용금액은 9.9억 원입니다.", facts)["passed"]


def test_llm_hallucination_is_rejected(monkeypatch):
    calls = []
    def fake_summary(cfg, q, facts_text, feedback=None):
        calls.append(feedback)
        return "애월읍 카페 매출은 연 12.3억 원으로 매우 큽니다." if feedback is None else "애월읍 카페 2019년 이용금액은 7.4억 원이며, 관광객 비중은 60.9%입니다. 데이터는 2017-01~2020-04 기준입니다."
    monkeypatch.setattr(A, "llm_summary", fake_summary)
    r = run("애월에 카페 내도 될까?", {"backend": "ollama", "base_url": "http://x", "model": "fake"}, make_charts=False)
    assert len(calls) == 2 and calls[1] == ["12.3"]          # 1차 답변의 근거 없는 숫자를 잡아 재생성 요청
    assert "AI 요약" in r.markdown and "12.3" not in r.markdown


def test_llm_double_failure_falls_back(monkeypatch):
    monkeypatch.setattr(A, "llm_summary", lambda *a, **k: "매출이 99.9% 늘어날 것입니다.")
    r = run("애월에 카페 내도 될까?", {"backend": "ollama", "base_url": "http://x", "model": "fake"}, make_charts=False)
    assert "AI 요약" not in r.markdown and "99.9" not in r.markdown
    assert r.verification["report"]["passed"]


def test_llm_unreachable_falls_back():
    r = run("애월에 카페 내도 될까?", {"backend": "ollama", "base_url": "http://127.0.0.1:9", "model": "x"}, make_charts=False)
    assert r.verification["report"]["passed"] and "AI 요약" not in r.markdown


def test_store_count_is_city_level():
    """746 '매장수'가 행정시 단위 값임을 데이터로 확인(읍면동 매장당 매출 계산 금지 근거)."""
    c = TL.T("city_stores746")
    assert c.groupby(["ym", "sigungu", "industry"]).size().max() == 1


def test_cross_dataset_consistency():
    r = TL.cross_check("애월읍", None)
    assert r.facts["cells_exact_match"].value >= 95


def test_unit_mismatch_is_caught():
    """계절지수(단위 없음) 73.2 같은 값을 '%'로 바꿔 쓰면 숫자는 같아도 실패해야 한다."""
    r = run("성산 숙박업 비수기는 언제야?", NONE, make_charts=False)
    facts = {f"{tn}.{k}": f for tn, x in r.tool_results.items() for k, f in x.facts.items()}
    low = facts["seasonality.low_index"].value
    assert check_text(f"비수기 계절지수는 {low:.1f}입니다.", facts)["passed"]
    assert not check_text(f"비수기 매출은 성수기의 {low:.1f}%입니다.", facts)["passed"]


def test_llm_sentence_filter_drops_unanchored_and_mixed_language():
    from jeju_agent.agent import _filter_sentences
    from jeju_agent.tools import Fact
    facts = {"a.share": Fact(60.9, "%", "관광객 비중")}
    s = "애월읍 카페의 관광객 비중은 60.9%입니다. 도민 고객층이 주요 고객층입니다. 另一方面 60.9%입니다. 카페가 유망합니다 60.9%."
    kept, dropped = _filter_sentences(s, facts, "")
    assert kept == ["애월읍 카페의 관광객 비중은 60.9%입니다."]
    assert len(dropped) == 3


def test_llm_comparison_direction_check():
    from jeju_agent.agent import _cmp_ok
    assert _cmp_ok("애월읍 카페의 관광객 비중이 60.9%로, 한림읍 카페의 58.8%보다 높습니다.")
    assert _cmp_ok("코로나 초기 증감률이 -23.6%로, 전체 동일 업종의 -8.5%보다 낮습니다.")
    assert not _cmp_ok("이 시기는 관광객 비중이 13.5%로 비수기인 2월의 15.6%보다 높습니다.")


def test_llm_sentence_filter_drops_bare_lists_and_predictions():
    from jeju_agent.agent import _filter_sentences
    from jeju_agent.tools import Fact
    facts = {"r": Fact(3, "위", "순위"), "x": Fact(2.06, "배", "성수기/비수기")}
    kept, _ = _filter_sentences("1. 2. 3.\n성수기 매출이 비수기의 2.06배로 성장할 것으로 보입니다.", facts, "1 2 3")
    assert kept == []


# ---------------- 센터 데이터 호환(1-07/1-08 카드 이용 현황(읍면동), 1-17 업종별 매장 수)
def test_center_schema_classify_and_normalize():
    """센터 컬럼 구조(대회 안내 기준)를 746 표준 컬럼으로 바꾸는지 확인. 값은 형식 확인용 임의 값(실데이터 아님)."""
    import pandas as pd
    from jeju_agent.data_prep import classify, normalize_card_columns
    cols = ["base_year_month", "city", "area_type", "bjd", "biz_cd", "biz_nm", "user_type", "tour_type", "age", "sex", "user_cnt", "use_cnt", "use_amt"]
    assert classify(cols) == "746"
    assert classify(["base_year_month", "dstrct_se"] + cols[1:]) == "746"
    assert classify(["base_year_month", "city", "owner_gb", "biz_cd", "biz_nm", "store_cnt"]) == "center_stores"
    d = pd.DataFrame([["209901", "서귀포시", "읍면", "표선면", "T0000", "슈퍼마켓", "내국인", "개별", "30", "남성", "7", "9", "***"]], columns=cols)
    n = normalize_card_columns(d)
    assert {"년월", "시도명", "읍면동명", "업종명", "이용자 구분", "연령대", "성별", "이용자수", "이용금액"} <= set(n.columns)
    assert n.loc[0, "년월"] == "2099-01"


def test_center_format_gives_identical_aggregates(tmp_path):
    """같은 746 원본 행을 센터 영문 컬럼·YYYYMM 형식으로 바꿔 넣어도 집계 결과가 완전히 같아야 한다(원본 있을 때만)."""
    import pandas as pd
    from jeju_agent.config import RAW_DIR
    from jeju_agent.data_prep import prep_746, read_csv_any
    from jeju_agent.tools import T
    src = RAW_DIR / "dg_746.csv"
    if not src.exists():
        pytest.skip("원본 746 CSV 없음(제출본은 집계 데이터만 동봉)")
    raw = read_csv_any(src, nrows=60000)
    a = tmp_path / "a.csv"; raw.to_csv(a, index=False, encoding="utf-8-sig")
    inv = {"년월": "base_year_month", "시도명": "city", "지역구분": "area_type", "읍면동명": "bjd", "업종코드": "biz_cd", "업종명": "biz_nm",
           "이용자 구분": "user_type", "관광구분": "tour_type", "연령대": "age", "성별": "sex", "이용자수": "user_cnt", "이용건수": "use_cnt", "이용금액": "use_amt"}
    c = raw[list(inv)].rename(columns=inv); c["base_year_month"] = c["base_year_month"].str.replace("-", "")
    b = tmp_path / "b.csv"; c.to_csv(b, index=False, encoding="utf-8-sig")
    bm = T("bjd_map")
    sa = prep_746([a], bm)[0].sort_values(["ym", "hdong", "industry", "segment"]).reset_index(drop=True)
    sb = prep_746([b], bm)[0].sort_values(["ym", "hdong", "industry", "segment"]).reset_index(drop=True)
    pd.testing.assert_frame_equal(sa[["ym", "hdong", "industry", "segment", "amount"]], sb[["ym", "hdong", "industry", "segment", "amount"]])


def test_base_year_auto_detect(tmp_path, monkeypatch):
    """2019가 없는 최신 데이터만 있으면 가장 최근 완전 연도를 기준연도로 쓴다."""
    import pandas as pd
    import jeju_agent.tools as TL
    yms = [f"{y}-{m:02d}" for y in (2023, 2024, 2025) for m in range(1, 13)][:-6]  # 2025는 6개월만
    pd.DataFrame({"ym": yms}).to_parquet(tmp_path / "sales746.parquet")
    monkeypatch.setattr(TL, "PROC_DIR", tmp_path)
    monkeypatch.delenv("JEJU_BASE_YEAR", raising=False)
    assert TL._detect_years() == ("2024", "2023", ("2023", "2024"))
    monkeypatch.setenv("JEJU_BASE_YEAR", "2023")
    assert TL._detect_years()[0] == "2023"


def test_recent_trend_1048_and_recovery():
    """허브 #1048 최근 흐름·2021 회복률: 데이터가 있을 때 값의 일관성 확인(없으면 건너뜀)."""
    from jeju_agent import tools as TL
    if TL.T("card1048") is None:
        pytest.skip("1048 데이터 없음")
    r = TL.recent_trend("비알콜 음료점업")
    assert r.ok
    f = r.facts
    assert f["trend_last_year"].value >= "2024"
    g = 100 * (f["amt_last_isl"].value / f["amt_2019_isl"].value - 1)
    assert abs(g - f["growth_19_last"].value) < 1e-6
    assert 0 < f["tour_share_last_isl"].value < 100 and 0 < f["female_share_last"].value < 100
    s = TL.sales_overview("애월읍", "비알콜 음료점업")
    if TL.T("sales746")["ym"].max() >= "2021-05":
        assert "recovery_21" in s.facts and "recovery_21_island" in s.facts
