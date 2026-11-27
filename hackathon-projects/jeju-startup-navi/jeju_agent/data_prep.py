"""원본 CSV(data/raw) → 분석용 집계 parquet(data/processed) 생성.

실행: python -m jeju_agent.data_prep
- 원본 데이터는 개인 식별정보가 없는 집계 데이터이며, 상가정보에서는 상호명·주소 등 불필요 컬럼을 제거한다.
- 모든 처리 단계는 결정적(deterministic)이며 같은 입력이면 같은 결과를 낸다.
"""
from __future__ import annotations
import json, hashlib, sys, time
from pathlib import Path
import pandas as pd
from .config import RAW_DIR, PROC_DIR, RAW_PATTERNS
from .mappings import SEGMENTS, INDUSTRIES


# 제주빅데이터센터 보유 카드 데이터(1-07/1-08 '카드 이용 현황(읍면동)', 1-17 '업종별 매장 수')와
# 허브 영문 컬럼 파일을 746(주제1) 표준 컬럼으로 맞추는 매핑. 센터 PC에서 센터 데이터를 data/raw 에 넣으면 같은 도구로 분석된다.
CENTER_CARD_MAP = {"base_year_month": "년월", "city": "시도명", "area_type": "지역구분", "bjd": "읍면동명", "emd": "읍면동명",
                   "biz_cd": "업종코드", "biz_nm": "업종명", "user_type": "이용자 구분", "tour_type": "관광구분",
                   "age": "연령대", "age_group": "연령대", "sex": "성별", "gender": "성별",
                   "user_cnt": "이용자수", "user_count": "이용자수", "use_cnt": "이용건수", "usage_count": "이용건수",
                   "use_amt": "이용금액", "usage_cost": "이용금액", "store_cnt": "매장수"}


def _header(path: Path) -> list[str]:
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            with open(path, encoding=enc) as f:
                return [c.replace("\ufeff", "").strip().strip('"') for c in f.readline().rstrip("\r\n").split(",")]
        except UnicodeDecodeError:
            continue
    return []


def classify(cols: list[str]) -> str | None:
    """파일명이 달라도 컬럼 구성으로 데이터 종류를 판별(허브·포털·센터 파일 공통)."""
    c = set(cols)
    if {"상권업종소분류명", "행정동명"} <= c:
        return "shops"
    if {"base_year_month", "store_cnt", "biz_nm"} <= c and "use_amt" not in c:
        return "center_stores"
    if {"base_year_month", "use_amt"} <= c and ({"bjd"} & c):
        return "746"
    if {"거주인구", "근무인구", "방문인구"} <= c:
        return "748"
    if "총 유동인구" in c and "이용금액" in c:
        return "758"
    if {"년월", "읍면동명", "업종명", "이용자 구분", "이용금액"} <= c:
        return "746"
    if "업종명" in c and "이용금액" in c and "성별" in c and any("연월" in x for x in c) and not ({"읍면동명", "bjd"} & c):
        return "1048"
    if {"base_year_month", "biz_nm", "user_type", "sex"} <= c and ({"use_amount", "use_amt"} & c) and not ({"bjd", "emd", "city"} & c):
        return "1048"
    return None


def find_raw(key: str) -> list[Path]:
    """data/raw(하위 폴더 포함)의 CSV를 파일명 패턴 또는 컬럼 구성으로 찾는다."""
    files, seen = [], set()
    for p in sorted(RAW_DIR.rglob("*.csv")):
        hit = any(pat in p.name for pat in RAW_PATTERNS.get(key, [])) or (
            not any(any(pat in p.name for pat in pats) for pats in RAW_PATTERNS.values()) and classify(_header(p)) == key)
        if hit:
            sig = (p.stat().st_size, sha1_head(p, 1_000_000))  # 같은 파일을 두 번 받아도(예: '(1)' 사본) 한 번만 사용
            if sig not in seen:
                seen.add(sig); files.append(p)
    return files


def normalize_card_columns(d: pd.DataFrame) -> pd.DataFrame:
    """센터/허브 영문 컬럼 → 746 한글 컬럼, 년월 'YYYYMM' → 'YYYY-MM', 마스킹('***')은 결측."""
    d = d.rename(columns={k: v for k, v in CENTER_CARD_MAP.items() if k in d.columns and v not in d.columns})
    if "년월" in d.columns:
        ym = d["년월"].astype(str).str.replace(r"\.0$", "", regex=True).str.replace("-", "").str[:6]
        d["년월"] = ym.str[:4] + "-" + ym.str[4:6]
    return d


def read_csv_any(path: Path, **kw) -> pd.DataFrame:
    for enc in ("utf-8-sig", "cp949", "euc-kr"):
        try:
            return pd.read_csv(path, encoding=enc, low_memory=False, **kw)
        except UnicodeDecodeError:
            continue
    raise ValueError(f"인코딩을 알 수 없음: {path}")


def sha1_head(path: Path, n=4_000_000) -> str:
    h = hashlib.sha1()
    with open(path, "rb") as f:
        h.update(f.read(n))
    return h.hexdigest()[:12]


def build_bjd_map(shops: pd.DataFrame) -> pd.DataFrame:
    """상가정보의 (시군구, 법정동) → 행정동 다수결 매핑. 746의 법정동 단위를 748/상가정보의 행정동 단위로 맞춘다."""
    g = shops.groupby(["시군구명", "법정동명", "행정동명"]).size().reset_index(name="n")
    g["share"] = g["n"] / g.groupby(["시군구명", "법정동명"])["n"].transform("sum")
    top = g.sort_values("n", ascending=False).drop_duplicates(["시군구명", "법정동명"])
    return top.rename(columns={"시군구명": "sigungu", "법정동명": "bjd", "행정동명": "hdong"})[["sigungu", "bjd", "hdong", "share"]]


def prep_shops(files):
    cols = ["상권업종대분류명", "상권업종중분류명", "상권업종소분류명", "표준산업분류명", "시군구명", "행정동명", "법정동명", "경도", "위도"]
    df = pd.concat([read_csv_any(f, usecols=cols, dtype=str) for f in files], ignore_index=True)
    df["경도"] = pd.to_numeric(df["경도"], errors="coerce")
    df["위도"] = pd.to_numeric(df["위도"], errors="coerce")
    return df


def prep_746(files, bjd_map):
    usecols = ["년월", "시도명", "지역구분", "읍면동명", "업종명", "이용자 구분", "연령대", "성별", "이용자수", "이용건수", "이용금액", "매장수"]
    parts = []
    for i, f in enumerate(files):
        d = read_csv_any(f, dtype={"base_year_month": str, "년월": str})
        d.columns = [c.replace("\ufeff", "").strip() for c in d.columns]
        d = normalize_card_columns(d)
        d = d[[c for c in d.columns if c in usecols]]
        for c in usecols:  # 허브 연도별 파일 중 일부(예: 2021)는 이용자수·이용건수 컬럼이 없음 → 결측 처리
            if c not in d.columns:
                d[c] = pd.NA
        d["_src"] = i
        parts.append(d[usecols + ["_src"]])
    df = pd.concat(parts, ignore_index=True)
    # 포털 통합본과 허브 연도별 파일을 함께 넣어도 같은 월이 중복 집계되지 않도록, 월마다 행이 가장 많은 파일 하나만 사용
    # 이용자수 컬럼이 있는 파일(포털 통합본·센터 데이터)을 우선하고, 그다음 행이 많은 파일을 고른다
    stat = df.assign(_hu=df["이용자수"].notna()).groupby(["년월", "_src"]).agg(n=("_hu", "size"), hu=("_hu", "mean")).reset_index()
    best = stat.sort_values(["hu", "n"], ascending=False).drop_duplicates("년월")
    df = df.merge(best[["년월", "_src"]], on=["년월", "_src"]).drop(columns="_src")
    for c in ("이용자수", "이용건수", "이용금액", "매장수"):
        df[c] = pd.to_numeric(df[c], errors="coerce")
    df = df.rename(columns={"시도명": "sigungu", "읍면동명": "bjd", "업종명": "industry", "이용자 구분": "user_type",
                            "이용자수": "users", "이용건수": "txns", "이용금액": "amount", "매장수": "city_stores", "년월": "ym"})
    df["segment"] = df["user_type"].map(SEGMENTS).fillna("기타")
    m = bjd_map.set_index(["sigungu", "bjd"])["hdong"]
    keys = list(zip(df["sigungu"], df["bjd"]))
    df["hdong"] = [m.get(k, k[1]) for k in keys]  # 읍·면은 법정동명=행정동명
    sales = df.groupby(["ym", "sigungu", "hdong", "industry", "segment"], as_index=False)[["users", "txns", "amount"]].sum()
    city = df.groupby(["ym", "sigungu", "industry"], as_index=False)["city_stores"].max()
    df["age"] = pd.to_numeric(df["연령대"], errors="coerce").fillna(-1).astype(int)
    df["year"] = df["ym"].str[:4]
    demo = df[df["segment"].isin(["도민", "내국인 관광객"])].groupby(
        ["year", "hdong", "industry", "segment", "age", "성별"], as_index=False)["amount"].sum().rename(columns={"성별": "gender"})
    bjd_used = df[["sigungu", "bjd", "hdong"]].drop_duplicates()
    return sales, city, demo, bjd_used


def prep_748(files):
    parts = [read_csv_any(f).assign(_src=i) for i, f in enumerate(files)]
    df = pd.concat(parts, ignore_index=True)
    best = df.groupby(["년월", "_src"]).size().reset_index(name="n").sort_values("n", ascending=False).drop_duplicates("년월")
    df = df.merge(best[["년월", "_src"]], on=["년월", "_src"]).drop(columns="_src")
    df = df.rename(columns={"년월": "ym", "시도명": "sigungu", "읍면동명": "hdong", "업종명": "industry", "이용자수": "users",
                            "이용금액": "amount", "거주인구": "pop_res", "근무인구": "pop_work", "방문인구": "pop_visit"})
    flow = df.groupby(["ym", "sigungu", "hdong"], as_index=False)[["pop_res", "pop_work", "pop_visit"]].first()
    sales = df.groupby(["ym", "hdong", "industry"], as_index=False)[["users", "amount"]].sum()
    return flow, sales


def main():
    PROC_DIR.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    manifest = {"created": time.strftime("%Y-%m-%d %H:%M:%S"), "sources": {}}
    shop_files, f746, f748, f1048 = find_raw("shops"), find_raw("746"), find_raw("748"), find_raw("1048")
    if not shop_files or not f746:
        print("[오류] data/raw 에 상가정보 CSV와 746(주제1) CSV가 필요합니다. docs/DATA_SPEC.md 의 다운로드 절차를 확인하세요.")
        sys.exit(1)

    shops = prep_shops(shop_files)
    bjd_map = build_bjd_map(shops)
    shops.drop(columns=["법정동명"]).to_parquet(PROC_DIR / "shops.parquet", index=False)
    bjd_map.to_parquet(PROC_DIR / "bjd_map.parquet", index=False)
    manifest["sources"]["shops"] = {"files": [f.name for f in shop_files], "rows": int(len(shops)), "sha1_head": [sha1_head(f) for f in shop_files]}
    print(f"상가정보: {len(shops):,}행")

    sales, city, demo, bjd_used = prep_746(f746, bjd_map)
    fcs = find_raw("center_stores")
    if fcs:  # 센터 1-17 '업종별 매장 수'(행정시×업종) → 746 매장수와 같은 단위로 추가
        cs = normalize_card_columns(pd.concat([read_csv_any(f, dtype={"base_year_month": str}) for f in fcs], ignore_index=True))
        cs["매장수"] = pd.to_numeric(cs["매장수"], errors="coerce")
        cs = cs.groupby(["년월", "시도명", "업종명"], as_index=False)["매장수"].sum().rename(
            columns={"년월": "ym", "시도명": "sigungu", "업종명": "industry", "매장수": "city_stores"})
        city = pd.concat([city, cs[~cs["ym"].isin(city["ym"])]], ignore_index=True)
        manifest["sources"]["center_stores"] = {"files": [f.name for f in fcs], "rows": int(len(cs))}
        print(f"센터 업종별 매장 수: {len(cs):,}행")
    sales.to_parquet(PROC_DIR / "sales746.parquet", index=False)
    city.to_parquet(PROC_DIR / "city_stores746.parquet", index=False)
    demo.to_parquet(PROC_DIR / "demo746.parquet", index=False)
    bjd_used.to_parquet(PROC_DIR / "bjd_used746.parquet", index=False)
    manifest["sources"]["746"] = {"files": [f.name for f in f746], "rows_agg": int(len(sales)),
                                  "period": [sales["ym"].min(), sales["ym"].max()], "sha1_head": [sha1_head(f) for f in f746]}
    print(f"746 집계: {len(sales):,}행, 기간 {sales['ym'].min()}~{sales['ym'].max()}")

    if f748:
        flow, s748 = prep_748(f748)
        flow.to_parquet(PROC_DIR / "flow748.parquet", index=False)
        s748.to_parquet(PROC_DIR / "sales748.parquet", index=False)
        manifest["sources"]["748"] = {"files": [f.name for f in f748], "period": [flow["ym"].min(), flow["ym"].max()],
                                      "sha1_head": [sha1_head(f) for f in f748]}
        print(f"748 유동인구: {len(flow):,}행")
    f758 = find_raw("758")
    if f758:
        d = pd.concat([read_csv_any(f) for f in f758], ignore_index=True)
        d = d.rename(columns={"년월": "ym", "읍면동명": "hdong", "업종명": "industry", "이용자수": "users", "이용금액": "amount", "총 유동인구": "pop_total"})
        d[["ym", "hdong", "industry", "users", "amount", "pop_total"]].to_parquet(PROC_DIR / "sales758.parquet", index=False)
        manifest["sources"]["758"] = {"files": [f.name for f in f758], "period": [d["ym"].min(), d["ym"].max()], "sha1_head": [sha1_head(f) for f in f758]}
        print(f"758 교차검증용: {len(d):,}행")
    if f1048:
        d = pd.concat([read_csv_any(f, dtype={"base_year_month": str}) for f in f1048], ignore_index=True)
        d.columns = [c.replace("\ufeff", "").strip() for c in d.columns]
        d = d.rename(columns={"use_amount": "use_amt", "user_count": "user_cnt", "use_count": "use_cnt"})
        d = normalize_card_columns(d)
        if "년월" not in d.columns:  # 한글 컬럼판: '연월' 포함 컬럼
            d = d.rename(columns={[c for c in d.columns if "연월" in c][0]: "년월"})
            d = normalize_card_columns(d)
        d["업종명"] = d["업종명"].astype(str).str.replace("?", "", regex=False).str.strip()
        out = pd.DataFrame({"ym": d["년월"], "industry": d["업종명"], "segment": d["이용자 구분"].map(SEGMENTS).fillna("기타"),
                            "gender": d.get("성별"), "users": pd.to_numeric(d.get("이용자수"), errors="coerce"),
                            "amount": pd.to_numeric(d["이용금액"], errors="coerce")})
        out = out.groupby(["ym", "industry", "segment", "gender"], as_index=False, dropna=False)[["users", "amount"]].sum()
        out.to_parquet(PROC_DIR / "card1048.parquet", index=False)
        manifest["sources"]["1048"] = {"files": [f.name for f in f1048], "rows": int(len(d)), "period": [out["ym"].min(), out["ym"].max()],
                                       "sha1_head": [sha1_head(f) for f in f1048]}
        print(f"1048 업종별 카드(제주 전체): {len(d):,}행, 기간 {out['ym'].min()}~{out['ym'].max()}")
    else:
        print("1048(업종별 성별 카드, 2018~2025) 원본 없음 → 해당 도구는 '데이터 없음'으로 안내됩니다.")

    (PROC_DIR / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print(f"완료 ({time.time()-t0:.1f}s) → {PROC_DIR}")


if __name__ == "__main__":
    main()
