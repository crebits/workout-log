import { checkSuggest, checkSuggestRequest, checkWish, dayMinutes, DEFAULT_WISH, intensities, planSets, problemsOf, suggest, tidy, type SuggestDay, type SuggestExercise, type SuggestRequest, type SuggestResponse, type Wish } from '../../src/ai/suggest';

const E = (n: number, name: string, p: Partial<SuggestExercise> = {}): SuggestExercise => ({ n, name, type: 'weight', unit: 'reps', muscles: [], ...p });
const exercises = [E(1, '벤치프레스'), E(2, '바벨로우'), E(3, '오버헤드프레스'), E(4, '백스쿼트'), E(5, '러닝', { type: 'cardio' }), E(6, '버피', { type: 'bodyweight' })];
const wish = (p: Partial<Wish> = {}): Wish => ({ ...DEFAULT_WISH, also: [], workDays: 1, restDays: 3, repeat: 1, alternate: false, minutes: 60, ...p });
const day = (p: Partial<SuggestDay> = {}): SuggestDay => ({ name: '전신', sessions: [
  { kind: 'strength', rounds: 1, items: [{ ex: 1, sets: 4, min: 4, max: 6 }] },
  { kind: 'general', rounds: 1, items: [2, 3, 4].map((ex) => ({ ex, sets: 4, min: 8, max: 10 })) },
], ...p });
const res = (...days: SuggestDay[]): SuggestResponse => ({ v: 1, added: [], days, reason: '이유' });
const req = (w: Wish): SuggestRequest => ({ v: 1, wish: w, exercises, recent: {} });

test('되풀이마다 고중량과 저중량을 번갈아 정한다', () => {
  expect(intensities(DEFAULT_WISH)).toEqual(['heavy', 'heavy', 'heavy', 'light', 'light', 'light']);
  expect(intensities({ ...DEFAULT_WISH, repeat: 1 })).toEqual([null, null, null]);
});

test('조건: 범위를 벗어나거나 운동하는 날이 8일을 넘으면 받지 않는다', () => {
  expect(checkWish({ ...DEFAULT_WISH, also: ['strength', 'fat', 'fat'] })?.also).toEqual(['fat']);
  expect(checkWish({ ...DEFAULT_WISH, minutes: 5 })).toBeNull();
  expect(checkWish({ ...DEFAULT_WISH, workDays: 3, repeat: 3 })).toBeNull();
});

test('예상 시간과 부위별 주간 세트', () => {
  const d = day({ sessions: [...day().sessions, { kind: 'circuit', rounds: 4, items: [{ ex: 6, sets: 1, min: 10, max: 10 }] }, { kind: 'cardio', rounds: 1, items: [{ ex: 5, sets: 1, min: 10, max: 10 }] }] });
  expect(dayMinutes(d, (n) => exercises[n - 1].type)).toBe(4 * 3.5 + 12 * 2.5 + 3 + 10);
  expect(planSets([day()], 4, (n) => (n === 1 ? ['가슴'] : []))).toEqual({ 가슴: 7 });
  expect(planSets([day({ sessions: [{ kind: 'circuit', rounds: 3, items: [{ ex: 1, sets: 1, min: 10, max: 10 }] }] })], 7, () => ['가슴'])).toEqual({});
});

test('답의 모양: 남는 날, 안 쓴 새 운동은 빼고 날이 모자라거나 모르는 운동뿐이면 버린다', () => {
  const r = req(wish());
  expect(checkSuggest(res(day()), r)).toEqual(res(day()));
  expect(checkSuggest(res(day(), day()), r)).toEqual(res(day()));
  expect(checkSuggest(res(), r)).toBeNull();
  expect(checkSuggest(res({ name: 'x', sessions: [{ kind: 'general', rounds: 1, items: [{ ex: 99, sets: 3, min: 8, max: 10 }] }] }), r)).toBeNull();
  const added = [E(1001, '박스 점프', { type: 'bodyweight' }), E(1002, '안 쓴 운동')];
  const jump = day({ sessions: [{ kind: 'general', rounds: 1, items: [{ ex: 1001, sets: 3, min: 5, max: 3 }] }] });
  const got = checkSuggest({ ...res(jump), added }, r)!;
  expect(got.added.map((e) => e.name)).toEqual(['박스 점프']);
  expect(got.days[0].sessions[0].items[0]).toMatchObject({ min: 3, max: 5 });
  expect(checkSuggest({ ...res(jump), added: [{ ...added[0], n: 1 }] }, r)).toBeNull();
});

test('요청: 모르는 항목은 버리고 번호가 어긋나면 받지 않는다', () => {
  expect(checkSuggestRequest({ ...req(wish()), memo: 'x' })).toEqual(req(wish()));
  expect(checkSuggestRequest({ ...req(wish()), exercises: [E(2, '벤치')] })).toBeNull();
  const fix = { previous: res(day()), problems: ['짧음'] };
  expect(checkSuggestRequest({ ...req(wish()), fix })?.fix).toEqual(fix);
});

test('괜찮은 답에는 어긋난 점이 없다', () => expect(problemsOf(res(day()), req(wish()))).toEqual([]));

const long = { kind: 'general', rounds: 1, items: [{ ex: 2, sets: 9, min: 8, max: 10 }, { ex: 2, sets: 8, min: 8, max: 10 }] } as const;
test.each<[string, Wish, SuggestDay[], string]>([
  ['중복', wish(), [day({ sessions: [{ ...long, items: [...long.items] }] })], '두 번 있음'],
  ['8세트 초과', wish(), [day({ sessions: [{ ...long, items: [...long.items] }] })], '8세트를 넘음'],
  ['길다', wish({ minutes: 30 }), [day()], '많이 넘음'],
  ['짧다', wish({ minutes: 90 }), [day()], '모자람'],
  ['고중량 없음', wish(), [day({ sessions: [day().sessions[1]] })], '고중량 복합 운동이 없음'],
  ['저중량 날', wish({ repeat: 2, alternate: true }), [day(), day()], '2일째(전신): 저중량 날인데'],
  ['근비대 세트 부족', wish({ goal: 'muscle' }), [day()], '가슴 운동이 주 7세트로 10세트보다 적음'],
  ['다이어트', wish({ goal: 'fat' }), [day()], '0일로 1일보다 적음'],
  ['메트콘', wish({ also: ['athletic'] }), [day()], '메트콘(metcon) 세션이 없음'],
])('어긋난 점: %s', (_, w, days, text) => expect(problemsOf(res(...days), req(w)).join('\n')).toContain(text));

test('어긋나면 이유를 붙여 한 번만 더 받고, 나아지지 않거나 실패하면 첫 답을 쓴다', async () => {
  const bad = res(day({ sessions: [{ ...day().sessions[1], items: [1, 2, 3, 4].map((ex) => ({ ex, sets: 5, min: 8, max: 10 })) }] }));
  const asked: SuggestRequest[] = [];
  const from = (...answers: (SuggestResponse | Error)[]) => async (r: SuggestRequest) => { asked.push(r); const a = answers.shift()!; if (a instanceof Error) throw a; return a; };
  expect(await suggest(req(wish({ minutes: 50 })), from(bad, res(day())))).toMatchObject({ res: res(day()), problems: [], tries: 2 });
  expect(asked[1].fix).toMatchObject({ previous: bad, problems: [expect.stringContaining('고중량')] });
  expect(await suggest(req(wish({ minutes: 50 })), from(bad, new Error('끊김')))).toMatchObject({ res: bad, problems: [expect.any(String)] });
  await expect(suggest(req(wish({ minutes: 50 })), from(new Error('끊김')))).rejects.toThrow('끊김');
});

describe('앱이 바로잡는 것', () => {
  const typeAt = (n: number) => exercises[n - 1].type;
  const fix = (w: Wish, ...days: SuggestDay[]) => tidy(res(...days), { wish: w, exercises }).days;
  test('시간에 맞으면 그대로 둔다', () => expect(fix(wish({ minutes: 50 }), day())).toEqual([day()]));
  test('짧으면 세트와 라운드를 5까지 늘리고, 길면 뒤에서부터 2까지 줄인다', () => {
    const short = day({ sessions: [{ kind: 'general', rounds: 1, items: [1, 2, 3, 4].map((ex) => ({ ex, sets: 3, min: 8, max: 10 })) }] });
    const [d] = fix(wish(), short);
    expect(dayMinutes(d, typeAt)).toBeGreaterThanOrEqual(48);
    expect(Math.max(...d.sessions[0].items.map((i) => i.sets))).toBe(5);
    const [cut] = fix(wish({ minutes: 30 }), day());
    expect(dayMinutes(cut, typeAt)).toBeLessThanOrEqual(33);
    expect(cut.sessions[0].items[0].sets).toBe(4);
    expect(Math.min(...cut.sessions[1].items.map((i) => i.sets))).toBe(2);
  });
  test('저중량 날의 무게 운동은 8~12회로, 8세트를 넘으면 8세트로, 같은 운동은 하나만', () => {
    const d = day({ sessions: [{ kind: 'strength', rounds: 1, items: [{ ex: 1, sets: 9, min: 3, max: 5 }, { ex: 1, sets: 3, min: 3, max: 5 }, { ex: 2, sets: 8, min: 10, max: 15 }] }] });
    const [, light] = fix(wish({ repeat: 2, alternate: true, minutes: 40 }), day(), d);
    expect(light.sessions[0].items).toEqual([{ ex: 1, sets: 8, min: 8, max: 12 }, { ex: 2, sets: 8, min: 10, max: 15 }]);
  });
  test('한 부위가 주 20세트를 넘으면 보조 운동부터 줄인다', () => {
    const chest = day({ sessions: [{ kind: 'strength', rounds: 1, items: [{ ex: 1, sets: 5, min: 4, max: 6 }] }, { kind: 'general', rounds: 1, items: [{ ex: 7, sets: 6, min: 8, max: 10 }, { ex: 2, sets: 4, min: 8, max: 10 }] }] });
    const w = wish({ repeat: 2, restDays: 2, minutes: 50 });
    const [d] = tidy(res(chest, chest), { wish: w, exercises: [...exercises, E(7, '체스트프레스')] }).days;
    expect(d.sessions[0].items[0].sets).toBe(5);
    expect(d.sessions[1].items[0].sets).toBeLessThan(5);
  });
  test('늘릴 세트가 없으면 유산소를 20분까지 늘린다', () => {
    const [d] = fix(wish({ minutes: 90 }), day({ sessions: [...day().sessions, { kind: 'cardio', rounds: 1, items: [{ ex: 5, sets: 1, min: 10, max: 15 }] }] }));
    expect(d.sessions[2].items[0]).toMatchObject({ min: 17, max: 17 });
  });
  test('유산소가 없는 유산소 세션은 서킷으로 바꾸고, 유산소는 한 라운드로 읽는다', () => {
    const [d] = fix(wish(), day({ sessions: [{ kind: 'cardio', rounds: 1, items: [{ ex: 6, sets: 1, min: 10, max: 10 }] }] }));
    expect(d.sessions[0]).toMatchObject({ kind: 'circuit', items: [{ ex: 6 }] });
    const cardio = day({ sessions: [{ kind: 'cardio', rounds: 3, items: [{ ex: 5, sets: 1, min: 20, max: 20 }] }] });
    expect(checkSuggest(res(cardio), req(wish()))!.days[0].sessions[0].rounds).toBe(1);
  });
  test('유산소 세션에 섞인 다른 운동은 뺀다', () => {
    const [d] = fix(wish({ minutes: 50 }), day({ sessions: [...day().sessions, { kind: 'cardio', rounds: 1, items: [{ ex: 6, sets: 1, min: 10, max: 10 }, { ex: 5, sets: 1, min: 10, max: 10 }] }] }));
    expect(d.sessions[2].items.map((i) => i.ex)).toEqual([5]);
  });
});
