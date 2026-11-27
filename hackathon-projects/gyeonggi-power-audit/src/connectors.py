"""데이터 커넥터: SHP/GeoJSON 로더(좌표계 자동 인식·재투영), 브이월드 WFS, 공공데이터포털 건축물대장 API, 한전 CSV.

모든 공간 분석은 EPSG:5179(Korea 2000 / Unified CS, 미터 단위)로 통일하고, 화면 표시용으로는 EPSG:4326을 사용한다.
"""
from __future__ import annotations

import csv
import io
import json
import logging
import os
import warnings
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

import numpy as np
import shapefile  # pyshp
import shapely
from pyproj import CRS, Transformer
from shapely.geometry import shape as shp_shape

from .pnu import modernize_pnu, normalize_pnu, parse_address_to_pnu, parse_pnu, pnu_to_address, sigungu_name

logging.getLogger("shapefile").setLevel(logging.ERROR)  # 링 방향 경고(대용량 SHP에서 수만 줄) 억제 — 기하는 make_valid로 정리

ANALYSIS_EPSG = 5179
DISPLAY_EPSG = 4326

# 한국 Bessel 기반 구좌표계는 EPSG 기본 변환이 부정확(수백 m 오차)할 수 있어 국토지리정보원 7-파라미터를 명시한다.
_TOWGS84_BESSEL = "+towgs84=-115.80,474.99,674.11,1.16,-2.31,-1.63,6.43"
CUSTOM_PROJ: Dict[int, str] = {
    5174: "+proj=tmerc +lat_0=38 +lon_0=127.0028902777778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +units=m +no_defs " + _TOWGS84_BESSEL,
    2097: "+proj=tmerc +lat_0=38 +lon_0=127 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +units=m +no_defs " + _TOWGS84_BESSEL,
    5173: "+proj=tmerc +lat_0=38 +lon_0=125.0028902777778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +units=m +no_defs " + _TOWGS84_BESSEL,
    5175: "+proj=tmerc +lat_0=38 +lon_0=127.0028902777778 +k=1 +x_0=200000 +y_0=550000 +ellps=bessel +units=m +no_defs " + _TOWGS84_BESSEL,
    5176: "+proj=tmerc +lat_0=38 +lon_0=129.0028902777778 +k=1 +x_0=200000 +y_0=500000 +ellps=bessel +units=m +no_defs " + _TOWGS84_BESSEL,
}
SUPPORTED_EPSG = (4326, 5174, 5179, 5186, 5181, 5185, 5187, 5188, 2097, 3857, 900913)


def make_crs(epsg_or_wkt) -> CRS:
    if isinstance(epsg_or_wkt, CRS):
        return epsg_or_wkt
    if isinstance(epsg_or_wkt, int) or (isinstance(epsg_or_wkt, str) and epsg_or_wkt.isdigit()):
        code = int(epsg_or_wkt)
        if code == 900913:
            code = 3857
        if code in CUSTOM_PROJ:
            return CRS.from_proj4(CUSTOM_PROJ[code])
        return CRS.from_epsg(code)
    s = str(epsg_or_wkt)
    m = re.search(r"EPSG:+(\d+)$", s.strip(), re.I)
    if m:
        return make_crs(int(m.group(1)))
    crs = CRS.from_user_input(s)
    code = crs.to_epsg(min_confidence=60)
    if code in CUSTOM_PROJ:
        return make_crs(code)
    # ESRI WKT의 Bessel(Korean 1985) 계열에 towgs84가 빠진 경우 보정
    if code is None and "bessel" in s.lower() and "towgs84" not in s.lower():
        try:
            with warnings.catch_warnings():
                warnings.simplefilter("ignore")
                return CRS.from_proj4(crs.to_proj4() + " " + _TOWGS84_BESSEL)
        except Exception:  # pragma: no cover
            pass
    return crs


def crs_label(crs: CRS) -> str:
    for k in CUSTOM_PROJ:  # towgs84 보정한 Bessel 계열은 EPSG 번호가 사라지므로 직접 비교
        if crs.equals(CRS.from_proj4(CUSTOM_PROJ[k]), ignore_axis_order=True):
            return f"EPSG:{k}(towgs84 보정)"
    code = crs.to_epsg(min_confidence=60)
    return f"EPSG:{code}" if code else crs.name


def guess_crs_from_bounds(minx: float, miny: float, maxx: float, maxy: float) -> Tuple[int, str]:
    """.prj가 없을 때 좌표 범위로 경기도 데이터의 좌표계를 추정."""
    if -180 <= minx <= 180 and -90 <= miny <= 90 and maxx <= 180 and maxy <= 90:
        return 4326, "경위도 범위 → EPSG:4326"
    if 700_000 <= minx <= 1_300_000 and 1_600_000 <= miny <= 2_200_000:
        return 5179, "UTM-K 범위 → EPSG:5179"
    if 1.3e7 <= minx <= 1.5e7 and 3.5e6 <= miny <= 4.7e6:
        return 3857, "Web Mercator 범위 → EPSG:3857"
    cx, cy = (minx + maxx) / 2, (miny + maxy) / 2
    # 경기도(위도 36.9~38.3°) 기준: EPSG:5186(y0=600,000) → y 478k~633k, EPSG:5174(y0=500,000) → y 378k~533k
    if 100_000 <= cx <= 400_000 and 533_000 <= cy <= 700_000:
        return 5186, "중부원점 GRS80(y+600,000) 범위 → EPSG:5186"
    if 100_000 <= cx <= 400_000 and 300_000 <= cy < 478_000:
        return 5174, "중부원점 Bessel(y+500,000) 범위 → EPSG:5174"
    if 100_000 <= cx <= 400_000 and 478_000 <= cy < 533_000:
        return 5186, "⚠ EPSG:5186/5174 범위 중첩(경기 남부) → EPSG:5186 가정. 결과가 약 100km 어긋나면 --src-crs 5174 지정"
    return 5186, "범위 판별 불가 → EPSG:5186 가정 (--src-crs 지정 권장)"


_TRANSFORMERS: Dict[Tuple[str, str], Transformer] = {}


def get_transformer(src: CRS, dst: CRS) -> Transformer:
    key = (src.to_wkt(), dst.to_wkt())
    if key not in _TRANSFORMERS:
        _TRANSFORMERS[key] = Transformer.from_crs(src, dst, always_xy=True)
    return _TRANSFORMERS[key]


def reproject(geom, src: CRS, dst: CRS):
    if src == dst:
        return geom
    tr = get_transformer(src, dst)

    def _f(coords: np.ndarray) -> np.ndarray:
        x, y = tr.transform(coords[:, 0], coords[:, 1])
        return np.column_stack([x, y])

    return shapely.transform(geom, _f)


def to_analysis(geom, src: CRS):
    return reproject(geom, src, make_crs(ANALYSIS_EPSG))


def to_display(geom_5179):
    return reproject(geom_5179, make_crs(ANALYSIS_EPSG), make_crs(DISPLAY_EPSG))


def _clean_polygon(geom):
    if geom is None or geom.is_empty:
        return None
    if not geom.is_valid:
        geom = shapely.make_valid(geom)
        if geom.geom_type == "GeometryCollection":
            polys = [g for g in geom.geoms if g.geom_type in ("Polygon", "MultiPolygon")]
            if not polys:
                return None
            geom = shapely.unary_union(polys)
    if geom.geom_type not in ("Polygon", "MultiPolygon") or geom.area <= 0:
        return None
    return geom


# ------------------------------------------------------------------ 공통 피처 모델
@dataclass
class Feature:
    fid: str
    geom: object  # shapely, EPSG:5179
    props: Dict[str, object] = field(default_factory=dict)


@dataclass
class LayerInfo:
    path: str
    source_crs: str
    crs_note: str
    encoding: Optional[str]
    n_read: int
    n_kept: int
    n_invalid: int
    pnu_field: Optional[str] = None


PNU_FIELD_CANDIDATES = ("pnu", "PNU", "Pnu", "a1", "A1", "고유번호", "pnu_cd", "PNU_CD")
JIBUN_FIELD_CANDIDATES = ("jibun", "JIBUN", "지번", "jibun_nm", "addr", "ADDR")
BLD_ID_CANDIDATES = ("bld_id", "BLD_ID", "bd_mgt_sn", "BD_MGT_SN", "gis_idntfc_no", "GIS_IDNTFC_NO",
                     "ufid", "UFID", "bul_man_no", "BUL_MAN_NO", "id", "ID", "A0", "a0")
BLD_NAME_CANDIDATES = ("bld_nm", "BLD_NM", "buld_nm", "BULD_NM", "bdtyp_cd_nm", "name", "NAME", "건물명")


def _pick_field(names: Sequence[str], candidates: Sequence[str]) -> Optional[str]:
    lower = {n.lower(): n for n in names}
    for c in candidates:
        if c in names:
            return c
        if c.lower() in lower:
            return lower[c.lower()]
    return None


def _detect_pnu_field(names: Sequence[str], sample_rows: List[Dict[str, object]]) -> Optional[str]:
    f = _pick_field(names, PNU_FIELD_CANDIDATES)
    if f and any(normalize_pnu(r.get(f)) for r in sample_rows):
        return f
    # 값 스캔: 19자리 PNU 형태가 가장 많은 필드
    best, best_n = None, 0
    for n in names:
        cnt = sum(1 for r in sample_rows if normalize_pnu(r.get(n)))
        if cnt > best_n:
            best, best_n = n, cnt
    return best if best_n >= max(1, len(sample_rows) // 2) else f


# ------------------------------------------------------------------ Shapefile
def detect_dbf_encoding(shp_path: str) -> str:
    """.cpg 우선, 없으면 UTF-8 엄격 디코딩 시도 → 실패 시 CP949(EUC-KR 상위호환)."""
    base = os.path.splitext(shp_path)[0]
    for ext in (".cpg", ".CPG"):
        if os.path.exists(base + ext):
            with open(base + ext, "rb") as fh:
                v = fh.read().decode("ascii", "ignore").strip().lower()
            if v in ("utf-8", "utf8", "65001"):
                return "utf-8"
            if v in ("cp949", "949", "euc-kr", "euckr", "ks_c_5601-1987", "ansi 949"):
                return "cp949"
    dbf = base + ".dbf" if os.path.exists(base + ".dbf") else base + ".DBF"
    with open(dbf, "rb") as fh:
        raw = fh.read(2_000_000)
    hdr_len = int.from_bytes(raw[8:10], "little")
    body = raw[hdr_len:]
    if all(b < 0x80 for b in body):
        return "utf-8"
    try:
        body.decode("utf-8")
        return "utf-8"
    except UnicodeDecodeError as e:
        # 2MB 경계에서 잘린 멀티바이트는 무시
        if e.start >= len(body) - 4:
            return "utf-8"
    return "cp949"


def _read_prj(shp_path: str) -> Optional[str]:
    base = os.path.splitext(shp_path)[0]
    for ext in (".prj", ".PRJ"):
        if os.path.exists(base + ext):
            with open(base + ext, "rb") as fh:
                return fh.read().decode("utf-8", "ignore")
    return None


def load_shapefile(path: str, src_crs=None, pnu_filter: Optional[Set[str]] = None,
                   encoding: Optional[str] = None, kind: str = "parcel") -> Tuple[List[Feature], LayerInfo]:
    enc = encoding or detect_dbf_encoding(path)
    r = shapefile.Reader(path, encoding=enc, encodingErrors="replace")
    names = [f[0] for f in r.fields[1:]]
    sample = [dict(zip(names, rec)) for rec in r.iterRecords(start=0, stop=min(len(r), 200))]
    note = ""
    if src_crs is not None:
        crs = make_crs(src_crs)
        note = "사용자 지정"
    else:
        wkt = _read_prj(path)
        if wkt:
            crs = make_crs(wkt)
            note = ".prj"
        else:
            code, note = guess_crs_from_bounds(*r.bbox)
            crs = make_crs(code)
    pnu_f = _detect_pnu_field(names, sample) if kind == "parcel" else _pick_field(names, PNU_FIELD_CANDIDATES)
    feats: List[Feature] = []
    n_read = n_bad = 0
    for i, sr in enumerate(r.iterShapeRecords()):
        n_read += 1
        props = dict(zip(names, sr.record))
        if pnu_filter is not None and pnu_f:
            pv = normalize_pnu(props.get(pnu_f))
            if not pv or (pv not in pnu_filter and modernize_pnu(pv) not in pnu_filter):
                continue
        try:
            g = shp_shape(sr.shape.__geo_interface__)
        except Exception:
            n_bad += 1
            continue
        g = _clean_polygon(to_analysis(g, crs))
        if g is None:
            n_bad += 1
            continue
        feats.append(Feature(str(i), g, props))
    r.close()
    info = LayerInfo(path, crs_label(crs), note, enc, n_read, len(feats), n_bad, pnu_f)
    return feats, info


# ------------------------------------------------------------------ GeoJSON
def _geojson_crs(obj: dict) -> Optional[str]:
    c = obj.get("crs") or {}
    name = (c.get("properties") or {}).get("name")
    if not name:
        return None
    m = re.search(r"EPSG:{1,2}(\d+)", name)
    if m:
        return m.group(1)
    if "CRS84" in name:
        return "4326"
    return name


def load_geojson(path: str, src_crs=None, pnu_filter: Optional[Set[str]] = None,
                 kind: str = "parcel") -> Tuple[List[Feature], LayerInfo]:
    with open(path, encoding="utf-8-sig") as f:
        obj = json.load(f)
    feats_raw = obj.get("features", []) if obj.get("type") == "FeatureCollection" else [obj]
    note = ""
    if src_crs is not None:
        crs, note = make_crs(src_crs), "사용자 지정"
    elif _geojson_crs(obj):
        crs, note = make_crs(_geojson_crs(obj)), "GeoJSON crs 멤버"
    else:
        geoms = [shp_shape(f["geometry"]) for f in feats_raw[:200] if f.get("geometry")]
        if geoms:
            b = shapely.total_bounds(np.array(geoms, dtype=object))
            code, note = guess_crs_from_bounds(*b)
        else:
            code, note = 4326, "RFC7946 기본값"
        crs = make_crs(code)
    names = sorted({k for f in feats_raw[:200] for k in (f.get("properties") or {})})
    sample = [f.get("properties") or {} for f in feats_raw[:200]]
    pnu_f = _detect_pnu_field(names, sample) if kind == "parcel" else _pick_field(names, PNU_FIELD_CANDIDATES)
    out: List[Feature] = []
    n_bad = 0
    for i, f in enumerate(feats_raw):
        props = dict(f.get("properties") or {})
        if pnu_filter is not None and pnu_f:
            pv = normalize_pnu(props.get(pnu_f))
            if not pv or (pv not in pnu_filter and modernize_pnu(pv) not in pnu_filter):
                continue
        if not f.get("geometry"):
            n_bad += 1
            continue
        try:
            g = _clean_polygon(to_analysis(shp_shape(f["geometry"]), crs))
        except Exception:
            g = None
        if g is None:
            n_bad += 1
            continue
        out.append(Feature(str(f.get("id", i)), g, props))
    return out, LayerInfo(path, crs_label(crs), note, "utf-8", len(feats_raw), len(out), n_bad, pnu_f)


def load_vector(path: str, src_crs=None, pnu_filter: Optional[Set[str]] = None, kind: str = "parcel"):
    ext = os.path.splitext(path)[1].lower()
    if ext == ".shp":
        return load_shapefile(path, src_crs=src_crs, pnu_filter=pnu_filter, kind=kind)
    if ext in (".geojson", ".json"):
        return load_geojson(path, src_crs=src_crs, pnu_filter=pnu_filter, kind=kind)
    raise ValueError(f"지원하지 않는 공간 파일 형식: {path} (.shp / .geojson / .json)")


def load_many(paths: Iterable[str], **kw) -> Tuple[List[Feature], List[LayerInfo]]:
    """시군구별로 나뉜 여러 SHP/GeoJSON을 한 번에 로드 (예: 경기도 31개 시군 연속지적도)."""
    feats: List[Feature] = []
    infos: List[LayerInfo] = []
    for p in paths:
        f, info = load_vector(p, **kw)
        for x in f:
            x.fid = f"{os.path.basename(p)}:{x.fid}"
        feats.extend(f)
        infos.append(info)
    return feats, infos


# ------------------------------------------------------------------ 필지 / 건물 모델 변환
@dataclass
class Parcel:
    pnu: str
    jibun: str
    sigungu: str
    geom: object  # EPSG:5179
    props: Dict[str, object] = field(default_factory=dict)

    @property
    def address(self) -> str:
        return pnu_to_address(self.pnu)


@dataclass
class Building:
    bid: str
    geom: object  # EPSG:5179
    name: str = ""
    props: Dict[str, object] = field(default_factory=dict)


def features_to_parcels(feats: List[Feature], pnu_field: Optional[str]) -> Tuple[List[Parcel], int]:
    parcels: Dict[str, Parcel] = {}
    skipped = 0
    for f in feats:
        raw = f.props.get(pnu_field) if pnu_field else None
        pnu = normalize_pnu(raw)
        if not pnu:
            skipped += 1
            continue
        pnu = modernize_pnu(pnu)
        if pnu in parcels:  # 동일 PNU가 여러 조각으로 저장된 경우 병합
            parcels[pnu].geom = shapely.union(parcels[pnu].geom, f.geom)
            continue
        p = parse_pnu(pnu)
        parcels[pnu] = Parcel(pnu, p.jibun if p else "", sigungu_name(pnu), f.geom, f.props)
    return list(parcels.values()), skipped


def features_to_buildings(feats: List[Feature]) -> List[Building]:
    out = []
    if not feats:
        return out
    names = list(feats[0].props.keys())
    id_f = _pick_field(names, BLD_ID_CANDIDATES)
    nm_f = _pick_field(names, BLD_NAME_CANDIDATES)
    seen = set()
    for i, f in enumerate(feats):
        bid = str(f.props.get(id_f) or f"B{i + 1:05d}") if id_f else f"B{i + 1:05d}"
        if bid in seen:
            bid = f"{bid}#{i}"
        seen.add(bid)
        out.append(Building(bid, f.geom, str(f.props.get(nm_f) or "") if nm_f else "", f.props))
    return out


# ------------------------------------------------------------------ 브이월드 WFS
VWORLD_WFS_URL = "https://api.vworld.kr/req/wfs"
VWORLD_LAYERS = {"parcel": "lp_pa_cbnd_bubun", "building": "lt_c_bldginfo"}


def _http_get(url: str, headers: Optional[Dict[str, str]] = None, timeout: int = 30, retries: int = 3) -> bytes:
    last = None
    for k in range(retries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "gyeonggi-power-audit/1.0", **(headers or {})})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return resp.read()
        except (urllib.error.URLError, TimeoutError) as e:  # pragma: no cover - 네트워크
            last = e
            time.sleep(1.5 * (k + 1))
    raise RuntimeError(f"HTTP 요청 실패: {last}")


def fetch_vworld_wfs(bbox_4326: Tuple[float, float, float, float], layer: str = "parcel",
                     api_key: Optional[str] = None, domain: Optional[str] = None,
                     out_path: Optional[str] = None, tile_deg: float = 0.005, max_features: int = 1000,
                     sleep_s: float = 0.3, log: Callable[[str], None] = print) -> dict:
    """브이월드 WFS로 bbox(경도·위도) 영역의 연속지적도(lp_pa_cbnd_bubun) 또는 GIS건물통합정보(lt_c_bldginfo) 수집.

    - API 키: 환경변수 VWORLD_API_KEY (브이월드 오픈API 인증키, 'WFS' 활용 체크)
    - 1회 응답 최대 1,000건 제한 → tile_deg(기본 0.005° ≈ 500m) 격자로 나눠 반복 호출 후 중복 제거
    - 결과는 EPSG:4326 GeoJSON FeatureCollection (out_path 지정 시 저장)
    """
    key = api_key or os.environ.get("VWORLD_API_KEY")
    if not key:
        raise RuntimeError("VWORLD_API_KEY 환경변수가 없습니다. https://www.vworld.kr → 오픈API → 인증키 발급")
    domain = domain or os.environ.get("VWORLD_DOMAIN", "http://localhost")
    typename = VWORLD_LAYERS.get(layer, layer)
    minx, miny, maxx, maxy = bbox_4326
    feats, seen = [], set()
    nx = max(1, int(np.ceil(round((maxx - minx) / tile_deg, 9))))
    ny = max(1, int(np.ceil(round((maxy - miny) / tile_deg, 9))))
    xs = [minx + k * tile_deg for k in range(nx)]
    ys = [miny + k * tile_deg for k in range(ny)]
    total = len(xs) * len(ys)
    n = 0
    for x0 in xs:
        for y0 in ys:
            n += 1
            # WFS 1.1.0 + EPSG:4326 의 BBOX 축 순서: 브이월드는 경도,위도(minx,miny,maxx,maxy)로 받는다.
            params = {
                "SERVICE": "WFS", "VERSION": "1.1.0", "REQUEST": "GetFeature", "TYPENAME": typename,
                "BBOX": f"{x0},{y0},{min(x0 + tile_deg, maxx)},{min(y0 + tile_deg, maxy)}",
                "SRSNAME": "EPSG:4326", "OUTPUT": "application/json", "MAXFEATURES": str(max_features),
                "KEY": key, "DOMAIN": domain,
            }
            raw = _http_get(VWORLD_WFS_URL + "?" + urllib.parse.urlencode(params), headers={"Referer": domain})
            try:
                data = json.loads(raw.decode("utf-8"))
            except ValueError:
                raise RuntimeError("브이월드 응답이 JSON이 아닙니다(키·도메인·레이어명 확인): " + raw[:300].decode("utf-8", "ignore"))
            got = data.get("features", [])
            new = 0
            for f in got:
                props = f.get("properties") or {}
                fid = f.get("id") or props.get("pnu") or json.dumps(f.get("geometry"))[:200]
                if fid in seen:
                    continue
                seen.add(fid)
                feats.append(f)
                new += 1
            if len(got) >= max_features:
                log(f"  ⚠ 타일 {n}/{total} 응답이 {max_features}건 한도에 도달 — tile_deg를 줄이세요")
            log(f"  [{typename}] 타일 {n}/{total}: +{new} (누적 {len(feats)})")
            time.sleep(sleep_s)
    fc = {"type": "FeatureCollection", "crs": {"type": "name", "properties": {"name": "urn:ogc:def:crs:EPSG::4326"}},
          "features": feats}
    if out_path:
        os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
        with open(out_path, "w", encoding="utf-8") as f:
            json.dump(fc, f, ensure_ascii=False)
    return fc


# ------------------------------------------------------------------ 공공데이터포털 건축물대장
DATA_GO_KR_BLD_BASE = "https://apis.data.go.kr/1613000/BldRgstHubService"


def _pnu_to_bld_params(pnu: str) -> Dict[str, str]:
    # PNU 대장구분 1(일반)→ platGbCd 0(대지), 2(산)→ 1(산)
    return {"sigunguCd": pnu[:5], "bjdongCd": pnu[5:10], "platGbCd": "0" if pnu[10] == "1" else "1",
            "bun": pnu[11:15], "ji": pnu[15:19]}


def _bld_to_pnu(sigungu: str, bjdong: str, platgb, bun, ji) -> Optional[str]:
    try:
        pg = str(platgb if platgb not in (None, "") else "0").strip()
        if pg == "2":  # 블록 지번은 PNU로 표현 불가
            return None
        return normalize_pnu(f"{int(sigungu):05d}{int(bjdong):05d}{'2' if pg == '1' else '1'}{int(bun or 0):04d}{int(ji or 0):04d}")
    except (TypeError, ValueError):
        return None


def _data_go_kr_items(operation: str, params: Dict[str, str], api_key: str) -> List[dict]:
    items_all: List[dict] = []
    page = 1
    while True:
        q = {"serviceKey": api_key, "_type": "json", "numOfRows": "100", "pageNo": str(page), **params}
        raw = _http_get(f"{DATA_GO_KR_BLD_BASE}/{operation}?" + urllib.parse.urlencode(q))
        try:
            body = json.loads(raw.decode("utf-8"))["response"]["body"]
        except (ValueError, KeyError):
            raise RuntimeError("건축물대장 API 오류 응답: " + raw[:300].decode("utf-8", "ignore"))
        items = (body.get("items") or {}).get("item") or []
        if isinstance(items, dict):
            items = [items]
        items_all.extend(items)
        total = int(body.get("totalCount") or 0)
        if page * 100 >= total or not items:
            return items_all
        page += 1


def fetch_related_jibun(pnus: Iterable[str], api_key: Optional[str] = None, cache_csv: Optional[str] = None,
                        sleep_s: float = 0.1, log: Callable[[str], None] = print) -> List[Tuple[str, str, str]]:
    """건축물대장 부속지번(getBrAtchJibunInfo) 조회 → [(대표 PNU, 부속 PNU, 건축물대장PK)].

    API 키: 환경변수 DATA_GO_KR_API_KEY (공공데이터포털 '국토교통부_건축HUB_건축물대장정보 서비스' 활용신청, Decoding 키)
    cache_csv 를 주면 이미 조회한 PNU는 건너뛰고 결과를 누적 저장한다.
    """
    key = api_key or os.environ.get("DATA_GO_KR_API_KEY")
    if not key:
        raise RuntimeError("DATA_GO_KR_API_KEY 환경변수가 없습니다. https://www.data.go.kr 에서 건축HUB 건축물대장정보 서비스 활용신청")
    done: Set[str] = set()
    rows: List[Tuple[str, str, str]] = []
    if cache_csv and os.path.exists(cache_csv):
        rows = list(load_related_csv(cache_csv, with_pk=True))
    if cache_csv and os.path.exists(cache_csv + ".queried"):
        with open(cache_csv + ".queried", encoding="utf-8") as f:
            done = {line.strip() for line in f if line.strip()}
    todo = [p for p in dict.fromkeys(pnus) if p not in done]
    for i, pnu in enumerate(todo, 1):
        try:
            items = _data_go_kr_items("getBrAtchJibunInfo", _pnu_to_bld_params(pnu), key)
        except RuntimeError as e:  # pragma: no cover
            log(f"  ⚠ {pnu}: {e}")
            continue
        for it in items:
            main = _bld_to_pnu(it.get("sigunguCd"), it.get("bjdongCd"), it.get("platGbCd"), it.get("bun"), it.get("ji")) or pnu
            atch = _bld_to_pnu(it.get("atchSigunguCd"), it.get("atchBjdongCd"), it.get("atchPlatGbCd"),
                               it.get("atchBun"), it.get("atchJi"))
            if atch and atch != main:
                rows.append((main, atch, str(it.get("mgmBldrgstPk", ""))))
        if cache_csv:
            with open(cache_csv + ".queried", "a", encoding="utf-8") as f:
                f.write(pnu + "\n")
        if i % 50 == 0:
            log(f"  부속지번 조회 {i}/{len(todo)}")
        time.sleep(sleep_s)
    rows = list(dict.fromkeys(rows))
    if cache_csv:
        save_related_csv(cache_csv, rows)
    return rows


def fetch_building_title(pnu: str, api_key: Optional[str] = None) -> List[dict]:
    """건축물대장 표제부(getBrTitleInfo): 동별 주용도·연면적·건물명 등 (증빙 보강용)."""
    key = api_key or os.environ.get("DATA_GO_KR_API_KEY")
    if not key:
        raise RuntimeError("DATA_GO_KR_API_KEY 환경변수가 없습니다.")
    keep = ("mgmBldrgstPk", "platPlc", "bldNm", "dongNm", "mainPurpsCdNm", "etcPurps", "totArea", "archArea",
            "grndFlrCnt", "useAprDay", "hhldCnt", "fmlyCnt")
    return [{k: it.get(k) for k in keep} for it in _data_go_kr_items("getBrTitleInfo", _pnu_to_bld_params(pnu), key)]


# ------------------------------------------------------------------ 부속지번 CSV
RELATED_MAIN_ALIASES = ("main_pnu", "대표pnu", "대표_pnu", "pnu", "대표지번pnu")
RELATED_ATCH_ALIASES = ("related_pnu", "atch_pnu", "부속pnu", "부속_pnu", "관련지번pnu")


def _read_csv_any(path: str) -> Tuple[List[Dict[str, str]], str]:
    raw = open(path, "rb").read()
    for enc in ("utf-8-sig", "cp949"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    else:  # pragma: no cover
        raise ValueError(f"CSV 인코딩 판별 실패: {path}")
    sample = text[:4096]
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",\t;|")
    except csv.Error:
        dialect = csv.excel
    rows = list(csv.DictReader(io.StringIO(text), dialect=dialect))
    rows = [{(k or "").strip(): (v.strip() if isinstance(v, str) else v) for k, v in r.items()} for r in rows]
    return rows, enc


def load_related_csv(path: str, with_pk: bool = False):
    """건축물대장 부속지번 CSV 로더.
    형식 A: main_pnu, related_pnu[, mgm_bldrgst_pk, note]
    형식 B(공공데이터포털 원본 컬럼): sigunguCd, bjdongCd, platGbCd, bun, ji, atchSigunguCd, atchBjdongCd, atchPlatGbCd, atchBun, atchJi
    """
    rows, _ = _read_csv_any(path)
    out = []
    for r in rows:
        low = {k.lower(): v for k, v in r.items()}
        if "atchbun" in low:
            a = _bld_to_pnu(low.get("sigungucd"), low.get("bjdongcd"), low.get("platgbcd"), low.get("bun"), low.get("ji"))
            b = _bld_to_pnu(low.get("atchsigungucd"), low.get("atchbjdongcd"), low.get("atchplatgbcd"),
                            low.get("atchbun"), low.get("atchji"))
            pk = low.get("mgmbldrgstpk", "")
        else:
            a = normalize_pnu(next((low[k] for k in RELATED_MAIN_ALIASES if k in low), None))
            b = normalize_pnu(next((low[k] for k in RELATED_ATCH_ALIASES if k in low), None))
            pk = low.get("mgm_bldrgst_pk", "") or low.get("mgmbldrgstpk", "")
        if a and b and a != b:
            a, b = modernize_pnu(a), modernize_pnu(b)
            out.append((a, b, pk) if with_pk else (a, b))
    return out


def save_related_csv(path: str, rows: List[Tuple[str, str, str]]):
    with open(path, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["main_pnu", "related_pnu", "mgm_bldrgst_pk"])
        for r in rows:
            w.writerow(list(r) + [""] * (3 - len(r)))


# ------------------------------------------------------------------ 한전 CSV
KEPCO_COLUMNS = ["customer_id", "owner_name", "owner_id_hash", "jibun_address", "road_address", "pnu",
                 "contract_type", "contract_kw", "monthly_kwh", "meter_no", "note"]
KEPCO_ALIASES = {
    "customer_id": ("customer_id", "고객번호", "고객id", "cust_no"),
    "owner_name": ("owner_name", "명의자", "명의자명", "고객명", "성명", "상호"),
    "owner_id_hash": ("owner_id_hash", "명의자해시", "명의자_해시", "실명번호해시", "owner_hash"),
    "jibun_address": ("jibun_address", "지번주소", "사용장소지번", "주소_지번", "address"),
    "road_address": ("road_address", "도로명주소", "주소_도로명"),
    "pnu": ("pnu", "필지고유번호", "PNU"),
    "contract_type": ("contract_type", "계약종별", "계약종", "contract"),
    "contract_kw": ("contract_kw", "계약전력", "계약전력kw", "계약전력(kw)"),
    "monthly_kwh": ("monthly_kwh", "월사용량", "월사용량kwh", "월사용량(kwh)", "사용량"),
    "meter_no": ("meter_no", "계량기번호", "계기번호"),
    "note": ("note", "비고", "메모"),
}


@dataclass
class KepcoRow:
    customer_id: str
    owner_name: str
    owner_id_hash: str
    jibun_address: str
    road_address: str
    pnu: Optional[str]
    contract_type: str
    contract_kw: float
    monthly_kwh: float
    meter_no: str
    note: str
    pnu_status: str = ""
    row_no: int = 0

    @property
    def owner_key(self) -> str:
        return owner_key(self.owner_id_hash, self.owner_name)

    @property
    def name_only(self) -> bool:
        return not (self.owner_id_hash or "").strip()


def normalize_owner_name(name: str) -> str:
    s = str(name or "")
    s = re.sub(r"\(\s*주\s*\)|㈜|주식회사|\(\s*유\s*\)|유한회사|\(\s*합\s*\)|합자회사|농업회사법인|영농조합법인", "", s)
    s = re.sub(r"[\s·.,\-()]", "", s)
    return s.upper()


def owner_key(owner_id_hash: str, owner_name: str) -> str:
    h = (owner_id_hash or "").strip()
    if h:
        return "H:" + h
    n = normalize_owner_name(owner_name)
    return "N:" + n if n else ""


def _num(v) -> float:
    try:
        return float(str(v).replace(",", "").strip() or 0)
    except ValueError:
        return 0.0


def load_kepco_csv(path: str) -> Tuple[List[KepcoRow], List[str]]:
    """한전 전기사용 CSV 로드 + PNU 정규화. 반환: (행 목록, 경고 메시지 목록)."""
    rows, enc = _read_csv_any(path)
    if not rows:
        raise ValueError(f"빈 CSV: {path}")
    header = list(rows[0].keys())
    lower = {h.lower().replace(" ", ""): h for h in header}
    colmap: Dict[str, Optional[str]] = {}
    for k, aliases in KEPCO_ALIASES.items():
        colmap[k] = next((lower[a.lower().replace(" ", "")] for a in aliases if a.lower().replace(" ", "") in lower), None)
    warns = []
    missing = [k for k in ("customer_id", "contract_type") if not colmap[k]]
    if not (colmap["owner_id_hash"] or colmap["owner_name"]):
        missing.append("owner_id_hash|owner_name")
    if not (colmap["pnu"] or colmap["jibun_address"]):
        missing.append("pnu|jibun_address")
    if missing:
        raise ValueError(f"한전 CSV 필수 컬럼 누락: {', '.join(missing)} (README '한전 CSV 규격' 참고)")
    if not colmap["owner_id_hash"]:
        warns.append("owner_id_hash 컬럼 없음 → 명의자명 정규화로 묶음 (동명이인 오탐 가능, 점수 감점 적용)")
    out: List[KepcoRow] = []
    for i, r in enumerate(rows, start=2):
        g = lambda k: (r.get(colmap[k]) or "").strip() if colmap[k] else ""  # noqa: E731
        pnu, status = normalize_pnu(g("pnu")), "PNU 컬럼"
        if pnu:
            pnu = modernize_pnu(pnu)
        else:
            if g("jibun_address"):
                pnu, status = parse_address_to_pnu(g("jibun_address"))
                status = "지번주소 변환" if pnu else status
            elif g("road_address"):
                pnu, status = None, "도로명주소만 있음 — 행안부 주소API로 지번·PNU 변환 필요"
            else:
                pnu, status = None, "주소·PNU 없음"
        out.append(KepcoRow(g("customer_id"), g("owner_name"), g("owner_id_hash"), g("jibun_address"),
                            g("road_address"), pnu, g("contract_type"), _num(g("contract_kw")), _num(g("monthly_kwh")),
                            g("meter_no"), g("note"), status, i))
    return out, warns
