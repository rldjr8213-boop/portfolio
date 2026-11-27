# 바로번역 (Baro Translate)

**Version 1.3.0** — Manifest V3

일본어, 중국어, 영어, 러시아어 문장과 이미지 속 글자를 한국어로 번역합니다.

Translates selected text, full pages, and (optionally) text inside images into Korean.

- 선택 영역: `Alt+Shift+T`
- 페이지 전체: `Alt+Shift+P`
- 이미지 OCR: `Alt+Shift+I`

Google Translate를 기본으로 쓰고, 설정에서 DeepL / 네이버 API 키를 **사용자 기기에만** 넣을 수 있습니다. 이 저장소에는 API 키가 들어 있지 않습니다.

OCR은 동봉된 Tesseract.js(Apache 2.0)를 사용합니다.

## Load unpacked

`chrome://extensions` → 개발자 모드 → 이 폴더를 압축해제 확장으로 로드합니다.
