import type { ListenRequest, ListenResponse } from '../../src/ai/listen';
import { AiError, toAiError, type AiErrorKind, type AiRunner } from './model';

const MODEL = '@cf/openai/whisper-large-v3-turbo';
/** 앱은 20초를 기다린다 */
const TOTAL_MS = 18_000;
/** 한쪽이 끝난 뒤 다른 쪽을 기다리는 시간. 대개 2초 안에 온다 */
const WAIT_MS = 3_000;

/**
 * 받아 적는 모양을 알려 주는 예문. 잘 안 들리면 예문을 말한 것처럼 지어내므로 실제로 쓰지 않을 말로 적고, 답에 나오면 버린다.
 */
const DECOY = '힙어덕션';
const EXAMPLE = `${DECOY} 37.5에 17회 9세트. ${DECOY} 43에 19개씩 7세트.`;

/** 숫자와 그것이 세트 수인지. "5개"를 "5세트"로 들으면 숫자가 같아도 다른 기록이다 */
const digits = (s: string) => [...s.matchAll(/(\d+(?:\.\d+)?)\s*(세트|셋)?/g)].map((m) => m[1] + (m[2] ? '세트' : '')).join(' ');
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

async function hear(ai: AiRunner, audio: string, prompt?: string): Promise<string> {
  try {
    // vad_filter가 없으면 조용한 녹음에서 "감사합니다" 같은 말을 지어낸다
    const r = await ai.run(MODEL, { audio, language: 'ko', task: 'transcribe', vad_filter: true, ...(prompt ? { initial_prompt: prompt } : {}) });
    const text = (r as { text?: unknown } | null)?.text;
    if (typeof text !== 'string') throw new AiError('format', '글이 없는 답');
    return text.trim();
  } catch (e) { throw toAiError(e); }
}

/** 이름과 예문을 알려 주고 한 번, 아무것도 알려 주지 않고 한 번 받아 적어 숫자를 견준다 */
export async function listen(req: ListenRequest, ai: AiRunner): Promise<ListenResponse | AiErrorKind> {
  // 길면 앞이 잘리므로 자주 쓰는 이름을 뒤에 둔다
  const prompt = `${[...req.names].reverse().join(', ')}${req.names.length ? '. ' : ''}${EXAMPLE}`;
  type Got = { text: string } | { kind: AiErrorKind };
  const run = (p?: string): Promise<Got> => Promise.race<Got>([
    hear(ai, req.audio, p).then((text) => ({ text }), (e: AiError) => ({ kind: e.kind })),
    wait(TOTAL_MS).then(() => ({ kind: 'timeout' as const })),
  ]);
  const both = [run(prompt), run()];
  await Promise.race(both);
  const late: Got = { kind: 'timeout' };
  let [guided, plain] = await Promise.all(both.map((x) => Promise.race([x, wait(WAIT_MS).then(() => late)])));
  // 둘 다 실패했거나 아직이면 끝까지 기다린다
  if (!('text' in guided) && !('text' in plain)) [guided, plain] = await Promise.all(both);
  const usable = 'text' in guided && !(guided.text.includes(DECOY) && !req.names.some((n) => n.includes(DECOY)));
  if (usable && 'text' in guided) return { text: guided.text, sure: 'text' in plain && digits(guided.text) === digits(plain.text) };
  if ('text' in plain) return { text: plain.text, sure: false };
  return 'kind' in guided ? guided.kind : 'other';
}
