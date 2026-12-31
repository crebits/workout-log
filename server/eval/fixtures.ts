import type { AiContext } from '../../src/ai/toPlan';
import type { Exercise, Session, WorkoutSet } from '../../src/types';
import { BASE_ID, blockKey } from '../../src/workout/sessions';
import { block, entry, ex, w } from '../../tests/fixtures';

const three = <T>(x: T): T[] => [x, x, x];
const r = (reps: number): WorkoutSet => ({ isWarmup: false, reps });

const incline = ex({ name: '인클라인 벤치프레스' });
/** 가장 최근 기록까지 적은 운동 */
const LATEST: [Exercise, WorkoutSet[]][] = [
  [ex({ name: '벤치프레스' }), three(w(60, 8))],
  [ex({ name: '데드리프트' }), three(w(120, 5))],
  [ex({ name: '바벨 스쿼트' }), three(w(100, 5))],
  [ex({ name: '오버헤드프레스' }), three(w(40, 8))],
  [ex({ name: '사이드 래터럴 레이즈' }), three(w(6, 15))],
  [ex({ name: '쓰러스터' }), three(w(40, 10))],
  [ex({ name: '45도 레그프레스' }), three(w(150, 10))],
  [ex({ name: '푸시업', type: 'bodyweight' }), three(r(15))],
  [ex({ name: '풀업', type: 'bodyweight' }), three(r(8))],
  [ex({ name: '버피', type: 'bodyweight' }), three(r(10))],
  [ex({ name: '플랭크', type: 'bodyweight', measure: 'seconds' }), three({ isWarmup: false, durationSec: 60 })],
  [ex({ name: '러닝', type: 'cardio' }), [{ isWarmup: false, durationSec: 1800, distanceKm: 5 }]],
];
export const EXERCISES: Exercise[] = [...LATEST.map(([e]) => e), incline];

const BASE: Session = { id: BASE_ID, kind: 'general', mode: 'sets' };
const entries = [
  entry('2026-12-28', { exercises: LATEST.map(([e, sets], i) => block(e.id, sets, i)) }),
  entry('2026-12-20', { exercises: [block(incline.id, three(w(50, 8)))] }),
];

const find = (name: string) => EXERCISES.find((e) => e.name === name)!;

/**
 * 시험하는 날: 기본 세션 하나, 루틴이 채운 벤치프레스가 있다. 없으면 "벤치"가 늘 두 운동에 맞아 다른 검사를 시험하지 못한다.
 * today는 오늘 일지의 운동 이름, touched는 그중 오늘 이미 적은 운동 이름
 */
export const evalContext = ({ today = ['벤치프레스'], touched = [] }: { today?: string[]; touched?: string[] } = {}): AiContext => ({
  exercises: EXERCISES, entries, date: '2026-12-31', sessions: [BASE], blocks: today.map((n, i) => ({ ...block(find(n).id, LATEST.find(([e]) => e.name === n)![1], i), sessionId: BASE_ID })), sessionId: BASE_ID,
  touched: new Set(touched.map((n) => blockKey({ sessionId: BASE_ID, exerciseId: find(n).id }))),
});
