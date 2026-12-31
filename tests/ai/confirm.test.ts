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
const squat = ex({ name: '바벨 스쿼트' }); const legPress = ex({ name: '45도 레그프레스' });
const all = [bench, incline, dead, push, pull, burpee, plank, run, squat, legPress];
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const base: AiContext = {
  exercises: all, date: '2026-12-31', sessions: [BASE], sessionId: 'base',
  // 루틴이 미리 채운 값
  blocks: [{ ...block(bench.id, [w(62.5, 6), w(62.5, 6), w(62.5, 6)]), sessionId: 'base' }],
  entries: [entry('2026-12-28', { exercises: [block(bench.id, [w(60, 8), w(60, 8), w(60, 8)]), block(squat.id, [w(100, 5)]), block(legPress.id, [w(150, 10)])] }), entry('2026-12-20', { exercises: [block(incline.id, [w(50, 8)])] })],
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
    ['스쿼트 100에 8개 3세트 마지막은 6개', [['스쿼트', squat, [reps(100, [8, 8, 6], 3)]]]],
    ['스쿼트 100에 5개 3세트 하고 마지막 한 세트는 110으로 3개', [['스쿼트', squat, [reps(100, [5], 3), reps(110, [3])]]]],
    ['스쿼트 60에 10회 1세트 70에 8회 2세트', [['스쿼트', squat, [reps(60, [10], 1), reps(70, [8], 2)]]]],
    ['벤치 60 10개 8개', [['벤치', bench, [reps(60, [10]), reps(60, [8])]]]],
    ['스쿼트 100에 5번 5세트', [['스쿼트', squat, [reps(100, [5], 5)]]]],
    ['스쿼트 100으로 5개 하고 90으로 내려서 8개 두 세트', [['스쿼트', squat, [reps(100, [5]), reps(90, [8], 2)]]]],
    ['스쿼트 100에 8개 3세트 근데 마지막엔 7개밖에 못했어', [['스쿼트', squat, [reps(100, [8, 8, 7], 3)]]]],
    ['벤치 60에 8개, 벤치 70에 5개', [['벤치', bench, [reps(60, [8]), reps(70, [5])]]]],
    ['플랭크 1분 반 3세트', [['플랭크', plank, [secs([90], null, 3)]]]],
    ['플랭크 60에 3세트', [['플랭크', plank, [secs([60], null, 3)]]]],
    ['러닝 1km 5분, 1km 4분', [['러닝', run, [secs([300], 1), secs([240], 1)]]]],
    ['푸시업, 풀업 각각 10개 3세트', [['푸시업', push, [reps(null, [10], 3)]], ['풀업', pull, [reps(null, [10], 3)]]]],
    ['스쾃 100에 5회 3세트', [['스쾃', squat, [reps(100, [5], 3)]]], { ctx: { choices: { 스쾃: squat.id } } }],
    ['3라운드로 서킷 했고 버피 10개 푸시업 15개', [['버피', burpee, [reps(null, [10])], { session: 'circuit' }], ['푸시업', push, [reps(null, [15])], { session: 'circuit' }]], { sessions: [{ session: 'circuit', rounds: 3, reps: null }] }],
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

  const circuit = { sessions: [{ session: 'circuit' as const, rounds: 5, reps: null }] };
  test.each<[string, string, It[], string, More?]>([
    ['이름을 줄여 다른 운동에', '루마니안 스쿼트 80에 8회 3세트', [['스쿼트', squat, [reps(80, [8], 3)]]], 'missing'],
    ['줄임말에 다른 말이 붙음', '루마니안 스쾃 80에 8회 3세트', [['루마니안 스쾃', squat, [reps(80, [8], 3)]]], 'guess'],
    ['비슷한 다른 운동', '레그컬 40에 12회 3세트', [['레그컬', legPress, [reps(40, [12], 3)]]], 'guess'],
    ['목록에 없다면서 후보를 줌', '레그컬 40에 12회 3세트', [['레그컬', null, [reps(40, [12], 3)], { candidates: [10] }]], 'no-exercise'],
    ['같은 운동으로 합쳐짐', '스쿼트 100에 5회 1세트, 불가리안 스쾃 40에 8회 1세트', [['스쿼트', squat, [reps(100, [5], 1)]], ['불가리안 스쾃', squat, [reps(40, [8], 1)]]], 'guess'],
    ['말하지 않은 이름', '스쿼트 100에 5회 3세트', [['벤치', bench, [reps(60, [5], 3)]]], 'missing'],
    ['등록되지 않은 운동을 빠뜨림', '레그컬, 스쿼트 100에 5회 3세트', [['스쿼트', squat, [reps(100, [5], 3)]]], 'missing'],
    ['이름이 겹치는 운동을 빠뜨림', '벤치프레스랑 인클라인 벤치프레스 50에 8회 3세트', [['인클라인 벤치프레스', incline, [reps(50, [8], 3)]]], 'missing'],
    ['반을 빠뜨림', '플랭크 1분 반 3세트', [['플랭크', plank, [secs([60], null, 3)]]], 'unused'],
    ['실패를 빠뜨림', '스쿼트 100에 8회 3세트 실패', [['스쿼트', squat, [reps(100, [8], 3)]]], 'missing'],
    ['못했다는 말을 빠뜨림', '스쿼트 100에 8회 못했어', [['스쿼트', squat, [reps(100, [8])]]], 'missing'],
    ['마지막 세트를 더함', '스쿼트 100에 8개 3세트 마지막은 6개', [['스쿼트', squat, [reps(100, [8], 3), reps(100, [6])]]], 'sets'],
    ['세트 수를 다른 운동에도 씀', '스쿼트 100에 5개 5세트, 푸시업 20개', [['스쿼트', squat, [reps(100, [5], 5)]], ['푸시업', push, [reps(null, [20], 5)]]], 'invented'],
    ['전체 세트 수를 무게마다 씀', '스쿼트 세 세트 했는데 60에 8개, 65에 6개, 70에 4개', [['스쿼트', squat, [reps(60, [8], 3), reps(65, [6], 3), reps(70, [4], 3)]]], 'invented'],
    ['전체 세트 수를 첫 무게에 씀', '스쿼트 세 세트 했는데 60에 8개, 65에 6개, 70에 4개', [['스쿼트', squat, [reps(60, [8], 3), reps(65, [6]), reps(70, [4])]]], 'invented'],
    ['말하지 않은 세트를 더함', '스쿼트 100에 8개 6개', [['스쿼트', squat, [reps(100, [8, 8, 6])]]], 'invented'],
    ['시간을 횟수로', '버피 1분 3세트', [['버피', burpee, [reps(null, [60], 3)]]], 'invented'],
    ['초를 횟수로', '플랭크 60초 3세트', [['플랭크', plank, [reps(null, [60], 3)]]], 'invented'],
    ['횟수를 시간으로', '푸시업 20개 3세트', [['푸시업', push, [secs([20], null, 3)]]], 'invented'],
    ['단위 없는 횟수를 시간으로', '푸시업 20 3세트', [['푸시업', push, [secs([20], null, 3)]]], 'invented'],
    ['내린 것을 올림', '스쿼트 지난번보다 5키로 내려서 8개 3세트', [['스쿼트', squat, [reps(null, [8], 3)], { weightDeltaKg: 5 }]], 'invented'],
    ['차이를 무게로', '스쿼트 지난번보다 5키로 올려서 8개 3세트', [['스쿼트', squat, [reps(5, [8], 3)]]], 'invented'],
    ['무게를 차이로', '스쿼트 5키로 8개 3세트', [['스쿼트', squat, [reps(null, [8], 3)], { weightDeltaKg: 5 }]], 'invented'],
    ['횟수 차이를 횟수로', '푸시업 지난번보다 2개 더 3세트', [['푸시업', push, [reps(null, [2], 3)]]], 'invented'],
    ['거리 차이를 버림', '러닝 지난번보다 1킬로 더 30분', [['러닝', run, [secs([1800])], { weightDeltaKg: 1 }]], 'unknown'],
    ['거리를 되풀이함', '러닝 5킬로 10분 12분', [['러닝', run, [secs([600, 720], 5)]]], 'invented'],
    ['말하지 않은 세션', '러닝 30분', [['러닝', run, [secs([1800])], { session: 'cardio' }]], 'session'],
    ['세션을 빠뜨림', '서킷에 푸시업 12회 3세트', [['푸시업', push, [reps(null, [12], 3)]]], 'session'],
    ['한 운동만 세션에 넣음', '서킷에 푸시업 12회 버피 10회 5라운드', [['푸시업', push, [reps(null, [12])], { session: 'circuit' }], ['버피', burpee, [reps(null, [10])]]], 'session', circuit],
    ['1세트 2세트가 차례가 아님', '스쿼트 60에 10회 1세트 70에 8회 2세트', [['스쿼트', squat, [reps(60, [10]), reps(70, [8])]]], 'unused'],
    ['붙여 말한 횟수를 하나 빠뜨림', '스쿼트 100에 4333', [['스쿼트', squat, [reps(100, [4, 3, 3])]]], 'unused'],
    ['띄어 말한 횟수를 하나 빠뜨림', '스쿼트 100에 4 3 3 3', [['스쿼트', squat, [reps(100, [4, 3, 3])]]], 'unused'],
    ['다른 무게의 세트 수로 부풀림', '스쿼트 60에 10회 70에 8회 2세트', [['스쿼트', squat, [reps(60, [10, 10]), reps(70, [8], 2)]]], 'invented'],
    ['다른 운동의 세트 수로 부풀림', '플랭크 60초 3세트 러닝 20분', [['플랭크', plank, [secs([60], null, 3)]], ['러닝', run, [secs([1200, 1200, 1200])]]], 'invented'],
    ['한 무게의 횟수를 말하지 않음', '스쿼트 100에 8회, 110에 3세트', [['스쿼트', squat, [reps(100, [8]), reps(110, [], 3)]]], 'no-count'],
  ])('%s', (_, text, items, want, more) => expect(codes(text, items, more)).toContain(want));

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
