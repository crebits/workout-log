import type { EntryExercise, Exercise, Session, SessionKind, WorkoutSet } from '../types';
import { measureOf, withCount } from './measure';

export const SESSION_KINDS: SessionKind[] = ['general', 'warmup', 'strength', 'superset', 'circuit', 'metcon', 'cardio'];
export const SESSION_LABEL: Record<SessionKind, string> = {
  general: '운동', warmup: '워밍업', strength: '스트렝스', superset: '슈퍼세트', circuit: '서킷', metcon: '메트콘', cardio: '유산소',
};
export const MAX_ROUNDS = 50;
export const DEFAULT_ROUNDS = 3;

const ROUND_KINDS: ReadonlySet<SessionKind> = new Set(['superset', 'circuit', 'metcon', 'cardio']);

export function newSession(kind: SessionKind): Session {
  return { id: crypto.randomUUID(), kind, ...defaultMode(kind) };
}

/** 종류별 처음 입력 방식. 유산소는 하나만 하는 날이 많아 1라운드 */
export const defaultMode = (kind: SessionKind): Pick<Session, 'mode' | 'rounds'> =>
  (ROUND_KINDS.has(kind) ? { mode: 'rounds', rounds: kind === 'cardio' ? 1 : DEFAULT_ROUNDS } : { mode: 'sets' });

/** 새 날에 처음 있는 세션이자, 세션 없이 저장된 기록을 읽을 때의 세션 */
export const BASE_ID = 'base';
export const slotId = (s: Session | undefined) => s?.id ?? BASE_ID;

/** 무게 올릴 차례·정체를 판단하는 세션인지. 기본 세션도 판단한다 */
export const progresses = (kind: SessionKind | undefined) => kind === undefined || kind === 'general' || kind === 'strength' || kind === 'superset';

/** 운동이 든 세션. 없는 세션을 가리키면 세션 없음으로 본다 */
export const sessionOf = (sessions: Session[] | undefined, b: { sessionId?: string }): Session | undefined =>
  (b.sessionId ? sessions?.find((s) => s.id === b.sessionId) : undefined);

/** 한 일지 안에서 운동을 가리키는 키. 같은 운동도 세션이 다르면 다르다 */
export const blockKey = (b: { sessionId?: string; exerciseId: string }) => (b.sessionId ? `${b.sessionId}:${b.exerciseId}` : b.exerciseId);

/** 세션 없음 → 세션 순서로 정렬하고 order를 다시 매긴다. 없는 세션을 가리키는 표시는 지운다 */
export function arrange<T extends { sessionId?: string; order: number }>(sessions: Session[] | undefined, items: T[]): T[] {
  const pos = (b: T) => (sessions ?? []).findIndex((s) => s.id === b.sessionId);
  return items
    .map((b) => { if (!b.sessionId || pos(b) >= 0) return b; const { sessionId: _s, ...rest } = b; return rest as T; })
    .sort((a, b) => pos(a) - pos(b))
    .map((b, order) => ({ ...b, order }));
}

type Item = { sessionId?: string; order: number };

/** 화면용: 모든 운동이 세션 안에 들게 한다. 세션 없이 저장된 운동은 기본 세션에 넣는다 */
export function wrap<T extends Item>(sessions: Session[] | undefined, items: T[]): { sessions: Session[]; items: T[] } {
  const list = sessions ?? [];
  const clean = arrange(list, items);
  if (list.length > 0 && clean.every((b) => b.sessionId)) return { sessions: list, items: clean };
  const next: Session[] = list.some((s) => s.id === BASE_ID) ? list : [{ id: BASE_ID, kind: 'general', mode: 'sets' }, ...list];
  return { sessions: next, items: arrange(next, clean.map((b) => (b.sessionId ? b : { ...b, sessionId: BASE_ID }))) };
}

/** 저장용: 기본 세션 하나뿐이면 세션 없이 저장한다 (세션이 생기기 전 기록과 같은 모양) */
export function unwrap<T extends Item>(sessions: Session[] | undefined, items: T[]): { sessions?: Session[]; items: T[] } {
  const only = sessions?.length === 1 ? sessions[0] : undefined;
  if (sessions?.length && !(only?.id === BASE_ID && only.kind === 'general' && only.mode === 'sets')) return { sessions, items };
  return { sessions: undefined, items: items.map(({ sessionId: _s, ...rest }) => rest as T) };
}

/**
 * 한 세션에 같은 운동이 두 번 있으면 세트를 이어 하나로 합친다.
 * 화면은 운동을 blockKey로 찾으므로, 겹치면 하나를 고칠 때 다른 하나를 덮어쓴다.
 * (백업을 가져올 때 이름이 같은 운동이 하나로 합쳐지면 생길 수 있다)
 */
export function mergeSame(blocks: EntryExercise[]): EntryExercise[] {
  const byKey = new Map<string, EntryExercise>();
  for (const b of blocks) {
    const k = blockKey(b);
    const first = byKey.get(k);
    byKey.set(k, first ? { ...first, sets: [...first.sets, ...b.sets] } : b);
  }
  return [...byKey.values()].map((b, order) => ({ ...b, order }));
}

const COUNTS = ['reps', 'durationSec'] as const;
const OTHERS = ['weightKg', 'addedWeightKg', 'distanceKm', 'avgHeartRate', 'maxHeartRate', 'avgCadence'] as const;
const working = (sets: WorkoutSet[]) => sets.filter((s) => !s.isWarmup);

/** 본 세트를 라운드 수에 맞춘다. 무게는 첫 세트 값, 횟수(초)는 라운드별로 두고 모자라면 마지막 값을 잇는다. 유산소는 모두 첫 값 */
export function toRounds(sets: WorkoutSet[], rounds: number, cardio = false): WorkoutSet[] {
  const work = working(sets);
  const first: WorkoutSet = work[0] ?? { isWarmup: false };
  return Array.from({ length: rounds }, (_, i) => {
    const out: WorkoutSet = { ...first };
    const at = work[Math.min(i, work.length - 1)];
    if (!cardio && at) for (const f of COUNTS) { if (at[f] === undefined) delete out[f]; else out[f] = at[f]; }
    return out;
  });
}

/** 라운드로 합치면 적어 둔 값이 사라지는지 */
export function losesInRounds(sets: WorkoutSet[], rounds: number, cardio = false): boolean {
  const work = working(sets);
  const fields = cardio ? [...OTHERS, ...COUNTS] : OTHERS;
  return work.length !== sets.length || work.length > rounds || work.some((s) => fields.some((f) => s[f] !== work[0][f]));
}

/** 라운드 세션을 세트별로. 운동의 세트는 그대로 두면 된다 */
export const toSets = ({ rounds: _r, reps: _p, ...s }: Session): Session => ({ ...s, mode: 'sets' });

const clampRounds = (n: number) => Math.min(MAX_ROUNDS, Math.max(1, n));

/** 세트별로 적은 운동들을 라운드로 바꿀 때의 라운드 수와 값을 잃는지 */
export function roundsPlan(blocks: EntryExercise[], isCardio: (b: EntryExercise) => boolean = () => false): { rounds: number; loses: boolean } {
  if (blocks.length === 0) return { rounds: DEFAULT_ROUNDS, loses: false };
  const counts = blocks.map((b) => working(b.sets).length);
  const rounds = clampRounds(Math.max(...counts));
  return { rounds, loses: counts.some((c) => c !== rounds) || blocks.some((b) => losesInRounds(b.sets, rounds, isCardio(b))) };
}

/** 횟수로 세는 운동인지 (공통 횟수를 쓸 수 있는지) */
export const countsReps = (ex: Exercise | undefined) => ex?.type !== 'cardio' && measureOf(ex) === 'reps';
/** 세션의 공통 횟수를 따르는 운동인지 */
export const follows = (ex: Exercise | undefined, b: { ownReps?: boolean }, s: Session | undefined): boolean =>
  s?.mode === 'rounds' && !!s.reps && !b.ownReps && countsReps(ex);
export const repsOf = (sets: WorkoutSet[]) => sets.map((s) => s.reps ?? null);
/** 라운드마다 공통 횟수를 넣는다. 세트 수가 라운드 수와 다르면 맞춘다 */
export const applyReps = (sets: WorkoutSet[], reps: (number | null)[]): WorkoutSet[] => toRounds(sets, reps.length).map((s, i) => withCount('reps', s, reps[i] ?? undefined));
/** 초로 적은 세트가 있는지. 공통 횟수를 넣으면 적은 시간이 사라지므로 따로 적은 운동으로 둔다 */
export const hasSeconds = (sets: WorkoutSet[]) => sets.some((s) => s.durationSec !== undefined);
export const resizeReps = (reps: (number | null)[], rounds: number): (number | null)[] =>
  Array.from({ length: rounds }, (_, i) => (i < reps.length ? reps[i] : reps[reps.length - 1]) ?? null);

export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** 메트콘 결과 한 줄: "7라운드 +5회 · 12:00" */
export function formatResult(s: Session): string {
  const count = [s.mode === 'rounds' && s.rounds ? `${s.rounds}라운드` : '', s.result?.extraReps ? `+${s.result.extraReps}회` : ''].filter(Boolean).join(' ');
  return [count, s.result?.durationSec ? clock(s.result.durationSec) : ''].filter(Boolean).join(' · ');
}
