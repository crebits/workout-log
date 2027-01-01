import { DEFAULT_WISH, type SuggestRequest } from '../../src/ai/suggest';
import { handle } from '../../server/src/index';
import type { AiRunner } from '../../server/src/model';
import { suggestPrompt } from '../../server/src/suggestPrompt';

const KEY = 'k'.repeat(40);
const wish = { ...DEFAULT_WISH, workDays: 1, repeat: 1, also: [], avoid: '무릎이 아픔' };
const req: SuggestRequest = { v: 1, wish, exercises: [{ n: 1, name: '벤치프레스', type: 'weight', unit: 'reps', muscles: ['가슴'] }], recent: { 가슴: 8 } };
const good = { added: [], days: [{ name: '가슴', sessions: [{ kind: 'strength', rounds: 1, items: [{ ex: 1, sets: 4, min: 4, max: 6 }] }] }], reason: '이유' };
const ai = (...answers: unknown[]) => {
  const calls: Record<string, unknown>[] = [];
  const run: AiRunner['run'] = async (_m, input) => { calls.push(input); const a = answers.shift(); if (a instanceof Error) throw a; return { response: a }; };
  return { AI: { run }, calls };
};
const post = (a: { AI: AiRunner }, body: unknown) => handle(
  new Request('https://x.dev/v1/suggest', { method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) }),
  { AI: a.AI, ACCESS_KEY: KEY, PARSE_MODELS: 'workers-ai:@cf/google/gemma-4-26b-a4b-it' },
);

test('추천을 돌려주고 적은 내용은 로그에 남기지 않는다', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const r = await post(ai(good), req);
  expect(r.status).toBe(200);
  expect(await r.json()).toMatchObject({ v: 1, days: [{ name: '가슴' }], reason: '이유' });
  expect(log.mock.calls.flat().join()).toMatch(/"model":"suggest".*"ok"/);
  expect(log.mock.calls.flat().join()).not.toContain('무릎');
  log.mockRestore();
});

test('모양이 어긋나면 한 번만 더 부르고, 사용량을 다 썼으면 더 부르지 않는다', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  expect((await post(ai({ days: [] }, good), req)).status).toBe(200);
  const twice = ai({ days: [] }, { days: [] }, good);
  expect((await post(twice, req)).status).toBe(502);
  expect(twice.calls).toHaveLength(2);
  const empty = ai(new Error('3036: daily free allocation'), good);
  expect((await post(empty, req)).status).toBe(429);
  expect(empty.calls).toHaveLength(1);
  log.mockRestore();
});

test('잘못된 요청은 AI를 부르지 않는다', async () => {
  const a = ai(good);
  expect((await post(a, { ...req, wish: { ...wish, minutes: 1 } })).status).toBe(400);
  expect(a.calls).toHaveLength(0);
});

test('지시문: 바라는 점은 자료로만, 다시 받을 때는 앞선 답과 어긋난 점을 보낸다', () => {
  const first = suggestPrompt(req);
  expect(first.system).not.toContain('무릎');
  expect(JSON.parse(first.user)).toMatchObject({ avoid: '무릎이 아픔', workDays: 1, recent: { 가슴: 8 } });
  const again = suggestPrompt({ ...req, fix: { previous: { v: 1, ...good, days: [] }, problems: ['짧음'] } });
  expect(JSON.parse(again.user).problems).toEqual(['짧음']);
});

test('운동이 많아 요청이 커도 받는다', async () => {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const exercises = Array.from({ length: 300 }, (_, i) => ({ ...req.exercises[0], n: i + 1, name: '가'.repeat(60) }));
  expect((await post(ai(good), { ...req, exercises })).status).toBe(200);
  log.mockRestore();
});
