import { checkParse, PARSE_SCHEMA, type ParseResponse } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import type { Session } from '../../src/types';
import type { SpeechContext } from '../../src/workout/speech';
import { block, entry, ex, w } from '../fixtures';

const old = { ...ex({ name: '옛날 운동' }), deletedAt: 5 };
const bench = ex({ name: '벤치프레스' });
const plank = ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' });
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const C: Session = { id: 'circuit-id', kind: 'circuit', mode: 'rounds', rounds: 3 };
const ctx: SpeechContext = {
  exercises: [old, bench, plank], date: '2026-12-31', sessions: [BASE, C], sessionId: 'circuit-id',
  blocks: [{ ...block(bench.id, [w(77.5, 8)]), sessionId: 'circuit-id' }],
  entries: [entry('2026-12-28', { memo: '비밀 메모', exercises: [block(bench.id, [w(60, 8)])] })],
};
const { request, refs } = buildRequest('벤치 60에 8회', ctx);

describe('요청', () => {
  test('지난 기록·무게·메모·날짜·id가 없다', () => {
    const sent = JSON.stringify(request);
    for (const s of ['비밀 메모', '2026-12', '77.5', bench.id, plank.id, 'circuit-id']) expect(sent).not.toContain(s);
  });
  test('삭제한 운동은 보내지 않고 번호로 되찾는다', () => {
    expect(request.exercises.map((e) => e.name)).toEqual(['벤치프레스', '플랭크']);
    for (const e of request.exercises) expect(refs.exercises[e.n - 1].name).toBe(e.name);
  });
  test('세션 구성과 칸이 있는 세션을 보낸다', () => {
    expect(request).toMatchObject({ v: 1, text: '벤치 60에 8회', here: 2, sessions: [{ n: 1, kind: 'general', rounds: null, exercises: [] }, { n: 2, kind: 'circuit', rounds: 3, exercises: [1] }] });
    expect(request.exercises[1]).toEqual({ n: 2, name: '플랭크', type: 'bodyweight', unit: 'seconds' });
  });
});

describe('답 검사', () => {
  const good: ParseResponse = {
    v: 1, unknown: ['어쩌고'], sessions: [{ session: 'metcon', rounds: 3, reps: [21, 15, 9] }],
    items: [{ said: '벤치', exercise: 1, candidates: [], session: null, weightDeltaKg: -2.5, bouts: [{ weightKg: 62.5, counts: [8, 8], unit: 'reps', distanceKm: null, sets: 2 }] }],
  };
  const item = (p: object) => ({ ...good, items: [{ ...good.items[0], ...p }] });
  const bout = (p: object) => item({ bouts: [{ ...good.items[0].bouts[0], ...p }] });

  test('올바른 답은 그대로 통과한다', () => {
    expect(checkParse(good, request)).toEqual(good);
    expect(checkParse(item({ exercise: null, session: 2 }), request)).not.toBeNull();
  });
  test.each<[string, unknown]>([
    ['객체가 아님', '벤치'], ['null', null], ['배열', []], ['버전', { ...good, v: 2 }], ['items 없음', { v: 1 }], ['items가 배열이 아님', { ...good, items: {} }],
    ['없는 운동', item({ exercise: 99 })], ['없는 후보', item({ candidates: [99] })], ['번호 0', item({ exercise: 0 })],
    ['없는 세션', item({ session: 3 })], ['모르는 종류', item({ session: 'yoga' })], ['said가 없음', item({ said: undefined })],
    ['소수 횟수', bout({ counts: [8.5] })], ['0회', bout({ counts: [0] })], ['음수 무게', bout({ weightKg: -20 })], ['NaN', bout({ weightKg: NaN })], ['글자 숫자', bout({ weightKg: '60' })],
    ['0세트', bout({ sets: 0 })], ['모르는 단위', bout({ unit: 'minutes' })], ['거리 0', bout({ distanceKm: 0 })],
    ['라운드 초과', { ...good, sessions: [{ session: 1, rounds: 51, reps: null }] }], ['빈 공통 횟수', { ...good, sessions: [{ session: 1, rounds: null, reps: [] }] }],
    ['unknown이 글이 아님', { ...good, unknown: [3] }],
  ])('%s', (_, x) => expect(checkParse(x, request)).toBeNull());
  test('자주 빠뜨리는 빈 값은 채운다', () => {
    const got = checkParse({ v: 1, items: [{ said: '벤치', exercise: 1, bouts: [{ weightKg: 60, counts: [8], unit: 'reps' }] }] }, request);
    expect(got).toEqual({
      v: 1, unknown: [], sessions: [],
      items: [{ said: '벤치', exercise: 1, candidates: [], session: null, weightDeltaKg: null, bouts: [{ weightKg: 60, counts: [8], unit: 'reps', distanceKm: null, sets: null }] }],
    });
  });
  test('스키마의 모든 객체는 항목을 전부 요구하고 다른 항목을 막는다', () => {
    let seen = 0;
    const walk = (n: unknown): void => {
      if (!n || typeof n !== 'object') return;
      const o = n as Record<string, unknown>;
      if (o.properties) { seen++; expect(o.required).toEqual(Object.keys(o.properties)); expect(o.additionalProperties).toBe(false); }
      Object.values(o).forEach(walk);
    };
    walk(PARSE_SCHEMA);
    expect(seen).toBe(4);
  });
});
