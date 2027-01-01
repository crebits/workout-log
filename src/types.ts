export const SCHEMA_VERSION = 1;

/** 'YYYY-MM-DD', 기기 현지 시간 기준 */
export type ISODate = string;

export interface BaseRecord {
  id: string;
  createdAt: number;
  updatedAt: number;
  deletedAt?: number;
}

export type ExerciseType = 'weight' | 'bodyweight' | 'cardio';

export const MUSCLES = ['가슴', '등', '어깨', '이두', '삼두', '하체', '복근', '전완'] as const;

export interface Exercise extends BaseRecord {
  name: string;
  type: ExerciseType;
  incrementKg: number;
  /** 무게·맨몸 운동을 횟수로 셀지 시간(초)으로 셀지. 없으면 횟수 */
  measure?: 'reps' | 'seconds';
  primaryMuscles: string[];
  secondaryMuscles: string[];
  note: string;
}

/** general: 종류를 정하지 않은 기본 세션 */
export type SessionKind = 'general' | 'warmup' | 'strength' | 'superset' | 'circuit' | 'metcon' | 'cardio';

/** 일지·루틴 안에서 운동을 묶는 단위. 순서는 배열 순서 */
export interface Session {
  id: string;
  kind: SessionKind;
  /** 세트별로 적을지, 라운드 구성 하나와 라운드 수로 적을지 */
  mode: 'sets' | 'rounds';
  /** mode가 rounds일 때 */
  rounds?: number;
  /** 라운드마다 다른 공통 횟수(21-15-9). 길이는 rounds와 같다. 없으면 운동마다 자기 횟수 */
  reps?: (number | null)[];
  /** 메트콘 결과. 일지에만 있다 */
  result?: { durationSec?: number; extraReps?: number };
}

export interface RoutineItem {
  exerciseId: string;
  /** 없으면 기본 세션 */
  sessionId?: string;
  /** 세션의 공통 횟수를 따르지 않고 따로 적는지 */
  ownReps?: boolean;
  order: number;
  targetRepsMin: number;
  targetRepsMax: number;
  /** 목표 본 세트 수. 없으면 지난번 세트 수를 따른다 */
  targetSets?: number;
  /** 아래 셋은 이 루틴의 이 자리에서 한 기록이 아직 없을 때만 미리 채운다 (추천 루틴의 첫날) */
  startWeightKg?: number;
  /** 횟수. 시간으로 세는 운동은 초 */
  startReps?: number;
  /** 유산소 목표 시간(분) */
  targetDurationMin?: number;
}

export interface Routine extends BaseRecord {
  name: string;
  kind: 'workout' | 'rest';
  intensity: 'heavy' | 'light' | null;
  order: number;
  items: RoutineItem[];
  sessions?: Session[];
  /** 보관한 시각. 있으면 순환에서 빠지지만 기록의 이름은 남는다. 함께 보관한 루틴은 값이 같다 */
  archivedAt?: number;
}

export interface WorkoutSet {
  isWarmup: boolean;
  weightKg?: number;
  reps?: number;
  addedWeightKg?: number;
  durationSec?: number;
  distanceKm?: number;
  avgHeartRate?: number;
  maxHeartRate?: number;
  avgCadence?: number;
}

export interface EntryExercise {
  exerciseId: string;
  /** 없으면 기본 세션 */
  sessionId?: string;
  /** 세션의 공통 횟수를 따르지 않고 따로 적는지 */
  ownReps?: boolean;
  order: number;
  sets: WorkoutSet[];
}

export interface Entry extends BaseRecord {
  date: ISODate;
  routineId: string | null;
  isDeload: boolean;
  memo: string;
  exercises: EntryExercise[];
  sessions?: Session[];
}

export interface Settings {
  id: 'settings';
  updatedAt: number;
  defaultTargetRange: { min: number; max: number } | null;
  backupReminderDays: number;
  deloadEveryLaps: number;
  deloadSetRatio: number;
  deloadWeightReduction: number;
  showLightRatio: boolean;
  lastBackupAt: number | null;
}

export const DEFAULT_INCREMENT_KG = 2.5;

export const DEFAULT_SETTINGS: Omit<Settings, 'updatedAt'> = {
  id: 'settings',
  defaultTargetRange: null,
  backupReminderDays: 14,
  deloadEveryLaps: 4,
  deloadSetRatio: 0.5,
  deloadWeightReduction: 0,
  showLightRatio: true,
  lastBackupAt: null,
};
