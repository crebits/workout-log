# 루틴 추천(3단계) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 목표와 일정을 고르면 AI가 루틴 순환을 제안하고, 고친 뒤 한 번에 등록하고 되돌릴 수 있게 한다.

**Architecture:** `src/ai/suggest.ts`가 주고받는 모양, 답의 검사, 다시 요청하는 순서를 갖고 앱·서버·시험이 함께 쓴다. 서버는 `POST /v1/suggest` 한 번에 AI를 한 번 부른다. 시작 무게·예상 시간·부위별 세트는 앱이 계산한다.

**Spec:** `2026-12-31-ai-assist-design.md` 6절

## Global Constraints

- 비용 0원. Workers Paid에 가입하지 않는다.
- 저장소가 공개다. 접속 키, 계정 id를 커밋하지 않는다.
- 서버는 아무것도 저장하지 않고, 로그에 바라는 점·불편한 부위를 남기지 않는다.
- AI를 연결하지 않은 앱과 새 값이 없는 기존 루틴은 지금과 똑같이 동작한다. 기존 테스트를 고치지 않는다.
- 무게 기록과 메모는 보내지 않는다.

## 설계에서 바꾼 것

- AI는 운동하는 날만 답한다. 휴식 자리와 고중량/저중량은 앱이 정한다(틀릴 일이 없게).
- 다시 요청하는 일은 앱이 한다. 요청 하나가 60초를 넘으면 iOS가 끊기 때문이다.
- `RoutineItem.startReps?`를 더한다. 서킷·맨몸 운동은 시작 무게가 없어 첫날 목표 횟수를 보여줄 곳이 없다.
- 부위를 적지 않은 운동은 이름으로 어림한다(`src/workout/muscles.ts`). 지금 앱은 부위 칸을 접어 두어 대부분 비어 있다.

## Review Focus

- 보관한 루틴이 순환·선택 목록·다음 순서·백업 가져오기에 끼어들지 않는다
- 추천 루틴의 첫 기록 뒤에는 시작 무게가 다시 나오지 않는다
- 편집 화면에서 저장해도 새 값(`targetSets` 등)을 잃지 않고, 목표 횟수를 바꾸면 옛 시작 무게를 쓰지 않는다
- 등록 도중 실패하면 운동·루틴·보관이 모두 그대로다
- 기다리는 동안 운동을 지우거나 이름을 바꿔도 엉뚱한 운동이 등록되지 않는다

## Tasks

- [ ] **1. 모양과 검사** `src/ai/suggest.ts`, `src/workout/muscles.ts`, 테스트 `tests/ai/suggest.test.ts`, `tests/workout/muscles.test.ts`
- [ ] **2. 지시문과 시험** `server/src/suggestPrompt.ts`, `server/eval/suggest.ts` — 8개 조건, 두 번 안에 통과 90% 이상. 못 미치면 여기서 멈추고 붙여넣기 방식으로 바꾼다
- [ ] **3. 서버 경로** `POST /v1/suggest`, `askSuggest`
- [ ] **4. 저장** `types.ts`, `repo.registerPlan/restoreCycle/restoreRoutine`, 보관 제외, 백업
- [ ] **5. 미리 채우기와 편집 화면** `buildPrefill`, `RoutineEditor` 세트 수
- [ ] **6. 추천 화면** `src/ui/routines/Suggest*.tsx`, 보관한 루틴 목록
- [ ] **7. 확인** 전체 테스트, 빌드, 실제 AI로 화면 확인, 코드 리뷰, PR
