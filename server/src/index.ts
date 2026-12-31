import { checkParse, checkRequest, PARSE_SCHEMA, type ParseRequest, type ParseResponse } from '../../src/ai/contract';
import { AiError, complete, type AiErrorKind, type AiRunner, type ModelSpec } from './model';
import { modelsFrom } from './models';
import { parsePrompt } from './parsePrompt';

export interface Env { AI: AiRunner; /** wrangler secret put ACCESS_KEY */ ACCESS_KEY?: string; PARSE_MODELS: string }

const ORIGINS = ['https://crebits.github.io', 'http://localhost:5173', 'http://localhost:4173'];
const MIN_KEY = 32;
const MAX_BYTES = 64 * 1024;
/** 앱은 12초를 기다린다. 다음 모델이 있으면 앞 모델은 7초까지만 */
const TOTAL_MS = 11_000;
const FIRST_MS = 7_000;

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

async function parse(req: ParseRequest, models: ModelSpec[], ai: AiRunner): Promise<ParseResponse | Fail> {
  const prompt = parsePrompt(req);
  const start = Date.now();
  for (const [i, spec] of models.entries()) {
    const left = TOTAL_MS - (Date.now() - start);
    if (left < 1000) break;
    const from = Date.now();
    try {
      const { json } = await complete(ai, spec, prompt, PARSE_SCHEMA, i < models.length - 1 ? Math.min(left, FIRST_MS) : left);
      const res = checkParse(json, req);
      log(spec.id, Date.now() - from, res ? 'ok' : 'format');
      if (res) return res;
    } catch (e) {
      const kind = e instanceof AiError ? e.kind : 'other';
      log(spec.id, Date.now() - from, kind);
      if (kind === 'limit') return 'limit'; // 같은 계정이라 다른 모델도 안 된다
    }
  }
  return 'ai';
}

async function answer(req: Request, env: Env): Promise<object | Fail> {
  const at = `${req.method} ${new URL(req.url).pathname}`;
  if (at !== 'GET /v1/check' && at !== 'POST /v1/parse') return 'path';
  if (!env.ACCESS_KEY || env.ACCESS_KEY.length < MIN_KEY) return 'config';
  if (!(await sameKey(req.headers.get('Authorization') ?? '', `Bearer ${env.ACCESS_KEY}`))) return 'key';
  let models: ModelSpec[];
  try { models = modelsFrom(env.PARSE_MODELS); } catch { return 'config'; }
  if (at === 'GET /v1/check') return { ok: true };

  if (Number(req.headers.get('Content-Length') ?? 0) > MAX_BYTES) return 'size';
  const raw = await req.arrayBuffer();
  if (raw.byteLength > MAX_BYTES) return 'size';
  let body: unknown;
  try { body = JSON.parse(new TextDecoder().decode(raw)); } catch { return 'request'; }
  const ask = checkRequest(body);
  return ask ? parse(ask, models, env.AI) : 'request';
}

export async function handle(req: Request, env: Env): Promise<Response> {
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
