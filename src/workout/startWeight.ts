import type { Entry, Exercise, ISODate } from '../types';
import { DEFAULT_INCREMENT_KG } from '../types';
import { addDays, compareISO } from '../lib/date';
import { bestE1rmBefore } from './records';

/** 추천 루틴의 첫날 무게(어림): 최근 90일 최고 추정 1RM으로 reps회 들 수 있는 무게에서 10%를 낮추고 증가 단위로 내린다 */
export function startWeight(ex: Exercise, entries: Entry[], today: ISODate, reps: number): number | undefined {
  if (ex.type !== 'weight') return undefined;
  const from = addDays(today, -90);
  const best = bestE1rmBefore(ex, entries.filter((e) => compareISO(e.date, from) >= 0), addDays(today, 1));
  if (best === null) return undefined;
  const step = ex.incrementKg || DEFAULT_INCREMENT_KG;
  // 62.5/2.5가 24.999…가 되어 한 단계 낮아지지 않게 아주 작은 값을 더한다
  const kg = Math.round(Math.floor((best / (1 + reps / 30)) * 0.9 / step + 1e-9) * step * 1000) / 1000;
  return kg > 0 ? kg : undefined;
}
