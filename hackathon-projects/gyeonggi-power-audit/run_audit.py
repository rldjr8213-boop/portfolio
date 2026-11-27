#!/usr/bin/env python3
"""경기도 인접 필지·동일 명의자 전기 위약 탐지 — 실행 CLI

예시 데이터 (데모):
    python3 run_audit.py --demo --out output_demo

실제 데이터:
    python3 run_audit.py \
        --parcels data/raw/LSMD_CONT_LDREG_41*.shp \
        --buildings data/raw/AL_D010_41_*.shp \
        --related data/raw/related_jibun.csv \
        --kepco data/raw/kepco_usage.csv \
        --tolerance-m 1.0 --out output

브이월드에서 바로 받아 실행 (VWORLD_API_KEY 필요):
    python3 run_audit.py --fetch-vworld 126.90,37.09,126.93,37.11 --kepco kepco.csv --out output_hs
"""
from __future__ import annotations

import argparse
import glob
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

from src import __version__  # noqa: E402
from src.connectors import (features_to_buildings, features_to_parcels, fetch_related_jibun,  # noqa: E402
                            fetch_vworld_wfs, load_kepco_csv, load_many, load_related_csv, load_vector)
from src.detector import TAGS, export_results, load_scoring, run_detection  # noqa: E402
from src.report_html import write_report  # noqa: E402


def _expand(paths):
    out = []
    for p in paths or []:
        g = sorted(glob.glob(p))
        out.extend(g if g else [p])
    return out


def build_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(description="경기도 인접 필지·동일 명의자 전기 위약 탐지 시스템",
                                 formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__)
    ap.add_argument("--demo", action="store_true", help="예시 데이터 (데모) 생성 후 실행")
    ap.add_argument("--parcels", nargs="+", help="연속지적도 SHP/GeoJSON (여러 개·와일드카드 가능)")
    ap.add_argument("--buildings", nargs="*", default=[], help="GIS건물통합정보 SHP/GeoJSON")
    ap.add_argument("--related", nargs="*", default=[], help="건축물대장 부속지번 CSV")
    ap.add_argument("--kepco", help="한전 전기사용 CSV")
    ap.add_argument("--tolerance-m", type=float, default=1.0, help="연접 인정 거리(m). 기본 1.0 — 경계 맞닿음 + 지적 미세 간격 포함")
    ap.add_argument("--src-crs", help="필지 좌표계 강제 지정 (예: 5186, 5174, 5179, 4326). 미지정 시 .prj/범위로 자동 인식")
    ap.add_argument("--bld-crs", help="건물 좌표계 강제 지정")
    ap.add_argument("--scoring", help="점수표 JSON (기본 config/scoring.json)")
    ap.add_argument("--out", default="output", help="결과 폴더 (기본 output)")
    ap.add_argument("--fetch-vworld", metavar="MINLON,MINLAT,MAXLON,MAXLAT",
                    help="브이월드 WFS로 연속지적도·건물 수집 (환경변수 VWORLD_API_KEY, 선택 VWORLD_DOMAIN)")
    ap.add_argument("--vworld-tile-deg", type=float, default=0.005, help="WFS 타일 크기(도). 1,000건 한도 초과 시 줄이세요")
    ap.add_argument("--fetch-related", action="store_true",
                    help="한전 연계 필지의 건축물대장 부속지번을 공공데이터포털 API로 조회 (환경변수 DATA_GO_KR_API_KEY)")
    ap.add_argument("--linked-only", action="store_true",
                    help="한전 CSV에 등장하는 PNU 필지만 메모리에 적재 (경기도 전체 처리 시 메모리 절감, 지도 주변 맥락은 줄어듦)")
    ap.add_argument("--no-mask", action="store_true", help="결과에 명의자명을 마스킹하지 않음 (내부 보안 환경에서만)")
    ap.add_argument("--max-map-parcels", type=int, default=30000, help="HTML 지도에 넣을 최대 필지 수")
    ap.add_argument("--no-html", action="store_true", help="HTML 리포트 생략")
    ap.add_argument("--version", action="version", version=f"gyeonggi-power-audit {__version__}")
    return ap


def main(argv=None) -> int:
    ap = build_parser()
    a = ap.parse_args(argv)
    t0 = time.time()
    log = print
    out = os.path.abspath(a.out)
    os.makedirs(out, exist_ok=True)

    if a.demo:
        if a.parcels or a.kepco:
            ap.error("--demo 는 --parcels/--kepco 와 함께 쓸 수 없습니다")
        from src.sample_data import DEMO_LABEL, generate
        log(f"[0] {DEMO_LABEL} 생성 (가상 필지·명의자·사용량)")
        sp = generate()
        a.parcels = [sp["parcels_shp"]]
        a.buildings = [sp["buildings_geojson"]]
        a.related = [sp["related_csv"]]
        a.kepco = sp["kepco_csv"]

    if not a.kepco:
        ap.error("--kepco (한전 전기사용 CSV) 가 필요합니다. 데모는 --demo")

    log(f"[1] 한전 CSV 로드: {a.kepco}")
    kepco, warns = load_kepco_csv(a.kepco)
    for w in warns:
        log("  ⚠ " + w)
    log(f"  {len(kepco):,}건 (PNU 확보 {sum(1 for r in kepco if r.pnu):,}건)")
    pnu_filter = {r.pnu for r in kepco if r.pnu} if a.linked_only else None

    parcel_paths = _expand(a.parcels)
    bld_paths = _expand(a.buildings)
    if a.fetch_vworld:
        bbox = tuple(float(x) for x in a.fetch_vworld.split(","))
        if len(bbox) != 4:
            ap.error("--fetch-vworld 형식: MINLON,MINLAT,MAXLON,MAXLAT")
        log(f"[1b] 브이월드 WFS 수집 bbox={bbox}")
        pv = os.path.join(out, "vworld_parcels.geojson")
        bv = os.path.join(out, "vworld_buildings.geojson")
        fetch_vworld_wfs(bbox, "parcel", out_path=pv, tile_deg=a.vworld_tile_deg, log=log)
        fetch_vworld_wfs(bbox, "building", out_path=bv, tile_deg=a.vworld_tile_deg, log=log)
        parcel_paths.append(pv)
        bld_paths.append(bv)
    if not parcel_paths:
        ap.error("--parcels 또는 --fetch-vworld 가 필요합니다")

    log(f"[2] 필지 로드 ({len(parcel_paths)}개 파일)" + (" — 한전 연계 PNU만" if pnu_filter is not None else ""))
    parcels, skipped, pinfos = [], 0, []
    for path in parcel_paths:  # 시군구별 파일을 하나씩 읽어 Feature 목록을 즉시 해제 (대용량 대비)
        feats, info = load_vector(path, src_crs=a.src_crs, pnu_filter=pnu_filter, kind="parcel")
        pinfos.append(info)
        log(f"  {os.path.basename(info.path)}: {info.source_crs} ({info.crs_note}), 인코딩 {info.encoding}, "
            f"PNU필드 {info.pnu_field}, 읽음 {info.n_read:,} → 사용 {info.n_kept:,} (무효 {info.n_invalid})")
        ps, sk = features_to_parcels(feats, info.pnu_field)
        parcels.extend(ps)
        skipped += sk
        del feats
    # 파일 간 중복 PNU 제거
    parcels = list({p.pnu: p for p in parcels}.values())
    log(f"  필지 {len(parcels):,}개 (PNU 없음 {skipped})")

    buildings = []
    if bld_paths:
        log(f"[3] 건물 로드 ({len(bld_paths)}개 파일)")
        bf, binfos = load_many(bld_paths, src_crs=a.bld_crs, kind="building")
        for i in binfos:
            log(f"  {os.path.basename(i.path)}: {i.source_crs} ({i.crs_note}), 읽음 {i.n_read:,} → 사용 {i.n_kept:,}")
        buildings = features_to_buildings(bf)

    related = []
    for p in _expand(a.related):
        rr = load_related_csv(p)
        log(f"[4] 부속지번 CSV {os.path.basename(p)}: {len(rr):,}쌍")
        related.extend(rr)
    if a.fetch_related:
        cache = os.path.join(out, "related_fetched.csv")
        linked = sorted({r.pnu for r in kepco if r.pnu})
        log(f"[4b] 공공데이터포털 부속지번 조회: 연계 PNU {len(linked):,}개 (캐시 {cache})")
        related.extend((x[0], x[1]) for x in fetch_related_jibun(linked, cache_csv=cache, log=log))

    log(f"[5] 탐지 실행 (허용거리 {a.tolerance_m}m)")
    cfg = load_scoring(a.scoring)
    res = run_detection(parcels, buildings, related, kepco, tolerance_m=a.tolerance_m, scoring=cfg,
                        mask_owner=not a.no_mask, log=log)
    paths = export_results(res, out, demo=a.demo)
    if not a.no_html:
        inputs = {
            "필지": ", ".join(f"{os.path.basename(i.path)} [{i.source_crs}, {i.encoding}]" for i in pinfos),
            "건물": ", ".join(os.path.basename(p) for p in bld_paths) or "없음",
            "부속지번": ", ".join(os.path.basename(p) for p in _expand(a.related)) or ("API 조회" if a.fetch_related else "없음"),
            "한전 CSV": os.path.basename(a.kepco),
            "허용거리": f"{a.tolerance_m} m",
            "분석 좌표계": "EPSG:5179 (Korea 2000 / Unified CS)",
        }
        if a.demo:
            inputs["데이터 구분"] = "예시 데이터 (데모)"
        paths["html"] = write_report(res, os.path.join(out, "audit_report.html"), demo=a.demo, inputs=inputs,
                                     max_parcels=a.max_map_parcels)

    s = res.stats
    log("")
    log("=" * 64)
    log(f" 결과{' — 예시 데이터 (데모)' if a.demo else ''}: 의심 클러스터 {s['clusters']}건 "
        f"(높음 {s['high']} · 중간 {s['medium']} · 낮음 {s['low']}), 미연결 계약 {s['kepco_unmatched']}건")
    for c in res.clusters[:15]:
        log(f"  {c['id']} [{c['grade']} {c['score']:>3}] {c['sigungu']} {', '.join(x['jibun'] for x in c['parcels'])}"
            f" · {c['owner_name']} · " + " ".join(c["tags"]))
    log("-" * 64)
    for k, v in paths.items():
        log(f"  {k:14s} {v}")
    log(f"  소요 {time.time() - t0:.1f}s")
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (RuntimeError, ValueError, FileNotFoundError) as e:
        print(f"오류: {e}", file=sys.stderr)
        sys.exit(2)
