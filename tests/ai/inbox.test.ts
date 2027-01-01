import { checkInbox, cleanLog, type WorkoutLog } from '../../src/ai/inbox';

const today = '2027-01-02';
const bench = { name: '벤치프레스', sets: [{ weight_kg: 60, reps: 8 }] };
const clean = (p: object = {}) => cleanLog({ exercises: [bench], ...p }, today);

test('날짜가 없으면 오늘로 읽고, 다시 읽어도 같다', () => {
  const log = clean({ memo: ' 좋았다 ' }) as WorkoutLog;
  expect(log).toEqual({ date: today, memo: '좋았다', exercises: [{ name: '벤치프레스', section: 'general', sets: [{ weight_kg: 60, reps: 8 }] }] });
  expect(cleanLog(log, today)).toEqual(log);
});
test('null과 모르는 항목은 버린다', () => {
  expect(clean({ date: null, x: 1, exercises: [{ name: '러닝', section: 'cardio', rpe: 8, sets: [{ weight_kg: null, distance_km: 5, duration_sec: 1800, warmup: false }] }] }))
    .toEqual({ date: today, memo: '', exercises: [{ name: '러닝', section: 'cardio', sets: [{ duration_sec: 1800, distance_km: 5 }] }] });
});
test.each<[string, object, RegExp]>([
  ['없는 날짜', { date: '2027-02-30' }, /date/],
  ['앞날', { date: '2027-01-03' }, /date/],
  ['운동 없음', { exercises: [] }, /exercises/],
  ['이름 없음', { exercises: [{ ...bench, name: ' ' }] }, /name/],
  ['모르는 종류', { exercises: [{ ...bench, section: 'legs' }] }, /section/],
  ['세트 없음', { exercises: [{ ...bench, sets: [] }] }, /벤치프레스.*sets/],
  ['빈 세트', { exercises: [{ ...bench, sets: [{ weight_kg: 60 }] }] }, /벤치프레스.*reps/],
  ['이상한 무게', { exercises: [{ ...bench, sets: [{ weight_kg: 6000, reps: 8 }] }] }, /weight_kg/],
  ['소수 횟수', { exercises: [{ ...bench, sets: [{ weight_kg: 60, reps: 8.5 }] }] }, /reps/],
])('틀린 곳을 알려준다: %s', (_, p, text) => { expect(clean(p)).toMatch(text); });

test('앱은 서버 답을 확인하고 이상한 기록만 뺀다', () => {
  const log = clean();
  expect(checkInbox({ items: [{ id: 'a', at: 1, log }, { id: 'b', at: 2, log: {} }, 3] })).toEqual([{ id: 'a', at: 1, log }]);
  expect(checkInbox({})).toBeNull();
});
test('묶음 번호를 읽는다', () => {
  expect(clean({ exercises: [{ ...bench, section: 'superset', group: 2 }] })).toMatchObject({ exercises: [{ group: 2 }] });
  expect(clean({ exercises: [{ ...bench, group: 'a' }] })).toMatch(/group/);
});
const amrap = { name: 'A1', type: 'amrap', time_sec: 720, exercises: [{ name: '링푸쉬업', reps: 10 }, { name: '풀업', amount_text: '3~5회' }] };
test('메트콘만 있어도 읽고, 라운드 수를 모르면 비워 둔다', () => {
  const log = cleanLog({ metcons: [amrap] }, today);
  expect(log).toEqual({ date: today, memo: '', exercises: [], metcons: [amrap] });
  expect(cleanLog(log, today)).toEqual(log);
});
test('라운드별 횟수로 라운드 수를 안다', () => {
  const m = (p: object = {}) => cleanLog({ metcons: [{ type: 'for_time', time_sec: 500, exercises: [{ name: '쓰러스터', weight_kg: 40, reps_by_round: [21, 15, 9] }], ...p }] }, today);
  expect(m()).toMatchObject({ metcons: [{ rounds: 3 }] });
  expect(m({ rounds: 4 })).toMatch(/reps_by_round/);
  expect(m({ rounds: 51 })).toMatch(/rounds/);
  expect(m({ type: 'tabata' })).toMatch(/type/);
  expect(m({ exercises: [] })).toMatch(/exercises/);
  expect(m({ exercises: [{ name: '버피' }] })).toMatch(/버피.*reps/);
});
test('메트콘 이름에 붙은 "메트콘"은 뗀다', () => {
  for (const name of ['B2 메트콘', '메트콘 B2']) expect(cleanLog({ metcons: [{ ...amrap, name }] }, today)).toMatchObject({ metcons: [{ name: 'B2' }] });
  expect(cleanLog({ metcons: [{ ...amrap, name: '메트콘' }] }, today)).toMatchObject({ metcons: [{ name: '' }] });
});
