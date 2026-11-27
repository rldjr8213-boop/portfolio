@echo off
chcp 65001 > nul
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" ( echo 먼저 run.bat 을 한 번 실행해 설치를 마치세요. & pause & exit /b 1 )
".venv\Scripts\python.exe" -m pytest -q tests
".venv\Scripts\python.exe" scripts\run_eval.py
echo 결과: docs\TEST_RESULTS.md
pause
