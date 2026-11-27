@echo off
chcp 65001 > nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" ( echo 먼저 run.bat 을 한 번 실행해 설치를 마치세요. & pause & exit /b 1 )
echo data\raw 폴더의 원본 CSV 로 분석용 데이터(data\processed)를 다시 만듭니다.
".venv\Scripts\python.exe" -m jeju_agent.data_prep
pause
