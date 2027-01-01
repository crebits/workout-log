import type { Entry, Exercise, ISODate } from '../types';
import { addDays, compareISO } from '../lib/date';
import { countsForRecords, workingSets } from './records';

/** 위에서부터 처음 맞는 것. "레그레이즈"는 하체가 아니고 "덤벨 인클라인 컬"은 가슴이 아니다 */
const RULES: [RegExp, string | null][] = [
  [/레그\s*레이즈|니\s*레이즈|크런치|플랭크|싯업|윗몸|복근|롤아웃|코어|러시안|브이업|v업|데드\s*버그|토투바|할로우|우드찹|팔로프/, '복근'],
  [/리스트|전완|악력|그리퍼|파머|데드\s*행/, '전완'],
  [/스쿼트|런지|레그|데드|힙|카프|스텝\s*업|글루트|불가리안|굿모닝|어브덕션|어덕션|스윙|클린|스내치|스러스터|쓰러스터|박스\s*점프|점프|하체|햄스트링/, '하체'],
  [/트라이셉|삼두|푸[시쉬]\s*다운|킥백|스컬|오버헤드\s*익스텐션|라잉.*익스텐션/, '삼두'],
  [/컬|이두/, '이두'],
  [/숄더|어깨|오버헤드|밀리터리|ohp|래터럴|레터럴|사레레|사이드|프론트\s*레이즈|리어|리버스\s*(?:펙덱|플라이)|페이스\s*풀|아놀드|업라이트|푸[시쉬]\s*프레스/, '어깨'],
  [/(?<![스슬])로우|풀업|턱걸이|친업|랫|풀\s*다운|풀오버|슈러그|등|백\s*익스텐션/, '등'],
  [/벤치|체스트|플라이|딥스|푸[시쉬]\s*업|팔굽|가슴|크로스오버|펙덱|인클라인|디클라인/, '가슴'],
];

/** 주로 쓰는 부위. 적어 두지 않았으면 이름으로 어림하고, 모르면 빈 배열 */
export function musclesOf(ex: Pick<Exercise, 'name' | 'type' | 'primaryMuscles'>): string[] {
  if (ex.type === 'cardio') return [];
  if (ex.primaryMuscles.length) return ex.primaryMuscles;
  const name = ex.name.toLowerCase();
  const hit = RULES.find(([re]) => re.test(name))?.[1];
  return hit ? [hit] : [];
}

/** 최근 4주의 부위별 주간 본 세트 수(평균, 반올림). 0은 뺀다 */
export function weeklySets(exercises: Exercise[], entries: Entry[], today: ISODate): Record<string, number> {
  const from = addDays(today, -28);
  const recent = entries.filter((e) => countsForRecords(e) && compareISO(e.date, from) > 0 && compareISO(e.date, today) <= 0);
  const sum: Record<string, number> = {};
  for (const ex of exercises) {
    const n = recent.reduce((t, e) => t + workingSets(e, ex.id).length, 0);
    for (const m of n ? musclesOf(ex) : []) sum[m] = (sum[m] ?? 0) + n;
  }
  return Object.fromEntries(Object.entries(sum).map(([m, n]) => [m, Math.round(n / 4)] as const).filter(([, n]) => n > 0));
}
