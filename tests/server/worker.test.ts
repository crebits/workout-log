import { handle, type Env } from '../../server/src/index';
import { modelsFrom } from '../../server/src/models';
import type { ParseRequest, ParseResponse } from '../../src/ai/contract';

const KEY = 'k'.repeat(43);
const APP = 'https://crebits.github.io';
const body: ParseRequest = {
  v: 1, text: '벤치 60에 8회', here: 1, exercises: [{ n: 1, name: '벤치프레스', type: 'weight', unit: 'reps' }], sessions: [{ n: 1, kind: 'general', rounds: null, exercises: [1] }],
};
const answer: ParseResponse = { v: 1, items: [{ said: '벤치', exercise: 1, candidates: [], session: null, weightDeltaKg: null, bouts: [{ weightKg: 60, counts: [8], unit: 'reps', distanceKm: null, sets: null }] }], sessions: [], unknown: [] };
const A = '@cf/google/gemma-4-26b-a4b-it'; const B = '@cf/zai-org/glm-4.7-flash';
const server = (answers: unknown[] = [{ response: answer }], p: Partial<Env> = {}) => {
  const called: string[] = [];
  const env: Env = {
    ACCESS_KEY: KEY, PARSE_MODELS: `workers-ai:${A}, workers-ai:${B}`,
    AI: { run: async (model) => { const a = answers[called.length]; called.push(model); if (a instanceof Error) throw a; return a; } }, ...p,
  };
  return { env, called };
};
interface Ask { path?: string; method?: string; key?: string | null; origin?: string | null; raw?: string }
const req = ({ path = '/v1/parse', method = 'POST', key = KEY, origin = APP, raw = JSON.stringify(body) }: Ask = {}) =>
  new Request(`https://x.workers.dev${path}`, { method, headers: { ...(key ? { Authorization: `Bearer ${key}` } : {}), ...(origin ? { Origin: origin } : {}) }, ...(method === 'POST' ? { body: raw } : {}) });
beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.restoreAllMocks(); });

test('해석한 답을 돌려준다', async () => {
  const { env, called } = server();
  const r = await handle(req(), env);
  expect(r.status).toBe(200);
  expect(await r.json()).toEqual(answer);
  expect(r.headers.get('Access-Control-Allow-Origin')).toBe(APP);
  expect(called).toEqual([A]);
});

test.each<[string, Ask, Partial<Env>, number, string]>([
  ['키 없음', { key: null }, {}, 401, 'key'],
  ['틀린 키', { key: `${KEY}x` }, {}, 401, 'key'],
  ['서버에 키가 없음', {}, { ACCESS_KEY: undefined }, 500, 'config'],
  ['서버의 키가 빈 값', { key: null }, { ACCESS_KEY: '' }, 500, 'config'],
  ['서버의 키가 짧음', { key: 'abc' }, { ACCESS_KEY: 'abc' }, 500, 'config'],
  ['다른 사이트', { origin: 'https://evil.example' }, {}, 403, 'origin'],
  ['JSON이 아님', { raw: '벤치' }, {}, 400, 'request'],
  ['모양이 다름', { raw: '{"v":1}' }, {}, 400, 'request'],
  ['너무 긴 문장', { raw: JSON.stringify({ ...body, text: '가'.repeat(2001) }) }, {}, 400, 'request'],
  ['너무 큰 요청', { raw: JSON.stringify({ ...body, text: 'a'.repeat(65 * 1024) }) }, {}, 413, 'size'],
  ['없는 주소', { path: '/' }, {}, 404, 'path'],
  ['없는 모델', {}, { PARSE_MODELS: 'workers-ai:@cf/none' }, 500, 'config'],
])('AI를 부르지 않는다: %s', async (_, ask, p, status, error) => {
  const { env, called } = server(undefined, p);
  const r = await handle(req(ask), env);
  expect([r.status, await r.json(), called]).toEqual([status, { error }, []]);
});

test('연결 확인과 사전 요청', async () => {
  const { env, called } = server();
  const ok = await handle(req({ path: '/v1/check', method: 'GET' }), env);
  expect([ok.status, await ok.json()]).toEqual([200, { ok: true }]);
  expect((await handle(req({ path: '/v1/check', method: 'GET', key: 'no' }), env)).status).toBe(401);
  const pre = await handle(req({ method: 'OPTIONS', key: null, origin: 'http://localhost:5173' }), env);
  expect(pre.status).toBe(204);
  expect(pre.headers.get('Access-Control-Allow-Origin')).toBe('http://localhost:5173');
  expect(pre.headers.get('Access-Control-Allow-Headers')).toMatch(/authorization/i);
  expect(called).toEqual([]);
});

test.each<[string, unknown]>([['오류', new Error('5007: No such model')], ['JSON이 아닌 답', { response: '모르겠어요' }], ['형식이 어긋난 답', { response: { items: [{ said: 1 }] } }]])('다음 모델로 넘긴다: %s', async (_, first) => {
  const { env, called } = server([first, { response: answer }]);
  expect(await (await handle(req(), env)).json()).toEqual(answer);
  expect(called).toEqual([A, B]);
});
test('모두 안 되면 502, 한도를 넘으면 바로 429', async () => {
  const bad = server([new Error('x'), new Error('y')]);
  expect((await handle(req(), bad.env)).status).toBe(502);
  const over = server([new Error('3036: daily free allocation')]);
  const r = await handle(req(), over.env);
  expect([r.status, await r.json(), over.called]).toEqual([429, { error: 'limit' }, [A]]);
});

test('로그에 말한 문장이나 키를 남기지 않는다', async () => {
  const { env } = server([{ response: '벤치 60에 8회라고 하셨네요' }, { response: answer }]);
  await handle(req(), env);
  const logged = JSON.stringify(vi.mocked(console.log).mock.calls);
  expect(logged).toContain('format');
  expect(logged).not.toMatch(/벤치|kkk/);
});

test('모델 목록은 설정 순서대로 읽는다', () => {
  expect(modelsFrom(`workers-ai:${B},workers-ai:${A}`).map((m) => m.id)).toEqual([B, A]);
  expect(() => modelsFrom('gemini:x')).toThrow();
  expect(() => modelsFrom('')).toThrow();
});

describe('모델이 하나일 때', () => {
  const only = { PARSE_MODELS: `workers-ai:${A}` };
  test('실패하면 한 번만 다시 부른다', async () => {
    const good = server([new Error('x'), { response: answer }], only);
    expect((await handle(req(), good.env)).status).toBe(200);
    const bad = server([new Error('x'), new Error('y'), { response: answer }], only);
    expect((await handle(req(), bad.env)).status).toBe(502);
    expect(bad.called).toEqual([A, A]);
  });
  test('2.5초 안에 답이 없으면 하나 더 불러 먼저 온 답을 쓴다', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const env = server(undefined, { ...only, AI: { run: () => (++n === 1 ? new Promise(() => {}) : Promise.resolve({ response: answer })) } }).env;
      const r = handle(req(), env);
      await vi.waitFor(() => expect(n).toBe(1));
      await vi.advanceTimersByTimeAsync(2400); expect(n).toBe(1);
      await vi.advanceTimersByTimeAsync(200);
      expect((await r).status).toBe(200);
    } finally { vi.useRealTimers(); }
  });
  test('더 부른 것이 한도에 걸려도 먼저 부른 답을 기다린다', async () => {
    vi.useFakeTimers();
    try {
      let n = 0;
      const env = server(undefined, { ...only, AI: { run: () => (++n === 1 ? new Promise((ok) => { setTimeout(() => ok({ response: answer }), 6000); }) : Promise.reject(new Error('3036: daily free allocation'))) } }).env;
      const r = handle(req(), env);
      await vi.waitFor(() => expect(n).toBe(1));
      await vi.advanceTimersByTimeAsync(6100);
      expect((await r).status).toBe(200);
    } finally { vi.useRealTimers(); }
  });
});
