import { MUSCLES, type ExerciseType } from '../types';
import { musclesOf } from '../workout/muscles';

// 루틴 추천에서 앱과 서버가 주고받는 것과 답의 검사

export const GOALS = ['strength', 'muscle', 'fat', 'athletic'] as const;
export type Goal = (typeof GOALS)[number];
export const GOAL_LABEL: Record<Goal, string> = { strength: '스트렝스', muscle: '근비대', fat: '다이어트', athletic: '운동능력' };

/** 화면에서 고른 조건 */
export interface Wish {
  goal: Goal; also: Goal[];
  /** 운동 workDays일 + 휴식 restDays일을 repeat번 */
  workDays: number; restDays: number; repeat: number;
  minutes: number;
  /** 되풀이마다 고중량과 저중량을 번갈아 */
  alternate: boolean;
  avoid: string; more: string;
}
export const DEFAULT_WISH: Wish = { goal: 'strength', also: ['muscle', 'fat', 'athletic'], workDays: 3, restDays: 1, repeat: 2, minutes: 60, alternate: true, avoid: '', more: '' };
export const LIMITS = { workDays: [1, 6], restDays: [0, 3], repeat: [1, 4], minutes: [20, 150] } as const;
export const MAX_DAYS = 8;
export const MAX_NOTE = 300;
const MAX_EXERCISES = 300;

export type Intensity = 'heavy' | 'light' | null;
/** 운동하는 날마다의 강도. 번갈아가 아니면 모두 null */
export const intensities = (w: Wish): Intensity[] =>
  Array.from({ length: w.workDays * w.repeat }, (_, i) => (w.alternate && w.repeat > 1 ? (Math.floor(i / w.workDays) % 2 ? 'light' : 'heavy') : null));
export const cycleLength = (w: Wish) => (w.workDays + w.restDays) * w.repeat;

export interface SuggestExercise { n: number; name: string; type: ExerciseType; unit: 'reps' | 'seconds'; muscles: string[] }
export interface SuggestRequest {
  v: 1; wish: Wish; exercises: SuggestExercise[];
  /** 최근 4주의 부위별 주간 세트 수 */
  recent: Record<string, number>;
  /** 앞선 답과 어긋난 점. 고쳐서 다시 받을 때만 */
  fix?: { previous: SuggestResponse; problems: string[] };
}

export const SUGGEST_KINDS = ['strength', 'general', 'superset', 'circuit', 'metcon', 'cardio'] as const;
export type SuggestKind = (typeof SUGGEST_KINDS)[number];
/** 라운드로 도는 세션. 세트 수 대신 rounds를 쓴다 */
export const isRounds = (k: SuggestKind) => k !== 'strength' && k !== 'general';
/** min·max: 횟수(초로 세는 운동은 초), 유산소는 분 */
export interface SuggestItem { ex: number; sets: number; min: number; max: number }
export interface SuggestSession { kind: SuggestKind; rounds: number; items: SuggestItem[] }
export interface SuggestDay { name: string; sessions: SuggestSession[] }
/** 목록에 없는 운동. 번호는 NEW_FROM부터 */
export type NewExercise = SuggestExercise;
export interface SuggestResponse { v: 1; added: NewExercise[]; days: SuggestDay[]; reason: string }
export const NEW_FROM = 1001;

const object = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const list = (items: object) => ({ type: 'array', items });
const int = { type: 'integer' };
const oneOf = (values: readonly string[]) => ({ type: 'string', enum: values });
const TYPES = ['weight', 'bodyweight', 'cardio'] as const;
const UNITS = ['reps', 'seconds'] as const;

export const SUGGEST_SCHEMA: object = object({
  added: list(object({ n: int, name: { type: 'string' }, type: oneOf(TYPES), unit: oneOf(UNITS), muscles: list(oneOf(MUSCLES)) })),
  days: list(object({
    name: { type: 'string' },
    sessions: list(object({ kind: oneOf(SUGGEST_KINDS), rounds: int, items: list(object({ ex: int, sets: int, min: int, max: int })) })),
  })),
  reason: { type: 'string' },
});

class Bad extends Error {}
const need = (ok: boolean): void => { if (!ok) throw new Bad(); };
const obj = (x: unknown): Record<string, unknown> => { need(typeof x === 'object' && x !== null && !Array.isArray(x)); return x as Record<string, unknown>; };
const arr = <T>(x: unknown, each: (v: unknown, i: number) => T, max = 50): T[] => { need(Array.isArray(x) && x.length <= max); return (x as unknown[]).map(each); };
const str = (x: unknown, max: number): string => { need(typeof x === 'string'); return (x as string).trim().slice(0, max); };
const whole = (x: unknown, min: number, max: number): number => { need(Number.isInteger(x) && (x as number) >= min && (x as number) <= max); return x as number; };
const pick = <T extends string>(x: unknown, values: readonly T[]): T => { need((values as readonly unknown[]).includes(x)); return x as T; };
const attempt = <T>(read: () => T): T | null => { try { return read(); } catch (e) { if (e instanceof Bad) return null; throw e; } };

const exercise = (v: unknown): SuggestExercise => {
  const e = obj(v);
  const name = str(e.name, 60);
  need(name !== '');
  const type = pick(e.type, TYPES);
  return { n: whole(e.n, 1, 9999), name, type, unit: type === 'cardio' ? 'reps' : pick(e.unit, UNITS), muscles: arr(e.muscles ?? [], (m) => MUSCLES.find((x) => x === m)).filter((m) => m !== undefined) };
};

export function checkWish(x: unknown): Wish | null {
  return attempt(() => {
    const w = obj(x);
    const within = (k: keyof typeof LIMITS) => whole(w[k], LIMITS[k][0], LIMITS[k][1]);
    const goal = pick(w.goal, GOALS);
    const wish: Wish = {
      goal, also: [...new Set(arr(w.also, (g) => pick(g, GOALS)))].filter((g) => g !== goal),
      workDays: within('workDays'), restDays: within('restDays'), repeat: within('repeat'), minutes: within('minutes'),
      alternate: w.alternate === true, avoid: str(w.avoid, MAX_NOTE), more: str(w.more, MAX_NOTE),
    };
    need(wish.workDays * wish.repeat <= MAX_DAYS);
    return wish;
  });
}

/** 답의 모양. 모르는 번호의 운동과 남는 날은 빼고, 날이 모자라면 쓸 수 없다 */
function readAnswer(x: unknown, wish: Wish, exercises: SuggestExercise[]): SuggestResponse {
  const o = obj(x);
  const added = arr(o.added ?? [], exercise);
  need(added.every((e, i) => e.n >= NEW_FROM && added.findIndex((y) => y.n === e.n) === i));
  const count = wish.workDays * wish.repeat;
  const known = new Set([...exercises, ...added].map((e) => e.n));
  const days = arr(o.days, obj).slice(0, count).map((d): SuggestDay => {
    const sessions = arr(d.sessions, (y): SuggestSession => {
      const s = obj(y);
      const kind = pick(s.kind, SUGGEST_KINDS);
      return {
        kind, rounds: isRounds(kind) && kind !== 'cardio' ? whole(s.rounds, 1, 20) : 1,
        items: arr(s.items, obj).filter((i) => known.has(i.ex as number)).map((i): SuggestItem => {
          const ex = i.ex as number;
          const min = whole(i.min, 1, 3600); const max = whole(i.max, 1, 3600);
          return { ex, sets: isRounds(kind) ? 1 : whole(i.sets, 1, 20), min: Math.min(min, max), max: Math.max(min, max) };
        }),
      };
    }).filter((s) => s.items.length > 0);
    need(sessions.length > 0);
    return { name: str(d.name, 40) || '운동', sessions };
  });
  need(days.length === count);
  const used = new Set(days.flatMap((d) => d.sessions.flatMap((s) => s.items.map((i) => i.ex))));
  return { v: 1, added: added.filter((e) => used.has(e.n)), days, reason: str(o.reason ?? '', 600) };
}

export const checkSuggest = (x: unknown, req: Pick<SuggestRequest, 'wish' | 'exercises'>): SuggestResponse | null => attempt(() => readAnswer(x, req.wish, req.exercises));

/** 서버가 받은 요청을 확인한다. 모르는 항목은 AI에 넘기지 않게 버린다 */
export function checkSuggestRequest(x: unknown): SuggestRequest | null {
  return attempt(() => {
    const o = obj(x);
    need(o.v === 1);
    const wish = checkWish(o.wish);
    need(wish !== null);
    const exercises = arr(o.exercises, exercise, MAX_EXERCISES);
    need(exercises.every((e, i) => e.n === i + 1));
    const recent = Object.fromEntries(Object.entries(obj(o.recent)).map(([m, n]) => [pick(m, MUSCLES), whole(n, 0, 999)]));
    const fix = o.fix === undefined ? undefined : obj(o.fix);
    return {
      v: 1, wish: wish!, exercises, recent,
      ...(fix ? { fix: { previous: readAnswer(fix.previous, wish!, exercises), problems: arr(fix.problems, (p) => str(p, 200)) } } : {}),
    };
  });
}

/** 예상 시간(분): 세트마다 고중량 3분 30초·그 밖 2분 30초, 라운드는 운동 하나에 45초, 유산소는 목표 시간 */
export function dayMinutes(day: SuggestDay, typeOf: (ex: number) => ExerciseType | undefined): number {
  return Math.round(day.sessions.reduce((sum, s) => sum + s.items.reduce((t, i) => {
    if (typeOf(i.ex) === 'cardio') return t + i.min * s.rounds;
    return t + (isRounds(s.kind) ? s.rounds * 0.75 : i.sets * (i.max <= 6 ? 3.5 : 2.5));
  }, 0), 0));
}

const CONDITIONING: readonly SuggestKind[] = ['circuit', 'metcon', 'cardio'];

/** 추천한 순환의 부위별 주간 세트 수. 가볍게 도는 서킷·메트콘은 세지 않는다 */
export function planSets(days: SuggestDay[], cycle: number, musclesAt: (ex: number) => string[]): Record<string, number> {
  const sum: Record<string, number> = {};
  for (const s of days.flatMap((d) => d.sessions)) for (const i of CONDITIONING.includes(s.kind) ? [] : s.items) {
    for (const m of musclesAt(i.ex)) sum[m] = (sum[m] ?? 0) + (isRounds(s.kind) ? s.rounds : i.sets);
  }
  return Object.fromEntries(Object.entries(sum).map(([m, n]) => [m, Math.round((n * 7) / cycle)]));
}

export const MAJOR = ['가슴', '등', '어깨', '하체'] as const;

const MAX_SETS = 8;
/** 시간을 채울 때 늘리는 끝, 줄일 때 남기는 끝 */
const FILL_TO = 5; const CUT_TO = 2;
/** 더 늘릴 세트가 없을 때 유산소를 늘리는 끝(분) */
const CARDIO_TO = 20;
/** 한 부위에 한 주 동안 하는 세트의 끝 */
const MAX_WEEKLY = 20;
const musclesIn = (all: Map<number, SuggestExercise>) => (n: number): string[] => { const e = all.get(n); return e ? musclesOf({ ...e, primaryMuscles: e.muscles }) : []; };

/** 고른 조건과 목표에 어긋나는 점. 앱이 셀 수 있는 것만 본다 */
export function problemsOf(res: SuggestResponse, req: Pick<SuggestRequest, 'wish' | 'exercises'>): string[] {
  const { wish } = req;
  const all = new Map([...req.exercises, ...res.added].map((e) => [e.n, e]));
  const nameOf = (n: number) => all.get(n)?.name ?? '';
  const level = intensities(wish);
  const out: string[] = [];
  res.days.forEach((d, k) => {
    const at = `${k + 1}일째(${d.name})`;
    const lifts = d.sessions.filter((s) => !isRounds(s.kind)).flatMap((s) => s.items).filter((i) => all.get(i.ex)?.type !== 'cardio');
    for (const s of d.sessions) {
      const twice = s.items.find((i, j) => s.items.findIndex((y) => y.ex === i.ex) !== j);
      if (twice) out.push(`${at}: 한 세션에 ${nameOf(twice.ex)}가 두 번 있음`);
      for (const i of s.items) if (i.sets > MAX_SETS) out.push(`${at}: ${nameOf(i.ex)}가 ${i.sets}세트로 ${MAX_SETS}세트를 넘음`);
    }
    const min = dayMinutes(d, (n) => all.get(n)?.type);
    if (min > wish.minutes * 1.2) out.push(`${at}: 예상 ${min}분으로 ${wish.minutes}분을 많이 넘음. 세트나 운동을 줄일 것`);
    if (min < wish.minutes * 0.6) out.push(`${at}: 예상 ${min}분으로 ${wish.minutes}분에 크게 모자람. 세트나 운동을 늘릴 것`);
    if (level[k] === 'light') {
      const low = lifts.find((i) => all.get(i.ex)?.type === 'weight' && all.get(i.ex)?.unit === 'reps' && i.min < 8);
      if (low) out.push(`${at}: 저중량 날인데 ${nameOf(low.ex)}가 ${low.min}~${low.max}회임. 8~12회로 할 것`);
    } else if ([wish.goal, ...wish.also].includes('strength')) {
      const heavy = lifts.some((i) => i.min >= 3 && i.max <= 6 && (wish.goal !== 'strength' || (i.sets >= 3 && i.sets <= 5)));
      if (!heavy) out.push(`${at}: 3~6회로 하는 고중량 복합 운동이 없음. 맨 앞에 3~5세트로 넣을 것`);
    }
  });
  const want = (g: Goal) => wish.goal === g || wish.also.includes(g);
  const daysWith = (kinds: readonly SuggestKind[]) => res.days.filter((d) => d.sessions.some((s) => kinds.includes(s.kind))).length;
  const sets = planSets(res.days, cycleLength(wish), musclesIn(all));
  const low = wish.goal === 'muscle' ? 10 : want('muscle') ? 8 : 0;
  for (const m of MAJOR) {
    const n = sets[m] ?? 0;
    if (n < low) out.push(`${m} 운동이 주 ${n}세트로 ${low}세트보다 적음`);
    if (n > MAX_WEEKLY * 1.2) out.push(`${m} 운동이 주 ${n}세트로 ${MAX_WEEKLY}세트보다 많음`);
  }
  if (want('fat')) {
    const least = wish.goal === 'fat' ? Math.ceil(res.days.length / 2) : Math.min(2, res.days.length);
    const n = daysWith(CONDITIONING);
    if (n < least) out.push(`유산소·서킷·메트콘을 하는 날이 ${n}일로 ${least}일보다 적음`);
  }
  if (want('athletic') && daysWith(['metcon']) < 1) out.push('메트콘(metcon) 세션이 없음. 한 번 이상 넣을 것');
  return out;
}

/** AI가 자주 틀리는 셈을 앱이 맞춘다: 겹친 운동, 저중량 날의 횟수, 고른 시간에 맞는 세트·라운드 수 */
export function tidy(res: SuggestResponse, req: Pick<SuggestRequest, 'wish' | 'exercises'>): SuggestResponse {
  const all = new Map([...req.exercises, ...res.added].map((e) => [e.n, e]));
  const typeOf = (n: number) => all.get(n)?.type;
  const level = intensities(req.wish);
  const days = res.days.map((d, k): SuggestDay => ({
    ...d,
    // 유산소가 하나도 없는 유산소 세션은 서킷으로 본다
    sessions: d.sessions.map((s) => (s.kind === 'cardio' && !s.items.some((i) => typeOf(i.ex) === 'cardio') ? { ...s, kind: 'circuit' as const, rounds: 3 } : s)).map((s): SuggestSession => ({
      ...s,
      items: s.items.filter((i, j) => s.items.findIndex((y) => y.ex === i.ex) === j && (s.kind !== 'cardio' || typeOf(i.ex) === 'cardio')).map((i) => {
        const e = all.get(i.ex);
        const low = level[k] === 'light' && !isRounds(s.kind) && e?.type === 'weight' && e.unit === 'reps' && i.min < 8;
        return { ...i, sets: Math.min(i.sets, MAX_SETS), ...(low ? { min: 8, max: 12 } : {}) };
      }),
    })).filter((s) => s.items.length > 0),
  }));
  const at = musclesIn(all);
  const perWeek = () => planSets(days, cycleLength(req.wish), at);
  // 세트 운동은 하나하나, 라운드 세션은 라운드 수가 늘리고 줄이는 단위
  type Dial = { main: boolean; muscles: string[]; get(): number; set(n: number): void };
  const dialsOf = (d: SuggestDay): Dial[] => d.sessions.flatMap((s): Dial[] => (s.kind === 'cardio' ? [] : isRounds(s.kind)
    ? [{ main: false, muscles: s.kind === 'superset' ? s.items.flatMap((i) => at(i.ex)) : [], get: () => s.rounds, set: (n) => { s.rounds = n; } }]
    : s.items.filter((i) => typeOf(i.ex) !== 'cardio').map((i) => ({ main: s.kind === 'strength', muscles: at(i.ex), get: () => i.sets, set: (n) => { i.sets = n; } }))));
  // 맨 앞의 무거운 운동은 마지막에 줄인다
  const cut = (dials: Dial[]): boolean => {
    const most = [...dials].reverse().filter((x) => x.get() > CUT_TO).sort((a, b) => Number(a.main) - Number(b.main) || b.get() - a.get())[0];
    most?.set(most.get() - 1);
    return !!most;
  };
  for (const m of MUSCLES) while ((perWeek()[m] ?? 0) > MAX_WEEKLY && cut(days.flatMap(dialsOf).filter((x) => x.muscles.includes(m))));
  for (const d of days) {
    const now = () => dayMinutes(d, typeOf);
    while (now() > req.wish.minutes * 1.1 && cut(dialsOf(d)));
    while (now() < req.wish.minutes * 0.8) {
      const week = perWeek();
      const least = dialsOf(d).filter((x) => x.get() < FILL_TO && x.muscles.every((m) => (week[m] ?? 0) < MAX_WEEKLY)).sort((a, b) => a.get() - b.get())[0];
      const run = d.sessions.filter((s) => s.kind === 'cardio').flatMap((s) => s.items).find((i) => i.min < CARDIO_TO);
      if (least) least.set(least.get() + 1);
      else if (run) { run.min++; run.max = Math.max(run.min, run.max); } else break;
    }
  }
  return { ...res, days };
}

export interface Suggested { res: SuggestResponse; problems: string[] }
/** 받아서 바로잡고 검사하고, 어긋나면 이유를 붙여 한 번 더 받는다. 두 번째가 실패하거나 더 나쁘면 첫 번째를 쓴다 */
export async function suggest(req: SuggestRequest, ask: (r: SuggestRequest) => Promise<SuggestResponse>, onRetry: () => void = () => {}): Promise<Suggested & { tries: number }> {
  const res = tidy(await ask(req), req);
  const problems = problemsOf(res, req);
  if (!problems.length) return { res, problems, tries: 1 };
  onRetry();
  try {
    const next = tidy(await ask({ ...req, fix: { previous: res, problems } }), req);
    const left = problemsOf(next, req);
    return left.length <= problems.length ? { res: next, problems: left, tries: 2 } : { res, problems, tries: 2 };
  } catch { return { res, problems, tries: 2 }; }
}
