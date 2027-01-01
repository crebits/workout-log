import type { LogExercise, LogSet, WorkoutLog } from '../ai/inbox';
import type { EntryDraft, Prefilled } from '../data/repo';
import type { Entry, EntryExercise, Exercise, ISODate, Routine, Session, WorkoutSet } from '../types';
import { arrange, BASE_ID, blockKey, defaultMode, losesInRounds, newSession, roundsPlan, sessionOf, unwrap, wrap } from './sessions';
import { findExercises, nameKey } from './speech';
import { activeRoutines } from './status';

/** 띄어쓰기만 다른 것을 포함해 이름이 똑같은 운동 */
export const sameName = (name: string, exercises: Exercise[]) => exercises.find((e) => !e.deletedAt && nameKey(e.name) === nameKey(name));

/** Claude가 적은 이름에 맞는 운동. 이름이 똑같거나 전에 고른 이름이면 sure */
export function matchName(name: string, exercises: Exercise[], entries: Entry[], aliases: Record<string, string>, date: ISODate): { exercise?: Exercise; sure: boolean } {
  const live = exercises.filter((e) => !e.deletedAt);
  const known = sameName(name, live) ?? live.find((e) => e.id === aliases[name]);
  if (known) return { exercise: known, sure: true };
  const { sessions } = wrap(undefined, []);
  return { exercise: findExercises(name, { exercises: live, entries, date, sessions, blocks: [], sessionId: BASE_ID }, sessions[0])[0], sure: false };
}

/** 운동 종류에 있는 칸에만 넣는다 */
function toSet(ex: Exercise, s: LogSet): WorkoutSet {
  const count = { ...(s.reps ? { reps: s.reps } : {}), ...(s.duration_sec ? { durationSec: s.duration_sec } : {}) };
  if (ex.type === 'cardio') return { isWarmup: false, ...(s.duration_sec ? { durationSec: s.duration_sec } : {}), ...(s.distance_km ? { distanceKm: s.distance_km } : {}) };
  if (ex.type === 'bodyweight') return { isWarmup: !!s.warmup, ...(s.weight_kg ? { addedWeightKg: s.weight_kg } : {}), ...count };
  return { isWarmup: !!s.warmup, ...(s.weight_kg !== undefined ? { weightKg: s.weight_kg } : {}), ...count };
}
export const toSets = (ex: Exercise, x: LogExercise): WorkoutSet[] => x.sets.map((s) => toSet(ex, s));

/** 그 운동에 적을 칸이 없는 값이 있으면 세트를 글로 옮긴다. 메모에 남긴다 */
export function misfit(ex: Exercise, x: LogExercise): string | null {
  const odd = (s: LogSet) => (ex.type === 'cardio' ? !!s.reps || !!s.weight_kg : !!s.distance_km);
  if (!x.sets.some(odd)) return null;
  return x.sets.map((s) => [s.weight_kg ? `${s.weight_kg}kg` : '', s.distance_km ? `${s.distance_km}km` : '', s.reps ? `${s.reps}회` : '', s.duration_sec ? `${s.duration_sec}초` : ''].filter(Boolean).join(' ')).join(', ');
}

/**
 * 받은 기록을 그날 일지에 더한다. 적어 둔 것은 지우지 않는다.
 * picks는 log.exercises와 같은 순서로 고른 운동. 미리 채우기만 한 운동은 받은 값으로 바꾼다.
 */
export function mergeLog(
  base: EntryDraft | undefined, log: WorkoutLog, picks: Exercise[], o: { routineId: string | null; isDeload: boolean; prefilled: Prefilled },
): EntryDraft {
  const start = wrap(base?.sessions, base?.exercises ?? []);
  let sessions: Session[] = start.sessions;
  let blocks: EntryExercise[] = start.items;
  const replaced = new Set<string>();
  const put = (ex: Exercise, sessionId: string, sets: WorkoutSet[]) => {
    const key = blockKey({ sessionId, exerciseId: ex.id });
    const was = blocks.find((b) => blockKey(b) === key);
    if (!was) { blocks = [...blocks, { exerciseId: ex.id, sessionId, order: blocks.length, sets }]; replaced.add(key); return; }
    const fresh = untouched(was);
    replaced.add(key);
    blocks = blocks.map((b) => (b === was ? { ...b, sets: fresh ? sets : [...b.sets, ...sets] } : b));
  };
  const untouched = (b: EntryExercise) => !replaced.has(blockKey(b)) && o.prefilled[blockKey(b)] === JSON.stringify(b.sets);
  /** 미리 채우기만 한 자리에 그대로 넣을 수 있는지 */
  const fits = (s: Session, x: LogExercise, sets: WorkoutSet[], isCardio: boolean) => (x.section === 'general' || x.section === s.kind) && s.kind !== 'warmup' &&
    (s.mode === 'sets' || (!s.reps && sets.length === s.rounds && !losesInRounds(sets, s.rounds, isCardio)));
  const plain = (s: Session | undefined) => s?.mode === 'sets' && s.kind !== 'warmup';

  let group: Session | undefined; let groupNo: number | undefined;
  const emptied = new Set<string>();
  log.exercises.forEach((x, i) => {
    const ex = picks[i]; const sets = toSets(ex, x);
    const slots = blocks.filter((b) => b.exerciseId === ex.id && untouched(b) && sessionOf(sessions, b)?.kind !== 'warmup');
    const slot = slots.find((b) => fits(sessionOf(sessions, b)!, x, sets, ex.type === 'cardio'));
    if (slot) { put(ex, slot.sessionId!, sets); return; }
    if (slots.length) { blocks = blocks.filter((b) => !slots.includes(b)); slots.forEach((b) => emptied.add(b.sessionId!)); }
    if (x.section !== 'general') {
      if (group?.kind !== x.section || groupNo !== x.group) {
        groupNo = x.group;
        group = { id: newSession(x.section).id, kind: x.section, mode: 'sets' }; sessions = [...sessions, group];
      }
      put(ex, group!.id, sets);
      return;
    }
    group = undefined;
    let at = blocks.find((b) => b.exerciseId === ex.id && plain(sessionOf(sessions, b)))?.sessionId ?? sessions.find((s) => s.kind === 'general' && s.mode === 'sets')?.id;
    if (!at) { const s = newSession('general'); sessions = [...sessions, s]; at = s.id; }
    put(ex, at, sets);
  });

  const old = new Set(start.sessions.map((s) => s.id));
  const cardio = new Set(picks.filter((e) => e.type === 'cardio').map((e) => e.id));
  sessions = sessions
    .filter((s) => !emptied.has(s.id) || blocks.some((b) => b.sessionId === s.id))
    .filter((s) => s.id !== BASE_ID || base?.sessions?.some((b) => b.id === BASE_ID) || blocks.some((b) => b.sessionId === BASE_ID))
    .map((s) => {
      if (old.has(s.id) || defaultMode(s.kind).mode !== 'rounds') return s;
      const { rounds, loses } = roundsPlan(blocks.filter((b) => b.sessionId === s.id), (b) => cardio.has(b.exerciseId));
      return loses ? s : { ...s, mode: 'rounds', rounds };
    });
  const slim = unwrap(sessions, arrange(sessions, blocks));
  const notes = log.exercises.flatMap((x, i) => { const t = misfit(picks[i], x); return t ? [`${picks[i].name}: ${t}`] : []; });
  return {
    date: log.date, routineId: o.routineId, isDeload: o.isDeload, memo: [base?.memo.trim(), log.memo, ...notes].filter(Boolean).join('\n'),
    sessions: slim.sessions, exercises: slim.items,
  };
}

const setKey = (s: WorkoutSet) => [s.isWarmup, s.weightKg, s.addedWeightKg, s.reps, s.durationSec, s.distanceKm].join();
/** 그날 일지에 같은 세트가 모두 있는 운동 이름. 두 번 등록하는 것을 알아차리게 한다 */
export function alreadyIn(base: Pick<EntryDraft, 'exercises'> | undefined, log: WorkoutLog, picks: (Exercise | undefined)[]): string[] {
  return [...new Set(log.exercises.flatMap((x, i) => {
    const ex = picks[i];
    const have = new Set(base?.exercises.filter((b) => b.exerciseId === ex?.id).flatMap((b) => b.sets.map(setKey)));
    return ex && toSets(ex, x).every((s) => have.has(setKey(s))) ? [ex.name] : [];
  }))];
}

/** 한 운동의 절반 넘게 든 루틴. 다음 차례가 맞으면 그것, 아니면 가장 많이 겹치는 것 */
export function guessRoutine(routines: Routine[], picks: Exercise[], nextId: string | null): string | null {
  const share = (r: Routine) => picks.filter((e) => r.items.some((i) => i.exerciseId === e.id)).length / (picks.length || 1);
  const fit = activeRoutines(routines).filter((r) => r.kind === 'workout' && share(r) > 0.5);
  return (fit.find((r) => r.id === nextId) ?? fit.sort((a, b) => share(b) - share(a))[0])?.id ?? null;
}
