import type { Entry, EntryExercise, Exercise, ISODate, Routine, RoutineItem, Session, Settings, WorkoutSet } from '../types';
import { decideProgression, type Range } from '../core/progression';
import { findLast } from './lookup';
import { applyReps, arrange, blockKey, DEFAULT_ROUNDS, follows, progresses, resizeReps, sessionOf, toRounds } from './sessions';
import { countOf, measureOf, toMeasure, withCount, type Measure } from './measure';

export interface ExerciseHint {
  lastSets: WorkoutSet[] | null; lastDate: ISODate | null; ready: boolean; bodyweightReady: boolean;
  /** 앞선 기록이 없어 그 날짜 이후 기록을 가져왔는지 */
  after?: boolean;
  /** 지난번에 라운드로 적었으면 그 라운드 수 */
  lastRounds?: number;
}

const roundTo = (value: number, step: number) => Math.round(Math.round(value / step) * step * 1000) / 1000;

/** 추천 루틴의 첫 기록에 채울 세트. 추천한 값이 없으면 없음 */
function startSet(item: RoutineItem, ex: Exercise | undefined, lastSets: WorkoutSet[] | null): WorkoutSet | undefined {
  if (ex?.type === 'cardio') return item.targetDurationMin ? { isWarmup: false, durationSec: item.targetDurationMin * 60 } : undefined;
  if (!item.startReps) return undefined;
  const m = measureOf(ex);
  // 어림한 무게가 없으면 시작 횟수 이상 해 본 지난 무게만 쓴다. 더 적게 했던 무게는 무거울 수 있다
  const done = lastSets?.find((s) => !s.isWarmup && (countOf(m, s) ?? 0) >= item.startReps!);
  const load = ex?.type === 'weight' && item.startWeightKg ? { weightKg: item.startWeightKg }
    : { ...(done?.weightKg !== undefined ? { weightKg: done.weightKg } : {}), ...(done?.addedWeightKg !== undefined ? { addedWeightKg: done.addedWeightKg } : {}) };
  return { ...withCount(m, { isWarmup: false }, item.startReps), ...load };
}

export function buildPrefill(a: {
  routine: Routine; exercises: Map<string, Exercise>; entries: Entry[]; date: ISODate; deload: boolean; settings: Settings;
}): { sessions?: Session[]; exercises: EntryExercise[]; hints: Record<string, ExerciseHint> } {
  const hints: Record<string, ExerciseHint> = {};
  const deloads = (s: Session | undefined) => a.deload && s?.kind !== 'warmup';
  // 라운드 수는 늘 루틴에 적힌 수로 시작한다. 디로드면 세트처럼 줄인다
  const sessions = a.routine.sessions?.map((s): Session => {
    if (s.mode !== 'rounds') return { ...s };
    const full = s.rounds ?? DEFAULT_ROUNDS;
    const rounds = deloads(s) ? Math.max(1, Math.ceil(full * a.settings.deloadSetRatio)) : full;
    const { reps, ...rest } = s;
    // 공통 횟수를 켜기만 하고 비워 뒀으면 없는 것으로 보고 지난번 횟수를 채운다
    return { ...rest, rounds, ...(reps?.some((n) => n !== null) ? { reps: resizeReps(reps, rounds) } : {}) };
  });

  // 같은 자리에 같은 운동이 두 번 있으면 하나만 채운다
  const items = arrange(sessions, [...a.routine.items].sort((x, y) => x.order - y.order))
    .filter((it, i, all) => all.findIndex((x) => blockKey(x) === blockKey(it)) === i);

  const exercises = items.map((item, order): EntryExercise => {
    const ex = a.exercises.get(item.exerciseId);
    const session = sessionOf(sessions, item);
    const at = { exerciseId: item.exerciseId, ...(session ? { sessionId: session.id } : {}), ...(item.ownReps ? { ownReps: true } : {}), order };
    const shared = follows(ex, item, session);
    const fit = (sets: WorkoutSet[]) => {
      if (session?.mode !== 'rounds') return sets;
      const fitted = toRounds(sets, session.rounds ?? DEFAULT_ROUNDS, ex?.type === 'cardio');
      return shared ? applyReps(fitted, session.reps!) : fitted;
    };
    const found = findLast(a.entries, item.exerciseId, a.date, { routineId: a.routine.id, session });
    // 단위를 바꾼 운동이면 옛 세트의 다른 단위 값은 비우고 가져온다
    const lastSets = found ? found.blocks.flatMap((b) => b.sets)
      .map((s) => (ex && ex.type !== 'cardio' ? toMeasure(measureOf(ex), s) : { ...s })) : null;
    const hint: ExerciseHint = {
      lastSets, lastDate: found?.entry.date ?? null, ready: false, bodyweightReady: false,
      ...(found?.session?.mode === 'rounds' ? { lastRounds: found.session.rounds } : {}), ...(found?.after ? { after: true } : {}),
    };
    hints[blockKey(at)] = hint;
    // 추천 루틴의 첫날: 다른 루틴에서 한 기록보다 추천한 값을 먼저 쓴다
    const first = found?.sameSlot ? undefined : startSet(item, ex, lastSets);
    if (!first && (!lastSets || lastSets.length === 0)) return { ...at, sets: fit([{ isWarmup: false }]) };

    const range: Range = { min: item.targetRepsMin, max: item.targetRepsMax };
    const m = measureOf(ex);
    const warmups = first ? [] : lastSets!.filter((s) => s.isWarmup);
    let working = first ? [first] : lastSets!.filter((s) => !s.isWarmup);

    // 올릴 차례는 같은 루틴·같은 자리의 지난번 기록일 때만 판단한다 (스펙 6.3)
    // 이후 기록이면 올릴 차례를 판단하지 않는다 (앞날 기록으로 무게를 올리면 안 되므로)
    // 공통 횟수(21-15-9)를 따르는 운동은 횟수가 정해져 있어 판단하지 않는다
    const judge = !first && !shared && !found!.after && found!.sameSlot && progresses(session?.kind) && progresses(found!.session?.kind);
    if (judge && ex?.type === 'weight' && working.length > 0) {
      const res = decideProgression(working.map((s) => ({ load: s.weightKg ?? null, value: countOf(m, s) ?? 0 })), range, ex.incrementKg);
      hint.ready = res.ready;
      if (res.ready && !a.deload) {
        working = working.map((s, i) => withCount(m, { ...s, weightKg: res.next[i].load ?? undefined }, res.next[i].value));
      }
    } else if (judge && ex?.type === 'bodyweight') {
      hint.bodyweightReady = working.length > 0 && working.every((s) => (countOf(m, s) ?? 0) >= range.max);
    }

    if (item.targetSets && ex?.type !== 'cardio' && session?.mode !== 'rounds' && working.length > 0) {
      working = Array.from({ length: item.targetSets }, (_, i) => ({ ...working[Math.min(i, working.length - 1)] }));
    }

    if (deloads(session) && working.length > 0) {
      const keep = Math.max(1, Math.ceil(working.length * a.settings.deloadSetRatio));
      const inc = ex?.incrementKg || 2.5;
      working = working.slice(0, keep).map((s) =>
        // 무게 감소가 0이면 그대로 둔다 (증가 단위로 반올림하면 61kg이 60kg이 되므로)
        s.weightKg === undefined || a.settings.deloadWeightReduction === 0 ? s : { ...s, weightKg: roundTo(s.weightKg * (1 - a.settings.deloadWeightReduction), inc) },
      );
    }
    // 원래 순서 유지: 워밍업이 앞에 있던 대로
    return { ...at, sets: fit([...warmups, ...working]) };
  });

  return { ...(sessions?.length ? { sessions } : {}), exercises, hints };
}

export function defaultRangeFromSets(sets: WorkoutSet[], settings: Settings, measure: Measure = 'reps'): { min: number; max: number } {
  if (settings.defaultTargetRange) return { ...settings.defaultTargetRange };
  const reps = sets.filter((s) => !s.isWarmup).map((s) => countOf(measure, s)).filter((v): v is number => v !== undefined);
  if (reps.length === 0) return { min: 8, max: 10 };
  const min = Math.min(...reps);
  return { min, max: min + 2 };
}
