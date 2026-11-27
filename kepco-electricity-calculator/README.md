# 한전ON 일치 전기요금·결상 계산기

KEPCO ON–aligned electricity bill and phase-loss (결상) calculator — a single HTML file, no server required.

한전ON 요금 체계를 반영한 전기요금·결상 계산기입니다. 브라우저에서 HTML 파일만 열면 바로 사용할 수 있습니다.

## 사용 방법

1. `전기요금계산기_한전ON일치.html`을 브라우저로 엽니다.
2. 계약종별·전압·사용 기간을 고르거나, 엑셀 사용량 파일을 올립니다.
3. 일반 요금과 결상(한 상이 빠진 사용) 추정을 함께 확인할 수 있습니다.

## Features

- 주택용·일반용 등 계약종별, 전압, 기간별 한전 요금 테이블
- 엑셀 사용량 업로드 (개인정보 칸은 읽지 않고 숫자 열만 사용)
- 결상 구간 추정과 누락 사용량 산정
- 연간·월별 요금 비교 카드, 인쇄용 레이아웃

## Stack

Vanilla HTML + JavaScript (단일 파일)
