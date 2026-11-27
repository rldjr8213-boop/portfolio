"""PNU(필지고유번호) 19자리 파서·정규화 + 경기도 지번 주소 파서.

PNU 구조 (19자리)
    법정동코드 10 (시도2 + 시군구3 + 읍면동3 + 리2)
  + 대장구분   1 (1 = 일반/토지대장, 2 = 산/임야대장)
  + 본번       4 (0 채움)
  + 부번       4 (0 채움, 부번 없으면 0000)

예) 4159125324 1 0120 0001  →  경기도 화성시 만세구 향남읍 상신리 120-1

법정동코드 원본: 행정안전부 행정표준코드관리시스템(code.go.kr) '법정동코드 전체자료'
(경기도 41xxxxxxxx 부분만 data/reference/legal_dong_gyeonggi.csv 로 동봉, 공공누리 제1유형).
"""
from __future__ import annotations

import csv
import os
import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Dict, List, Optional, Tuple

_HERE = os.path.dirname(os.path.abspath(__file__))
LEGAL_DONG_CSV = os.path.normpath(os.path.join(_HERE, "..", "data", "reference", "legal_dong_gyeonggi.csv"))

# 경기도 주요 시군구 법정동코드 (앞 5자리 + 00000). 2026-11 행정표준코드 기준.
# 2024-01 부천시 일반구 재도입(원미/소사/오정), 2026-02 화성시 일반구 신설(만세/효행/병점/동탄) 반영.
GYEONGGI_SIGUNGU: Dict[str, str] = {
    "41110": "수원시", "41111": "수원시 장안구", "41113": "수원시 권선구",
    "41115": "수원시 팔달구", "41117": "수원시 영통구",
    "41130": "성남시", "41131": "성남시 수정구", "41133": "성남시 중원구", "41135": "성남시 분당구",
    "41150": "의정부시",
    "41170": "안양시", "41171": "안양시 만안구", "41173": "안양시 동안구",
    "41190": "부천시", "41192": "부천시 원미구", "41194": "부천시 소사구", "41196": "부천시 오정구",
    "41210": "광명시", "41220": "평택시", "41250": "동두천시",
    "41270": "안산시", "41271": "안산시 상록구", "41273": "안산시 단원구",
    "41280": "고양시", "41281": "고양시 덕양구", "41285": "고양시 일산동구", "41287": "고양시 일산서구",
    "41290": "과천시", "41310": "구리시", "41360": "남양주시", "41370": "오산시",
    "41390": "시흥시", "41410": "군포시", "41430": "의왕시", "41450": "하남시",
    "41460": "용인시", "41461": "용인시 처인구", "41463": "용인시 기흥구", "41465": "용인시 수지구",
    "41480": "파주시", "41500": "이천시", "41550": "안성시", "41570": "김포시",
    "41590": "화성시", "41591": "화성시 만세구", "41593": "화성시 효행구",
    "41595": "화성시 병점구", "41597": "화성시 동탄구",
    "41610": "광주시", "41630": "양주시", "41650": "포천시", "41670": "여주시",
    "41800": "연천군", "41820": "가평군", "41830": "양평군",
}

LAND_TYPE = {"1": "일반", "2": "산"}

_PNU_RE = re.compile(r"^\d{19}$")
# 지번: [산] 본번[-부번][번지] — 문자열 끝 부분에서 찾음
_JIBUN_RE = re.compile(r"(?:(산)\s*)?(\d{1,4})(?:\s*-\s*(\d{1,4}))?\s*(?:번지)?\s*(?:(\d{1,4})\s*호)?\s*$")
_PAREN_RE = re.compile(r"\([^)]*\)|\[[^\]]*\]")
_TAIL_RE = re.compile(r"\s*(외\s*\d+\s*필지|외)\s*$")


@dataclass(frozen=True)
class PNU:
    legal_code: str  # 10
    land_type: str   # '1' or '2'
    bonbun: int
    bubun: int

    @property
    def value(self) -> str:
        return f"{self.legal_code}{self.land_type}{self.bonbun:04d}{self.bubun:04d}"

    @property
    def is_mountain(self) -> bool:
        return self.land_type == "2"

    @property
    def jibun(self) -> str:
        s = ("산 " if self.is_mountain else "") + str(self.bonbun)
        return s + (f"-{self.bubun}" if self.bubun else "")

    @property
    def parent_key(self) -> str:
        """분할 필지 탐지용 모번(母番) 키 = 법정동10 + 대장구분1 + 본번4 (부번 무시)."""
        return parent_key(self.value)

    @property
    def sigungu_code(self) -> str:
        return self.legal_code[:5]

    def __str__(self) -> str:  # pragma: no cover
        return self.value


def normalize_pnu(value) -> Optional[str]:
    """여러 표기(공백·하이픈·float 지수표기·자릿수 누락)를 19자리 PNU 문자열로 정규화. 실패 시 None."""
    if value is None:
        return None
    s = str(value).strip()
    if not s or s.lower() in ("nan", "none", "null"):
        return None
    if re.fullmatch(r"\d+\.0+", s):  # 엑셀에서 숫자로 저장된 경우 '4111514100110350007.0'
        s = s.split(".")[0]
    if re.fullmatch(r"\d(\.\d+)?[eE]\+?\d+", s):  # 지수표기는 정밀도 손실 → 거부
        return None
    s = re.sub(r"[\s\-_]", "", s)
    if _PNU_RE.match(s) and s[10] in "12":
        return s
    return None


def parse_pnu(value) -> Optional[PNU]:
    s = normalize_pnu(value)
    if not s:
        return None
    return PNU(s[:10], s[10], int(s[11:15]), int(s[15:19]))


def build_pnu(legal_code: str, bonbun: int, bubun: int = 0, mountain: bool = False) -> str:
    if not re.fullmatch(r"\d{10}", str(legal_code)):
        raise ValueError(f"법정동코드는 10자리 숫자여야 합니다: {legal_code!r}")
    if not (0 < int(bonbun) <= 9999 and 0 <= int(bubun) <= 9999):
        raise ValueError(f"본번/부번 범위 오류: {bonbun}-{bubun}")
    return f"{legal_code}{'2' if mountain else '1'}{int(bonbun):04d}{int(bubun):04d}"


def parent_key(pnu: str) -> str:
    return pnu[:15]


def parse_jibun_text(text: str) -> Optional[Tuple[bool, int, int]]:
    """'산 12-3', '120-1', '1035번지 7호', '120' → (산여부, 본번, 부번)."""
    if not text:
        return None
    s = _TAIL_RE.sub("", _PAREN_RE.sub(" ", str(text))).strip()
    s = re.sub(r"[대전답임잡공도천구유제학주창철묘장차과목광염양수원종사]$", "", s).strip()  # 'JIBUN' 필드 지목 접미사 (예: 120-1대)
    m = _JIBUN_RE.search(s)
    if not m:
        return None
    mountain = bool(m.group(1))
    bon = int(m.group(2))
    bu = int(m.group(3) or m.group(4) or 0)
    if bon <= 0:
        return None
    return mountain, bon, bu


# ---------------------------------------------------------------- 법정동 테이블
@dataclass(frozen=True)
class LegalDong:
    code: str
    name: str      # '경기도 화성시 만세구 향남읍 상신리'
    exists: bool

    @property
    def tokens(self) -> Tuple[str, ...]:
        t = tuple(self.name.split())
        return t[1:] if t and t[0] == "경기도" else t

    @property
    def is_dong_level(self) -> bool:
        return self.code[5:8] != "000"


@lru_cache(maxsize=4)
def load_legal_dong(path: str = LEGAL_DONG_CSV) -> Tuple[Dict[str, LegalDong], Dict[str, List[LegalDong]]]:
    """(code → LegalDong, 마지막 토큰 → [LegalDong]) 반환."""
    by_code: Dict[str, LegalDong] = {}
    by_last: Dict[str, List[LegalDong]] = {}
    with open(path, encoding="utf-8") as f:
        for row in csv.DictReader(f):
            ld = LegalDong(row["code"], " ".join(row["name"].split()), row["status"].strip() == "존재")
            by_code[ld.code] = ld
            if ld.is_dong_level:
                by_last.setdefault(ld.tokens[-1], []).append(ld)
    return by_code, by_last


def _is_subsequence(small: Tuple[str, ...], big: Tuple[str, ...]) -> bool:
    it = iter(big)
    return all(tok in it for tok in small)


def _region_tokens(text: str) -> List[str]:
    s = _PAREN_RE.sub(" ", str(text))
    toks = [t for t in re.split(r"[\s,]+", s) if t]
    toks = [t for t in toks if t not in ("경기도", "경기", "경기도청")]
    out = []
    for t in toks:
        # '수원시팔달구' 처럼 붙여 쓴 경우 분리
        parts = re.findall(r".+?(?:시|군|구|읍|면|동|리|가)(?=.|$)", t) if len(t) > 4 and not t[-1].isdigit() else [t]
        out.extend(parts if "".join(parts) == t else [t])
    return out


def resolve_legal_code(region_text: str) -> Tuple[Optional[str], str]:
    """'화성시 향남읍 상신리' → ('4159125324', 'ok'). 현존 코드를 우선하며 모호하면 (None, 사유)."""
    by_code, by_last = load_legal_dong()
    toks = tuple(_region_tokens(region_text))
    if not toks:
        return None, "법정동명 없음"
    cands = [ld for ld in by_last.get(toks[-1], []) if _is_subsequence(toks, ld.tokens)]
    if not cands:
        return None, f"경기도 법정동 '{' '.join(toks)}' 미발견"
    live = [c for c in cands if c.exists]
    pool = live or cands
    if len(pool) > 1:
        # 토큰 수 차이가 가장 적은 후보 (예: '인계동'만 쓴 경우 다수 시군구 충돌 가능)
        best = min(len(c.tokens) - len(toks) for c in pool)
        pool = [c for c in pool if len(c.tokens) - len(toks) == best]
    if len(pool) > 1:
        return None, "법정동 모호: " + ", ".join(c.name for c in pool[:4])
    return pool[0].code, "ok" if pool[0].exists else "폐지코드"


def modernize_legal_code(code: str) -> str:
    """폐지된 법정동코드(예: 화성시 일반구 신설 전 4159025924)를 현존 코드로 변환. 불가 시 원본 반환."""
    by_code, by_last = load_legal_dong()
    ld = by_code.get(code)
    if ld is None or ld.exists or not ld.is_dong_level:
        return code
    cands = [c for c in by_last.get(ld.tokens[-1], []) if c.exists and _is_subsequence(ld.tokens, c.tokens)]
    return cands[0].code if len(cands) == 1 else code


def modernize_pnu(pnu: str) -> str:
    return modernize_legal_code(pnu[:10]) + pnu[10:]


def parse_address_to_pnu(address: str) -> Tuple[Optional[str], str]:
    """경기도 지번 주소 → (PNU, 상태메시지).

    지원: '경기도 수원시 팔달구 인계동 1035-7', '화성시 향남읍 상신리 산 12-3',
          '용인시 처인구 포곡읍 둔전리 312번지', '인계동 1035번지 7호 (주택)'
    도로명주소는 PNU로 직접 변환할 수 없음 → 행안부 주소기반산업지원서비스 API로 지번 변환 후 사용.
    """
    if not address or not str(address).strip():
        return None, "주소 없음"
    s = _TAIL_RE.sub("", _PAREN_RE.sub(" ", str(address))).strip()
    m = _JIBUN_RE.search(s)
    if not m:
        if re.search(r"(로|길)\s*\d", s):
            return None, "도로명주소 — 지번 변환 필요"
        return None, "지번 형식 아님"
    region = s[: m.start()].strip()
    if re.search(r"\d*(번?길|로|대로)$", region):
        return None, "도로명주소 — 지번 변환 필요"
    code, msg = resolve_legal_code(region)
    if not code:
        return None, msg
    mountain = bool(m.group(1))
    bon = int(m.group(2))
    bu = int(m.group(3) or m.group(4) or 0)
    try:
        return build_pnu(code, bon, bu, mountain), msg
    except ValueError as e:
        return None, str(e)


def legal_name(code: str, short: bool = True) -> str:
    by_code, _ = load_legal_dong()
    ld = by_code.get(code)
    if not ld:
        return code
    return " ".join(ld.tokens) if short else ld.name


def sigungu_name(pnu_or_code: str) -> str:
    c5 = str(pnu_or_code)[:5]
    if c5 in GYEONGGI_SIGUNGU:
        return GYEONGGI_SIGUNGU[c5]
    by_code, _ = load_legal_dong()
    ld = by_code.get(c5 + "00000")
    return " ".join(ld.tokens) if ld else c5


def pnu_to_address(pnu: str) -> str:
    p = parse_pnu(pnu)
    if not p:
        return str(pnu)
    return f"{legal_name(p.legal_code)} {p.jibun}"
