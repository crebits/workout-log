import { CASES } from '../../server/eval/cases';
import { evalContext, EXERCISES } from '../../server/eval/fixtures';
import { gradeAi, gradeRules, summarize, type EvalCase, type RunRecord } from '../../server/eval/grade';
import { parsePrompt } from '../../server/src/parsePrompt';
import type { ConfirmReason } from '../../src/ai/confirm';
import type { ParsedBout, ParsedItem, ParseResponse } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import { toPlan } from '../../src/ai/toPlan';
import { interpret } from '../../src/workout/speech';
import { w } from '../fixtures';

const why: ConfirmReason[] = [{ code: 'unused', text: '빠뜨린 숫자가 있어요: 3' }];
const say = (text: string) => interpret(text, evalContext());
const c = (expect: EvalCase['expect']): EvalCase => ({ text: '', from: 'free', expect });
const bench = c([{ name: '벤치프레스', sets: [w(60, 8), w(60, 8), w(60, 8)] }]);

describe('채점', () => {
  test('값이 모두 맞으면 확인을 받더라도 정답', () => {
    expect(gradeAi(bench, say('벤치 60에 8회 3세트'), [])).toBe('correct');
    expect(gradeAi(bench, say('벤치 60에 8회 3세트'), why)).toBe('correct');
  });
  test('틀렸는데 확인을 받지 않으면 모르게 틀림', () => {
    expect(gradeAi(bench, say('벤치 60에 8회 2세트'), [])).toBe('silent');
    expect(gradeAi(bench, say('벤치 60에 8회 2세트'), why)).toBe('wrong');
  });
  test('확인해야 하는 문장', () => {
    expect(gradeAi(c('confirm'), say('벤치 60에 8회 3세트'), [])).toBe('silent');
    expect(gradeAi(c('confirm'), say('벤치 60에 8회 3세트'), why)).toBe('correct');
  });
  test('세션, 라운드 수, 운동 수가 달라도 오답', () => {
    const push = (more: object) => c([{ name: '푸시업', sets: Array(5).fill({ isWarmup: false, reps: 12 }), ...more }]);
    const plan = say('서킷에 푸시업 12회 5라운드');
    expect(gradeAi(push({ session: 'circuit', rounds: 5 }), plan, why)).toBe('correct');
    expect(gradeAi(push({}), plan, why)).toBe('wrong');
    expect(gradeAi(push({ session: 'metcon', rounds: 5 }), plan, why)).toBe('wrong');
    expect(gradeAi(push({ session: 'circuit', rounds: 4 }), plan, why)).toBe('wrong');
    expect(gradeAi(bench, say('벤치 60에 8회 3세트, 푸시업 10회 3세트'), why)).toBe('wrong');
  });
  test('규칙 해석은 늘 확인을 받으므로 확인해야 하는 문장은 정답', () => {
    expect(gradeRules(bench, say('벤치 60에 8회 3세트'))).toBe('correct');
    expect(gradeRules(bench, say('벤치 60에 8회 2세트'))).toBe('wrong');
    expect(gradeRules(c('confirm'), say('벤치 60에 8회 3세트'))).toBe('correct');
  });
});

test('AI가 정답대로 답하면 모든 문장이 정답이 된다', () => {
  for (const x of CASES) {
    if (x.expect === 'confirm') continue;
    const ctx = evalContext();
    const items = x.expect.map((e): ParsedItem => {
      const bouts: ParsedBout[] = [];
      for (const s of e.rounds ? e.sets.slice(0, 1) : e.sets) {
        const weightKg = s.weightKg ?? s.addedWeightKg ?? null; const last = bouts[bouts.length - 1];
        const count = s.reps ?? s.durationSec!;
        if (last && last.weightKg === weightKg && s.distanceKm === undefined) last.counts.push(count);
        else bouts.push({ weightKg, counts: [count], unit: s.reps !== undefined ? 'reps' : 'seconds', distanceKm: s.distanceKm ?? null, sets: null });
      }
      const alone = bouts.length === 1 && bouts[0].counts.length === 1 && !e.rounds && e.sets[0].distanceKm === undefined && e.name !== '러닝';
      if (alone) bouts[0].sets = 1;
      return { said: e.name, exercise: EXERCISES.findIndex((y) => y.name === e.name) + 1, candidates: [], session: e.session ?? null, weightDeltaKg: null, bouts };
    });
    const first = x.expect[0];
    const varied = first.rounds && new Set(first.sets.map((s) => s.reps)).size > 1;
    if (varied) for (const i of items) i.bouts = i.bouts.map((b) => ({ ...b, counts: [] }));
    const res: ParseResponse = { v: 1, items, unknown: [], sessions: first.rounds ? [{ session: first.session!, rounds: first.rounds, reps: varied ? first.sets.map((s) => s.reps!) : null }] : [] };
    expect({ text: x.text, verdict: gradeAi(x, toPlan(res, buildRequest(x.text, ctx).refs, ctx).plan, []) }).toEqual({ text: x.text, verdict: 'correct' });
  }
});

describe('요약', () => {
  const recs = (correct: number, silent: number, ms = 5000): RunRecord[] => Array.from({ length: 100 }, (_, i) => ({
    model: 'm', prompt: 'p', run: 1, id: String(i), text: '', from: 'free', ms, reasons: i % 2 ? ['unused'] : [], verdict: i < correct ? 'correct' : i < correct + silent ? 'silent' : 'wrong',
  }));
  test('기준에 딱 맞으면 통과', () => expect(summarize(recs(90, 2))).toEqual({ total: 100, correct: 90, silent: 2, auto: 45, medianMs: 5000, pass: true }));
  test.each([['정답', recs(89, 2)], ['모르게 틀림', recs(90, 3)], ['응답 시간', recs(90, 2, 5001)], ['결과 없음', []]])('기준에 못 미침: %s', (_, r) => expect(summarize(r).pass).toBe(false));
  test('응답 시간의 중간값', () => {
    const r = recs(100, 0).slice(0, 4).map((x, i) => ({ ...x, ms: [100, 9000, 300, 200][i] }));
    expect(summarize(r).medianMs).toBe(250);
  });
});

describe('시험 문장', () => {
  test('50개 이상이고 같은 시험이 없다', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(50);
    expect(new Set(CASES.map((x) => `${x.text}|${x.touched ?? ''}`)).size).toBe(CASES.length);
  });
  test('정답의 운동은 모두 시험 자료에 있고 라운드 수와 세트 수가 맞는다', () => {
    const names = new Set(EXERCISES.map((e) => e.name));
    for (const x of CASES) {
      for (const n of x.touched ?? []) expect(names, x.text).toContain(n);
      if (x.expect === 'confirm') continue;
      expect(x.expect.length, x.text).toBeGreaterThan(0);
      for (const i of x.expect) { expect(names, x.text).toContain(i.name); if (i.rounds) expect(i.sets, x.text).toHaveLength(i.rounds); }
    }
  });
  test('지시문의 예시에 시험 문장이 없다', () => {
    const { system } = parsePrompt({ v: 1, text: '', exercises: [], sessions: [], here: 1 });
    for (const x of CASES) expect(system).not.toContain(x.text);
  });
});
