"""J3 '데이터 찾기' 단계: 질문 → 관련 데이터셋 추천.

1) 큐레이션 카탈로그(15종): 창업·상권 질문에 쓸 수 있는 제주 데이터. 로컬 보유 여부·기간·한계를 함께 관리.
2) 제주데이터허브 전체 공개 메타(1,258건) 키워드 검색: 큐레이션 밖의 관련 데이터도 '추가 확보 후보'로 안내.
자유 코드 실행 없이, 선택된 데이터셋은 고정 분석 도구(tools.py)에만 연결된다.
"""
from __future__ import annotations
import json, re
from functools import lru_cache
from .config import CATALOG_DIR, PROC_DIR

# status: local(분석에 바로 사용) / login(허브 로그인 후 다운로드하면 자동 확장) / reference(설명용)
CURATED = [
    {"key": "746", "hub_id": 746, "title": "주제1_예비창업자를 위한 업종별 카드 매출과 매장수 매쉬업",
     "source": "제주데이터허브 #746 (제주빅데이터센터 데이터 활용) · 공공데이터포털 15074691 동일 데이터", "period": "2017-01~2020-04 (포털 공개분)",
     "grain": "법정동·읍면 × 업종(42) × 이용자구분(도민/내국인/외국인/법인) × 성·연령 × 월", "license": "공공데이터포털 이용허락범위 제한 없음",
     "tags": ["매출", "카드", "도민", "관광객", "고객", "계절", "성수기", "비수기", "연령", "성별", "추세", "코로나", "창업", "업종", "매장수"],
     "tables": ["sales746", "demo746", "city_stores746"], "status": "local",
     "limits": "매장수 컬럼은 행정시(제주시/서귀포시)×업종 단위 값 → 읍면동 '매장당 매출' 계산에 쓰면 안 됨(에이전트가 자동 차단). 카드 이용금액 기준이며 현금·전체 매출과 다를 수 있음."},
    {"key": "748", "hub_id": 748, "title": "주제3_상권분석을 위한 유동인구에 따른 카드 매출액 변화 매쉬업",
     "source": "제주데이터허브 #748 · 공공데이터포털 15074768", "period": "2017-01~2020-04 (포털 공개분)",
     "grain": "행정동(43) × 업종 × 성별 × 월, 거주·근무·방문 유동인구 월합계", "license": "공공데이터포털 이용허락범위 제한 없음",
     "tags": ["유동인구", "방문", "거주", "근무", "상권", "매출", "인구", "사람", "붐비"],
     "tables": ["flow748", "sales748"], "status": "local",
     "limits": "유동인구는 시간대별 정각 측정 인구의 월합계(사람 수가 아닌 '인구·시간' 누적치) → 지역 간 상대 비교용."},
    {"key": "758", "hub_id": 758, "title": "주제8_유동인구 비율 대비 지역별 인기있는 업종 추천 매쉬업",
     "source": "제주데이터허브 #758 · 공공데이터포털 15074778", "period": "2018-01~2020-04 (포털 공개분)",
     "grain": "행정동 × 업종 × 월, 총 유동인구", "license": "공공데이터포털 이용허락범위 제한 없음",
     "tags": ["인기", "업종", "추천", "유동인구"], "tables": ["sales758"], "status": "local",
     "limits": "748과 같은 원천 → 에이전트가 두 데이터의 매출 합계를 교차검증하는 데 사용."},
    {"key": "shops", "hub_id": 793, "title": "상가(상권)정보 — 영업 중 상가업소 (제주 2026-09)",
     "source": "소상공인시장진흥공단 상가(상권)정보 (공공데이터포털 15083033, 2026-09-30 기준) · 제주데이터허브 #793(2025-09 동일 원천)", "period": "2026-09 스냅샷",
     "grain": "점포 1곳 = 1행, 행정동·업종 대/중/소분류·좌표", "license": "공공데이터포털 이용허락범위 제한 없음",
     "tags": ["경쟁", "점포", "가게", "매장", "밀도", "포화", "상가", "현재", "최근", "카페수"],
     "tables": ["shops"], "status": "local",
     "limits": "등록 기준 영업 중 업소. 폐업 반영 시차·누락 가능. 상호명·주소는 사용하지 않음."},
    {"key": "1048", "hub_id": 1048, "title": "업종별 성별 카드 이용 정보 (제주 전체)",
     "source": "제주데이터허브 #1048 (제주빅데이터센터)", "period": "2018-01~2025-06",
     "grain": "업종 × 이용자구분 × 성별 × 월 (지역 구분 없음)", "license": "제주데이터허브 이용약관",
     "tags": ["최근", "2025", "추세", "회복", "업종", "성별", "변화"], "tables": ["card1048"], "status": "login",
     "limits": "허브 회원 다운로드 데이터. 지역 컬럼이 없어 '제주 전체 같은 업종의 최근 흐름'에만 사용(읍면동 값 아님)."},
    {"key": "495", "hub_id": 495, "title": "메뉴별 외식업 매출액 (2019~2024)", "source": "제주데이터허브 #495", "period": "2019~2024",
     "grain": "메뉴 × 기간", "license": "제주데이터허브 이용약관", "tags": ["메뉴", "외식", "음식", "식당", "매출"], "tables": [], "status": "login",
     "limits": "외식업 한정."},
    {"key": "1047", "hub_id": 1047, "title": "업종별 성별 외식업 이용 정보 (2019~2024)", "source": "제주데이터허브 #1047", "period": "2019~2024",
     "grain": "외식 업종 × 성별", "license": "제주데이터허브 이용약관", "tags": ["외식", "식당", "성별", "최근"], "tables": [], "status": "login", "limits": "외식업 한정."},
    {"key": "502", "hub_id": 502, "title": "시간대별 카드 이용금액 현황 (2018~2025-06)", "source": "제주데이터허브 #502", "period": "2018-01~2025-06",
     "grain": "시간대 × 기간", "license": "제주데이터허브 이용약관", "tags": ["시간대", "영업시간", "저녁", "아침", "심야"], "tables": [], "status": "login", "limits": "지역·업종 구분 여부는 다운로드 후 확인 필요."},
    {"key": "504", "hub_id": 504, "title": "요일별 카드 이용 건수 비교 (2018~2025-06)", "source": "제주데이터허브 #504", "period": "2018-01~2025-06",
     "grain": "요일 × 기간", "license": "제주데이터허브 이용약관", "tags": ["요일", "주말", "평일", "휴무"], "tables": [], "status": "login", "limits": ""},
    {"key": "520", "hub_id": 520, "title": "제주도 방문 내국인 유동인구 추이 (2018~2025-04)", "source": "제주데이터허브 #520", "period": "2018-01~2025-04",
     "grain": "월 단위 추이", "license": "제주데이터허브 이용약관", "tags": ["관광객", "방문", "유동인구", "최근", "추이"], "tables": [], "status": "login", "limits": ""},
    {"key": "583", "hub_id": 583, "title": "읍면동 단위 내국인 유동인구 (API, 자동갱신)", "source": "제주데이터허브 #583 OpenAPI", "period": "일 단위 자동갱신",
     "grain": "읍면동 × 일", "license": "제주데이터허브 이용약관(API 키 필요)", "tags": ["유동인구", "읍면동", "최신", "일별"], "tables": [], "status": "login",
     "limits": "허브 프로젝트 키 필요. 제출본에는 키 미포함."},
    {"key": "591", "hub_id": 591, "title": "관광지별 내국인 유입자 수 (2009~2024, 월)", "source": "제주데이터허브 #591", "period": "2009-01~2024-12",
     "grain": "관광지 × 월", "license": "제주데이터허브 이용약관", "tags": ["관광지", "관광객", "유입", "방문객"], "tables": [], "status": "login", "limits": "관광지명 단위(행정동 키 없음)."},
    {"key": "837", "hub_id": 837, "title": "관광 숙박업 정보 (2025-09)", "source": "제주데이터허브 #837", "period": "2025-09",
     "grain": "숙박업소", "license": "제주데이터허브 이용약관", "tags": ["숙박", "호텔", "펜션", "게스트하우스"], "tables": [], "status": "login", "limits": ""},
    {"key": "549", "hub_id": 549, "title": "제주특별자치도 연도별 인구추이 (1999~2024)", "source": "제주데이터허브 #549", "period": "1999~2024",
     "grain": "연도", "license": "제주데이터허브 이용약관", "tags": ["인구", "주민", "거주"], "tables": [], "status": "login", "limits": "도 전체."},
    {"key": "center", "hub_id": None, "title": "제주빅데이터센터 방문 분석 데이터 (카드·유동인구·버스 등, 센터 내 이용)",
     "source": "제주빅데이터센터 오프라인 분석환경", "period": "센터 보유분", "grain": "예: 카드 1-01~1-32, 유동인구 4-xx 시트(컬럼 예시 제공)",
     "license": "센터 이용규정", "tags": ["센터", "최신", "세부", "카드", "유동인구"], "tables": [], "status": "reference",
     "limits": "센터 PC에서만 이용. data/raw에 같은 컬럼 구조 CSV를 넣으면 전처리 확장 지점(data_prep.py)에서 연결."},
]

STATUS_LABEL = {"local": "✅ 분석에 사용", "login": "🔑 허브 로그인 후 추가 가능", "reference": "🏢 센터 내 데이터"}

INTENT_TAGS = {
    "site_check": ["매출", "고객", "경쟁", "계절", "유동인구", "창업", "추세"],
    "compare": ["매출", "경쟁", "고객", "유동인구"],
    "recommend": ["매출", "경쟁", "유동인구", "추천", "인기", "추세"],
    "region_profile": ["업종", "매출", "인기", "유동인구", "점포"],
    "seasonality": ["계절", "성수기", "비수기", "매출"],
    "data_find": [],
}


def _tokens(text: str) -> list[str]:
    return [t for t in re.split(r"[^0-9A-Za-z가-힣]+", text) if len(t) >= 2]


def available_tables() -> set[str]:
    return {p.stem for p in PROC_DIR.glob("*.parquet")}


def curated_status(item) -> str:
    """로그인 데이터라도 사용자가 원본을 넣어 전처리했으면 local로 승격."""
    if item["tables"] and all(t in available_tables() for t in item["tables"]):
        return "local"
    return item["status"] if item["status"] != "local" else "missing"


def _live_period(it) -> str:
    """전처리 manifest에 실제 기간이 있으면 그 값을 쓴다(데이터 갱신 시 자동 반영)."""
    try:
        src = json.loads((PROC_DIR / "manifest.json").read_text(encoding="utf-8"))["sources"]
        per = src.get(it["key"], {}).get("period")
        if per:
            note = ""
            if it["key"] == "746":
                note = " (포털 통합본 + 허브 연도별 파일)" if len(src["746"].get("files", [])) > 1 else " (포털 공개분)"
            return f"{per[0]}~{per[1]}{note}"
    except Exception:
        pass
    return it["period"]


def select_datasets(question: str, intent: str, focus: list[str] | None = None, k: int = 6):
    qtok = set(_tokens(question)) | set(focus or []) | set(INTENT_TAGS.get(intent, []))
    scored = []
    for it in CURATED:
        hit = [t for t in it["tags"] if any(t in q or q in t for q in qtok)]
        score = len(hit) + (2 if curated_status(it) == "local" else 0)
        if hit:
            scored.append((score, it, hit))
    scored.sort(key=lambda x: -x[0])
    out = []
    for score, it, hit in scored[:k]:
        out.append({**{k2: it[k2] for k2 in ("key", "hub_id", "title", "source", "period", "grain", "limits", "license")}, "period": _live_period(it),
                    "status": curated_status(it), "matched": hit, "score": score})
    return out


@lru_cache(maxsize=1)
def hub_catalog():
    p = CATALOG_DIR / "hub_catalog.json"
    if not p.exists():
        return []
    return json.loads(p.read_text(encoding="utf-8"))["items"]


STOP = {"제주", "제주도", "제주특별자치도", "데이터", "정보", "현황", "관련", "뭐가", "있어", "알려줘", "어떤", "찾아줘", "있나요", "보여줘", "목록"}


def search_hub(query: str, k: int = 8):
    """허브 공개 메타 전체(1,258건) 키워드 검색. 제목 가중치 3, 설명·태그·컬럼 1."""
    toks = [t for t in _tokens(query) if t not in STOP]
    if not toks:
        return []
    res = []
    for it in hub_catalog():
        title = it["title"]; body = " ".join([it.get("desc") or "", it.get("tag") or "", " ".join(it.get("columns") or [])])
        s = sum(3 * (t in title) + (t in body) for t in toks)
        if s > 0:
            res.append((s, it))
    res.sort(key=lambda x: (-x[0], -(int((x[1].get("end") or "0000")[:4]) if (x[1].get("end") or "0")[:4].isdigit() else 0)))
    return [{"id": it["id"], "title": it["title"], "period": f"{it.get('start') or '?'} ~ {it.get('end') or '?'}",
             "types": "/".join(it.get("types") or []), "login_required": it.get("login_required"), "url": it["url"], "score": s}
            for s, it in res[:k]]
