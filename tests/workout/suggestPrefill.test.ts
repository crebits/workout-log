import { buildPrefill } from '../../src/workout/prefill';
import { startWeight } from '../../src/workout/startWeight';
import type { Entry, Exercise, Routine, RoutineItem } from '../../src/types';
import { block, entry, ex, routine, settings, w } from '../fixtures';

const bench = ex({ name: '벤치프레스' }); const burpee = ex({ name: '버피', type: 'bodyweight' }); const run = ex({ name: '러닝', type: 'cardio' });
const item = (e: Exercise, p: Partial<RoutineItem> = {}): RoutineItem => ({ exerciseId: e.id, order: 0, targetRepsMin: 5, targetRepsMax: 6, ...p });
const fill = (r: Routine, entries: Entry[] = [], deload = false) =>
  buildPrefill({ routine: r, exercises: new Map([bench, burpee, run].map((e) => [e.id, e])), entries, date: '2027-01-10', deload, settings: settings() }).exercises.map((e) => e.sets);
const R = (...items: RoutineItem[]) => routine({ name: 'A', items });

test('추천 루틴의 첫날은 다른 루틴 기록이 있어도 시작 무게와 목표 횟수로 세트 수만큼 채운다', () => {
  const r = R(item(bench, { targetSets: 4, startReps: 5, startWeightKg: 70 }));
  const other = entry('2027-01-05', { exercises: [block(bench.id, [w(60, 10), w(60, 10)])] });
  expect(fill(r, [other])).toEqual([[w(70, 5), w(70, 5), w(70, 5), w(70, 5)]]);
  expect(fill(r, [], true)[0]).toHaveLength(2);
});
test('그 루틴의 기록이 생기면 시작 무게는 쓰지 않고 세트 수만 맞춘다', () => {
  const r = R(item(bench, { targetSets: 4, startReps: 5, startWeightKg: 70 }));
  const mine = (sets: ReturnType<typeof w>[]) => entry('2027-01-05', { routineId: r.id, exercises: [block(bench.id, sets)] });
  expect(fill(r, [mine([w(40, 5, true), w(75, 5), w(75, 4)])])).toEqual([[w(40, 5, true), w(75, 5), w(75, 4), w(75, 4), w(75, 4)]]);
  expect(fill(r, [mine([w(75, 5), w(75, 5), w(75, 5), w(75, 5), w(75, 3)])])[0]).toHaveLength(4);
  // 다 채웠으면 올린 무게로 세트 수를 맞춘다
  expect(fill(r, [mine([w(75, 6), w(75, 6)])])).toEqual([Array.from({ length: 4 }, () => w(77.5, 5))]);
});
test('서킷은 라운드마다 목표 횟수, 유산소는 목표 시간을 채운다', () => {
  const r = routine({ name: 'B', sessions: [{ id: 'c', kind: 'circuit', mode: 'rounds', rounds: 3 }, { id: 'k', kind: 'cardio', mode: 'rounds', rounds: 1 }],
    items: [item(burpee, { sessionId: 'c', startReps: 12 }), item(run, { sessionId: 'k', order: 1, targetDurationMin: 15 })] });
  const [circuit, cardio] = fill(r);
  expect(circuit.map((s) => s.reps)).toEqual([12, 12, 12]);
  expect(cardio).toEqual([{ isWarmup: false, durationSec: 900 }]);
});
test('새 값이 없는 루틴은 지금처럼 지난번 세트를 그대로 쓴다', () => {
  expect(fill(R(item(bench)))).toEqual([[{ isWarmup: false }]]);
  expect(fill(R(item(bench)), [entry('2027-01-05', { exercises: [block(bench.id, [w(60, 10), w(60, 9)])] })])).toEqual([[w(60, 10), w(60, 9)]]);
});

test('시작 무게: 최근 90일의 추정 1RM에서 거꾸로 셈해 10% 낮추고 증가 단위로 내린다', () => {
  const at = (date: string, kg: number, reps: number) => entry(date, { exercises: [block(bench.id, [w(kg, reps)])] });
  // 1RM 90×(1+10/30)=120 → 5회 102.86 → 92.57 → 92.5
  expect(startWeight(bench, [at('2027-01-01', 90, 10), at('2026-09-01', 200, 5)], '2027-01-10', 5)).toBe(92.5);
  expect(startWeight(bench, [at('2026-09-01', 200, 5)], '2027-01-10', 5)).toBeUndefined();
  expect(startWeight(burpee, [], '2027-01-10', 5)).toBeUndefined();
});

test('어림한 무게가 없으면 시작 횟수 이상 했던 지난 무게를 쓰고, 더 적게 했던 무게는 비워 둔다', () => {
  const r = R(item(bench, { targetSets: 2, startReps: 12 }));
  const last = (reps: number) => entry('2027-01-05', { exercises: [block(bench.id, [w(60, reps)])] });
  expect(fill(r, [last(15)])).toEqual([[w(60, 12), w(60, 12)]]);
  expect(fill(r, [last(5)])[0][0].weightKg).toBeUndefined();
});
