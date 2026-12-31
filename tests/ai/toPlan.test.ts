import type { ParsedBout, ParsedItem, ParsedSession } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import { toPlan, type AiContext } from '../../src/ai/toPlan';
import type { Exercise, Session, WorkoutSet } from '../../src/types';
import { block, entry, ex, w } from '../fixtures';

const bench = ex({ name: '벤치프레스' }); const incline = ex({ name: '인클라인 벤치프레스' }); const dead = ex({ name: '데드리프트' });
const push = ex({ name: '푸시업', type: 'bodyweight' }); const run = ex({ name: '러닝', type: 'cardio' });
const all = [bench, incline, dead, push, run];
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const entries = [
  entry('2026-12-28', { exercises: [block(bench.id, [w(60, 8), w(60, 8), w(60, 8)])] }),
  entry('2026-12-20', { exercises: [block(incline.id, [w(50, 8)])] }),
];
const today = (e: Exercise, ...sets: WorkoutSet[]) => ({ ...block(e.id, sets), sessionId: 'base' });
const bout = (p: Partial<ParsedBout> = {}): ParsedBout => ({ weightKg: null, counts: [], unit: 'reps', distanceKm: null, sets: null, ...p });
type It = Partial<Omit<ParsedItem, 'exercise' | 'candidates'>> & { ex?: Exercise; or?: Exercise[] };
const plan = (items: It[], p: Partial<AiContext> = {}, sessions: ParsedSession[] = []) => {
  const ctx: AiContext = { exercises: all, entries, date: '2026-12-31', sessions: [BASE], blocks: [], sessionId: 'base', ...p };
  const { refs } = buildRequest('', ctx);
  const n = (e: Exercise) => refs.exercises.indexOf(e) + 1;
  return toPlan({
    v: 1, sessions, unknown: [],
    items: items.map(({ ex: e, or = [], ...i }) => ({ said: e?.name ?? '?', session: null, weightDeltaKg: null, bouts: [], ...i, exercise: e ? n(e) : null, candidates: or.map(n) })),
  }, refs, ctx);
};
const first = (r: ReturnType<typeof plan>) => r.plan.groups[0].items[0];

describe('세트', () => {
  test('묶음 두 개', () => {
    expect(first(plan([{ ex: bench, bouts: [bout({ weightKg: 60, counts: [10] }), bout({ weightKg: 80, counts: [8], sets: 2 })] }])).sets).toEqual([w(60, 10), w(80, 8), w(80, 8)]);
  });
  test('마지막만 다른 세트', () => {
    const i = first(plan([{ ex: bench, bouts: [bout({ weightKg: 60, counts: [8, 8, 6], sets: 3 })] }]));
    expect(i.sets).toEqual([w(60, 8), w(60, 8), w(60, 6)]);
    expect(i.notes).toEqual([]);
  });
  test('말하지 않은 값은 지난번 값으로', () => {
    const i = first(plan([{ ex: bench, bouts: [bout({ counts: [10] })] }]));
    expect(i.sets).toEqual([w(60, 10), w(60, 10), w(60, 10)]);
    expect(i.filled.map((f) => f.from)).toEqual(['last', 'last']);
  });
  test('유산소', () => {
    expect(first(plan([{ ex: run, bouts: [bout({ counts: [1800], unit: 'seconds', distanceKm: 5 })] }])).sets).toEqual([{ isWarmup: false, durationSec: 1800, distanceKm: 5 }]);
    expect(first(plan([{ ex: run, bouts: [bout({ counts: [300], unit: 'seconds', distanceKm: 1 }), bout({ counts: [240], unit: 'seconds', distanceKm: 1 })] }])).sets)
      .toEqual([{ isWarmup: false, durationSec: 300, distanceKm: 1 }, { isWarmup: false, durationSec: 240, distanceKm: 1 }]);
  });
  test('그 운동에 적을 수 없는 값은 못 알아들은 말로', () => {
    expect(plan([{ ex: bench, bouts: [bout({ weightKg: 60, counts: [8], distanceKm: 5 })] }]).plan.unknown).toEqual(['5km']);
    expect(plan([{ ex: run, bouts: [bout({ counts: [8] })] }]).plan.unknown).toEqual(['8회']);
    expect(plan([{ ex: run, bouts: [bout({ counts: [600], unit: 'seconds', weightKg: 10 })] }]).plan.unknown).toEqual(['10kg']);
    expect(plan([{ ex: run, weightDeltaKg: 1, bouts: [bout({ counts: [600], unit: 'seconds' })] }]).plan.unknown).toEqual(['지난번보다 1kg']);
  });
});

describe('지난번보다', () => {
  const plus5 = [{ ex: bench, weightDeltaKg: 5, bouts: [bout({ counts: [8], sets: 3 })] }];
  test('오늘 미리 올려 채운 무게가 아니라 지난번 무게에 더한다', () => {
    expect(first(plan(plus5, { blocks: [today(bench, w(62.5, 6))] })).sets).toEqual([w(65, 8), w(65, 8), w(65, 8)]);
  });
  test('같은 루틴의 기록이 먼저다', () => {
    const mine = entry('2026-12-20', { routineId: 'r1', exercises: [block(bench.id, [w(80, 5)])] });
    expect(first(plan(plus5, { entries: [...entries, mine], routineId: 'r1' })).sets[0]).toEqual(w(85, 8));
  });
  test('무게만 말해도 된다', () => expect(first(plan([{ ex: bench, weightDeltaKg: -10 }])).sets).toEqual([w(50, 8), w(50, 8), w(50, 8)]));
  test('세트마다 무게가 달랐으면 가장 무거운 무게에 더하고 알린다', () => {
    const i = first(plan(plus5, { entries: [entry('2026-12-28', { exercises: [block(bench.id, [w(60, 8), w(70, 6)])] })] }));
    expect(i.sets[0].weightKg).toBe(75);
    expect(i.notes).toEqual(['지난번 무게가 세트마다 달라 가장 무거운 무게에 더했어요']);
  });
  test('지난 기록이 없거나 0kg 아래면 못 알아들은 말로', () => {
    expect(plan([{ ex: dead, weightDeltaKg: 5, bouts: [bout({ counts: [5] })] }]).plan.unknown).toEqual(['지난번보다 5kg']);
    expect(plan([{ ex: bench, weightDeltaKg: -80 }]).plan.unknown).toEqual(['지난번보다 -80kg']);
  });
  test('무게도 말했으면 말한 무게를 쓰고 차이는 알린다', () => {
    const r = plan([{ ex: bench, weightDeltaKg: 5, bouts: [bout({ weightKg: 70, counts: [8], sets: 1 })] }]);
    expect(first(r).sets).toEqual([w(70, 8)]);
    expect(r.plan.unknown).toEqual(['지난번보다 5kg']);
  });
});

describe('운동 고르기', () => {
  const b = [bout({ weightKg: 60, counts: [8] })];
  test('여러 운동에 맞으면 최근에 한 운동을 고르고 알린다', () => {
    const r = plan([{ said: '벤치', ex: incline, bouts: b }]);
    expect(first(r).exercise).toBe(bench);
    expect(r.ambiguous).toEqual(['벤치']);
  });
  test('AI가 후보만 주면 이름이 맞는 운동에서만 고른다', () => {
    const r = plan([{ said: '벤치', or: [incline, bench], bouts: b }]);
    expect(first(r).exercise).toBe(bench);
    expect(r.ambiguous).toEqual(['벤치']);
    expect(first(plan([{ said: '레그컬', or: [dead], bouts: b }])).exercise).toBeUndefined();
  });
  test('AI가 못 골랐어도 이름이 맞는 운동이 있으면 고른다', () => {
    expect(first(plan([{ said: '데드', bouts: b }]))).toMatchObject({ exercise: dead });
    expect(first(plan([{ said: '루마니안 데드리프트', bouts: b }])).exercise).toBeUndefined();
    expect(plan([{ said: '벤치', bouts: b }]).ambiguous).toEqual(['벤치']);
  });
  test('오늘 있는 운동이 하나면 그것', () => {
    const r = plan([{ said: '벤치', ex: bench, bouts: b }], { blocks: [today(incline, w(50, 8))] });
    expect(first(r).exercise).toBe(incline);
    expect(r.ambiguous).toEqual([]);
  });
  test.each(['벤치프레스', '벤치 프레스', '벤치프레스를'])('이름이 정확하면 묻지 않는다: %s', (said) => {
    const r = plan([{ said, ex: bench, bouts: b }]);
    expect(first(r).exercise).toBe(bench);
    expect(r.ambiguous).toEqual([]);
  });
  test('줄임말은 AI가 고른 대로', () => expect(first(plan([{ said: '데드', ex: dead, bouts: b }])).exercise).toBe(dead));
  test('이름이 더 긴 다른 운동을 등록된 운동으로 바꾸지 않는다', () => {
    expect(first(plan([{ said: '루마니안 데드리프트', ex: dead, bouts: b }]))).toMatchObject({ said: '루마니안 데드리프트', exercise: undefined });
    expect(first(plan([{ said: '데드리프트는', ex: dead, bouts: b }])).exercise).toBe(dead);
  });
  test('직접 고른 운동을 쓴다', () => {
    const r = plan([{ said: '벤치', ex: bench, bouts: b }], { choices: { 벤치: incline.id } });
    expect(first(r).exercise).toBe(incline);
    expect(r.ambiguous).toEqual([]);
  });
});

describe('세션', () => {
  test('새 서킷과 라운드 수', () => {
    const { groups } = plan([{ ex: push, session: 'circuit', bouts: [bout({ counts: [12] })] }], {}, [{ session: 'circuit', rounds: 5, reps: null }]).plan;
    expect(groups).toMatchObject([{ isNew: true, session: { kind: 'circuit', rounds: 5 } }]);
    expect(groups[0].items[0].sets).toEqual(Array(5).fill({ isWarmup: false, reps: 12 }));
  });
  test('공통 횟수', () => {
    const { groups } = plan([{ ex: push, session: 'metcon' }], {}, [{ session: 'metcon', rounds: null, reps: [21, 15, 9] }]).plan;
    expect(groups[0].items[0].sets.map((s) => s.reps)).toEqual([21, 15, 9]);
  });
  test('같은 세션의 운동은 한 묶음으로 모은다', () => {
    const c: Session = { id: 'c', kind: 'circuit', mode: 'rounds', rounds: 3 };
    const items = [{ ex: push, session: 2 as const, bouts: [bout({ counts: [12] })] }, { ex: bench, bouts: [bout({ weightKg: 60, counts: [8], sets: 1 })] }, { ex: dead, session: 'circuit' as const, bouts: [bout({ weightKg: 60, counts: [8] })] }];
    const { groups } = plan(items, { sessions: [BASE, c] }).plan;
    expect(groups.map((g) => [g.session.id, g.items.map((i) => i.exercise)])).toEqual([['c', [push, dead]], ['base', [bench]]]);
  });
  test('세션을 한 번만 말했으면 운동에 빠져 있어도 그 세션이다', () => {
    const { groups } = plan([{ ex: push, bouts: [bout({ counts: [12] })] }], {}, [{ session: 'circuit', rounds: 3, reps: null }]).plan;
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ session: { kind: 'circuit' }, items: [{ exercise: push }] });
  });
  test('운동 없이 라운드 수만', () => {
    expect(plan([], {}, [{ session: 'circuit', rounds: 5, reps: null }]).plan.groups).toMatchObject([{ changed: true, session: { rounds: 5 }, items: [] }]);
  });
});

test('AI가 못 알아들은 말을 그대로 넘긴다', () => {
  const ctx: AiContext = { exercises: all, entries, date: '2026-12-31', sessions: [BASE], blocks: [], sessionId: 'base' };
  expect(toPlan({ v: 1, items: [], sessions: [], unknown: ['어쩌고'] }, buildRequest('', ctx).refs, ctx).plan.unknown).toEqual(['어쩌고']);
});
