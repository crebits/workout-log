import { checkHeard, type ListenRequest, type ListenResponse } from './listen';
import { checkSuggest, type SuggestRequest, type SuggestResponse } from './suggest';
import { checkInbox, type InboxItem } from './inbox';
import { checkParse, type ParseRequest, type ParseResponse } from './contract';

/** 내 서버 연결. 백업에 들어가지 않게 meta 테이블에 둔다 */
export interface AiLink { url: string; key: string; /** 확실하면 확인 없이 바로 기록 */ auto: boolean }

const TIMEOUT_MS = 12_000;
/** 녹음은 올리는 시간이 더 든다 */
const LISTEN_MS = 20_000;
/** 추천은 답이 길다. iOS는 60초가 지나면 연결을 끊는다 */
const SUGGEST_MS = 58_000;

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

async function call(link: AiLink, path: string, body?: object, cancel?: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<unknown> {
  // AbortSignal.any·timeout이 없는 iOS가 있어 직접 잇는다
  const stop = new AbortController();
  const abort = () => stop.abort();
  const timer = setTimeout(abort, timeoutMs);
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

/** 녹음한 말을 글로 바꾼다. 실패는 모두 AiFail */
export async function askListen(link: AiLink, request: ListenRequest, cancel?: AbortSignal): Promise<ListenResponse> {
  const res = checkHeard(await call(link, '/v1/listen', request, cancel, LISTEN_MS));
  if (!res) throw new AiFail('offline');
  return res;
}

/** 루틴을 추천받는다. 실패는 모두 AiFail */
export async function askSuggest(link: AiLink, request: SuggestRequest, cancel?: AbortSignal): Promise<SuggestResponse> {
  const res = checkSuggest(await call(link, '/v1/suggest', request, cancel, SUGGEST_MS), request);
  if (!res) throw new AiFail('offline');
  return res;
}

/** Claude가 보내 서버가 맡아 둔 기록 */
export async function askInbox(link: AiLink): Promise<InboxItem[]> {
  const res = checkInbox(await call(link, '/v1/inbox'));
  if (!res) throw new AiFail('offline');
  return res;
}

/** 등록했거나 지운 기록을 서버에서도 지운다 */
export async function doneInbox(link: AiLink, ids: string[]): Promise<void> { await call(link, '/v1/inbox/done', { ids }); }

export async function checkLink(link: AiLink): Promise<void> {
  const r = await call(link, '/v1/check');
  if ((r as { ok?: unknown } | null)?.ok !== true) throw new AiFail('offline');
}
