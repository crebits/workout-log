import { arrange, blockKey, formatResult, losesInRounds, newSession, resizeReps, roundsPlan, sessionOf, toRounds, unwrap, wrap } from '../../src/workout/sessions';
import { findLast, lastResult } from '../../src/workout/lookup';
import { buildPrefill } from '../../src/workout/prefill';
import { chartSeries } from '../../src/workout/series';
import { computePRs, newPRs } from '../../src/workout/records';
import { computeStatus } from '../../src/workout/status';
import { lastHint, quickDefaults } from '../../src/workout/quickAdd';
import type { Entry, Session, SessionKind, WorkoutSet } from '../../src/types';
import { ex, routine, entry, block, w, settings } from '../fixtures';

const bench = ex({ name: '벤치' });
const swing = ex({ name: '스윙' });
const exMap = new Map([bench, swing].map((e) => [e.id, e]));
const sess = (id: string, kind: SessionKind, p: Partial<Session> = {}): Session => ({ id, kind, mode: 'sets', ...p });
const inS = (sessionId: string, exId: string, sets: WorkoutSet[], order = 0) => ({ ...block(exId, sets, order), sessionId });
const item = (exerciseId: string, order: number, sessionId?: string) => ({ exerciseId, order, targetRepsMin: 6, targetRepsMax: 8, ...(sessionId ? { sessionId } : {}) });

describe('세션 규칙', () => {
  test('종류별 처음 입력 방식', () => {
    for (const k of ['general', 'warmup', 'strength'] as const) expect(newSession(k).mode).toBe('sets');
    for (const k of ['superset', 'circuit', 'metcon'] as const) expect(newSession(k)).toMatchObject({ mode: 'rounds', rounds: 3 });
    expect(newSession('cardio')).toMatchObject({ mode: 'rounds', rounds: 1 });
  });
  test('정렬: 세션 없음이 맨 앞, 세션 순서대로, 없는 세션 표시는 지운다', () => {
    const out = arrange([sess('a', 'strength'), sess('b', 'circuit')], [inS('b', 'x', []), inS('gone', 'y', []), inS('a', 'z', [])]);
    expect(out.map((b) => [b.exerciseId, b.sessionId, b.order])).toEqual([['y', undefined, 0], ['z', 'a', 1], ['x', 'b', 2]]);
    expect(sessionOf([], { sessionId: 'gone' })).toBeUndefined();
  });
  test('같은 운동도 세션이 다르면 키가 다르다', () => {
    expect(blockKey(inS('a', 'x', []))).not.toBe(blockKey(inS('b', 'x', [])));
    expect(blockKey(block('x', []))).toBe('x');
  });
  test('라운드에 맞추기: 무게는 첫 세트, 횟수는 라운드별로 두고 모자라면 마지막 값', () => {
    expect(toRounds([w(40, 10, true), w(80, 8), w(70, 6)], 3)).toEqual([w(80, 8), w(80, 6), w(80, 6)]);
    expect(toRounds([w(43, 21), w(43, 15), w(43, 9)], 2)).toEqual([w(43, 21), w(43, 15)]);
    expect(toRounds([{ isWarmup: false, durationSec: 60 }, { isWarmup: false, durationSec: 90 }], 2, true)).toEqual(Array(2).fill({ isWarmup: false, durationSec: 60 }));
    expect(toRounds([], 2)).toEqual([{ isWarmup: false }, { isWarmup: false }]);
  });
  test('값을 잃는지: 무게가 다르거나 줄거나 워밍업이 있으면. 횟수만 다르면 잃지 않는다', () => {
    expect(losesInRounds([w(80, 8), w(80, 8)], 5)).toBe(false);
    expect(losesInRounds([w(80, 8), w(80, 7)], 5)).toBe(false);
    expect(losesInRounds([w(80, 8), w(75, 8)], 5)).toBe(true);
    expect(losesInRounds([w(80, 8), w(80, 8)], 1)).toBe(true);
    expect(losesInRounds([w(80, 8, true), w(80, 8)], 3)).toBe(true);
  });
  test('라운드 수는 본 세트가 가장 많은 운동 기준, 개수가 다르면 확인 필요', () => {
    expect(roundsPlan([block('x', [w(1, 1), w(1, 1)]), block('y', [w(2, 2), w(2, 2)])])).toEqual({ rounds: 2, loses: false });
    expect(roundsPlan([block('x', [w(1, 1)]), block('y', [w(2, 2), w(2, 2)])])).toEqual({ rounds: 2, loses: true });
    expect(roundsPlan([])).toEqual({ rounds: 3, loses: false });
  });
  test('세션 없는 기록은 기본 세션으로 읽고, 기본 세션 하나뿐이면 세션 없이 저장한다', () => {
    const plain = [block('x', [w(1, 1)])];
    const read = wrap(undefined, plain);
    expect(read.sessions).toEqual([{ id: 'base', kind: 'general', mode: 'sets' }]);
    expect(read.items[0].sessionId).toBe('base');
    expect(unwrap(read.sessions, read.items)).toEqual({ sessions: undefined, items: plain });
    // 종류나 방식을 바꾸거나 세션이 더 있으면 그대로 저장
    expect(unwrap([{ ...read.sessions[0], kind: 'strength' }], read.items).sessions).toHaveLength(1);
    expect(unwrap([...read.sessions, sess('c', 'circuit')], read.items).sessions).toHaveLength(2);
    // 섞여 있으면 기본 세션을 맨 앞에 만든다
    expect(wrap([sess('c', 'circuit')], [inS('c', 'y', []), block('x', [])]).items.map((b) => b.sessionId)).toEqual(['base', 'c']);
  });
  test('공통 횟수 길이 맞추기', () => {
    expect(resizeReps([21, 15, 9], 5)).toEqual([21, 15, 9, 9, 9]);
    expect(resizeReps([21, 15, 9], 2)).toEqual([21, 15]);
    expect(resizeReps([], 2)).toEqual([null, null]);
  });
  test('메트콘 결과 표시', () => {
    expect(formatResult(sess('m', 'metcon', { mode: 'rounds', rounds: 5, result: { durationSec: 750 } }))).toBe('5라운드 · 12:30');
    expect(formatResult(sess('m', 'metcon', { mode: 'rounds', rounds: 7, result: { durationSec: 720, extraReps: 5 } }))).toBe('7라운드 +5회 · 12:00');
    expect(formatResult(sess('m', 'metcon'))).toBe('');
  });
});

describe('지난번 채우기', () => {
  const S = sess('s', 'strength'); const C = sess('c', 'circuit', { mode: 'rounds', rounds: 5 });
  const R = routine({ name: 'R', sessions: [S, C], items: [item(bench.id, 0, 's'), item(bench.id, 1, 'c')] });
  const run = (es: Entry[], r = R, deload = false, s = settings()) => buildPrefill({ routine: r, exercises: exMap, entries: es, date: '2026-12-20', deload, settings: s });

  test('같은 운동도 각자 자기 세션 기록으로, 라운드 수는 루틴 값', () => {
    const es = [entry('2026-12-10', { routineId: R.id, sessions: [S, { ...C, rounds: 6 }],
      exercises: [inS('s', bench.id, [w(80, 7), w(80, 6)]), inS('c', bench.id, Array(6).fill(w(40, 15)), 1)] })];
    const r = run(es);
    expect(r.sessions).toEqual([S, C]);
    expect(r.exercises[0].sets).toEqual([w(80, 7), w(80, 6)]);
    expect(r.exercises[1].sets).toEqual(Array(5).fill(w(40, 15)));
    expect(r.hints[`c:${bench.id}`]).toMatchObject({ lastRounds: 6, ready: false });
  });
  test('세션 도입 전 같은 루틴 기록에서 이어 채우고 올릴 차례도 판단', () => {
    const r = run([entry('2026-12-10', { routineId: R.id, exercises: [block(bench.id, [w(80, 8)])] })]);
    expect(r.exercises[0].sets).toEqual([w(82.5, 6)]);
    expect(r.hints[`s:${bench.id}`].ready).toBe(true);
    // 서킷은 올리지 않는다
    expect(r.exercises[1].sets[0]).toEqual(w(80, 8));
  });
  test('같은 루틴에 없으면 다른 루틴의 같은 종류 세션, 올릴 차례는 판단하지 않는다', () => {
    const es = [
      entry('2026-12-08', { routineId: 'other', sessions: [sess('s2', 'strength')], exercises: [inS('s2', bench.id, [w(90, 8)])] }),
      entry('2026-12-10', { routineId: 'other', sessions: [sess('c2', 'circuit')], exercises: [inS('c2', bench.id, [w(30, 20)])] }),
    ];
    const r = run(es);
    expect(r.exercises[0].sets).toEqual([w(90, 8)]);
    expect(r.exercises[1].sets[0]).toEqual(w(30, 20));
    expect(r.hints[`s:${bench.id}`].ready).toBe(false);
  });
  test('이전 기록을 끝까지 찾은 뒤에만 이후 기록을 본다', () => {
    const es = [
      entry('2026-12-10', { routineId: null, exercises: [block(bench.id, [w(70, 7)])] }),
      entry('2026-12-22', { routineId: R.id, sessions: [S], exercises: [inS('s', bench.id, [w(99, 7)])] }),
    ];
    expect(run(es).exercises[0].sets).toEqual([w(70, 7)]);
    expect(run(es.slice(1)).hints[`s:${bench.id}`]).toMatchObject({ after: true, ready: false });
  });
  test('세션 없는 루틴은 세션 있는 기록에서 워밍업과 섞지 않고 스트렝스를 쓴다', () => {
    const plain = routine({ name: 'P', items: [item(bench.id, 0)] });
    const es = [entry('2026-12-10', { routineId: plain.id, sessions: [sess('w', 'warmup'), S],
      exercises: [inS('w', bench.id, [w(40, 10)]), inS('s', bench.id, [w(80, 7)], 1)] })];
    expect(run(es, plain).exercises).toEqual([{ exerciseId: bench.id, order: 0, sets: [w(80, 7)] }]);
  });
  test('워밍업 기록은 워밍업 세션에만 채운다', () => {
    const es = [entry('2026-12-10', { sessions: [sess('w', 'warmup')], exercises: [inS('w', bench.id, [w(40, 10)])] })];
    expect(run(es).exercises[0].sets).toEqual([{ isWarmup: false }]);
    expect(findLast(es, bench.id, '2026-12-20', { session: { id: 'x', kind: 'warmup' } })?.blocks[0].sets).toEqual([w(40, 10)]);
  });
  test('디로드: 라운드 수와 무게를 줄이고 워밍업 세션은 그대로', () => {
    const W = sess('w', 'warmup');
    const r2 = routine({ name: 'D', sessions: [W, C], items: [item(bench.id, 0, 'w'), item(swing.id, 1, 'c')] });
    const es = [entry('2026-12-10', { routineId: r2.id, sessions: [W, C],
      exercises: [inS('w', bench.id, [w(40, 10), w(40, 10)]), inS('c', swing.id, Array(5).fill(w(20, 15)), 1)] })];
    const r = run(es, r2, true, settings({ deloadWeightReduction: 0.5 }));
    expect(r.exercises[0].sets).toEqual([w(40, 10), w(40, 10)]);
    expect(r.sessions![1].rounds).toBe(3);
    expect(r.exercises[1].sets).toEqual(Array(3).fill(w(10, 15)));
  });
  test('21-15-9: 공통 횟수를 따르는 운동과 따로 적은 운동', () => {
    const M = sess('m', 'metcon', { mode: 'rounds', rounds: 3, reps: [21, 15, 9] });
    const r2 = routine({ name: 'F', sessions: [M], items: [item(bench.id, 0, 'm'), { ...item(swing.id, 1, 'm'), ownReps: true }] });
    const es = [entry('2026-12-10', { routineId: r2.id, sessions: [M], exercises: [inS('m', bench.id, [w(40, 5)]), inS('m', swing.id, [w(16, 30), w(16, 20), w(16, 10)], 1)] })];
    const r = run(es, r2);
    expect(r.exercises[0].sets).toEqual([w(40, 21), w(40, 15), w(40, 9)]);
    expect(r.exercises[1]).toMatchObject({ ownReps: true, sets: [w(16, 30), w(16, 20), w(16, 10)] });
    const d = run(es, r2, true);
    expect(d.sessions![0]).toMatchObject({ rounds: 2, reps: [21, 15] });
    expect(d.exercises[0].sets.map((s) => s.reps)).toEqual([21, 15]);
  });
  test('루틴의 공통 횟수가 비어 있으면 지난번 횟수를 채운다', () => {
    const M = sess('m', 'metcon', { mode: 'rounds', rounds: 2, reps: [null, null] });
    const r2 = routine({ name: 'F', sessions: [M], items: [item(bench.id, 0, 'm')] });
    const r = run([entry('2026-12-10', { routineId: r2.id, sessions: [M], exercises: [inS('m', bench.id, [w(40, 12), w(40, 10)])] })], r2);
    expect(r.exercises[0].sets).toEqual([w(40, 12), w(40, 10)]);
    expect(r.sessions![0].reps).toBeUndefined();
  });
  test('슈퍼세트라도 공통 횟수를 따르면 무게를 올리지 않는다', () => {
    const U = sess('u', 'superset', { mode: 'rounds', rounds: 2, reps: [10, 8] });
    const r2 = routine({ name: 'U', sessions: [U], items: [item(bench.id, 0, 'u')] });
    const r = run([entry('2026-12-10', { routineId: r2.id, sessions: [U], exercises: [inS('u', bench.id, [w(40, 10), w(40, 8)])] })], r2);
    expect(r.exercises[0].sets).toEqual([w(40, 10), w(40, 8)]);
    expect(r.hints[`u:${bench.id}`].ready).toBe(false);
  });
  test('기본 세션은 세션 없이 저장된 더 최근 기록과 같은 자리로 본다', () => {
    const B = sess('base', 'general');
    const r2 = routine({ name: 'B', sessions: [B, C], items: [item(bench.id, 0, 'base')] });
    const es = [
      entry('2026-12-08', { routineId: r2.id, sessions: [B, C], exercises: [inS('base', bench.id, [w(70, 7)])] }),
      entry('2026-12-10', { routineId: r2.id, exercises: [block(bench.id, [w(80, 7)])] }),
    ];
    expect(run(es, r2).exercises[0].sets).toEqual([w(80, 7)]);
  });
  test('직접 추가: 같은 종류 세션을 먼저 찾는다', () => {
    const es = [
      entry('2026-12-08', { sessions: [C], exercises: [inS('c', bench.id, Array(5).fill(w(40, 15)))] }),
      entry('2026-12-10', { exercises: [block(bench.id, [w(80, 8)])] }),
    ];
    const t = { session: { id: 'new', kind: 'circuit' as const } };
    expect(lastHint(bench, es, '2026-12-20', t)).toMatchObject({ lastDate: '2026-12-08', lastRounds: 5 });
    expect(quickDefaults(bench, es, '2026-12-20', t)).toMatchObject({ weightKg: 40, count: 15 });
    expect(quickDefaults(bench, es, '2026-12-20')).toMatchObject({ weightKg: 80 });
  });
});

describe('메트콘 지난번 결과', () => {
  const M = sess('m', 'metcon', { mode: 'rounds', rounds: 5 });
  const R = routine({ name: 'R', sessions: [M], items: [item(swing.id, 0, 'm')] });
  const past = (date: string, id: string, exId: string, durationSec: number, routineId: string | null) => entry(date, { routineId,
    sessions: [{ ...M, id, result: { durationSec } }], exercises: [inS(id, exId, [w(16, 10)])] });
  test('루틴 세션은 같은 루틴·같은 세션에서만', () => {
    const es = [past('2026-12-01', 'm', swing.id, 790, R.id), past('2026-12-05', 'z', swing.id, 600, null)];
    expect(lastResult(M, [inS('m', swing.id, [])], R, es, '2026-12-20')).toBe('5라운드 · 13:10');
  });
  test('직접 추가한 메트콘은 운동 구성이 같을 때만', () => {
    const es = [past('2026-12-01', 'a', swing.id, 790, null), past('2026-12-05', 'b', bench.id, 600, null)];
    expect(lastResult({ ...M, id: 'n' }, [inS('n', swing.id, [])], undefined, es, '2026-12-20')).toBe('5라운드 · 13:10');
    expect(lastResult({ ...M, id: 'n' }, [inS('n', swing.id, []), inS('n', bench.id, [])], undefined, es, '2026-12-20')).toBe('');
    expect(lastResult({ ...M, id: 'n' }, [], undefined, es, '2026-12-20')).toBe('');
  });
});

describe('최고 기록·정체', () => {
  test('워밍업 세션은 최고 기록과 그래프에서 빠지고 서킷은 들어간다', () => {
    const e = entry('2026-12-10', { sessions: [sess('w', 'warmup'), sess('c', 'circuit')],
      exercises: [inS('w', bench.id, [w(200, 10)]), inS('c', bench.id, [w(40, 12)], 1)] });
    expect(computePRs(bench, [e]).maxWeight?.value).toBe(40);
    expect(chartSeries(bench, [e], 'e1rm')).toEqual([{ date: '2026-12-10', value: 56 }]);
    const prev = entry('2026-12-01', { exercises: [block(bench.id, [w(30, 5)])] });
    expect(newPRs(bench, { ...e, exercises: [e.exercises[0]] }, [prev])).toEqual([]);
    expect(newPRs(bench, { ...e, exercises: [e.exercises[1]] }, [prev])).toContain('maxWeight');
  });

  const stalled = (r: ReturnType<typeof routine>, es: Entry[]) => computeStatus([r], es, '2026-12-20', settings(), exMap).stalledCount;
  const days = ['2026-12-01', '2026-12-02', '2026-12-03'];
  test('두 세션의 같은 운동은 따로 보고 서킷은 보지 않는다', () => {
    const S = sess('s', 'strength'); const U = sess('u', 'superset'); const C = sess('c', 'circuit');
    const r = routine({ name: 'R', sessions: [S, U, C], items: [item(bench.id, 0, 's'), item(bench.id, 1, 'u'), item(bench.id, 2, 'c')] });
    const es = days.map((d, i) => entry(d, { routineId: r.id, sessions: [S, U, C],
      exercises: [inS('s', bench.id, [w(80, 7)]), inS('u', bench.id, [w(50 + i, 7)], 1), inS('c', bench.id, [w(30, 5)], 2)] }));
    expect(stalled(r, es)).toBe(1);
  });
  test('공통 횟수를 따르는 운동은 정체로 세지 않는다', () => {
    const U = sess('u', 'superset', { mode: 'rounds', rounds: 3, reps: [21, 15, 9] });
    const r = routine({ name: 'R', sessions: [U], items: [{ ...item(bench.id, 0, 'u'), targetRepsMin: 20, targetRepsMax: 25 }] });
    const es = days.map((d) => entry(d, { routineId: r.id, sessions: [U], exercises: [inS('u', bench.id, [w(40, 21), w(40, 15), w(40, 9)])] }));
    expect(stalled(r, es)).toBe(0);
    expect(stalled({ ...r, items: [{ ...r.items[0], ownReps: true }] }, es)).toBe(1);
  });
  test('세션 도입 전 기록은 앞 세션에만 이어 센다', () => {
    const S = sess('s', 'strength'); const U = sess('u', 'superset');
    const r = routine({ name: 'R', sessions: [S, U], items: [item(bench.id, 0, 's'), item(bench.id, 1, 'u')] });
    const es = [
      ...days.slice(0, 2).map((d) => entry(d, { routineId: r.id, exercises: [block(bench.id, [w(80, 7)])] })),
      entry(days[2], { routineId: r.id, sessions: [S, U], exercises: [inS('s', bench.id, [w(80, 7)]), inS('u', bench.id, [w(80, 7)], 1)] }),
    ];
    expect(stalled(r, es)).toBe(1);
  });
});
