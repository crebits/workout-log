import { checkParse, checkRequest, PARSE_SCHEMA, type ParseRequest, type ParseResponse } from '../../src/ai/contract';
import { checkListen, MAX_AUDIO } from '../../src/ai/listen';
import { checkSuggestRequest } from '../../src/ai/suggest';
import { addLog, clearInbox, Inbox, readInbox, type InboxSpace } from './inbox';
import { listen } from './listen';
import { mcp } from './mcp';
import { suggestOnce } from './suggest';
import { AiError, complete, type AiErrorKind, type AiRunner, type ModelSpec } from './model';
import { modelsFrom } from './models';
import { parsePrompt } from './parsePrompt';

export interface Env { AI: AiRunner; /** wrangler secret put ACCESS_KEY */ ACCESS_KEY?: string; PARSE_MODELS: string; /** Claude가 기록을 보낼 때 쓰는 키. 이 키로는 앱 기능을 쓸 수 없다 */ MCP_KEY?: string; INBOX?: InboxSpace }
export { Inbox };

const ORIGINS = ['https://crebits.github.io', 'http://localhost:5173', 'http://localhost:4173'];
const MCP_ORIGINS = ['https://claude.ai', 'https://claude.com'];
const PATHS = ['GET /v1/check', 'POST /v1/parse', 'POST /v1/listen', 'POST /v1/suggest', 'GET /v1/inbox', 'POST /v1/inbox/done'];
const MIN_KEY = 32;
const MAX_BYTES = 64 * 1024;
/** 운동 300개와 앞선 추천안까지 */
const MAX_SUGGEST_BYTES = 256 * 1024;
const MAX_LISTEN_BYTES = MAX_AUDIO + 8 * 1024;
/** 앱은 12초를 기다린다 */
const TOTAL_MS = 11_000;
/** 대개 2초 안에 오지만 가끔 10초까지 걸린다. 이만큼 기다려도 없으면 하나 더 부르고 먼저 온 답을 쓴다 */
const SLOW_MS = 2_500;

type Fail = 'key' | 'config' | 'origin' | 'request' | 'path' | 'size' | 'limit' | 'ai';
const STATUS: Record<Fail, number> = { key: 401, config: 500, origin: 403, request: 400, path: 404, size: 413, limit: 429, ai: 502 };

/** 글자 수나 앞부분이 맞는지가 걸린 시간으로 드러나지 않게 지문끼리 견준다 */
async function sameKey(a: string, b: string): Promise<boolean> {
  const hash = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([hash(a), hash(b)]);
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

/** 말한 문장은 남기지 않는다. 오류 글에도 답의 일부가 들어 있어 종류만 남긴다 */
const log = (model: string, ms: number, result: 'ok' | AiErrorKind) => console.log(JSON.stringify({ model, ms, result }));

/** 순서대로 부른다. 실패하거나 늦으면 다음 것을 부르고, 모델이 하나면 같은 모델을 한 번 더 부른다 */
function parse(req: ParseRequest, models: ModelSpec[], ai: AiRunner): Promise<ParseResponse | Fail> {
  const prompt = parsePrompt(req);
  const queue = models.length > 1 ? [...models] : [models[0], models[0]];
  const end = Date.now() + TOTAL_MS;
  return new Promise((resolve) => {
    let running = 0; let fail: Fail = 'ai'; let done = false;
    const finish = (r: ParseResponse | Fail) => { done = true; resolve(r); };
    const next = async (): Promise<void> => {
      const left = end - Date.now();
      const spec = left < 1000 ? undefined : queue.shift();
      if (!spec) { if (!running) finish(fail); return; }
      running++;
      const from = Date.now();
      const slow = setTimeout(() => { if (!done && queue.length) void next(); }, SLOW_MS);
      let res: ParseResponse | null = null; let kind: AiErrorKind = 'format';
      try { res = checkParse((await complete(ai, spec, prompt, PARSE_SCHEMA, left)).json, req); } catch (e) { kind = e instanceof AiError ? e.kind : 'other'; }
      clearTimeout(slow);
      running--;
      if (done) return;
      log(spec.id, Date.now() - from, res ? 'ok' : kind);
      if (res) return finish(res);
      if (kind === 'limit') { fail = 'limit'; queue.length = 0; } // 같은 계정이라 다른 모델도 안 된다
      return next();
    };
    void next();
  });
}

async function answer(req: Request, env: Env): Promise<object | Fail> {
  const at = `${req.method} ${new URL(req.url).pathname}`;
  if (!PATHS.includes(at)) return 'path';
  if (!env.ACCESS_KEY || env.ACCESS_KEY.length < MIN_KEY) return 'config';
  if (!(await sameKey(req.headers.get('Authorization') ?? '', `Bearer ${env.ACCESS_KEY}`))) return 'key';
  if (at === 'GET /v1/inbox') return env.INBOX ? readInbox(env.INBOX).catch((): Fail => 'ai') : 'config';
  let models: ModelSpec[];
  try { models = modelsFrom(env.PARSE_MODELS); } catch { return 'config'; }
  if (at === 'GET /v1/check') return { ok: true };

  const max = at === 'POST /v1/listen' ? MAX_LISTEN_BYTES : at === 'POST /v1/suggest' ? MAX_SUGGEST_BYTES : MAX_BYTES;
  if (Number(req.headers.get('Content-Length') ?? 0) > max) return 'size';
  const raw = await req.arrayBuffer();
  if (raw.byteLength > max) return 'size';
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return 'request'; }
  if (at === 'POST /v1/inbox/done') {
    const ids = (body as { ids?: unknown } | null)?.ids;
    if (!Array.isArray(ids) || !ids.every((i) => typeof i === 'string')) return 'request';
    return env.INBOX ? clearInbox(env.INBOX, ids).catch((): Fail => 'ai') : 'config';
  }
  if (at === 'POST /v1/listen') {
    const said = checkListen(body);
    if (!said) return 'request';
    const from = Date.now();
    const heard = await listen(said, env.AI);
    log('listen', Date.now() - from, typeof heard === 'string' ? heard : 'ok');
    return typeof heard === 'string' ? (heard === 'limit' ? 'limit' : 'ai') : heard;
  }
  if (at === 'POST /v1/suggest') {
    const want = checkSuggestRequest(body);
    if (!want) return 'request';
    const from = Date.now();
    const got = await suggestOnce(want, env.AI);
    log('suggest', Date.now() - from, typeof got === 'string' ? got : 'ok');
    return typeof got === 'string' ? (got === 'limit' ? 'limit' : 'ai') : got;
  }
  const ask = checkRequest(body);
  return ask ? parse(ask, models, env.AI) : 'request';
}

/** 날짜를 말하지 않은 기록은 한국의 오늘로 본다 */
const seoulToday = () => new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 10);

/** Claude가 부르는 곳 */
async function handleMcp(req: Request, env: Env): Promise<Response> {
  const fail = (r: Fail) => Response.json({ error: r }, { status: STATUS[r], headers: { 'Cache-Control': 'no-store', ...(r === 'key' ? { 'WWW-Authenticate': 'Bearer' } : {}) } });
  const origin = req.headers.get('Origin');
  if (origin && !MCP_ORIGINS.includes(origin)) return fail('origin');
  const { MCP_KEY: key, INBOX: inbox } = env;
  if (!key || key.length < MIN_KEY || key === env.ACCESS_KEY || !inbox) return fail('config');
  if (!(await sameKey(req.headers.get('Authorization') ?? '', `Bearer ${key}`))) return fail('key');
  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BYTES) return fail('size');
  const raw = await req.arrayBuffer();
  if (raw.byteLength > MAX_BYTES) return fail('size');
  const r = await mcp(req, new TextDecoder().decode(raw), seoulToday(), (log) => addLog(inbox, log));
  r.headers.set('Cache-Control', 'no-store');
  return r;
}

export async function handle(req: Request, env: Env): Promise<Response> {
  if (new URL(req.url).pathname === '/mcp') return handleMcp(req, env);
  const origin = req.headers.get('Origin');
  const headers: Record<string, string> = { Vary: 'Origin', 'Cache-Control': 'no-store' };
  if (origin && !ORIGINS.includes(origin)) return Response.json({ error: 'origin' }, { status: STATUS.origin, headers });
  if (origin) headers['Access-Control-Allow-Origin'] = origin;
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Allow-Methods': 'GET, POST', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '86400' } });
  }
  const r = await answer(req, env);
  return typeof r === 'string' ? Response.json({ error: r }, { status: STATUS[r], headers }) : Response.json(r, { headers });
}

export default { fetch: handle };
