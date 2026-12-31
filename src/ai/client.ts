import { checkParse, type ParseRequest, type ParseResponse } from './contract';

/** 내 서버 연결. 백업에 들어가지 않게 meta 테이블에 둔다 */
export interface AiLink { url: string; key: string; /** 확실하면 확인 없이 바로 기록 */ auto: boolean }

const TIMEOUT_MS = 12_000;

export class AiFail extends Error {
  constructor(readonly kind: 'key' | 'limit' | 'offline' | 'cancelled') { super(kind); this.name = 'AiFail'; }
}

/** 적은 주소를 서버 주소로. 키를 암호화하지 않고 보내지 않게 https만 받는다(개발용 localhost 제외) */
export function cleanUrl(raw: string): string | null {
  const text = raw.trim();
  try {
    const u = new URL(/^[a-z]+:/i.test(text) && !/^[^/]+:\d+/.test(text) ? text : `https://${text}`);
    const local = u.protocol === 'http:' && u.hostname === 'localhost';
    return (u.protocol === 'https:' && u.hostname.includes('.')) || local ? u.origin : null;
  } catch { return null; }
}

async function call(link: AiLink, path: string, body?: object, cancel?: AbortSignal): Promise<unknown> {
  // AbortSignal.any·timeout이 없는 iOS가 있어 직접 잇는다
  const stop = new AbortController();
  const abort = () => stop.abort();
  const timer = setTimeout(abort, TIMEOUT_MS);
  cancel?.addEventListener('abort', abort);
  if (cancel?.aborted) abort();
  try {
    const r = await fetch(`${link.url}${path}`, {
      method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${link.key}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: stop.signal, redirect: 'error', cache: 'no-store', credentials: 'omit',
    });
    if (r.status === 401) throw new AiFail('key');
    if (r.status === 429) throw new AiFail('limit');
    if (!r.ok) throw new AiFail('offline');
    return await r.json();
  } catch (e) {
    if (cancel?.aborted) throw new AiFail('cancelled');
    throw e instanceof AiFail ? e : new AiFail('offline');
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', abort);
  }
}

/** 말한 문장을 해석한다. 실패는 모두 AiFail */
export async function askParse(link: AiLink, request: ParseRequest, cancel?: AbortSignal): Promise<ParseResponse> {
  const res = checkParse(await call(link, '/v1/parse', request, cancel), request);
  if (!res) throw new AiFail('offline');
  return res;
}

export async function checkLink(link: AiLink): Promise<void> {
  const r = await call(link, '/v1/check');
  if ((r as { ok?: unknown } | null)?.ok !== true) throw new AiFail('offline');
}
