import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { getPlatformProxy } from 'wrangler';
import { cycleLength, dayMinutes, DEFAULT_WISH, intensities, isRounds, planSets, suggest, type SuggestExercise, type SuggestRequest, type Suggested, type Wish } from '../../src/ai/suggest';
import { musclesOf } from '../../src/workout/muscles';
import type { AiRunner } from '../src/model';
import { suggestOnce } from '../src/suggest';

const names: [string, SuggestExercise['type'], SuggestExercise['unit']?][] = [
  ['벤치프레스', 'weight'], ['인클라인 덤벨프레스', 'weight'], ['딥스', 'bodyweight'], ['케이블 플라이', 'weight'], ['백스쿼트', 'weight'], ['레그프레스', 'weight'],
  ['레그컬', 'weight'], ['불가리안 스플릿 스쿼트', 'weight'], ['컨벤셔널 데드리프트', 'weight'], ['루마니안 데드리프트', 'weight'], ['바벨로우', 'weight'], ['풀업', 'bodyweight'],
  ['랫풀다운', 'weight'], ['시티드 로우', 'weight'], ['오버헤드프레스', 'weight'], ['사이드 레터럴 레이즈', 'weight'], ['페이스풀', 'weight'], ['바벨컬', 'weight'],
  ['케이블 푸시다운', 'weight'], ['행잉 레그레이즈', 'bodyweight'], ['플랭크', 'bodyweight', 'seconds'], ['러닝', 'cardio'], ['로잉머신', 'cardio'], ['버피', 'bodyweight'], ['케틀벨 스윙', 'weight'],
];
const exercises: SuggestExercise[] = names.map(([name, type, unit = 'reps'], i) => ({ n: i + 1, name, type, unit, muscles: musclesOf({ name, type, primaryMuscles: [] }) }));
const w = (p: Partial<Wish>): Wish => ({ ...DEFAULT_WISH, ...p });
const CASES: [string, Wish, SuggestExercise[]?][] = [
  ['기본(스트렝스+전부, 3+1 두 번)', w({})],
  ['스트렝스만', w({ also: [] })],
  ['근비대만, 4+1', w({ goal: 'muscle', also: [], workDays: 4, repeat: 1, alternate: false, minutes: 75 })],
  ['다이어트만, 2+1 두 번 45분', w({ goal: 'fat', also: [], workDays: 2, minutes: 45, alternate: false })],
  ['운동능력만, 3+1', w({ goal: 'athletic', also: [], repeat: 1, alternate: false })],
  ['근비대+스트렝스, 허리 불편', w({ goal: 'muscle', also: ['strength'], avoid: '허리가 불편해서 데드리프트는 빼고 싶어요' })],
  ['다이어트+근비대, 운동 목록 6개', w({ goal: 'fat', also: ['muscle'], alternate: false, repeat: 1, minutes: 60 }), exercises.slice(0, 1).concat(exercises.slice(4, 5), exercises.slice(10, 11), exercises.slice(14, 15), exercises.slice(21, 23)).map((e, i) => ({ ...e, n: i + 1 }))],
  ['운동능력+스트렝스+다이어트, 90분', w({ goal: 'athletic', also: ['strength', 'fat'], minutes: 90 })],
];

const show = ({ res, problems }: Suggested, req: SuggestRequest): string => {
  const all = new Map([...req.exercises, ...res.added].map((e) => [e.n, e]));
  const level = intensities(req.wish);
  const days = res.days.map((d, i) => `${i + 1}. ${d.name} ${level[i] ?? ''} 약 ${dayMinutes(d, (n) => all.get(n)?.type)}분\n${d.sessions.map((s) => `   [${s.kind}${isRounds(s.kind) ? ` ${s.rounds}R` : ''}] ${s.items.map((x) => { const e = all.get(x.ex)!; return `${e.name}${x.ex > 1000 ? '(새)' : ''} ${isRounds(s.kind) ? '' : `${x.sets}x`}${x.min}~${x.max}${e.type === 'cardio' ? '분' : e.unit === 'seconds' ? '초' : ''}`; }).join(', ')}`).join('\n')}`);
  const sets = planSets(res.days, cycleLength(req.wish), (n) => { const e = all.get(n)!; return musclesOf({ ...e, primaryMuscles: e.muscles }); });
  return `${days.join('\n')}\n주간 세트: ${JSON.stringify(sets)}\n이유: ${res.reason}\n어긋난 점: ${problems.join(' / ') || '없음'}`;
};

const { values } = parseArgs({ options: { runs: { type: 'string', default: '1' }, only: { type: 'string' } } });
const proxy = await getPlatformProxy<{ AI: AiRunner }>({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname });
try {
  const jobs = Array.from({ length: Number(values.runs) }, () => CASES).flat().filter((_, i) => !values.only || String((i % CASES.length) + 1) === values.only);
  const out = await Promise.all(jobs.map(async ([title, wish, list = exercises]) => {
    const req: SuggestRequest = { v: 1, wish, exercises: list, recent: { 가슴: 9, 등: 10, 하체: 10, 어깨: 6 } };
    const ms: number[] = []; const tokens: string[] = []; let first: string[] = [];
    try {
      const got = await suggest(req, async (r) => {
        if (r.fix) first = r.fix.problems;
        const res = await suggestOnce(r, proxy.env.AI, (c) => { ms.push(c.ms); tokens.push(`${c.usage?.input ?? 0}/${c.usage?.output ?? 0}`); });
        if (typeof res === 'string') throw new Error(res);
        return res;
      });
      return { ok: !got.problems.length, text: `## ${title}\n${got.problems.length ? '✗' : '✓'} ${got.tries}번, ${ms.join('+')}ms, 입력/출력 ${tokens.join('+')}토큰\n첫 답의 어긋난 점: ${first.join(' / ') || '없음'}\n${show(got, req)}` };
    } catch (e) { return { ok: false, text: `## ${title}\n✗ ${e} (${ms.join('+')}ms)` }; }
  }));
  const dir = new URL('./results/', import.meta.url);
  mkdirSync(dir, { recursive: true });
  writeFileSync(new URL('suggest.md', dir), out.map((o) => o.text).join('\n\n'));
  console.log(out.map((o) => o.text.split('\n').slice(0, 3).concat(o.text.split('\n').slice(-1)).join('\n')).join('\n'));
  console.log(`통과 ${out.filter((o) => o.ok).length}/${out.length}`);
} finally { await proxy.dispose(); }
