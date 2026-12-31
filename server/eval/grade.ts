import type { ConfirmReason } from '../../src/ai/confirm';
import type { SessionKind, WorkoutSet } from '../../src/types';
import type { SpeechPlan } from '../../src/workout/speech';

/** session이 없으면 기본 세션 */
export interface ExpectedItem { name: string; session?: SessionKind; rounds?: number; sets: WorkoutSet[] }
/** confirm: 바로 기록하면 안 되는 문장. touched: 오늘 이미 적은 운동 이름. today: 오늘 일지의 운동 이름(없으면 벤치프레스) */
export interface EvalCase { text: string; from: 'spec' | 'free' | 'user'; touched?: string[]; today?: string[]; expect: ExpectedItem[] | 'confirm' }
/** silent: 틀렸는데 확인도 받지 않음(모르게 틀림) */
export type Verdict = 'correct' | 'wrong' | 'silent';

export interface RunRecord {
  model: string;
  /** 모델에 보낸 내용의 지문. 바뀌면 다시 부른다 */
  prompt: string;
  run: number; id: string; text: string; from: EvalCase['from'];
  verdict: Verdict; reasons: string[]; ms: number; tokens?: { input: number; output: number }; error?: string; answer?: unknown; got?: string;
}

const LIMITS = { correct: 0.9, silent: 0.02, medianMs: 5000 };

const setText = (s: WorkoutSet) => [
  s.weightKg !== undefined ? `${s.weightKg}kg` : '', s.addedWeightKg !== undefined ? `+${s.addedWeightKg}kg` : '',
  s.reps !== undefined ? `${s.reps}회` : '', s.durationSec !== undefined ? `${s.durationSec}초` : '', s.distanceKm !== undefined ? `${s.distanceKm}km` : '',
].filter(Boolean).join('×') || '빈 세트';
const itemText = (i: ExpectedItem) => `${i.session ? `[${i.session}${i.rounds ? ` ${i.rounds}라운드` : ''}] ` : i.rounds ? `[${i.rounds}라운드] ` : ''}${i.name} ${i.sets.map(setText).join(', ')}`;

export const expectedText = (e: EvalCase['expect']) => (e === 'confirm' ? '확인받기' : e.map(itemText).join(' / '));
/** 기록할 내용을 견줄 수 있는 글로. 정답과 같은 글이면 맞은 것이다 */
export const planText = (plan: SpeechPlan): string => plan.groups.flatMap((g) => g.items.map((i) => itemText({
  name: i.exercise?.name ?? `(없음: ${i.said})`, sets: i.sets,
  ...(g.session.kind !== 'general' ? { session: g.session.kind } : {}), ...(g.session.mode === 'rounds' ? { rounds: g.session.rounds } : {}),
}))).join(' / ');

export function gradeAi(c: EvalCase, plan: SpeechPlan, reasons: ConfirmReason[]): Verdict {
  const asks = reasons.length > 0;
  const right = c.expect === 'confirm' ? asks : planText(plan) === expectedText(c.expect);
  return right ? 'correct' : asks ? 'wrong' : 'silent';
}

/** 지금 해석은 늘 확인 화면을 띄우므로, 확인받아야 하는 문장은 모두 정답이다 */
export const gradeRules = (c: EvalCase, plan: SpeechPlan): 'correct' | 'wrong' => (c.expect === 'confirm' || planText(plan) === expectedText(c.expect) ? 'correct' : 'wrong');

export function summarize(rs: RunRecord[]): { total: number; correct: number; silent: number; auto: number; medianMs: number; pass: boolean } {
  const total = rs.length;
  const correct = rs.filter((r) => r.verdict === 'correct').length;
  const silent = rs.filter((r) => r.verdict === 'silent').length;
  const auto = rs.filter((r) => r.verdict === 'correct' && r.reasons.length === 0).length;
  const ms = rs.map((r) => r.ms).sort((a, b) => a - b);
  const mid = Math.floor(total / 2);
  const medianMs = total === 0 ? 0 : total % 2 ? ms[mid] : (ms[mid - 1] + ms[mid]) / 2;
  return { total, correct, silent, auto, medianMs, pass: total > 0 && correct / total >= LIMITS.correct && silent / total <= LIMITS.silent && medianMs <= LIMITS.medianMs };
}
