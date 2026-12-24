import type { Entry, EntryExercise, ISODate, Routine, Session, SessionKind } from '../types';
import { compareISO } from '../lib/date';
import { formatResult, sessionOf, slotId } from './sessions';

/** 지난번 기록을 어디에 채울지. 모두 없으면 루틴·세션과 상관없이 찾는다 */
export interface Target { routineId?: string; session?: Pick<Session, 'id' | 'kind'> & { mode?: Session['mode'] } }

export interface Found {
  entry: Entry;
  blocks: EntryExercise[];
  session?: Session;
  /** 같은 루틴의 같은 자리(같은 세션 또는 세션 도입 전 기록)에서 찾았는지 */
  sameSlot: boolean;
  /** 앞선 기록이 없어 그 날짜 이후 기록을 가져왔는지 */
  after: boolean;
}

type Hit = Pick<Found, 'blocks' | 'session'>;

const PICK_ORDER: SessionKind[] = ['general', 'strength', 'superset'];

/** 그 운동이 여러 세션에 있으면 섞지 않고 하나만 고른다: 기본 세션 → 스트렝스 → 슈퍼세트 → 나머지. 워밍업은 뺀다 */
export function pickBlocks(e: Entry, exerciseId: string, allowWarmup = false): Hit | undefined {
  const all = e.exercises.filter((b) => b.exerciseId === exerciseId).map((b) => ({ b, s: sessionOf(e.sessions, b) }))
    .filter(({ s }) => allowWarmup || s?.kind !== 'warmup');
  const rank = (k: SessionKind | undefined) => { const i = PICK_ORDER.indexOf(k ?? 'general'); return i < 0 ? PICK_ORDER.length : i; };
  const best = [...all].sort((x, y) => rank(x.s?.kind) - rank(y.s?.kind))[0];
  return best && { blocks: all.filter(({ s }) => s?.id === best.s?.id).map(({ b }) => b), session: best.s };
}

function rules(exerciseId: string, t: Target): { sameSlot: boolean; hit(e: Entry): Hit | undefined }[] {
  const where = (e: Entry, ok: (s: Session | undefined) => boolean): Hit | undefined => {
    const b = e.exercises.find((x) => x.exerciseId === exerciseId && ok(sessionOf(e.sessions, x)));
    return b && { blocks: [b], session: sessionOf(e.sessions, b) };
  };
  const same = (e: Entry) => t.routineId !== undefined && e.routineId === t.routineId;
  const { session } = t;
  if (!session) {
    return [
      { sameSlot: true, hit: (e) => (same(e) ? pickBlocks(e, exerciseId) : undefined) },
      { sameSlot: false, hit: (e) => pickBlocks(e, exerciseId) },
    ];
  }
  return [
    { sameSlot: true, hit: (e) => (same(e) ? where(e, (s) => slotId(s) === session.id) : undefined) },
    { sameSlot: true, hit: (e) => (same(e) ? where(e, (s) => !s) : undefined) },
    // 기본 세션은 종류를 정하지 않은 것이라 세션과 상관없이 가장 최근 기록을 쓴다
    ...(session.kind === 'general' ? [] : [{ sameSlot: false, hit: (e: Entry) => where(e, (s) => s?.kind === session.kind) }]),
    { sameSlot: false, hit: (e) => pickBlocks(e, exerciseId, session.kind === 'warmup') },
  ];
}

/** 그 날짜 이전 기록에서 규칙 순서대로 찾고, 하나도 없으면 이후 기록에서 다시 찾는다. 삭제·디로드 제외 */
export function findLast(
  entries: Entry[], exerciseId: string, date: ISODate, target: Target, usable: (blocks: EntryExercise[]) => boolean = () => true,
): Found | undefined {
  const live = entries.filter((e) => !e.deletedAt && !e.isDeload);
  const before = live.filter((e) => compareISO(e.date, date) < 0).sort((x, y) => compareISO(y.date, x.date));
  const later = live.filter((e) => compareISO(e.date, date) > 0).sort((x, y) => compareISO(x.date, y.date));
  for (const [list, after] of [[before, false], [later, true]] as const) {
    for (const rule of rules(exerciseId, target)) {
      for (const entry of list) {
        const hit = rule.hit(entry);
        if (hit && usable(hit.blocks)) return { entry, ...hit, sameSlot: rule.sameSlot, after };
      }
    }
  }
  return undefined;
}

/**
 * 메트콘의 지난번 결과. 루틴에 있는 세션이면 같은 루틴·같은 세션에서,
 * 직접 추가한 세션이면 운동 구성이 똑같은 가장 최근 메트콘에서 찾는다.
 */
export function lastResult(session: Session, blocks: EntryExercise[], routine: Routine | undefined, entries: Entry[], date: ISODate): string {
  const ids = (e: { exercises: EntryExercise[] }, sid: string) => [...new Set(e.exercises.filter((b) => b.sessionId === sid).map((b) => b.exerciseId))].sort().join();
  const inRoutine = !!routine?.sessions?.some((s) => s.id === session.id);
  const mine = ids({ exercises: blocks }, session.id);
  const before = entries.filter((e) => !e.deletedAt && !e.isDeload && compareISO(e.date, date) < 0).sort((x, y) => compareISO(y.date, x.date));
  for (const e of before) {
    const s = (e.sessions ?? []).find((x) => x.kind === 'metcon' &&
      (inRoutine ? e.routineId === routine!.id && x.id === session.id : mine !== '' && ids(e, x.id) === mine));
    const text = s ? formatResult(s) : '';
    if (text) return text;
  }
  return '';
}
