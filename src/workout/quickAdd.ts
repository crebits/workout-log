import type { Entry, Exercise, ISODate, WorkoutSet } from '../types';
import { findLast, type Target } from './lookup';
import type { ExerciseHint } from './prefill';
import { countOf, measureOf, withCount } from './measure';

/** 한 줄 추가 칸의 값. weightKg는 맨몸 운동에선 추가 무게 */
export interface QuickValues { weightKg?: number; count?: number; setCount: number; durationMin?: number; distanceKm?: number }

export const DEFAULT_SET_COUNT = 3;
export const MAX_SET_COUNT = 20;

export const isValidSetCount = (n: number | undefined): boolean =>
  n !== undefined && Number.isInteger(n) && n >= 1 && n <= MAX_SET_COUNT;

/** 본 세트가 있는 가장 가까운 기록 */
export function lastWorking(ex: Exercise, entries: Entry[], date: ISODate, target: Target = {}): { sets: WorkoutSet[]; date: ISODate; after: boolean } | undefined {
  const work = (sets: WorkoutSet[]) => sets.filter((s) => !s.isWarmup);
  const found = findLast(entries, ex.id, date, target, (bs) => bs.some((b) => work(b.sets).length > 0));
  return found && { sets: work(found.blocks.flatMap((b) => b.sets)), date: found.entry.date, after: found.after };
}

/** 그 날짜 이전의 가장 최근 기록(없으면 가장 가까운 이후 기록, 디로드·삭제 제외)으로 기본값을 만든다 */
export function quickDefaults(ex: Exercise, entries: Entry[], date: ISODate, target: Target = {}): QuickValues {
  const last = lastWorking(ex, entries, date, target);
  if (!last) return ex.type === 'cardio' ? { setCount: 1 } : { setCount: DEFAULT_SET_COUNT };
  const { sets } = last;
  // 라운드 세션에는 첫 라운드 값을 쓴다 (21-15-9에서 9가 아니라 21)
  const s = target.session?.mode === 'rounds' ? sets[0] : sets[sets.length - 1];
  const out: QuickValues = { setCount: ex.type === 'cardio' ? 1 : Math.min(MAX_SET_COUNT, sets.length) };
  if (ex.type === 'cardio') {
    if (s.durationSec !== undefined) out.durationMin = Math.round((s.durationSec / 60) * 100) / 100;
    if (s.distanceKm !== undefined) out.distanceKm = s.distanceKm;
    return out;
  }
  const weight = ex.type === 'weight' ? s.weightKg : s.addedWeightKg;
  if (weight !== undefined) out.weightKg = weight;
  const count = countOf(measureOf(ex), s);
  if (count !== undefined) out.count = count;
  return out;
}

/** 같은 값의 본 세트를 세트 수만큼 만든다. 유산소는 1세트 */
export function buildQuickSets(ex: Exercise, v: QuickValues): WorkoutSet[] {
  if (ex.type === 'cardio') {
    const s: WorkoutSet = { isWarmup: false };
    if (v.durationMin !== undefined) s.durationSec = Math.round(v.durationMin * 60);
    if (v.distanceKm !== undefined) s.distanceKm = v.distanceKm;
    return [s];
  }
  const base: WorkoutSet = { isWarmup: false };
  if (v.weightKg !== undefined) base[ex.type === 'weight' ? 'weightKg' : 'addedWeightKg'] = v.weightKg;
  const one = v.count === undefined ? base : withCount(measureOf(ex), base, v.count);
  return Array.from({ length: v.setCount }, () => ({ ...one }));
}

/** 루틴과 상관없이 그 운동의 가장 최근 기록(디로드 제외, 없으면 이후 기록). 지난번 표시용 */
export function lastHint(ex: Exercise, entries: Entry[], date: ISODate, target: Target = {}): ExerciseHint | undefined {
  const found = findLast(entries, ex.id, date, target);
  if (!found) return undefined;
  return {
    lastSets: found.blocks.flatMap((b) => b.sets).map((s) => ({ ...s })), lastDate: found.entry.date, ready: false, bodyweightReady: false,
    ...(found.session?.mode === 'rounds' ? { lastRounds: found.session.rounds } : {}), ...(found.after ? { after: true } : {}),
  };
}
