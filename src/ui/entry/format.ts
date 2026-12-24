import type { Exercise, WorkoutSet } from '../../types';
import type { ExerciseHint } from '../../workout/prefill';
import { formatCount } from '../../workout/measure';

const fmtNum = (n: number) => String(Math.round(n * 100) / 100);

export function formatPace(secPerKm: number): string {
  const total = Math.round(secPerKm);
  return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, '0')}"/km`;
}

/** 지난번 기록 한 줄 요약 (워밍업 제외) */
export function summarizeSets(ex: Exercise, sets: WorkoutSet[]): string {
  const work = sets.filter((s) => !s.isWarmup);
  if (work.length === 0) return '';
  if (ex.type === 'cardio') {
    const s = work[0];
    return [s.durationSec ? `${fmtNum(s.durationSec / 60)}분` : '', s.distanceKm ? `${fmtNum(s.distanceKm)}km` : ''].filter(Boolean).join(' ');
  }
  if (ex.type === 'bodyweight') {
    const extra = (s: WorkoutSet) => (s.addedWeightKg ? `(+${fmtNum(s.addedWeightKg)})` : '');
    // 모두 횟수면 끝에 한 번만 '회', 섞여 있으면 세트마다 자기 단위
    if (work.every((s) => s.durationSec === undefined)) return work.map((s) => `${s.reps ?? '-'}${extra(s)}`).join(',') + '회';
    return work.map((s) => `${formatCount(s, true)}${extra(s)}`).join(',');
  }
  const weights = new Set(work.map((s) => s.weightKg));
  if (weights.size === 1) return `${fmtNum(work[0].weightKg ?? 0)}kg × ${work.map((s) => formatCount(s)).join(',')}`;
  return work.map((s) => `${fmtNum(s.weightKg ?? 0)}×${formatCount(s)}`).join(', ');
}

/** 라운드로 적은 세트면 "5라운드 · 16kg × 15", 아니면 세트별 요약 */
export function summarizeBlock(ex: Exercise, sets: WorkoutSet[], rounds?: number): string {
  if (!rounds || rounds === 1) return summarizeSets(ex, sets);
  const work = sets.filter((s) => !s.isWarmup);
  const same = work.every((s) => s.reps === work[0].reps && s.durationSec === work[0].durationSec);
  const text = summarizeSets(ex, same ? work.slice(0, 1) : work);
  return text && `${rounds}라운드 · ${text}`;
}

/** "지난번: 80kg × 8,8,8 (12/10)" */
export function hintText(ex: Exercise, h: ExerciseHint | undefined): string {
  const last = h?.lastSets ? summarizeBlock(ex, h.lastSets, h.lastRounds) : '';
  return last && `${h!.after ? '이후 기록' : '지난번'}: ${last}${h!.lastDate ? ` (${h!.lastDate.slice(5).replace('-', '/')})` : ''}`;
}

export { fmtNum };
