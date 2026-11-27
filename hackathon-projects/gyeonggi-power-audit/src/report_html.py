"""100% 오프라인 단일 HTML 감사 대시보드 생성기 (외부 CDN·폰트·타일 요청 없음)."""
from __future__ import annotations

import datetime as _dt
import json
import os
from typing import Dict, List, Optional

import numpy as np
import shapely
from shapely.strtree import STRtree

from .detector import TAGS, TAG_HINT, AuditResult, contract_class, mask_name

KST = _dt.timezone(_dt.timedelta(hours=9))


def _rings(geom, ox, oy) -> List[List[int]]:
    polys = [geom] if geom.geom_type == "Polygon" else list(getattr(geom, "geoms", []))
    out = []
    for p in polys:
        if p.geom_type != "Polygon":
            continue
        for ring in [p.exterior, *p.interiors]:
            c = np.asarray(ring.coords)[:-1]
            flat = np.round((c - [ox, oy]) * 10).astype(np.int64).ravel().tolist()  # 0.1m 단위 정수
            out.append(flat)
    return out


def _select_display(res: AuditResult, max_parcels: int, context_m: float):
    parcels = res.parcels
    if len(parcels) <= max_parcels:
        return parcels, res.buildings
    keep = set(res.cluster_of_pnu)
    geoms = np.array([p.geom for p in parcels], dtype=object)
    tree = STRtree(geoms)
    boxes = [shapely.box(*c["bbox5179"]).buffer(context_m) for c in res.clusters]
    if boxes:
        _, hit = tree.query(np.array(boxes, dtype=object), predicate="intersects")
        keep |= {parcels[i].pnu for i in hit.tolist()}
    sel = [p for p in parcels if p.pnu in keep][:max_parcels]
    if not res.buildings:
        return sel, []
    sg = np.array([p.geom for p in sel], dtype=object)
    btree = STRtree(np.array([b.geom for b in res.buildings], dtype=object))
    _, bh = btree.query(sg, predicate="intersects")
    bsel = [res.buildings[i] for i in sorted(set(bh.tolist()))]
    return sel, bsel


def build_report_data(res: AuditResult, demo: bool, inputs: Dict[str, object], max_parcels: int = 30000,
                      context_m: float = 150.0) -> dict:
    parcels, buildings = _select_display(res, max_parcels, context_m)
    allg = [p.geom for p in parcels] or [shapely.Point(0, 0)]
    minx, miny, maxx, maxy = shapely.total_bounds(np.array(allg, dtype=object)).tolist()
    ox, oy = float(np.floor(minx)), float(np.floor(miny))
    meter_info: Dict[str, List[dict]] = {}
    for r in res.kepco_matched:
        meter_info.setdefault(r.pnu, []).append({"c": r.customer_id, "o": mask_name(r.owner_name), "t": r.contract_type,
                                                 "k": r.monthly_kwh})
    pj = []
    for p in parcels:
        g = shapely.simplify(p.geom, 0.05, preserve_topology=True)
        lp = p.geom.representative_point()
        pj.append({"p": p.pnu, "j": p.jibun, "s": p.sigungu, "c": res.cluster_of_pnu.get(p.pnu, ""),
                   "m": meter_info.get(p.pnu, []), "a": round(p.geom.area, 1),
                   "l": [round((lp.x - ox) * 10), round((lp.y - oy) * 10)], "r": _rings(g, ox, oy)})
    bj = []
    for b in buildings:
        bj.append({"i": b.bid, "n": b.name, "u": str(b.props.get("main_purps") or b.props.get("용도") or ""),
                   "r": _rings(shapely.simplify(b.geom, 0.05, preserve_topology=True), ox, oy)})
    clusters = []
    for c in res.clusters:
        cc = dict(c)
        bx = c["bbox5179"]
        cc["bbox"] = [round((bx[0] - ox) * 10), round((bx[1] - oy) * 10), round((bx[2] - ox) * 10), round((bx[3] - oy) * 10)]
        clusters.append(cc)
    unmatched = [{"row": r.row_no, "c": r.customer_id, "addr": r.jibun_address or r.road_address, "pnu": r.pnu or "",
                  "why": why} for r, why in res.kepco_unmatched]
    now = _dt.datetime.now(KST).strftime("%Y-%m-%d %H:%M (KST)")
    return {
        "meta": {"demo": demo, "label": "예시 데이터 (데모)" if demo else "", "generated": now,
                 "stats": res.stats, "grades": res.config["grades"], "weights": res.config["weights"],
                 "bov": res.config["building_overlap"], "tags": TAGS, "tagHints": TAG_HINT, "inputs": inputs,
                 "display_parcels": len(parcels), "display_note": "" if len(parcels) == len(res.parcels) else
                 f"지도에는 의심 클러스터 주변 {int(context_m)}m 이내 필지 {len(parcels):,}개만 표시 (전체 {len(res.parcels):,}개)"},
        "origin": [ox, oy], "parcels": pj, "buildings": bj, "clusters": clusters, "unmatched": unmatched,
    }


def write_report(res: AuditResult, out_path: str, demo: bool = False, inputs: Optional[Dict[str, object]] = None,
                 **kw) -> str:
    data = build_report_data(res, demo, inputs or {}, **kw)
    js = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")
    html = TEMPLATE.replace("/*__DATA__*/null", js)
    html = html.replace("__TITLE__", "경기도 인접 필지·동일 명의자 전기 위약 탐지 리포트" + (" — 예시 데이터 (데모)" if demo else ""))
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(html)
    return out_path


TEMPLATE = r"""<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>__TITLE__</title>
<style>
:root{--bg:#f4f6f9;--card:#fff;--ink:#14213d;--sub:#5b6478;--line:#e3e7ee;--hi:#e5484d;--mid:#f08c00;--low:#e0b100;--ok:#3b82f6;--accent:#1f4fd1;
--font:"Pretendard","Noto Sans KR","Noto Sans CJK KR","Apple SD Gothic Neo","Malgun Gothic","NanumGothic","Nanum Gothic",sans-serif}
*{box-sizing:border-box}html,body{margin:0;height:100%}
body{font-family:var(--font);background:var(--bg);color:var(--ink);font-size:13px;display:flex;flex-direction:column;word-break:keep-all;overflow-wrap:anywhere}
button,select,input{font-family:inherit;font-size:12.5px}
header{background:#0f1f3d;color:#fff;padding:10px 18px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
header h1{font-size:17px;margin:0;font-weight:700;letter-spacing:-.2px}
header .sub{font-size:12px;color:#b9c4dc}
header .sp{flex:1}
.demo{background:repeating-linear-gradient(-45deg,#fff3c4,#fff3c4 12px,#ffe9a0 12px,#ffe9a0 24px);color:#6b4e00;border-bottom:1px solid #f0d27a;padding:6px 18px;font-weight:700;font-size:12.5px}
.demo b{background:#6b4e00;color:#fff3c4;border-radius:4px;padding:1px 7px;margin-right:6px}
.kpis{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;padding:10px 14px 4px}
.kpi{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:9px 13px;position:relative;overflow:hidden}
.kpi .k{font-size:11.5px;color:var(--sub)}.kpi .v{font-size:22px;font-weight:800;margin-top:2px;letter-spacing:-.5px}
.kpi .s{font-size:11px;color:var(--sub);margin-top:1px}
.kpi.hi .v{color:var(--hi)}.kpi.mid .v{color:var(--mid)}.kpi::after{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--c,#cbd3e1)}
.kpi.hi{--c:var(--hi)}.kpi.mid{--c:var(--mid)}.kpi.cl{--c:#7c3aed}.kpi.lk{--c:var(--ok)}
main{flex:1;display:grid;grid-template-columns:318px 1fr 410px;gap:10px;padding:8px 14px 12px;min-height:0}
.panel{background:var(--card);border:1px solid var(--line);border-radius:10px;display:flex;flex-direction:column;min-height:0;overflow:hidden}
.ph{padding:9px 12px;border-bottom:1px solid var(--line);font-weight:700;display:flex;align-items:center;gap:8px}
.ph .cnt{font-weight:500;color:var(--sub);font-size:12px}
.filters{padding:9px 12px;border-bottom:1px solid var(--line);display:grid;gap:7px}
.filters input,.filters select{width:100%;border:1px solid #cfd6e3;border-radius:7px;padding:6px 8px;background:#fff}
.grades{display:flex;gap:6px}.grades label{flex:1;border:1px solid #cfd6e3;border-radius:7px;padding:4px 0;text-align:center;cursor:pointer;user-select:none;font-weight:600}
.grades input{display:none}.grades label.on{color:#fff}.grades label.on.g높음{background:var(--hi);border-color:var(--hi)}
.grades label.on.g중간{background:var(--mid);border-color:var(--mid)}.grades label.on.g낮음{background:var(--low);border-color:var(--low)}
.row2{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.list{overflow:auto;flex:1;padding:6px}
.item{border:1px solid var(--line);border-radius:9px;padding:8px 10px;margin-bottom:6px;cursor:pointer;background:#fff;transition:border-color .12s,box-shadow .12s}
.item:hover{border-color:#9db2e8}.item.sel{border-color:var(--accent);box-shadow:0 0 0 2px #d7e2ff}
.item .t{display:flex;align-items:center;gap:6px;font-weight:700}.item .t .id{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:12px}
.item .t .sc{margin-left:auto;font-size:16px;font-weight:800}
.item .m{color:var(--sub);font-size:11.5px;margin-top:3px}
.bar{height:4px;background:#eef1f6;border-radius:3px;margin-top:6px;overflow:hidden}.bar i{display:block;height:100%}
.badge{display:inline-block;border-radius:5px;padding:1px 7px;font-size:11px;font-weight:700;color:#fff}
.b높음{background:var(--hi)}.b중간{background:var(--mid)}.b낮음{background:var(--low);color:#3d3000}
.chips{display:flex;flex-wrap:wrap;gap:4px;margin-top:5px}.chip{font-size:10.5px;border-radius:4px;padding:1px 5px;background:#eef2fb;color:#2c3e75;border:1px solid #dce4f6}
.foot{padding:8px 10px;border-top:1px solid var(--line);display:flex;gap:6px}
.btn{border:1px solid #c4cde0;background:#fff;border-radius:7px;padding:6px 10px;cursor:pointer;font-weight:600;color:var(--ink)}
.btn:hover{background:#f2f5fb}.btn.pri{background:var(--accent);border-color:var(--accent);color:#fff}.btn.pri:hover{background:#1a43b3}
.mapwrap{position:relative;flex:1;min-height:0;background:#eef2f6}
canvas{display:block;width:100%;height:100%;cursor:grab}canvas.drag{cursor:grabbing}
.tools{display:flex;gap:6px;align-items:center;padding:7px 10px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.tools select{border:1px solid #cfd6e3;border-radius:7px;padding:5px 7px}
.tools .btn{padding:4px 9px}.tools label{display:flex;align-items:center;gap:4px;font-size:12px;color:var(--sub);cursor:pointer}
.legend{position:absolute;right:10px;bottom:10px;background:rgba(255,255,255,.94);border:1px solid var(--line);border-radius:8px;padding:7px 9px;font-size:11px;display:grid;gap:3px}
.legend span{display:flex;align-items:center;gap:6px}.legend i{width:14px;height:10px;border-radius:2px;display:inline-block;border:1px solid rgba(0,0,0,.25)}
.tip{position:absolute;pointer-events:none;background:rgba(15,31,61,.95);color:#fff;border-radius:7px;padding:7px 9px;font-size:11.5px;max-width:280px;display:none;z-index:5;line-height:1.45}
.mapnote{position:absolute;left:10px;top:10px;background:rgba(255,255,255,.92);border:1px solid var(--line);border-radius:7px;padding:4px 8px;font-size:11px;color:var(--sub)}
.detail{overflow:auto;flex:1;padding:12px 14px}
.detail h2{font-size:18px;margin:0 0 2px;display:flex;align-items:center;gap:8px}
.detail h3{font-size:13px;margin:16px 0 6px;padding-bottom:4px;border-bottom:1px solid var(--line)}
.score{display:flex;align-items:baseline;gap:6px}.score b{font-size:34px;letter-spacing:-1px}
.grid4{display:grid;grid-template-columns:repeat(2,1fr);gap:6px;margin-top:8px}
.mini{background:#f6f8fb;border-radius:8px;padding:6px 9px}.mini .k{font-size:11px;color:var(--sub)}.mini .v{font-weight:700;font-size:14px}
.ev{border:1px solid var(--line);border-radius:8px;padding:7px 9px;margin-bottom:6px}
.ev .h{display:flex;gap:6px;align-items:center;font-weight:700}.ev .h .p{margin-left:auto;font-weight:800}
.ev .h .p.neg{color:#0f766e}.ev .d{color:#39435a;font-size:12px;margin-top:3px;line-height:1.5}
th,td.n,.code{white-space:nowrap}
.code{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:11px;background:#eef2fb;border-radius:4px;padding:1px 4px;color:#2c3e75}
table{width:100%;border-collapse:collapse;font-size:11.5px}th,td{border-bottom:1px solid var(--line);padding:4px 5px;text-align:left;vertical-align:top}
th{background:#f6f8fb;color:var(--sub);font-weight:600;position:sticky;top:0}td.n{text-align:right;font-variant-numeric:tabular-nums}
.warn{background:#fff7e6;border:1px solid #ffd591;border-radius:8px;padding:7px 9px;font-size:11.5px;color:#6b4e00;margin-top:10px;line-height:1.5}
.muted{color:var(--sub)}.empty{padding:30px 10px;text-align:center;color:var(--sub)}
@media (max-width:1200px){main{grid-template-columns:280px 1fr 360px}.kpis{grid-template-columns:repeat(3,1fr)}}
</style>
</head>
<body>
<header><h1>경기도 인접 필지·동일 명의자 전기 위약 탐지 리포트</h1><span class="sub" id="hsub"></span><span class="sp"></span><span class="sub" id="hgen"></span></header>
<div class="demo" id="demo" hidden><b>예시 데이터 (데모)</b>이 리포트의 필지 경계·건물·명의자·한전 계약·사용량은 모두 가상으로 만든 예시입니다. 실제 한전 고객 정보나 실제 지적 경계가 아닙니다.</div>
<section class="kpis" id="kpis"></section>
<main>
  <section class="panel">
    <div class="ph">의심 클러스터 <span class="cnt" id="cnt"></span></div>
    <div class="filters">
      <input id="q" type="search" placeholder="PNU·지번·명의자·고객번호 검색">
      <div class="grades" id="grades"></div>
      <div class="row2"><select id="fs"></select><select id="ft"></select></div>
      <select id="sort"><option value="score">정렬: 위험점수 높은 순</option><option value="parcels">정렬: 필지 수 많은 순</option><option value="kwh">정렬: 월 사용량 많은 순</option></select>
    </div>
    <div class="list" id="list"></div>
    <div class="foot"><button class="btn pri" id="dlAll">전체 목록 CSV</button><button class="btn" id="dlFil">필터 결과 CSV</button></div>
  </section>
  <section class="panel">
    <div class="tools">
      <select id="region"></select>
      <button class="btn" id="zin" title="확대">＋</button><button class="btn" id="zout" title="축소">－</button><button class="btn" id="zreset">초기화</button>
      <label><input type="checkbox" id="tb" checked>건물 폴리곤</label>
      <label><input type="checkbox" id="tl" checked>지번 라벨</label>
      <label><input type="checkbox" id="te" checked>근거 연결선</label>
      <span class="muted" style="margin-left:auto;font-size:11.5px">휠: 확대/축소 · 드래그: 이동 · 클릭: 상세</span>
    </div>
    <div class="mapwrap" id="mapwrap">
      <canvas id="map"></canvas>
      <div class="mapnote" id="mapnote"></div>
      <div class="tip" id="tip"></div>
      <div class="legend">
        <span><i style="background:#f6b4b6;border-color:#e5484d"></i>높음 클러스터</span>
        <span><i style="background:#fcd29f;border-color:#f08c00"></i>중간 클러스터</span>
        <span><i style="background:#f7e7a1;border-color:#e0b100"></i>낮음 클러스터</span>
        <span><i style="background:#cfe0fb;border-color:#6b93d6"></i>한전 연계 필지(정상)</span>
        <span><i style="background:#f1f3f6;border-color:#b9c1ce"></i>기타 필지</span>
        <span><i style="background:rgba(55,65,81,.28);border-color:#374151;border-style:dashed"></i>건물(GIS건물통합정보)</span>
      </div>
    </div>
  </section>
  <section class="panel">
    <div class="ph" id="dph">요약</div>
    <div class="detail" id="detail"></div>
  </section>
</main>
<script>
"use strict";
const D=/*__DATA__*/null;
const M=D.meta, S=M.stats, OX=D.origin[0], OY=D.origin[1];
const GC={"높음":"#e5484d","중간":"#f08c00","낮음":"#e0b100"}, GF={"높음":"#f6b4b6","중간":"#fcd29f","낮음":"#f7e7a1"};
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const fmt=(n,d=0)=>Number(n||0).toLocaleString("ko-KR",{maximumFractionDigits:d,minimumFractionDigits:0});
const CL={};D.clusters.forEach(c=>CL[c.id]=c);
const BI={};D.buildings.forEach(b=>BI[b.i]=b);
const PI={};D.parcels.forEach(p=>{PI[p.p]=p;let a=1e18,b=1e18,c=-1e18,d=-1e18;p.r.forEach(r=>{for(let i=0;i<r.length;i+=2){a=Math.min(a,r[i]);c=Math.max(c,r[i]);b=Math.min(b,r[i+1]);d=Math.max(d,r[i+1]);}});p.bb=[a,b,c,d];});
D.buildings.forEach(b=>{let a=1e18,bb=1e18,c=-1e18,d=-1e18;b.r.forEach(r=>{for(let i=0;i<r.length;i+=2){a=Math.min(a,r[i]);c=Math.max(c,r[i]);bb=Math.min(bb,r[i+1]);d=Math.max(d,r[i+1]);}});b.bb=[a,bb,c,d];});

/* ---------- header / KPI ---------- */
if(M.demo){$("demo").hidden=false;}
$("hsub").textContent=`연접 허용거리 ${S.tolerance_m}m · 높음 ≥${M.grades.high}점 · 중간 ≥${M.grades.medium}점`;
$("hgen").textContent="생성 "+M.generated;
const kp=[["","총 필지",fmt(S.parcels_total),`건물 ${fmt(S.buildings_total)}동`],
 ["lk","한전 연계 필지",fmt(S.linked_parcels),`계약 ${fmt(S.kepco_matched)} / ${fmt(S.kepco_rows)}건 연결`],
 ["cl","의심 클러스터",fmt(S.clusters),`명의자 ${fmt(S.owners)}명 중`],
 ["hi","높음",fmt(S.high),`${M.grades.high}점 이상`],
 ["mid","중간",fmt(S.medium),`${M.grades.medium}~${M.grades.high-1}점 · 낮음 ${fmt(S.low)}`],
 ["","미연결 계약",fmt(S.kepco_unmatched),"PNU 변환·지적도 매칭 실패"]];
$("kpis").innerHTML=kp.map(k=>`<div class="kpi ${k[0]}"><div class="k">${esc(k[1])}${M.demo&&k[1]=="총 필지"?' <span class="badge" style="background:#6b4e00;color:#fff3c4">예시 데이터 (데모)</span>':''}</div><div class="v">${k[2]}</div><div class="s">${esc(k[3])}</div></div>`).join("");

/* ---------- filters ---------- */
const state={grades:new Set(["높음","중간","낮음"]),sel:null,selParcel:null,hover:null};
$("grades").innerHTML=["높음","중간","낮음"].map(g=>`<label class="on g${g}" data-g="${g}">${g} <span>${D.clusters.filter(c=>c.grade==g).length}</span></label>`).join("");
$("grades").querySelectorAll("label").forEach(l=>l.onclick=()=>{const g=l.dataset.g;state.grades.has(g)?state.grades.delete(g):state.grades.add(g);l.classList.toggle("on");renderList();draw();});
const sggs=[...new Set(D.clusters.flatMap(c=>c.sigungu_list))].sort();
$("fs").innerHTML=`<option value="">시군구 전체</option>`+sggs.map(s=>`<option>${esc(s)}</option>`).join("");
$("ft").innerHTML=`<option value="">탐지근거 전체</option>`+Object.entries(M.tags).map(([k,v])=>`<option value="${k}">${k} ${esc(v)}</option>`).join("");
["q","fs","ft","sort"].forEach(id=>$(id).addEventListener("input",()=>{renderList();draw();}));
function filtered(){
  const q=$("q").value.trim().toLowerCase(),fs=$("fs").value,ft=$("ft").value;
  let r=D.clusters.filter(c=>state.grades.has(c.grade)&&(!fs||c.sigungu_list.includes(fs))&&(!ft||c.tags.includes(ft)));
  if(q)r=r.filter(c=>[c.id,c.owner_name,c.sigungu,...c.pnus,...c.parcels.map(p=>p.address),...c.meters.map(m=>m.customer_id+" "+m.meter_no)].join(" ").toLowerCase().includes(q));
  const s=$("sort").value;
  r.sort((a,b)=>s=="parcels"?b.n_parcels-a.n_parcels||b.score-a.score:s=="kwh"?b.total_kwh-a.total_kwh:b.score-a.score||b.n_parcels-a.n_parcels);
  return r;
}
function renderList(){
  const r=filtered();$("cnt").textContent=`${r.length} / ${D.clusters.length}건`;
  if(!r.length){$("list").innerHTML=`<div class="empty">조건에 맞는 의심 클러스터가 없습니다.</div>`;return;}
  $("list").innerHTML=r.map(c=>`<div class="item ${state.sel==c.id?"sel":""}" data-id="${c.id}">
   <div class="t"><span class="badge b${c.grade}">${c.grade}</span><span class="id">${c.id}</span><span>${esc(c.owner_name)}</span><span class="sc" style="color:${GC[c.grade]}">${c.score}</span></div>
   <div class="m">${esc(c.sigungu)} · ${esc(c.parcels.map(p=>p.jibun).join(", "))}</div>
   <div class="m">필지 ${c.n_parcels} · 계량기 ${c.n_meters} · 월 ${fmt(c.total_kwh)}kWh</div>
   <div class="chips">${c.tags.map(t=>`<span class="chip" title="${esc(M.tags[t])}">${t} ${esc(M.tags[t])}</span>`).join("")}</div>
   <div class="bar"><i style="width:${c.score}%;background:${GC[c.grade]}"></i></div></div>`).join("");
  $("list").querySelectorAll(".item").forEach(el=>el.onclick=()=>select(el.dataset.id,true));
}

/* ---------- map ---------- */
const cv=$("map"),ctx=cv.getContext("2d"),wrap=$("mapwrap");
const V={s:1,tx:0,ty:0,w:0,h:0,dpr:1};
function resize(){const r=wrap.getBoundingClientRect();V.dpr=window.devicePixelRatio||1;V.w=r.width;V.h=r.height;cv.width=Math.round(r.width*V.dpr);cv.height=Math.round(r.height*V.dpr);draw();}
const sx=x=>x*V.s+V.tx, sy=y=>V.ty-y*V.s;
const wx=px=>(px-V.tx)/V.s, wy=py=>(V.ty-py)/V.s;
function fit(bb,pad=40){const w=Math.max(bb[2]-bb[0],200),h=Math.max(bb[3]-bb[1],200);V.s=Math.min((V.w-2*pad)/w,(V.h-2*pad)/h);V.tx=V.w/2-(bb[0]+bb[2])/2*V.s;V.ty=V.h/2+(bb[1]+bb[3])/2*V.s;draw();}
function unionBB(list){let a=1e18,b=1e18,c=-1e18,d=-1e18;list.forEach(x=>{a=Math.min(a,x[0]);b=Math.min(b,x[1]);c=Math.max(c,x[2]);d=Math.max(d,x[3]);});return[a,b,c,d];}
const ALLBB=unionBB(D.parcels.map(p=>p.bb));
const regions={};D.parcels.forEach(p=>{(regions[p.s]=regions[p.s]||[]).push(p.bb);});
$("region").innerHTML=`<option value="">지도 범위: 전체</option>`+Object.keys(regions).sort().map(s=>`<option>${esc(s)}</option>`).join("");
$("region").onchange=()=>{const v=$("region").value;v?fit(unionBB(regions[v]),40):fit(ALLBB,90);};
function pathRings(r){ctx.beginPath();r.forEach(ring=>{for(let i=0;i<ring.length;i+=2){const x=sx(ring[i]),y=sy(ring[i+1]);i?ctx.lineTo(x,y):ctx.moveTo(x,y);}ctx.closePath();});}
function visible(bb){return sx(bb[2])>=0&&sx(bb[0])<=V.w&&sy(bb[1])>=0&&sy(bb[3])<=V.h;}
function shown(c){return c&&state.grades.has(c.grade)&&filteredIds.has(c.id);}
let filteredIds=new Set();
function draw(){
  if(!V.w)return;filteredIds=new Set(filtered().map(c=>c.id));
  ctx.setTransform(V.dpr,0,0,V.dpr,0,0);ctx.fillStyle="#eef2f6";ctx.fillRect(0,0,V.w,V.h);
  const lw=Math.max(.6,Math.min(1.4,V.s*1.2));
  for(const p of D.parcels){if(!visible(p.bb))continue;const c=CL[p.c];pathRings(p.r);
    if(c&&shown(c)){ctx.fillStyle=GF[c.grade];ctx.strokeStyle=GC[c.grade];}
    else if(p.m.length){ctx.fillStyle="#cfe0fb";ctx.strokeStyle="#6b93d6";}
    else{ctx.fillStyle="#f1f3f6";ctx.strokeStyle="#b9c1ce";}
    if(state.hover===p.p){ctx.fillStyle="#fff2cc";}
    ctx.fill("evenodd");ctx.lineWidth=lw;ctx.stroke();}
  if($("tb").checked){ctx.setLineDash([4,3]);for(const b of D.buildings){if(!visible(b.bb))continue;pathRings(b.r);ctx.fillStyle="rgba(55,65,81,.26)";ctx.fill("evenodd");ctx.strokeStyle="#374151";ctx.lineWidth=1;ctx.stroke();}ctx.setLineDash([]);}
  const sel=CL[state.sel];
  if(sel){sel.pnus.forEach(pn=>{const p=PI[pn];if(!p)return;pathRings(p.r);ctx.strokeStyle="#0f1f3d";ctx.lineWidth=3;ctx.stroke();});
    if($("te").checked){const fam=getComputedStyle(document.body).fontFamily;
      sel.buildings.filter(b=>b.edge).forEach(bi=>{const b=BI[bi.id];if(!b)return;pathRings(b.r);ctx.strokeStyle="#0f766e";ctx.lineWidth=3;ctx.setLineDash([]);ctx.stroke();
        const cx=sx((b.bb[0]+b.bb[2])/2),cy=sy(b.bb[3])-12,t=`건물 1동이 ${bi.spans.length}필지에 걸침`;ctx.font="700 11px "+fam;const tw=ctx.measureText(t).width;
        ctx.fillStyle="#0f766e";ctx.fillRect(cx-tw/2-5,cy-9,tw+10,18);ctx.fillStyle="#fff";ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(t,cx,cy);});
      sel.pairs.forEach(e=>{if(e.type=="T3")return;const a=PI[e.a],b=PI[e.b];if(!a||!b)return;const x1=sx(a.l[0]),y1=sy(a.l[1]),x2=sx(b.l[0]),y2=sy(b.l[1]);
      const col=e.type=="T2"?"#7c3aed":"#1f4fd1";ctx.strokeStyle=col;ctx.lineWidth=2;ctx.setLineDash(e.type=="T4"?[6,4]:[]);ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([]);
      [[x1,y1],[x2,y2]].forEach(q=>{ctx.beginPath();ctx.arc(q[0],q[1],3.5,0,Math.PI*2);ctx.fillStyle=col;ctx.fill();});
      const t=e.type=="T2"?(e.distance_m==0?"경계 연접 0m":`간격 ${e.distance_m.toFixed(1)}m`):"부속지번";
      const off=e.type=="T4"?24:0,mx=(x1+x2)/2,my=(y1+y2)/2+off;ctx.font="700 11px "+fam;const tw=ctx.measureText(t).width;
      ctx.fillStyle="rgba(255,255,255,.96)";ctx.strokeStyle=col;ctx.lineWidth=1;ctx.fillRect(mx-tw/2-5,my-9,tw+10,18);ctx.strokeRect(mx-tw/2-5,my-9,tw+10,18);ctx.fillStyle=col;ctx.textAlign="center";ctx.textBaseline="middle";ctx.fillText(t,mx,my);});}}
  if($("tl").checked&&V.s>0.25){ctx.textAlign="center";ctx.textBaseline="middle";const fam=getComputedStyle(document.body).fontFamily;
    for(const p of D.parcels){if(!visible(p.bb))continue;const w=(p.bb[2]-p.bb[0])*V.s;if(w<34)continue;const x=sx(p.l[0]),y=sy(p.l[1]);
      ctx.font=`700 ${Math.min(13,Math.max(10,w/7))}px ${fam}`;ctx.lineWidth=3;ctx.strokeStyle="rgba(255,255,255,.9)";ctx.strokeText(p.j,x,y);ctx.fillStyle="#1d2a44";ctx.fillText(p.j,x,y);
      if(V.s>1.6){ctx.font=`500 9.5px ${fam}`;ctx.strokeText(p.p,x,y+13);ctx.fillStyle="#5b6478";ctx.fillText(p.p,x,y+13);}}}
  // 축소 상태: 지역 테두리·이름 + 클러스터 마커(라벨 겹침 회피)
  const fam2=getComputedStyle(document.body).fontFamily;
  for(const [name,bbs] of Object.entries(regions)){const rb=unionBB(bbs);if((rb[2]-rb[0])*V.s>90)continue;
    const x0=sx(rb[0])-16,y0=sy(rb[3])-16,x1=sx(rb[2])+16,y1=sy(rb[1])+16;ctx.setLineDash([5,4]);ctx.strokeStyle="#7b8aa5";ctx.lineWidth=1.2;ctx.strokeRect(x0,y0,x1-x0,y1-y0);ctx.setLineDash([]);
    ctx.font="700 12px "+fam2;ctx.fillStyle="#3b4a66";ctx.textAlign="center";ctx.textBaseline="bottom";ctx.fillText(name,(x0+x1)/2,y0-4);}
  ctx.textAlign="left";ctx.textBaseline="middle";const placed=[];
  const mks=D.clusters.filter(c=>shown(c)&&(c.bbox[2]-c.bbox[0])*V.s<=26).map(c=>({c,x:sx((c.bbox[0]+c.bbox[2])/2),y:sy((c.bbox[1]+c.bbox[3])/2)})).sort((a,b)=>a.y-b.y||a.x-b.x);
  for(const m of mks){const c=m.c;ctx.beginPath();ctx.arc(m.x,m.y,c.id==state.sel?10:8,0,Math.PI*2);ctx.fillStyle=GC[c.grade];ctx.fill();ctx.lineWidth=2;ctx.strokeStyle="#fff";ctx.stroke();}
  for(const m of mks){const c=m.c;ctx.font="700 11px "+fam2;const t=`${c.id} ${c.grade} ${c.score}`;const tw=ctx.measureText(t).width+10;
    let lx=m.x+12;if(lx+tw>V.w-4)lx=m.x-12-tw;let ly=m.y-9;
    for(let k=0;k<20&&placed.some(r=>lx<r[0]+r[2]&&lx+tw>r[0]&&ly<r[1]+r[3]&&ly+18>r[1]);k++)ly+=21;
    placed.push([lx,ly,tw,18]);if(Math.abs(ly-(m.y-9))>1){ctx.strokeStyle="rgba(15,31,61,.6)";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(m.x,m.y);ctx.lineTo(lx<m.x?lx+tw:lx,ly+9);ctx.stroke();}
    ctx.fillStyle="rgba(15,31,61,.9)";ctx.fillRect(lx,ly,tw,18);ctx.fillStyle="#fff";ctx.fillText(t,lx+5,ly+9);m.lb=[lx,ly,tw,18];}
  state.markers=mks;
  // 축척 막대
  const m=niceLen(100/V.s/10);const px=m*10*V.s;ctx.fillStyle="rgba(255,255,255,.9)";ctx.fillRect(8,V.h-30,px+60,22);ctx.strokeStyle="#1d2a44";ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(14,V.h-14);ctx.lineTo(14,V.h-10);ctx.lineTo(14+px,V.h-10);ctx.lineTo(14+px,V.h-14);ctx.stroke();
  ctx.fillStyle="#1d2a44";ctx.font="600 11px "+getComputedStyle(document.body).fontFamily;ctx.textAlign="left";ctx.fillText(m>=1000?`${m/1000}km`:`${m}m`,20+px,V.h-14);
}
// 좌표는 0.1m 정수 단위(V.s = px per 0.1m). niceLen 은 미터 단위 입력/출력
function niceLen(x){const e=Math.pow(10,Math.floor(Math.log10(x))),f=x/e;return (f<1.5?1:f<3.5?2:f<7.5?5:10)*e;}
function pip(px,py,ring){let ins=false;for(let i=0,j=ring.length-2;i<ring.length;j=i,i+=2){const xi=ring[i],yi=ring[i+1],xj=ring[j],yj=ring[j+1];if(((yi>py)!=(yj>py))&&(px<(xj-xi)*(py-yi)/(yj-yi)+xi))ins=!ins;}return ins;}
function hit(mx,my){const x=wx(mx),y=wy(my);for(let k=D.parcels.length-1;k>=0;k--){const p=D.parcels[k];if(x<p.bb[0]||x>p.bb[2]||y<p.bb[1]||y>p.bb[3])continue;let ins=false;p.r.forEach(r=>{if(pip(x,y,r))ins=!ins;});if(ins)return p;}return null;}
function hitMarker(mx,my){for(const m of state.markers||[]){if(Math.hypot(mx-m.x,my-m.y)<12)return m.c;const r=m.lb;if(r&&mx>=r[0]&&mx<=r[0]+r[2]&&my>=r[1]&&my<=r[1]+r[3])return m.c;}return null;}
function bhit(mx,my){if(!$("tb").checked)return null;const x=wx(mx),y=wy(my);for(const b of D.buildings){if(x<b.bb[0]||x>b.bb[2]||y<b.bb[1]||y>b.bb[3])continue;let ins=false;b.r.forEach(r=>{if(pip(x,y,r))ins=!ins;});if(ins)return b;}return null;}
let drag=null,moved=false;
cv.addEventListener("pointerdown",e=>{drag={x:e.clientX,y:e.clientY,tx:V.tx,ty:V.ty};moved=false;cv.setPointerCapture(e.pointerId);cv.classList.add("drag");});
cv.addEventListener("pointermove",e=>{const r=cv.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top;
  if(drag){const dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;V.tx=drag.tx+dx;V.ty=drag.ty+dy;draw();return;}
  const mk=hitMarker(mx,my),p=mk?null:hit(mx,my),b=mk?null:bhit(mx,my);const tip=$("tip");
  const hv=p?p.p:null;if(hv!==state.hover){state.hover=hv;draw();}
  if(mk){tip.innerHTML=`<b>${mk.id}</b> ${mk.grade} ${mk.score}점<br>${esc(mk.sigungu)} · ${esc(mk.parcels.map(x=>x.jibun).join(", "))}<br><span style="color:#b9c4dc">클릭하면 확대</span>`;}
  else if(p){const c=CL[p.c];tip.innerHTML=`<b>${esc(p.j)}</b> <span style="color:#b9c4dc">${esc(p.s)}</span><br>PNU ${p.p}<br>면적 ${fmt(p.a,1)}㎡`+(p.m.length?`<br>한전 계약 ${p.m.length}건: ${esc(p.m.map(m=>m.t).join(", "))}`:"<br>한전 계약 없음")+(c?`<br><b style="color:${GF[c.grade]}">${c.id} · ${c.grade} ${c.score}점</b>`:"")+(b?`<br>건물: ${esc(b.n||b.i)} ${esc(b.u)}`:"");}
  else if(b){tip.innerHTML=`건물 ${esc(b.n||b.i)}<br>${esc(b.u)}`;}
  if(mk||p||b){tip.style.display="block";tip.style.left=Math.min(mx+14,V.w-290)+"px";tip.style.top=Math.min(my+14,V.h-110)+"px";}else tip.style.display="none";});
cv.addEventListener("pointerleave",()=>{$("tip").style.display="none";if(state.hover){state.hover=null;draw();}});
cv.addEventListener("pointerup",e=>{cv.classList.remove("drag");const was=drag;drag=null;if(moved||!was)return;const r=cv.getBoundingClientRect(),mx=e.clientX-r.left,my=e.clientY-r.top;
  const mk=hitMarker(mx,my);if(mk){select(mk.id,true);return;}const p=hit(mx,my);if(!p){return;}if(p.c&&shown(CL[p.c]))select(p.c,false);else showParcel(p);});
cv.addEventListener("wheel",e=>{e.preventDefault();const r=cv.getBoundingClientRect();zoomAt(e.clientX-r.left,e.clientY-r.top,e.deltaY<0?1.25:0.8);},{passive:false});
cv.addEventListener("dblclick",e=>{const r=cv.getBoundingClientRect();zoomAt(e.clientX-r.left,e.clientY-r.top,2);});
function zoomAt(mx,my,f){const x=wx(mx),y=wy(my);V.s=Math.max(1e-4,Math.min(40,V.s*f));V.tx=mx-x*V.s;V.ty=my+y*V.s;draw();}
$("zin").onclick=()=>zoomAt(V.w/2,V.h/2,1.5);$("zout").onclick=()=>zoomAt(V.w/2,V.h/2,1/1.5);
$("zreset").onclick=()=>{$("region").value="";fit(ALLBB,90);};
["tb","tl","te"].forEach(id=>$(id).onchange=draw);

/* ---------- detail ---------- */
function select(id,zoom){state.sel=id;state.selParcel=null;const c=CL[id];renderList();renderDetail(c);
  const el=$("list").querySelector(`[data-id="${id}"]`);if(el)el.scrollIntoView({block:"nearest"});
  if(zoom){const b=c.bbox,pad=Math.max(b[2]-b[0],b[3]-b[1])*0.22+120;fit([b[0]-pad,b[1]-pad,b[2]+pad,b[3]+pad],24);}else draw();}
function renderDetail(c){
  $("dph").innerHTML=`클러스터 상세 <span class="cnt">${c.id}</span><span style="margin-left:auto"></span><button class="btn" id="dback">요약으로</button>`;
  $("dback").onclick=()=>{state.sel=null;renderList();renderSummary();draw();};
  const ev=c.evidence.map(e=>`<div class="ev"><div class="h"><span class="code">${e.code}</span>${esc(e.label)}<span class="p ${e.points<0?"neg":""}">${e.points>0?"+":""}${e.points}</span></div><div class="d">${esc(e.detail)}</div></div>`).join("");
  const pr=c.parcels.map(p=>`<tr><td><b>${esc(p.jibun)}</b><br><span class="muted">${p.pnu}</span></td><td class="n">${fmt(p.area_m2,1)}</td><td class="n">${p.n_meters}${p.other_owner_meters?`<br><span class="muted">타명의 ${p.other_owner_meters}</span>`:""}</td><td>${esc(p.buildings.join(", "))||'<span class="muted">-</span>'}</td></tr>`).join("");
  const mt=c.meters.map(m=>`<tr><td>${esc(m.customer_id)}<br><span class="muted">${esc(m.meter_no)}</span></td><td>${esc(m.jibun)}</td><td>${esc(m.contract_type)}</td><td class="n">${fmt(m.contract_kw,1)}</td><td class="n">${fmt(m.monthly_kwh)}</td></tr>`).join("");
  const pairs=c.pairs.map(e=>`<tr><td><span class="code">${e.type}</span></td><td>${esc(e.a_jibun)} ↔ ${esc(e.b_jibun)}</td><td>${e.type=="T2"?(e.distance_m==0?"경계 맞닿음 0.00m":`간격 ${e.distance_m.toFixed(2)}m`)+(e.shared_len_m?` · 접합 ${e.shared_len_m}m`:""):e.type=="T3"?`${esc(e.building_name||e.building)} (${fmt(e.building_area_m2,0)}㎡)`:"건축물대장 대표↔부속지번"}</td></tr>`).join("");
  const bl=c.buildings.map(b=>`<tr><td>${esc(b.id)}${b.edge?' <span class="badge b높음" style="font-size:10px">다중 필지</span>':""}</td><td>${b.spans.map(s=>`${esc(s.jibun)} ${fmt(s.overlap_m2,0)}㎡ (${Math.round(s.ratio*100)}%)`).join("<br>")}</td></tr>`).join("");
  $("detail").innerHTML=`
   <h2><span class="badge b${c.grade}" style="font-size:13px">${c.grade}</span>${c.id}</h2>
   <div class="score"><b style="color:${GC[c.grade]}">${c.score}</b><span class="muted">/ 100점 · ${esc(c.owner_name)} <span class="code">${esc(c.owner_key)}</span></span></div>
   <div class="bar"><i style="width:${c.score}%;background:${GC[c.grade]}"></i></div>
   <div class="grid4">
    <div class="mini"><div class="k">시군구</div><div class="v">${esc(c.sigungu_list.join(", "))}</div></div>
    <div class="mini"><div class="k">필지 / 계량기</div><div class="v">${c.n_parcels}필지 · ${c.n_meters}대</div></div>
    <div class="mini"><div class="k">월 사용량 합계</div><div class="v">${fmt(c.total_kwh)} kWh</div></div>
    <div class="mini"><div class="k">계약전력 합계</div><div class="v">${fmt(c.total_kw,1)} kW</div></div>
    <div class="mini"><div class="k">부지 면적 합계</div><div class="v">${fmt(c.area_m2,1)} ㎡</div></div>
    <div class="mini"><div class="k">최소 필지 간격</div><div class="v">${c.min_gap_m==null?"-":c.min_gap_m.toFixed(2)+" m"}</div></div>
   </div>
   <h3>탐지 근거 · 점수 산정</h3>${ev}
   <h3>필지 (${c.n_parcels})</h3><table><tr><th>지번 / PNU</th><th>면적㎡</th><th>계량기</th><th>걸친 건물</th></tr>${pr}</table>
   <h3>한전 계약·계량기 (${c.n_meters})</h3><table><tr><th>고객번호 / 계량기</th><th>지번</th><th>계약종별</th><th>kW</th><th>월kWh</th></tr>${mt}</table>
   ${pairs?`<h3>필지 간 연결 근거</h3><table><tr><th>근거</th><th>필지</th><th>내용</th></tr>${pairs}</table>`:""}
   ${bl?`<h3>건물 겹침 (GIS건물통합정보)</h3><table><tr><th>건물ID</th><th>필지별 겹침 면적</th></tr>${bl}</table>`:""}
   <div style="display:flex;gap:6px;margin-top:12px"><button class="btn pri" id="dlOne">이 클러스터 CSV 다운로드</button><button class="btn" id="zoomOne">지도에서 보기</button></div>
   <div class="warn">이 결과는 <b>위약 '의심' 후보</b>입니다. 한전 기본공급약관(계약단위·계약종별 적용 기준) 검토와 현장 확인을 거쳐 최종 판단하세요.${M.demo?"<br><b>예시 데이터 (데모)</b> — 가상 자료로 만든 화면입니다.":""}</div>`;
  $("dlOne").onclick=()=>download(`cluster_${c.id}.csv`,clusterCSV([c]));
  $("zoomOne").onclick=()=>select(c.id,true);
}
function showParcel(p){state.sel=null;renderList();draw();
  $("dph").innerHTML=`필지 정보<span style="margin-left:auto"></span><button class="btn" id="dback">요약으로</button>`;$("dback").onclick=()=>{renderSummary();};
  $("detail").innerHTML=`<h2>${esc(p.j)}</h2><div class="muted">${esc(p.s)} · PNU <span class="code">${p.p}</span> · ${fmt(p.a,1)}㎡</div>
  <h3>한전 계약 (${p.m.length})</h3>${p.m.length?`<table><tr><th>고객번호</th><th>명의자</th><th>계약종별</th><th>월kWh</th></tr>${p.m.map(m=>`<tr><td>${esc(m.c)}</td><td>${esc(m.o)}</td><td>${esc(m.t)}</td><td class="n">${fmt(m.k)}</td></tr>`).join("")}</table>`:'<div class="muted">연결된 계약 없음</div>'}
  <div class="warn">의심 클러스터에 속하지 않은 필지입니다${p.c?" (현재 필터에서 숨김)":""}.</div>`;}
function renderSummary(){state.sel=null;$("dph").innerHTML="요약 · 판정 기준";
  const w=M.weights,t=S.tag_counts;
  const rows=[["T1",`${w.T1_same_parcel_multi_meter}점 (+${w.T1_extra_meter_each}/추가 계량기, 최대 ${w.T1_cap})`],["T2",`${w.T2_adjacent_parcel}점`],["T3",`${w.T3_building_span}점`],["T4",`${w.T4_related_jibun}점`],["T5",`${w.T5_split_lot}점`],["T6",`${w.T6_contract_mix}점`]];
  const un=D.unmatched.map(u=>`<tr><td class="n">${u.row}</td><td>${esc(u.c)}</td><td>${esc(u.addr)||'<span class="muted">-</span>'}</td><td>${esc(u.why)}</td></tr>`).join("");
  const inp=Object.entries(M.inputs).map(([k,v])=>`<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("");
  $("detail").innerHTML=`<div class="muted" style="line-height:1.6">왼쪽 목록이나 지도에서 클러스터를 클릭하면 필지·계량기·거리·건물 겹침 근거가 표시됩니다.</div>
  <h3>위약 판정 점수표</h3><table><tr><th>근거</th><th>내용</th><th>배점</th><th>탐지</th></tr>${rows.map(r=>`<tr><td><span class="code">${r[0]}</span></td><td>${esc(M.tags[r[0]])}<br><span class="muted">${esc(M.tagHints[r[0]])}</span></td><td>${r[1]}</td><td class="n">${t[r[0]]||0}</td></tr>`).join("")}
  <tr><td><span class="code">N</span></td><td>명의자명만으로 연결(해시 없음)</td><td>-${w.name_only_penalty}점</td><td></td></tr></table>
  <div class="muted" style="margin-top:6px">등급: 높음 ≥ ${M.grades.high}점, 중간 ≥ ${M.grades.medium}점, 그 외 낮음 · 건물 걸침 인정: 겹침 ≥ ${M.bov.min_area_m2}㎡ 및 건물면적의 ${Math.round(M.bov.min_ratio_of_building*100)}% 이상</div>
  <h3>미연결 한전 계약 (${D.unmatched.length})</h3>${un?`<table><tr><th>행</th><th>고객번호</th><th>주소</th><th>사유</th></tr>${un}</table>`:'<div class="muted">없음</div>'}
  <h3>입력 데이터</h3><table>${inp}</table>
  ${M.display_note?`<div class="warn">${esc(M.display_note)}</div>`:""}
  ${M.demo?'<div class="warn"><b>예시 데이터 (데모)</b> — 필지 경계·건물·명의자·사용량은 모두 가상입니다. 실제 분석은 README의 공공데이터와 한전 CSV를 넣어 실행하세요.</div>':""}`;}

/* ---------- CSV ---------- */
function csvRow(a){return a.map(v=>{v=v==null?"":String(v);return /[",\n]/.test(v)?`"${v.replace(/"/g,'""')}"`:v;}).join(",");}
function clusterCSV(list){const h=["cluster_id","위험점수","위험등급","시군구","명의자(마스킹)","PNU","지번주소","면적_㎡","고객번호","계량기번호","계약종별","계약전력_kW","월사용량_kWh","근거태그","근거상세","데이터구분"];
  const out=[csvRow(h)];list.forEach(c=>c.parcels.forEach(p=>{const ms=c.meters.filter(m=>m.pnu==p.pnu);out.push(csvRow([c.id,c.score,c.grade,p.sigungu,c.owner_name,p.pnu,p.address,p.area_m2,ms.map(m=>m.customer_id).join(" "),ms.map(m=>m.meter_no).join(" "),ms.map(m=>m.contract_type).join(" / "),ms.map(m=>m.contract_kw).join(" / "),ms.map(m=>m.monthly_kwh).join(" / "),c.evidence.map(e=>`${e.code}(${e.points>0?"+":""}${e.points})`).join(" "),c.evidence.map(e=>`[${e.code}] ${e.detail}`).join(" | "),M.label]));}));
  return "\ufeff"+out.join("\r\n");}
function download(name,text){const b=new Blob([text],{type:"text/csv;charset=utf-8"});const a=document.createElement("a");a.href=URL.createObjectURL(b);a.download=name;document.body.appendChild(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove();},500);}
$("dlAll").onclick=()=>download("suspect_clusters_all.csv",clusterCSV(D.clusters));
$("dlFil").onclick=()=>download("suspect_clusters_filtered.csv",clusterCSV(filtered()));

/* ---------- init ---------- */
$("mapnote").textContent=`표시 필지 ${fmt(M.display_parcels)}개 · 좌표계 EPSG:5179(UTM-K)`+(M.demo?" · 예시 데이터 (데모)":"");
renderList();renderSummary();
window.addEventListener("resize",resize);resize();fit(ALLBB,90);
window.__auditReady=true;
</script>
</body>
</html>
"""
