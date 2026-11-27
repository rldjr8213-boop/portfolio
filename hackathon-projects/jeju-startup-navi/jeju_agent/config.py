from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROC_DIR = DATA_DIR / "processed"
CATALOG_DIR = DATA_DIR / "catalog"
OUT_DIR = ROOT / "outputs"

# 원본 파일 탐색 패턴(파일명 일부). 사용자가 data/raw 에 넣으면 자동 인식.
RAW_PATTERNS = {
    "746": ["주제1", "dg_746", "hub_746", "카드 이용 현황(읍면동)", "center_card"],          # 예비창업 업종별 카드매출·매장수 매쉬업
    "748": ["주제3", "dg_748", "hub_748"],          # 상권분석 유동인구×카드매출 매쉬업
    "shops": ["상가(상권)정보_제주", "상가(상권) 정보", "hub_793"],  # 상가(상권)정보 (소진공 / 허브 793)
    "758": ["주제8", "dg_758", "hub_758"],          # 유동인구 대비 지역별 인기 업종 매쉬업 (교차검증용)
    "1048": ["업종별성별카드이용정보", "hub_1048"],   # 업종별 성별 카드 이용 정보 (허브 로그인 필요)
}

SMALL_SAMPLE_USERS = 30   # 이용자수 이 값 미만 셀은 '표본 적음' 경고
