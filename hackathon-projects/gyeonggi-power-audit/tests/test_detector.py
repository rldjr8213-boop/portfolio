"""경기도 전기 위약 탐지 시스템 테스트 (unittest — pytest로도 실행 가능).

실행:  python3 -m unittest -v tests.test_detector     또는     python3 -m pytest -q tests
"""
import csv
import json
import os
import random
import shutil
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)

import shapefile  # noqa: E402
from pyproj import CRS  # noqa: E402
from shapely.geometry import box  # noqa: E402
from shapely.geometry.polygon import orient  # noqa: E402

from src import pnu as P  # noqa: E402
from src.connectors import (KepcoRow, Parcel, features_to_buildings, features_to_parcels, load_kepco_csv,  # noqa: E402
                            load_related_csv, load_vector, make_crs, reproject)
from src.detector import load_scoring, run_detection  # noqa: E402
from src.sample_data import AREAS, generate, pnu_of  # noqa: E402

SAMPLE = generate()  # 예시 데이터 (데모) 생성


def demo_inputs(parcel_path=None):
    feats, info = load_vector(parcel_path or SAMPLE["parcels_shp"])
    parcels, _ = features_to_parcels(feats, info.pnu_field)
    bf, _ = load_vector(SAMPLE["buildings_geojson"], kind="building")
    buildings = features_to_buildings(bf)
    related = load_related_csv(SAMPLE["related_csv"])
    kepco, _ = load_kepco_csv(SAMPLE["kepco_csv"])
    return parcels, buildings, related, kepco


def cluster_with(res, area, *jibuns):
    want = {pnu_of(area, j) for j in jibuns}
    for c in res.clusters:
        if want <= set(c["pnus"]):
            return c
    return None


class TestPNU(unittest.TestCase):
    def test_parse_and_build(self):
        p = P.parse_pnu("4159125324101200001")
        self.assertEqual((p.legal_code, p.land_type, p.bonbun, p.bubun), ("4159125324", "1", 120, 1))
        self.assertEqual(p.jibun, "120-1")
        self.assertEqual(p.parent_key, "415912532410120")
        self.assertEqual(P.build_pnu("4111514100", 1035, 7), "4111514100110350007")
        self.assertEqual(P.build_pnu("4159125324", 12, 3, mountain=True), "4159125324200120003")
        self.assertEqual(P.parse_pnu("4159125324200120003").jibun, "산 12-3")

    def test_normalize_variants(self):
        self.assertEqual(P.normalize_pnu(" 4111514100-1-1035-0007 "), "4111514100110350007")
        self.assertEqual(P.normalize_pnu("4111514100110350007.0"), "4111514100110350007")
        self.assertIsNone(P.normalize_pnu("4.11151E+18"))     # 엑셀 지수표기 = 정밀도 손실 → 거부
        self.assertIsNone(P.normalize_pnu("4111514100310350007"))  # 대장구분 3 없음
        self.assertIsNone(P.normalize_pnu("12345"))

    def test_address_parser(self):
        cases = {
            "경기도 수원시 팔달구 인계동 1035-7": "4111514100110350007",
            "화성시 향남읍 상신리 120-1": "4159125324101200001",            # 일반구 신설 전 표기 → 현행 코드
            "경기 화성시 만세구 향남읍 상신리 산 12-3": "4159125324200120003",
            "용인시 처인구 포곡읍 둔전리 312번지": "4146125023103120000",
            "수원시 팔달구 인계동 1035번지 7호 (주택)": "4111514100110350007",
            "경기도 부천시 원미구 중동 1": "4119210800100010000",
        }
        for addr, want in cases.items():
            got, msg = P.parse_address_to_pnu(addr)
            self.assertEqual(got, want, f"{addr}: {msg}")

    def test_address_parser_failures(self):
        self.assertIsNone(P.parse_address_to_pnu("중동 12")[0])            # 여러 시군구에 존재 → 모호
        self.assertIn("도로명", P.parse_address_to_pnu("경기도 수원시 팔달구 효원로 307번길 20")[1])
        self.assertIsNone(P.parse_address_to_pnu("서울특별시 강남구 역삼동 1")[0])  # 경기도 외

    def test_jibun_text_and_legacy_code(self):
        self.assertEqual(P.parse_jibun_text("120-1대"), (False, 120, 1))
        self.assertEqual(P.parse_jibun_text("산 15-2임"), (True, 15, 2))
        self.assertEqual(P.modernize_pnu("4159025924101200001"), "4159125324101200001")  # 폐지 코드 → 현행
        self.assertEqual(P.sigungu_name("4159125324101200001"), "화성시 만세구")
        self.assertGreater(len(P.GYEONGGI_SIGUNGU), 50)


class TestLoaders(unittest.TestCase):
    def test_shp_cp949_with_prj(self):
        feats, info = load_vector(SAMPLE["parcels_shp"])
        self.assertEqual(info.encoding, "cp949")
        self.assertEqual(info.source_crs, "EPSG:5186")
        self.assertEqual(info.pnu_field, "PNU")
        addr = {f.props["PNU"]: f.props["ADDR"] for f in feats}
        self.assertEqual(addr[pnu_of("S", "1035-7")], "수원시 팔달구 인계동 1035-7")
        # 분석 좌표계 EPSG:5179 (UTM-K) 범위
        x, y = feats[0].geom.centroid.coords[0]
        self.assertTrue(900_000 < x < 1_100_000 and 1_850_000 < y < 2_050_000, (x, y))

    def test_geojson_matches_shp(self):
        a, _ = load_vector(SAMPLE["parcels_shp"])
        b, info = load_vector(SAMPLE["parcels_geojson"])
        self.assertEqual(info.source_crs, "EPSG:4326")
        pa, _ = features_to_parcels(a, "PNU")
        pb, _ = features_to_parcels(b, "pnu")
        gb = {p.pnu: p.geom for p in pb}
        for p in pa:
            self.assertAlmostEqual(p.geom.area, gb[p.pnu].area, delta=0.05)
            self.assertLess(p.geom.centroid.distance(gb[p.pnu].centroid), 0.02)

    def test_shp_5174_utf8_and_no_prj_guess(self):
        tmp = tempfile.mkdtemp()
        try:
            feats, _ = load_vector(SAMPLE["parcels_shp"])
            src = {f.props["PNU"]: f.geom for f in feats}
            c5179 = make_crs(5179)
            for name, epsg, enc, prj in (("bessel_utf8", 5174, "utf-8", True), ("noprj_5186", 5186, "cp949", False)):
                path = os.path.join(tmp, name)
                w = shapefile.Writer(path, shapeType=shapefile.POLYGON, encoding=enc)
                w.field("pnu", "C", 19)
                w.field("지번", "C", 20)
                for pnu, g in src.items():
                    gg = reproject(g, c5179, make_crs(epsg))
                    w.poly([list(map(list, orient(gg, sign=-1.0).exterior.coords))])
                    w.record(pnu, P.parse_pnu(pnu).jibun)
                w.close()
                if prj:
                    with open(path + ".prj", "w") as f:
                        f.write(CRS.from_epsg(epsg).to_wkt("WKT1_ESRI"))
                if enc == "utf-8":
                    with open(path + ".cpg", "w") as f:
                        f.write("UTF-8")
                got, info = load_vector(path + ".shp")
                self.assertEqual(info.encoding, "cp949" if enc == "cp949" else "utf-8")
                self.assertIn(str(epsg), info.source_crs)
                for f in got:
                    self.assertLess(f.geom.centroid.distance(src[f.props["pnu"]].centroid), 0.05, name)
        finally:
            shutil.rmtree(tmp)

    def test_kepco_csv(self):
        rows, warns = load_kepco_csv(SAMPLE["kepco_csv"])
        self.assertEqual(warns, [])
        by = {r.customer_id: r for r in rows}
        self.assertEqual(by["DEMO-0001"].pnu, pnu_of("H", "120-1"))      # 화성시 구 신설 전 주소 → PNU
        self.assertEqual(by["DEMO-0001"].pnu_status, "지번주소 변환")
        self.assertEqual(by["DEMO-0103"].pnu, pnu_of("S", "1035-7"))     # '1035번지 7호'
        self.assertIsNone(by["DEMO-0901"].pnu)
        self.assertIn("도로명", by["DEMO-0901"].pnu_status)
        self.assertTrue(all("예시 데이터 (데모)" in r.note for r in rows))

    def test_kepco_missing_columns(self):
        tmp = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="utf-8")
        tmp.write("고객번호,계약종별\nX1,주택용\n")
        tmp.close()
        with self.assertRaises(ValueError):
            load_kepco_csv(tmp.name)
        os.unlink(tmp.name)

    def test_related_csv_raw_api_format_cp949(self):
        tmp = tempfile.NamedTemporaryFile("w", suffix=".csv", delete=False, encoding="cp949", newline="")
        w = csv.writer(tmp)
        w.writerow(["sigunguCd", "bjdongCd", "platGbCd", "bun", "ji", "atchSigunguCd", "atchBjdongCd", "atchPlatGbCd",
                    "atchBun", "atchJi", "비고"])
        w.writerow(["41461", "25023", "0", "0312", "0000", "41461", "25023", "0", "0313", "0000", "부속"])
        w.writerow(["41461", "25023", "0", "0312", "0000", "41461", "25023", "1", "0007", "0001", "산"])
        tmp.close()
        pairs = load_related_csv(tmp.name)
        os.unlink(tmp.name)
        self.assertIn((pnu_of("Y", "312"), pnu_of("Y", "313")), pairs)
        self.assertIn((pnu_of("Y", "312"), "4146125023200070001"), pairs)


class TestDetector(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.inputs = demo_inputs()
        cls.res = run_detection(*cls.inputs, tolerance_m=1.0)

    def test_case1_factory_split_lots_high(self):
        c = cluster_with(self.res, "H", "120-1", "120-2", "120-3")
        self.assertIsNotNone(c)
        self.assertEqual(c["grade"], "높음")
        self.assertEqual(set(c["tags"]), {"T2", "T3", "T5", "T6"})
        self.assertEqual(c["n_parcels"], 3)
        self.assertEqual(c["min_gap_m"], 0.0)
        self.assertTrue(any(b["id"] == "DEMO-B-H01" and len(b["spans"]) == 3 for b in c["buildings"]))
        self.assertIn("농사용", c["contract_classes"])

    def test_case2_multi_meter_high(self):
        c = cluster_with(self.res, "S", "1035-7")
        self.assertEqual(c["grade"], "높음")
        self.assertIn("T1", c["tags"])
        self.assertIn("T6", c["tags"])
        self.assertEqual(c["n_meters"], 3)
        self.assertEqual(c["n_parcels"], 1)

    def test_case3_sliver_gap_and_related_medium(self):
        c = cluster_with(self.res, "Y", "312", "313")
        self.assertEqual(c["grade"], "중간")
        self.assertEqual(set(c["tags"]), {"T2", "T4"})
        self.assertAlmostEqual(c["min_gap_m"], 0.6, delta=0.02)

    def test_reference_low(self):
        c = cluster_with(self.res, "Y", "330", "331")
        self.assertEqual(c["grade"], "낮음")

    def test_case4_and_negative_controls_not_flagged(self):
        flagged = set(self.res.cluster_of_pnu)
        for area, j in [("S", "1036-1"), ("S", "1036-2"),      # Case4: 경계·건물 공유, 명의 다름
                        ("S", "1035-5"),                        # 동일 지번 타명의 2계량
                        ("S", "1035-8"), ("S", "1035-9"),       # 연접 타명의
                        ("H", "132-1"), ("H", "132-2"),         # 분할필지 타명의
                        ("H", "133"),                           # 도로 8m 건너 동일 명의
                        ("Y", "340"),                           # 원거리 동일 명의
                        ("Y", "314"), ("Y", "332")]:            # 부속지번이지만 명의 다름
            self.assertNotIn(pnu_of(area, j), flagged, f"오탐: {j}")
        self.assertEqual(len(self.res.clusters), 4)

    def test_tolerance_controls_sliver_detection(self):
        res = run_detection(*self.inputs, tolerance_m=0.5)
        c = cluster_with(res, "Y", "312", "313")
        self.assertEqual(set(c["tags"]), {"T4"})       # 0.6m 간격은 0.5m 기준에서 연접 아님, 부속지번으로만 연결
        self.assertEqual(c["grade"], "낮음")
        res2 = run_detection(self.inputs[0], self.inputs[1], [], self.inputs[3], tolerance_m=0.5)
        self.assertIsNone(cluster_with(res2, "Y", "312", "313"))

    def test_building_overlap_threshold(self):
        cfg = load_scoring()
        cfg["building_overlap"]["min_ratio_of_building"] = 0.5   # 건물의 50% 이상 겹쳐야 인정 → 3필지 걸침 소멸
        res = run_detection(*self.inputs, tolerance_m=1.0, scoring=cfg)
        c = cluster_with(res, "H", "120-1", "120-2", "120-3")
        self.assertNotIn("T3", c["tags"])

    def test_name_only_fallback_penalty(self):
        parcels, buildings, related, kepco = self.inputs
        stripped = [KepcoRow(**{**r.__dict__, "owner_id_hash": ""}) for r in kepco]
        res = run_detection(parcels, buildings, related, stripped, tolerance_m=1.0)
        c = cluster_with(res, "H", "120-1", "120-2", "120-3")
        self.assertTrue(c["name_only"])
        self.assertEqual(c["score"], 70)  # 80 - 10
        self.assertEqual(c["owner_name"], "가***밀(주)")

    def test_owner_masking(self):
        c = cluster_with(self.res, "S", "1035-7")
        self.assertNotIn("한예시", json.dumps(c, ensure_ascii=False))
        res = run_detection(*self.inputs, tolerance_m=1.0, mask_owner=False)
        self.assertEqual(cluster_with(res, "S", "1035-7")["owner_name"], "한예시")

    def test_unmatched_reported(self):
        ids = {r.customer_id for r, _ in self.res.kepco_unmatched}
        self.assertEqual(ids, {"DEMO-0901", "DEMO-0902"})

    def test_scalability_strtree(self):
        """6만 필지 격자(경기도 1개 시 규모의 일부)에서 STRtree 인접 탐지가 수 초 안에 끝나는지."""
        rnd = random.Random(7)
        parcels, kepco = [], []
        legal = AREAS["S"]["legal"]
        n = 0
        for i in range(250):
            for j in range(240):
                n += 1
                pnu = P.build_pnu(legal, 1 + n // 9000, n % 9000 + 1)
                parcels.append(Parcel(pnu, "", "수원시 팔달구", box(i * 20, j * 20, i * 20 + 20, j * 20 + 20)))
                if rnd.random() < 0.5:
                    o = f"O{rnd.randrange(20000)}"
                    kepco.append(KepcoRow(f"C{n}", o, o, "", "", pnu, "주택용", 3, 250, "", "", "PNU", n))
        t = time.time()
        res = run_detection(parcels, [], [], kepco, tolerance_m=1.0)
        dt = time.time() - t
        self.assertEqual(res.stats["parcels_total"], 60000)
        self.assertLess(dt, 60, f"too slow: {dt:.1f}s")
        print(f"\n  [scalability] 60,000 필지 / {len(kepco):,} 계약 → {dt:.2f}s, 클러스터 {len(res.clusters)}")


class TestFetchersMocked(unittest.TestCase):
    """네트워크 없이 브이월드 WFS·건축물대장 API 응답 파싱/타일링/캐시 로직 검증 (실제 호출 아님)."""

    def setUp(self):
        from src import connectors as C
        self.C = C
        self._orig = C._http_get
        self.calls = []

    def tearDown(self):
        self.C._http_get = self._orig

    def test_vworld_wfs_tiling_dedupe(self):
        feat = {"type": "Feature", "id": "lp.1", "properties": {"pnu": pnu_of("Y", "312")},
                "geometry": {"type": "Polygon", "coordinates": [[[127.23, 37.27], [127.231, 37.27], [127.231, 37.271], [127.23, 37.27]]]}}

        def fake(url, headers=None, **kw):
            self.calls.append(url)
            self.assertIn("TYPENAME=lp_pa_cbnd_bubun", url)
            self.assertIn("KEY=TESTKEY", url)
            return json.dumps({"type": "FeatureCollection", "features": [feat]}).encode()
        self.C._http_get = fake
        out = os.path.join(tempfile.mkdtemp(), "v.geojson")
        fc = self.C.fetch_vworld_wfs((127.0, 37.0, 127.01, 37.01), "parcel", api_key="TESTKEY", out_path=out,
                                     tile_deg=0.005, sleep_s=0, log=lambda s: None)
        self.assertEqual(len(self.calls), 4)          # 2x2 타일
        self.assertEqual(len(fc["features"]), 1)      # 중복 제거
        feats, info = load_vector(out)
        self.assertEqual(info.source_crs, "EPSG:4326")

    def test_related_jibun_api_and_cache(self):
        item = {"sigunguCd": "41461", "bjdongCd": "25023", "platGbCd": "0", "bun": "0312", "ji": "0000",
                "atchSigunguCd": "41461", "atchBjdongCd": "25023", "atchPlatGbCd": "0", "atchBun": "0313",
                "atchJi": "0000", "mgmBldrgstPk": "PK1"}

        def fake(url, headers=None, **kw):
            self.calls.append(url)
            self.assertIn("getBrAtchJibunInfo", url)
            return json.dumps({"response": {"body": {"items": {"item": item}, "totalCount": 1}}}).encode()
        self.C._http_get = fake
        cache = os.path.join(tempfile.mkdtemp(), "rel.csv")
        rows = self.C.fetch_related_jibun([pnu_of("Y", "312")], api_key="K", cache_csv=cache, sleep_s=0, log=lambda s: None)
        self.assertEqual(rows, [(pnu_of("Y", "312"), pnu_of("Y", "313"), "PK1")])
        self.assertIn("platGbCd=0", self.calls[0])
        self.assertIn("bun=0312", self.calls[0])
        n = len(self.calls)
        rows2 = self.C.fetch_related_jibun([pnu_of("Y", "312")], api_key="K", cache_csv=cache, sleep_s=0, log=lambda s: None)
        self.assertEqual(len(self.calls), n)          # 캐시 → 재호출 없음
        self.assertEqual(rows2, rows)


class TestCLI(unittest.TestCase):
    def test_demo_end_to_end(self):
        out = tempfile.mkdtemp()
        try:
            r = subprocess.run([sys.executable, os.path.join(ROOT, "run_audit.py"), "--demo", "--out", out],
                               capture_output=True, text=True, timeout=120)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn("예시 데이터 (데모)", r.stdout)
            for f in ("suspect_clusters.csv", "suspect_parcels.csv", "suspect_clusters.json", "unmatched_kepco.csv",
                      "audit_report.html"):
                self.assertTrue(os.path.exists(os.path.join(out, f)), f)
            raw = open(os.path.join(out, "suspect_clusters.csv"), "rb").read()
            self.assertTrue(raw.startswith(b"\xef\xbb\xbf"))  # 엑셀용 UTF-8 BOM
            rows = list(csv.DictReader(open(os.path.join(out, "suspect_clusters.csv"), encoding="utf-8-sig")))
            self.assertEqual([r["위험등급"] for r in rows], ["높음", "높음", "중간", "낮음"])
            self.assertTrue(all(r["데이터구분"] == "예시 데이터 (데모)" for r in rows))
            js = json.load(open(os.path.join(out, "suspect_clusters.json"), encoding="utf-8"))
            self.assertTrue(js["demo"])
            html = open(os.path.join(out, "audit_report.html"), encoding="utf-8").read()
            self.assertIn("예시 데이터 (데모)", html)
            for bad in ("http://", "https://", "<link ", "@import", "src=\""):
                self.assertNotIn(bad, html, f"오프라인 위반: {bad}")
        finally:
            shutil.rmtree(out)

    def test_real_mode_flags(self):
        out = tempfile.mkdtemp()
        try:
            r = subprocess.run([sys.executable, os.path.join(ROOT, "run_audit.py"),
                                "--parcels", SAMPLE["parcels_geojson"], "--buildings", SAMPLE["buildings_geojson"],
                                "--related", SAMPLE["related_csv"], "--kepco", SAMPLE["kepco_csv"],
                                "--tolerance-m", "1.0", "--linked-only", "--out", out],
                               capture_output=True, text=True, timeout=120)
            self.assertEqual(r.returncode, 0, r.stderr)
            js = json.load(open(os.path.join(out, "suspect_clusters.json"), encoding="utf-8"))
            self.assertFalse(js["demo"])
            self.assertEqual([c["grade"] for c in js["clusters"]], ["높음", "높음", "중간", "낮음"])
        finally:
            shutil.rmtree(out)

    def test_cli_requires_inputs(self):
        r = subprocess.run([sys.executable, os.path.join(ROOT, "run_audit.py"), "--out", tempfile.mkdtemp()],
                           capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn("--kepco", r.stderr)


if __name__ == "__main__":
    unittest.main(verbosity=2)
