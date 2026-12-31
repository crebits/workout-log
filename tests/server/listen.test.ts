import { handle, type Env } from '../../server/src/index';

const KEY = 'k'.repeat(43);
type Reply = string | Error | Promise<string>;
/** guided: 이름과 예문을 알려 준 답, plain: 알려 주지 않은 답 */
const ask = async (guided: Reply, plain: Reply, body: object = { v: 1, audio: 'QUJD', names: ['백스쿼트', '벤치프레스'] }) => {
  const inputs: Record<string, unknown>[] = [];
  const env: Env = { ACCESS_KEY: KEY, PARSE_MODELS: 'workers-ai:@cf/google/gemma-4-26b-a4b-it', AI: { run: async (_, input) => {
    inputs.push(input); const r = input.initial_prompt ? guided : plain;
    if (r instanceof Error) throw r;
    return { text: await r };
  } } };
  const r = await handle(new Request('https://x.workers.dev/v1/listen', { method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: JSON.stringify(body) }), env);
  return { status: r.status, json: await r.json(), inputs };
};
beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

test('이름을 알려 준 글을 쓰고, 두 번 들은 숫자가 같으면 확실하다', async () => {
  const r = await ask(' 백스쿼트 100에 5회 5세트.', '100스커트 100회 5회 5세트');
  expect(r.json).toEqual({ text: '백스쿼트 100에 5회 5세트.', sure: false });
  expect((await ask('백스쿼트 80에 15개', '백스커트 80에 15 스케일')).json).toEqual({ text: '백스쿼트 80에 15개', sure: true });
  const { initial_prompt, ...input } = r.inputs.find((i) => i.initial_prompt)!;
  expect(input).toEqual({ audio: 'QUJD', language: 'ko', task: 'transcribe', vad_filter: true });
  expect(initial_prompt).toMatch(/^벤치프레스, 백스쿼트\. /);
});
test.each<[string, Reply, Reply, object]>([
  ['숫자가 다름', '데드 80에 14세트', '데드 80에 10개 4세트', { text: '데드 80에 14세트', sure: false }],
  ['개수를 세트로 들음', '데드 120에 5세트. 130에 3세트.', '데드 120에 5개 130에 3개', { text: '데드 120에 5세트. 130에 3세트.', sure: false }],
  ['예문을 지어냄', '힙어덕션 43에 19개씩 7세트.', '플랭크 1분', { text: '플랭크 1분', sure: false }],
  ['한쪽만 됨', new Error('3040: busy'), '벤치 60', { text: '벤치 60', sure: false }],
  ['다른 한쪽만 됨', '벤치 60', new Error('3040: busy'), { text: '벤치 60', sure: false }],
  ['말소리 없음', '', '', { text: '', sure: true }],
])('%s', async (_, guided, plain, want) => expect((await ask(guided, plain)).json).toEqual(want));
test('예문에 쓴 운동이 등록돼 있으면 그대로 쓴다', async () => {
  expect((await ask('힙어덕션 40에 12회', '힙어덕션 40에 12회', { v: 1, audio: 'QUJD', names: ['힙어덕션'] })).json).toEqual({ text: '힙어덕션 40에 12회', sure: true });
});
test('한쪽이 늦으면 3초만 더 기다린다', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const r = ask('벤치 60에 8회', new Promise<string>(() => {}));
  await new Promise((r) => setTimeout(r, 50));
  await vi.advanceTimersByTimeAsync(3100);
  expect((await r).json).toEqual({ text: '벤치 60에 8회', sure: false });
});
test('사용량을 다 쓰면 알린다', async () => expect(await ask(new Error('3036: daily free allocation'), new Error('3036: daily free allocation'))).toMatchObject({ status: 429, json: { error: 'limit' } }));
test('둘 다 실패', async () => expect(await ask(new Error('x'), new Error('x'))).toMatchObject({ status: 502, json: { error: 'ai' } }));
test.each<[string, object, number]>([
  ['녹음 없음', { v: 1, audio: '', names: [] }, 400], ['base64가 아님', { v: 1, audio: '벤치', names: [] }, 400], ['이름이 글이 아님', { v: 1, audio: 'QUJD', names: [1] }, 400],
  ['너무 큼', { v: 1, audio: 'A'.repeat(2_100_000), names: [] }, 413],
])('AI를 부르지 않는다: %s', async (_, body, status) => expect(await ask('a', 'a', body)).toMatchObject({ status, inputs: [] }));
test('들은 말을 로그에 남기지 않는다', async () => {
  await ask('벤치 60', '벤치 60');
  expect(JSON.stringify(vi.mocked(console.log).mock.calls)).not.toMatch(/벤치|QUJD/);
});
