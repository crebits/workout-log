import type { WorkoutSet } from '../../src/types';
import type { EvalCase, ExpectedItem } from './grade';

// 이 저장소는 공개다. 문장에 개인 정보를 넣지 않는다.

const kg = (weightKg: number, ...reps: number[]): WorkoutSet[] => reps.map((n) => ({ isWarmup: false, weightKg, reps: n }));
const plus = (addedWeightKg: number, ...reps: number[]): WorkoutSet[] => reps.map((n) => ({ isWarmup: false, addedWeightKg, reps: n }));
const reps = (...n: number[]): WorkoutSet[] => n.map((x) => ({ isWarmup: false, reps: x }));
const sec = (...n: number[]): WorkoutSet[] => n.map((x) => ({ isWarmup: false, durationSec: x }));
const run = (durationSec: number, distanceKm: number): WorkoutSet => ({ isWarmup: false, durationSec, distanceKm });
const times = (n: number, x: number): number[] => Array(n).fill(x);
const it = (name: string, ...sets: WorkoutSet[][]): ExpectedItem => ({ name, sets: sets.flat() });
const rounds = (session: ExpectedItem['session'], n: number, ...items: ExpectedItem[]): ExpectedItem[] => items.map((i) => ({ ...i, session, rounds: n }));

const BENCH = '벤치프레스'; const DEAD = '데드리프트'; const SQUAT = '바벨 스쿼트'; const OHP = '오버헤드프레스'; const SIDE = '사이드 래터럴 레이즈';
const BENCH_60_8 = [it(BENCH, kg(60, 8, 8, 8))];
const DEAD_4333 = [it(DEAD, kg(130, 4, 3, 3, 3))];

/** 말로 한 줄 입력 설계와 테스트에 있던 말투 */
const SPEC: [string, EvalCase['expect']][] = [
  ['벤치 60에 8회 3세트', BENCH_60_8],
  ['데드리프트 130에 4333', DEAD_4333],
  ['데드리프트 130에 4 3 3 3', DEAD_4333],
  ['데드리프트 백삼십에 사 삼 삼 삼', DEAD_4333],
  ['벤치 62.5에 1088', [it(BENCH, kg(62.5, 10, 8, 8))]],
  ['플랭크 1분 30초 3세트', [it('플랭크', sec(90, 90, 90))]],
  ['러닝 30분 5킬로', [it('러닝', [run(1800, 5)])]],
  ['벤치 육십에 여덟 번 세 세트', BENCH_60_8],
  ['벤치 60에 10회 70에 8회 2세트', [it(BENCH, kg(60, 10), kg(70, 8, 8))]],
  ['벤치 65키로', [it(BENCH, kg(65, 8, 8, 8))]],
  ['푸시업 20회 3세트', [it('푸시업', reps(20, 20, 20))]],
  ['벤치 10회', [it(BENCH, kg(60, 10, 10, 10))]],
  ['45도 레그프레스 150에 10회 3세트', [it('45도 레그프레스', kg(150, 10, 10, 10))]],
  ['서킷에 푸시업 12회, 사이드레터럴레이즈 20회, 스쿼트 20회 5라운드', rounds('circuit', 5, it('푸시업', reps(...times(5, 12))), it(SIDE, kg(6, ...times(5, 20))), it(SQUAT, kg(100, ...times(5, 20))))],
  ['메트콘에 21 15 9 쓰러스터 43, 풀업', rounds('metcon', 3, it('쓰러스터', kg(43, 21, 15, 9)), it('풀업', reps(21, 15, 9)))],
  ['벤치 8회 3세트 60kg', BENCH_60_8],
  ['러닝 1km 5분, 1km 4분', [it('러닝', [run(300, 1), run(240, 1)])]],
  ['벤치 1세트 50에 10회 2세트 60에 8회 3세트 65에 6회', [it(BENCH, kg(50, 10), kg(60, 8), kg(65, 6))]],
  ['풀업 10회 3세트 10kg', [it('풀업', plus(10, 10, 10, 10))]],
  ['1. 벤치 60kg 8회 3세트\n2. 스쿼트 100kg 5회 5세트\n3. 푸시업 20회 3세트', [...BENCH_60_8, it(SQUAT, kg(100, ...times(5, 5))), it('푸시업', reps(20, 20, 20))]],
  ['슈퍼세트에 벤치 60에 8회 4세트, 푸시업 10회 4세트', rounds('superset', 4, it(BENCH, kg(60, ...times(4, 8))), it('푸시업', reps(...times(4, 10))))],
];

/** 자유로운 말투와 잘못 받아 적힌 글 */
const FREE: [string, EvalCase['expect'], string[]?, string[]?][] = [
  ['벤치 60으로 여덟 개씩 세 번 했는데 마지막은 여섯 개', [it(BENCH, kg(60, 8, 8, 6))]],
  ['오늘 스쿼트 100킬로로 다섯 개 다섯 세트 했어', [it(SQUAT, kg(100, ...times(5, 5)))]],
  ['벤치 지난번보다 5키로 올려서 8개씩 3세트', [it(BENCH, kg(65, 8, 8, 8))]],
  ['데드 120 5개 3세트 하고 마지막 한 세트는 130으로 3개', [it(DEAD, kg(120, 5, 5, 5), kg(130, 3))]],
  ['벤치 60 10개 8개 6개', [it(BENCH, kg(60, 10, 8, 6))]],
  ['벤치프레스 60키로 5x5', [it(BENCH, kg(60, ...times(5, 5)))]],
  ['사레레 6키로 15개 4세트', [it(SIDE, kg(6, ...times(4, 15)))]],
  ['오버헤드 40에 8개 3세트 근데 마지막엔 7개밖에 못했어', [it(OHP, kg(40, 8, 8, 7))]],
  ['스쾃 백에 다섯 개씩 다섯 세트', [it(SQUAT, kg(100, ...times(5, 5)))]],
  ['런닝머신 30분 뛰었어', [it('러닝', sec(1800))]],
  ['플랭크 1분씩 세 번', [it('플랭크', sec(60, 60, 60))]],
  ['턱걸이 8개 8개 6개', [it('풀업', reps(8, 8, 6))]],
  ['벤치 세 세트 했는데 60에 8개, 65에 6개, 70에 4개', [it(BENCH, kg(60, 8), kg(65, 6), kg(70, 4))]],
  ['데드리프트 120으로 5개 하고 110으로 내려서 8개 두 세트', [it(DEAD, kg(120, 5), kg(110, 8, 8))]],
  ['푸쉬업 20개씩 3세트, 풀업은 8개씩 3세트', [it('푸시업', reps(20, 20, 20)), it('풀업', reps(8, 8, 8))]],
  ['밴치프레스 60에 8회 3세트', BENCH_60_8],
  ['벤치 프레스 육십 키로 팔 회 삼 세트', BENCH_60_8],
  ['스쿼트 100 다섯개 3세트 플랭크 60초 3세트 러닝 20분', [it(SQUAT, kg(100, 5, 5, 5)), it('플랭크', sec(60, 60, 60)), it('러닝', sec(1200))]],
  ['어깨 프레스 40 8회 3세트', [it(OHP, kg(40, 8, 8, 8))]],
  ['벤치 60에 여덟 개 네 세트 그리고 인클라인 50에 열 개 세 세트', [it(BENCH, kg(60, ...times(4, 8))), it('인클라인 벤치프레스', kg(50, 10, 10, 10))]],
  ['3라운드로 서킷 했고 버피 10개 푸시업 15개 스쿼트 20개', rounds('circuit', 3, it('버피', reps(10, 10, 10)), it('푸시업', reps(15, 15, 15)), it(SQUAT, kg(100, 20, 20, 20)))],
  ['쓰러스터 40 스물한 개 열다섯 개 아홉 개', [it('쓰러스터', kg(40, 21, 15, 9))]],
  ['러닝 5킬로 27분 30초', [it('러닝', [run(1650, 5)])]],
  ['루마니안 데드리프트 80에 8회 3세트', 'confirm'],
  ['벤치 했어', 'confirm'],
  ['벤치 600에 8회 3세트', 'confirm'],
  ['벤치 60 하다가 어깨 아파서 그만둠', 'confirm'],
  ['레그컬 40에 12회 3세트', 'confirm'],
  ['오늘 운동 너무 힘들었다', 'confirm'],
  ['벤치 60에 8회 3세트', 'confirm', [BENCH]],
  ['벤치 -20kg 8회', 'confirm'],
  // 오늘 일지에 없으면 벤치프레스인지 인클라인인지 알 수 없다
  ['벤치 62.5에 8회 3세트', 'confirm', undefined, []],
];

/** 사용자가 실제로 말했다가 실패한 문장. 정답은 사용자에게 확인받는다 */
const USER: [string, EvalCase['expect'], string[]?, string[]?][] = [];

const cases = (from: EvalCase['from'], list: [string, EvalCase['expect'], string[]?, string[]?][]): EvalCase[] =>
  list.map(([text, expect, touched, today]) => ({ text, from, expect, ...(touched ? { touched } : {}), ...(today ? { today } : {}) }));
export const CASES: EvalCase[] = [...cases('user', USER), ...cases('spec', SPEC), ...cases('free', FREE)];
