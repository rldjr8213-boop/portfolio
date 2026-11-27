"""내려받은 허브/센터 데이터 파일을 data/raw/hub 로 가져오고 종류를 판별한 뒤 분석용 데이터를 다시 만든다.
사용: python scripts/ingest_downloads.py [내려받은 폴더(기본: ~/Downloads)] [--no-prep]
- .zip 은 풀고, .xlsx 는 CSV(utf-8)로 바꿔 저장. 파일 종류는 컬럼 구성으로 자동 판별(746/748/758/1048/상가정보/센터 데이터).
"""
import sys, shutil, zipfile
from pathlib import Path
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")
import pandas as pd
from jeju_agent.config import RAW_DIR
from jeju_agent.data_prep import classify, _header, main as prep_main

args = [a for a in sys.argv[1:] if not a.startswith("--")]
src = Path(args[0]) if args else Path.home() / "Downloads"
dst = RAW_DIR / "hub"; dst.mkdir(parents=True, exist_ok=True)
files = []
for p in sorted(src.iterdir()):
    if p.suffix.lower() == ".zip":
        with zipfile.ZipFile(p) as z:
            for n in z.namelist():
                if n.lower().endswith((".csv", ".xlsx")):
                    name = n.encode("cp437").decode("cp949", "ignore") if not n.isascii() and (z.getinfo(n).flag_bits & 0x800) == 0 else n
                    out = dst / Path(name).name
                    out.write_bytes(z.read(n)); files.append(out)
    elif p.suffix.lower() == ".csv":
        out = dst / p.name; shutil.copy2(p, out); files.append(out)
    elif p.suffix.lower() == ".xlsx" and "데이터목록" not in p.name and "예시데이터" not in p.name:
        out = dst / p.name; shutil.copy2(p, out); files.append(out)
final = []
for f in files:
    if f.suffix.lower() == ".xlsx":
        c = f.with_suffix(".csv")
        pd.read_excel(f).to_csv(c, index=False, encoding="utf-8-sig"); f.unlink(); f = c
    final.append(f)
print(f"가져온 파일 {len(final)}개 → {dst}")
for f in final:
    h = _header(f)
    print(f" - {f.name}: 종류={classify(h) or '미판별'} · 컬럼 {len(h)}개 {h[:8]}")
if "--no-prep" not in sys.argv:
    prep_main()
