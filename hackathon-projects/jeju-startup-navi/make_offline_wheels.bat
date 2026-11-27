@echo off
chcp 65001 > nul
cd /d "%~dp0"
REM 인터넷 되는 PC(센터 PC와 같은 Windows·Python 버전)에서 실행 → 생성된 wheels 폴더째 센터 PC로 복사하면 오프라인 설치 가능
python -m pip download -r requirements.txt -d wheels
echo wheels 폴더가 만들어졌습니다. 프로그램 폴더와 함께 복사하세요.
pause
