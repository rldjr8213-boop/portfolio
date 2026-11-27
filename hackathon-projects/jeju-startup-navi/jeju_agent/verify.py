"""수치 교차검증(numeric cross-check).

리포트 문장에 나오는 모든 숫자를 추출해, 도구 출력(Fact)에서 만들어질 수 있는 표기(반올림·단위 변환 포함)와 대조한다.
- 허용: 도구 출력 값의 표기, 데이터 기간/연도/월, 데이터셋 ID, 순위 등 도구가 낸 정수
- 불허: 그 밖의 모든 숫자 → '미검증 숫자'로 보고하고 해당 문장을 제거(또는 LLM 재생성 요청)
"""
from __future__ import annotations
import re
from .tools import Fact

NUM_RE = re.compile(r"(?<![0-9A-Za-z가-힣_#.])[-+]?\d[\d,]*(?:\.\d+)?")


def fmt_won(v: float) -> str:
    """원 단위 금액을 사람이 읽기 쉬운 표기로(억/만원)."""
    v = float(v)
    if abs(v) >= 1e8:
        return f"{v/1e8:,.1f}억 원"
    if abs(v) >= 1e4:
        return f"{v/1e4:,.0f}만 원"
    return f"{v:,.0f}원"


def fmt(f: Fact) -> str:
    v, u = f.value, f.unit
    if isinstance(v, str):
        return v
    if u == "원":
        return fmt_won(v)
    if u in ("%",):
        return f"{v:,.1f}%"
    if u in ("배",):
        return f"{v:,.2f}배"
    if u in ("위", "개", "곳", "월", "명(건 기준 누적)"):
        return f"{int(round(v)):,}{'' if u.startswith('명') else u}" + ("명" if u.startswith("명") else "")
    if u == "백만원":
        return f"{v:,.1f}백만 원"
    if u == "인·시간":
        return f"{v/1e4:,.0f}만 인·시간"
    if u == "점":
        return f"{v:,.1f}점"
    if u == "":
        return f"{v:,.1f}"
    return f"{v:,.1f}{u}"


def _variants(v: float) -> set[str]:
    out = set()
    try:
        v = float(v)
    except (TypeError, ValueError):
        return out
    for x in (v, abs(v), v / 1e8, abs(v) / 1e8, v / 1e4, abs(v) / 1e4, v / 1e6, abs(v) / 1e6):
        for d in (0, 1, 2):
            out.add(f"{x:.{d}f}")
            out.add(f"{x:,.{d}f}")
    return {o.lstrip("+") for o in out}


def allowed_numbers(facts: dict, extra_text: str = "") -> set[str]:
    allow = set()
    for f in facts.values():
        if isinstance(f.value, str):
            allow |= set(NUM_RE.findall(f.value))
        else:
            allow |= _variants(f.value)
    allow |= set(NUM_RE.findall(extra_text))  # 기간·데이터셋 ID 등 메타 문자열
    allow |= {str(i) for i in range(0, 13)}  # 월(1~12), 소항목 번호
    allow |= {"100"}  # 계절지수 기준값
    return {a.replace(",", "") for a in allow} | allow


UNIT_OF = {"%": "pct", "배": "times", "원": "won", "백만원": "won"}


def _unit_after(line: str, end: int) -> str | None:
    rest = line[end:end + 4].lstrip()
    if rest.startswith("%"):
        return "pct"
    if rest.startswith("배"):
        return "times"
    if rest.startswith(("억", "만 원", "만원", "원", "백만")):
        return "won"
    return None


def allowed_by_unit(facts: dict) -> dict:
    out = {"pct": set(), "times": set(), "won": set()}
    for f in facts.values():
        u = UNIT_OF.get(getattr(f, "unit", ""))
        if u and not isinstance(f.value, str):
            vs = _variants(f.value)
            out[u] |= vs | {v.replace(",", "") for v in vs}
    return out


def check_text(text: str, facts: dict, meta_text: str = "", strict_units: bool = True) -> dict:
    """숫자 대조 + 단위 일치 검사. 예: '73.2%'는 단위가 %인 도구 출력에 73.2가 있어야 통과(계절지수 73.2를 %로 쓰면 실패)."""
    allow = allowed_numbers(facts, meta_text)
    by_unit = allowed_by_unit(facts) if strict_units else None
    meta_nums = {a.replace(",", "") for a in NUM_RE.findall(meta_text)}
    bad, total = [], 0
    for line in text.splitlines():
        for m in NUM_RE.finditer(line):
            tok = m.group(0).lstrip("+")
            total += 1
            plain = tok.replace(",", "")
            if not (tok in allow or plain in allow or tok.lstrip("-") in allow):
                bad.append({"number": tok, "line": line.strip()[:120]}); continue
            if by_unit is not None:
                u = _unit_after(line, m.end())
                if u and plain not in meta_nums and plain.lstrip("-") not in by_unit[u] and plain not in by_unit[u]:
                    bad.append({"number": tok + {"pct": "%", "times": "배", "won": "(금액)"}[u], "line": line.strip()[:120], "reason": "단위 불일치"})
    return {"total_numbers": total, "unverified": bad, "passed": not bad}


def scrub(text: str, facts: dict, meta_text: str = "") -> tuple[str, dict]:
    """미검증 숫자가 있는 줄을 제거한 텍스트와 검증 결과를 반환."""
    res = check_text(text, facts, meta_text)
    if res["passed"]:
        return text, res
    bad_lines = {b["line"] for b in res["unverified"]}
    kept = [ln for ln in text.splitlines() if ln.strip()[:120] not in bad_lines]
    res["removed_lines"] = len(text.splitlines()) - len(kept)
    return "\n".join(kept), res
