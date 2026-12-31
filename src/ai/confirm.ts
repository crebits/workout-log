import { MAX_SET_COUNT } from '../workout/quickAdd';
import { computePRs } from '../workout/records';
import { blockKey, countsReps, follows } from '../workout/sessions';
import { applySpeech, boxOf, canApply, findExercises, parseTokens, sessionFor } from '../workout/speech';
import type { Token } from '../workout/speechTokens';
import type { ParseResponse } from './contract';
import { addsLastSet, compareNumbers, matchWords } from './spoken';
import type { AiContext, AiPlan } from './toPlan';

export type ConfirmCode = 'no-exercise' | 'unknown' | 'ambiguous' | 'guess' | 'invented' | 'unused' | 'missing' | 'sets' | 'session' | 'no-count' | 'no-record' | 'heavy' | 'range' | 'touched' | 'others' | 'loses' | 'adjusted';
export interface ConfirmReason { code: ConfirmCode; text: string }

const HEAVY = 1.2;
const MAX_REPS = 100;

const SAY: Record<ConfirmCode, (w: string) => string> = {
  'no-exercise': (w) => (w ? `등록되지 않은 운동이에요: ${w}` : '기록할 운동을 찾지 못했어요'),
  unknown: (w) => `못 알아들은 말이 있어요: ${w}`,
  ambiguous: (w) => `여러 운동에 맞는 이름이에요: ${w}`,
  guess: (w) => `말한 이름과 달라 확인이 필요해요: ${w}`,
  invented: (w) => `말하지 않은 숫자가 들어 있어요: ${w}`,
  unused: (w) => `빠뜨린 숫자가 있어요: ${w}`,
  missing: (w) => `빠뜨린 말이 있어요: ${w}`,
  sets: (w) => `세트 수가 맞는지 확인이 필요해요: ${w}`,
  session: (w) => `어느 세션인지 확인이 필요해요${w && `: ${w}`}`,
  'no-count': (w) => `횟수나 시간을 말하지 않았어요: ${w}`,
  'no-record': (w) => `무게 기록이 없는 운동이라 확인이 필요해요: ${w}`,
  heavy: (w) => `최고 무게보다 많이 무거워요: ${w}`,
  range: (w) => `횟수나 세트 수가 너무 많아요: ${w}`,
  touched: (w) => `오늘 이미 적은 운동이에요: ${w}`,
  others: (w) => `적어 둔 다른 운동의 값도 바뀌어요: ${w}`,
  loses: () => '라운드로 바꾸면 적어 둔 값이 사라져요',
  adjusted: (w) => w,
};

/** 말한 세션과 다른 곳에 들어가는 운동. 세션 이름 뒤에 말한 운동은 그 세션 것이다 */
function wrongSessions(tokens: Token[], at: (number | undefined)[], res: ParseResponse, ai: AiPlan, ctx: AiContext): string[] | undefined {
  const kinds = tokens.flatMap((x, i) => (x.t === 'kind' ? [{ i, id: sessionFor(x.kind, ctx).session.id, text: x.text }] : []));
  const box = boxOf(ctx).id;
  const wrong = res.items.flatMap((x, k) => {
    const from = at[k];
    if (from === undefined) return [];
    return ai.picks[k].sessionId === (kinds.filter((y) => y.i < from).pop()?.id ?? box) ? [] : [x.said];
  });
  const groups = ai.plan.groups.map((g) => g.session.id);
  const lost = kinds.filter((y) => !groups.includes(y.id)).map((y) => y.text);
  const extra = groups.some((id) => id !== box && !kinds.some((y) => y.id === id));
  return wrong.length || lost.length || extra ? [...wrong, ...lost] : undefined;
}

/** 확인 없이 바로 기록하면 안 되는 이유. 비어 있으면 바로 기록해도 된다 */
export function confirmReasons(text: string, res: ParseResponse, ai: AiPlan, ctx: AiContext): ConfirmReason[] {
  const found = new Map<ConfirmCode, string[]>();
  const add = (code: ConfirmCode, ...what: string[]) => found.set(code, [...new Set([...(found.get(code) ?? []), ...what])]);
  const { plan, picks } = ai;
  const tokens = parseTokens(text, ctx.exercises);
  const { at, left } = matchWords(tokens, res);

  if (!canApply(plan)) add('no-exercise', ...plan.groups.flatMap((g) => g.items.filter((i) => !i.exercise).map((i) => i.said)));
  if (plan.unknown.length) add('unknown', ...plan.unknown);
  if (ai.ambiguous.length) add('ambiguous', ...ai.ambiguous);
  // 줄임말이나 오타를 AI가 알아들은 것. 한 번 확인하고 고른 이름(choices)은 다시 묻지 않는다
  res.items.forEach(({ said }, k) => {
    const ex = picks[k].exercise;
    if (ex && ctx.choices?.[said] !== ex.id && !findExercises(said, ctx, boxOf(ctx)).includes(ex)) add('guess', `${said} → ${ex.name}`);
  });
  const { invented, unused } = compareNumbers(tokens, res, picks, new Set(at.filter((x) => x !== undefined)), /각각|모두|전부|둘 ?다/.test(text));
  if (invented.length) add('invented', ...invented);
  if (unused.length) add('unused', ...unused);
  const unheard = res.items.filter((_, k) => at[k] === undefined).map((i) => i.said);
  if (left.length || unheard.length) add('missing', ...(left.length ? left : unheard));
  const sessions = wrongSessions(tokens, at, res, ai, ctx);
  if (sessions) add('session', ...sessions);

  res.items.forEach((x, k) => {
    const ex = picks[k].exercise;
    if (!ex) return;
    const session = plan.groups.find((g) => g.session.id === picks[k].sessionId)!.session;
    const silent = x.bouts.filter((b) => !b.counts.length && b.distanceKm === null).length;
    if (!follows(ex, {}, session) && (silent > 0 || !x.bouts.length)) add('no-count', ex.name);
    if (addsLastSet(tokens, x)) add('sets', ex.name);
    if (x.bouts.some((b) => (b.sets ?? 0) > MAX_SET_COUNT)) add('range', ex.name);
  });
  for (const g of plan.groups) for (const i of g.items) {
    const ex = i.exercise;
    if (!ex) continue;
    if (ex.type === 'weight') {
      const best = computePRs(ex, ctx.entries).maxWeight?.value;
      if (best === undefined) add('no-record', ex.name);
      else if (i.sets.some((s) => (s.weightKg ?? 0) > best * HEAVY)) add('heavy', ex.name);
    }
    if (countsReps(ex) && i.sets.some((s) => (s.reps ?? 0) > MAX_REPS)) add('range', ex.name);
    if (ctx.touched?.has(blockKey({ sessionId: g.session.id, exerciseId: ex.id }))) add('touched', ex.name);
    if (i.notes.length) add('adjusted', ...i.notes);
  }
  if (plan.groups.some((g) => g.loses)) add('loses');
  // 라운드 수나 공통 횟수가 바뀌면 말하지 않은 운동의 세트도 따라 바뀐다
  if (ctx.touched && canApply(plan)) {
    const exOf = (id: string) => ctx.exercises.find((e) => e.id === id);
    const after = applySpeech({ sessions: ctx.sessions, exercises: ctx.blocks }, plan, new Set(), exOf);
    for (const b of ctx.blocks) {
      const key = blockKey(b);
      if (!ctx.touched.has(key) || after.keys.includes(key)) continue;
      if (JSON.stringify(after.exercises.find((x) => blockKey(x) === key)?.sets) !== JSON.stringify(b.sets)) add('others', exOf(b.exerciseId)?.name ?? '운동');
    }
  }
  return [...found].map(([code, what]) => ({ code, text: SAY[code](what.join(', ')) }));
}
