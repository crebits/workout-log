import type { WorkoutLog } from '../../src/ai/inbox';
import type { EntryDraft } from '../../src/data/repo';
import { alreadyIn, guessRoutine, matchName, mergeLog } from '../../src/workout/receive';
import { block, entry, ex, routine, w } from '../fixtures';

const bench = ex({ name: '벤치프레스' }); const dumbbell = ex({ name: '덤벨 벤치프레스' });
const pull = ex({ name: '풀업', type: 'bodyweight' }); const run = ex({ name: '러닝', type: 'cardio' }); const plank = ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' });
const all = [bench, dumbbell, pull, run, plank];
type Ex = WorkoutLog['exercises'][number];
const X = (sets: Ex['sets'], section: Ex['section'] = 'general'): Ex => ({ name: 'x', section, sets });
const L = (exercises: Ex[], memo = ''): WorkoutLog => ({ date: '2027-01-01', memo, exercises });
const set60 = X([{ weight_kg: 60, reps: 8 }]);
const opt = { routineId: null, isDeload: false, prefilled: {} };
const D = (p: Partial<EntryDraft> = {}): EntryDraft => ({ date: '2027-01-01', routineId: null, isDeload: false, memo: '', exercises: [], ...p });

test('이름을 맞추고, 똑같지 않으면 확인이 필요하다고 한다', () => {
  const find = (name: string, aliases = {}) => { const m = matchName(name, all, [], aliases, '2027-01-01'); return [m.exercise?.name, m.sure]; };
  expect(find('벤치 프레스')).toEqual(['벤치프레스', true]);
  expect(find('벤치')).toEqual(['벤치프레스', false]);
  expect(find('턱걸이')).toEqual([undefined, false]);
  expect(find('턱걸이', { 턱걸이: pull.id })).toEqual(['풀업', true]);
  expect(find('턱걸이', { 턱걸이: '지운 운동' })).toEqual([undefined, false]);
});
test('운동 종류에 맞는 칸에 넣는다', () => {
  const d = mergeLog(undefined, L([X([{ weight_kg: 40, reps: 10, warmup: true }, { weight_kg: 60, reps: 8 }]), X([{ weight_kg: 5, reps: 6 }, { reps: 5 }]), X([{ duration_sec: 1800, distance_km: 5 }]), X([{ duration_sec: 60 }])], '가벼웠다'), [bench, pull, run, plank], opt);
  expect(d).toEqual({ ...D({ memo: '가벼웠다' }), sessions: undefined, exercises: [
    block(bench.id, [w(40, 10, true), w(60, 8)], 0), block(pull.id, [{ isWarmup: false, addedWeightKg: 5, reps: 6 }, { isWarmup: false, reps: 5 }], 1),
    block(run.id, [{ isWarmup: false, durationSec: 1800, distanceKm: 5 }], 2), block(plank.id, [{ isWarmup: false, durationSec: 60 }], 3),
  ] });
});
test('이미 적은 운동은 뒤에 잇고 메모와 루틴은 남긴다', () => {
  const d = mergeLog(D({ routineId: 'r', memo: '아침', exercises: [block(bench.id, [w(50, 10)])] }), L([set60], '저녁'), [bench], { ...opt, routineId: 'r' });
  expect(d.exercises).toEqual([block(bench.id, [w(50, 10), w(60, 8)])]);
  expect(d).toMatchObject({ routineId: 'r', memo: '아침\n저녁' });
});
test('미리 채우기만 한 운동은 받은 값으로 바꾼다', () => {
  const sets = [w(50, 10), w(50, 10)];
  const d = mergeLog(D({ exercises: [block(bench.id, sets)] }), L([set60, set60]), [bench, bench], { ...opt, prefilled: { [`base:${bench.id}`]: JSON.stringify(sets) } });
  expect(d.exercises).toEqual([block(bench.id, [w(60, 8), w(60, 8)])]);
});
test('스트렝스 세션에 있는 운동이면 그곳에 잇고, 라운드 세션에는 섞지 않는다', () => {
  const at = (mode: 'sets' | 'rounds') => mergeLog(D({ sessions: [{ id: 's', kind: 'strength', mode, ...(mode === 'rounds' ? { rounds: 1 } : {}) }], exercises: [{ ...block(bench.id, [w(50, 5)]), sessionId: 's' }] }), L([set60]), [bench], opt);
  expect(at('sets').exercises).toEqual([{ ...block(bench.id, [w(50, 5), w(60, 8)]), sessionId: 's' }]);
  expect(at('rounds').exercises.map((b) => b.sets.length)).toEqual([1, 1]);
  expect(at('rounds').sessions).toHaveLength(2);
});
test('이어진 서킷은 한 세션으로, 세트 수가 같으면 라운드로 적는다', () => {
  const three = [{ reps: 10 }, { reps: 10 }, { reps: 10 }];
  const same = mergeLog(undefined, L([set60, X(three, 'circuit'), X(three, 'circuit')]), [bench, pull, plank], opt);
  expect(same.sessions?.map((s) => [s.kind, s.mode, s.rounds])).toEqual([['general', 'sets', undefined], ['circuit', 'rounds', 3]]);
  expect(new Set(same.exercises.slice(1).map((b) => b.sessionId)).size).toBe(1);
  const mixed = mergeLog(undefined, L([X(three, 'circuit'), X([{ reps: 10 }], 'circuit')]), [pull, plank], opt);
  expect(mixed.sessions?.map((s) => [s.kind, s.mode])).toEqual([['circuit', 'sets']]);
});
test('이미 같은 세트가 있는 운동을 알려준다', () => {
  expect(alreadyIn(D({ exercises: [block(bench.id, [w(40, 10), w(60, 8)])] }), L([set60, X([{ reps: 5 }])]), [bench, pull])).toEqual(['벤치프레스']);
  expect(alreadyIn(undefined, L([set60]), [bench])).toEqual([]);
});
test('운동이 절반 넘게 겹치는 루틴을 고르되 다음 차례를 먼저 본다', () => {
  const item = (e: { id: string }, order = 0) => ({ exerciseId: e.id, order, targetRepsMin: 8, targetRepsMax: 10 });
  const a = routine({ name: 'A', items: [item(bench), item(pull, 1)] }); const b = routine({ name: 'B', order: 1, items: [item(bench), item(pull, 1)] }); const c = routine({ name: 'C', order: 2, items: [item(run)] });
  expect(guessRoutine([a, b, c], [bench, pull], b.id)).toBe(b.id);
  expect(guessRoutine([a, b, c], [run], b.id)).toBe(c.id);
  expect(guessRoutine([a, b, c], [plank], b.id)).toBeNull();
  expect(guessRoutine([{ ...a, archivedAt: 1 }], [bench], a.id)).toBeNull();
});
test('휴식으로 적힌 날도 운동이 든 일지가 된다', () => {
  expect(mergeLog(D({ routineId: 'rest', isDeload: true }), L([set60]), [bench], { ...opt, routineId: null }).routineId).toBeNull();
  expect(entry('2027-01-01').exercises).toEqual([]);
});
test('똑같은 이름이 있으면 기억한 별칭보다 먼저다', () => {
  expect(matchName('벤치프레스', all, [], { 벤치프레스: dumbbell.id }, '2027-01-01')).toEqual({ exercise: bench, sure: true });
});
test('라운드 세션에 미리 채우기만 한 운동도 남지 않는다', () => {
  const sets = [w(50, 10), w(50, 10), w(50, 10)];
  const base = D({ sessions: [{ id: 's', kind: 'superset', mode: 'rounds', rounds: 3 }], exercises: [{ ...block(bench.id, sets), sessionId: 's' }] });
  const prefilled = { [`s:${bench.id}`]: JSON.stringify(sets) };
  const three = Array.from({ length: 3 }, () => ({ weight_kg: 60, reps: 8 }));
  for (const section of ['general', 'superset'] as const) {
    const d = mergeLog(base, L([X(three, section)]), [bench], { ...opt, prefilled });
    expect(d.exercises).toEqual([{ ...block(bench.id, [w(60, 8), w(60, 8), w(60, 8)]), sessionId: 's' }]);
  }
  for (const log of [L([X(three.slice(1))]), L([X(three, 'circuit')])]) {
    const d = mergeLog(base, log, [bench], { ...opt, prefilled });
    expect(d.exercises).toHaveLength(1);
    expect(d.exercises[0].sets[0]).toEqual(w(60, 8));
    expect(d.sessions?.some((s) => s.id === 's') ?? false).toBe(false);
  }
});
test('묶음 번호가 다르면 이어진 슈퍼세트를 나눈다', () => {
  const s = (group: number): Ex => ({ ...X([{ reps: 10 }], 'superset'), group });
  const d = mergeLog(undefined, L([s(1), s(1), s(2), s(2)]), [bench, pull, dumbbell, plank], opt);
  expect(d.sessions).toHaveLength(2);
  expect(d.exercises.map((b) => d.sessions!.findIndex((x) => x.id === b.sessionId))).toEqual([0, 0, 1, 1]);
});
test('운동에 적을 칸이 없는 값은 메모에 남긴다', () => {
  const d = mergeLog(undefined, L([X([{ weight_kg: 24, distance_km: 0.04 }]), X([{ reps: 50 }]), set60], '힘들었다'), [dumbbell, run, bench], opt);
  expect(d.memo).toBe('힘들었다\n덤벨 벤치프레스: 24kg 0.04km\n러닝: 50회');
});
describe('메트콘', () => {
  const M = (...metcons: NonNullable<WorkoutLog['metcons']>): WorkoutLog => ({ ...L([]), metcons });
  const amrap = { name: 'A1', type: 'amrap' as const, time_sec: 720, exercises: [{ name: '푸쉬업', reps: 10 }, { name: '풀업', amount_text: '3~5회' }] };
  const push = ex({ name: '푸쉬업', type: 'bodyweight' });
  test('라운드 수를 알면 라운드와 시간, 남은 횟수를 제 칸에 넣는다', () => {
    const d = mergeLog(undefined, M({ ...amrap, rounds: 3, extra_reps: 5 }), [push, pull], opt);
    expect(d.sessions).toEqual([{ id: expect.any(String), kind: 'metcon', mode: 'rounds', rounds: 3, result: { durationSec: 720, extraReps: 5 } }]);
    expect(d.exercises.map((b) => b.sets)).toEqual([Array(3).fill({ isWarmup: false, reps: 10 }), Array(3).fill({ isWarmup: false })]);
    expect(d.memo).toBe('메트콘 A1 · 12분 AMRAP · 풀업 3~5회');
  });
  test('라운드 수를 모르면 구성만 한 번 적는다', () => {
    const d = mergeLog(undefined, M(amrap), [push, pull], opt);
    expect(d.sessions).toMatchObject([{ kind: 'metcon', mode: 'sets', result: { durationSec: 720 } }]);
    expect(d.sessions![0].rounds).toBeUndefined();
    expect(d.exercises.map((b) => b.sets.length)).toEqual([1, 1]);
  });
  test('21-15-9는 공통 횟수로 적는다', () => {
    const r = [21, 15, 9];
    const d = mergeLog(undefined, M({ name: '', type: 'for_time', time_sec: 500, rounds: 3, exercises: [{ name: 'a', weight_kg: 40, reps_by_round: r }, { name: 'b', reps_by_round: r }] }), [bench, pull], opt);
    expect(d.sessions).toMatchObject([{ mode: 'rounds', rounds: 3, reps: r }]);
    expect(d.exercises[0].sets).toEqual([w(40, 21), w(40, 15), w(40, 9)]);
  });
  test('메트콘이 둘이면 세션도 둘이고, 앞의 운동과 섞이지 않는다', () => {
    const d = mergeLog(undefined, { ...L([set60]), metcons: [{ ...amrap, rounds: 2 }, { ...amrap, name: 'A2' }] }, [bench, push, pull, push, pull], opt);
    expect(d.sessions?.map((s) => [s.kind, s.mode])).toEqual([['general', 'sets'], ['metcon', 'rounds'], ['metcon', 'sets']]);
    expect(d.exercises).toHaveLength(5);
  });
  test('한 라운드에 같은 운동이 두 번이면 세트별로 적고 라운드 수는 메모에 남긴다', () => {
    const d = mergeLog(undefined, M({ name: '', rounds: 2, exercises: [{ name: 'a', distance_km: 0.4 }, { name: 'b', reps: 10 }, { name: 'a', distance_km: 0.2 }] }), [run, push, run], opt);
    expect(d.sessions).toMatchObject([{ mode: 'sets' }]);
    expect(d.exercises.find((b) => b.exerciseId === run.id)!.sets.map((s) => s.distanceKm)).toEqual([0.4, 0.4, 0.2, 0.2]);
    expect(d.memo).toBe('메트콘 2라운드');
  });
  test('미리 채우기만 한 메트콘은 받은 것으로 바꾼다', () => {
    const sets = [{ isWarmup: false, reps: 8 }];
    const d = mergeLog(D({ sessions: [{ id: 'm', kind: 'metcon', mode: 'rounds', rounds: 1 }], exercises: [{ ...block(push.id, sets), sessionId: 'm' }] }), M({ ...amrap, rounds: 1 }), [push, pull], { ...opt, prefilled: { [`m:${push.id}`]: JSON.stringify(sets) } });
    expect(d.sessions).toMatchObject([{ kind: 'metcon', result: { durationSec: 720 } }]);
    expect(d.exercises).toHaveLength(2);
  });
});
