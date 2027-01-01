/** env.AI에서 쓰는 부분만 */
export interface AiRunner { run(model: string, input: Record<string, unknown>): Promise<unknown> }

/** JSON을 받는 방법. 모델마다 되는 방법이 다르다. prompt는 지시문으로만 요구한다 */
export type JsonMode = 'schema' | 'openai-schema' | 'prompt';
/** thinking: false면 답하기 전에 길게 생각하지 않게 한다. 이 옵션이 있는 모델에만 적는다 */
export interface ModelSpec { id: string; json: JsonMode; maxTokens: number; thinking?: false }
export interface Prompt { system: string; user: string }

/** limit: 하루 무료 사용량을 다 씀, gone: 없어진 모델, paid: 유료 전용, format: JSON이 아닌 답 */
export type AiErrorKind = 'limit' | 'busy' | 'gone' | 'paid' | 'format' | 'timeout' | 'other';
export class AiError extends Error {
  constructor(readonly kind: AiErrorKind, message: string) { super(message); this.name = 'AiError'; }
}
export interface Completion { json: unknown; ms: number; usage?: { input: number; output: number } }

const KINDS: [RegExp, AiErrorKind][] = [
  [/\b3036:|daily free allocation/i, 'limit'],
  [/\b3040:|capacity temporarily exceeded/i, 'busy'],
  [/\b(?:5007|3042|5028):|no such model|model name is invalid|was deprecated/i, 'gone'],
  [/\b5035:|requires a workers paid plan/i, 'paid'],
  [/JSON Mode couldn'?t be met/i, 'format'],
];

export function toAiError(e: unknown): AiError {
  if (e instanceof AiError) return e;
  const message = e instanceof Error ? e.message : String(e);
  return new AiError(KINDS.find(([re]) => re.test(message))?.[1] ?? 'other', message);
}

function responseFormat(json: JsonMode, schema: object): object {
  if (json === 'prompt') return {};
  return { response_format: { type: 'json_schema', json_schema: json === 'schema' ? schema : { name: 'result', strict: true, schema } } };
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null;

/** 모델마다 다른 답의 모양에서 JSON만 꺼낸다 */
function readJson(answer: unknown): unknown {
  const a = isObject(answer) ? answer : {};
  const choice = Array.isArray(a.choices) && isObject(a.choices[0]) ? a.choices[0].message : undefined;
  const body = a.response ?? (isObject(choice) ? choice.content : undefined);
  if (isObject(body)) return body;
  const text = typeof body === 'string' ? body.replace(/<think>[\s\S]*?<\/think>/g, '') : '';
  const from = text.indexOf('{'); const to = text.lastIndexOf('}');
  try {
    if (from >= 0 && to > from) return JSON.parse(text.slice(from, to + 1));
  } catch { /* 아래에서 알린다 */ }
  throw new AiError('format', `JSON이 아닌 답: ${text.slice(0, 200) || '(빈 답)'}`);
}

function readUsage(answer: unknown): Completion['usage'] {
  const u = isObject(answer) && isObject(answer.usage) ? answer.usage : undefined;
  return typeof u?.prompt_tokens === 'number' && typeof u.completion_tokens === 'number' ? { input: u.prompt_tokens, output: u.completion_tokens } : undefined;
}

/** 모델 하나를 불러 JSON을 받는다. 실패는 모두 AiError로 알린다 */
export async function complete(ai: AiRunner, spec: ModelSpec, prompt: Prompt, schema: object, timeoutMs: number, temperature = 0): Promise<Completion> {
  const system = spec.json === 'prompt' ? `${prompt.system}\n\n다음 JSON 스키마에 맞는 JSON만 답한다. 다른 말은 쓰지 않는다.\n${JSON.stringify(schema)}` : prompt.system;
  const start = Date.now();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await Promise.race([
      ai.run(spec.id, {
        messages: [{ role: 'system', content: system }, { role: 'user', content: prompt.user }],
        temperature, max_tokens: spec.maxTokens, ...responseFormat(spec.json, schema),
        ...(spec.thinking === false ? { chat_template_kwargs: { enable_thinking: false } } : {}),
      }),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new AiError('timeout', `${timeoutMs}ms 안에 답이 없음`)), timeoutMs); }),
    ]);
    const usage = readUsage(answer);
    return { json: readJson(answer), ms: Date.now() - start, ...(usage ? { usage } : {}) };
  } catch (e) {
    throw toAiError(e);
  } finally {
    clearTimeout(timer);
  }
}
