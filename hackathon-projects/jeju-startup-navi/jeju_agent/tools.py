"""고정 분석 도구 모음. 모든 수치는 여기서만 계산되며, 리포트/LLM은 이 출력만 인용할 수 있다.

각 도구는 ToolResult 를 반환한다:
  facts  : {키: Fact(값, 단위, 설명)}  ← 리포트에 쓰이는 유일한 숫자 원천
  table  : 근거 표(DataFrame)
  chart  : 차트 데이터
  sources: 사용 데이터셋 키, period: 데이터 기간, warnings: 신뢰도 경고
"""
from __future__ import annotations
from dataclasses import dataclass, field
from functools import lru_cache
import numpy as np
import pandas as pd
from .config import PROC_DIR, SMALL_SAMPLE_USERS
from .mappings import INDUSTRIES, SEGMENT_ORDER

def _detect_years():
    """분석 기준연도 자동 결정.
    - 환경변수 JEJU_BASE_YEAR 가 있으면 그 값
    - 없으면 12개월이 모두 있는 연도 중 2019(코로나 이전 마지막 완전 연도)가 있으면 2019, 없으면 가장 최근 완전 연도
    - 비교연도(PREV)는 기준연도-2(없으면 가장 이른 연도), 계절성은 기준연도까지 최대 3개 완전 연도
    센터 보유 최신 카드 데이터(예: 2024~2025)만 넣어도 같은 도구가 그 기간으로 동작하게 하기 위함."""
    import os
    p = PROC_DIR / "sales746.parquet"
    if not p.exists():
        return "2019", "2017", ("2017", "2018", "2019")
    ym = pd.read_parquet(p, columns=["ym"])["ym"].drop_duplicates()
    cnt = ym.str[:4].value_counts()
    full = sorted(y for y, n in cnt.items() if n >= 12)
    if not full:
        full = sorted(cnt.index)
    base = os.environ.get("JEJU_BASE_YEAR") or ("2019" if "2019" in full else full[-1])
    prev = str(int(base) - 2) if str(int(base) - 2) in cnt.index else min(cnt.index)
    season = tuple(y for y in full if int(base) - 2 <= int(y) <= int(base)) or (base,)
    return base, prev, season


BASE_YEAR, PREV_YEAR, SEASON_YEARS = _detect_years()
SEASON_LABEL = f"{SEASON_YEARS[0]}~{SEASON_YEARS[-1]}" if len(SEASON_YEARS) > 1 else SEASON_YEARS[0]


@dataclass
class Fact:
    value: float | int | str
    unit: str = ""
    label: str = ""


@dataclass
class ToolResult:
    name: str
    title: str
    ok: bool = True
    facts: dict = field(default_factory=dict)
    table: pd.DataFrame | None = None
    chart: dict | None = None
    sources: list = field(default_factory=list)
    period: str = ""
    warnings: list = field(default_factory=list)
    notes: list = field(default_factory=list)

    def f(self, key, value, unit="", label=""):
        if isinstance(value, (np.floating, np.integer)):
            value = value.item()
        self.facts[key] = Fact(value, unit, label)
        return value


@lru_cache(maxsize=None)
def T(name: str) -> pd.DataFrame | None:
    p = PROC_DIR / f"{name}.parquet"
    return pd.read_parquet(p) if p.exists() else None


def has(name):
    return (PROC_DIR / f"{name}.parquet").exists()


# 서귀동(법정동)은 중앙·정방·천지동으로 나뉘어 있어 카드 데이터는 '중앙동'에 합산되어 있음
CARD_REGION_FALLBACK = {"정방동": "중앙동", "천지동": "중앙동"}


def card_region(hdong: str, res: ToolResult | None = None) -> str:
    s = T("sales746")
    if hdong in set(s["hdong"].unique()):
        return hdong
    alt = CARD_REGION_FALLBACK.get(hdong)
    if alt and res is not None:
        res.warnings.append(f"카드매출 데이터는 법정동 '서귀동' 단위라 {hdong}은(는) 중앙동·정방동·천지동 합산값(중앙동 표기)으로 대신합니다.")
    return alt or hdong


def period_746():
    s = T("sales746")
    return f"{s['ym'].min()}~{s['ym'].max()}"


def _yr(df, y):
    return df[df["ym"].str.startswith(y)]


# ---------------------------------------------------------------- 1. 매출 개요
def sales_overview(hdong: str, ind: str) -> ToolResult:
    r = ToolResult("sales_overview", "카드 매출 규모와 추세", sources=["746"], period=period_746())
    reg = card_region(hdong, r)
    s = T("sales746"); si = s[s["industry"] == ind]
    loc = si[si["hdong"] == reg]
    if loc.empty:
        r.ok = False; r.notes.append(f"{hdong}의 '{ind}' 카드 매출 기록이 없습니다(표본 없음 또는 업종 미존재).")
        return r
    y = {yy: _yr(loc, yy)["amount"].sum() for yy in (PREV_YEAR, BASE_YEAR)}
    users19 = _yr(loc, BASE_YEAR)["users"].sum()
    r.f("amount_2019", y[BASE_YEAR], "원", f"{BASE_YEAR}년 연간 카드 이용금액")
    r.f("amount_month_avg_2019", y[BASE_YEAR] / max(_yr(s, BASE_YEAR)["ym"].nunique(), 1), "원", f"{BASE_YEAR}년 월평균 카드 이용금액")
    r.f("users_2019", users19, "명(건 기준 누적)", f"{BASE_YEAR}년 연간 이용자수 합계")
    by_reg = _yr(si, BASE_YEAR).groupby("hdong")["amount"].sum().sort_values(ascending=False)
    rank = int(list(by_reg.index).index(reg) + 1) if reg in by_reg.index else None
    r.f("rank_2019", rank, "위", f"제주 {len(by_reg)}개 행정동 중 {BASE_YEAR}년 이용금액 순위")
    r.f("n_regions", len(by_reg), "개", "비교 행정동 수")
    r.f("share_island_2019", 100 * y[BASE_YEAR] / by_reg.sum(), "%", "제주 전체 동일 업종 이용금액 중 비중")
    if y[PREV_YEAR] > 0 and PREV_YEAR != BASE_YEAR:
        g = r.f("growth_17_19", 100 * (y[BASE_YEAR] / y[PREV_YEAR] - 1), "%", f"{PREV_YEAR}→{BASE_YEAR} 연간 이용금액 증감률")
        if abs(g) >= 100:
            r.warnings.append(f"{PREV_YEAR}년 매출 규모가 작아 {PREV_YEAR}→{BASE_YEAR} 증감률이 크게 나타납니다(기저 효과). 증감률보다 금액 자체를 함께 보세요.")
    a19 = loc[loc["ym"].isin(["2019-02", "2019-03", "2019-04"])]["amount"].sum()
    a20 = loc[loc["ym"].isin(["2020-02", "2020-03", "2020-04"])]["amount"].sum()
    if BASE_YEAR == "2019" and a19 > 0 and loc["ym"].max() >= "2020-04":
        r.f("covid_change", 100 * (a20 / a19 - 1), "%", "코로나 초기(2020년 2~4월) 전년 동기 대비 증감률")
        isl19 = si[si["ym"].isin(["2019-02", "2019-03", "2019-04"])]["amount"].sum()
        isl20 = si[si["ym"].isin(["2020-02", "2020-03", "2020-04"])]["amount"].sum()
        r.f("covid_change_island", 100 * (isl20 / isl19 - 1), "%", "같은 기간 제주 전체 동일 업종 증감률")
    m = loc.groupby("ym", as_index=False)["amount"].sum()
    r.chart = {"type": "line", "x": m["ym"].tolist(), "y": (m["amount"] / 1e6).round(1).tolist(), "ylabel": "월 이용금액(백만원)",
               "title": f"{hdong} {ind} 월별 카드 이용금액"}
    r.table = pd.DataFrame({"연도": list(y.keys()), "연간 이용금액(원)": [int(v) for v in y.values()]})
    if BASE_YEAR == "2019" and s["ym"].max() >= "2021-05":  # 허브 연도별 파일(~2021-05) 탑재 시: 코로나 이후 회복도
        m19 = [f"2019-{i:02d}" for i in range(1, 6)]; m21 = [f"2021-{i:02d}" for i in range(1, 6)]
        b19 = loc[loc["ym"].isin(m19)]["amount"].sum(); b21 = loc[loc["ym"].isin(m21)]["amount"].sum()
        i19 = si[si["ym"].isin(m19)]["amount"].sum(); i21 = si[si["ym"].isin(m21)]["amount"].sum()
        if b19 > 0 and i19 > 0:
            r.f("recovery_21", 100 * (b21 / b19 - 1), "%", "2021년 1~5월 이용금액, 2019년 같은 기간 대비 증감률")
            r.f("recovery_21_island", 100 * (i21 / i19 - 1), "%", "제주 전체 같은 업종 2021년 1~5월, 2019년 같은 기간 대비")
    monthly_users = _yr(loc, BASE_YEAR).groupby("ym")["users"].sum()
    if len(monthly_users) and monthly_users.min() < SMALL_SAMPLE_USERS:
        r.warnings.append(f"{BASE_YEAR}년 중 월 이용자수가 {SMALL_SAMPLE_USERS}명 미만인 달이 있어 수치 변동성이 큽니다(표본 적음).")
    return r


# ---------------------------------------------------------------- 2. 고객 구성(도민 vs 관광객)
def customer_mix(hdong: str, ind: str) -> ToolResult:
    r = ToolResult("customer_mix", "고객 구성: 도민 vs 관광객", sources=["746"], period=f"{BASE_YEAR}년")
    reg = card_region(hdong, r)
    s = _yr(T("sales746"), BASE_YEAR); si = s[s["industry"] == ind]
    loc = si[si["hdong"] == reg]
    if loc.empty:
        r.ok = False; r.notes.append("고객 구성 데이터 없음"); return r
    seg = loc.groupby("segment")["amount"].sum().reindex(SEGMENT_ORDER).fillna(0)
    isl = si.groupby("segment")["amount"].sum().reindex(SEGMENT_ORDER).fillna(0)
    shares = 100 * seg / seg.sum(); ishares = 100 * isl / isl.sum()
    keymap = {"도민": "resident", "내국인 관광객": "dom_tourist", "외국인 관광객": "foreign", "법인": "corp"}
    for k in SEGMENT_ORDER:
        r.f(f"share_{keymap[k]}", shares[k], "%", f"{k} 이용금액 비중")
        r.f(f"island_share_{keymap[k]}", ishares[k], "%", f"제주 전체 동일 업종 {k} 비중")
    tour = shares["내국인 관광객"] + shares["외국인 관광객"]; itour = ishares["내국인 관광객"] + ishares["외국인 관광객"]
    r.f("share_tourist", tour, "%", "관광객(내국인+외국인) 이용금액 비중")
    r.f("island_share_tourist", itour, "%", "제주 전체 동일 업종 관광객 비중")
    r.f("tourist_dependency_index", tour / itour if itour > 0 else np.nan, "배", "관광 의존 지수(지역 관광객 비중 ÷ 제주 평균)")
    r.table = pd.DataFrame({"고객": SEGMENT_ORDER, "이 지역(%)": shares.round(1).values, "제주 전체(%)": ishares.round(1).values})
    r.chart = {"type": "bar2", "labels": SEGMENT_ORDER, "a": shares.round(1).tolist(), "b": ishares.round(1).tolist(),
               "a_label": hdong, "b_label": "제주 전체", "ylabel": "이용금액 비중(%)", "title": f"{ind} 고객 구성 ({BASE_YEAR})"}
    r.notes.append("'내국인 관광객'은 데이터의 이용자구분 '내국인'(제주도민 제외 내국인) 기준입니다.")
    return r


# ---------------------------------------------------------------- 3. 계절성
def seasonality(hdong: str, ind: str) -> ToolResult:
    r = ToolResult("seasonality", "계절성(성수기·비수기)", sources=["746"], period=f"{SEASON_LABEL}년 월평균")
    reg = card_region(hdong, r)
    s = T("sales746"); loc = s[(s["industry"] == ind) & (s["hdong"] == reg) & (s["ym"].str[:4].isin(SEASON_YEARS))]
    if loc.empty:
        r.ok = False; r.notes.append("계절성 데이터 없음"); return r
    loc = loc.assign(month=loc["ym"].str[5:7].astype(int))
    by_m = loc.groupby(["ym", "month"])["amount"].sum().groupby("month").mean().reindex(range(1, 13))
    idx = 100 * by_m / by_m.mean()
    peak, low = int(idx.idxmax()), int(idx.idxmin())
    r.f("peak_month", peak, "월", "성수기(지수 최고) 월"); r.f("peak_index", idx[peak], "", "성수기 월 지수(연평균=100)")
    r.f("low_month", low, "월", "비수기(지수 최저) 월"); r.f("low_index", idx[low], "", "비수기 월 지수(연평균=100)")
    r.f("peak_low_ratio", by_m[peak] / by_m[low], "배", "성수기/비수기 월매출 배율")
    r.f("season_cv", 100 * by_m.std() / by_m.mean(), "%", "월별 변동계수(높을수록 계절 편차 큼)")
    tm = loc[loc["segment"].isin(["내국인 관광객", "외국인 관광객"])].groupby("month")["amount"].sum()
    am = loc.groupby("month")["amount"].sum()
    tshare = (100 * tm / am).reindex(range(1, 13))
    r.f("tourist_share_peak_month", tshare[peak], "%", "성수기 월 관광객 비중")
    r.f("tourist_share_low_month", tshare[low], "%", "비수기 월 관광객 비중")
    r.table = pd.DataFrame({"월": range(1, 13), "계절지수": idx.round(1).values, "관광객비중(%)": tshare.round(1).values})
    r.chart = {"type": "bar", "x": [f"{m}월" for m in range(1, 13)], "y": idx.round(1).tolist(), "ylabel": "계절지수(연평균=100)",
               "title": f"{hdong} {ind} 월별 계절지수 ({SEASON_LABEL})", "hline": 100}
    return r


# ---------------------------------------------------------------- 4. 경쟁 점포(2026-09 상가정보)
def shop_cats(ind: str) -> list[str]:
    return INDUSTRIES.get(ind, {}).get("shops", [])


def shop_counts_card_region(cats) -> pd.Series:
    """카드 데이터 지역 단위(정방·천지동→중앙동 합산)에 맞춘 점포 수."""
    sh = T("shops"); m = sh[sh["상권업종소분류명"].isin(cats)]
    return m["행정동명"].map(lambda h: CARD_REGION_FALLBACK.get(h, h)).value_counts()


def competition(hdong: str, ind: str) -> ToolResult:
    r = ToolResult("competition", "현재 경쟁 점포 (2026-09 상가정보)", sources=["shops"], period="2026-09 스냅샷")
    cats = shop_cats(ind)
    if not cats:
        r.ok = False; r.notes.append(f"'{ind}'은(는) 상가정보 업종과 1:1 대응되는 소분류가 없어 경쟁 점포 수를 세지 않습니다."); return r
    sh = T("shops"); m = sh[sh["상권업종소분류명"].isin(cats)]
    cnt = m.groupby("행정동명").size()
    n = int(cnt.get(hdong, 0))
    r.f("shops_now", n, "곳", f"{hdong} 영업 중 동종 점포 수(2026-09)")
    r.f("shops_island", int(cnt.sum()), "곳", "제주 전체 동종 점포 수")
    rk = cnt.rank(ascending=False, method="min")
    r.f("shops_rank", int(rk.get(hdong, len(cnt) + 1)), "위", f"43개 행정동 중 점포 수 순위")
    r.f("shops_share", 100 * n / cnt.sum() if cnt.sum() else 0, "%", "제주 전체 동종 점포 중 비중")
    allshops = sh.groupby("행정동명").size()
    r.f("shops_all_here", int(allshops.get(hdong, 0)), "곳", f"{hdong} 전체 상가업소 수")
    r.f("ind_share_of_local", 100 * n / allshops.get(hdong, 1), "%", f"{hdong} 전체 상가 중 동종 점포 비중")
    # 포화 지수: 점포 비중 ÷ 매출 비중 (>1 이면 매출 대비 점포가 많음)
    s = _yr(T("sales746"), BASE_YEAR); si = s[s["industry"] == ind]
    reg = card_region(hdong)
    sales_share = si[si["hdong"] == reg]["amount"].sum() / si["amount"].sum() if si["amount"].sum() else 0
    cc = shop_counts_card_region(cats)
    if sales_share > 0:
        r.f("saturation_index", (cc.get(reg, 0) / cc.sum()) / sales_share, "배", f"포화 지수 = 점포 비중(2026) ÷ 매출 비중({BASE_YEAR})")
        r.notes.append(f"포화 지수는 시점이 다른 두 데이터(2026 점포, {BASE_YEAR} 매출)를 결합한 참고 지표입니다. 1보다 크면 매출 규모에 비해 점포가 많은 편입니다.")
    sub = m[m["행정동명"] == hdong]["상권업종소분류명"].value_counts()
    r.table = pd.DataFrame({"세부 업종(상가정보 소분류)": sub.index, "점포 수": sub.values})
    top = cnt.sort_values(ascending=False).head(10)
    r.chart = {"type": "barh", "labels": top.index.tolist()[::-1], "values": top.values.tolist()[::-1], "highlight": hdong,
               "xlabel": "점포 수(곳)", "title": f"동종 점포 수 상위 10개 행정동 (2026-09) · 소분류: {', '.join(cats[:3])}{'…' if len(cats) > 3 else ''}"}
    pts = m[m["행정동명"] == hdong][["경도", "위도"]].dropna()
    r.chart["points"] = pts.values.tolist()[:3000]
    return r


# ---------------------------------------------------------------- 5. 유동인구
def footfall(hdong: str) -> ToolResult:
    r = ToolResult("footfall", "유동인구(거주·근무·방문)", sources=["748"])
    f = T("flow748")
    if f is None:
        r.ok = False; r.notes.append("748 데이터 없음"); return r
    fy = BASE_YEAR if not _yr(f, BASE_YEAR).empty else f["ym"].str[:4].max()
    r.period = f"{fy}년 월평균"
    y = _yr(f, fy).groupby("hdong")[["pop_res", "pop_work", "pop_visit"]].mean()
    if hdong not in y.index:
        r.ok = False; r.notes.append(f"{hdong} 유동인구 데이터 없음"); return r
    row = y.loc[hdong]; tot = row.sum()
    r.f("pop_total_month", tot, "인·시간", f"{fy}년 월평균 총 유동인구(정각 측정 누적)")
    r.f("visit_share", 100 * row["pop_visit"] / tot, "%", "방문인구 비중")
    r.f("res_share", 100 * row["pop_res"] / tot, "%", "거주인구 비중")
    r.f("work_share", 100 * row["pop_work"] / tot, "%", "근무인구 비중")
    tots = y.sum(axis=1).sort_values(ascending=False)
    r.f("pop_rank", int(list(tots.index).index(hdong) + 1), "위", f"{len(tots)}개 행정동 중 총 유동인구 순위")
    isl_visit = 100 * y["pop_visit"].sum() / y.values.sum()
    r.f("island_visit_share", isl_visit, "%", "제주 전체 방문인구 비중")
    r.table = pd.DataFrame({"구분": ["거주", "근무", "방문"], "월평균(인·시간)": [int(row["pop_res"]), int(row["pop_work"]), int(row["pop_visit"])]})
    r.notes.append("유동인구는 매시 정각 측정 인구의 월합계(사람 수가 아닌 인·시간 누적)라 지역 간 상대 비교에만 씁니다.")
    return r


# ---------------------------------------------------------------- 6. 주 고객층(성·연령)
AGE_LABEL = {-1: "미상", 10: "10대", 20: "20대", 30: "30대", 40: "40대", 50: "50대", 60: "60대", 70: "70대+"}


def demographics(hdong: str, ind: str) -> ToolResult:
    r = ToolResult("demographics", "주 고객층(성·연령)", sources=["746"], period=f"{BASE_YEAR}년")
    reg = card_region(hdong, r)
    d = T("demo746")
    if "year" in d.columns:
        d = d[d["year"] == BASE_YEAR]
    loc = d[(d["hdong"] == reg) & (d["industry"] == ind) & (d["age"] > 0)]
    if loc.empty:
        r.ok = False; r.notes.append("성·연령 데이터 없음"); return r
    rows = []
    for seg in ["도민", "내국인 관광객"]:
        g = loc[loc["segment"] == seg].groupby(["age", "gender"])["amount"].sum()
        if g.empty:
            continue
        g = 100 * g / g.sum(); top = g.sort_values(ascending=False).head(3)
        k = "res" if seg == "도민" else "tour"
        for i, ((age, gen), v) in enumerate(top.items(), 1):
            rows.append({"고객": seg, "순위": i, "연령·성별": f"{AGE_LABEL.get(int(age), str(age))} {gen}", "비중(%)": round(v, 1)})
            if i == 1:
                r.f(f"top_{k}_group", f"{AGE_LABEL.get(int(age), str(age))} {gen}", "", f"{seg} 1위 고객층")
                r.f(f"top_{k}_share", v, "%", f"{seg} 1위 고객층 비중")
    r.table = pd.DataFrame(rows)
    return r


# ---------------------------------------------------------------- 7. 지역 순위(추천)
def region_rank(ind: str, regions: list[str] | None = None, top: int = 10) -> ToolResult:
    r = ToolResult("region_rank", "행정동별 비교표", sources=["746", "shops", "748"], period=f"매출 {BASE_YEAR} / 점포 2026-09")
    s = T("sales746"); si = s[s["industry"] == ind]
    if si.empty:
        r.ok = False; r.notes.append("업종 데이터 없음"); return r
    a19 = _yr(si, BASE_YEAR).groupby("hdong")["amount"].sum()
    a17 = _yr(si, PREV_YEAR).groupby("hdong")["amount"].sum()
    u19 = _yr(si, BASE_YEAR).groupby(["hdong", "ym"])["users"].sum().groupby("hdong").min()
    seg = _yr(si, BASE_YEAR).pivot_table(index="hdong", columns="segment", values="amount", aggfunc="sum").fillna(0)
    tour = 100 * (seg.get("내국인 관광객", 0) + seg.get("외국인 관광객", 0)) / seg.sum(axis=1)
    sea = si[si["ym"].str[:4].isin(SEASON_YEARS)].assign(month=lambda x: x["ym"].str[5:7])
    mm = sea.groupby(["hdong", "ym", "month"])["amount"].sum().groupby(["hdong", "month"]).mean().unstack()
    ratio = mm.max(axis=1) / mm.min(axis=1).replace(0, np.nan)
    cats = shop_cats(ind)
    cnt = shop_counts_card_region(cats) if cats else pd.Series(dtype=float)
    df = pd.DataFrame({f"{BASE_YEAR} 이용금액(백만원)": (a19 / 1e6).round(1), f"{PREV_YEAR}→{BASE_YEAR} 증감(%)": (100 * (a19 / a17 - 1)).round(1),
                       "관광객 비중(%)": tour.round(1), "성수기/비수기 배율": ratio.round(2)})
    if cats:
        df["동종 점포 수(2026)"] = cnt.reindex(df.index).fillna(0).astype(int)
        share_s = a19 / a19.sum(); share_c = df["동종 점포 수(2026)"] / max(cnt.sum(), 1)
        df["포화 지수"] = (share_c / share_s).round(2)
    df[f"최소 월 이용자수({BASE_YEAR})"] = u19.reindex(df.index).fillna(0).astype(int)
    df = df[df[f"{BASE_YEAR} 이용금액(백만원)"].notna()]
    df.index.name = "행정동"
    if regions:
        df = df.reindex([x for x in [card_region(h) for h in regions] if x in df.index])
    else:
        reliable = df[df[f"최소 월 이용자수({BASE_YEAR})"] >= SMALL_SAMPLE_USERS]
        dropped = len(df) - len(reliable)
        if dropped:
            r.warnings.append(f"월 이용자수가 {SMALL_SAMPLE_USERS}명 미만인 달이 있는 {dropped}개 행정동은 순위에서 제외했습니다(표본 적음).")
        # 투명한 종합점수: 매출 규모 순위(40%) + 성장률 순위(30%) + 포화 지수 낮을수록(30%)
        sc = 0.4 * reliable[f"{BASE_YEAR} 이용금액(백만원)"].rank(pct=True) + 0.3 * reliable[f"{PREV_YEAR}→{BASE_YEAR} 증감(%)"].rank(pct=True)
        if "포화 지수" in reliable:
            sc = sc + 0.3 * (1 - reliable["포화 지수"].rank(pct=True))
        reliable = reliable.assign(**{"종합점수": (100 * sc / (1.0 if "포화 지수" in reliable else 0.7)).round(1)})
        df = reliable.sort_values("종합점수", ascending=False).head(top)
        r.notes.append(f"종합점수 = {BASE_YEAR} 매출 규모 백분위×0.4 + {PREV_YEAR}→{BASE_YEAR} 성장률 백분위×0.3 + (1−포화지수 백분위)×0.3 (100점 환산). 가중치는 화면에 공개된 고정값입니다.")
    for i, (h, row) in enumerate(df.iterrows(), 1):
        if i <= 5:
            r.f(f"r{i}_name", h, "", f"{i}위 행정동")
            r.f(f"r{i}_amount", row[f"{BASE_YEAR} 이용금액(백만원)"], "백만원", f"{h} {BASE_YEAR} 이용금액")
            r.f(f"r{i}_growth", row[f"{PREV_YEAR}→{BASE_YEAR} 증감(%)"], "%", f"{h} {PREV_YEAR}→{BASE_YEAR} 증감")
            r.f(f"r{i}_tourist", row["관광객 비중(%)"], "%", f"{h} 관광객 비중")
            if "동종 점포 수(2026)" in row:
                r.f(f"r{i}_shops", row["동종 점포 수(2026)"], "곳", f"{h} 동종 점포 수")
            if "포화 지수" in row:
                r.f(f"r{i}_sat", row["포화 지수"], "배", f"{h} 포화 지수")
            if "종합점수" in row:
                r.f(f"r{i}_score", row["종합점수"], "점", f"{h} 종합점수")
    r.table = df.reset_index()
    r.chart = {"type": "barh", "labels": df.index.tolist()[::-1], "values": df[f"{BASE_YEAR} 이용금액(백만원)"].tolist()[::-1],
               "xlabel": f"{BASE_YEAR} 이용금액(백만원)", "title": f"{ind}: 행정동별 {BASE_YEAR} 카드 이용금액"}
    return r


# ---------------------------------------------------------------- 8. 지역 프로필(업종 특화)
def region_profile(hdong: str) -> ToolResult:
    r = ToolResult("region_profile", "이 지역에서 매출이 큰·특화된 업종", sources=["746", "shops"], period=f"{BASE_YEAR}년 / 2026-09")
    reg = card_region(hdong, r)
    s = _yr(T("sales746"), BASE_YEAR)
    loc = s[s["hdong"] == reg].groupby("industry")["amount"].sum()
    if loc.empty:
        r.ok = False; r.notes.append("지역 데이터 없음"); return r
    isl = s.groupby("industry")["amount"].sum()
    lq = (loc / loc.sum()) / (isl / isl.sum())
    tour = s[(s["hdong"] == reg)].pivot_table(index="industry", columns="segment", values="amount", aggfunc="sum").fillna(0)
    tshare = 100 * (tour.get("내국인 관광객", 0) + tour.get("외국인 관광객", 0)) / tour.sum(axis=1)
    df = pd.DataFrame({f"{BASE_YEAR} 이용금액(백만원)": (loc / 1e6).round(1), "지역 내 비중(%)": (100 * loc / loc.sum()).round(1),
                       "특화도(LQ)": lq.round(2), "관광객 비중(%)": tshare.round(1)}).sort_values(f"{BASE_YEAR} 이용금액(백만원)", ascending=False)
    df = df[~df.index.isin(["정기 항공 운송업", "내항 여객 운송업", "기타 갬블링 및 베팅업", "면세점", "골프장 운영업", "기타 대형 종합 소매업", "버스 운송업", "택시 운송업"])]
    df.index.name = "업종"
    top = df.head(10)
    for i, (k, row) in enumerate(top.head(5).iterrows(), 1):
        r.f(f"top{i}_ind", k, "", f"매출 {i}위 업종"); r.f(f"top{i}_amount", row[f"{BASE_YEAR} 이용금액(백만원)"], "백만원", f"{k} {BASE_YEAR} 이용금액")
        r.f(f"top{i}_lq", row["특화도(LQ)"], "배", f"{k} 특화도")
    spec = df[(df["특화도(LQ)"] >= 1.2) & (df[f"{BASE_YEAR} 이용금액(백만원)"] >= 100)].sort_values("특화도(LQ)", ascending=False).head(5)
    for i, (k, row) in enumerate(spec.iterrows(), 1):
        r.f(f"spec{i}_ind", k, "", f"특화 업종 {i}"); r.f(f"spec{i}_lq", row["특화도(LQ)"], "배", f"{k} 특화도")
    r.table = top.reset_index()
    r.chart = {"type": "barh", "labels": top.index.tolist()[::-1], "values": top[f"{BASE_YEAR} 이용금액(백만원)"].tolist()[::-1],
               "xlabel": f"{BASE_YEAR} 이용금액(백만원)", "title": f"{hdong} 매출 상위 업종 ({BASE_YEAR})"}
    r.notes.append("특화도(LQ) = 지역 내 업종 비중 ÷ 제주 전체 업종 비중. 1.2 이상이면 이 지역에 특화된 업종으로 봅니다(운송·면세·골프 등 비창업형 업종 제외).")
    return r


# ---------------------------------------------------------------- 9. 데이터 교차검증
def cross_check(hdong: str, ind: str | None) -> ToolResult:
    r = ToolResult("cross_check", "데이터 교차검증", sources=["746", "758", "748"], period=f"{BASE_YEAR}년")
    s = _yr(T("sales746"), BASE_YEAR)
    reg = card_region(hdong)
    if has("sales758"):
        b = _yr(T("sales758"), BASE_YEAR)
        q746 = s[s["hdong"] == reg]; q758 = b[b["hdong"] == reg]
        if ind:
            q746 = q746[q746["industry"] == ind]; q758 = q758[q758["industry"] == ind]
        a, c = q746["amount"].sum(), q758["amount"].sum()
        if c > 0:
            r.f("match_746_758", 100 * min(a, c) / max(a, c), "%", "746(법정동→행정동 변환) vs 758(행정동 원본) 이용금액 일치율")
        # 전체 셀 일치율
        x = s.groupby(["hdong", "industry"])["amount"].sum(); y = b.groupby(["hdong", "industry"])["amount"].sum()
        j = pd.concat([x.rename("a"), y.rename("b")], axis=1).dropna()
        exact = (np.isclose(j["a"], j["b"], rtol=1e-6)).mean() * 100
        r.f("cells_exact_match", exact, "%", "전체 행정동×업종 셀 중 746=758 정확히 일치하는 비율")
        r.f("cells_compared", len(j), "개", "비교한 셀 수")
    c = T("city_stores746")
    if c is not None:
        r.notes.append("746의 '매장수'는 같은 월·업종이면 행정시 안의 모든 읍면동에서 값이 같습니다(행정시 단위 값). 그래서 읍면동별 '매장당 매출'은 계산하지 않고, 경쟁 점포 수는 2026-09 상가정보로 셉니다.")
    r.notes.append("수치 검증: 리포트의 모든 숫자는 도구 출력값 목록과 자동 대조되며, 목록에 없는 숫자가 있으면 해당 문장을 제거하고 템플릿 문장으로 바꿉니다.")
    return r


# ---------------------------------------------------------------- 10. 최근 추세(1048, 로그인 데이터)
def _norm_ind(x: str) -> str:
    import re
    return re.sub(r"[^가-힣A-Za-z0-9]", "", str(x))


def recent_trend(ind: str) -> ToolResult:
    """제주 전체 같은 업종의 최근 추세(허브 #1048, 2018-01~최신). 코로나 전(2019) 대비 최근 완전 연도와 최신 반기를 비교."""
    r = ToolResult("recent_trend", "업종 전체 최근 추세 (제주 전체)", sources=["1048"])
    d = T("card1048")
    if d is None:
        r.ok = False
        r.notes.append("허브 #1048 '업종별 성별 카드 이용 정보'(2018-01~2025-06)는 jejudatahub.net 로그인 후 다운로드할 수 있어 아직 포함되지 않았습니다. "
                       "data/raw 에 넣고 '데이터 준비'를 다시 실행하면 이 항목이 자동으로 채워집니다.")
        return r
    di = d[d["industry"].map(_norm_ind) == _norm_ind(ind)]
    if di.empty:
        r.ok = False; r.notes.append("1048에 같은 업종명이 없습니다."); return r
    r.period = f"{d['ym'].min()}~{d['ym'].max()}"
    di = di.assign(y=di["ym"].str[:4], m=di["ym"].str[5:7].astype(int))
    nmon = d.assign(y=d["ym"].str[:4]).groupby("y")["ym"].nunique()
    full = sorted(y for y, n in nmon.items() if n >= 12)
    if "2019" not in full or len(full) < 2:
        r.ok = False; r.notes.append("비교할 완전 연도가 부족합니다."); return r
    last = full[-1]
    yr = di[di["y"].isin(full)].groupby("y")["amount"].sum()
    seg = di[di["y"].isin(full)].pivot_table(index="y", columns="segment", values="amount", aggfunc="sum").fillna(0)
    tour = seg.get("내국인 관광객", 0) + seg.get("외국인 관광객", 0)
    res_ = seg.get("도민", 0)
    r.f("trend_last_year", str(last), "", "최근 완전 연도")
    r.f("amt_2019_isl", yr["2019"], "원", "제주 전체 같은 업종 2019년 카드 이용금액")
    r.f("amt_last_isl", yr[last], "원", f"제주 전체 같은 업종 {last}년 카드 이용금액")
    if yr["2019"] > 0:
        r.f("growth_19_last", 100 * (yr[last] / yr["2019"] - 1), "%", f"제주 전체 같은 업종 2019→{last} 이용금액 증감률")
    if isinstance(res_, pd.Series) and res_["2019"] > 0:
        r.f("res_growth_19_last", 100 * (res_[last] / res_["2019"] - 1), "%", f"도민 이용금액 2019→{last} 증감률")
    if isinstance(tour, pd.Series) and tour["2019"] > 0:
        r.f("tour_growth_19_last", 100 * (tour[last] / tour["2019"] - 1), "%", f"관광객 이용금액 2019→{last} 증감률")
    tot = seg.sum(axis=1)
    r.f("tour_share_2019_isl", 100 * tour["2019"] / tot["2019"], "%", "2019년 관광객 비중(제주 전체 같은 업종)")
    r.f("tour_share_last_isl", 100 * tour[last] / tot[last], "%", f"{last}년 관광객 비중(제주 전체 같은 업종)")
    # 성별: 성별이 확인된 이용금액 중 여성 비중(2019 vs 최근 완전 연도)
    gd = di[di["y"].isin(["2019", last]) & di["gender"].isin(["여성", "남성"])].pivot_table(index="y", columns="gender", values="amount", aggfunc="sum")
    if {"여성", "남성"} <= set(gd.columns) and {"2019", last} <= set(gd.index):
        r.f("female_share_2019", 100 * gd.loc["2019", "여성"] / gd.loc["2019"].sum(), "%", "2019년 여성 이용금액 비중(성별 확인분)")
        r.f("female_share_last", 100 * gd.loc[last, "여성"] / gd.loc[last].sum(), "%", f"{last}년 여성 이용금액 비중(성별 확인분)")
    # 최신 연도 부분 기간(예: 2025년 1~6월) vs 전년 같은 기간
    latest_y = d["ym"].max()[:4]
    if latest_y not in full:
        months = sorted(d[d["ym"].str.startswith(latest_y)]["ym"].str[5:7].astype(int).unique())
        cur = di[(di["y"] == latest_y) & di["m"].isin(months)]["amount"].sum()
        prv = di[(di["y"] == str(int(latest_y) - 1)) & di["m"].isin(months)]["amount"].sum()
        if prv > 0:
            r.f("ytd_months", len(months), "개월", f"{latest_y}년 집계 개월 수")
            r.f("ytd_growth", 100 * (cur / prv - 1), "%", f"{latest_y}년 1~{months[-1]}월 전년 동기 대비 증감률")
    r.table = pd.DataFrame({"연도": list(seg.index), "도민(백만원)": (res_ / 1e6).round(1).values if isinstance(res_, pd.Series) else 0,
                            "관광객(백만원)": (tour / 1e6).round(1).values, "합계(백만원)": (tot / 1e6).round(1).values,
                            "관광객 비중(%)": (100 * tour / tot).round(1).values})
    r.chart = {"type": "bar2", "labels": list(seg.index), "a": (res_ / 1e6).round(1).tolist() if isinstance(res_, pd.Series) else [],
               "b": (tour / 1e6).round(1).tolist(), "a_label": "도민", "b_label": "관광객(내국인+외국인)", "ylabel": "연간 이용금액(백만원)",
               "title": f"제주 전체 {ind} 연도별 이용금액 (허브 #1048)"}
    r.notes.append("허브 #1048은 제주 전체(읍면동 구분 없음) 업종별 카드 이용 데이터라, 지역별 분석 기간(#746) 이후의 업종 흐름을 보여주는 보조 지표입니다.")
    return r
