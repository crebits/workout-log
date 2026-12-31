import { AiFail, askParse, checkLink, cleanUrl, type AiLink } from '../../src/ai/client';
import type { ParseRequest } from '../../src/ai/contract';

const link: AiLink = { url: 'https://a.workers.dev', key: 'secret', auto: true };
const request: ParseRequest = { v: 1, text: '벤치', here: 1, exercises: [{ n: 1, name: '벤치프레스', type: 'weight', unit: 'reps' }], sessions: [{ n: 1, kind: 'general', rounds: null, exercises: [] }] };
const reply = (body: unknown, status = 200) => vi.fn(async (_url: string, _init: RequestInit) => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const kind = (p: Promise<unknown>) => p.then(() => 'ok', (e: AiFail) => e.kind);
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

test('문장을 보내고 확인된 답을 받는다', async () => {
  const f = reply({ v: 1, items: [], sessions: [], unknown: ['벤치'] }); vi.stubGlobal('fetch', f);
  expect(await askParse(link, request)).toEqual({ v: 1, items: [], sessions: [], unknown: ['벤치'] });
  const [url, init] = f.mock.calls[0];
  expect(url).toBe('https://a.workers.dev/v1/parse');
  expect(init).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer secret' }, redirect: 'error' });
  expect(JSON.parse(init.body as string)).toEqual(request);
});
test.each<[number, unknown, string]>([
  [401, { error: 'key' }, 'key'], [429, { error: 'limit' }, 'limit'], [502, { error: 'ai' }, 'offline'], [200, '<html>', 'offline'], [200, { items: [{ said: 1 }] }, 'offline'], [200, { items: [{ said: 'a', exercise: 9 }] }, 'offline'],
])('실패 구분: %i %j', async (status, body, want) => { vi.stubGlobal('fetch', reply(body, status)); expect(await kind(askParse(link, request))).toBe(want); });
test('인터넷이 안 되거나 12초가 지나면 offline', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  expect(await kind(askParse(link, request))).toBe('offline');
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)); })));
  const p = kind(askParse(link, request));
  await vi.advanceTimersByTimeAsync(12_000);
  expect(await p).toBe('offline');
});
test('취소하면 cancelled', async () => {
  vi.stubGlobal('fetch', vi.fn((_u: string, init: RequestInit) => new Promise((_, no) => { init.signal!.addEventListener('abort', () => no(init.signal!.reason)); })));
  const stop = new AbortController();
  const p = kind(askParse(link, request, stop.signal));
  stop.abort();
  expect(await p).toBe('cancelled');
});
test('연결 확인', async () => {
  const f = reply({ ok: true }); vi.stubGlobal('fetch', f);
  await checkLink(link);
  expect(f.mock.calls[0][0]).toBe('https://a.workers.dev/v1/check');
  vi.stubGlobal('fetch', reply('안녕'));
  expect(await kind(checkLink(link))).toBe('offline');
});
test.each<[string, string | null]>([
  [' https://a.workers.dev/ ', 'https://a.workers.dev'], ['a.workers.dev', 'https://a.workers.dev'], ['https://a.workers.dev/v1/parse', 'https://a.workers.dev'], ['http://localhost:8787', 'http://localhost:8787'],
  ['http://a.workers.dev', null], ['', null], ['주소', null], ['javascript:alert(1)', null],
])('주소 다듬기: %j', (raw, want) => expect(cleanUrl(raw)).toBe(want));
