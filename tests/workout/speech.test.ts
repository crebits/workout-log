import { applySpeech, canApply, interpret, isSpeech, itemKey, type SpeechContext } from '../../src/workout/speech';
import { koreanNumber, splitReps, splitScheme } from '../../src/workout/speechTokens';
import type { EntryExercise, Session, WorkoutSet } from '../../src/types';
import { entry, ex, w } from '../fixtures';

const DAY = '2026-12-25';
const bench = ex({ name: '벤치프레스' }); const incline = ex({ name: '인클라인 벤치프레스' });
const dead = ex({ name: '데드리프트' }); const squat = ex({ name: '바벨 스쿼트' });
const side = ex({ name: '사이드 래터럴 레이즈' }); const thruster = ex({ name: '쓰러스터' });
const push = ex({ name: '푸시업', type: 'bodyweight' }); const pull = ex({ name: '풀업', type: 'bodyweight' }); const burpee = ex({ name: '버피', type: 'bodyweight' });
const plank = ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' }); const run = ex({ name: '러닝', type: 'cardio' });
const leg45 = ex({ name: '45도 레그프레스' }); const back = ex({ name: '백 익스텐션', type: 'bodyweight' });
const all = [bench, incline, dead, squat, side, thruster, push, pull, burpee, plank, run, leg45, back];
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const C: Session = { id: 'c', kind: 'circuit', mode: 'rounds', rounds: 3 };
const M: Session = { id: 'm', kind: 'metcon', mode: 'rounds', rounds: 3 };
const at = (sessionId: string, exerciseId: string, sets: WorkoutSet[], p: Partial<EntryExercise> = {}): EntryExercise => ({ exerciseId, sessionId, order: 0, sets, ...p });
const r = (...n: number[]): WorkoutSet[] => n.map((reps) => ({ isWarmup: false, reps }));

const ctx = (p: Partial<SpeechContext> = {}): SpeechContext => ({ exercises: all, entries: [], date: DAY, sessions: [BASE], blocks: [], sessionId: 'base', ...p });
const say = (text: string, p?: Partial<SpeechContext>) => interpret(text, ctx(p));
const one = (text: string, p?: Partial<SpeechContext>) => { const { groups, unknown } = say(text, p); expect(groups).toHaveLength(1); expect(groups[0].items).toHaveLength(1); return { ...groups[0].items[0], unknown }; };
const commit = (text: string, p: Partial<SpeechContext> = {}, append: string[] = []) => {
  const c = ctx(p); const plan = interpret(text, c);
  expect(canApply(plan)).toBe(true);
  const keys = new Set(plan.groups.flatMap((g) => g.items.filter((i) => append.includes(i.exercise!.id)).map((i) => itemKey(g, i))));
  return applySpeech({ sessions: c.sessions, exercises: c.blocks }, plan, keys, (id) => all.find((e) => e.id === id));
};

describe('숫자 읽기', () => {
  test.each([['4333', [4, 3, 3, 3]], ['1088', [10, 8, 8]], ['12108', [12, 10, 8]], ['888', [8, 8, 8]], ['531', [5, 3, 1]], ['201510', [20, 15, 10]], ['100', [100]]])('%s', (raw, out) => {
    expect(splitReps(raw)).toEqual(out);
  });
  test('붙은 공통 횟수', () => {
    expect(splitScheme('21159')).toEqual([21, 15, 9]);
    expect(splitScheme('15129')).toEqual([15, 12, 9]);
    expect(splitScheme('4333')).toBeUndefined();
  });
  test.each([['육십', 60], ['백이십', 120], ['열두', 12], ['스무', 20], ['스물다섯', 25], ['세', 3], ['육십이점오', 62.5], ['이두', undefined], ['삼두', undefined], ['벤치', undefined], ['constructor', undefined]])('%s', (s, n) => {
    expect(koreanNumber(s)).toBe(n);
  });
});

describe('사용자가 준 예문', () => {
  test('벤치 60에 8회 3세트', () => {
    const i = one('벤치 60에 8회 3세트');
    expect(i.exercise).toBe(bench);
    expect(i.sets).toEqual([w(60, 8), w(60, 8), w(60, 8)]);
    expect(i.filled).toEqual([]);
    expect(i.unknown).toEqual([]);
  });
  test('서킷에 푸시업 12회, 사이드레터럴레이즈 20회,  스쿼트 20회  5라운드', () => {
    const entries = [entry('2026-12-20', { exercises: [{ exerciseId: side.id, order: 0, sets: [w(6, 15)] }, { exerciseId: squat.id, order: 1, sets: [w(60, 10), w(60, 8)] }] })];
    const d = commit('서킷에 푸시업 12회, 사이드레터럴레이즈 20회,  스쿼트 20회  5라운드', { entries });
    expect(d.sessions).toMatchObject([{ id: 'base' }, { kind: 'circuit', mode: 'rounds', rounds: 5 }]);
    expect(d.sessions[1].id).not.toContain('new');
    expect(d.exercises.map((b) => [b.exerciseId, b.sets])).toEqual([[push.id, r(20, 20, 20, 20, 20).map((s) => ({ ...s, reps: 12 }))], [side.id, Array(5).fill(w(6, 20))], [squat.id, Array(5).fill(w(60, 20))]]);
    expect(d.exercises.every((b) => b.sessionId === d.sessions[1].id)).toBe(true);
  });
  test.each(['데드리프트 130에 4333', '데드리프트 130에 4 3 3 3', '데드리프트 130에 4,333', '데드리프트 130kg 4333', '데드 130 4333', '데드리프트 백삼십에 사 삼 삼 삼', '데드리프트 130kg × 4,3,3,3'])('%s', (t) => {
    const i = one(t);
    expect(i.exercise).toBe(dead);
    expect(i.sets).toEqual([w(130, 4), w(130, 3), w(130, 3), w(130, 3)]);
    expect(i.unknown).toEqual([]);
  });
});

describe('설계 문서의 예', () => {
  test('벤치 80에 1088', () => expect(one('벤치 80에 1088').sets).toEqual([w(80, 10), w(80, 8), w(80, 8)]));
  test.each(['메트콘에 21 15 9 쓰러스터 43, 풀업', '메트콘에 21, 15, 9 쓰러스터 43kg 풀업', '메트콘 21159 쓰러스터 43 풀업'])('%s', (t) => {
    const d = commit(t);
    expect(d.sessions[1]).toMatchObject({ kind: 'metcon', rounds: 3, reps: [21, 15, 9] });
    expect(d.exercises.map((b) => b.sets)).toEqual([[w(43, 21), w(43, 15), w(43, 9)], r(21, 15, 9)]);
    expect(d.exercises.some((b) => b.ownReps)).toBe(false);
  });
  test('플랭크 60초 3세트', () => expect(one('플랭크 60초 3세트').sets).toEqual(Array(3).fill({ isWarmup: false, durationSec: 60 })));
  test('플랭크 1분 30초', () => expect(one('플랭크 1분 30초').sets[0]).toEqual({ isWarmup: false, durationSec: 90 }));
  test('러닝 30분 5킬로', () => expect(one('러닝 30분 5킬로').sets).toEqual([{ isWarmup: false, durationSec: 1800, distanceKm: 5 }]));
  test('벤치 육십에 여덟 번 세 세트', () => expect(one('벤치 육십에 여덟 번 세 세트').sets).toEqual(Array(3).fill(w(60, 8))));
  test('무게를 바꿔 가며 말한다', () => expect(one('벤치 60에 10회 80에 8회 2세트').sets).toEqual([w(60, 10), w(80, 8), w(80, 8)]));
  test('무게 운동에 31이 넘는 숫자 하나는 무게다', () => {
    const entries = [entry('2026-12-20', { exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 10), w(60, 8)] }] })];
    expect(one('벤치 65', { entries }).sets).toEqual([w(65, 10), w(65, 8)]);
    expect(one('푸시업 50').sets[0]).toEqual({ isWarmup: false, reps: 50 });
    expect(one('스쿼트 20').sets[0]).toEqual({ isWarmup: false, reps: 20 });
  });
});

describe('루틴으로 채운 값을 바꾸기', () => {
  const blocks = [at('base', bench.id, [w(40, 10, true), w(60, 10), w(60, 8), w(60, 8)])];
  test('무게만 말하면 횟수와 세트 수는 지금 값', () => {
    const i = one('벤치 65키로', { blocks });
    expect(i.filled).toEqual([{ what: '세트 수', from: 'now' }, { what: '횟수', from: 'now' }]);
    expect(commit('벤치 65키로', { blocks }).exercises[0].sets).toEqual([w(40, 10, true), w(65, 10), w(65, 8), w(65, 8)]);
  });
  test('횟수만 말하면 무게는 지금 값', () => expect(commit('벤치 12 10 8', { blocks }).exercises[0].sets.slice(1)).toEqual([w(60, 12), w(60, 10), w(60, 8)]));
  test('이어 붙이기', () => expect(commit('벤치 70에 5회 1세트', { blocks }, [bench.id]).exercises[0].sets).toEqual([...blocks[0].sets, w(70, 5)]));
  test('원래 일지는 건드리지 않는다', () => {
    const before = JSON.stringify(blocks);
    commit('벤치 70에 5회 1세트', { blocks }, [bench.id]);
    expect(JSON.stringify(blocks)).toBe(before);
  });
  test('유산소는 말한 값만 바꾼다', () => {
    const b = [at('base', run.id, [{ isWarmup: false, durationSec: 1200, distanceKm: 3 }])];
    expect(commit('러닝 25분', { blocks: b }).exercises[0].sets).toEqual([{ isWarmup: false, durationSec: 1500, distanceKm: 3 }]);
  });
});

describe('지난번 값', () => {
  test('무게와 세트 수를 채우고 표시한다', () => {
    const entries = [entry('2026-12-20', { exercises: [{ exerciseId: bench.id, order: 0, sets: [w(80, 8), w(80, 8)] }] })];
    const i = one('벤치 10회', { entries });
    expect(i.sets).toEqual([w(80, 10), w(80, 10)]);
    expect(i.filled).toEqual([{ what: '세트 수', from: 'last' }, { what: '무게', from: 'last' }]);
  });
  test('맨몸 추가 무게와 유산소 거리는 채우지 않는다', () => {
    const entries = [entry('2026-12-20', { exercises: [{ exerciseId: pull.id, order: 0, sets: [{ isWarmup: false, reps: 5, addedWeightKg: 10 }] }, { exerciseId: run.id, order: 1, sets: [{ isWarmup: false, durationSec: 1200, distanceKm: 3 }] }] })];
    expect(one('풀업 8회', { entries }).sets).toEqual(r(8));
    expect(one('러닝 25분', { entries }).sets).toEqual([{ isWarmup: false, durationSec: 1500 }]);
  });
  test('기록이 없으면 3세트, 무게가 없다고 알린다', () => {
    const i = one('벤치 10회');
    expect(i.sets).toEqual(r(10, 10, 10));
    expect(i.filled).toEqual([{ what: '세트 수', from: 'basic' }]);
    expect(i.notes[0]).toContain('무게');
  });
});

describe('이름 찾기', () => {
  test('오늘 있는 운동, 그다음 최근 운동을 고른다', () => {
    const entries = [entry('2026-12-24', { exercises: [{ exerciseId: incline.id, order: 0, sets: [w(50, 8)] }] })];
    expect(one('벤치 60에 8회', { entries }).exercise).toBe(incline);
    expect(one('벤치 60에 8회', { entries, blocks: [at('base', bench.id, [w(60, 8)])] }).exercise).toBe(bench);
    expect(one('벤치프레스 60에 8회', { entries }).exercise).toBe(bench);
  });
  test('직접 고른 운동을 쓴다', () => expect(one('벤치 60에 8회', { choices: { 벤치: incline.id } }).exercise).toBe(incline));
  test('조사·띄어쓰기·비슷한 소리', () => {
    expect(one('푸시업을 12회').exercise).toBe(push);
    expect(one('바벨스쿼트 60에 8회').exercise).toBe(squat);
    expect(one('스러스터 40에 8회').exercise).toBe(thruster);
  });
  test('숫자나 한글 숫자가 든 이름', () => {
    expect(one('45도 레그프레스 100에 10회 3세트')).toMatchObject({ exercise: leg45, sets: [w(100, 10), w(100, 10), w(100, 10)] });
    expect(one('백 익스텐션 15회').exercise).toBe(back);
    const two = say('푸시업 10회 백 익스텐션 15회').groups[0].items;
    expect(two.map((i) => i.exercise)).toEqual([push, back]);
  });
  test('쉼표 없이 이어 말한 운동을 나눈다', () => expect(say('메트콘 풀업 버피 10회').groups[0].items.map((i) => i.exercise)).toEqual([pull, burpee]));
  test('없는 이름은 추가할 수 없다', () => {
    const p = say('루마니안 데드리프트 80에 8회');
    expect(p.groups[0].items[0]).toMatchObject({ said: '루마니안 데드리프트', exercise: undefined });
    expect(canApply(p)).toBe(false);
  });
  test('못 알아들은 말을 돌려준다', () => {
    expect(say('벤치 60kg 5x5').unknown).toEqual(['5x5']);
    expect(say('러닝 30분 8회').unknown).toEqual(['8회']);
  });
});

describe('세션', () => {
  const sessions = [BASE, C, M];
  test('말한 종류가 있으면 그 세션, 없으면 칸의 세션', () => {
    expect(say('서킷에 푸시업 12회', { sessions }).groups[0].session.id).toBe('c');
    expect(say('푸시업 12회', { sessions, sessionId: 'm' }).groups[0].session.id).toBe('m');
    expect(say('벤치 60에 8회, 서킷에 푸시업 12회, 메트콘에 버피 10회', { sessions }).groups.map((g) => g.session.id)).toEqual(['base', 'c', 'm']);
  });
  test('라운드 수를 바꾸면 말하지 않은 운동도 맞춘다', () => {
    const d = commit('푸시업 12회 5라운드', { sessions, sessionId: 'c', blocks: [at('c', bench.id, [w(40, 10), w(40, 10), w(40, 10)])] });
    expect(d.sessions[1].rounds).toBe(5);
    expect(d.exercises.map((b) => b.sets.length)).toEqual([5, 5]);
  });
  test('5라운드 서킷에', () => expect(say('5라운드 서킷에 푸시업 12회').groups).toMatchObject([{ session: { kind: 'circuit', rounds: 5 } }]));
  test('세트별 세션을 라운드로 바꾸면 잃는 값을 알린다', () => {
    const blocks = [at('base', bench.id, [w(80, 8), w(70, 8)])];
    expect(say('푸시업 12회 2라운드', { blocks }).groups[0].loses).toBe(true);
    expect(say('푸시업 12회', { blocks }).groups[0].loses).toBe(false);
  });
  test('공통 횟수 세션에서 횟수를 따로 말하면 그 운동만 따로', () => {
    const s = { ...M, reps: [21, 15, 9] };
    const d = commit('쓰러스터 43, 버피 10회', { sessions: [BASE, s], sessionId: 'm' });
    expect(d.exercises).toMatchObject([{ sets: [w(43, 21), w(43, 15), w(43, 9)] }, { ownReps: true, sets: r(10, 10, 10) }]);
  });
  test('공통 횟수가 새로 생기면 이미 적은 횟수는 남는다', () => {
    const d = commit('21 15 9 쓰러스터 43', { sessions, sessionId: 'm', blocks: [at('m', burpee.id, r(10, 10, 10))] });
    expect(d.exercises[0]).toMatchObject({ exerciseId: burpee.id, ownReps: true, sets: r(10, 10, 10) });
  });
  test('빈 라운드 세션은 말한 횟수만큼 라운드를 잡는다', () => expect(say('서킷에 스쿼트 60에 10 8 6 4').groups[0]).toMatchObject({ session: { rounds: 4 }, items: [{ sets: [w(60, 10), w(60, 8), w(60, 6), w(60, 4)] }] }));
  test('메트콘 결과는 그대로 남는다', () => {
    const s = { ...M, result: { durationSec: 300 } };
    expect(commit('버피 10회', { sessions: [BASE, s], sessionId: 'm' }).sessions[1].result).toEqual({ durationSec: 300 });
  });
});

test('기록하는 말인지', () => {
  for (const t of ['벤치 60', '벤치 육십에 여덟 번', '푸시업 12회', '벤치\n스쿼트']) expect(isSpeech(t, all)).toBe(true);
  for (const t of ['벤치', '45도', '45도 레그프레스', '백 익', '이두 컬', '', '힙 쓰러스트']) expect(isSpeech(t, all)).toBe(false);
});
