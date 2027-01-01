import type { ISODate, SessionKind } from '../types';
import { MAX_ROUNDS, SESSION_KINDS } from '../workout/sessions';

/** Claude가 MCP로 보내는 기록. 서버와 앱이 같은 모양을 쓴다 */
export interface LogSet { weight_kg?: number; reps?: number; duration_sec?: number; distance_km?: number; warmup?: true }
export interface LogExercise { name: string; section: SessionKind; /** 같은 종류가 이어질 때 묶음을 나누는 번호 */ group?: number; sets: LogSet[] }
/** 한 라운드에 하는 양. amount_text는 "3~5회"처럼 숫자 하나로 적을 수 없는 양 */
export interface LogMove { name: string; reps?: number; reps_by_round?: number[]; amount_text?: string; weight_kg?: number; duration_sec?: number; distance_km?: number }
export const METCON_TYPES = ['amrap', 'emom', 'for_time'] as const;
/** rounds가 없으면 라운드 수를 모르는 것 */
export interface LogMetcon { name: string; type?: typeof METCON_TYPES[number]; time_sec?: number; rounds?: number; extra_reps?: number; exercises: LogMove[] }
export interface WorkoutLog { date: ISODate; memo: string; exercises: LogExercise[]; metcons?: LogMetcon[] }
export interface InboxItem { id: string; at: number; log: WorkoutLog }

const MAX = { name: 60, memo: 1000, exercises: 40, sets: 50, metcons: 10 };
const NUMBERS = {
  weight_kg: { max: 1000, whole: false, about: '무게(kg). 맨몸 운동이면 추가한 무게. 파운드는 kg으로 바꿔 적는다' },
  reps: { max: 10_000, whole: true, about: '횟수' },
  duration_sec: { max: 86_400, whole: true, about: '시간(초). 30분이면 1800' },
  distance_km: { max: 1000, whole: false, about: '거리(km)' },
} as const;

const NUMBER_FIELDS = Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, { type: n.whole ? 'integer' : 'number', minimum: 0, maximum: n.max, description: n.about }]));
const NAME = { type: 'string', maxLength: MAX.name, description: '운동 이름만. 한국어로, 줄이지 않고 적는다. 예: 벤치프레스. 여러 운동을 한 이름에 뭉치지 않는다' };

/** 도구가 받는 값의 모양 */
export const LOG_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: {
    date: { type: 'string', description: '운동한 날짜 YYYY-MM-DD. 오늘이면 생략한다. 사용자가 어제나 요일로 말하면 날짜로 바꾼다' },
    memo: { type: 'string', maxLength: MAX.memo, description: '컨디션, 메트콘 기록처럼 세트로 적을 수 없는 내용. 사용자가 말한 것만. 세트로 적은 내용은 되풀이하지 않는다' },
    exercises: {
      type: 'array', maxItems: MAX.exercises, description: '세트로 한 운동. 한 순서대로, 운동마다 하나. AMRAP·EMOM·For Time 같은 메트콘은 여기가 아니라 metcons에 적는다',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'sets'],
        properties: {
          name: NAME,
          section: { type: 'string', enum: SESSION_KINDS.filter((k) => k !== 'metcon'), description: '사용자가 서킷·슈퍼세트처럼 묶어서 했다고 말했을 때만. 아니면 생략한다' },
          group: { type: 'integer', minimum: 1, maximum: MAX.exercises, description: '같은 종류의 묶음이 여러 개일 때 묶음마다 다른 번호. 예: 슈퍼세트 둘이면 1, 1, 2, 2' },
          sets: {
            type: 'array', minItems: 1, maxItems: MAX.sets, description: '한 세트에 하나. 3세트면 3개, 5라운드면 운동마다 5개',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                ...NUMBER_FIELDS,
                warmup: { type: 'boolean', description: '워밍업 세트면 true' },
              },
            },
          },
        },
      },
    },
    metcons: {
      type: 'array', maxItems: MAX.metcons, description: '메트콘(AMRAP, EMOM, For Time, 와드). 메트콘마다 하나. 안에 든 운동을 하나씩 나눠 적는다',
      items: {
        type: 'object', additionalProperties: false, required: ['exercises'],
        properties: {
          name: { type: 'string', maxLength: MAX.name, description: '부르는 이름이 있을 때만. 예: A1, 프란' },
          type: { type: 'string', enum: METCON_TYPES },
          time_sec: { type: 'integer', minimum: 1, maximum: NUMBERS.duration_sec.max, description: 'AMRAP·EMOM은 정해진 시간, For Time은 걸린 시간(초). 12분이면 720' },
          rounds: { type: 'integer', minimum: 1, maximum: MAX_ROUNDS, description: '끝낸 라운드 수. 모르면 사용자에게 한 번 묻고, 기억나지 않는다고 하면 생략한다. 여러 운동을 1분씩 돌아가는 EMOM을 끝까지 했으면 계산한다(12분에 운동 3개면 4)' },
          extra_reps: { type: 'integer', minimum: 0, maximum: NUMBERS.reps.max, description: 'AMRAP에서 마지막으로 끝낸 라운드 뒤에 더 한 횟수' },
          exercises: {
            type: 'array', minItems: 1, maxItems: MAX.exercises, description: '한 라운드의 구성. 한 순서대로, 값은 한 라운드에 하는 양',
            items: {
              type: 'object', additionalProperties: false, required: ['name'],
              properties: {
                name: NAME, ...NUMBER_FIELDS,
                reps_by_round: { type: 'array', items: { type: 'integer', minimum: 1, maximum: NUMBERS.reps.max }, maxItems: MAX_ROUNDS, description: '라운드마다 횟수가 다를 때. 21-15-9면 [21, 15, 9]. reps 대신 쓴다' },
                amount_text: { type: 'string', maxLength: MAX.name, description: '숫자 하나로 적을 수 없는 양. 예: 3~5회, 15칼로리. reps 대신 쓴다' },
              },
            },
          },
        },
      },
    },
  },
};

class Bad extends Error {}
const bad = (text: string): never => { throw new Bad(text); };
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

function text(x: unknown, max: number, where: string): string {
  if (x === undefined || x === null) return '';
  return typeof x === 'string' && x.trim().length <= max ? x.trim() : bad(`${where}: ${max}자 이하의 글이어야 합니다`);
}

/** 1 이상의 정수. 없거나 0이면 undefined */
function whole(v: unknown, max: number, where: string): number | undefined {
  if (v === undefined || v === null || v === 0) return undefined;
  return Number.isInteger(v) && (v as number) >= 1 && (v as number) <= max ? v as number : bad(`${where}: 1~${max} 사이의 정수여야 합니다`);
}

function readNumbers(x: Record<string, unknown>, where: string): Omit<LogSet, 'warmup'> {
  const out: Omit<LogSet, 'warmup'> = {};
  for (const [k, { max, whole }] of Object.entries(NUMBERS) as [keyof typeof NUMBERS, { max: number; whole: boolean }][]) {
    const v = x[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !(v >= 0 && v <= max) || (whole && !Number.isInteger(v))) return bad(`${where}.${k}: 0~${max} 사이의 ${whole ? '정수' : '숫자'}여야 합니다`);
    if (v > 0 || k === 'weight_kg') out[k] = v;
  }
  return out;
}

function readSet(x: unknown, where: string): LogSet {
  if (!isObj(x)) return bad(`${where}: 객체여야 합니다`);
  const out = readNumbers(x, where);
  if (!out.reps && !out.duration_sec && !out.distance_km) return bad(`${where}: reps, duration_sec, distance_km 중 하나는 있어야 합니다. 모르면 사용자에게 물어보세요`);
  return x.warmup === true ? { ...out, warmup: true } : out;
}

function readMetcon(x: unknown, where: string): LogMetcon {
  if (!isObj(x)) return bad(`${where}: 객체여야 합니다`);
  const type = (x.type ?? undefined) as LogMetcon['type'];
  if (type !== undefined && !METCON_TYPES.includes(type)) return bad(`${where}.type: ${METCON_TYPES.join(', ')} 중 하나여야 합니다`);
  if (!Array.isArray(x.exercises) || !x.exercises.length || x.exercises.length > MAX.exercises) return bad(`${where}.exercises: 1~${MAX.exercises}개여야 합니다`);
  const moves = x.exercises.map((e: unknown, i): LogMove => {
    if (!isObj(e)) return bad(`${where}.exercises[${i}]: 객체여야 합니다`);
    const name = text(e.name, MAX.name, `${where}.exercises[${i}].name`) || bad(`${where}.exercises[${i}].name: 운동 이름이 있어야 합니다`);
    const { reps, ...rest } = readNumbers(e, `${where} ${name}`);
    const amount = text(e.amount_text, MAX.name, `${where} ${name} amount_text`);
    const by = Array.isArray(e.reps_by_round) && e.reps_by_round.length ? e.reps_by_round.map((n: unknown) => whole(n, NUMBERS.reps.max, `${where} ${name} reps_by_round`) ?? bad(`${where} ${name} reps_by_round: 1 이상이어야 합니다`)) : undefined;
    if (!reps && !by && !amount && !rest.duration_sec && !rest.distance_km) return bad(`${where} ${name}: reps, reps_by_round, amount_text, duration_sec, distance_km 중 하나는 있어야 합니다. 모르면 사용자에게 물어보세요`);
    return { name, ...(by ? { reps_by_round: by } : reps ? { reps } : {}), ...(amount ? { amount_text: amount } : {}), ...rest };
  });
  const rounds = whole(x.rounds, MAX_ROUNDS, `${where}.rounds`) ?? moves.find((m) => m.reps_by_round)?.reps_by_round?.length;
  if (moves.some((m) => m.reps_by_round && m.reps_by_round.length !== rounds)) return bad(`${where}: reps_by_round의 개수는 rounds(${rounds})와 같아야 합니다`);
  const time = whole(x.time_sec, NUMBERS.duration_sec.max, `${where}.time_sec`); const extra = whole(x.extra_reps, NUMBERS.reps.max, `${where}.extra_reps`);
  return { name: text(x.name, MAX.name, `${where}.name`).replace(/^메트콘\s*|\s*메트콘$/g, ''), ...(type ? { type } : {}), ...(time ? { time_sec: time } : {}), ...(rounds ? { rounds } : {}), ...(extra ? { extra_reps: extra } : {}), exercises: moves };
}

/** "A1 · 12분 AMRAP". 이름도 방식도 없으면 빈 글 */
export function metconTitle(m: LogMetcon): string {
  const time = m.time_sec && (m.time_sec % 60 ? `${Math.floor(m.time_sec / 60)}분 ${m.time_sec % 60}초` : `${m.time_sec / 60}분`);
  return [m.name, m.type === 'for_time' ? 'For Time' : m.type ? [time, m.type.toUpperCase()].filter(Boolean).join(' ') : ''].filter(Boolean).join(' · ');
}

/** 보낸 기록을 확인한다. 틀렸으면 고칠 곳을 글로 돌려준다 */
export function cleanLog(x: unknown, today: ISODate): WorkoutLog | string {
  try {
    if (!isObj(x)) return bad('객체여야 합니다');
    const date = x.date ?? today;
    if (typeof date !== 'string' || !isDate(date)) return bad('date: 있는 날짜를 YYYY-MM-DD로 적어야 합니다');
    if (date > today) return bad(`date: 오늘(${today})보다 뒤일 수 없습니다`);
    const list = x.exercises ?? [];
    const metcons = x.metcons ?? [];
    if (!Array.isArray(metcons) || metcons.length > MAX.metcons) return bad(`metcons: ${MAX.metcons}개 이하여야 합니다`);
    if (!Array.isArray(list) || (!list.length && !metcons.length) || list.length > MAX.exercises) return bad(`exercises: 1~${MAX.exercises}개여야 합니다. 메트콘만 했으면 metcons에 적습니다`);
    return {
      date, memo: text(x.memo, MAX.memo, 'memo'),
      exercises: list.map((e: unknown, i): LogExercise => {
        if (!isObj(e)) return bad(`exercises[${i}]: 객체여야 합니다`);
        const name = text(e.name, MAX.name, `exercises[${i}].name`) || bad(`exercises[${i}].name: 운동 이름이 있어야 합니다`);
        const section = (e.section ?? 'general') as SessionKind;
        if (!SESSION_KINDS.includes(section)) return bad(`${name} section: ${SESSION_KINDS.join(', ')} 중 하나여야 합니다`);
        const group = e.group ?? undefined;
        if (group !== undefined && !(Number.isInteger(group) && (group as number) >= 1 && (group as number) <= MAX.exercises)) return bad(`${name} group: 1~${MAX.exercises} 사이의 정수여야 합니다`);
        if (!Array.isArray(e.sets) || !e.sets.length || e.sets.length > MAX.sets) return bad(`${name} sets: 1~${MAX.sets}개여야 합니다`);
        return { name, section, ...(group !== undefined ? { group: group as number } : {}), sets: e.sets.map((s: unknown, k) => readSet(s, `${name} sets[${k}]`)) };
      }),
      ...(metcons.length ? { metcons: metcons.map((m: unknown, i) => readMetcon(m, `metcons[${i}]`)) } : {}),
    };
  } catch (e) {
    if (e instanceof Bad) return e.message;
    throw e;
  }
}

/** 앱이 받은 목록을 확인한다. 읽을 수 없는 기록은 뺀다 */
export function checkInbox(x: unknown): InboxItem[] | null {
  if (!isObj(x) || !Array.isArray(x.items)) return null;
  return x.items.flatMap((i: unknown): InboxItem[] => {
    if (!isObj(i) || typeof i.id !== 'string' || typeof i.at !== 'number') return [];
    const log = cleanLog(i.log, '9999-12-31');
    return typeof log === 'string' ? [] : [{ id: i.id, at: i.at, log }];
  });
}
