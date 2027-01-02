/** 버릴 시험: 오늘 운동표를 보고 한 말을 무료 AI가 "말한 곳만" 고치는지 본다. tsx eval/talk.ts --model gemma --runs 2 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { getPlatformProxy } from 'wrangler';
import { complete, type AiRunner } from '../src/model';
import { MODELS } from '../src/models';

type Set = { kg?: number; reps: number };
type Item = { id: string; part: string; name: string; sets?: Set[]; minutes?: number; rounds?: number; extra?: number };
const s = (kg: number | undefined, reps: number, n: number): Set[] => Array.from({ length: n }, () => ({ ...(kg ? { kg } : {}), reps }));
const PLAN: Item[] = [
  { id: 'a', part: '스트렝스', name: '백스쿼트', sets: s(80, 5, 5) },
  { id: 'b', part: '슈퍼세트', name: '벤치프레스', sets: s(60, 10, 3) },
  { id: 'c', part: '슈퍼세트', name: '바벨로우', sets: s(50, 10, 3) },
  { id: 'd', part: '고립', name: '사이드 레터럴 레이즈', sets: s(8, 15, 3) },
  { id: 'e', part: '메트콘', name: 'A2 메트콘(파이크 푸쉬업 8, 체스트투링 풀업 3~5, 교대 리버스 런지 12, 카프레이즈 20)', minutes: 12 },
];
const num = { type: 'number' }; const str = { type: 'string' };
const SCHEMA = {
  type: 'object', required: ['changes', 'metcon', 'remember', 'question'], properties: {
    changes: { type: 'array', items: { type: 'object', required: ['id', 'op', 'name', 'sets'], properties: {
      id: { type: 'string', enum: ['a', 'b', 'c', 'd', 'new'] }, op: { type: 'string', enum: ['sets', 'remove', 'replace', 'add'] }, name: str,
      sets: { type: 'array', items: { type: 'object', required: ['kg', 'reps'], properties: { kg: num, reps: num } } } } } },
    metcon: { type: 'object', required: ['op', 'minutes', 'rounds', 'extra'], properties: { op: { type: 'string', enum: ['same', 'change', 'remove'] }, minutes: num, rounds: num, extra: num } },
    remember: { type: 'array', items: str }, question: str } };
const text = (p: Item[]) => p.map((i) => `${i.id}. [${i.part}] ${i.name}: ${i.sets ? i.sets.map((x, n) => `${n + 1}세트 ${x.kg ? `${x.kg}kg×` : ''}${x.reps}회`).join(', ') : `${i.minutes}분 AMRAP, 라운드 ${i.rounds ?? '미기록'}`}`).join('\n');
const system = (when: 'before' | 'after') => `너는 운동 앱이다. 아래 오늘 운동표를 ${when === 'before' ? '운동하기 전에' : '운동을 마친 뒤에'} 사용자가 보고 말한다. 말에 맞게 고칠 것만 JSON으로 답한다.
- changes: 사용자가 다르다고 한 운동만 적는다. 말하지 않은 운동은 절대 적지 않는다. 그대로라는 말이면 빈 배열.
  - id: 표의 글자. 표에 없던 운동을 더 했으면 new. name: 운동 이름.
  - sets: 같은 운동의 무게·횟수·세트 수가 달라진 것. 그 운동의 세트를 처음부터 끝까지 모두 적는다. 말하지 않은 무게와 횟수는 표의 값을 그대로 옮긴다. 세트 수가 줄거나 늘면 그만큼 적는다.
  - remove: ${when === 'before' ? '오늘 안 하겠다는 운동' : '안 했다는 운동'}. sets는 빈 배열.
  - replace: 표의 운동 대신 이름이 다른 운동을 하는 것. 사용자가 바꾼다고 말했을 때만. 무게를 모르면 kg는 0. 바꿔 달라면서 운동을 정하지 않았으면 불편한 곳에 부담이 적은 운동을 네가 고른다.
  - add: 표에 없던 운동을 더 한 것.
  - kg는 늘 적는다. 맨몸이면 0.
- metcon: 메트콘이 달라졌을 때만 op를 change나 remove로 하고, 말하지 않은 숫자는 0. 달라지지 않았거나 라운드 수를 모른다고 하면 same.
- "마지막 세트"는 표의 마지막 세트, "개"는 횟수, "키로"는 kg다. "5키로 올려"처럼 더하거나 빼는 말은 계산해서 적는다.
- 음성 인식이라 운동 이름이 틀리게 들릴 수 있다. 소리가 비슷한 표의 운동으로 이해한다.
- remember: 다음 운동 때도 알아야 할 몸 상태나 이유만 짧게. 횟수나 무게 기록은 적지 않는다. 없으면 빈 배열.
- 아프거나 불편했다고만 하고 바꿔 달라거나 못 했다고 하지 않았으면 운동은 고치지 않고 remember에만 적는다. 시간이 없다는 것은 적지 않는다.
- question: 어느 운동인지, 얼마나 바꿀지 말하지 않아서 고칠 수 없을 때는 짐작하지 말고 짧게 묻는다. 그때 changes는 비운다. 기억이 안 난다는 말에는 묻지 않는다. 그 밖에는 빈 문자열.
오늘 운동표:
${text(PLAN)}`;

type Want = Record<string, string | RegExp>;
type Case = [when: 'before' | 'after', said: string, want: Want, more?: { remember?: boolean; ask?: boolean }];
/** 값: '60x10,60x8' 세트, '-' 뺌, 정규식은 바뀐 이름, 'r5' 라운드. '+'는 더한 운동 */
const CASES: Case[] = [
  ['before', '응 맞아 그대로 할게', {}],
  ['before', '오늘 무릎이 안 좋아서 스쿼트는 빼고 싶어', { a: '-' }, { remember: true }],
  ['before', '무릎이 아픈데 스쿼트 말고 다른 걸로 바꿔줘', { a: /^(?!.*(백스쿼트|런지|점프)).+/ }, { remember: true }],
  ['before', '벤치 5키로만 올려줘', { b: '65x10,65x10,65x10' }],
  ['before', '바벨로우 대신 시티드 로우로 할게', { c: /시티드\s*로우/ }],
  ['before', '시간이 없어서 고립은 오늘 안 할래', { d: '-' }, { remember: false }],
  ['before', '메트콘 10분으로 줄여줘', { e: 'm10' }],
  ['before', '스쿼트 세 세트만 할게', { a: '80x5,80x5,80x5' }],
  ['before', '벤치는 62.5로 하고 레터럴은 10키로로 12개씩', { b: '62.5x10,62.5x10,62.5x10', d: '10x12,10x12,10x12' }],
  ['before', '무게 좀 낮춰줘', {}, { ask: true }],
  ['after', '루틴대로 다 했어', {}],
  ['after', '벤치는 마지막 세트 8개만 했고 메트콘은 5라운드', { b: '60x10,60x10,60x8', e: 'r5' }],
  ['after', '스쿼트 마지막 두 세트는 75로 내렸어', { a: '80x5,80x5,80x5,75x5,75x5' }],
  ['after', '100스커트 마지막 세트 네 개밖에 못했어', { a: '80x5,80x5,80x5,80x5,80x4' }],
  ['after', '메트콘 6라운드 하고 파이크 푸쉬업 8개 더 했어', { e: 'r6+8' }],
  ['after', '레터럴 레이즈는 안 했어', { d: '-' }],
  ['after', '로우 55키로로 했어 나머지는 똑같아', { c: '55x10,55x10,55x10' }],
  ['after', '벤치 60에 10개 9개 7개 했어', { b: '60x10,60x9,60x7' }],
  ['after', '끝나고 바벨컬 20키로 12개 3세트 더 했어', { '+': '20x12,20x12,20x12' }],
  ['after', '스쿼트 한 세트 더 해서 여섯 세트 했어', { a: '80x5,80x5,80x5,80x5,80x5,80x5' }],
  ['after', '벤치할 때 오른쪽 어깨가 좀 찝혔어. 횟수는 다 채웠어', {}, { remember: true }],
  ['after', '배치 프레스 두 번째 세트 9개 나머지는 루틴대로', { b: '60x10,60x9,60x10' }],
  ['after', '메트콘은 몇 라운드 했는지 기억 안 나', {}],
  ['after', '마지막 세트 못 채웠어', {}, { ask: true }],
];
/** 지시문을 고친 뒤에 더한 처음 보는 문장 */
const FRESH: Case[] = [
  ['before', '허리가 뻐근해서 로우는 안 할래', { c: '-' }, { remember: true }],
  ['before', '오늘 컨디션 좋으니까 스쿼트 85로 가자', { a: '85x5,85x5,85x5,85x5,85x5' }],
  ['before', '레터럴 레이즈 말고 페이스풀 15키로 15개 3세트', { d: /페이스\s*풀/ }],
  ['before', '메트콘 빼고 나머지만 할게', { e: '-' }],
  ['before', '벤치랑 로우 둘 다 두 세트씩만', { b: '60x10,60x10', c: '50x10,50x10' }],
  ['before', '좋아', {}],
  ['after', '벤치 첫 세트는 60에 10개 하고 나머지 두 세트는 55로 10개씩 했어', { b: '60x10,55x10,55x10' }],
  ['after', '스쿼트 80 아니고 82.5로 했고 메트콘은 못 했어', { a: '82.5x5,82.5x5,82.5x5,82.5x5,82.5x5', e: '-' }],
  ['after', '바벨 노우 마지막에 12개 했어', { c: '50x10,50x10,50x12' }],
  ['after', '레터럴 마지막 세트는 열 개', { d: '8x15,8x15,8x10' }],
  ['after', '메트콘 4라운드 반', { e: /^r4/ }],
  ['after', '다 했는데 손목이 좀 시큰거려', {}, { remember: true }],
];

interface Change { op: string; id?: string; name?: string; sets?: Set[]; minutes?: number; rounds?: number; extra?: number }
const setText = (x?: Set[]) => (x ?? []).map((v) => `${v.kg ? `${v.kg}x` : ''}${v.reps}`).join(',');
function grade(c: Case, json: unknown): string[] {
  const r = json as { changes?: Change[]; metcon?: Change; remember?: string[]; question?: string }; const bad: string[] = [];
  const want = c[2]; const seen = new Map<string, Change[]>();
  for (const x of [...(r.changes ?? []), ...(r.metcon && r.metcon.op !== 'same' ? [{ ...r.metcon, id: 'e', op: r.metcon.op === 'remove' ? 'remove' : 'metcon' }] : [])]) {
    const k = x.op === 'add' ? '+' : x.id ?? '?'; const was = PLAN.find((p) => p.id === k);
    if ((x.op === 'sets' || (x.op === 'replace' && x.name === was?.name)) && was?.sets && setText(x.sets) === setText(was.sets)) continue; // 바뀐 것이 없으면 해가 없다
    if (x.op === 'metcon' && !x.rounds && !x.extra && (!x.minutes || x.minutes === was?.minutes)) continue;
    seen.set(k, [...(seen.get(k) ?? []), x]);
  }
  for (const k of seen.keys()) if (!(k in want)) bad.push(`말하지 않은 ${k}를 바꿈`);
  for (const [k, w] of Object.entries(want)) {
    const x = seen.get(k)?.[0]; if (!x) { bad.push(`${k}를 안 바꿈`); continue; }
    if (seen.get(k)!.length > 1) bad.push(`${k}를 두 번 바꿈`);
    const got = x.op === 'remove' ? '-' : x.op === 'metcon' ? (x.rounds ? `r${x.rounds}${x.extra ? `+${x.extra}` : ''}` : `m${x.minutes}`) : setText(x.sets);
    if (w instanceof RegExp ? !(k === 'e' ? w.test(got) : x.op === 'replace' && w.test(x.name ?? '')) : got !== w) bad.push(`${k}: ${x.name ?? ''} ${got} (정답 ${w})`);
  }
  const ask = !!r.question?.trim(); if (ask !== !!c[3]?.ask) bad.push(ask ? '쓸데없이 물음' : '묻지 않음');
  const mem = (r.remember ?? []).length > 0; if (c[3]?.remember !== undefined && mem !== c[3].remember) bad.push(mem ? '필요 없는 것을 기억함' : '기억하지 않음');
  return bad;
}

const { values } = parseArgs({ options: { model: { type: 'string', default: 'gemma' }, runs: { type: 'string', default: '1' } } });
const spec = MODELS[values.model!]!;
const proxy = await getPlatformProxy<{ AI: AiRunner }>({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname });
try {
  const jobs = Array.from({ length: Number(values.runs) }, () => [...CASES, ...FRESH]).flat(); const out: { ok: boolean; line: string; ms: number; tok: number[] }[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < jobs.length) {
      const i = next++; const c = jobs[i]!;
      try {
        const a = await complete(proxy.env.AI, { ...spec, maxTokens: 1200 }, { system: system(c[0]), user: c[1] }, SCHEMA, 30_000);
        const bad = grade(c, a.json); out[i] = { ok: !bad.length, ms: a.ms, tok: [a.usage?.input ?? 0, a.usage?.output ?? 0], line: `${bad.length ? '✗' : '✓'} [${c[0]}] ${c[1]}${bad.length ? `\n    ${bad.join(' / ')}` : ''}\n    ${JSON.stringify(a.json)}` };
      } catch (e) { out[i] = { ok: false, ms: 0, tok: [0, 0], line: `✗ [${c[0]}] ${c[1]}\n    ${e}` }; }
    }
  }));
  const ms = out.filter((o) => o.ms).map((o) => o.ms).sort((a, b) => a - b); const sum = (k: number) => out.reduce((n, o) => n + o.tok[k]!, 0);
  const head = `${values.model}: 통과 ${out.filter((o) => o.ok).length}/${out.length}, 시간 중간 ${ms[ms.length >> 1]}ms 최대 ${ms.at(-1)}ms, 토큰 ${sum(0)}/${sum(1)}`;
  mkdirSync(new URL('./results/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`./results/talk-${values.model}.md`, import.meta.url), `${head}\n${out.map((o) => o.line).join('\n')}`);
  const fresh = out.filter((_, i) => i % (CASES.length + FRESH.length) >= CASES.length); console.log(`${head}, 처음 보는 문장 ${fresh.filter((o) => o.ok).length}/${fresh.length}`); console.log(out.filter((o) => !o.ok).map((o) => o.line).join('\n'));
} finally { await proxy.dispose(); }
