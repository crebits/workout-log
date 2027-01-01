import type { Entry, ISODate, Routine, RoutineItem, Settings, WorkoutSet } from '../types';
import { compareISO } from '../lib/date';
import { walkRotation } from '../core/rotation';
import { deloadState, type DeloadState } from '../core/deload';
import { isStalled, type Attempt } from '../core/progression';
import { BASE_ID, follows, progresses, sessionOf, slotId } from './sessions';
import { pickBlocks } from './lookup';
import { countOf, measureOf } from './measure';
import type { Exercise } from '../types';

export interface AppStatus {
  nextRoutineId: string | null;
  inferredRestDates: ISODate[];
  deload: DeloadState;
  stalledCount: number;
  stallSignal: boolean;
}

export const STALL_SIGNAL_MIN = 3;

export function activeRoutines(routines: Routine[]): Routine[] {
  return routines.filter((r) => !r.deletedAt && !r.archivedAt).sort((a, b) => a.order - b.order);
}

/**
 * 루틴의 한 운동이 그 일지에서 한 본 세트. 없으면 null.
 * 세션이 있으면 같은 세션끼리만 본다. 세션 도입 전 기록은 그 운동의 첫 판단 대상 세션에만 이어 붙인다.
 */
function setsForItem(routine: Routine, item: RoutineItem, entry: Entry): WorkoutSet[] | null {
  const session = sessionOf(routine.sessions, item);
  const same = entry.exercises.filter((b) => b.exerciseId === item.exerciseId);
  let blocks;
  if (session) {
    blocks = same.filter((b) => slotId(sessionOf(entry.sessions, b)) === session.id);
    if (blocks.length === 0 && !routine.items.some((i) => i.exerciseId === item.exerciseId && i.sessionId === BASE_ID)) {
      const first = [...routine.items].sort((a, b) => a.order - b.order)
        .find((i) => i.exerciseId === item.exerciseId && progresses(sessionOf(routine.sessions, i)?.kind));
      if (first === item) blocks = same.filter((b) => !sessionOf(entry.sessions, b));
    }
  } else {
    const own = new Set((routine.sessions ?? []).map((s) => s.id));
    const picked = pickBlocks({ ...entry, exercises: same.filter((b) => !b.sessionId || !own.has(b.sessionId)) }, item.exerciseId);
    blocks = picked && progresses(picked.session?.kind) ? picked.blocks : [];
  }
  return blocks.length ? blocks.flatMap((b) => b.sets.filter((s) => !s.isWarmup)) : null;
}

export function computeStatus(routines: Routine[], entries: Entry[], until: ISODate, settings: Settings, exercises?: Map<string, Exercise>): AppStatus {
  const list = activeRoutines(routines);
  const n = list.length;
  const live = entries.filter((e) => !e.deletedAt);
  const walk = walkRotation(
    list.map((r) => ({ id: r.id, isRest: r.kind === 'rest' })),
    live.filter((e) => e.routineId).map((e) => ({ date: e.date, itemId: e.routineId! })),
    until,
  );
  const deloadDates = new Set(live.filter((e) => e.isDeload).map((e) => e.date));
  const deload = deloadState(walk, deloadDates, n, settings.deloadEveryLaps);

  // 정체: 순서상 최근 한 바퀴 안의 실제 기록에 나온 루틴 운동
  const byDate = new Map(live.map((e) => [e.date, e]));
  const routineById = new Map(list.map((r) => [r.id, r]));
  const pairs = new Map<RoutineItem, Routine>();
  for (const s of walk.steps) {
    if (s.inferred || walk.nextPos - s.pos > n) continue;
    const e = byDate.get(s.date);
    const r = routineById.get(s.itemId);
    if (!e || !r) continue;
    for (const item of r.items) {
      if (progresses(sessionOf(r.sessions, item)?.kind) && setsForItem(r, item, e)) pairs.set(item, r);
    }
  }
  let stalledCount = 0;
  for (const [item, routine] of pairs) {
    const ex = exercises?.get(item.exerciseId);
    // 공통 횟수(21-15-9)를 따르는 운동은 횟수가 정해져 있어 정체로 보지 않는다
    if (ex?.type === 'cardio' || follows(ex, item, sessionOf(routine.sessions, item))) continue;
    const m = measureOf(ex);
    const history: Attempt[][] = live
      .filter((e) => !e.isDeload && e.routineId === routine.id && compareISO(e.date, until) < 0)
      .sort((a, b) => compareISO(a.date, b.date))
      // 운동의 현재 단위 값만 본다 (옛 다른 단위 세트·유산소 시간은 빠진다)
      .map((e) => (setsForItem(routine, item, e) ?? [])
        .map((s) => ({ load: s.weightKg ?? null, value: countOf(m, s) }))
        .filter((a): a is { load: number | null; value: number } => a.value !== undefined))
      .filter((h) => h.length > 0);
    if (isStalled(history, { min: item.targetRepsMin, max: item.targetRepsMax })) stalledCount++;
  }

  return {
    nextRoutineId: walk.nextItemId,
    inferredRestDates: walk.steps.filter((s) => s.inferred).map((s) => s.date),
    deload,
    stalledCount,
    stallSignal: stalledCount >= STALL_SIGNAL_MIN,
  };
}
