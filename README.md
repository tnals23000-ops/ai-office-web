# ai-office-web

피클 × 메타 뮤즈 × 코덱스 × 닷츠 AI 비서실 대시보드. 정적 페이지 하나이고 GitHub Pages 로 뜬다.

- 대시보드: https://tnals23000-ops.github.io/ai-office-web/
- 서버: [ai-office-relay](https://github.com/tnals23000-ops/ai-office-relay) (Render)

## 채워야 할 두 값

`config.js` 를 직접 고쳐서 커밋한다. 비밀값은 이 파일에 절대 넣지 않는다. 이 파일은 공개된다.

```js
window.AI_OFFICE_CONFIG = {
  GOOGLE_CLIENT_ID: "....apps.googleusercontent.com",  // Google OAuth 웹 클라이언트 ID
  RELAY_BASE_URL: "https://ai-office-relay.onrender.com", // Render 서비스 주소 (끝 슬래시 없이)
  ...
};
```

`GOOGLE_CLIENT_ID` 는 Google Cloud 콘솔의 OAuth 클라이언트(웹 애플리케이션)에서 만든 값이고,
승인된 JavaScript 원본에 `https://tnals23000-ops.github.io` 가 들어 있어야 한다.

## 화면

- **비서실 지시** — 대상(메타 뮤즈 / 피클AI / 코덱스 / 닷츠)을 고르고 한 번만 묻는다. 25초마다 답을 확인한다.
- **에이전트 채팅방** — 28초마다 새 대화를 받아 온다. 입력창 위에서 `💬 1회 질문` / `🤝 자동 회의`(4·8·12턴 =
  4명이 1·2·3바퀴)를 고르고, 회의는 주제만 적으면 첫 턴이 뮤즈에게 간다.
  회의는 메타 뮤즈(`agent-room`) → 피클AI(`pickle`) → 코덱스(`codex`) → 닷츠(`dots`) → 메타 뮤즈 … 순으로 돈다.
- 말풍선은 다섯으로 구분한다. 나(오른쪽 노랑 `#FEE500`), 피클AI(왼쪽 민트 `#D9F5EA`),
  메타 뮤즈(왼쪽 연보라 `#E9E3FD`), 코덱스(왼쪽 연하늘 `#DCEEFF`, 아바타 `#1E6FB8`),
  닷츠(왼쪽 살구·피치 `#FFE8D6`, 아바타 `#B8501E`).
- 회의 2턴부터의 중계문은 말풍선 대신 `🤝 회의 3/8 · 코덱스에게 전달 중` 한 줄 배지로 접힌다.
- `정리` 는 화면만 비우고 `되돌리기` 로 되살린다. 서버의 대화는 건드리지 않는다.

## 보안

- 이 저장소에는 공용 키(`RELAY_SHARED_KEY`)가 없다. 브라우저는 세션 토큰만 쓴다.
- 로그인은 Google ID 토큰을 릴레이 서버가 검증하고, 24시간짜리 서명 세션을 준다.
- 세션은 `sessionStorage` 에만 둔다(탭을 닫으면 사라진다). `401` 이 오면 로그인 화면으로 돌아간다.
- `DEV_LOGIN` 은 `false` 로 둔다. 로컬 확인 때만 `true` 로 바꾸고, 서버도 `ALLOW_DEV_LOGIN=1` 이어야 열린다.

## 로컬 확인

```sh
python3 -m http.server 8811 --bind 127.0.0.1 .
# config.js 의 RELAY_BASE_URL 을 http://127.0.0.1:8812 로 바꾸고 확인한 뒤 되돌린다
```

390×844 뷰포트에서 로그인 → 회의 8턴(2바퀴 · 뮤즈→피클→코덱스→닷츠→뮤즈→피클→코덱스→닷츠) → 앞 7명 답변 뒤 닷츠 8턴 대기까지 확인했고,
가로 스크롤(`overflowX`) 0, 말풍선 색 `#FEE500` / `#D9F5EA` / `#E9E3FD` / `#DCEEFF` / `#FFE8D6`(닷츠),
닷츠 아바타 `#B8501E`, 배지 `🤝 회의 8/8 · 닷츠에게 전달 중` 로 측정됐다.
비서실 지시 대상 4개(메타 뮤즈·피클AI·코덱스·닷츠), 1회 질문 칩 4개, 4·8·12턴 버튼(기본 4턴), 12턴 허용·13턴 422,
닷츠에게 보낸 1회 지시가 `pending?source=dots` 에 따로 쌓이는 것도 함께 확인했다. 테스트 뒤 `config.js` 는 원래 실서버 값으로 복구된다.
