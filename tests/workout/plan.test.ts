import { DEFAULT_WISH, type SuggestResponse, type Wish } from '../../src/ai/suggest';
import { buildSuggest, measurePlan, toPlan, toRoutines, weightOf } from '../../src/workout/plan';
import { block, entry, ex, w } from '../fixtures';

const bench = ex({ name: '벤치프레스', note: '비밀 메모' }); const row = ex({ name: '바벨로우' }); const run = ex({ name: '러닝', type: 'cardio' }); const plank = ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' });
const all = [bench, row, run, plank];
const wish: Wish = { ...DEFAULT_WISH, also: [], workDays: 1, restDays: 1, repeat: 2 };
const entries = [entry('2026-12-30', { memo: '비밀', exercises: [block(bench.id, [w(90, 10), w(90, 10), w(90, 10), w(90, 10)])] })];
const item = (e: number, p = {}) => ({ ex: e, sets: 4, min: 5, max: 6, ...p });
const res: SuggestResponse = { v: 1, reason: '이유', added: [{ n: 1001, name: '바벨 로우', type: 'weight', unit: 'reps', muscles: ['등'] }, { n: 1002, name: '박스 점프', type: 'bodyweight', unit: 'reps', muscles: ['하체'] }], days: [
  { name: '상체', sessions: [{ kind: 'strength', rounds: 1, items: [item(1)] }, { kind: 'metcon', rounds: 3, items: [item(1002, { sets: 1, min: 10, max: 12 }), item(1001, { sets: 1 })] }, { kind: 'cardio', rounds: 1, items: [item(3, { sets: 1, min: 12, max: 15 })] }] },
  { name: '상체', sessions: [{ kind: 'general', rounds: 1, items: [item(1, { min: 8, max: 12 }), item(4, { min: 30, max: 60 })] }] },
] };
const today = '2027-01-01';

test('보내는 것: 이름·부위·주간 세트만, 무게와 메모는 없다', () => {
  const { request } = buildSuggest(wish, [...all, ex({ name: '지운 운동', deletedAt: 1 })], entries, today);
  expect(request).toEqual({ v: 1, wish, recent: { 가슴: 1 }, exercises: [
    { n: 1, name: '벤치프레스', type: 'weight', unit: 'reps', muscles: ['가슴'] }, { n: 2, name: '바벨로우', type: 'weight', unit: 'reps', muscles: ['등'] },
    { n: 3, name: '러닝', type: 'cardio', unit: 'reps', muscles: [] }, { n: 4, name: '플랭크', type: 'bodyweight', unit: 'seconds', muscles: ['복근'] },
  ] });
  expect(JSON.stringify(request)).not.toMatch(/비밀|90/);
});

test('추천안: 이름이 같은 새 운동은 있는 것을 쓰고, 그사이 지운 운동은 뺀다', () => {
  const plan = toPlan(res, wish, all, [bench, { ...row, name: '바벨 로우(벤트)' }, { ...run, deletedAt: 1 }, plank]);
  expect(plan[0].sessions.map((s) => s.items.map((i) => [i.ex.name, i.isNew]))).toEqual([[['벤치프레스', false]], [['박스 점프', true], ['바벨 로우', true]]]);
  expect(toPlan(res, wish, all, all)[0].sessions[1].items[1]).toMatchObject({ ex: { id: row.id }, isNew: false });
});

test('이름과 강도가 같은 날은 번호를 붙여 구분한다', () => {
  expect(toPlan(res, { ...wish, alternate: false }, all, all).map((d) => d.name)).toEqual(['상체', '상체 2']);
  expect(toPlan(res, wish, all, all).map((d) => [d.name, d.intensity])).toEqual([['상체', 'heavy'], ['상체', 'light']]);
});

test('등록할 루틴: 휴식 자리, 세트 수, 시작 값, 유산소 시간', () => {
  const plan = toPlan(res, wish, all, all);
  expect(weightOf(plan[0].sessions[0].items[0], entries, today)).toBe('92.5');
  const rs = toRoutines(plan, wish, entries, today);
  if (typeof rs === 'string') throw new Error(rs);
  expect(rs.map((r) => [r.name, r.kind, r.intensity])).toEqual([['상체', 'workout', 'heavy'], ['휴식', 'rest', null], ['상체', 'workout', 'light'], ['휴식', 'rest', null]]);
  expect(rs[0].sessions!.map(({ id: _, ...s }) => s)).toEqual([{ kind: 'strength', mode: 'sets' }, { kind: 'metcon', mode: 'rounds', rounds: 3 }, { kind: 'cardio', mode: 'rounds', rounds: 1 }]);
  expect(rs[0].items.map(({ sessionId: _, ...i }) => i)).toEqual([
    { exercise: bench.id, order: 0, targetRepsMin: 5, targetRepsMax: 6, targetSets: 4, startReps: 5, startWeightKg: 92.5 },
    { exercise: { name: '박스 점프', type: 'bodyweight', primaryMuscles: ['하체'] }, order: 1, targetRepsMin: 10, targetRepsMax: 12, startReps: 10 },
    { exercise: row.id, order: 2, targetRepsMin: 5, targetRepsMax: 6, startReps: 5 },
    { exercise: run.id, order: 3, targetRepsMin: 8, targetRepsMax: 10, targetDurationMin: 12 },
  ]);
  // 세트 운동만 있는 날은 세션 없이 (직접 만든 루틴과 같은 모양)
  expect(rs[2].sessions).toBeUndefined();
  expect(rs[2].items.every((i) => i.sessionId === undefined)).toBe(true);
});

test('잘못 적은 칸은 어디인지 알려 준다', () => {
  const plan = toPlan(res, wish, all, all);
  const set = (p: object) => { const c = structuredClone(plan); Object.assign(c[0].sessions[0].items[0], p); return toRoutines(c, wish, entries, today); };
  expect(set({ min: '7' })).toBe('1. 상체 벤치프레스: 목표 횟수를 확인해 주세요 (최소 ≤ 최대).');
  expect(set({ sets: '' })).toContain('세트 수를');
  expect(set({ kg: 'x' })).toContain('시작 무게를');
  expect((set({ kg: '' }) as { items: object[] }[])[0].items[0]).not.toHaveProperty('startWeightKg');
});

test('고치면 시간·세트·어긋난 점을 다시 셈한다', () => {
  const plan = toPlan(res, wish, all, all);
  const m = measurePlan(plan, { ...wish, minutes: 30 });
  expect(m.minutes).toEqual([Math.round(14 + 4.5 + 12), 20]);
  expect(m.sets).toEqual([['가슴', 14], ['복근', 7]]);
  plan[0].sessions[0].items[0].sets = '1';
  expect(measurePlan(plan, wish).problems.join()).toContain('고중량 복합 운동이 없음');
});

test('이름이 같은 새 운동이 둘이면 하나로 본다', () => {
  const twice = { ...res, added: [...res.added, { ...res.added[1], n: 1003, name: '박스점프' }], days: [{ ...res.days[0], sessions: [{ kind: 'circuit' as const, rounds: 3, items: [item(1002), item(1003)] }] }, res.days[1]] };
  expect(toPlan(twice, wish, all, all)[0].sessions[0].items).toHaveLength(1);
});
test('운동이 많으면 최근에 한 것부터 보낸다', () => {
  const many = Array.from({ length: 320 }, (_, i) => ex({ name: `운동${i}` }));
  const { sent } = buildSuggest(wish, [...many, bench], entries, today);
  expect(sent).toHaveLength(300);
  expect(sent[0]).toBe(bench);
});
