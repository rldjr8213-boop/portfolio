@echo off
chcp 65001 > nul
setlocal
cd /d "%~dp0"
title 제주 창업 데이터 내비
echo ============================================
echo   제주 창업 데이터 내비 (오프라인 실행)
echo ============================================

REM 1) 파이썬 확인
where python > nul 2>&1
if errorlevel 1 (
  echo [오류] Python 이 없습니다. https://www.python.org 에서 Python 3.11 또는 3.12 64bit 를 설치하고
  echo        설치 화면에서 "Add python.exe to PATH" 를 꼭 체크한 뒤 다시 실행하세요.
  pause & exit /b 1
)

REM 2) 가상환경 + 라이브러리 (최초 1회)
if not exist ".venv\Scripts\python.exe" (
  echo [1/3] 가상환경 만드는 중...
  python -m venv .venv || (echo [오류] 가상환경 생성 실패 & pause & exit /b 1)
  if exist "wheels\" (
    echo [2/3] 오프라인 설치 파일(wheels 폴더)로 라이브러리 설치 중...
    ".venv\Scripts\python.exe" -m pip install --no-index --find-links wheels -r requirements.txt || (echo [오류] 설치 실패 & pause & exit /b 1)
  ) else (
    echo [2/3] 인터넷으로 라이브러리 설치 중... (수 분 소요)
    ".venv\Scripts\python.exe" -m pip install -r requirements.txt || (echo [오류] 설치 실패. 인터넷 연결 또는 wheels 폴더를 확인하세요. & pause & exit /b 1)
  )
)

REM 3) 분석용 데이터 확인 (동봉 parquet 이 없으면 원본에서 생성)
if not exist "data\processed\sales746.parquet" (
  echo [3/3] 분석용 데이터 생성 중... (data\raw 의 원본 CSV 필요)
  ".venv\Scripts\python.exe" -m jeju_agent.data_prep || (pause & exit /b 1)
)

echo.
echo 브라우저가 자동으로 열립니다. 열리지 않으면 주소창에 http://localhost:8501 을 입력하세요.
echo 종료하려면 이 창을 닫으세요.
".venv\Scripts\python.exe" -m streamlit run app_streamlit.py --server.address localhost --server.port 8501 --server.headless false --browser.gatherUsageStats false
pause
