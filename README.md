# WO_OK Portfolio

개인 개발자 **WO_OK** (`@rldjr8213-boop`)의 웹앱 · 브라우저 확장 · 해커톤 프로젝트 모음입니다.

A public portfolio of web apps, browser extensions, and hackathon projects by **WO_OK**.

---

## Projects / 프로젝트

| 프로젝트 | 설명 | 스택 |
|---|---|---|
| [요즘은 (yojeumeun-web)](./yojeumeun-web) | 세대별 트렌드·유행어·음식 모바일 웹앱 | Flutter Web, JSON content pipeline |
| [한전ON 일치 전기요금·결상 계산기](./kepco-electricity-calculator) | 한전ON 요금과 맞춘 단일 HTML 전기요금·결상 계산기 | Vanilla HTML/JS |
| [리디렉션 가드](./browser-extensions/redirect-guard) | 제휴 리다이렉트·팝언더·자동 이동을 막는 확장 | MV3, JS |
| [해 따라 다크모드](./browser-extensions/sun-dark) | 일출·일몰에 맞춰 페이지를 어둡게 | MV3, CSS/JS |
| [세로영상 꽉채우기](./browser-extensions/vfill) | 세로 영상 레터박스 제거·화질 개선·백그라운드 재생 | MV3, JS |
| [세로 꽉 차게](./browser-extensions/portrait-fit) | 세로 영상·이미지를 화면 높이에 맞게 | MV3, JS |
| [바로번역](./browser-extensions/translator) | 선택/페이지/이미지 OCR 한국어 번역 | MV3, Tesseract.js |
| [나르미 공정조달 수사대](./hackathon-projects/narmi-procurement-detective) | 조달청 AI 게임 공모전 — 방탈출·추리 교육게임 | HTML/CSS/JS |
| [달이의 혁신제품 수요매칭 디펜스](./hackathon-projects/dali-demand-matching-defense) | 조달청 AI 게임 공모전 — 수요매칭 디펜스 | 단일 HTML 게임 |
| [제주 창업 데이터 내비](./hackathon-projects/jeju-startup-navi) | 질문 한 줄로 제주 공공데이터를 찾아 검증된 숫자만 답하는 에이전트 | Python, Streamlit |
| [경기도 전기 위약 탐지](./hackathon-projects/gyeonggi-power-audit) | 인접 필지·동일 명의 전기 위약 의심 후보 탐지 (데모 데이터) | Python |
| [서울 나이트 릴레이](./hackathon-projects/seoul-night-relay) | 서울 열린데이터 실시간 인구를 안전하게 프록시·적재하는 Worker | Cloudflare Workers, D1, TypeScript |

---

### 요즘은 — 세대 간 대화를 쉽게

세대별 유행어, 요즘 음식, 주간 트렌드를 한 손에 담은 모바일 웹앱입니다.

- **Live:** [https://yojeumeun.pages.dev](https://yojeumeun.pages.dev)
- Flutter Web 빌드 산출물(엔진 wasm 제외)과 주간 콘텐츠 파이프라인이 들어 있습니다. 로컬에서 전체를 실행하려면 라이브 사이트를 이용하거나 Flutter로 다시 빌드하면 됩니다.

### 한전ON 일치 전기요금·결상 계산기

한전ON 요금 체계를 반영한 단일 HTML 계산기입니다. 엑셀 사용량 업로드, 결상(한 상이 빠진 경우) 추정, 전압·계약종별 선택, 연간 요금 비교를 지원합니다. 파일만 브라우저로 열면 바로 동작합니다.

### 브라우저 확장 5종

Chrome/Chromium 계열 매니페스트 V3 확장입니다. `chrome://extensions`에서 개발자 모드 → 압축해제된 확장 프로그램을 로드해 사용할 수 있습니다.

### 해커톤 · 공모전

- **나르미 공정조달 수사대:** `index.html`을 브라우저로 열면 바로 플레이할 수 있는 11분 방탈출·추리 교육게임입니다. 사건 은행 18건, 참고자료 대조, 교육용 BRIAS 징후 게이지를 담고 있습니다. 캐릭터·로고는 조달청 공모전 배포 자료입니다.
- **달이의 혁신제품 수요매칭 디펜스:** 단일 HTML 디펜스 게임. 로컬 AI 분석 시나리오와 밸런스 시뮬레이터(`sim_balance.py`)가 포함되어 있습니다.
- **제주 창업 데이터 내비:** Streamlit 에이전트. 분석용 가공 데이터(`data/processed`, 약 3MB)는 동봉했고, 용량이 큰 원본 CSV는 제외했습니다.
- **경기도 전기 위약 탐지:** 예시(데모) 데이터만 포함합니다. 실제 고객·지적 정보가 아닙니다.
- **서울 나이트 릴레이:** 서울 열린데이터광장 API를 Cloudflare Worker에서 대리 호출하고, 야간 시간대 실시간 인구 스냅샷을 D1에 쌓습니다. 배포 시 `.dev.vars.example`을 참고해 키를 넣으세요.

---

## License

코드는 [MIT](./LICENSE)입니다. 조달청 캐릭터·로고, Pretendard, Tesseract.js 등 제3자 자산은 각 라이선스·저작권을 따릅니다.

---

Built and maintained by **WO_OK**.
