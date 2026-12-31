import { FILLER } from '../workout/speechTokens';
import type { Exercise, Session, WorkoutSet } from '../types';
import { lastWorking } from '../workout/quickAdd';
import { boxOf, buildGroup, findExercises, nameKey, PARTICLES, rank, sessionFor, type Bout, type Leg, type SpeechContext, type SpeechPlan, type Spoken, type SpokenItem } from '../workout/speech';
import type { ParsedItem, ParseResponse, SessionRef } from './contract';
import type { Refs } from './request';

export interface AiContext extends SpeechContext {
  routineId?: string;
  /** 오늘 직접 고치거나 말로 기록한 운동(blockKey) */
  touched?: ReadonlySet<string>;
}
export interface AiPlan {
  plan: SpeechPlan;
  /** 이름이 여러 운동에 맞고 오늘 일지로도 하나로 좁혀지지 않은 말 */
  ambiguous: string[];
  /** 답의 운동마다 고른 운동과 세션. 순서는 답과 같다 */
  picks: { exercise?: Exercise; sessionId: string }[];
}

const PARTICLE_KEYS = new Set(PARTICLES.map(nameKey));
const NOTE_MIXED = '지난번 무게가 세트마다 달라 가장 무거운 무게에 더했어요';

/** 말한 이름이 등록된 이름에 다른 말을 더한 것인지. "루마니안 데드리프트"는 데드리프트가 아니다 */
function isLonger(said: string, name: string): boolean {
  if (!said.includes(name) || said === name) return false;
  return !(said.startsWith(name) && PARTICLE_KEYS.has(said.slice(name.length)));
}

function pickExercise(i: ParsedItem, refs: Refs, ctx: SpeechContext, session: Session): { exercise?: Exercise; unsure: boolean } {
  const chosen = ctx.choices?.[i.said];
  const mine = chosen && ctx.exercises.find((e) => e.id === chosen && !e.deletedAt);
  if (mine) return { exercise: mine, unsure: false };
  const byNumber = (n: number) => refs.exercises[n - 1];
  const picked = i.exercise === null ? undefined : byNumber(i.exercise);
  const named = findExercises(i.said, ctx, session);
  const key = nameKey(i.said);
  // 목록에 없다고 답했으면 AI의 후보 대신 이름이 맞는 운동에서만 찾는다
  const pool = [...new Set([...(picked ? [picked] : []), ...(picked ? i.candidates.map(byNumber) : []), ...(!picked || named.includes(picked) ? named : [])])]
    .filter((e) => !isLonger(key, nameKey(e.name)));
  if (!pool.length) return { unsure: false };
  const exercise = rank(pool, key, ctx, session)[0];
  // "벤치프레스를"처럼 조사만 붙었어도 정확한 이름이다
  const exact = pool.some((e) => key === nameKey(e.name) || (key.startsWith(nameKey(e.name)) && PARTICLE_KEYS.has(key.slice(nameKey(e.name).length))));
  const here = pool.filter((e) => ctx.blocks.some((b) => b.exerciseId === e.id));
  return { exercise, unsure: !exact && pool.length > 1 && here.length !== 1 };
}

/** AI가 읽은 값을 지금 해석기의 모양으로. 그 운동에 적을 수 없는 값은 unknown에 남긴다 */
function toSpoken(i: ParsedItem, ex: Exercise, last: WorkoutSet[], unknown: string[]): { spoken: Spoken; note?: string } {
  if (ex.type === 'cardio') {
    if (i.weightDeltaKg !== null) unknown.push(`지난번보다 ${i.weightDeltaKg}kg`);
    const legs = i.bouts.flatMap((b): Leg[] => {
      if (b.weightKg) unknown.push(`${b.weightKg}kg`);
      if (b.unit === 'reps') unknown.push(...b.counts.map((n) => `${n}회`));
      const times = b.unit === 'seconds' && b.counts.length ? b.counts : [undefined];
      return times.map((duration) => ({
        ...(duration !== undefined ? { duration } : {}), ...(b.distanceKm !== null ? { distance: b.distanceKm } : {}), ...(b.sets !== null && times.length === 1 ? { sets: b.sets } : {}),
        text: [b.distanceKm !== null ? `${b.distanceKm}km` : '', duration !== undefined ? `${duration}초` : ''].filter(Boolean).join(' '),
      }));
    });
    return { spoken: { bouts: [{ counts: [] }], legs: legs.length ? legs : [{ text: '' }] } };
  }
  const bouts = i.bouts.map((b): Bout => {
    if (b.distanceKm !== null) unknown.push(`${b.distanceKm}km`);
    return {
      ...(b.weightKg !== null ? { weight: b.weightKg } : {}), ...(b.sets !== null ? { sets: b.sets } : {}),
      counts: b.counts.map((v) => ({ v, sec: b.unit === 'seconds', text: `${v}${b.unit === 'seconds' ? '초' : '회'}` })),
    };
  });
  if (!bouts.length) bouts.push({ counts: [] });
  let note: string | undefined;
  if (i.weightDeltaKg !== null) {
    const weights = last.map((s) => (ex.type === 'weight' ? s.weightKg : s.addedWeightKg)).filter((n) => n !== undefined);
    const weight = weights.length ? Math.round((Math.max(...weights) + i.weightDeltaKg) * 1000) / 1000 : -1;
    const open = bouts.filter((b) => b.weight === undefined);
    if (weight <= 0 || !open.length) unknown.push(`지난번보다 ${i.weightDeltaKg}kg`);
    else {
      for (const b of open) b.weight = weight;
      if (new Set(weights).size > 1) note = NOTE_MIXED;
    }
  }
  return { spoken: { bouts, legs: [] }, note };
}

/** AI의 답을 기록할 내용으로. 말하지 않은 값과 라운드는 지금 해석기와 같은 규칙으로 채운다 */
export function toPlan(res: ParseResponse, refs: Refs, ctx: AiContext): AiPlan {
  // AI가 못 알아들었다고 돌려준 것 중 "오늘", "했어" 같은 말은 묻지 않는다
  const unknown = res.unknown.filter((u) => !u.split(/[\s.,!?~]+/).filter(Boolean).every((w) => FILLER.has(w) || /^했(?:는데|는데요|고요|지|습니다)$/.test(w)));
  const ambiguous: string[] = [];
  const picks: AiPlan['picks'] = [];
  const at = (ref: SessionRef) => (ref === null ? { session: boxOf(ctx), isNew: false }
    : typeof ref === 'number' ? { session: refs.sessions[ref - 1], isNew: false } : sessionFor(ref, ctx));

  // 세션을 하나만 말했는데 운동마다 적는 것을 빠뜨렸으면 그 세션으로 본다
  const only = res.sessions.length === 1 && res.items.every((i) => i.session === null) ? res.sessions[0].session : null;
  interface Draft { session: Session; isNew: boolean; rounds?: number; reps?: number[]; items: SpokenItem[]; notes: Map<string, string> }
  const drafts: Draft[] = [];
  const draftOf = (ref: SessionRef): Draft => {
    const { session, isNew } = at(ref);
    let d = drafts.find((x) => x.session.id === session.id);
    if (!d) { d = { session, isNew, items: [], notes: new Map() }; drafts.push(d); }
    return d;
  };

  for (const i of res.items) {
    const d = draftOf(i.session ?? only);
    const { exercise, unsure } = pickExercise(i, refs, ctx, d.session);
    picks.push({ ...(exercise ? { exercise } : {}), sessionId: d.session.id });
    if (unsure) ambiguous.push(i.said);
    if (!exercise) { d.items.push({ said: i.said, read: () => ({ bouts: [{ counts: [] }], legs: [] }) }); continue; }
    const last = lastWorking(exercise, ctx.entries, ctx.date, { routineId: ctx.routineId, session: d.session })?.sets ?? [];
    const { spoken, note } = toSpoken(i, exercise, last, unknown);
    if (note) d.notes.set(exercise.id, note);
    d.items.push({ said: i.said, exercise, read: () => spoken });
  }
  for (const s of res.sessions) {
    const d = draftOf(s.session);
    if (s.rounds !== null) d.rounds = s.rounds;
    if (s.reps) d.reps = s.reps;
  }

  const groups = drafts.map(({ notes, ...d }) => {
    const g = buildGroup(d, ctx, unknown);
    return { ...g, items: g.items.map((x) => (x.exercise && notes.has(x.exercise.id) ? { ...x, notes: [...x.notes, notes.get(x.exercise.id)!] } : x)) };
  });
  return { plan: { groups, unknown: [...new Set(unknown)] }, ambiguous: [...new Set(ambiguous)], picks };
}
