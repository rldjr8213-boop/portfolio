"""위약 의심 탐지 엔진.

1) 한전 계약(계량기) 행을 PNU로 지적도 필지에 연결
2) 같은 명의자(owner_id_hash 우선, 없으면 정규화된 명의자명)의 필지끼리
   - 경계 연접/미세 간격(STRtree + dwithin, --tolerance-m)
   - 하나의 건물 폴리곤이 여러 필지에 걸침(GIS건물통합정보)
   - 건축물대장 부속지번(관련지번) 묶임
   으로 연결되면 Union-Find로 하나의 '실질 동일 부지' 클러스터로 묶음
3) 6개 근거 태그로 0~100점 위험도 산정 → 높음/중간/낮음
"""
from __future__ import annotations

import csv
import json
import os
from collections import Counter, defaultdict
from dataclasses import dataclass, field
from typing import Callable, Dict, Iterable, List, Optional, Sequence, Set, Tuple

import numpy as np
import shapely
from shapely.strtree import STRtree

from .connectors import Building, KepcoRow, Parcel, to_display
from .pnu import parent_key, parse_pnu, pnu_to_address

_HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_SCORING_PATH = os.path.normpath(os.path.join(_HERE, "..", "config", "scoring.json"))

TAGS = {
    "T1": "동일 지번 다중 계약/계량기",
    "T2": "경계 연접 인접 필지 동일 명의",
    "T3": "단일 건물 다중 필지 걸침",
    "T4": "건축물대장 부속지번 일치",
    "T5": "동일 본번 분할 필지",
    "T6": "계약종별 혼용 위험",
}
TAG_HINT = {
    "T1": "누진 회피·계약 분할 의심",
    "T2": "실측 거리(m) 기준 연접/미세 간격",
    "T3": "GIS건물통합정보 교차",
    "T4": "공식 관련지번 묶임",
    "T5": "예: 120-1, 120-2",
    "T6": "농사용+일반/주택/산업용, 주택용 다중 계량",
}

DEFAULT_SCORING = {
    "weights": {"T1_same_parcel_multi_meter": 40, "T1_extra_meter_each": 10, "T1_cap": 60,
                "T2_adjacent_parcel": 25, "T3_building_span": 25, "T4_related_jibun": 20,
                "T5_split_lot": 10, "T6_contract_mix": 20, "name_only_penalty": 10},
    "grades": {"high": 65, "medium": 35},
    "building_overlap": {"min_area_m2": 5.0, "min_ratio_of_building": 0.03},
    "residential_threshold_kwh": 200,
}


def load_scoring(path: Optional[str] = None) -> dict:
    cfg = json.loads(json.dumps(DEFAULT_SCORING))
    p = path or DEFAULT_SCORING_PATH
    if p and os.path.exists(p):
        with open(p, encoding="utf-8") as f:
            user = json.load(f)
        for k, v in user.items():
            if isinstance(v, dict) and isinstance(cfg.get(k), dict):
                cfg[k].update({kk: vv for kk, vv in v.items() if not kk.startswith("_")})
            elif not k.startswith("_"):
                cfg[k] = v
    return cfg


def contract_class(s: str) -> str:
    s = str(s or "")
    for key, label in (("농사", "농사용"), ("주택", "주택용"), ("산업", "산업용"), ("일반", "일반용"),
                       ("교육", "교육용"), ("가로등", "가로등"), ("심야", "심야전력"), ("임시", "임시전력")):
        if key in s:
            return label
    return "기타"


def mask_name(name: str) -> str:
    n = str(name or "").strip()
    if len(n) <= 1:
        return n
    suffix = ""
    for suf in ("(주)", "㈜", "(유)"):
        if n.endswith(suf):
            n, suffix = n[: -len(suf)], suf
    if len(n) == 2:
        return n[0] + "*" + suffix
    keep = max(1, len(n) // 3)
    return n[:keep] + "*" * (len(n) - keep - 1) + n[-1] + suffix


def grade_of(score: int, cfg: dict) -> str:
    g = cfg["grades"]
    return "높음" if score >= g["high"] else ("중간" if score >= g["medium"] else "낮음")


class UnionFind:
    def __init__(self):
        self.parent: Dict[object, object] = {}

    def add(self, x):
        self.parent.setdefault(x, x)

    def find(self, x):
        self.add(x)
        root = x
        while self.parent[root] != root:
            root = self.parent[root]
        while self.parent[x] != root:  # 경로 압축
            self.parent[x], x = root, self.parent[x]
        return root

    def union(self, a, b):
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            self.parent[rb] = ra


@dataclass
class AuditResult:
    clusters: List[dict]
    parcels: List[Parcel]
    buildings: List[Building]
    kepco_matched: List[KepcoRow]
    kepco_unmatched: List[Tuple[KepcoRow, str]]
    stats: dict
    cluster_of_pnu: Dict[str, str] = field(default_factory=dict)
    building_spans: Dict[str, List[dict]] = field(default_factory=dict)
    config: dict = field(default_factory=dict)


def _r(x, n=2):
    return float(round(float(x), n))


def run_detection(parcels: Sequence[Parcel], buildings: Sequence[Building],
                  related_pairs: Iterable[Tuple[str, str]], kepco_rows: Sequence[KepcoRow],
                  tolerance_m: float = 1.0, scoring: Optional[dict] = None, mask_owner: bool = True,
                  log: Callable[[str], None] = lambda s: None) -> AuditResult:
    cfg = scoring or load_scoring()
    W = cfg["weights"]
    pidx: Dict[str, Parcel] = {p.pnu: p for p in parcels}

    # ---------------------------------------------------------------- 1. 한전 ↔ 필지 연결
    matched: List[KepcoRow] = []
    unmatched: List[Tuple[KepcoRow, str]] = []
    rows_by_po: Dict[Tuple[str, str], List[KepcoRow]] = defaultdict(list)
    owners_by_pnu: Dict[str, Set[str]] = defaultdict(set)
    for r in kepco_rows:
        if not r.pnu:
            unmatched.append((r, f"PNU 변환 실패 ({r.pnu_status})"))
        elif r.pnu not in pidx:
            unmatched.append((r, "지적도(연속지적도)에 해당 PNU 없음 — 분할·합병 후 갱신 여부 확인"))
        elif not r.owner_key:
            unmatched.append((r, "명의자 정보 없음"))
        else:
            matched.append(r)
            rows_by_po[(r.pnu, r.owner_key)].append(r)
            owners_by_pnu[r.pnu].add(r.owner_key)
    linked = sorted(owners_by_pnu)
    log(f"  한전 계약 {len(kepco_rows):,}건 중 {len(matched):,}건 필지 연결, 연결 필지 {len(linked):,}개")

    uf = UnionFind()
    for (pnu, o) in rows_by_po:
        uf.add((o, pnu))
    edges: List[dict] = []

    # ---------------------------------------------------------------- 2. 공간 인접 (STRtree)
    lgeoms = np.array([pidx[p].geom for p in linked], dtype=object)
    if len(lgeoms):
        tree = STRtree(lgeoms)
        qi, qj = tree.query(lgeoms, predicate="dwithin", distance=float(tolerance_m))
        for i, j in zip(qi.tolist(), qj.tolist()):
            if i >= j:
                continue
            a, b = linked[i], linked[j]
            common = owners_by_pnu[a] & owners_by_pnu[b]
            if not common:
                continue
            ga, gb = lgeoms[i], lgeoms[j]
            dist = ga.distance(gb)
            shared = ga.boundary.intersection(gb.buffer(max(float(tolerance_m), 0.05))).length
            for o in common:
                uf.union((o, a), (o, b))
                edges.append({"type": "T2", "owner": o, "a": a, "b": b, "distance_m": _r(dist),
                              "shared_len_m": _r(shared, 1)})
    n_adj = sum(1 for e in edges if e["type"] == "T2")
    log(f"  연접/미세간격(≤{tolerance_m}m) 동일 명의 필지쌍 {n_adj:,}건")

    # ---------------------------------------------------------------- 3. 건물 폴리곤 걸침
    building_spans: Dict[str, List[dict]] = {}
    bmin_a = float(cfg["building_overlap"]["min_area_m2"])
    bmin_r = float(cfg["building_overlap"]["min_ratio_of_building"])
    if buildings and len(lgeoms):
        bgeoms = np.array([b.geom for b in buildings], dtype=object)
        bi, pj = tree.query(bgeoms, predicate="intersects")
        hits: Dict[int, List[int]] = defaultdict(list)
        for b_i, p_j in zip(bi.tolist(), pj.tolist()):
            hits[b_i].append(p_j)
        for b_i, plist in hits.items():
            b = buildings[b_i]
            barea = b.geom.area or 1.0
            spans = []
            for p_j in plist:
                ov = b.geom.intersection(lgeoms[p_j]).area
                if ov >= bmin_a and ov / barea >= bmin_r:
                    spans.append({"pnu": linked[p_j], "overlap_m2": _r(ov, 1), "ratio": _r(ov / barea, 3)})
            if not spans:
                continue
            building_spans[b.bid] = spans
            if len(spans) < 2:
                continue
            span_pnus = [s["pnu"] for s in spans]
            owner_cnt = Counter(o for p in span_pnus for o in owners_by_pnu[p])
            for o, c in owner_cnt.items():
                if c < 2:
                    continue
                ps = [p for p in span_pnus if o in owners_by_pnu[p]]
                for k in range(1, len(ps)):
                    uf.union((o, ps[0]), (o, ps[k]))
                    edges.append({"type": "T3", "owner": o, "a": ps[0], "b": ps[k], "building": b.bid,
                                  "building_name": b.name, "building_area_m2": _r(barea, 1)})
    log(f"  건물 걸침 동일 명의 필지쌍 {sum(1 for e in edges if e['type'] == 'T3'):,}건")

    # ---------------------------------------------------------------- 4. 건축물대장 부속지번
    n_rel = 0
    for a, b in related_pairs:
        if a in owners_by_pnu and b in owners_by_pnu:
            for o in owners_by_pnu[a] & owners_by_pnu[b]:
                uf.union((o, a), (o, b))
                edges.append({"type": "T4", "owner": o, "a": a, "b": b})
                n_rel += 1
    log(f"  부속지번 일치 동일 명의 필지쌍 {n_rel:,}건")

    # ---------------------------------------------------------------- 5. 클러스터 구성·점수
    comps: Dict[object, List[Tuple[str, str]]] = defaultdict(list)
    for node in list(uf.parent):
        comps[uf.find(node)].append(node)
    edges_by_root: Dict[object, List[dict]] = defaultdict(list)
    for e in edges:
        edges_by_root[uf.find((e["owner"], e["a"]))].append(e)

    raw_clusters = []
    for root, nodes in comps.items():
        owner = nodes[0][0]
        pnus = sorted({p for _, p in nodes})
        rows = [r for p in pnus for r in rows_by_po[(p, owner)]]
        multi = {p: len(rows_by_po[(p, owner)]) for p in pnus if len(rows_by_po[(p, owner)]) >= 2}
        if len(pnus) < 2 and not multi:
            continue
        raw_clusters.append(_score_cluster(owner, pnus, rows, multi, edges_by_root[root], pidx, building_spans,
                                           owners_by_pnu, cfg, mask_owner))
    raw_clusters.sort(key=lambda c: (-c["score"], -c["n_parcels"], -c["n_meters"], c["pnus"][0]))
    cluster_of_pnu: Dict[str, str] = {}
    for k, c in enumerate(raw_clusters, 1):
        c["id"] = f"C-{k:04d}"
        for p in c["pnus"]:
            # 여러 명의자 클러스터가 한 필지를 공유할 수 있음 → 점수 높은 쪽 우선 표기
            cluster_of_pnu.setdefault(p, c["id"])

    grades = Counter(c["grade"] for c in raw_clusters)
    stats = {
        "parcels_total": len(parcels), "buildings_total": len(buildings),
        "kepco_rows": len(kepco_rows), "kepco_matched": len(matched), "kepco_unmatched": len(unmatched),
        "linked_parcels": len(linked), "owners": len({r.owner_key for r in matched}),
        "clusters": len(raw_clusters), "high": grades.get("높음", 0), "medium": grades.get("중간", 0),
        "low": grades.get("낮음", 0), "tolerance_m": float(tolerance_m),
        "edges": {t: sum(1 for e in edges if e["type"] == t) for t in ("T2", "T3", "T4")},
        "tag_counts": {t: sum(1 for c in raw_clusters if t in c["tags"]) for t in TAGS},
    }
    return AuditResult(raw_clusters, list(parcels), list(buildings), matched, unmatched, stats,
                       cluster_of_pnu, building_spans, cfg)


def _score_cluster(owner, pnus, rows, multi, cedges, pidx, building_spans, owners_by_pnu, cfg, mask_owner):
    W = cfg["weights"]
    evidence = []
    tags = []

    def add(code, pts, detail):
        tags.append(code)
        evidence.append({"code": code, "label": TAGS[code], "points": int(pts), "detail": detail})

    # T1 동일 지번 다중 계량
    if multi:
        worst = max(multi.values())
        pts = min(W["T1_cap"], W["T1_same_parcel_multi_meter"] + W["T1_extra_meter_each"] * (worst - 2))
        det = "; ".join(f"{pidx[p].jibun} 계량기 {n}개" for p, n in sorted(multi.items(), key=lambda x: -x[1]))
        add("T1", pts, det)
    # T2 인접
    adj = [e for e in cedges if e["type"] == "T2"]
    if adj:
        dmin = min(e["distance_m"] for e in adj)
        parts = [f"{pidx[e['a']].jibun}↔{pidx[e['b']].jibun} "
                 + ("경계 맞닿음(0.00m)" if e["distance_m"] == 0 else f"간격 {e['distance_m']:.2f}m")
                 + (f", 접합 {e['shared_len_m']:.1f}m" if e.get("shared_len_m") else "") for e in adj]
        add("T2", W["T2_adjacent_parcel"], "; ".join(parts))
    else:
        dmin = None
    # T3 건물 걸침
    bed = [e for e in cedges if e["type"] == "T3"]
    span_bids = sorted({e["building"] for e in bed})
    if bed:
        parts = []
        for bid in span_bids:
            sp = [s for s in building_spans.get(bid, []) if s["pnu"] in pnus]
            nm = next((e.get("building_name") for e in bed if e["building"] == bid), "") or bid
            parts.append(f"{nm}: " + ", ".join(f"{pidx[s['pnu']].jibun} {s['overlap_m2']:.0f}㎡({s['ratio'] * 100:.0f}%)" for s in sp))
        add("T3", W["T3_building_span"], "; ".join(parts))
    # T4 부속지번
    rel = [e for e in cedges if e["type"] == "T4"]
    if rel:
        add("T4", W["T4_related_jibun"], "; ".join(f"대표 {pidx[e['a']].jibun} ↔ 부속 {pidx[e['b']].jibun}" for e in rel))
    # T5 분할 필지
    pk = Counter(parent_key(p) for p in pnus)
    split = {k: [p for p in pnus if parent_key(p) == k] for k, n in pk.items() if n >= 2}
    if split:
        parts = [f"본번 {int(k[11:15])}: " + ", ".join(pidx[p].jibun for p in ps) for k, ps in split.items()]
        add("T5", W["T5_split_lot"], "; ".join(parts))
    # T6 계약종별 혼용 / 주택용 다중 계량
    classes = Counter(contract_class(r.contract_type) for r in rows)
    mix_detail = []
    if classes.get("농사용") and any(classes.get(c) for c in ("일반용", "주택용", "산업용")):
        mix_detail.append("농사용 + " + "·".join(c for c in ("일반용", "주택용", "산업용") if classes.get(c))
                          + " 혼용 (실질 동일 사업장이면 농사용 요금 부당적용 의심)")
    res_by_parcel = Counter(r.pnu for r in rows if contract_class(r.contract_type) == "주택용")
    res_multi = {p: n for p, n in res_by_parcel.items() if n >= 2}
    res_bld = []
    for bid in {s_bid for s_bid, sp in building_spans.items() if any(s["pnu"] in pnus for s in sp)}:
        bp = {s["pnu"] for s in building_spans[bid]} & set(pnus)
        n = sum(res_by_parcel.get(p, 0) for p in bp)
        if len(bp) >= 2 and n >= 2:
            res_bld.append(bid)
    if res_multi or res_bld:
        thr = cfg.get("residential_threshold_kwh", 200)
        res_rows = [r for r in rows if contract_class(r.contract_type) == "주택용"]
        near = sum(1 for r in res_rows if thr * 0.85 <= r.monthly_kwh <= thr)
        d = "주택용 다중 계량 " + ", ".join(f"{pidx[p].jibun} {n}개" for p, n in res_multi.items())
        if near:
            d += f" (월 사용량이 누진 1구간 상한 {thr}kWh(기타계절) 바로 아래에 몰린 계량기 {near}개)"
        mix_detail.append(d)
    if mix_detail:
        add("T6", W["T6_contract_mix"], "; ".join(mix_detail))

    score = sum(e["points"] for e in evidence)
    name_only = all(r.name_only for r in rows)
    if name_only and W.get("name_only_penalty"):
        evidence.append({"code": "N", "label": "명의자명만으로 연결", "points": -int(W["name_only_penalty"]),
                         "detail": "owner_id_hash 없음 — 동명이인 여부 확인 필요"})
        score -= int(W["name_only_penalty"])
    score = int(max(0, min(100, score)))

    # 표시용 정보
    union_geom = shapely.unary_union([pidx[p].geom for p in pnus])
    c = union_geom.centroid
    cd = to_display(c)
    names = Counter(r.owner_name for r in rows if r.owner_name)
    oname = names.most_common(1)[0][0] if names else ""
    sgg = Counter(pidx[p].sigungu for p in pnus)
    parcels_info = []
    for p in pnus:
        pr = [r for r in rows if r.pnu == p]
        g = pidx[p].geom
        gc = to_display(g.centroid)
        parcels_info.append({
            "pnu": p, "jibun": pidx[p].jibun, "address": pnu_to_address(p), "sigungu": pidx[p].sigungu,
            "area_m2": _r(g.area, 1), "n_meters": len(pr), "lon": _r(gc.x, 6), "lat": _r(gc.y, 6),
            "other_owner_meters": len(owners_by_pnu[p]) - 1,
            "buildings": [bid for bid, sp in building_spans.items() if any(s["pnu"] == p for s in sp)],
        })
    meters = [{
        "customer_id": r.customer_id, "meter_no": r.meter_no, "pnu": r.pnu, "jibun": pidx[r.pnu].jibun,
        "contract_type": r.contract_type, "contract_class": contract_class(r.contract_type),
        "contract_kw": r.contract_kw, "monthly_kwh": r.monthly_kwh, "road_address": r.road_address,
        "note": r.note, "pnu_status": r.pnu_status,
        "owner_name": mask_name(r.owner_name) if mask_owner else r.owner_name,
    } for r in rows]
    bld_info = []
    for bid, sp in building_spans.items():
        mine = [s for s in sp if s["pnu"] in pnus]
        if mine:
            bld_info.append({"id": bid, "spans": [{**s, "jibun": pidx[s["pnu"]].jibun} for s in mine],
                             "n_parcels_total": len(sp), "edge": bid in span_bids})
    pairs = [{k: v for k, v in e.items() if k != "owner"} | {"a_jibun": pidx[e["a"]].jibun, "b_jibun": pidx[e["b"]].jibun}
             for e in cedges]
    minx, miny, maxx, maxy = union_geom.bounds
    return {
        "id": "", "score": score, "grade": grade_of(score, cfg), "tags": tags, "evidence": evidence,
        "owner_key": owner[:2] + owner[2:10] + ("…" if len(owner) > 10 else ""),
        "owner_name": mask_name(oname) if mask_owner else oname, "name_only": name_only,
        "sigungu": sgg.most_common(1)[0][0], "sigungu_list": sorted(sgg),
        "pnus": pnus, "n_parcels": len(pnus), "n_meters": len(rows), "parcels": parcels_info, "meters": meters,
        "pairs": pairs, "buildings": bld_info, "min_gap_m": dmin,
        "total_kwh": _r(sum(r.monthly_kwh for r in rows), 1), "total_kw": _r(sum(r.contract_kw for r in rows), 1),
        "contract_classes": dict(classes), "area_m2": _r(union_geom.area, 1),
        "lon": _r(cd.x, 6), "lat": _r(cd.y, 6), "bbox5179": [_r(minx), _r(miny), _r(maxx), _r(maxy)],
    }


# ---------------------------------------------------------------- 내보내기
def export_results(res: AuditResult, out_dir: str, demo: bool = False) -> Dict[str, str]:
    os.makedirs(out_dir, exist_ok=True)
    paths = {}
    flag = "예시 데이터 (데모)" if demo else ""
    p = os.path.join(out_dir, "suspect_clusters.csv")
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["cluster_id", "위험점수", "위험등급", "시군구", "명의자(마스킹)", "명의자키", "필지수", "계량기수",
                    "PNU목록", "지번목록", "근거태그", "근거상세", "최소간격_m", "계약종별", "월사용량합계_kWh",
                    "계약전력합계_kW", "부지면적_㎡", "중심_경도", "중심_위도", "데이터구분"])
        for c in res.clusters:
            w.writerow([c["id"], c["score"], c["grade"], c["sigungu"], c["owner_name"], c["owner_key"], c["n_parcels"],
                        c["n_meters"], " ".join(c["pnus"]), ", ".join(x["jibun"] for x in c["parcels"]),
                        " | ".join(f"{e['code']} {e['label']}({e['points']:+d})" for e in c["evidence"]),
                        " | ".join(f"[{e['code']}] {e['detail']}" for e in c["evidence"]),
                        "" if c["min_gap_m"] is None else c["min_gap_m"],
                        ", ".join(f"{k} {v}" for k, v in c["contract_classes"].items()), c["total_kwh"], c["total_kw"],
                        c["area_m2"], c["lon"], c["lat"], flag])
    paths["clusters_csv"] = p
    p = os.path.join(out_dir, "suspect_parcels.csv")
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["cluster_id", "위험등급", "PNU", "지번주소", "시군구", "면적_㎡", "계량기수", "고객번호", "계량기번호",
                    "계약종별", "계약전력_kW", "월사용량_kWh", "걸친건물ID", "타명의_계량기수", "중심_경도", "중심_위도", "데이터구분"])
        for c in res.clusters:
            for x in c["parcels"]:
                ms = [m for m in c["meters"] if m["pnu"] == x["pnu"]]
                w.writerow([c["id"], c["grade"], x["pnu"], x["address"], x["sigungu"], x["area_m2"], x["n_meters"],
                            " ".join(m["customer_id"] for m in ms), " ".join(m["meter_no"] for m in ms),
                            " / ".join(m["contract_type"] for m in ms), " / ".join(f"{m['contract_kw']:g}" for m in ms),
                            " / ".join(f"{m['monthly_kwh']:g}" for m in ms), " ".join(x["buildings"]),
                            x["other_owner_meters"], x["lon"], x["lat"], flag])
    paths["parcels_csv"] = p
    p = os.path.join(out_dir, "suspect_clusters.json")
    with open(p, "w", encoding="utf-8") as f:
        json.dump({"demo": demo, "data_label": flag, "stats": res.stats, "scoring": res.config,
                   "tags": TAGS, "clusters": res.clusters}, f, ensure_ascii=False, indent=1)
    paths["clusters_json"] = p
    p = os.path.join(out_dir, "unmatched_kepco.csv")
    with open(p, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.writer(f)
        w.writerow(["원본행", "customer_id", "jibun_address", "road_address", "pnu", "사유", "데이터구분"])
        for r, why in res.kepco_unmatched:
            w.writerow([r.row_no, r.customer_id, r.jibun_address, r.road_address, r.pnu or "", why, flag])
    paths["unmatched_csv"] = p
    return paths
