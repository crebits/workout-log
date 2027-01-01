import type { ISODate, SessionKind } from '../types';
import { SESSION_KINDS } from '../workout/sessions';

/** Claude가 MCP로 보내는 기록. 서버와 앱이 같은 모양을 쓴다 */
export interface LogSet { weight_kg?: number; reps?: number; duration_sec?: number; distance_km?: number; warmup?: true }
export interface LogExercise { name: string; section: SessionKind; /** 같은 종류가 이어질 때 묶음을 나누는 번호 */ group?: number; sets: LogSet[] }
export interface WorkoutLog { date: ISODate; memo: string; exercises: LogExercise[] }
export interface InboxItem { id: string; at: number; log: WorkoutLog }

const MAX = { name: 60, memo: 1000, exercises: 40, sets: 50 };
const NUMBERS = {
  weight_kg: { max: 1000, whole: false, about: '무게(kg). 맨몸 운동이면 추가한 무게. 파운드는 kg으로 바꿔 적는다' },
  reps: { max: 10_000, whole: true, about: '횟수' },
  duration_sec: { max: 86_400, whole: true, about: '시간(초). 30분이면 1800' },
  distance_km: { max: 1000, whole: false, about: '거리(km)' },
} as const;

/** 도구가 받는 값의 모양 */
export const LOG_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['exercises'],
  properties: {
    date: { type: 'string', description: '운동한 날짜 YYYY-MM-DD. 오늘이면 생략한다. 사용자가 어제나 요일로 말하면 날짜로 바꾼다' },
    memo: { type: 'string', maxLength: MAX.memo, description: '컨디션, 메트콘 기록처럼 세트로 적을 수 없는 내용. 사용자가 말한 것만. 세트로 적은 내용은 되풀이하지 않는다' },
    exercises: {
      type: 'array', minItems: 1, maxItems: MAX.exercises, description: '한 순서대로. 운동마다 하나',
      items: {
        type: 'object', additionalProperties: false, required: ['name', 'sets'],
        properties: {
          name: { type: 'string', maxLength: MAX.name, description: '운동 이름. 한국어로, 줄이지 않고 적는다. 예: 벤치프레스' },
          section: { type: 'string', enum: SESSION_KINDS, description: '사용자가 서킷·슈퍼세트·메트콘처럼 묶어서 했다고 말했을 때만. 아니면 생략한다' },
          group: { type: 'integer', minimum: 1, maximum: MAX.exercises, description: '같은 종류의 묶음이 여러 개일 때 묶음마다 다른 번호. 예: 슈퍼세트 둘이면 1, 1, 2, 2' },
          sets: {
            type: 'array', minItems: 1, maxItems: MAX.sets, description: '한 세트에 하나. 3세트면 3개, 5라운드면 운동마다 5개',
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                ...Object.fromEntries(Object.entries(NUMBERS).map(([k, n]) => [k, { type: n.whole ? 'integer' : 'number', minimum: 0, maximum: n.max, description: n.about }])),
                warmup: { type: 'boolean', description: '워밍업 세트면 true' },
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

function readSet(x: unknown, where: string): LogSet {
  if (!isObj(x)) return bad(`${where}: 객체여야 합니다`);
  const out: LogSet = {};
  for (const [k, { max, whole }] of Object.entries(NUMBERS) as [keyof typeof NUMBERS, { max: number; whole: boolean }][]) {
    const v = x[k];
    if (v === undefined || v === null) continue;
    if (typeof v !== 'number' || !(v >= 0 && v <= max) || (whole && !Number.isInteger(v))) return bad(`${where}.${k}: 0~${max} 사이의 ${whole ? '정수' : '숫자'}여야 합니다`);
    if (v > 0 || k === 'weight_kg') out[k] = v;
  }
  if (!out.reps && !out.duration_sec && !out.distance_km) return bad(`${where}: reps, duration_sec, distance_km 중 하나는 있어야 합니다. 모르면 사용자에게 물어보세요`);
  return x.warmup === true ? { ...out, warmup: true } : out;
}

/** 보낸 기록을 확인한다. 틀렸으면 고칠 곳을 글로 돌려준다 */
export function cleanLog(x: unknown, today: ISODate): WorkoutLog | string {
  try {
    if (!isObj(x)) return bad('객체여야 합니다');
    const date = x.date ?? today;
    if (typeof date !== 'string' || !isDate(date)) return bad('date: 있는 날짜를 YYYY-MM-DD로 적어야 합니다');
    if (date > today) return bad(`date: 오늘(${today})보다 뒤일 수 없습니다`);
    const list = x.exercises;
    if (!Array.isArray(list) || !list.length || list.length > MAX.exercises) return bad(`exercises: 1~${MAX.exercises}개여야 합니다`);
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
