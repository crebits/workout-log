import type { Entry, Exercise, ISODate } from '../types';
import { DEFAULT_INCREMENT_KG, MUSCLES } from '../types';
import { cycleLength, dayMinutes, intensities, isRounds, planSets, problemsOf, type Intensity, type SuggestKind, type SuggestRequest, type SuggestResponse, type Wish } from '../ai/suggest';
import { DEFAULT_RANGE, type PlannedRoutine } from '../data/repo';
import { parseNum } from '../lib/number';
import { measureOf } from './measure';
import { musclesOf, weeklySets } from './muscles';
import { nameKey } from './speech';
import { startWeight } from './startWeight';

/** 등록하기 전의 추천안. 숫자는 고치는 중일 수 있어 글자로 둔다 */
export interface PlanItem {
  ex: Exercise;
  /** 등록할 때 새로 만들 운동 */
  isNew: boolean;
  sets: string; min: string; max: string;
  /** 직접 적은 시작 무게. 없으면 어림한 값 */
  kg?: string;
}
export interface PlanSession { kind: SuggestKind; rounds: string; items: PlanItem[] }
export interface PlanDay { name: string; intensity: Intensity; sessions: PlanSession[] }

const MAX_EXERCISES = 300;

/** 고른 조건, 운동 이름과 부위, 부위별 세트 수만 보낸다. 무게와 메모는 보내지 않는다 */
export function buildSuggest(wish: Wish, all: Exercise[], entries: Entry[], today: ISODate): { request: SuggestRequest; sent: Exercise[] } {
  const live = all.filter((e) => !e.deletedAt);
  const last = new Map<string, string>();
  for (const e of entries) for (const b of e.exercises) if ((last.get(b.exerciseId) ?? '') < e.date) last.set(b.exerciseId, e.date);
  const sent = [...live].sort((a, b) => (last.get(b.id) ?? '').localeCompare(last.get(a.id) ?? '')).slice(0, MAX_EXERCISES);
  const known = (ms: string[]) => ms.filter((m) => (MUSCLES as readonly string[]).includes(m));
  return {
    sent,
    request: { v: 1, wish, exercises: sent.map((e, i) => ({ n: i + 1, name: e.name.slice(0, 60), type: e.type, unit: measureOf(e), muscles: known(musclesOf(e)) })), recent: Object.fromEntries(Object.entries(weeklySets(live, entries, today)).filter(([m]) => known([m]).length)) },
  };
}

/** AI의 답을 추천안으로. 기다리는 동안 지운 운동은 빼고, 이름이 같은 새 운동은 있는 운동을 쓴다 */
export function toPlan(res: SuggestResponse, wish: Wish, sent: Exercise[], now: Exercise[]): PlanDay[] {
  const live = now.filter((e) => !e.deletedAt);
  const added = new Map(res.added.map((e): [number, { ex: Exercise; isNew: boolean }] => {
    const same = live.find((x) => nameKey(x.name) === nameKey(e.name));
    return [e.n, same ? { ex: same, isNew: false } : { isNew: true, ex: {
      id: `new:${nameKey(e.name)}`, createdAt: 0, updatedAt: 0, name: e.name, type: e.type, ...(e.unit === 'seconds' ? { measure: 'seconds' as const } : {}),
      incrementKg: DEFAULT_INCREMENT_KG, primaryMuscles: e.muscles, secondaryMuscles: [], note: '',
    } }];
  }));
  const unitOf = new Map(res.added.map((e) => [e.n, e]));
  const find = (n: number) => { const ex = live.find((x) => x.id === sent[n - 1]?.id); return ex ? { ex, isNew: false } : added.get(n); };
  const level = intensities(wish);
  const titles = new Map<string, number>();
  return res.days.map((d, k): PlanDay => {
    // 이름과 강도가 같은 날이 둘이면 일지에서 고를 때 구분되지 않는다
    const title = `${d.name}/${level[k]}`;
    const nth = (titles.get(title) ?? 0) + 1;
    titles.set(title, nth);
    return {
      name: nth > 1 ? `${d.name} ${nth}` : d.name, intensity: level[k],
      sessions: d.sessions.map((s): PlanSession => ({
        kind: s.kind, rounds: String(s.rounds),
        items: s.items.flatMap((i): PlanItem[] => {
          const hit = find(i.ex);
          if (!hit) return [];
          const asked = unitOf.get(i.ex) ?? sent[i.ex - 1];
          const unit = 'unit' in asked ? asked.unit : measureOf(asked);
          const same = (asked.type === 'cardio') === (hit.ex.type === 'cardio') && (asked.type === 'cardio' || unit === measureOf(hit.ex));
          return [{ ...hit, sets: String(i.sets), ...(same ? { min: String(i.min), max: String(i.max) } : rangeFor(hit.ex)) }];
        }).filter((i, j, xs) => xs.findIndex((x) => x.ex.id === i.ex.id) === j),
      })).filter((s) => s.items.length > 0),
    };
  });
}

/** 바꾼 운동의 단위가 다를 때 쓰는 기본 목표. 유산소는 10분 */
export function rangeFor(ex: Exercise): { min: string; max: string } {
  if (ex.type === 'cardio') return { min: '10', max: '10' };
  const r = DEFAULT_RANGE[measureOf(ex)];
  return { min: String(r.min), max: String(r.max) };
}

const whole = (s: string, max: number): number | undefined => { const n = parseNum(s); return n !== undefined && Number.isInteger(n) && n >= 1 && n <= max ? n : undefined; };

/** 화면에 보일 셈: 날마다의 예상 시간, 부위별 주간 세트, 조건에 어긋나는 점 */
export function measurePlan(plan: PlanDay[], wish: Wish): { minutes: number[]; sets: [string, number][]; problems: string[] } {
  const list = [...new Map(plan.flatMap((d) => d.sessions.flatMap((s) => s.items.map((i) => [i.ex.id, i.ex] as const)))).values()];
  const numberOf = new Map(list.map((e, i) => [e.id, i + 1]));
  const days = plan.map((d) => ({ name: d.name, sessions: d.sessions.map((s) => ({
    kind: s.kind, rounds: whole(s.rounds, 50) ?? 1,
    items: s.items.map((i) => { const min = whole(i.min, 3600) ?? 1; return { ex: numberOf.get(i.ex.id)!, sets: whole(i.sets, 20) ?? 1, min, max: whole(i.max, 3600) ?? min }; }),
  })) }));
  const exercises = list.map((e, i) => ({ n: i + 1, name: e.name, type: e.type, unit: measureOf(e), muscles: musclesOf(e) }));
  const sets = planSets(days, cycleLength(wish), (n) => musclesOf(list[n - 1]));
  return {
    minutes: days.map((d) => dayMinutes(d, (n) => list[n - 1].type)),
    sets: MUSCLES.filter((m) => sets[m]).map((m) => [m, sets[m]]),
    problems: problemsOf({ v: 1, added: [], days, reason: '' }, { wish, exercises }),
  };
}

/** 시작 무게 칸의 값: 직접 적었으면 그 값, 아니면 지난 기록으로 어림한 값 */
export function weightOf(i: PlanItem, entries: Entry[], today: ISODate): string {
  const reps = whole(i.min, 3600);
  return i.kg ?? (i.isNew || measureOf(i.ex) === 'seconds' || !reps ? '' : String(startWeight(i.ex, entries, today, reps) ?? ''));
}

/** 등록할 루틴과 휴식. 잘못 적은 칸이 있으면 알려 줄 글을 돌려준다 */
export function toRoutines(plan: PlanDay[], wish: Wish, entries: Entry[], today: ISODate): PlannedRoutine[] | string {
  const out: PlannedRoutine[] = [];
  for (const [k, d] of plan.entries()) {
    if (!d.sessions.length) return `${k + 1}. ${d.name}: 운동이 없어요. 다시 추천받아 주세요.`;
    const plain = d.sessions.length === 1 && d.sessions[0].kind === 'general';
    const sessions: NonNullable<PlannedRoutine['sessions']> = [];
    const items: PlannedRoutine['items'] = [];
    for (const s of d.sessions) {
      const rounds = whole(s.rounds, 50);
      if (isRounds(s.kind) && !rounds) return `${k + 1}. ${d.name}: 라운드 수를 확인해 주세요.`;
      const id = crypto.randomUUID();
      sessions.push({ id, kind: s.kind, ...(isRounds(s.kind) ? { mode: 'rounds', rounds } : { mode: 'sets' }) });
      for (const i of s.items) {
        const at = `${k + 1}. ${d.name} ${i.ex.name}`;
        const exercise = i.isNew ? { name: i.ex.name, type: i.ex.type, ...(i.ex.measure ? { measure: i.ex.measure } : {}), primaryMuscles: i.ex.primaryMuscles } : i.ex.id;
        const base = { exercise, ...(plain ? {} : { sessionId: id }), order: items.length };
        const min = whole(i.min, 3600); const max = whole(i.max, 3600);
        if (i.ex.type === 'cardio') {
          if (!min) return `${at}: 시간을 확인해 주세요.`;
          items.push({ ...base, targetRepsMin: DEFAULT_RANGE.reps.min, targetRepsMax: DEFAULT_RANGE.reps.max, targetDurationMin: min });
          continue;
        }
        if (!min || !max || min > max) return `${at}: 목표 횟수를 확인해 주세요 (최소 ≤ 최대).`;
        const sets = whole(i.sets, 20);
        if (!isRounds(s.kind) && !sets) return `${at}: 세트 수를 확인해 주세요 (1~20).`;
        const text = i.ex.type === 'weight' ? weightOf(i, entries, today).trim() : '';
        const kg = text ? parseNum(text) : undefined;
        if (text && !(kg !== undefined && kg >= 0)) return `${at}: 시작 무게를 확인해 주세요.`;
        items.push({ ...base, targetRepsMin: min, targetRepsMax: max, ...(isRounds(s.kind) ? {} : { targetSets: sets }), startReps: min, ...(kg ? { startWeightKg: kg } : {}) });
      }
    }
    out.push({ name: d.name.trim() || '운동', kind: 'workout', intensity: d.intensity, items, ...(plain ? {} : { sessions }) });
    if ((k + 1) % wish.workDays === 0) for (let r = 0; r < wish.restDays; r++) out.push({ name: '휴식', kind: 'rest', intensity: null, items: [] });
  }
  return out;
}
