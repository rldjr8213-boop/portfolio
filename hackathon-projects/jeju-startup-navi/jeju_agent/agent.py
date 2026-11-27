"""에이전트 오케스트레이터.

워크플로(모든 단계가 trace 로 화면에 기록됨):
 1. 질문 이해   : 규칙 기반 파서 → (불충분하면) 선택형 LLM 파서
 2. 데이터 찾기 : 큐레이션 카탈로그 + 허브 공개 메타 검색 (J3)
 3. 도구 계획   : 의도별 고정 도구 목록 선택 (자유 코드 실행 없음)
 4. 도구 실행   : 결정적 pandas 분석
 5. 검증       : 표본 수·기간 경고, 746↔758 교차검증, 리포트 숫자 자동 대조
 6. 리포트     : 템플릿(기본) 또는 LLM 요약(선택, 검증 통과 시에만) + 차트
"""
from __future__ import annotations
import json, numbers, re, time, uuid
from dataclasses import dataclass, field
from pathlib import Path
from . import tools as TL
from .intent import parse, HDONGS
from .catalog import select_datasets, search_hub, hub_catalog
from .mappings import INDUSTRIES
from .verify import scrub, check_text, fmt
from .report import (site_check_md, compare_md, recommend_md, profile_md, data_find_md, datasets_md, md_table, banner,
                     to_html, RULES_META, SIGNAL_RULES)
from .charts import render, render_points
from .llm import config_from_env, llm_parse, llm_summary
from .config import OUT_DIR

PLANS = {
    "site_check": ["sales_overview", "customer_mix", "seasonality", "competition", "footfall", "demographics", "cross_check", "recent_trend"],
    "seasonality": ["seasonality", "sales_overview", "customer_mix", "competition", "cross_check"],
    "compare": ["region_rank", "cross_check"],
    "recommend": ["region_rank", "cross_check", "recent_trend"],
    "region_profile": ["region_profile", "footfall", "cross_check"],
    "compare_regions": ["region_profile", "footfall"],
    "data_find": [],
}
# 단정적 투자 권유·예측 표현 차단(LLM 요약에만 적용)
BANNED_PHRASES = ["적합", "추천합니다", "유망", "성공", "확실", "보장", "대박", "예상 매출", "예측", "예상", "성장할", "성장 가능성", "할 것으로", "될 것으로", "될 것입니다", "어려울 것", "나아 보입니다",
                  "FACTS", "모순", "신호등 종합"]
# 한자·영단어 섞임(소형 모델의 언어 혼입), 근거 없는 정성 판단 차단용
_BAD_RE = re.compile(r"[\u4e00-\u9fff\u3040-\u30ff]|[A-Za-z]{4,}")


_CMP_RE = re.compile(r"(-?\d+(?:\.\d+)?)\s*(?:%|배|억 원|원|위)?[^0-9.]{0,40}?(-?\d+(?:\.\d+)?)\s*(?:%|배|억 원|원|위)?\s*보다\s*(높|낮|크|작|많|적)")


def _cmp_ok(x: str) -> bool:
    """'A ... B보다 높습니다' 형태의 비교 문장에서 A·B 대소와 방향이 맞는지 검사."""
    for m in _CMP_RE.finditer(x):
        a, b, d = float(m.group(1)), float(m.group(2)), m.group(3)
        if (d in "높크많" and not a > b) or (d in "낮작적" and not a < b):
            return False
    return True


def _filter_sentences(s: str, all_facts, meta):
    """LLM 요약을 문장 단위로 검사: 검증된 숫자가 1개 이상 있고, 금지 표현·언어 혼입이 없는 문장만 남긴다."""
    sents = [x.strip() for x in re.split(r"(?<=[.!?。])\s+|\n+", s) if x.strip()]
    kept, dropped = [], []
    for x in sents:
        c = check_text(x, all_facts, meta)
        bad = [w for w in BANNED_PHRASES if w in x] or _BAD_RE.findall(x)
        hangul = len(re.findall(r"[가-힣]", x))
        if c["passed"] and c["total_numbers"] >= 1 and hangul >= 10 and not bad and _cmp_ok(x):
            kept.append(x)
        else:
            dropped.append(x)
    return kept, dropped
EXAMPLES = ["애월에 카페 내도 될까?", "애월이랑 한림 중에 카페 어디가 나아?", "카페 하기 좋은 동네 추천해줘",
            "노형동은 어떤 업종이 잘돼?", "성산 숙박업 비수기는 언제야?", "제주 관광객 관련 데이터 뭐 있어?"]


@dataclass
class AgentResult:
    question: str
    intent: dict
    markdown: str
    trace: list = field(default_factory=list)
    datasets: list = field(default_factory=list)
    hub_hits: list = field(default_factory=list)
    tool_results: dict = field(default_factory=dict)
    charts: list = field(default_factory=list)
    verification: dict = field(default_factory=dict)
    warnings: list = field(default_factory=list)
    run_dir: str = ""
    llm_used: bool = False
    elapsed: float = 0.0

    def facts_flat(self):
        out = {}
        for tn, r in self.tool_results.items():
            for k, f in r.facts.items():
                out[f"{tn}.{k}"] = f.value
        return out


def _run_tool(name, it):
    h = it["regions"][0] if it["regions"] else None
    ind = it["industry"]
    if name == "sales_overview": return TL.sales_overview(h, ind)
    if name == "customer_mix": return TL.customer_mix(h, ind)
    if name == "seasonality": return TL.seasonality(h, ind)
    if name == "competition": return TL.competition(h, ind)
    if name == "footfall": return TL.footfall(h)
    if name == "demographics": return TL.demographics(h, ind)
    if name == "region_rank": return TL.region_rank(ind, it["regions"] if it["intent"] == "compare" else None)
    if name == "region_profile": return TL.region_profile(h)
    if name == "cross_check": return TL.cross_check(h or "애월읍", ind)
    if name == "recent_trend": return TL.recent_trend(ind)
    raise KeyError(name)


def run(question: str, llm_cfg: dict | None = None, out_dir: Path | None = None, make_charts=True) -> AgentResult:
    t0 = time.time()
    cfg = llm_cfg or config_from_env()
    trace = []
    # 1) 질문 이해
    it = parse(question)
    trace.append({"step": "1. 질문 이해", "detail": f"규칙 파서 → 의도={it.intent}, 지역={it.regions or '-'}, 업종={it.industry or '-'}"
                  + (f" ('{it.industry_word}'→{it.industry})" if it.industry_word and it.industry_word != it.industry else "")})
    llm_used = False
    if it.intent == "unknown" and cfg.get("backend", "none") != "none":
        d, raw = llm_parse(cfg, question, HDONGS, list(INDUSTRIES))
        if d:
            it.intent = d["intent"]; it.regions = d["regions"] or it.regions; it.industry = d["industry"] or it.industry; it.parser = "llm"
            llm_used = True
            trace.append({"step": "1-b. LLM 질문 해석", "detail": f"의도={it.intent}, 지역={it.regions}, 업종={it.industry} (목록 밖 값은 자동 제거)"})
        else:
            trace.append({"step": "1-b. LLM 질문 해석", "detail": f"실패 → 규칙 모드 유지 ({(raw or '')[:80]})"})
    itd = it.to_dict()
    # 의도 보정: 필요한 정보가 없으면 되묻기
    if itd["intent"] in ("site_check", "seasonality") and not itd["industry"]:
        itd["intent"] = "region_profile"
    if itd["intent"] == "recommend" and not itd["industry"]:
        itd["intent"] = "unknown"
    # 2) 데이터 찾기
    datasets = select_datasets(question, itd["intent"], itd["focus"])
    hub_hits = search_hub(question + " " + (it.industry_word or ""), k=8) if itd["intent"] in ("data_find", "unknown") else search_hub(
        " ".join(filter(None, [it.industry_word, "카드", "매출"] + itd["focus"])), k=5)
    trace.append({"step": "2. 데이터 찾기", "detail": "큐레이션 카탈로그에서 " + ", ".join(f"{d['key']}({d['status']})" for d in datasets)
                  + f" 선택 · 허브 공개 메타 {len(hub_catalog()):,}건 검색 결과 {len(hub_hits)}건"})
    # 3) 도구 계획
    plan = PLANS.get(itd["intent"], [])
    trace.append({"step": "3. 도구 계획", "detail": " → ".join(plan) if plan else "분석 도구 없음(데이터 안내/도움말)"})
    # 4) 도구 실행
    results = {}
    for name in plan:
        try:
            r = _run_tool(name, itd)
        except Exception as e:
            r = TL.ToolResult(name, name, ok=False, notes=[f"도구 오류: {type(e).__name__}: {e}"])
        results[name] = r
        trace.append({"step": f"4. 도구 실행: {name}", "detail": ("성공" if r.ok else "건너뜀") + f" · 수치 {len(r.facts)}개" + (f" · 경고 {len(r.warnings)}" if r.warnings else "")
                      + (f" · {r.notes[0][:60]}" if (not r.ok and r.notes) else "")})
    # 표(근거표)의 수치도 도구 출력이므로 검증용 Fact 로 등록
    for r in results.values():
        if r.table is not None and not r.table.empty:
            for i, row in r.table.reset_index(drop=True).iterrows():
                for c, v in row.items():
                    if isinstance(v, numbers.Number) and not isinstance(v, bool) and v == v and f"_tbl_{i}_{c}" not in r.facts:
                        r.facts[f"_tbl_{i}_{c}"] = TL.Fact(float(v), "", "")
    # 6) 리포트 (템플릿)
    if itd["intent"] in ("site_check", "seasonality") and itd["regions"]:
        L = site_check_md(itd, results, None)
    elif itd["intent"] == "compare":
        L = compare_md(itd, results)
    elif itd["intent"] == "recommend":
        L = recommend_md(itd, results)
    elif itd["intent"] in ("region_profile", "compare_regions") and itd["regions"]:
        L = profile_md(itd, results)
    elif itd["intent"] == "data_find":
        L = data_find_md(itd, datasets, hub_hits)
    else:
        L = ["# 질문을 조금 더 구체적으로 알려주세요", "",
             "지역(예: 애월, 노형동, 중문)과 업종(예: 카페, 한식, 게스트하우스)을 함께 말해 주시면 데이터를 찾아 분석합니다.", "",
             "**예시 질문**", ""] + [f"- {e}" for e in EXAMPLES]
        if hub_hits:
            L += ["", "**혹시 이런 데이터를 찾으셨나요? (제주데이터허브 공개 목록)**", ""] + [f"- [{h['id']}] {h['title']} ({h['period']})" for h in hub_hits[:5]]
    # LLM 요약(선택)
    all_facts = {f"{tn}.{k}": f for tn, r in results.items() for k, f in r.facts.items()}
    meta = RULES_META + " " + " ".join(r.period for r in results.values()) + " " + " ".join(d["period"] + " " + str(d["hub_id"]) for d in datasets) \
        + " " + " ".join(f"{h['id']} {h['period']} {h['title']}" for h in hub_hits) + " " + banner() + " " + question \
        + f" {len(hub_catalog()):,} {len(hub_catalog())}"
    summary_block = []
    if cfg.get("backend", "none") != "none" and all_facts and itd["intent"] not in ("data_find", "unknown"):
        facts_text = "\n".join(f"- {f.label}: {fmt(f)}" for k, f in all_facts.items() if f.label and "._tbl_" not in k)
        for tn, r in results.items():
            if r.table is not None and not r.table.empty and tn in ("region_rank", "region_profile"):
                tb = r.table.head(6)
                facts_text += "\n- 표(" + r.title + "):\n" + "\n".join("  · " + ", ".join(f"{c}={fmt(TL.Fact(float(v), '', '')) if isinstance(v, numbers.Number) and not isinstance(v, bool) else v}" for c, v in row.items()) for _, row in tb.iterrows())
        verdict = next((ln for ln in L if ln.startswith("**요약:**")), "")
        if verdict:
            facts_text += "\n- 신호등 종합(이 판단과 모순되는 평가 금지): " + verdict.replace("**", "")
        fb = None
        for attempt in range(2):
            s = llm_summary(cfg, question, facts_text, fb)
            if not s or s.startswith("__ERROR__"):
                trace.append({"step": "6-b. LLM 요약", "detail": f"LLM 응답 실패 → 템플릿만 사용 ({(s or '')[:80]})"}); break
            chk = check_text(s, all_facts, meta)
            banned = [w for w in BANNED_PHRASES if w in s]
            if banned:
                chk["passed"] = False
                chk["unverified"] = chk["unverified"] + [{"number": f"표현:{w}", "line": ""} for w in banned]
            if chk["passed"]:
                kept, dropped = _filter_sentences(s, all_facts, meta)
                if kept:
                    summary_block = ["## AI 요약 (참고용 · 숫자 자동 검증 통과, 판단은 아래 신호등 기준 우선)", "", " ".join(kept), ""]
                    llm_used = True
                    trace.append({"step": "6-b. LLM 요약", "detail": f"시도 {attempt+1}: 숫자 {chk['total_numbers']}개 모두 도구 출력과 일치 → 채택"
                                  + (f" (검증 미통과 문장 {len(dropped)}개 제거)" if dropped else "")})
                else:
                    trace.append({"step": "6-b. LLM 요약", "detail": f"시도 {attempt+1}: 숫자 근거가 있는 문장이 없음 → 폐기, 템플릿 사용"})
                break
            fb = [b["number"] for b in chk["unverified"]]
            trace.append({"step": "6-b. LLM 요약", "detail": f"시도 {attempt+1}: 근거 없는 숫자/금지 표현 {fb[:5]} 발견 → " + ("재생성 요청" if attempt == 0 else "폐기, 템플릿 사용")})
    if summary_block:
        L = L[:4] + summary_block + L[4:]
    # 사용 데이터 + 검증 + 한계
    warnings = [w for r in results.values() for w in r.warnings]
    notes = [n for r in results.values() for n in r.notes if r.ok]
    body = "\n".join(L)
    body, vres = scrub(body, all_facts, meta)
    trace.append({"step": "5. 수치 검증", "detail": f"리포트 숫자 {vres['total_numbers']}개 중 미검증 {len(vres['unverified'])}개" + (" → 해당 줄 제거" if vres["unverified"] else " → 통과")})
    tail = []
    if itd["intent"] not in ("data_find", "unknown"):
        tail += ["", "## 사용한 데이터 (에이전트가 고른 데이터셋)", ""] + datasets_md(datasets)
        cc = results.get("cross_check")
        tail += ["", "## 신뢰도 검증", ""]
        tail.append(f"- 리포트 수치 자동 대조: 숫자 {vres['total_numbers']}개 검사, 근거 없는 숫자 {len(vres['unverified'])}개" + (" (해당 줄 제거됨)" if vres["unverified"] else " ✅"))
        if cc and "cells_exact_match" in cc.facts:
            tail.append(f"- 데이터 교차검증: 746(법정동→행정동 변환)과 758(행정동 원본)의 {fmt(cc.facts['cells_compared'])} 셀 중 {fmt(cc.facts['cells_exact_match'])}가 정확히 일치"
                        + (f", 이번 질문 대상 일치율 {fmt(cc.facts['match_746_758'])}" if "match_746_758" in cc.facts else ""))
        for w in dict.fromkeys(warnings):
            tail.append(f"- ⚠️ {w}")
        tail += ["", "## 해석 시 유의사항(한계)", ""] + [f"- {n}" for n in dict.fromkeys(notes)]
        tr = results.get("recent_trend")
        if tr and not tr.ok and tr.notes:
            tail.append(f"- 🔑 {tr.notes[0]}")
        if itd["intent"] in ("site_check", "seasonality"):
            tail += ["", "## 판정 규칙(고정)", ""] + [f"- {v[0]}: " + " / ".join(f"{icon} {txt}" for _, icon, txt in (v[2] or [(0, '🟢', '성장(+10% 이상)'), (0, '🟡', '정체(±10% 이내)'), (0, '🔴', '감소(-10% 이하)')])) for v in SIGNAL_RULES.values()]
    md = body + "\n" + "\n".join(tail)
    meta_tail = meta + " " + " ".join(f"{d['title']} {d['source']} {d['period']}" for d in datasets) + " " + " ".join(notes) + " " + " ".join(warnings) \
        + " " + " ".join(r.notes[0] for r in results.values() if r.notes) + f" {vres['total_numbers']} {len(vres['unverified'])}"
    final_chk = check_text(md, all_facts, meta_tail)
    # 차트
    run_id = time.strftime("%Y%m%d_%H%M%S") + "_" + uuid.uuid4().hex[:4]
    rd = (out_dir or OUT_DIR) / run_id
    charts = []
    if make_charts:
        for name, r in results.items():
            if r.ok and r.chart:
                p = render(r.chart, rd / f"{name}.png")
                if p: charts.append((r.chart.get("title", name), str(p)))
                if name == "competition" and r.chart.get("points"):
                    sh = TL.T("shops"); bg = sh[sh["행정동명"] == itd["regions"][0]][["경도", "위도"]].dropna().values.tolist()
                    p2 = render_points(r.chart["points"], f"{itd['regions'][0]} 동종 점포 위치(2026-09)", rd / "competition_map.png", bg)
                    if p2: charts.append((f"{itd['regions'][0]} 동종 점포 위치 (빨강=동종, 회색=전체 상가)", str(p2)))
    trace.append({"step": "6. 리포트 작성", "detail": f"{'LLM 요약 + ' if summary_block else ''}템플릿 리포트, 차트 {len(charts)}개"})
    res = AgentResult(question, itd, md, trace, datasets, hub_hits, results, charts,
                      {"report": final_chk, "first_pass": vres}, list(dict.fromkeys(warnings)), str(rd), llm_used, round(time.time() - t0, 2))
    if make_charts:
        rd.mkdir(parents=True, exist_ok=True)
        (rd / "report.md").write_text(md, encoding="utf-8")
        (rd / "report.html").write_text(to_html(md, charts, title=question), encoding="utf-8")
        (rd / "trace.json").write_text(json.dumps({"question": question, "intent": itd, "trace": trace, "facts": res.facts_flat(),
                                                   "verification": res.verification, "elapsed_s": res.elapsed}, ensure_ascii=False, indent=1, default=str), encoding="utf-8")
    return res
