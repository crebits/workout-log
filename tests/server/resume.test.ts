import { evalContext, EXERCISES } from '../../server/eval/fixtures';
import type { EvalCase, RunRecord } from '../../server/eval/grade';
import { fingerprint, idOf, judge, resume } from '../../server/eval/judge';
import type { ModelSpec } from '../../server/src/model';
import type { ParseResponse } from '../../src/ai/contract';
import { interpret } from '../../src/workout/speech';
import { w } from '../fixtures';

const spec: ModelSpec = { id: '@cf/test/model', json: 'schema', maxTokens: 500 };
const c: EvalCase = { text: '벤치 60에 8회 3세트', from: 'spec', expect: [{ name: '벤치프레스', sets: [w(60, 8), w(60, 8), w(60, 8)] }] };
const answer: ParseResponse = {
  v: 1, sessions: [], unknown: [],
  items: [{ said: '벤치', exercise: EXERCISES.findIndex((e) => e.name === '벤치프레스') + 1, candidates: [], session: null, weightDeltaKg: null, bouts: [{ weightKg: 60, counts: [8], unit: 'reps', distanceKm: null, sets: 3 }] }],
};
const rec = (p: Partial<RunRecord> = {}): RunRecord => ({ model: 'm', prompt: fingerprint(spec, c), run: 1, id: idOf(c), text: c.text, from: c.from, verdict: 'silent', reasons: ['old'], ms: 100, answer, ...p });

test('저장한 답을 지금 기준으로 다시 채점한다', () => {
  expect(resume([rec()], spec, [c], 1)).toMatchObject([{ verdict: 'correct', reasons: [], ms: 100 }]);
  const strict = { ...c, expect: [{ name: '벤치프레스', sets: [w(60, 8)] }] };
  expect(resume([rec({ verdict: 'correct' })], spec, [strict], 1)).toMatchObject([{ verdict: 'silent' }]);
});
test('형식이 어긋난 답은 확인 화면으로 넘어가므로 확인해야 하는 문장에서는 정답이다', () => {
  expect(judge(c, { v: 1 })).toMatchObject({ verdict: 'wrong', reasons: ['format'] });
  expect(judge({ ...c, expect: 'confirm' }, { v: 1 })).toMatchObject({ verdict: 'correct', reasons: ['format'] });
});
test('답 없이 실패한 기록은 그대로 둔다', () => {
  expect(resume([rec({ answer: undefined, verdict: 'wrong', reasons: ['timeout'], error: '늦음' })], spec, [c], 1)).toMatchObject([{ verdict: 'wrong', reasons: ['timeout'], error: '늦음' }]);
});
test('모델에 보낸 내용이 바뀌었거나 이번에 하지 않는 기록은 버린다', () => {
  expect(resume([rec()], { ...spec, maxTokens: 900 }, [c], 1)).toEqual([]);
  expect(resume([rec({ run: 2 })], spec, [c], 1)).toEqual([]);
  expect(resume([rec({ id: '없음' })], spec, [c], 1)).toEqual([]);
});
test('시험하는 날에는 벤치프레스가 있어 "벤치"가 하나로 정해진다', () => {
  const bench = evalContext().blocks.map((b) => EXERCISES.find((e) => e.id === b.exerciseId)?.name);
  expect(bench).toEqual(['벤치프레스']);
  expect(evalContext({ today: [] }).blocks).toEqual([]);
  expect(interpret('벤치 60에 8회 3세트', evalContext()).groups[0].items[0].exercise?.name).toBe('벤치프레스');
});
