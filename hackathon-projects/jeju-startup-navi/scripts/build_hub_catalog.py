"""제주데이터허브 공개 메타데이터(로그인 불필요한 /api/data/view?id=N 응답)로 로컬 검색 카탈로그를 만든다.
- 데이터 '내용'은 받지 않고, 제목·설명·기간·분류·제공형태·컬럼명(헤더)만 저장한다.
- 사용: python scripts/build_hub_catalog.py [--from-cache DIR] [--max-id 1400]
"""
import json, sys, time, argparse
from pathlib import Path
import urllib.request

OUT = Path(__file__).resolve().parent.parent / "data" / "catalog" / "hub_catalog.json"


def slim(d):
    cols = []
    if d.get("csvData"):
        cols = [str(c).replace("\ufeff", "") for c in d["csvData"][0]]
    return {
        "id": d["id"], "title": (d.get("title") or "").strip(), "desc": (d.get("description") or "").strip()[:400],
        "start": d.get("startDate"), "end": d.get("endDate"), "category": d.get("categoryName"), "owner": d.get("owner"),
        "tag": d.get("tag"), "login_required": bool(d.get("authYn")),
        "types": [t for t, k in (("File", "dataFile"), ("API", "dataApi"), ("Link", "dataLink")) if d.get(k)],
        "columns": cols[:30], "url": f"https://www.jejudatahub.net/data/view/data/{d['id']}",
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--from-cache")
    ap.add_argument("--max-id", type=int, default=1400)
    a = ap.parse_args()
    items = []
    if a.from_cache:
        for f in Path(a.from_cache).glob("*.json"):
            try:
                d = json.loads(f.read_text(encoding="utf-8"))
            except Exception:
                continue
            if isinstance(d, dict) and d.get("title"):
                items.append(slim(d))
    else:
        for i in range(1, a.max_id + 1):
            try:
                with urllib.request.urlopen(f"https://jejudatahub.net/api/data/view?id={i}", timeout=15) as r:
                    d = json.loads(r.read().decode("utf-8"))
                if d.get("title"):
                    items.append(slim(d))
            except Exception:
                pass
            time.sleep(0.05)
    items.sort(key=lambda x: x["id"])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps({"source": "jejudatahub.net 공개 메타 API", "built": time.strftime("%Y-%m-%d"), "count": len(items), "items": items},
                              ensure_ascii=False, indent=0), encoding="utf-8")
    print(f"{len(items)}건 → {OUT}")


if __name__ == "__main__":
    main()
