"""규칙 기반 질문 이해(LLM 없이 동작). 지역·업종·의도·관심지표를 사전 매칭으로 추출한다."""
from __future__ import annotations
import re
from dataclasses import dataclass, field, asdict
from .mappings import INDUSTRIES, REGION_ALIASES

HDONGS = ['건입동', '구좌읍', '남원읍', '노형동', '대륜동', '대정읍', '대천동', '도두동', '동홍동', '봉개동', '삼도1동', '삼도2동', '삼양동',
          '서홍동', '성산읍', '송산동', '아라동', '안덕면', '애월읍', '연동', '영천동', '예래동', '오라동', '외도동', '용담1동', '용담2동', '우도면',
          '이도1동', '이도2동', '이호동', '일도1동', '일도2동', '정방동', '조천읍', '중문동', '중앙동', '천지동', '추자면', '표선면', '한경면',
          '한림읍', '화북동', '효돈동']

FOCUS_WORDS = {
    "season": ["계절", "성수기", "비수기", "여름", "겨울", "봄", "가을", "몇 월", "몇월", "월별", "시즌"],
    "tourist": ["관광객", "도민", "손님", "고객", "누가", "외국인", "중국인", "관광 의존", "의존"],
    "competition": ["경쟁", "포화", "몇 개", "몇개", "가게 수", "점포 수", "매장 수", "많아", "레드오션", "밀도"],
    "footfall": ["유동인구", "사람", "붐비", "인구"],
    "trend": ["추세", "성장", "코로나", "변화", "늘었", "줄었", "회복"],
    "demographic": ["연령", "나이", "20대", "30대", "40대", "50대", "성별", "여성", "남성", "젊은"],
}
COMPARE_WORDS = ["비교", "vs", "VS", "어디가", "중에", "중 어디", "랑", "이랑", "와 ", "과 ", "아니면"]
RECOMMEND_WORDS = ["추천", "어디", "좋은 동네", "좋은 곳", "유망", "어느 지역", "어느 동네", "순위", "top", "TOP", "상위"]
DATA_WORDS = ["데이터", "자료", "데이터셋"]
DATA_ONLY_WORDS = ["데이터 뭐", "데이터 있", "데이터 찾", "자료 있", "자료 찾", "어떤 데이터", "무슨 데이터", "데이터셋"]
PROFILE_WORDS = ["무슨 업종", "어떤 업종", "뭐가 잘", "뭘 하면", "뭐 하면", "업종 추천", "잘 되는 업종", "잘되는 업종", "인기 업종", "뭐 차리", "뭘 차리"]


@dataclass
class Intent:
    question: str
    intent: str = "unknown"
    regions: list = field(default_factory=list)
    industry: str | None = None
    industry_word: str | None = None
    focus: list = field(default_factory=list)
    parser: str = "rule"
    notes: list = field(default_factory=list)

    def to_dict(self):
        return asdict(self)


def _region_candidates():
    cand = {h: h for h in HDONGS}
    for h in HDONGS:
        short = re.sub(r"(동|읍|면)$", "", h)
        if len(short) >= 2 and not short[-1].isdigit():
            cand.setdefault(short, h)
    cand.update(REGION_ALIASES)
    return sorted(cand.items(), key=lambda x: -len(x[0]))


REGION_CAND = _region_candidates()
IND_CAND = sorted([(a, k) for k, v in INDUSTRIES.items() for a in v["alias"] + [k]], key=lambda x: -len(x[0]))


def find_regions(q: str) -> list[str]:
    found, used = [], []
    for word, h in REGION_CAND:
        for m in re.finditer(re.escape(word), q):
            span = range(m.start(), m.end())
            if any(i in u for u in used for i in span):
                continue
            # '연동'이 '연동해'처럼 다른 단어 일부면 제외하지 않음(지역명 우선) — 단 '중앙'은 '중앙에' 등 오탐 방지
            if word in ("중앙", "천지", "정방", "아라", "오라", "도두") and not re.search(re.escape(word) + r"(동|\b|에|이|은|는|쪽)", q):
                continue
            used.append(span)
            if h not in found:
                found.append((m.start(), h))
    found = sorted(set(found))
    out = []
    for _, h in found:
        if h not in out:
            out.append(h)
    return out


def find_industry(q: str):
    ql = q.lower()
    for word, ind in IND_CAND:
        if word.lower() in ql:
            if word in ("바",) and not re.search(r"(^|\s)바($|\s|를|가)", q):
                continue
            if word == "음료" and "음료점" not in q and "음료" not in q:
                continue
            return ind, word
    return None, None


def parse(question: str) -> Intent:
    q = question.strip()
    it = Intent(question=q)
    it.regions = find_regions(q)
    it.industry, it.industry_word = find_industry(q)
    it.focus = [k for k, ws in FOCUS_WORDS.items() if any(w in q for w in ws)]

    is_data = any(w in q for w in DATA_ONLY_WORDS) or (any(w in q for w in DATA_WORDS) and not it.industry and not it.regions)
    if is_data:
        it.intent = "data_find"
    elif it.industry and len(it.regions) >= 2:
        it.intent = "compare"
    elif it.industry and not it.regions:
        it.intent = "recommend" if (any(w in q for w in RECOMMEND_WORDS) or True) else "recommend"
    elif it.regions and not it.industry:
        it.intent = "compare_regions" if len(it.regions) >= 2 else "region_profile"
    elif it.industry and it.regions:
        it.intent = "seasonality" if (it.focus == ["season"]) else "site_check"
    else:
        it.intent = "unknown"
    if it.intent == "recommend" and not any(w in q for w in RECOMMEND_WORDS):
        it.notes.append("지역이 없어 업종 기준 지역 순위를 보여줍니다.")
    return it
