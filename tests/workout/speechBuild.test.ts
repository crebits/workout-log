import { buildGroup, type Bout, type SpeechContext, type SpokenItem } from '../../src/workout/speech';
import type { Session } from '../../src/types';
import { entry, ex, w } from '../fixtures';

const bench = ex({ name: '벤치프레스' });
const BASE: Session = { id: 'base', kind: 'general', mode: 'sets' };
const ctx: SpeechContext = { exercises: [bench], date: '2026-12-31', sessions: [BASE], blocks: [], sessionId: 'base',
  entries: [entry('2026-12-28', { exercises: [{ exerciseId: bench.id, order: 0, sets: [w(60, 8), w(60, 8)] }] })] };
const item = (bouts: Bout[]): SpokenItem => ({ said: '벤치', exercise: bench, read: () => ({ bouts, legs: [] }) });
const reps = (...n: number[]) => n.map((v) => ({ v, sec: false, text: String(v) }));

test('읽은 묶음으로 세트를 만든다', () => {
  const g = buildGroup({ session: BASE, isNew: false, items: [item([{ weight: 65, counts: reps(8), sets: 3 }])] }, ctx, []);
  expect(g.items[0].sets).toEqual([w(65, 8), w(65, 8), w(65, 8)]);
  expect(g.items[0].filled).toEqual([]);
});
test('빈 값은 지난번 값으로 채운다', () => {
  const g = buildGroup({ session: BASE, isNew: false, items: [item([{ counts: reps(10) }])] }, ctx, []);
  expect(g.items[0].sets).toEqual([w(60, 10), w(60, 10)]);
  expect(g.items[0].filled).toEqual([{ what: '세트 수', from: 'last' }, { what: '무게', from: 'last' }]);
});
test('라운드 수를 말하면 라운드 세션이 된다', () => {
  const g = buildGroup({ session: BASE, isNew: false, rounds: 5, items: [item([{ weight: 60, counts: reps(8) }])] }, ctx, []);
  expect(g).toMatchObject({ changed: true, session: { mode: 'rounds', rounds: 5 } });
  expect(g.items[0].sets).toHaveLength(5);
});
