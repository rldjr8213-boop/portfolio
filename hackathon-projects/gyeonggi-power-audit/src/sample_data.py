"""예시 데이터 (데모) 생성기.

⚠ 여기서 만드는 필지 경계·건물·명의자·한전 계약은 모두 가상의 '예시 데이터 (데모)'입니다.
   법정동코드와 지번 체계만 실제 규격(행정표준코드)을 따르며, 경계 좌표·명의자·사용량은 실제 자료가 아닙니다.

생성 파일 (data/sample/)
  parcels_epsg5186_cp949.shp(.dbf/.shx/.prj)  연속지적도 형식 SHP — EPSG:5186, DBF는 CP949(브이월드 원본과 동일, .cpg 없음)
  parcels.geojson                              같은 필지, EPSG:4326 GeoJSON
  buildings.geojson                            GIS건물통합정보 형식 건물 폴리곤, EPSG:4326
  related_jibun.csv                            건축물대장 부속지번(대표 PNU ↔ 부속 PNU)
  kepco_usage_sample.csv                       한전 전기사용 CSV (UTF-8 BOM)

시나리오
  Case 1 (높음)  화성시 만세구 향남읍 상신리 120-1·120-2·120-3: 공장 1동이 분할된 3필지에 걸침, 동일 명의 농사용+일반용
  Case 2 (높음)  수원시 팔달구 인계동 1035-7: 동일 명의 주택용 계량기 3개 (각 200kWh 직하)
  Case 3 (중간)  용인시 처인구 포곡읍 둔전리 312·313: 0.6m 미세 간격 + 건축물대장 부속지번, 창고·사무실 일반용
  Case 4 (정상)  인계동 1036-1·1036-2: 경계·건물 공유하지만 명의자 다름 → 반드시 미탐지
  참고  (낮음)  둔전리 330·331: 동일 명의 연접 2필지, 각각 일반용 (별도 사업장일 수 있는 참고 건)
  대조군        상신리 133(도로 8m 건너 동일 명의), 둔전리 340(원거리 동일 명의), 인계동 1035-5(동일 지번 타 명의 2계량)
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
import os
from typing import Dict, List, Tuple

import shapefile
from pyproj import CRS
from shapely.geometry import Polygon, box, mapping
from shapely.geometry.polygon import orient

from .connectors import make_crs, reproject
from .pnu import build_pnu, pnu_to_address

DEMO_LABEL = "예시 데이터 (데모)"
_HERE = os.path.dirname(os.path.abspath(__file__))
SAMPLE_DIR = os.path.normpath(os.path.join(_HERE, "..", "data", "sample"))

# 법정동코드: 행정표준코드관리시스템 2026-11 기준 실제 코드
LD_SANGSIN = "4159125324"   # 경기도 화성시 만세구 향남읍 상신리
LD_INGYE = "4111514100"     # 경기도 수원시 팔달구 인계동
LD_DUNJEON = "4146125023"   # 경기도 용인시 처인구 포곡읍 둔전리

# 대략적인 지역 기준점(경도, 위도) — 예시 필지 배치용
AREAS = {
    "H": {"legal": LD_SANGSIN, "lonlat": (126.9135, 37.0985), "rot": 8.0},
    "S": {"legal": LD_INGYE, "lonlat": (127.0320, 37.2665), "rot": -15.0},
    "Y": {"legal": LD_DUNJEON, "lonlat": (127.2320, 37.2770), "rot": 20.0},
}

# (지역, 지번, 지목, x0, y0, x1, y1)  — 지역 로컬 미터 좌표
PARCELS = [
    # 화성 상신리 (공장 지대)
    ("H", "118", "공", 0, 0, 30, 40), ("H", "119", "공", 30, 0, 60, 40),
    ("H", "120-1", "공", 60, 0, 100, 40), ("H", "120-2", "공", 100, 0, 140, 40), ("H", "120-3", "답", 140, 0, 180, 40),
    ("H", "121", "공", 180, 0, 210, 40), ("H", "122-1", "대", 210, 0, 240, 40),
    ("H", "130", "공", 0, 48, 45, 88), ("H", "131", "공", 45, 48, 90, 88),
    ("H", "132-1", "대", 90, 48, 135, 88), ("H", "132-2", "대", 135, 48, 180, 88), ("H", "133", "공", 180, 48, 240, 88),
    ("H", "산 15-2", "임", 0, 96, 240, 150),
    # 수원 인계동 (주거지)
    ("S", "1035-5", "대", 0, 0, 13, 20), ("S", "1035-6", "대", 13, 0, 26, 20), ("S", "1035-7", "대", 26, 0, 40, 20),
    ("S", "1035-8", "대", 40, 0, 53, 20), ("S", "1035-9", "대", 53, 0, 66, 20), ("S", "1035-10", "대", 66, 0, 79, 20),
    ("S", "1036", "대", 0, 26, 16, 46), ("S", "1036-1", "대", 16, 26, 32, 46), ("S", "1036-2", "대", 32, 26, 48, 46),
    ("S", "1036-3", "대", 48, 26, 64, 46), ("S", "1037", "대", 64, 26, 79, 46),
    # 용인 둔전리 (창고·근생)
    ("Y", "311", "대", -35, 0, 0, 30), ("Y", "312", "창", 0, 0, 40, 30), ("Y", "313", "대", 40.6, 0, 80, 30),
    ("Y", "314", "대", 80, 0, 115, 30),
    ("Y", "330", "대", 0, 37, 40, 67), ("Y", "331", "대", 40, 37, 80, 67), ("Y", "332", "대", 80, 37, 115, 67),
    ("Y", "340", "대", 120, 37, 150, 67),
]

# (지역, 건물ID, 건물명, 용도, x0, y0, x1, y1)
BUILDINGS = [
    ("H", "DEMO-B-H01", "가나다정밀 제1공장(예시)", "공장", 66, 6, 174, 34),
    ("H", "DEMO-B-H02", "예시창고", "창고시설", 4, 8, 26, 32), ("H", "DEMO-B-H03", "예시공장B", "공장", 34, 6, 56, 34),
    ("H", "DEMO-B-H04", "예시공장C", "공장", 184, 8, 206, 32), ("H", "DEMO-B-H05", "예시주택", "단독주택", 214, 6, 236, 30),
    ("H", "DEMO-B-H06", "예시공장D", "공장", 5, 54, 40, 82), ("H", "DEMO-B-H07", "예시공장E", "공장", 50, 55, 85, 80),
    ("H", "DEMO-B-H08", "예시근생A", "제2종근린생활시설", 95, 53, 130, 82),
    ("H", "DEMO-B-H09", "예시근생B", "제2종근린생활시설", 140, 53, 175, 82),
    ("H", "DEMO-B-H10", "가나다정밀 자재동(예시)", "창고시설", 190, 55, 232, 82),
    ("S", "DEMO-B-S01", "", "단독주택", 1.5, 1.5, 11.5, 17), ("S", "DEMO-B-S02", "", "단독주택", 14.5, 1.5, 24.5, 17),
    ("S", "DEMO-B-S03", "예시하우스(다가구)", "다가구주택", 27.5, 1.5, 38.5, 18),
    ("S", "DEMO-B-S04", "", "단독주택", 41.5, 1.5, 51.5, 17), ("S", "DEMO-B-S05", "", "단독주택", 54.5, 1.5, 64.5, 17),
    ("S", "DEMO-B-S06", "", "근린생활시설", 67.5, 1.5, 77.5, 17),
    ("S", "DEMO-B-S10", "", "단독주택", 1.5, 28, 14, 44), ("S", "DEMO-B-S20", "예시빌라(다세대)", "다세대주택", 19, 29, 45, 43),
    ("S", "DEMO-B-S30", "", "단독주택", 50, 28, 62, 44), ("S", "DEMO-B-S40", "", "단독주택", 65.5, 28, 77.5, 44),
    ("Y", "DEMO-B-Y01", "", "단독주택", -31, 4, -4, 26), ("Y", "DEMO-B-Y02", "라마바물류 창고동(예시)", "창고시설", 4, 4, 36, 26),
    ("Y", "DEMO-B-Y03", "라마바물류 사무동(예시)", "업무시설", 46, 6, 74, 24), ("Y", "DEMO-B-Y04", "", "근린생활시설", 84, 4, 111, 26),
    ("Y", "DEMO-B-Y05", "예시공방", "근린생활시설", 4, 41, 36, 63), ("Y", "DEMO-B-Y06", "예시카페", "근린생활시설", 44, 41, 76, 63),
    ("Y", "DEMO-B-Y07", "", "단독주택", 84, 41, 111, 63), ("Y", "DEMO-B-Y08", "라마바물류 기숙사(예시)", "공동주택", 124, 41, 146, 63),
]

# 건축물대장 부속지번 (대표, 부속)
RELATED = [("Y", "312", "Y", "313"), ("Y", "314", "Y", "332")]

# 가상 명의자 (실존 인물·법인 아님)
OWNERS = {
    "A": "가나다정밀(주)", "B": "박예시", "C": "최가상", "D": "정데모", "E": "강샘플", "F": "조예시",
    "G": "윤가상", "H": "장데모", "I": "임샘플", "J": "한예시", "K": "오가상", "L": "서데모", "M": "신샘플",
    "N": "권예시", "O": "황가상", "P": "안데모", "Q": "송샘플", "R": "류예시", "S": "전가상", "T": "홍데모",
    "U": "고샘플", "V": "라마바물류(주)", "W": "김예시", "X": "문가상", "Y": "양데모", "Z": "배샘플",
}

# (고객번호, 명의자, 지역, 지번, 입력방식[pnu|addr|addr_legacy], 계약종별, 계약전력kW, 월사용량kWh, 도로명주소, 비고)
METERS = [
    ("DEMO-0001", "A", "H", "120-1", "addr_legacy", "농사용(을)", 95, 18400, "", "Case1 공장 분할필지"),
    ("DEMO-0002", "A", "H", "120-2", "pnu", "일반용(갑)Ⅱ 고압A", 150, 26800, "", "Case1"),
    ("DEMO-0003", "A", "H", "120-3", "pnu", "농사용(갑)", 40, 6200, "", "Case1"),
    ("DEMO-0004", "A", "H", "133", "pnu", "일반용(갑)Ⅰ", 30, 3100, "", "대조군: 도로 8m 건너 동일 명의"),
    ("DEMO-0005", "B", "H", "118", "pnu", "산업용(갑)Ⅰ", 75, 9800, "", ""),
    ("DEMO-0006", "C", "H", "119", "addr", "일반용(갑)Ⅰ", 50, 5200, "", ""),
    ("DEMO-0007", "D", "H", "121", "pnu", "산업용(갑)Ⅰ", 60, 8700, "", ""),
    ("DEMO-0008", "E", "H", "122-1", "pnu", "주택용(저압)", 5, 310, "", ""),
    ("DEMO-0009", "F", "H", "130", "pnu", "산업용(갑)Ⅰ", 80, 11200, "", ""),
    ("DEMO-0010", "G", "H", "131", "addr", "산업용(갑)Ⅰ", 70, 9400, "", ""),
    ("DEMO-0011", "H", "H", "132-1", "pnu", "일반용(갑)Ⅰ", 20, 1900, "", "대조군: 분할필지지만 명의 다름"),
    ("DEMO-0012", "I", "H", "132-2", "pnu", "일반용(갑)Ⅰ", 20, 2100, "", "대조군: 분할필지지만 명의 다름"),
    ("DEMO-0101", "J", "S", "1035-7", "pnu", "주택용(저압)", 3, 198, "", "Case2 동일지번 3계량"),
    ("DEMO-0102", "J", "S", "1035-7", "addr", "주택용(저압)", 3, 195, "", "Case2"),
    ("DEMO-0103", "J", "S", "1035-7", "addr_hobun", "주택용(저압)", 3, 199, "", "Case2"),
    ("DEMO-0104", "K", "S", "1035-5", "pnu", "주택용(저압)", 3, 220, "", "대조군: 동일지번 타명의 2계량(임차상가)"),
    ("DEMO-0105", "L", "S", "1035-5", "pnu", "일반용(갑)Ⅰ", 10, 1400, "", "대조군: 임차 상가"),
    ("DEMO-0106", "M", "S", "1035-6", "pnu", "주택용(저압)", 3, 260, "", ""),
    ("DEMO-0107", "N", "S", "1035-8", "addr", "주택용(저압)", 3, 240, "", "대조군: 연접 타명의"),
    ("DEMO-0108", "O", "S", "1035-9", "pnu", "주택용(저압)", 3, 310, "", "대조군: 연접 타명의"),
    ("DEMO-0109", "P", "S", "1035-10", "pnu", "일반용(갑)Ⅰ", 7, 900, "", ""),
    ("DEMO-0110", "Q", "S", "1036-1", "pnu", "주택용(저압)", 3, 280, "", "Case4 정상: 경계·건물 공유, 명의 다름"),
    ("DEMO-0111", "R", "S", "1036-2", "addr", "주택용(저압)", 3, 265, "", "Case4 정상: 경계·건물 공유, 명의 다름"),
    ("DEMO-0112", "S", "S", "1036", "pnu", "주택용(저압)", 3, 230, "", ""),
    ("DEMO-0113", "T", "S", "1036-3", "pnu", "주택용(저압)", 3, 205, "", ""),
    ("DEMO-0114", "U", "S", "1037", "pnu", "주택용(저압)", 3, 330, "", ""),
    ("DEMO-0201", "V", "Y", "312", "pnu", "일반용(갑)Ⅰ", 60, 7800, "", "Case3 창고"),
    ("DEMO-0202", "V", "Y", "313", "addr", "일반용(갑)Ⅰ", 20, 2100, "", "Case3 사무실"),
    ("DEMO-0203", "V", "Y", "340", "pnu", "주택용(저압)", 5, 420, "", "대조군: 원거리 동일 명의"),
    ("DEMO-0204", "W", "Y", "330", "pnu", "일반용(갑)Ⅰ", 15, 1600, "", "참고(낮음): 연접 동일 명의"),
    ("DEMO-0205", "W", "Y", "331", "pnu", "일반용(갑)Ⅰ", 15, 1750, "", "참고(낮음): 연접 동일 명의"),
    ("DEMO-0206", "X", "Y", "311", "pnu", "주택용(저압)", 3, 280, "", ""),
    ("DEMO-0207", "Y", "Y", "314", "pnu", "일반용(갑)Ⅰ", 20, 2300, "", ""),
    ("DEMO-0208", "Z", "Y", "332", "addr", "주택용(저압)", 3, 300, "", "대조군: 부속지번 있으나 명의 다름"),
    # 매칭 실패 예시 (리포트의 '미연결' 목록 확인용)
    ("DEMO-0901", "Z", "Y", None, "road", "일반용(갑)Ⅰ", 5, 500, "경기도 용인시 처인구 포곡읍 예시로 999", "도로명만 있음"),
    ("DEMO-0902", "Y", "Y", "999", "pnu", "일반용(갑)Ⅰ", 5, 450, "", "지적도에 없는 PNU"),
]


def _jibun_tuple(j: str) -> Tuple[bool, int, int]:
    m = j.startswith("산")
    s = j.replace("산", "").strip()
    bon, _, bu = s.partition("-")
    return m, int(bon), int(bu or 0)


def _area_transform(area: str):
    a = AREAS[area]
    o = reproject_point(*a["lonlat"])
    th = math.radians(a["rot"])
    c, s = math.cos(th), math.sin(th)

    def f(x, y):
        return (o[0] + x * c - y * s, o[1] + x * s + y * c)
    return f


def reproject_point(lon, lat):
    from shapely.geometry import Point
    p = reproject(Point(lon, lat), make_crs(4326), make_crs(5179))
    return (p.x, p.y)


def _poly(area, x0, y0, x1, y1) -> Polygon:
    f = _area_transform(area)
    return Polygon([f(x0, y0), f(x1, y0), f(x1, y1), f(x0, y1)])


def pnu_of(area: str, jibun: str) -> str:
    m, bon, bu = _jibun_tuple(jibun)
    return build_pnu(AREAS[area]["legal"], bon, bu, m)


def owner_hash(code: str) -> str:
    return "DEMO" + hashlib.sha256(("demo-owner-" + code).encode()).hexdigest()[:12].upper()


def generate(out_dir: str = SAMPLE_DIR) -> Dict[str, str]:
    os.makedirs(out_dir, exist_ok=True)
    c5179, c4326, c5186 = make_crs(5179), make_crs(4326), make_crs(5186)
    paths = {}

    # ---- 필지 SHP (EPSG:5186, CP949)
    shp = os.path.join(out_dir, "parcels_epsg5186_cp949")
    w = shapefile.Writer(shp, shapeType=shapefile.POLYGON, encoding="cp949")
    w.field("PNU", "C", 19)
    w.field("JIBUN", "C", 30)
    w.field("ADDR", "C", 80)
    w.field("JIMOK", "C", 4)
    w.field("DATA_TYPE", "C", 30)
    feats = []
    for area, jibun, jimok, x0, y0, x1, y1 in PARCELS:
        g = _poly(area, x0, y0, x1, y1)
        pnu = pnu_of(area, jibun)
        g86 = orient(reproject(g, c5179, c5186), sign=-1.0)  # SHP 외곽 링은 시계방향
        w.poly([[list(map(float, xy)) for xy in g86.exterior.coords]])
        w.record(pnu, f"{jibun}{jimok}", pnu_to_address(pnu), jimok, DEMO_LABEL)
        g4 = orient(reproject(g, c5179, c4326), sign=1.0)
        feats.append({"type": "Feature", "id": pnu,
                      "properties": {"pnu": pnu, "jibun": f"{jibun}{jimok}", "addr": pnu_to_address(pnu),
                                     "jimok": jimok, "data_type": DEMO_LABEL},
                      "geometry": _round_geom(mapping(g4))})
    w.close()
    with open(shp + ".prj", "w", encoding="ascii") as f:
        f.write(CRS.from_epsg(5186).to_wkt("WKT1_ESRI"))
    paths["parcels_shp"] = shp + ".shp"
    p = os.path.join(out_dir, "parcels.geojson")
    _dump_fc(p, feats)
    paths["parcels_geojson"] = p

    # ---- 건물 GeoJSON (EPSG:4326)
    bf = []
    for area, bid, name, use, x0, y0, x1, y1 in BUILDINGS:
        g4 = orient(reproject(_poly(area, x0, y0, x1, y1), c5179, c4326), sign=1.0)
        bf.append({"type": "Feature", "id": bid,
                   "properties": {"bld_id": bid, "bld_nm": name, "main_purps": use, "data_type": DEMO_LABEL},
                   "geometry": _round_geom(mapping(g4))})
    p = os.path.join(out_dir, "buildings.geojson")
    _dump_fc(p, bf)
    paths["buildings_geojson"] = p

    # ---- 부속지번 CSV
    p = os.path.join(out_dir, "related_jibun.csv")
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["main_pnu", "related_pnu", "mgm_bldrgst_pk", "note"])
        for k, (a1, j1, a2, j2) in enumerate(RELATED, 1):
            wr.writerow([pnu_of(a1, j1), pnu_of(a2, j2), f"DEMO-PK-{k:04d}", DEMO_LABEL])
    paths["related_csv"] = p

    # ---- 한전 CSV
    p = os.path.join(out_dir, "kepco_usage_sample.csv")
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        wr = csv.writer(f)
        wr.writerow(["customer_id", "owner_name", "owner_id_hash", "jibun_address", "road_address", "pnu",
                     "contract_type", "contract_kw", "monthly_kwh", "meter_no", "note"])
        for cid, o, area, jibun, mode, ctype, kw, kwh, road, note in METERS:
            pnu, addr = "", ""
            if jibun:
                pn = pnu_of(area, jibun)
                full = pnu_to_address(pn)
                if mode == "pnu":
                    pnu, addr = pn, "경기도 " + full
                elif mode == "addr":
                    addr = "경기도 " + full
                elif mode == "addr_legacy":  # 화성시 일반구 신설 전 표기
                    addr = full.replace("만세구 ", "")
                elif mode == "addr_hobun":
                    m, bon, bu = _jibun_tuple(jibun)
                    addr = full.rsplit(" ", 1)[0] + f" {bon}번지 {bu}호"
            wr.writerow([cid, OWNERS[o], owner_hash(o), addr, road, pnu, ctype, kw, kwh,
                         "DM" + cid[-4:] + "-" + hashlib.md5(cid.encode()).hexdigest()[:4].upper(),
                         f"{DEMO_LABEL}" + (f" / {note}" if note else "")])
    paths["kepco_csv"] = p

    with open(os.path.join(out_dir, "README_예시데이터.txt"), "w", encoding="utf-8") as f:
        f.write(f"[{DEMO_LABEL}]\n이 폴더의 필지 경계·건물·명의자·한전 계약·사용량은 모두 가상으로 만든 예시 데이터입니다.\n"
                "실제 한전 고객 정보나 실제 지적 경계가 아니며, 법정동코드·PNU 형식만 실제 규격을 따릅니다.\n"
                "생성: python3 run_audit.py --demo  (src/sample_data.py)\n")
    return paths


def _round_geom(g: dict, nd: int = 9) -> dict:
    def r(c):
        return [r(x) for x in c] if isinstance(c[0], (list, tuple)) else [round(c[0], nd), round(c[1], nd)]
    return {"type": g["type"], "coordinates": r(g["coordinates"])}


def _dump_fc(path: str, feats: List[dict]):
    with open(path, "w", encoding="utf-8") as f:
        json.dump({"type": "FeatureCollection", "name": DEMO_LABEL,
                   "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:OGC:1.3:CRS84"}},
                   "features": feats}, f, ensure_ascii=False)


if __name__ == "__main__":  # pragma: no cover
    for k, v in generate().items():
        print(k, v)
