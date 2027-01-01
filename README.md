# 운동일지

아이폰 홈 화면에 설치해 쓰는 달력형 운동일지 PWA. 기록은 기기(IndexedDB)에만 저장됩니다. AI를 연결하면 말한 문장, 운동 이름, 오늘 세션 구성을 내 서버로 보냅니다.

- 루틴 순환(휴식 포함)과 다음 차례 알림
- 지난번 같은 루틴 기록으로 미리 채우기, 목표 횟수 기반 "무게 올릴 차례"
- 디로드(바퀴 주기 · 정체 신호 · 직접 켜기), 최고 기록·추정 1RM·그래프, 검색, JSON 백업

설계: `docs/superpowers/specs/2026-11-15-workout-log-design.md`

## 개발

```bash
npm install
npm run dev      # http://localhost:5173/workout-log/
npm test
npm run build && npm run preview   # http://localhost:4173/workout-log/
```

## 배포 (GitHub Pages)

1. GitHub에 `workout-log` 저장소를 만들고 push
2. 저장소 Settings → Pages → Source: **GitHub Actions**
3. `main`에 push하면 테스트·빌드 후 `https://<계정>.github.io/workout-log/`로 배포

## AI 연결 (선택)

말한 문장을 AI로 해석해 기록합니다. 연결하지 않아도 앱은 그대로 쓸 수 있습니다. Cloudflare 무료 요금제로 충분하며 Workers Paid에는 가입하지 않습니다.

```bash
cd server && npm install
npx wrangler login
npm run deploy
(umask 077; openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > ~/workout-log-ai-key.txt)   # 저장소 밖에 보관
npx wrangler secret put ACCESS_KEY < ~/workout-log-ai-key.txt
```

앱의 설정 → **AI 연결**에 배포된 주소와 접속 키를 넣습니다. 모델은 `server/wrangler.jsonc`의 `PARSE_MODELS`로 바꾸고, 바꾸기 전에 `npm run eval -- --model gemma`로 비교합니다.

## Claude에서 기록 받기 (선택)

Claude에게 "오늘 벤치 60에 8회 3세트 했어. 운동일지에 등록해줘"라고 하면 서버가 기록을 맡아 두고, 앱의 달력 화면에서 확인해 등록합니다. 위의 AI 연결을 먼저 해 둡니다.

```bash
cd server
(umask 077; openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n' > ~/workout-log-mcp-key.txt)   # ACCESS_KEY와 다른 키
npx wrangler secret put MCP_KEY < ~/workout-log-mcp-key.txt
```

Claude 설정 → 커넥터 → 직접 추가에서 주소는 `https://<서버 주소>/mcp`, 인증은 API 키(`Authorization: Bearer`)로 넣습니다. 이 키로는 기록 보내기만 됩니다. 일지를 읽거나 지울 수 없습니다. 보낸 기록은 등록하거나 지우면 서버에서 지워지고, 가져가지 않으면 30일 뒤 지워집니다.

## 아이폰 설치

Safari로 배포 주소를 열고 공유 버튼 → **홈 화면에 추가**. 홈 화면에서 실행해야 기록이 안정적으로 보관됩니다.

## 백업

기록은 이 기기에만 있습니다. 설정 → **백업 내보내기**로 파일 앱이나 iCloud Drive에 정기적으로 저장하세요.
폰을 바꾸면 새 폰에서 **백업 가져오기**로 옮깁니다.
