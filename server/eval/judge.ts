import { confirmReasons } from '../../src/ai/confirm';
import { checkParse, PARSE_SCHEMA } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import { toPlan } from '../../src/ai/toPlan';
import type { ModelSpec } from '../src/model';
import { parsePrompt } from '../src/parsePrompt';
import { evalContext } from './fixtures';
import { gradeAi, planText, type EvalCase, type RunRecord } from './grade';

export const idOf = (c: EvalCase) => [c.text, c.touched?.join() ?? '', c.today?.join() ?? '-'].join('|');

/** 모델에 보내는 내용 전체의 지문(FNV-1a). 바뀌었는지만 본다 */
export function fingerprint(spec: ModelSpec, c: EvalCase): string {
  let h = 0x811c9dc5;
  for (const ch of JSON.stringify([spec, parsePrompt(buildRequest(c.text, evalContext(c)).request), PARSE_SCHEMA])) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193);
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** 모델의 답 하나를 채점한다 */
export function judge(c: EvalCase, answer: unknown): Pick<RunRecord, 'verdict' | 'reasons' | 'got' | 'error'> {
  const ctx = evalContext(c);
  const { request, refs } = buildRequest(c.text, ctx);
  const res = checkParse(answer, request);
  // 앱은 규칙 해석으로 확인 화면을 띄운다
  if (!res) return { verdict: c.expect === 'confirm' ? 'correct' : 'wrong', reasons: ['format'], error: '형식이 어긋난 답' };
  const ai = toPlan(res, refs, ctx);
  const reasons = confirmReasons(c.text, res, ai, ctx);
  return { verdict: gradeAi(c, ai.plan, reasons), reasons: reasons.map((r) => r.code), got: planText(ai.plan) };
}

/** 이어서 쓸 수 있는 기록. 저장한 답은 지금의 검사와 정답으로 다시 채점하므로 AI를 다시 부르지 않아도 된다 */
export function resume(old: RunRecord[], spec: ModelSpec, cases: EvalCase[], runs: number): RunRecord[] {
  return old.flatMap((r) => {
    const c = cases.find((x) => idOf(x) === r.id);
    if (!c || r.run > runs || r.prompt !== fingerprint(spec, c)) return [];
    return [r.answer === undefined ? r : { ...r, error: undefined, ...judge(c, r.answer) }];
  });
}
