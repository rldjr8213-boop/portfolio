"""기획서·결과 설명자료용 분석 그림 생성 (실데이터). 사용: python scripts/make_figures.py"""
import sys, json
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
import pandas as pd, numpy as np
import matplotlib.pyplot as plt
from jeju_agent.charts import setup_font, COL, COL2, HL
from jeju_agent import tools as TL

OUT = ROOT / "docs/figures"; OUT.mkdir(parents=True, exist_ok=True)
setup_font()
s = TL.T("sales746"); s19 = s[s["ym"].str.startswith("2019")]
stats = {}

# 1) 업종별 관광객 비중 (제주 전체, 2019) — 도민 상권 vs 관광 상권
seg = s19.pivot_table(index="industry", columns="segment", values="amount", aggfunc="sum").fillna(0)
tot = seg.sum(axis=1)
tour = 100 * (seg.get("내국인 관광객", 0) + seg.get("외국인 관광객", 0)) / tot
keep = tot[tot > 5e9].index
t = tour[keep].sort_values()
excl = ["정기 항공 운송업", "내항 여객 운송업", "기타 갬블링 및 베팅업", "버스 운송업", "택시 운송업"]
t = t[~t.index.isin(excl)]
fig, ax = plt.subplots(figsize=(7.5, 6.5), dpi=130)
ax.barh(t.index, t.values, color=[HL if v >= 50 else COL for v in t.values])
for i, v in enumerate(t.values): ax.text(v, i, f" {v:.0f}%", va="center", fontsize=7)
ax.set_xlabel("관광객(내국인+외국인) 이용금액 비중(%)"); ax.tick_params(axis="y", labelsize=7)
ax.set_title("업종별 관광객 매출 비중 — 제주 전체, 2019 (746 데이터)", fontsize=10); ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout(); fig.savefig(OUT / "fig1_tourist_share_by_industry.png"); plt.close(fig)
stats["tourist_share_cafe_island"] = round(float(tour.get("비알콜 음료점업")), 1)
stats["tourist_share_by_industry_2019"] = {k: round(float(v), 1) for k, v in t.sort_values(ascending=False).items()}

# 2) 카페: 행정동별 관광객 비중 vs 포화지수 (746 2019 + 상가정보 2026-09)
rr = TL.region_rank("비알콜 음료점업", regions=sorted(set(s["hdong"]))).table
rr = rr[rr["최소 월 이용자수(2019)"] >= 30]
fig, ax = plt.subplots(figsize=(7.5, 5), dpi=130)
sz = 20 + 400 * rr["2019 이용금액(백만원)"] / rr["2019 이용금액(백만원)"].max()
ax.scatter(rr["관광객 비중(%)"], rr["포화 지수"], s=sz, color=COL, alpha=0.6, edgecolor="white")
for _, r in rr.iterrows():
    if r["포화 지수"] > 1.5 or r["관광객 비중(%)"] > 55 or r["2019 이용금액(백만원)"] > 1500:
        ax.annotate(r["행정동"], (r["관광객 비중(%)"], r["포화 지수"]), fontsize=7, xytext=(3, 3), textcoords="offset points")
ax.axhline(1, color="#888", ls="--", lw=1); ax.set_xlabel("관광객 매출 비중(%) · 2019"); ax.set_ylabel("포화 지수 (점포 비중 2026 ÷ 매출 비중 2019)")
ax.set_title("카페: 관광 의존도와 경쟁 포화 — 원 크기 = 2019 매출", fontsize=10); ax.spines[["top", "right"]].set_visible(False)
fig.tight_layout(); fig.savefig(OUT / "fig2_cafe_tourism_vs_saturation.png"); plt.close(fig)
stats["cafe_regions_plotted"] = int(len(rr)); stats["cafe_saturated_regions"] = int((rr["포화 지수"] > 1.2).sum())

# 3) 계절성: 관광 의존 업종 vs 도민 업종 (제주 전체 2017~2019 월 지수)
fig, ax = plt.subplots(figsize=(7.5, 3.6), dpi=130)
for ind, c in [("여관업", HL), ("비알콜 음료점업", COL), ("슈퍼마켓", COL2)]:
    x = s[(s["industry"] == ind) & (s["ym"].str[:4].isin(["2017", "2018", "2019"]))].groupby("ym")["amount"].sum()
    m = x.groupby(x.index.str[5:7]).mean(); idx = 100 * m / m.mean()
    ax.plot(range(1, 13), idx.values, marker="o", ms=3, color=c, label=ind)
    stats[f"season_ratio_{ind}"] = round(float(m.max() / m.min()), 2)
ax.axhline(100, color="#888", ls="--", lw=1); ax.set_xticks(range(1, 13)); ax.set_xticklabels([f"{i}월" for i in range(1, 13)])
ax.set_ylabel("계절지수(연평균=100)"); ax.legend(fontsize=8); ax.set_title("업종별 계절성 — 제주 전체 2017~2019 월평균", fontsize=10)
ax.spines[["top", "right"]].set_visible(False); fig.tight_layout(); fig.savefig(OUT / "fig3_seasonality_compare.png"); plt.close(fig)

# 4) 코로나 초기 충격: 업종별 2020.2~4 전년 대비 (도민 vs 관광)
a19 = s[s["ym"].isin(["2019-02", "2019-03", "2019-04"])].groupby(["industry", "segment"])["amount"].sum()
a20 = s[s["ym"].isin(["2020-02", "2020-03", "2020-04"])].groupby(["industry", "segment"])["amount"].sum()
ch = (100 * (a20 / a19 - 1)).unstack()
sel = ["비알콜 음료점업", "한식 음식점업", "여관업", "호텔업", "체인화 편의점", "슈퍼마켓", "자동차 임대업", "관광 민예품 및 선물용품 소매업"]
ch = ch.loc[sel, ["도민", "내국인 관광객"]]
stats["covid_change_pct_2020_2to4"] = {k: {c: round(float(v), 1) for c, v in r.items()} for k, r in ch.iterrows()}
fig, ax = plt.subplots(figsize=(7.5, 3.8), dpi=130)
x = np.arange(len(sel)); w = 0.38
ax.bar(x - w / 2, ch["도민"], w, label="도민", color=COL); ax.bar(x + w / 2, ch["내국인 관광객"], w, label="내국인 관광객", color=HL)
ax.axhline(0, color="#333", lw=0.8); ax.set_xticks(x); ax.set_xticklabels([i.replace(" 및 선물용품 소매업", "") for i in sel], rotation=20, fontsize=7)
ax.set_ylabel("전년 동기 대비(%)"); ax.legend(fontsize=8); ax.set_title("코로나 초기(2020년 2~4월) 업종별 매출 변화 — 도민 vs 관광객", fontsize=10)
ax.spines[["top", "right"]].set_visible(False); fig.tight_layout(); fig.savefig(OUT / "fig4_covid_shock.png"); plt.close(fig)

# 5) 데이터 교차검증 산점도: 746(변환) vs 758(원본)
b = TL.T("sales758"); b19 = b[b["ym"].str.startswith("2019")]
j = pd.concat([s19.groupby(["hdong", "industry"])["amount"].sum().rename("a"), b19.groupby(["hdong", "industry"])["amount"].sum().rename("b")], axis=1).dropna()
j = j[(j["a"] > 0) & (j["b"] > 0)]
fig, ax = plt.subplots(figsize=(4.8, 4.2), dpi=130)
ax.loglog(j["b"] / 1e6, j["a"] / 1e6, ".", ms=3, color=COL, alpha=0.6)
lim = [j.min().min() / 1e6, j.max().max() / 1e6]; ax.plot(lim, lim, color=HL, lw=1)
from matplotlib.ticker import FuncFormatter
fmtr = FuncFormatter(lambda v, _: f"{v:g}"); ax.xaxis.set_major_formatter(fmtr); ax.yaxis.set_major_formatter(fmtr)
ax.set_xlabel("758 행정동 원본(백만원)"); ax.set_ylabel("746 법정동→행정동 변환(백만원)")
exact = float(np.isclose(j["a"], j["b"], rtol=1e-6).mean() * 100)
ax.set_title(f"교차검증: {len(j):,}셀 중 {exact:.1f}% 정확히 일치", fontsize=10); fig.tight_layout(); fig.savefig(OUT / "fig5_crosscheck.png"); plt.close(fig)
stats["crosscheck_cells"] = int(len(j)); stats["crosscheck_exact_pct"] = round(exact, 1)
stats["rows_746_raw"] = 1642619
# 6) 허브 #1048: 2019→최근 완전 연도 업종별 도민 vs 관광객 이용금액 증감 (제주 전체)
c = TL.T("card1048")
if c is not None:
    c = c.assign(y=c["ym"].str[:4]); nm = c.groupby("y")["ym"].nunique(); last = max(y for y, n in nm.items() if n >= 12)
    c["grp"] = np.where(c["segment"] == "도민", "도민", np.where(c["segment"].isin(["내국인 관광객", "외국인 관광객"]), "관광객", "기타"))
    g = c[c["y"].isin(["2019", last])].groupby(["industry", "grp", "y"])["amount"].sum().unstack()
    chg6 = (100 * (g[last] / g["2019"] - 1)).unstack()
    sel6 = [x for x in ["비알콜 음료점업", "한식 음식점업", "여관업", "호텔업", "체인화 편의점", "슈퍼마켓", "자동차 임대업", "관광 민예품 및 선물용품 소매업", "면세점"] if x in chg6.index]
    ch6 = chg6.loc[sel6, ["도민", "관광객"]]
    fig, ax = plt.subplots(figsize=(7.5, 3.8), dpi=130); x = np.arange(len(sel6)); w = 0.38
    ax.bar(x - w / 2, ch6["도민"], w, label="도민", color=COL); ax.bar(x + w / 2, ch6["관광객"], w, label="관광객(내국인+외국인)", color=HL)
    ax.axhline(0, color="#333", lw=0.8); ax.set_xticks(x); ax.set_xticklabels([i.replace(" 및 선물용품 소매업", "") for i in sel6], rotation=20, fontsize=7)
    ax.set_ylabel(f"2019→{last} 증감(%)"); ax.legend(fontsize=8); ax.set_title(f"코로나 이후 업종별 변화 2019→{last} — 도민 vs 관광객 (제주 전체, 허브 #1048)", fontsize=10)
    ax.spines[["top", "right"]].set_visible(False); fig.tight_layout(); fig.savefig(OUT / "fig6_trend_1048.png"); plt.close(fig)
    stats["trend1048_last_year"] = last
    stats["trend1048_change_pct_2019_last"] = {k: {cc: round(float(v), 1) for cc, v in r.items()} for k, r in ch6.iterrows()}
    tot = c[c["y"].isin(["2019", last])].groupby(["y"])["amount"].sum(); stats["trend1048_total_change_pct"] = round(float(100 * (tot[last] / tot["2019"] - 1)), 1)
    ts = c[c["y"].isin(["2019", last])].groupby(["y", "grp"])["amount"].sum().unstack(); stats["trend1048_tourist_share"] = {y: round(float(100 * ts.loc[y, "관광객"] / ts.loc[y].sum()), 1) for y in ts.index}
    # #1048(제주 전체) vs #746(읍면동 합계) 2019 업종별 합계 대조
    s746_ = TL.T("sales746"); ia = c[c["y"] == "2019"].assign(k=lambda x: x["industry"].map(TL._norm_ind)).groupby("k")["amount"].sum()
    ib = s746_[s746_["ym"].str.startswith("2019")].assign(k=lambda x: x["industry"].map(TL._norm_ind)).groupby("k")["amount"].sum()
    jj = pd.concat([ia, ib], axis=1, keys=["a", "b"]).dropna()
    stats["x1048_746_industries"] = int(len(jj)); stats["x1048_746_within_0p1pct"] = int((abs(jj["a"] / jj["b"] - 1) < 0.001).sum())
    stats["x1048_746_total_ratio_pct"] = round(float(100 * jj["a"].sum() / jj["b"].sum()), 1)
s746 = TL.T("sales746"); stats["sales746_period"] = [s746["ym"].min(), s746["ym"].max()]

(OUT / "figure_stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf-8")
print(json.dumps(stats, ensure_ascii=False, indent=1)); print(ch.round(1))
