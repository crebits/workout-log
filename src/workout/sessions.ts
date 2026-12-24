import type { EntryExercise, Session, SessionKind, WorkoutSet } from '../types';

export const SESSION_KINDS: SessionKind[] = ['warmup', 'strength', 'superset', 'circuit', 'metcon', 'cardio'];
export const SESSION_LABEL: Record<SessionKind, string> = {
  warmup: '워밍업', strength: '스트렝스', superset: '슈퍼세트', circuit: '서킷', metcon: '메트콘', cardio: '유산소',
};
export const MAX_ROUNDS = 50;
export const DEFAULT_ROUNDS = 3;

const ROUND_KINDS: ReadonlySet<SessionKind> = new Set(['superset', 'circuit', 'metcon']);

export function newSession(kind: SessionKind): Session {
  const id = crypto.randomUUID();
  return ROUND_KINDS.has(kind) ? { id, kind, mode: 'rounds', rounds: DEFAULT_ROUNDS } : { id, kind, mode: 'sets' };
}

/** 무게 올릴 차례·정체를 판단하는 세션인지. 세션 없음도 판단한다 */
export const progresses = (kind: SessionKind | undefined) => kind === undefined || kind === 'strength' || kind === 'superset';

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

const FIELDS = ['weightKg', 'reps', 'addedWeightKg', 'durationSec', 'distanceKm', 'avgHeartRate', 'maxHeartRate', 'avgCadence'] as const;
const sameSet = (a: WorkoutSet, b: WorkoutSet) => FIELDS.every((f) => a[f] === b[f]);
const working = (sets: WorkoutSet[]) => sets.filter((s) => !s.isWarmup);

/** 첫 본 세트를 라운드 수만큼 */
export function toRounds(sets: WorkoutSet[], rounds: number): WorkoutSet[] {
  const first = working(sets)[0] ?? { isWarmup: false };
  return Array.from({ length: rounds }, () => ({ ...first }));
}

/** 라운드로 합치면 적어 둔 값이 사라지는지 */
export function losesInRounds(sets: WorkoutSet[], rounds: number): boolean {
  const work = working(sets);
  return work.length !== sets.length || work.length > rounds || work.some((s) => !sameSet(s, work[0]));
}

const clampRounds = (n: number) => Math.min(MAX_ROUNDS, Math.max(1, n));

/** 세트별로 적은 운동들을 라운드로 바꿀 때의 라운드 수와 값을 잃는지 */
export function roundsPlan(blocks: EntryExercise[]): { rounds: number; loses: boolean } {
  if (blocks.length === 0) return { rounds: DEFAULT_ROUNDS, loses: false };
  const counts = blocks.map((b) => working(b.sets).length);
  const rounds = clampRounds(Math.max(...counts));
  return { rounds, loses: counts.some((c) => c !== rounds) || blocks.some((b) => losesInRounds(b.sets, rounds)) };
}

export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

/** 메트콘 결과 한 줄: "7라운드 +5회 · 12:00" */
export function formatResult(s: Session): string {
  const count = [s.mode === 'rounds' && s.rounds ? `${s.rounds}라운드` : '', s.result?.extraReps ? `+${s.result.extraReps}회` : ''].filter(Boolean).join(' ');
  return [count, s.result?.durationSec ? clock(s.result.durationSec) : ''].filter(Boolean).join(' · ');
}
