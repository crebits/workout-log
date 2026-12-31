import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { getPlatformProxy } from 'wrangler';
import { confirmReasons } from '../../src/ai/confirm';
import { checkParse, PARSE_SCHEMA } from '../../src/ai/contract';
import { buildRequest } from '../../src/ai/request';
import { toPlan } from '../../src/ai/toPlan';
import { interpret } from '../../src/workout/speech';
import { AiError, complete, type AiRunner, type Completion, type JsonMode, type ModelSpec } from '../src/model';
import { parsePrompt } from '../src/parsePrompt';
import { CASES } from './cases';
import { evalContext } from './fixtures';
import { expectedText, gradeAi, gradeRules, planText, summarize, type EvalCase, type RunRecord } from './grade';

/** json은 --probe로 모델마다 되는 방법을 찾아 정한다 */
const MODELS: Record<string, ModelSpec> = {
  glm: { id: '@cf/zai-org/glm-4.7-flash', json: 'schema', maxTokens: 4000 },
  gemma: { id: '@cf/google/gemma-4-26b-a4b-it', json: 'schema', maxTokens: 4000 },
  llama: { id: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', json: 'schema', maxTokens: 2000 },
};
const TIMEOUT_MS = 30_000;
const RESULTS = new URL('./results/', import.meta.url);

const idOf = (c: EvalCase) => `${c.text}|${c.touched?.join() ?? ''}`;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const percent = (n: number, of: number) => `${n}/${of} (${of ? Math.round((n / of) * 1000) / 10 : 0}%)`;

/** 잠깐 붐비는 것이면 두 번까지 다시 부른다 */
async function ask(ai: AiRunner, spec: ModelSpec, c: EvalCase): Promise<Completion> {
  const { request } = buildRequest(c.text, evalContext(c.touched));
  for (let tries = 0; ; tries++) {
    try { return await complete(ai, spec, parsePrompt(request), PARSE_SCHEMA, TIMEOUT_MS); } catch (e) {
      if (!(e instanceof AiError && e.kind === 'busy') || tries >= 2) throw e;
      await wait(5000);
    }
  }
}

function grade(c: EvalCase, done: Completion): Pick<RunRecord, 'verdict' | 'reasons' | 'got' | 'error'> {
  const ctx = evalContext(c.touched);
  const { request, refs } = buildRequest(c.text, ctx);
  const res = checkParse(done.json, request);
  if (!res) return { verdict: 'wrong', reasons: ['format'], error: '형식이 어긋난 답' };
  const ai = toPlan(res, refs, ctx);
  const reasons = confirmReasons(c.text, res, ai, ctx);
  return { verdict: gradeAi(c, ai.plan, reasons), reasons: reasons.map((r) => r.code), got: planText(ai.plan) };
}

function report(name: string, records: RunRecord[]): void {
  const s = summarize(records);
  console.log(`\n${name}: 정답 ${percent(s.correct, s.total)}, 모르게 틀림 ${percent(s.silent, s.total)}, 확인 없이 맞음 ${percent(s.auto, s.total)}, 응답 중간값 ${Math.round(s.medianMs)}ms`);
  for (const from of ['user', 'spec', 'free'] as const) {
    const part = records.filter((r) => r.from === from);
    if (part.length) console.log(`  ${from}: ${percent(part.filter((r) => r.verdict === 'correct').length, part.length)}`);
  }
  const used = records.flatMap((r) => (r.tokens ? [r.tokens] : []));
  if (used.length) console.log(`  토큰: 입력 ${used.reduce((n, t) => n + t.input, 0)}, 출력 ${used.reduce((n, t) => n + t.output, 0)}`);
  for (const r of records.filter((x) => x.verdict !== 'correct')) {
    const c = CASES.find((x) => idOf(x) === r.id);
    console.log(`\n${r.verdict === 'silent' ? '✗ 모르게 틀림' : '✗'} ${r.text.replace(/\n/g, ' ⏎ ')}\n  정답: ${c ? expectedText(c.expect) : '?'}\n  결과: ${r.error ?? (r.got || '(없음)')}${r.reasons.length ? `\n  확인: ${r.reasons.join(', ')}` : ''}`);
  }
}

function runRules(): void {
  const records = CASES.map((c): RunRecord => {
    const plan = interpret(c.text, evalContext(c.touched));
    return { model: 'rules', prompt: '', run: 1, id: idOf(c), text: c.text, from: c.from, verdict: gradeRules(c, plan), reasons: ['늘 확인'], ms: 0, got: `${planText(plan)}${plan.unknown.length ? ` (못 알아들은 말: ${plan.unknown.join(', ')})` : ''}` };
  });
  report('규칙 해석', records);
}

/** 문장 하나로 JSON을 받는 방법마다 되는지 본다 */
async function probe(ai: AiRunner, spec: ModelSpec): Promise<void> {
  for (const json of ['schema', 'openai-schema', 'prompt'] satisfies JsonMode[]) {
    try {
      const done = await ask(ai, { ...spec, json }, CASES[0]);
      const g = grade(CASES[0], done);
      console.log(`${json}: ${g.error ?? `${g.verdict}, ${g.got}`} (${done.ms}ms, ${JSON.stringify(done.usage ?? {})})`);
    } catch (e) { console.log(`${json}: ${e instanceof AiError ? `${e.kind} ${e.message}` : e}`); }
  }
}

async function runModel(ai: AiRunner, name: string, spec: ModelSpec, runs: number): Promise<void> {
  mkdirSync(RESULTS, { recursive: true });
  const file = new URL(`${name}.jsonl`, RESULTS);
  const { system } = parsePrompt(buildRequest('', evalContext()).request);
  const prompt = createHash('sha256').update(JSON.stringify([spec, system, PARSE_SCHEMA])).digest('hex').slice(0, 12);
  const ids = new Set(CASES.map(idOf));
  const records = (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as RunRecord) : [])
    .filter((r) => r.prompt === prompt && r.run <= runs && ids.has(r.id));
  const todo = Array.from({ length: runs }, (_, i) => CASES.map((c) => ({ c, run: i + 1 }))).flat()
    .filter(({ c, run }) => !records.some((r) => r.run === run && r.id === idOf(c)));
  if (records.length) console.log(`이미 한 ${records.length}개는 건너뜁니다.`);
  for (const [i, { c, run }] of todo.entries()) {
    const base = { model: name, prompt, run, id: idOf(c), text: c.text, from: c.from };
    let r: RunRecord;
    const start = Date.now();
    try {
      const done = await ask(ai, spec, c);
      r = { ...base, ms: done.ms, answer: done.json, ...(done.usage ? { tokens: done.usage } : {}), ...grade(c, done) };
    } catch (e) {
      if (!(e instanceof AiError)) throw e;
      // 모델 탓이 아닌 실패는 오답으로 남기지 않는다. 같은 명령으로 이어서 한다
      if (e.kind === 'limit') { console.log('\n오늘 무료 사용량을 다 썼어요. 오전 9시 이후 같은 명령으로 이어서 하세요.'); break; }
      if (e.kind === 'paid' || e.kind === 'gone' || e.kind === 'busy' || e.kind === 'other') { console.log(`\n멈춤(${e.kind}): ${e.message}`); break; }
      r = { ...base, ms: Date.now() - start, verdict: 'wrong', reasons: [e.kind], error: e.message };
    }
    appendFileSync(file, `${JSON.stringify(r)}\n`);
    records.push(r);
    process.stdout.write(`\r${i + 1}/${todo.length}`);
  }
  report(spec.id, records);
  const want = CASES.length * runs;
  console.log(records.length < want ? `\n아직 ${want - records.length}개가 남았습니다.` : `\n기준(규칙 해석과의 비교 제외): ${summarize(records).pass ? '통과' : '미달'}`);
}

const { values } = parseArgs({ options: { model: { type: 'string' }, runs: { type: 'string', default: '1' }, probe: { type: 'boolean', default: false } } });
const name = values.model ?? '';
const runs = Number(values.runs);
if (name === 'rules') runRules();
else if (!Object.hasOwn(MODELS, name) || !Number.isInteger(runs) || runs < 1) {
  console.error(`사용법: npm run eval -- --model rules|${Object.keys(MODELS).join('|')} [--runs 3] [--probe]`);
  process.exitCode = 1;
} else {
  const proxy = await getPlatformProxy<{ AI: AiRunner }>({ configPath: new URL('../wrangler.jsonc', import.meta.url).pathname });
  try {
    if (values.probe) await probe(proxy.env.AI, MODELS[name]); else await runModel(proxy.env.AI, name, MODELS[name], runs);
  } finally { await proxy.dispose(); }
}
