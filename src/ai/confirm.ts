import type { Exercise, Session } from '../types';
import { MAX_SET_COUNT } from '../workout/quickAdd';
import { computePRs } from '../workout/records';
import { blockKey, countsReps, follows } from '../workout/sessions';
import { boxOf, canApply, findExercises, interpret, parseTokens } from '../workout/speech';
import { splitReps, splitScheme, type Num, type Token } from '../workout/speechTokens';
import type { ParsedItem, ParseResponse } from './contract';
import type { AiContext, AiPlan } from './toPlan';

export type ConfirmCode = 'no-exercise' | 'unknown' | 'ambiguous' | 'invented' | 'unused' | 'missing' | 'no-count' | 'no-record' | 'heavy' | 'range' | 'touched' | 'loses' | 'adjusted';
export interface ConfirmReason { code: ConfirmCode; text: string }

const HEAVY = 1.2;
const MAX_REPS = 100;

// ── 말한 숫자와 AI의 숫자 견주기 ──────────────────────────

/** 말한 숫자 하나. ways는 뜻할 수 있는 값들이고, 그중 하나가 AI의 답에 통째로 있어야 한다 */
interface Said { text: string; ways: number[][]; sets: boolean }

const SECONDS = { hour: 3600, min: 60, sec: 1 } as const;
const isTime = (n: Num): n is Num & { unit: keyof typeof SECONDS } => n.unit === 'hour' || n.unit === 'min' || n.unit === 'sec';
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** "1세트 60에 10회 2세트 70에 8회"의 1·2세트처럼 차례를 말한 숫자 */
function ordinals(tokens: Token[]): Set<Token> {
  const out = new Set<Token>();
  let run: Num[] = [];
  const close = () => { if (run.length > 1 && run.every((n, i) => n.v === i + 1)) run.forEach((n) => out.add(n)); run = []; };
  for (const x of tokens) { if (x.t === 'word') close(); else if (x.t === 'num' && x.unit === 'sets') run.push(x); }
  close();
  return out;
}

function saidNumbers(text: string, exercises: Exercise[]): Said[] {
  const tokens = parseTokens(text, exercises);
  const skip = ordinals(tokens);
  const out: Said[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const x = tokens[i];
    if (x.t === 'unknown') {
      // "5x5"는 숫자마다 보고, "-20"의 빼기는 어떤 값으로도 쓸 수 없다
      for (const m of x.text.matchAll(/-?\d+(?:\.\d+)?/g)) out.push({ text: x.text, ways: [[Number(m[0])]], sets: false });
    }
    if (x.t !== 'num' || skip.has(x)) continue;
    if (isTime(x)) {
      let sec = x.v * SECONDS[x.unit]; let said = x.text; let by: number = SECONDS[x.unit];
      for (let y = tokens[i + 1]; y?.t === 'num' && isTime(y) && SECONDS[y.unit] < by; y = tokens[i + 1]) { sec += y.v * SECONDS[y.unit]; by = SECONDS[y.unit]; said += ` ${y.text}`; i++; }
      out.push({ text: said, ways: [[Math.round(sec)]], sets: false });
      continue;
    }
    const ways = [[x.unit === 'm' ? x.v / 1000 : x.v]];
    // 4333, 21159처럼 붙은 숫자
    if (Number.isInteger(x.v) && x.raw.length >= 3) ways.push(splitReps(x.raw), splitScheme(x.raw) ?? []);
    out.push({ text: x.text, ways: ways.filter((w) => w.length), sets: x.unit === 'sets' });
  }
  return out;
}

/** 묶음을 풀어 센 세트 수. 세트마다 따로 답했을 때만 */
function spelledSets(i: ParsedItem): number | undefined {
  if (i.bouts.length < 2 && (i.bouts[0]?.counts.length ?? 0) < 2) return undefined;
  return i.bouts.reduce((n, b) => n + (b.counts.length > 1 ? b.counts.length : b.sets ?? 1), 0);
}

function compareNumbers(text: string, res: ParseResponse, exercises: Exercise[]): { invented: number[]; unused: string[] } {
  const said = saidNumbers(text, exercises);
  const given: number[] = []; const implied: number[] = [];
  for (const i of res.items) {
    if (i.weightDeltaKg !== null) given.push(Math.abs(i.weightDeltaKg));
    for (const b of i.bouts) {
      if (b.weightKg !== null) given.push(b.weightKg);
      if (b.distanceKm !== null) given.push(b.distanceKm);
      given.push(...b.counts);
      // 횟수를 세 개 적고 3세트라고 덧붙인 것은 지어낸 숫자가 아니다
      if (b.sets !== null) (b.counts.length > 1 && b.sets === b.counts.length ? implied : given).push(b.sets);
    }
    const total = spelledSets(i);
    if (total !== undefined && !(i.bouts.length === 1 && i.bouts[0].sets === total)) implied.push(total);
  }
  for (const s of res.sessions) given.push(...(s.rounds !== null ? [s.rounds] : []), ...(s.reps ?? []));

  const known = said.flatMap((s) => s.ways.flat());
  const invented = given.filter((n) => !known.some((k) => same(k, n)));
  const left = [...given]; const leftImplied = [...implied];
  const take = (from: number[], want: number[]) => {
    const copy = [...from];
    for (const n of want) { const k = copy.findIndex((x) => same(x, n)); if (k < 0) return false; copy.splice(k, 1); }
    from.splice(0, from.length, ...copy);
    return true;
  };
  const unused = said.filter((s) => !(s.sets && s.ways.some((w) => take(leftImplied, w))) && !s.ways.some((w) => take(left, w)) && !s.ways.some((w) => take(leftImplied, w)));
  return { invented: [...new Set(invented)], unused: [...new Set(unused.map((s) => s.text))] };
}

// ── 검사 ─────────────────────────────────────────────────

/** 확인 없이 바로 기록하면 안 되는 이유. 비어 있으면 바로 기록해도 된다 */
export function confirmReasons(text: string, res: ParseResponse, ai: AiPlan, ctx: AiContext): ConfirmReason[] {
  const found = new Map<ConfirmCode, string[]>();
  const add = (code: ConfirmCode, ...what: string[]) => found.set(code, [...new Set([...(found.get(code) ?? []), ...what])]);
  const { plan } = ai;
  const items = plan.groups.flatMap((g) => g.items.flatMap((i) => (i.exercise ? [{ i, ex: i.exercise, session: g.session as Session }] : [])));

  const nameless = plan.groups.flatMap((g) => g.items.filter((i) => !i.exercise).map((i) => i.said));
  if (!canApply(plan)) add('no-exercise', ...nameless);
  if (plan.unknown.length) add('unknown', ...plan.unknown);
  if (ai.ambiguous.length) add('ambiguous', ...ai.ambiguous);
  const { invented, unused } = compareNumbers(text, res, ctx.exercises);
  if (invented.length) add('invented', ...invented.map(String));
  if (unused.length) add('unused', ...unused);

  // AI가 통째로 빠뜨린 운동. 같은 말의 다른 후보를 골랐으면 괜찮다
  for (const r of interpret(text, ctx).groups.flatMap((g) => g.items)) {
    if (!r.exercise) continue;
    const could = new Set([r.exercise.id, ...findExercises(r.said, ctx, boxOf(ctx)).map((e) => e.id)]);
    if (!items.some(({ ex }) => could.has(ex.id)) && !nameless.some((n) => n.includes(r.said))) add('missing', r.exercise.name);
  }

  for (const { i, ex, session } of items) {
    const told = res.items.filter((x) => x.said === i.said);
    if (!follows(ex, {}, session) && !told.some((x) => x.bouts.some((b) => b.counts.length > 0 || b.distanceKm !== null))) add('no-count', ex.name);
    if (ex.type === 'weight') {
      const best = computePRs(ex, ctx.entries).maxWeight?.value;
      if (best === undefined) add('no-record', ex.name);
      else if (i.sets.some((s) => (s.weightKg ?? 0) > best * HEAVY)) add('heavy', ex.name);
    }
    if ((countsReps(ex) && i.sets.some((s) => (s.reps ?? 0) > MAX_REPS)) || told.some((x) => x.bouts.some((b) => (b.sets ?? 0) > MAX_SET_COUNT))) add('range', ex.name);
    if (ctx.touched?.has(blockKey({ sessionId: session.id, exerciseId: ex.id }))) add('touched', ex.name);
    if (i.notes.length) add('adjusted', ...i.notes);
  }
  if (plan.groups.some((g) => g.loses)) add('loses');

  const say: Record<ConfirmCode, (w: string) => string> = {
    'no-exercise': (w) => (w ? `등록되지 않은 운동이에요: ${w}` : '기록할 운동을 찾지 못했어요'),
    unknown: (w) => `못 알아들은 말이 있어요: ${w}`,
    ambiguous: (w) => `여러 운동에 맞는 이름이에요: ${w}`,
    invented: (w) => `말하지 않은 숫자가 들어 있어요: ${w}`,
    unused: (w) => `빠뜨린 숫자가 있어요: ${w}`,
    missing: (w) => `빠뜨린 운동이 있어요: ${w}`,
    'no-count': (w) => `횟수나 시간을 말하지 않았어요: ${w}`,
    'no-record': (w) => `무게 기록이 없는 운동이라 확인이 필요해요: ${w}`,
    heavy: (w) => `최고 무게보다 많이 무거워요: ${w}`,
    range: (w) => `횟수나 세트 수가 너무 많아요: ${w}`,
    touched: (w) => `오늘 이미 적은 운동이에요: ${w}`,
    loses: () => '라운드로 바꾸면 적어 둔 값이 사라져요',
    adjusted: (w) => w,
  };
  return [...found].map(([code, what]) => ({ code, text: say[code](what.join(', ')) }));
}
