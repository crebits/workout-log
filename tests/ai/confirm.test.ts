import { confirmReasons } from '../../src/ai/confirm';
import type { ParsedBout, ParsedItem, ParsedSession } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import { toPlan, type AiContext } from '../../src/ai/toPlan';
import type { Exercise, Session } from '../../src/types';
import { blockKey } from '../../src/workout/sessions';
import { block, entry, ex, w } from '../fixtures';

const bench = ex({ name: '벤치프레스' }); const incline = ex({ name: '인클라인 벤치프레스' }); const dead = ex({ name: '데드리프트' });
const push = ex({ name: '푸시업', type: 'bodyweight' }); const pull = ex({ name: '풀업', type: 'bodyweight' }); const burpee = ex({ name: '버피', type: 'bodyweight' });
const plank = ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' }); const run = ex({ name: '러닝', type: 'cardio' });
const all = [bench, incline, dead, push, pull, burpee, plank, run];
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const base: AiContext = {
  exercises: all, date: '2026-12-31', sessions: [BASE], sessionId: 'base',
  // 루틴이 미리 채운 값
  blocks: [{ ...block(bench.id, [w(62.5, 6), w(62.5, 6), w(62.5, 6)]), sessionId: 'base' }],
  entries: [entry('2026-12-28', { exercises: [block(bench.id, [w(60, 8), w(60, 8), w(60, 8)])] }), entry('2026-12-20', { exercises: [block(incline.id, [w(50, 8)])] })],
};
const reps = (weightKg: number | null, counts: number[], sets: number | null = null): ParsedBout => ({ weightKg, counts, unit: 'reps', distanceKm: null, sets });
const secs = (counts: number[], distanceKm: number | null = null, sets: number | null = null): ParsedBout => ({ weightKg: null, counts, unit: 'seconds', distanceKm, sets });
type It = [said: string, e: Exercise | null, bouts: ParsedBout[], more?: Partial<ParsedItem>];
interface More { ctx?: Partial<AiContext>; sessions?: ParsedSession[]; unknown?: string[] }
const reasons = (text: string, items: It[], more: More = {}) => {
  const ctx = { ...base, ...more.ctx };
  const { refs } = buildRequest(text, ctx);
  const res = {
    v: 1 as const, sessions: more.sessions ?? [], unknown: more.unknown ?? [],
    items: items.map(([said, e, bouts, m]): ParsedItem => ({ said, exercise: e && refs.exercises.indexOf(e) + 1, candidates: [], session: null, weightDeltaKg: null, bouts, ...m })),
  };
  return confirmReasons(text, res, toPlan(res, refs, ctx), ctx);
};
const codes = (...a: Parameters<typeof reasons>) => reasons(...a).map((r) => r.code);

describe('바로 기록한다', () => {
  test.each<[string, It[], More?]>([
    ['벤치 60에 8회 3세트', [['벤치', bench, [reps(60, [8], 3)]]]],
    ['벤치 육십에 여덟 번 세 세트', [['벤치', bench, [reps(60, [8], 3)]]]],
    ['벤치 60에 1088', [['벤치', bench, [reps(60, [10, 8, 8])]]]],
    ['벤치 60으로 여덟 개씩 세 번 했는데 마지막은 여섯 개', [['벤치', bench, [reps(60, [8, 8, 6], 3)]]]],
    ['벤치 60kg 5x5', [['벤치', bench, [reps(60, [5], 5)]]]],
    ['벤치 지난번보다 5키로 올려서 8개씩 3세트', [['벤치', bench, [reps(null, [8], 3)], { weightDeltaKg: 5 }]]],
    ['벤치 지난번보다 5키로 내려서 8개씩 3세트', [['벤치', bench, [reps(null, [8], 3)], { weightDeltaKg: -5 }]]],
    ['러닝 27분 30초 5킬로', [['러닝', run, [secs([1650], 5)]]]],
    ['러닝 1시간 5분', [['러닝', run, [secs([3900])]]]],
    ['러닝 400m 2분', [['러닝', run, [secs([120], 0.4)]]]],
    ['플랭크 1분씩 세 번', [['플랭크', plank, [secs([60], null, 3)]]]],
    ['벤치 1세트 50에 10회 2세트 60에 8회', [['벤치', bench, [reps(50, [10]), reps(60, [8])]]]],
    ['벤치 세 세트 했는데 60에 8개, 65에 6개, 70에 4개', [['벤치', bench, [reps(60, [8]), reps(65, [6]), reps(70, [4])]]]],
    ['벤치 60에 8개 7개 6개', [['벤치', bench, [reps(60, [8, 7, 6], 3)]]]],
    ['벤치 10회', [['벤치', bench, [reps(null, [10])]]]],
    ['1. 벤치 60에 8회 3세트\n2. 푸시업 20회 3세트', [['벤치', bench, [reps(60, [8], 3)]], ['푸시업', push, [reps(null, [20], 3)]]]],
    ['서킷에 푸시업 12회 버피 10회 5라운드', [['푸시업', push, [reps(null, [12])], { session: 'circuit' }], ['버피', burpee, [reps(null, [10])], { session: 'circuit' }]], { sessions: [{ session: 'circuit', rounds: 5, reps: null }] }],
    ['메트콘 21 15 9 버피', [['버피', burpee, [], { session: 'metcon' }]], { sessions: [{ session: 'metcon', rounds: null, reps: [21, 15, 9] }] }],
  ])('%s', (text, items, more) => expect(reasons(text, items, more)).toEqual([]));
});

describe('확인을 받는다', () => {
  test.each<[string, string, It[], string[], More?]>([
    ['세트 수를 빠뜨림', '벤치 60에 8회 3세트', [['벤치', bench, [reps(60, [8])]]], ['unused']],
    ['같은 횟수를 줄임', '벤치 60에 8개 8개 6개', [['벤치', bench, [reps(60, [8, 6])]]], ['unused']],
    ['없는 숫자를 지어냄', '벤치 60에 8회', [['벤치', bench, [reps(60, [8], 5)]]], ['invented']],
    ['1분을 1초로 읽음', '플랭크 1분 3세트', [['플랭크', plank, [secs([1], null, 3)]]], ['invented', 'unused']],
    ['빼기를 무시함', '벤치 -20kg 8회 3세트', [['벤치', bench, [reps(20, [8], 3)]]], ['invented', 'unused']],
    ['숫자 없는 운동을 빠뜨림', '풀업, 버피 10회', [['버피', burpee, [reps(null, [10])]]], ['missing']],
    ['횟수를 말하지 않음', '벤치 60', [['벤치', bench, [reps(60, [])]]], ['no-count']],
    ['너무 무거움', '벤치 600에 8회 3세트', [['벤치', bench, [reps(600, [8], 3)]]], ['heavy']],
    ['기록 없는 운동', '데드리프트 100에 5회 3세트', [['데드리프트', dead, [reps(100, [5], 3)]]], ['no-record']],
    ['횟수가 너무 많음', '푸시업 200회', [['푸시업', push, [reps(null, [200])]]], ['range']],
    ['오늘 이미 적은 운동', '벤치 60에 8회 3세트', [['벤치', bench, [reps(60, [8], 3)]]], ['touched'], { ctx: { touched: new Set([blockKey({ sessionId: 'base', exerciseId: bench.id })]) } }],
    ['못 알아들은 말', '벤치 60에 8회 3세트 어쩌고', [['벤치', bench, [reps(60, [8], 3)]]], ['unknown'], { unknown: ['어쩌고'] }],
    ['여러 운동에 맞음', '벤치 60에 8회 3세트', [['벤치', bench, [reps(60, [8], 3)]]], ['ambiguous'], { ctx: { blocks: [] } }],
  ])('%s', (_, text, items, want, more) => expect(codes(text, items, more)).toEqual(want));

  test('등록되지 않은 운동', () => expect(codes('루마니안 데드리프트 80에 8회 3세트', [['루마니안 데드리프트', dead, [reps(80, [8], 3)]]])).toContain('no-exercise'));
  test('아무것도 찾지 못함', () => expect(codes('오늘 힘들었다', [])).toContain('no-exercise'));
  test('라운드로 바뀌며 적은 값을 잃음', () => {
    expect(codes('푸시업 12회 5라운드', [['푸시업', push, [reps(null, [12])]]], { sessions: [{ session: null, rounds: 5, reps: null }] })).toContain('loses');
  });
  test('앱이 말한 값을 맞추느라 바꿈', () => {
    const r = codes('서킷에 푸시업 12회 4세트 3라운드', [['푸시업', push, [reps(null, [12], 4)], { session: 'circuit' }]], { sessions: [{ session: 'circuit', rounds: 3, reps: null }] });
    expect(r).toEqual(['adjusted']);
  });
  test('이유마다 한국어 문구가 있고 같은 이유는 한 번만', () => {
    const r = reasons('벤치 600에 8회, 데드리프트 7', [['벤치', bench, [reps(600, [])]], ['데드리프트', dead, [reps(100, [])]]]);
    expect(r.length).toBeGreaterThan(3);
    for (const x of r) expect(x.text).toMatch(/[가-힣]/);
    expect(new Set(r.map((x) => x.code)).size).toBe(r.length);
  });
});
