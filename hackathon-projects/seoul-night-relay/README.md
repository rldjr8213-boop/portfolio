# seoul-night-relay

서울 열린데이터광장 Open API를 Cloudflare Worker에서 대리 호출하고, 야간 행사 시간대에 실시간 인구(`citydata_ppltn`) 스냅샷을 D1에 쌓는 서비스입니다.

A Cloudflare Worker that proxies the Seoul Open Data Plaza API and stores nighttime live-population snapshots in D1.

## Stack

Cloudflare Workers · D1 · TypeScript · Vitest

## Setup

1. `npm install`
2. `.dev.vars.example`을 `.dev.vars`로 복사한 뒤 `SEOUL_OPENAPI_KEY`, `RELAY_TOKEN`을 넣습니다. **실제 키는 커밋하지 마세요.**
3. `wrangler.jsonc`의 `database_id`를 본인 D1 데이터베이스 ID로 바꿉니다.
4. `npx wrangler dev` 또는 `npx wrangler deploy`

## Tests

```bash
npm test
```

소스의 `src/redact.ts`는 응답에서 불필요한 개인·식별 정보를 걸러 내도록 설계되어 있습니다.
