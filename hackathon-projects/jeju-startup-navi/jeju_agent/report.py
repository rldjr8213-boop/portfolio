"""템플릿 리포트 생성기(LLM 없이 동작). 모든 숫자는 Fact → fmt() 로만 들어간다."""
from __future__ import annotations
import base64, html, re
from pathlib import Path
import pandas as pd
from .tools import ToolResult, BASE_YEAR, PREV_YEAR, SEASON_YEARS, period_746
from .verify import fmt

# 신호등 판정 규칙(화면·기획서에 그대로 공개)
SIGNAL_RULES = {
    "market": ("시장 규모", "rank_2019", [(10, "🟢", "큼(상위 10위 이내)"), (25, "🟡", "보통(11~25위)"), (999, "🔴", "작음(26위 이하)")]),
    "growth": ("성장 추세", "growth_17_19", None),
    "saturation": ("경쟁 포화", "saturation_index", [(0.8, "🟢", "여유(포화 지수 0.8 이하)"), (1.2, "🟡", "보통(0.8~1.2)"), (999, "🔴", "포화(1.2 초과)")]),
    "tourism": ("관광 의존", "tourist_dependency_index", [(1.2, "🟢", "낮음(제주 평균의 1.2배 이하)"), (1.6, "🟡", "중간(1.2~1.6배)"), (999, "🔴", "높음(1.6배 초과)")]),
    "season": ("계절 편차", "peak_low_ratio", [(1.5, "🟢", "작음(성수기/비수기 1.5배 이하)"), (2.0, "🟡", "중간(1.5~2.0배)"), (999, "🔴", "큼(2.0배 초과)")]),
}
RULES_META = "10 11 25 26 0.8 1.2 1.6 1.5 2.0 -10 +10 30 2017 2018 2019 2020 2021 2022 2023 2024 2025 2026" + " " + " ".join(sorted({BASE_YEAR, PREV_YEAR, *SEASON_YEARS})) + " 2 4 5 8 43 41 15 746 748 758 793 1048 15074691 15074768 15074778 15083033"


def F(res: dict, tool: str, key: str, default="—") -> str:
    r = res.get(tool)
    if not r or key not in r.facts:
        return default
    return fmt(r.facts[key])


def FS(res: dict, tool: str, key: str, default="—") -> str:
    """증감률용: 양수면 '+'를 붙여 방향을 분명히 한다."""
    r = res.get(tool)
    if not r or key not in r.facts:
        return default
    f = r.facts[key]
    t = fmt(f)
    return ("+" + t) if (not isinstance(f.value, str) and f.unit == "%" and f.value > 0) else t


def V(res, tool, key):
    r = res.get(tool)
    return r.facts[key].value if r and key in r.facts else None


def signal(res, name):
    label, key, rules = SIGNAL_RULES[name]
    tool = {"market": "sales_overview", "growth": "sales_overview", "saturation": "competition", "tourism": "customer_mix", "season": "seasonality"}[name]
    v = V(res, tool, key)
    if v is None or v != v:
        return label, "⚪", "데이터 없음", "—"
    if name == "growth":
        if v >= 10: return label, "🟢", "성장(+10% 이상)", F(res, tool, key)
        if v > -10: return label, "🟡", "정체(±10% 이내)", F(res, tool, key)
        return label, "🔴", "감소(-10% 이하)", F(res, tool, key)
    for th, icon, txt in rules:
        if v <= th:
            return label, icon, txt, F(res, tool, key)
    return label, "⚪", "", F(res, tool, key)


def md_table(df: pd.DataFrame, max_rows=15) -> str:
    if df is None or df.empty:
        return ""
    df = df.head(max_rows)
    cols = list(df.columns)
    out = ["| " + " | ".join(map(str, cols)) + " |", "|" + "---|" * len(cols)]
    for _, row in df.iterrows():
        cells = []
        for c in cols:
            v = row[c]
            if isinstance(v, float):
                cells.append(f"{v:,.2f}" if ("배율" in str(c) or "지수" in str(c) or "LQ" in str(c)) else f"{v:,.1f}")
            elif isinstance(v, (int,)) and not isinstance(v, bool):
                cells.append(f"{v:,}")
            else:
                cells.append(str(v))
        out.append("| " + " | ".join(cells) + " |")
    return "\n".join(out)


def banner():
    from .tools import T
    c = T("card1048")
    extra = f" · 업종 최근 흐름(제주 전체): **{c['ym'].min()}~{c['ym'].max()}**" if c is not None else ""
    return (f"> ⚠️ **데이터 기준 안내** — 지역별 카드 매출: **{period_746()}** (비교 기준연도 {BASE_YEAR}{", 코로나 이전" if BASE_YEAR == "2019" else ""}) · "
            f"경쟁 점포 수: **2026-09** 상가정보 · 유동인구: {BASE_YEAR}년{extra}. 과거 카드 데이터가 포함되어 현재 상황과 다를 수 있으며, "
            f"투자 결정 전 현장 조사와 최신 자료 확인이 필요합니다.")


def site_check_md(it, res, regions_label):
    h, ind = it["regions"][0], it["industry"]
    word = it.get("industry_word") or ind
    L = [f"# {h} · {word}({ind}) 창업 입지 데이터 리포트", "", banner(), ""]
    sig = [signal(res, k) for k in ("market", "growth", "saturation", "tourism", "season")]
    greens = sum(s[1] == "🟢" for s in sig); reds = sum(s[1] == "🔴" for s in sig)
    verdict = "데이터상 긍정 신호가 많습니다" if greens >= 3 and reds <= 1 else ("주의 신호가 많아 신중한 검토가 필요합니다" if reds >= 3 else "장단점이 섞여 있어 조건부 검토가 필요합니다")
    L += ["## 한눈에 보기", "", "| 항목 | 신호 | 판정 기준 | 값 |", "|---|---|---|---|"]
    L += [f"| {a} | {b} | {c} | {d} |" for a, b, c, d in sig]
    L += ["", f"**요약:** 🟢 {greens}개 · 🔴 {reds}개 — {verdict}. (신호 판정 규칙은 고정값이며 아래 '판정 규칙'에 공개)", ""]
    so = res.get("sales_overview")
    if so and so.ok:
        L += ["## 1. 매출 규모와 추세", "",
              f"- {BASE_YEAR}년 {h} {word} 카드 이용금액은 **{F(res,'sales_overview','amount_2019')}**(월평균 {F(res,'sales_overview','amount_month_avg_2019')})로, "
              f"제주 {F(res,'sales_overview','n_regions')} 행정동 중 **{F(res,'sales_overview','rank_2019')}**, 제주 전체의 {F(res,'sales_overview','share_island_2019')}입니다.",
              f"- {PREV_YEAR}→{BASE_YEAR} 증감률은 **{FS(res,'sales_overview','growth_17_19')}** 입니다."]
        if "covid_change" in so.facts:
            L.append(f"- 코로나 초기(2020년 2~4월)에는 전년 동기 대비 **{FS(res,'sales_overview','covid_change')}** (제주 전체 같은 업종 {FS(res,'sales_overview','covid_change_island')}) — 외부 충격 민감도를 보여줍니다.")
        if "recovery_21" in so.facts:
            L.append(f"- 2021년 1~5월 이용금액은 2019년 같은 기간 대비 **{FS(res,'sales_overview','recovery_21')}** (제주 전체 같은 업종 {FS(res,'sales_overview','recovery_21_island')}) — 코로나 이후 회복 정도입니다.")
        L.append("")
    elif so:
        L += ["## 1. 매출 규모와 추세", "", f"- ⚠️ {so.notes[0] if so.notes else '카드 매출 데이터 없음'} 매출·고객·계절성 분석은 생략하고, 현재 점포·유동인구만 보여드립니다.", ""]
    cm = res.get("customer_mix")
    if cm and cm.ok:
        L += ["## 2. 누가 쓰나: 도민 vs 관광객", "",
              f"- 관광객(내국인+외국인) 비중 **{F(res,'customer_mix','share_tourist')}**, 도민 {F(res,'customer_mix','share_resident')}, 법인 {F(res,'customer_mix','share_corp')}.",
              f"- 제주 전체 같은 업종의 관광객 비중은 {F(res,'customer_mix','island_share_tourist')} → 관광 의존 지수 **{F(res,'customer_mix','tourist_dependency_index')}**.", ""]
    se = res.get("seasonality")
    if se and se.ok:
        L += ["## 3. 계절성", "",
              f"- 성수기 **{F(res,'seasonality','peak_month')}**(계절지수 {F(res,'seasonality','peak_index')}), 비수기 **{F(res,'seasonality','low_month')}**(계절지수 {F(res,'seasonality','low_index')}); "
              f"성수기 월매출은 비수기의 **{F(res,'seasonality','peak_low_ratio')}**.",
              f"- 관광객 비중은 성수기 {F(res,'seasonality','tourist_share_peak_month')}, 비수기 {F(res,'seasonality','tourist_share_low_month')}.", ""]
    co = res.get("competition")
    if co and co.ok:
        L += ["## 4. 지금의 경쟁 (2026-09 상가정보)", "",
              f"- {h}에서 영업 중인 동종 점포 **{F(res,'competition','shops_now')}** (43개 행정동 중 {F(res,'competition','shops_rank')}, 제주 전체 {F(res,'competition','shops_island')}의 {F(res,'competition','shops_share')}).",
              f"- {h} 전체 상가 {F(res,'competition','shops_all_here')} 중 동종 비중 {F(res,'competition','ind_share_of_local')}."]
        if "saturation_index" in co.facts:
            L.append(f"- 포화 지수(점포 비중 ÷ 매출 비중) **{F(res,'competition','saturation_index')}** — 1보다 크면 매출 규모에 비해 점포가 많은 편.")
        L.append("")
    elif co:
        L += ["## 4. 지금의 경쟁", "", f"- {co.notes[0] if co.notes else '데이터 없음'}", ""]
    ff = res.get("footfall")
    if ff and ff.ok:
        L += ["## 5. 유동인구", "",
              f"- {BASE_YEAR}년 월평균 총 유동인구 {F(res,'footfall','pop_total_month')} — 행정동 중 {F(res,'footfall','pop_rank')}. "
              f"방문 {F(res,'footfall','visit_share')} · 거주 {F(res,'footfall','res_share')} · 근무 {F(res,'footfall','work_share')} (제주 전체 방문 비중 {F(res,'footfall','island_visit_share')}).", ""]
    de = res.get("demographics")
    if de and de.ok:
        L += ["## 6. 주 고객층", "",
              f"- 도민 1위: **{F(res,'demographics','top_res_group')}**({F(res,'demographics','top_res_share')}) · 관광객 1위: **{F(res,'demographics','top_tour_group')}**({F(res,'demographics','top_tour_share')}).", ""]
    tr = res.get("recent_trend")
    if tr and tr.ok:
        last = tr.facts["trend_last_year"].value
        L += [f"## 7. 최근 흐름: 제주 전체 같은 업종 (허브 #1048, {tr.period})", "",
              f"- 2019→{last}년 이용금액 **{FS(res,'recent_trend','growth_19_last')}** (도민 {FS(res,'recent_trend','res_growth_19_last')}, 관광객 {FS(res,'recent_trend','tour_growth_19_last')}).",
              f"- 관광객 비중: 2019년 {F(res,'recent_trend','tour_share_2019_isl')} → {last}년 {F(res,'recent_trend','tour_share_last_isl')}."]
        if "female_share_last" in tr.facts:
            L.append(f"- 성별(성별 확인분 기준): 여성 이용금액 비중 2019년 {F(res,'recent_trend','female_share_2019')} → {last}년 {F(res,'recent_trend','female_share_last')}.")
        if "ytd_growth" in tr.facts:
            L.append(f"- 최신: {tr.period[-7:-3]}년 1~{tr.period[-2:].lstrip('0')}월 전년 같은 기간 대비 {FS(res,'recent_trend','ytd_growth')}.")
        L.append("")
    L += ["## 체크리스트 (데이터가 말해주는 준비 포인트)", ""]
    L += checklist(res, h, word)
    return L


def checklist(res, h, word):
    out = []
    s = {k: signal(res, k) for k in SIGNAL_RULES}
    if s["tourism"][1] == "🔴":
        out.append(f"- 관광객 비중이 높아({F(res,'customer_mix','share_tourist')}) 관광 경기에 민감합니다. 비수기({F(res,'seasonality','low_month')}) 도민 단골 확보 전략을 준비하세요.")
    if s["season"][1] in ("🔴", "🟡"):
        out.append(f"- 성수기/비수기 배율 {F(res,'seasonality','peak_low_ratio')}: 비수기 고정비(임대료·인건비)를 견딜 현금흐름 계획이 필요합니다.")
    if s["saturation"][1] == "🔴":
        out.append(f"- 포화 지수 {F(res,'competition','saturation_index')}: 매출 대비 점포가 많은 편이라 차별화(메뉴·입지·콘셉트)가 핵심입니다.")
    if s["growth"][1] == "🔴":
        so_ = res.get("sales_overview")
        if so_ is not None and "recovery_21" in so_.facts:
            out.append(f"- {PREV_YEAR}→{BASE_YEAR} 매출은 {FS(res,'sales_overview','growth_17_19')}였고, 2021년 1~5월은 2019년 같은 기간 대비 {FS(res,'sales_overview','recovery_21')}입니다. 이후 흐름은 현장·최신 자료로 확인하세요.")
        else:
            out.append(f"- {PREV_YEAR}→{BASE_YEAR} 매출이 {FS(res,'sales_overview','growth_17_19')} 변해 감소 추세였습니다. 최근 회복 여부를 현장·최신 자료로 확인하세요.")
    if s["market"][1] == "🔴":
        out.append("- 시장 규모가 작은 편입니다. 배후 수요(주거·관광 동선)를 현장에서 확인하세요.")
    if not out:
        out.append("- 데이터상 뚜렷한 위험 신호는 적습니다. 임대료·상권 내 세부 위치는 현장 조사로 보완하세요.")
    out.append("- 이 리포트는 과거 카드 데이터와 2026-09 점포 현황 기반 참고자료이며, 매출을 예측하지 않습니다.")
    return out


def compare_md(it, res):
    ind = it["industry"]; word = it.get("industry_word") or ind
    L = [f"# {' vs '.join(it['regions'])} · {word} 비교 리포트", "", banner(), "", "## 비교표", ""]
    rr = res.get("region_rank")
    if rr and rr.ok:
        L.append(md_table(rr.table)); L.append("")
        for i in range(1, 6):
            if f"r{i}_name" in rr.facts:
                L.append(f"- **{F(res,'region_rank',f'r{i}_name')}**: {BASE_YEAR} 이용금액 {F(res,'region_rank',f'r{i}_amount')}, {PREV_YEAR}→{BASE_YEAR} {F(res,'region_rank',f'r{i}_growth')}, "
                         f"관광객 비중 {F(res,'region_rank',f'r{i}_tourist')}" + (f", 동종 점포 {F(res,'region_rank',f'r{i}_shops')}, 포화 지수 {F(res,'region_rank',f'r{i}_sat')}" if f"r{i}_shops" in rr.facts else ""))
    L += ["", "- 해석 가이드: 이용금액이 크고 증감률이 플러스이며 포화 지수가 낮을수록 데이터상 유리합니다. 관광객 비중이 높으면 계절·관광 경기 영향이 큽니다.", ""]
    return L


def recommend_md(it, res):
    ind = it["industry"]; word = it.get("industry_word") or ind
    L = [f"# {word}({ind}) — 데이터로 본 후보 지역 TOP 10", "", banner(), "", "## 후보 지역 순위", ""]
    rr = res.get("region_rank")
    if rr and rr.ok:
        L.append(md_table(rr.table)); L.append("")
        for i in range(1, 4):
            if f"r{i}_name" in rr.facts:
                L.append(f"- {i}위 **{F(res,'region_rank',f'r{i}_name')}** (종합점수 {F(res,'region_rank',f'r{i}_score')}): {BASE_YEAR} 이용금액 {F(res,'region_rank',f'r{i}_amount')}, "
                         f"증감 {F(res,'region_rank',f'r{i}_growth')}" + (f", 포화 지수 {F(res,'region_rank',f'r{i}_sat')}" if f"r{i}_sat" in rr.facts else ""))
        L.append("")
    tr = res.get("recent_trend")
    if tr and tr.ok:
        last = tr.facts["trend_last_year"].value
        L += [f"## 참고: 제주 전체 {word} 업종의 최근 흐름 (허브 #1048, {tr.period})", "",
              f"- 2019→{last}년 이용금액 {FS(res,'recent_trend','growth_19_last')} (도민 {FS(res,'recent_trend','res_growth_19_last')}, 관광객 {FS(res,'recent_trend','tour_growth_19_last')}), "
              f"관광객 비중 {F(res,'recent_trend','tour_share_2019_isl')} → {F(res,'recent_trend','tour_share_last_isl')}.", ""]
    L += ["- 특정 지역을 더 보고 싶으면 \"OO동에 " + word + " 내도 될까?\" 처럼 물어보세요.", ""]
    return L


def profile_md(it, res):
    h = it["regions"][0]
    L = [f"# {h} 지역 프로필: 어떤 업종이 잘 되나", "", banner(), ""]
    rp = res.get("region_profile")
    if rp and rp.ok:
        L += [f"## 매출 상위 업종 ({BASE_YEAR})", "", md_table(rp.table), ""]
        L += [f"- 매출 1위 업종은 **{F(res,'region_profile','top1_ind')}**({F(res,'region_profile','top1_amount')}), 2위 {F(res,'region_profile','top2_ind')}, 3위 {F(res,'region_profile','top3_ind')}."]
        sp = [f"{F(res,'region_profile',f'spec{i}_ind')}({F(res,'region_profile',f'spec{i}_lq')})" for i in range(1, 6) if f"spec{i}_ind" in rp.facts]
        if sp:
            L.append(f"- 제주 평균보다 이 지역에 특화된 업종(특화도): {', '.join(sp)}.")
        L.append("")
    ff = res.get("footfall")
    if ff and ff.ok:
        L += ["## 유동인구", "", f"- 월평균 총 유동인구 {F(res,'footfall','pop_total_month')} (행정동 중 {F(res,'footfall','pop_rank')}), 방문 비중 {F(res,'footfall','visit_share')} (제주 전체 {F(res,'footfall','island_visit_share')}).", ""]
    return L


def data_find_md(it, datasets, hub_hits):
    from .catalog import hub_catalog
    L = [f"# 데이터 찾기: \"{it['question']}\"", "", "## 이 서비스에 탑재된(또는 추가 가능한) 제주 데이터", ""]
    L += datasets_md(datasets)
    if hub_hits:
        L += ["", f"## 제주데이터허브 전체 목록(공개 메타 {len(hub_catalog()):,}건)에서 찾은 관련 데이터", "", "| 허브 ID | 데이터명 | 기간 | 형태 | 로그인 |", "|---|---|---|---|---|"]
        for h in hub_hits:
            L.append(f"| [{h['id']}]({h['url']}) | {h['title']} | {h['period']} | {h['types']} | {'필요' if h['login_required'] else '불필요'} |")
    L += ["", "- 🔑 표시는 jejudatahub.net 로그인 후 내려받아 `data/raw` 폴더에 넣으면 분석에 자동 연결되는 데이터입니다."]
    return L


def datasets_md(datasets):
    from .catalog import STATUS_LABEL
    L = ["| 상태 | 데이터 | 출처 | 기간 | 고른 이유(매칭 키워드) |", "|---|---|---|---|---|"]
    for d in datasets:
        st = STATUS_LABEL.get(d["status"], "⚠️ 파일 없음")
        L.append(f"| {st} | {d['title']} | {d['source']} | {d['period']} | {', '.join(d['matched'][:4])} |")
    return L


def to_html(md_text: str, images: list[tuple[str, Path]], title="리포트") -> str:
    """의존성 없는 간이 Markdown→HTML 변환(표·제목·목록·인용) + 차트 base64 삽입."""
    lines = md_text.splitlines(); out = []; in_table = False; in_ul = False
    def inline(s):
        s = html.escape(s)
        s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
        s = re.sub(r"\[([^\]]+)\]\(([^)]+)\)", r'<a href="\2">\1</a>', s)
        return s
    for ln in lines:
        if ln.startswith("|"):
            cells = [c.strip() for c in ln.strip("|").split("|")]
            if set("".join(cells)) <= set("-: "):
                continue
            if not in_table:
                out.append("<table>"); in_table = True; out.append("<tr>" + "".join(f"<th>{inline(c)}</th>" for c in cells) + "</tr>")
            else:
                out.append("<tr>" + "".join(f"<td>{inline(c)}</td>" for c in cells) + "</tr>")
            continue
        if in_table:
            out.append("</table>"); in_table = False
        if ln.startswith("- "):
            if not in_ul:
                out.append("<ul>"); in_ul = True
            out.append(f"<li>{inline(ln[2:])}</li>"); continue
        if in_ul:
            out.append("</ul>"); in_ul = False
        if ln.startswith("# "): out.append(f"<h1>{inline(ln[2:])}</h1>")
        elif ln.startswith("## "): out.append(f"<h2>{inline(ln[3:])}</h2>")
        elif ln.startswith("> "): out.append(f"<blockquote>{inline(ln[2:])}</blockquote>")
        elif ln.strip(): out.append(f"<p>{inline(ln)}</p>")
    if in_table: out.append("</table>")
    if in_ul: out.append("</ul>")
    imgs = "".join(f'<figure><img src="data:image/png;base64,{base64.b64encode(Path(p).read_bytes()).decode()}"/><figcaption>{html.escape(c)}</figcaption></figure>'
                   for c, p in images if p and Path(p).exists())
    css = ("body{font-family:'Malgun Gothic','NanumGothic','Noto Sans CJK KR',sans-serif;max-width:900px;margin:24px auto;padding:0 16px;color:#222;line-height:1.6}"
           "table{border-collapse:collapse;margin:8px 0;font-size:13px}td,th{border:1px solid #ccc;padding:4px 8px}th{background:#f1f5f8}"
           "blockquote{background:#fff7e6;border-left:4px solid #f2a541;margin:8px 0;padding:8px 12px}img{max-width:100%}figure{margin:12px 0}"
           "h1{font-size:22px;color:#1f6f8b}h2{font-size:17px;border-bottom:1px solid #ddd;padding-bottom:4px}")
    return f"<!doctype html><html lang='ko'><head><meta charset='utf-8'><title>{html.escape(title)}</title><style>{css}</style></head><body>{''.join(out)}<h2>차트</h2>{imgs}</body></html>"
