# 요즘은 (yojeumeun)

세대별 유행어, 요즘 음식, 주간 트렌드로 **세대 간 대화를 쉽게** 만들어 주는 모바일 웹앱입니다.

A mobile web app that helps different generations talk to each other — weekly trends, slang, food, and short talk prompts.

**Live:** [https://yojeumeun.pages.dev](https://yojeumeun.pages.dev)

## What’s in this folder

| Path | Contents |
|---|---|
| `web/` | Flutter Web build snapshot (icons, fonts, content JSON, `main.dart.js`). CanvasKit/wasm engine binaries are omitted to keep the repo light — use the live site or rebuild with Flutter to run the full UI locally. |
| `content-pipeline/` | Weekly content build scripts and JSON (`build.py`, week files, source notes). |
| `privacy/` | Privacy policy. Inquiries: GitHub Issues. |
| `mockups/` | Early product mockups. |

## Stack

Flutter Web · JSON content pipeline · Cloudflare Pages

## Features

- 세대(Z, M, X, 86, 존중 세대 등)별 말투·유행어 번역
- 주간 트렌드 카드와 요즘 음식
- 짧은 대화 프롬프트(talks)
- 북마크·세대 설정은 기기 안에만 저장, 개인정보 미수집
