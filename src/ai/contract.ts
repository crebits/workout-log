import type { ExerciseType, SessionKind } from '../types';
import { MAX_ROUNDS, SESSION_KINDS } from '../workout/sessions';

/** 앱이 서버로 보내는 것. 지난 기록, 무게, 메모, 날짜는 넣지 않는다 */
export interface ParseRequest {
  v: 1; text: string;
  exercises: { n: number; name: string; type: ExerciseType; unit: 'reps' | 'seconds' }[];
  sessions: { n: number; kind: SessionKind; rounds: number | null; exercises: number[] }[];
  /** 입력칸이 있는 세션 */
  here: number;
}

/** 세션 번호, 새 세션 종류, 말하지 않았으면 null */
export type SessionRef = number | SessionKind | null;
/** 같은 무게로 한 세트들. 유산소의 시간은 unit이 seconds인 counts로 받는다 */
export interface ParsedBout { weightKg: number | null; counts: number[]; unit: 'reps' | 'seconds'; distanceKm: number | null; sets: number | null }
export interface ParsedItem {
  said: string; exercise: number | null;
  /** 이름이 여러 운동에 맞을 때 그 번호들 */
  candidates: number[];
  session: SessionRef;
  /** "지난번보다 5키로 더"처럼 차이로 말한 무게 */
  weightDeltaKg: number | null;
  bouts: ParsedBout[];
}
export interface ParsedSession { session: SessionRef; rounds: number | null; reps: number[] | null }
export interface ParseResponse { v: 1; items: ParsedItem[]; sessions: ParsedSession[]; unknown: string[] }

const object = (properties: Record<string, object>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const list = (items: object) => ({ type: 'array', items });
const orNull = (type: string) => ({ type: [type, 'null'] });
const SESSION = { anyOf: [{ type: 'integer' }, { type: 'string', enum: SESSION_KINDS }, { type: 'null' }] };

/** AI에게 요구하는 답의 모양 */
export const PARSE_SCHEMA: object = object({
  v: { type: 'integer', enum: [1] },
  items: list(object({
    said: { type: 'string' }, exercise: orNull('integer'), candidates: list({ type: 'integer' }), session: SESSION, weightDeltaKg: orNull('number'),
    bouts: list(object({ weightKg: orNull('number'), counts: list({ type: 'integer' }), unit: { type: 'string', enum: ['reps', 'seconds'] }, distanceKm: orNull('number'), sets: orNull('integer') })),
  })),
  sessions: list(object({ session: SESSION, rounds: orNull('integer'), reps: { anyOf: [list({ type: 'integer' }), { type: 'null' }] } })),
  unknown: list({ type: 'string' }),
});

class Bad extends Error {}
const need = (ok: boolean): void => { if (!ok) throw new Bad(); };
const obj = (x: unknown): Record<string, unknown> => { need(typeof x === 'object' && x !== null && !Array.isArray(x)); return x as Record<string, unknown>; };
const arr = <T>(x: unknown, each: (v: unknown) => T): T[] => { need(Array.isArray(x)); return (x as unknown[]).map(each); };
const str = (x: unknown): string => { need(typeof x === 'string'); return x as string; };
const num = (x: unknown, ok: (n: number) => boolean): number => { need(typeof x === 'number' && Number.isFinite(x) && ok(x)); return x as number; };
const count = (x: unknown): number => num(x, (n) => Number.isInteger(n) && n >= 1);
const maybe = <T>(x: unknown, read: (v: unknown) => T): T | null => (x === null || x === undefined ? null : read(x));

export const MAX_TEXT = 2000;
const UNITS = ['reps', 'seconds']; const TYPES = ['weight', 'bodyweight', 'cardio'];

/** 서버가 받은 요청을 확인한다. 모르는 항목은 AI에 넘기지 않게 버린다 */
export function checkRequest(x: unknown): ParseRequest | null {
  try {
    const o = obj(x);
    need(o.v === 1);
    const text = str(o.text);
    need(text.trim() !== '' && text.length <= MAX_TEXT);
    const nth = (v: unknown, i: number) => num(v, (n) => n === i + 1);
    const oneOf = <T extends string>(v: unknown, list: readonly string[]): T => { need(list.includes(str(v))); return v as T; };
    const exercises = arr(o.exercises, obj).map((e, i) => ({
      n: nth(e.n, i), name: str(e.name), type: oneOf<ExerciseType>(e.type, TYPES), unit: oneOf<'reps' | 'seconds'>(e.unit, UNITS),
    }));
    const within = (size: number) => (v: unknown) => num(v, (n) => Number.isInteger(n) && n >= 1 && n <= size);
    const sessions = arr(o.sessions, obj).map((s, i) => ({
      n: nth(s.n, i), kind: oneOf<SessionKind>(s.kind, SESSION_KINDS), rounds: maybe(s.rounds, within(MAX_ROUNDS)), exercises: arr(s.exercises, within(exercises.length)),
    }));
    return { v: 1, text, exercises, sessions, here: within(sessions.length)(o.here) };
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}

/** AI의 답을 믿지 않고 하나씩 확인한다. 모양이나 값이 어긋나면 null. 무료 모델이 자주 빠뜨리는 빈 값은 채운다 */
export function checkParse(x: unknown, req: ParseRequest): ParseResponse | null {
  const within = (size: number) => (v: unknown) => num(v, (n) => Number.isInteger(n) && n >= 1 && n <= size);
  const exercise = within(req.exercises.length);
  const session = (v: unknown): SessionRef => maybe(v, (s) => {
    if (typeof s !== 'string') return within(req.sessions.length)(s);
    need((SESSION_KINDS as string[]).includes(s));
    return s as SessionKind;
  });
  try {
    const o = obj(x);
    need(o.v === undefined || o.v === 1);
    return {
      v: 1,
      items: arr(o.items, (v): ParsedItem => {
        const i = obj(v);
        return {
          said: str(i.said), exercise: maybe(i.exercise, exercise), candidates: arr(i.candidates ?? [], exercise), session: session(i.session),
          weightDeltaKg: maybe(i.weightDeltaKg, (n) => num(n, () => true)),
          bouts: arr(i.bouts ?? [], (y): ParsedBout => {
            const b = obj(y);
            need(b.unit === 'reps' || b.unit === 'seconds');
            return {
              weightKg: maybe(b.weightKg, (n) => num(n, (k) => k >= 0)), counts: arr(b.counts ?? [], count), unit: b.unit as ParsedBout['unit'],
              distanceKm: maybe(b.distanceKm, (n) => num(n, (k) => k > 0)), sets: maybe(b.sets, count),
            };
          }),
        };
      }),
      sessions: arr(o.sessions ?? [], (v): ParsedSession => {
        const s = obj(v);
        return {
          session: session(s.session), rounds: maybe(s.rounds, within(MAX_ROUNDS)),
          reps: maybe(s.reps, (r) => { const got = arr(r, count); need(got.length > 0 && got.length <= MAX_ROUNDS); return got; }),
        };
      }),
      unknown: arr(o.unknown ?? [], str),
    };
  } catch (e) {
    if (e instanceof Bad) return null;
    throw e;
  }
}
