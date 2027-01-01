import { handle, Inbox, type Env } from '../../server/src/index';

const KEY = 'k'.repeat(43); const MCP = 'm'.repeat(43);
const DAY = 86_400_000;
const NEW = '2026-07-28';
function setup(p: Partial<Env> = {}) {
  const map = new Map<string, unknown>(); let alarm: number | null = null;
  const storage = {
    list: async () => new Map([...map].sort(([a], [b]) => (a < b ? -1 : 1))), put: async (k: string, v: unknown) => { map.set(k, v); },
    delete: async (k: string[]) => { k.forEach((x) => map.delete(x)); return k.length; }, getAlarm: async () => alarm, setAlarm: async (t: number) => { alarm = t; },
  };
  const box = new Inbox({ storage });
  const env: Env = { ACCESS_KEY: KEY, MCP_KEY: MCP, PARSE_MODELS: 'workers-ai:@cf/google/gemma-4-26b-a4b-it', AI: { run: async () => { throw new Error('부르면 안 된다'); } },
    INBOX: { idFromName: (n) => n, get: () => ({ fetch: (u, i) => box.fetch(new Request(u, i)) }) }, ...p };
  return { env, map, box, alarm: () => alarm };
}
const send = (env: Env, body: unknown, { key = MCP, headers = {}, method = 'POST' }: { key?: string; headers?: Record<string, string>; method?: string } = {}) =>
  handle(new Request('https://x.workers.dev/mcp', { method, headers: { Authorization: `Bearer ${key}`, ...headers }, ...(method === 'POST' ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}) }), env);
const rpc = (method: string, params: object = {}) => ({ jsonrpc: '2.0', id: 7, method, params });
const args = { date: '2026-12-31', exercises: [{ name: '벤치프레스', sets: [{ weight_kg: 60, reps: 8 }] }] };
const log = (a: object = args) => rpc('tools/call', { name: 'log_workout', arguments: a });
const app = async (env: Env, path: string, body?: object, key = KEY) => {
  const r = await handle(new Request(`https://x.workers.dev${path}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${key}`, Origin: 'https://crebits.github.io' }, ...(body ? { body: JSON.stringify(body) } : {}) }), env);
  return { status: r.status, body: await r.json() as { items: { id: string; log: unknown }[] } };
};
const result = async (r: Response) => (await r.json() as { result: { content: { text: string }[]; isError?: boolean } }).result;
beforeEach(() => { vi.useFakeTimers({ now: new Date('2027-01-01T16:00:00Z'), toFake: ['Date'] }); }); // 서울은 1월 2일 새벽
afterEach(() => { vi.useRealTimers(); });

test('보낸 기록을 앱이 가져가고, 처리하면 지운다', async () => {
  const { env } = setup();
  const r = await result(await send(env, log()));
  expect(r.isError).toBe(false);
  expect(r.content[0].text).toMatch(/2026-12-31 \(목\).*벤치프레스/s);
  expect(r.content[0].text).toMatch(/확인/);
  const { body: { items } } = await app(env, '/v1/inbox');
  expect(items).toEqual([{ id: expect.any(String), at: Date.now(), log: { ...args, memo: '', exercises: [{ ...args.exercises[0], section: 'general' }] } }]);
  await app(env, '/v1/inbox/done', { ids: [items[0].id] });
  expect((await app(env, '/v1/inbox')).body.items).toEqual([]);
});
test('날짜를 말하지 않으면 서울의 오늘이다', async () => {
  const { env } = setup();
  await send(env, log({ exercises: args.exercises }));
  expect((await app(env, '/v1/inbox')).body.items[0].log).toMatchObject({ date: '2027-01-02' });
});
test('같은 기록을 다시 보내면 하나만 두고, 50건이 차면 받지 않는다', async () => {
  const { env, map } = setup();
  await send(env, log());
  expect((await result(await send(env, log()))).content[0].text).toMatch(/이미/);
  expect(map.size).toBe(1);
  for (let i = 1; i < 50; i++) await send(env, log({ ...args, memo: `${i}` }));
  expect(await result(await send(env, log({ ...args, memo: '더' })))).toMatchObject({ isError: true });
  expect(map.size).toBe(50);
});
test('30일이 지나면 지운다', async () => {
  const { env, map, box, alarm } = setup();
  await send(env, log());
  const first = Date.now() + 30 * DAY;
  expect(alarm()).toBe(first);
  vi.setSystemTime(Date.now() + DAY);
  await send(env, log({ ...args, memo: '다음 날' }));
  expect(alarm()).toBe(first);
  vi.setSystemTime(first);
  await box.alarm();
  expect(map.size).toBe(1);
  expect(alarm()).toBe(first + DAY);
});
test('값이 틀리면 저장하지 않고 고칠 곳을 알려준다', async () => {
  const { env, map } = setup();
  const r = await result(await send(env, log({ exercises: [] })));
  expect(r).toMatchObject({ isError: true });
  expect(r.content[0].text).toMatch(/exercises/);
  expect(map.size).toBe(0);
});
test('저장소가 안 되면 다시 해 달라고 한다', async () => {
  const { env } = setup({ INBOX: { idFromName: (n) => n, get: () => ({ fetch: async () => { throw new Error('한도'); } }) } });
  expect(await result(await send(env, log()))).toMatchObject({ isError: true });
  expect((await app(env, '/v1/inbox')).status).toBe(502);
});
test('키마다 할 수 있는 일이 다르다', async () => {
  const { env, map } = setup();
  expect((await send(env, log(), { key: KEY })).status).toBe(401);
  expect((await app(env, '/v1/inbox', undefined, MCP)).status).toBe(401);
  expect((await app(env, '/v1/inbox/done', { ids: ['a'] }, MCP)).status).toBe(401);
  expect((await app(env, '/v1/inbox/done', { ids: 'a' })).status).toBe(400);
  expect((await send(env, log(), { headers: { Origin: 'https://evil.example' } })).status).toBe(403);
  expect((await send(setup({ MCP_KEY: undefined }).env, log())).status).toBe(500);
  expect((await send(setup({ MCP_KEY: KEY }).env, log(), { key: KEY })).status).toBe(500);
  expect(map.size).toBe(0);
});

test('이전 규격: initialize부터 도구 목록까지', async () => {
  const { env } = setup();
  const init = async (v: string) => (await (await send(env, rpc('initialize', { protocolVersion: v, capabilities: {}, clientInfo: { name: 'c', version: '1' } }))).json() as { id: number; result: object });
  expect(await init('2025-06-18')).toMatchObject({ jsonrpc: '2.0', id: 7, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'workout-log' } } });
  expect(await init('2099-01-01')).toMatchObject({ result: { protocolVersion: '2025-11-25' } });
  const note = await send(env, { jsonrpc: '2.0', method: 'notifications/initialized' });
  expect([note.status, await note.text()]).toEqual([202, '']);
  expect(await (await send(env, rpc('ping'))).json()).toEqual({ jsonrpc: '2.0', id: 7, result: {} });
  const { result: { tools } } = await (await send(env, rpc('tools/list'), { headers: { 'MCP-Protocol-Version': '2025-06-18' } })).json() as { result: { tools: { name: string; inputSchema: object }[] } };
  expect(tools.map((t) => t.name)).toEqual(['log_workout']);
  expect(tools[0].inputSchema).toMatchObject({ type: 'object', properties: { exercises: {}, metcons: {} } });
});
test('새 규격: 연결 절차 없이 요청마다 버전을 확인한다', async () => {
  const { env } = setup();
  const call = async (method: string, params: object, headers: Record<string, string> = {}, v = NEW) => {
    const r = await send(env, rpc(method, { ...params, _meta: { 'io.modelcontextprotocol/protocolVersion': v } }), { headers: { 'MCP-Protocol-Version': v, 'Mcp-Method': method, ...headers } });
    return [r.status, await r.json()];
  };
  expect(await call('server/discover', {})).toEqual([200, expect.objectContaining({ result: expect.objectContaining({ resultType: 'complete', supportedVersions: expect.arrayContaining([NEW]), capabilities: { tools: {} } }) })]);
  expect(await call('tools/call', log().params, { 'Mcp-Name': 'log_workout' })).toEqual([200, expect.objectContaining({ result: expect.objectContaining({ resultType: 'complete', isError: false }) })]);
  expect(await call('tools/list', {}, { 'MCP-Protocol-Version': '2025-11-25' })).toEqual([400, expect.objectContaining({ error: expect.objectContaining({ code: -32020 }) })]);
  expect(await call('tools/list', {}, { 'Mcp-Method': 'ping' })).toEqual([400, expect.objectContaining({ error: expect.objectContaining({ code: -32020 }) })]);
  expect(await call('tools/list', {}, {}, '2099-01-01')).toEqual([400, expect.objectContaining({ error: expect.objectContaining({ code: -32022, data: { supported: expect.arrayContaining([NEW]), requested: '2099-01-01' } }) })]);
  expect(await call('resources/list', {})).toEqual([404, expect.objectContaining({ error: expect.objectContaining({ code: -32601 }) })]);
});
test('잘못된 요청', async () => {
  const { env } = setup();
  const code = async (body: unknown) => { const r = await send(env, body); return [r.status, (await r.json() as { error: { code: number } }).error.code]; };
  expect(await code('{')).toEqual([400, -32700]);
  expect(await code([rpc('ping')])).toEqual([400, -32600]);
  expect(await code({ id: 1 })).toEqual([400, -32600]);
  expect(await code(rpc('tools/call', { name: '없음' }))).toEqual([200, -32602]);
  expect(await code(rpc('resources/list'))).toEqual([200, -32601]);
  expect((await send(env, '', { method: 'GET' })).status).toBe(405);
  expect((await send(env, '', { method: 'DELETE' })).status).toBe(405);
  expect((await send(env, 'a'.repeat(70_000))).status).toBe(413);
});
test('내용이 늦게 도착한 요청도 그 사이 온 같은 기록과 견준다', async () => {
  const { box, map } = setup();
  let arrive = () => {};
  const wait = new Promise<void>((r) => { arrive = r; });
  const body = { add: { date: '2026-12-31', memo: '', exercises: [] } };
  const slow = box.fetch({ method: 'POST', json: async () => { await wait; return body; } } as unknown as Request);
  await new Promise((r) => setTimeout(r, 5));
  await box.fetch(new Request('https://inbox/', { method: 'POST', body: JSON.stringify(body) }));
  arrive();
  expect(await (await slow).json()).toEqual({ added: 'same' });
  expect(map.size).toBe(1);
});
test('새 규격의 목록 답에는 얼마나 기억할지 적는다', async () => {
  const { env } = setup();
  for (const method of ['tools/list', 'server/discover']) {
    const r = await send(env, rpc(method, { _meta: { 'io.modelcontextprotocol/protocolVersion': NEW } }), { headers: { 'MCP-Protocol-Version': NEW, 'Mcp-Method': method } });
    expect(await r.json()).toMatchObject({ result: { ttlMs: expect.any(Number), cacheScope: 'private' } });
  }
});
test('메트콘을 운동 하나로 뭉쳐 보내면 metcons에 나눠 적으라고 돌려준다', async () => {
  const { env, map } = setup();
  for (const e of [{ name: '메트콘 (A1 12분 AMRAP)', sets: [{ duration_sec: 720 }] }, { name: '버피', section: 'metcon', sets: [{ reps: 10 }] }]) {
    const r = await result(await send(env, log({ exercises: [e] })));
    expect(r).toMatchObject({ isError: true });
    expect(r.content[0].text).toMatch(/metcons/);
  }
  expect(map.size).toBe(0);
  const r = await result(await send(env, log({ metcons: [{ name: 'A1', type: 'amrap', time_sec: 720, exercises: [{ name: '버피', reps: 8 }] }] })));
  expect(r.isError).toBe(false);
  expect(r.content[0].text).toMatch(/A1.*12분 AMRAP.*라운드 수 모름.*버피/s);
  expect(map.size).toBe(1);
});
